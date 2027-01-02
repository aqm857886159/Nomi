import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, type World } from "../../tests/world";
import { localAssetUrl } from "../assets/assetPaths";
import { projectCacheFile } from "../assets/projectCacheFile";
import { projectDirById } from "../projects/repository";
import {
  clearMemoryTranscriptCache,
  computeSourceFingerprint,
  readCachedTranscriptAsset,
  type TranscriptAsset,
} from "./transcriptCache";
import { transcriptSourceOf } from "./understanding";

let world: World;
let restore: () => void;
let projectId = "";

beforeEach(() => {
  clearMemoryTranscriptCache();
  world = buildWorld({ builtinSeeds: false, projects: [{ name: "transcript-compat", payload: {} }] });
  restore = world.activate();
  projectId = (world.projects[0] as { id: string }).id;
});

afterEach(() => {
  clearMemoryTranscriptCache();
  restore();
  world.cleanup();
});

function writeLegacyLocalVideo(projId: string, relPath: string, payload: string): { absolutePath: string; url: string } {
  const projectDir = projectDirById(projId)!;
  const absolutePath = path.join(projectDir, relPath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, payload);
  return { absolutePath, url: localAssetUrl(projId, relPath) };
}

function mainStyleFingerprint(localPath: string): { stat: fs.BigIntStats; fingerprint: string } {
  const stat = fs.statSync(localPath, { bigint: true });
  return { stat, fingerprint: `file:${stat.size}:${stat.mtimeNs}:${localPath}` };
}

function writeMainStyleTranscriptCache(
  projId: string,
  cacheKey: string,
  asset: TranscriptAsset,
): string {
  const projectDir = projectDirById(projId)!;
  const digest = crypto.createHash("sha256").update(cacheKey).digest("hex").slice(0, 24);
  const filePath = path.join(projectDir, ".nomi", "cache", "transcripts", `${digest}.json`);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(asset), "utf8");
  return filePath;
}

describe("persisted cache compatibility with origin/main", () => {
  it("reads a main-written transcript cache and preserves deconstructSpend basis fingerprint", () => {
    const { absolutePath, url } = writeLegacyLocalVideo(projectId, "assets/imports/clip.mp4", "fake-video-content-01");
    const { fingerprint: mainFingerprint } = mainStyleFingerprint(absolutePath);

    const mainAsset: TranscriptAsset = {
      version: 1,
      sourceAssetId: "asset-legacy-1",
      sourceUrl: url,
      sourceFingerprint: mainFingerprint,
      language: "zh",
      hasAudio: true,
      status: "complete",
      complete: true,
      segments: [{ start: 0, end: 1.5, text: "老项目已有字幕。" }],
      updatedAt: "2027-01-01T00:00:00.000Z",
    };
    writeMainStyleTranscriptCache(projectId, "asset-legacy-1", mainAsset);
    writeMainStyleTranscriptCache(projectId, url, mainAsset);
    clearMemoryTranscriptCache();

    // computeSourceFingerprint & deconstructSpend's transcriptSourceOf must match main's exact format.
    const computed = computeSourceFingerprint(projectId, url);
    expect(computed).toBe(mainFingerprint);
    expect(transcriptSourceOf(projectId, url).fingerprint).toBe(mainFingerprint);

    // Persisted main transcript cache must hit without re-transcribing.
    const cached = readCachedTranscriptAsset(projectId, ["asset-legacy-1", url], computed);
    expect(cached?.segments[0]?.text).toBe("老项目已有字幕。");
  });

  it("keeps the same persisted transcript fingerprint and cache hit when only ctime changes", () => {
    const { absolutePath, url } = writeLegacyLocalVideo(projectId, "assets/imports/clip-ctime.mp4", "fake-video-content-02");
    const beforeStat = fs.statSync(absolutePath, { bigint: true });
    const beforeFp = computeSourceFingerprint(projectId, url);

    const asset: TranscriptAsset = {
      version: 1,
      sourceAssetId: "asset-legacy-2",
      sourceUrl: url,
      sourceFingerprint: beforeFp,
      language: "zh",
      hasAudio: true,
      status: "complete",
      complete: true,
      segments: [{ start: 0, end: 2, text: "改权限不改内容。" }],
      updatedAt: "2027-01-01T00:00:00.000Z",
    };
    writeMainStyleTranscriptCache(projectId, "asset-legacy-2", asset);
    clearMemoryTranscriptCache();

    // Touch metadata (chmod) to bump ctimeNs without modifying file size or mtimeNs.
    const origMode = Number(beforeStat.mode) & 0o777;
    const toggledMode = origMode === 0o600 ? 0o644 : 0o600;
    fs.chmodSync(absolutePath, toggledMode);
    fs.chmodSync(absolutePath, origMode);

    const afterStat = fs.statSync(absolutePath, { bigint: true });
    expect(afterStat.size).toBe(beforeStat.size);
    expect(afterStat.mtimeNs).toBe(beforeStat.mtimeNs);
    expect(afterStat.ctimeNs).not.toBe(beforeStat.ctimeNs);

    const afterFp = computeSourceFingerprint(projectId, url);
    expect(afterFp).toBe(beforeFp);
    expect(readCachedTranscriptAsset(projectId, ["asset-legacy-2", url], afterFp)?.segments[0]?.text).toBe("改权限不改内容。");
  });

  it("preserves main-format projectCacheFile filenames and survives ctime-only changes", async () => {
    const { absolutePath, url: sourceUrl } = writeLegacyLocalVideo(projectId, "assets/imports/film.mp4", "fake-video-content-03");
    const beforeStat = fs.statSync(absolutePath, { bigint: true });
    const recipe = ["16 格"];

    // Exact origin/main filename algorithm: sourceHash-versionHash.jpg
    const digest = (text: string) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
    const expectedMainVersion = `file:${beforeStat.size}:${beforeStat.mtimeNs}:${sourceUrl}`;
    const expectedFileName = `${digest(sourceUrl)}-${digest(JSON.stringify([expectedMainVersion, ...recipe]))}.jpg`;

    const produce = vi.fn(async () => Buffer.from("filmstrip-bytes"));
    const first = await projectCacheFile({ projectId, bucket: "filmstrip", sourceUrl, recipe, produce });
    expect(first).not.toBeNull();
    expect(path.basename(first!.absolutePath)).toBe(expectedFileName);
    expect(produce).toHaveBeenCalledTimes(1);

    // Bump ctimeNs only; cache filename must remain identical and hit disk without re-producing.
    const origMode = Number(beforeStat.mode) & 0o777;
    fs.chmodSync(absolutePath, origMode === 0o600 ? 0o644 : 0o600);
    fs.chmodSync(absolutePath, origMode);

    const second = await projectCacheFile({ projectId, bucket: "filmstrip", sourceUrl, recipe, produce });
    expect(second?.absolutePath).toBe(first?.absolutePath);
    expect(produce).toHaveBeenCalledTimes(1);
  });
});
