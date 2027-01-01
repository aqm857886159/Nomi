// 真 ffmpeg/ffprobe 集成：导入归一化 + 懒自愈全链路（不 mock mediaProbe——就是要证明
// 打包随附的二进制真能探测/真能转码，libx264 缺失这类打包事故在这里当场爆）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createProject } from "../runtime";
import { ensurePlayableAsset, importLocalFile } from "./localFileImport";
import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { transcodeFileToPlayableMp4IfNeeded } from "./videoImportNormalize";
import * as mediaProbe from "../export/mediaProbe";
import { copyAssetFile, copyProjectAsset, listProjectAssets, writeAsset, writeGeneratedAsset } from "./projectAssetStore";
import { captureAssetWriteContext } from "./assetWriteContext";
import { broadcastAssetsUpdated } from "./assetEvents";
import { localAssetUrl } from "./assetPaths";
import { collectFilesRecursively } from "./assetBytes";

const { probeMediaMetadata } = mediaProbe;

vi.mock("./assetEvents", async importOriginal => ({
  ...await importOriginal<typeof import("./assetEvents")>(), broadcastAssetsUpdated: vi.fn(),
}));

const tempRoots: string[] = [];
let mockedDocumentsRoot = "";
let mockedUserDataRoot = "";

vi.mock("electron", () => ({
  app: {
    getPath: (name: string) => {
      if (name === "documents") return mockedDocumentsRoot;
      if (name === "userData") return mockedUserDataRoot;
      return mockedUserDataRoot;
    },
    getAppPath: () => process.cwd(),
  },
}));

function makeTempDir(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  tempRoots.push(dir);
  return dir;
}

type AssetRecord = { warning?: string; data: { originalRelativePath?: string; url: string; absolutePath: string; contentType: string; playbackNormalizedFrom?: string } };

let workspaceId = "";
let projectRoot = "";
let aviBytes: Buffer;
let mp4Bytes: Buffer;
let mkvBytes: Buffer;

beforeAll(() => {
  mockedDocumentsRoot = makeTempDir("nomi-video-norm-documents-");
  mockedUserDataRoot = makeTempDir("nomi-video-norm-user-data-");
  const rootPath = makeTempDir("nomi-video-norm-project-");
  projectRoot = rootPath;
  workspaceId = (createProject({ rootPath, name: "Video Normalize", payload: {} }) as { id: string }).id;

  // 夹具：mpeg4-in-AVI（Chromium 铁定播不了）+ h264 MP4（可播对照）。testsrc 1 秒极小片。
  const ffmpegPath = resolveFfmpegPath();
  const fixtureDir = makeTempDir("nomi-video-norm-fixtures-");
  const aviPath = path.join(fixtureDir, "legacy.avi");
  const mp4Path = path.join(fixtureDir, "modern.mp4");
  const mkvPath = path.join(fixtureDir, "real-shot.mkv");
  const base = ["-f", "lavfi", "-i", "testsrc=duration=1:size=192x108:rate=12", "-y"];
  const encodeAvi = spawnSync(ffmpegPath, [...base, "-c:v", "mpeg4", aviPath], { timeout: 60_000 });
  const encodeMp4 = spawnSync(ffmpegPath, [...base, "-c:v", "libx264", "-pix_fmt", "yuv420p", mp4Path], { timeout: 60_000 });
  const realFixture = path.resolve("tests/ux/fixtures/real-shot-640x360.mp4");
  const deriveMkv = spawnSync(resolveFfmpegPath(), ["-y", "-i", realFixture, "-c", "copy", mkvPath], { timeout: 60_000 });
  if (encodeAvi.status !== 0 || encodeMp4.status !== 0 || deriveMkv.status !== 0) {
    throw new Error(`fixture encode failed: avi=${encodeAvi.status} mp4=${encodeMp4.status} mkv=${deriveMkv.status}`);
  }
  aviBytes = fs.readFileSync(aviPath);
  mp4Bytes = fs.readFileSync(mp4Path);
  mkvBytes = fs.readFileSync(mkvPath);
}, 120_000);

afterAll(() => {
  for (const root of tempRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

// 登记的真实素材（tests/ux/real-media-fixtures.json）：
const REAL_SHOT = "tests/ux/fixtures/real-shot-640x360.mp4"; // video-ai-shot-640x360：H.264，无音轨
const REAL_SHOT_WITH_AUDIO = "tests/ux/fixtures/canvas-follow-hand-1080p15.mp4"; // video-canvas-follow-hand-1080p15：H.264 + AAC

/** 用打包的 ffmpeg 从登记素材派生一份夹具，只落测试 tmp。 */
function deriveFromRegistered(registeredPath: string, fileName: string, args: string[]): Buffer {
  const outputPath = path.join(makeTempDir("nomi-video-norm-derived-"), fileName);
  const derive = spawnSync(resolveFfmpegPath(), ["-hide_banner", "-loglevel", "error", "-y", "-i", path.resolve(registeredPath), ...args, outputPath], { encoding: "utf8", timeout: 120_000 });
  if (derive.status !== 0) throw new Error(`derive ${fileName} failed: ${derive.stderr}`);
  return fs.readFileSync(outputPath);
}

/** 第一条视频流所有压缩包的 MD5：相等 = 视频没被重编码，只是换了容器。 */
function videoPacketMd5(filePath: string): string {
  const hash = spawnSync(resolveFfmpegPath(), ["-hide_banner", "-loglevel", "error", "-i", path.resolve(filePath), "-map", "0:v:0", "-c", "copy", "-f", "md5", "-"], { encoding: "utf8", timeout: 60_000 });
  if (hash.status !== 0) throw new Error(`packet md5 failed: ${hash.stderr}`);
  return hash.stdout.trim();
}

describe("导入归一化（importLocalFile）", () => {
  it("keeps the owned scratch handle until a cancelled open finishes", async () => {
    const rootPath = makeTempDir("nomi-video-late-open-");
    const { id: projectId } = createProject({ rootPath, name: "Late open", payload: {} });
    const stop = new AbortController();
    const originalOpen = fs.promises.open.bind(fs.promises);
    const runProcess = mediaProbe.runBoundedProcess;
    let reachedOpen!: () => void;
    const opening = new Promise<void>(resolve => { reachedOpen = resolve; });
    let finishOpen!: () => void;
    const openGate = new Promise<void>(resolve => { finishOpen = resolve; });
    let handle: fs.promises.FileHandle | undefined;
    let ownedPath = "";
    let closed = 0;
    let streamStopped: Promise<unknown> | undefined;
    const processSpy = vi.spyOn(mediaProbe, "runBoundedProcess").mockImplementation((command, args, options, dependencies) => {
      if (!options.onStdoutChunk) return runProcess(command, args, options, dependencies);
      const result = runProcess(command, args, options, {
        cleanupGraceMs: 20, cleanupDeadlineMs: 100,
        terminateTree: (child, force) => {
          if (force) child.kill("SIGKILL");
          return new Promise<void>(() => {});
        },
      });
      streamStopped = result.catch(error => error);
      return result;
    });
    const openSpy = vi.spyOn(fs.promises, "open").mockImplementation(async (file, flags, mode) => {
      const opened = await originalOpen(file, flags, mode);
      if (flags !== "wx" || path.basename(String(file)) !== "source-playable.mp4") return opened;
      handle = opened;
      ownedPath = String(file);
      const close = handle.close.bind(handle);
      vi.spyOn(handle, "close").mockImplementation(async () => { closed++; await close(); });
      reachedOpen();
      await openGate;
      return handle;
    });
    let settled = false;
    const pending = importLocalFile({ projectId, bytes: mkvBytes, fileName: "late.mkv" }, { signal: stop.signal })
      .then(value => { settled = true; return value; }, error => { settled = true; return error; });
    try {
      await opening;
      stop.abort();
      if (streamStopped) {
        expect(await streamStopped).toMatchObject({ code: "process_cleanup_failed" });
        await pending;
      }
      const endedBeforeTheOwner = settled;
      finishOpen();
      expect(await pending).toMatchObject({ code: "cancelled" });
      expect(endedBeforeTheOwner).toBe(false);
      expect(closed).toBe(1);
      expect(fs.existsSync(path.dirname(ownedPath))).toBe(false);
      expect(listProjectAssets({ projectId }).items).toEqual([]);
    } finally {
      finishOpen();
      await pending;
      if (handle && !closed) await handle.close();
      openSpy.mockRestore();
      processSpy.mockRestore();
    }
  });

  it("空 MIME 和通用二进制视频仍生成播放副本，发布时停止保留原片和回执", async () => {
    const sourcePath = path.join(makeTempDir("nomi-video-picker-"), "shot.mkv");
    fs.writeFileSync(sourcePath, mkvBytes);
    for (const input of [{ sourcePath, contentType: "" }, { bytes: mkvBytes, contentType: "application/octet-stream" }]) {
      const rootPath = makeTempDir("nomi-video-published-");
      const { id: projectId } = createProject({ rootPath, name: "Published", payload: {} });
      const stop = new AbortController();
      vi.mocked(broadcastAssetsUpdated).mockClear().mockImplementationOnce(() => stop.abort());
      const asset = await importLocalFile({ projectId, fileName: "shot.mkv", ...input },
        { allowSourcePath: true, signal: stop.signal }) as AssetRecord;
      expect(stop.signal.aborted).toBe(true);
      expect(broadcastAssetsUpdated).toHaveBeenCalledExactlyOnceWith(projectId);
      expect(asset.warning).toBeUndefined();
      expect(asset.data).toMatchObject({ contentType: "video/mp4", playbackNormalizedFrom: "container:mkv" });
      const original = path.join(rootPath, asset.data.originalRelativePath!);
      expect(fs.readFileSync(original).equals(mkvBytes)).toBe(true);
      expect(videoPacketMd5(asset.data.absolutePath)).toBe(videoPacketMd5(original));
      expect(fs.readFileSync(sourcePath).equals(mkvBytes)).toBe(true);
    }
  });

  it("普通视频复制已发布后停止解码，回执仍指向已入库原片", async () => {
    const rootPath = makeTempDir("nomi-video-copy-");
    const { id: projectId } = createProject({ rootPath, name: "Copied", payload: {} });
    const stop = new AbortController();
    const context = await captureAssetWriteContext(projectId, undefined, undefined, stop.signal);
    vi.mocked(broadcastAssetsUpdated).mockClear().mockImplementationOnce(() => stop.abort());
    const source = path.resolve(REAL_SHOT);
    const asset = await copyAssetFile(projectId, source, "shot.mp4", "video/mp4", { kind: "upload" }, null, context) as AssetRecord;
    expect(stop.signal.aborted).toBe(true);
    expect(broadcastAssetsUpdated).toHaveBeenCalledExactlyOnceWith(projectId);
    expect(asset.warning).toBeTruthy();
    expect(listProjectAssets({ projectId }).items.map(item => item.data.absolutePath)).toEqual([asset.data.absolutePath]);
    expect(fs.readFileSync(asset.data.absolutePath).equals(fs.readFileSync(source))).toBe(true);
  });

  it("#165 cancels during playback hashing without publishing an orphan, then publishes once on retry", async () => {
    const rootPath = makeTempDir("nomi-video-cancel-");
    const { id: projectId } = createProject({ rootPath, name: "Pair", payload: {} });
    const input = { projectId, bytes: mkvBytes, fileName: "pair.mkv", contentType: "video/x-matroska" };
    const controller = new AbortController();
    const readStream = fs.createReadStream;
    const stream = vi.spyOn(fs, "createReadStream").mockImplementation((file, options) => {
      const reader = readStream(file, options);
      if (String(file).endsWith("-playable.mp4")) reader.once("end", () => controller.abort());
      return reader;
    });
    vi.mocked(broadcastAssetsUpdated).mockClear();
    try {
      await expect(importLocalFile(input, { signal: controller.signal })).rejects.toMatchObject({ code: "cancelled" });
    } finally { stream.mockRestore(); }
    expect(listProjectAssets({ projectId }).items).toEqual([]);
    expect(broadcastAssetsUpdated).not.toHaveBeenCalled();
    const stored = await importLocalFile(input) as AssetRecord;
    expect(fs.readFileSync(path.join(rootPath, stored.data.originalRelativePath!)).equals(mkvBytes)).toBe(true);
    expect(fs.existsSync(stored.data.absolutePath)).toBe(true);
    expect(broadcastAssetsUpdated).toHaveBeenCalledTimes(1);
    expect(broadcastAssetsUpdated).toHaveBeenCalledWith(projectId);
  });

  it("#165 rolls back only a newly published original if publishing the playback file fails", async () => {
    const rootPath = makeTempDir("nomi-video-rollback-");
    const { id: projectId } = createProject({ rootPath, name: "Rollback", payload: {} });
    const input = { projectId, bytes: mkvBytes, fileName: "pair.mkv", contentType: "video/x-matroska" };
    const rename = fs.promises.rename.bind(fs.promises);
    const failPlayback = vi.spyOn(fs.promises, "rename").mockImplementation(async (source, target) => {
      if (String(source).endsWith("-playable.mp4")) throw new Error("playback publish failed");
      await rename(source, target);
    });
    try {
      await expect(importLocalFile(input)).rejects.toThrow("playback publish failed");
      expect(listProjectAssets({ projectId }).items).toEqual([]);
      const existing = await writeAsset(projectId, mkvBytes, "existing.mkv", input.contentType, { kind: "upload" }) as AssetRecord;
      await expect(importLocalFile(input)).rejects.toThrow("playback publish failed");
      expect(fs.readFileSync(existing.data.absolutePath).equals(mkvBytes)).toBe(true);
      expect(listProjectAssets({ projectId }).items).toHaveLength(1);
    } finally { failPlayback.mockRestore(); }
  });

  it.each([
    { code: "EIO", reuse: false }, { code: "ENOSPC", reuse: false },
    { code: "EIO", reuse: true }, { code: "ENOSPC", reuse: true },
  ])("#165 rolls back playback publication on $code (reuse=$reuse)", async ({ code, reuse }) => {
    const rootPath = makeTempDir("nomi-video-publication-");
    const { id: projectId } = createProject({ rootPath, name: "Pair", payload: {} });
    const input = { projectId, bytes: mkvBytes, fileName: "pair.mkv", contentType: "video/x-matroska" };
    const existing = reuse ? await writeAsset(projectId, mkvBytes, "existing.mkv", input.contentType, { kind: "upload" }) as AssetRecord : null;
    const files = () => collectFilesRecursively(rootPath).sort();
    const before = files();
    const fault = Object.assign(new Error(code), { code });
    const stat = fs.statSync;
    const write = fs.writeFileSync;
    const failPlayback = code === "EIO"
      ? vi.spyOn(fs, "statSync").mockImplementation((file, options) => {
        if (String(file).startsWith(rootPath) && path.basename(String(file)) === "pair.mp4") throw fault;
        return stat(file, options);
      })
      : vi.spyOn(fs, "writeFileSync").mockImplementation((file, data, options) => {
        if (typeof data === "string" && data.includes('"originalRelativePath"')) {
          write(file, "{", options);
          const sidecar = files().find(name => path.basename(name) === "pair.mp4.meta");
          expect(sidecar && fs.readFileSync(sidecar, "utf8")).toBe("{");
          throw fault;
        }
        write(file, data, options);
      });
    vi.mocked(broadcastAssetsUpdated).mockClear();
    try {
      await expect(importLocalFile(input)).rejects.toBe(fault);
    } finally { failPlayback.mockRestore(); }
    expect(broadcastAssetsUpdated).not.toHaveBeenCalled();
    expect.soft(files()).toEqual(before);
    expect(listProjectAssets({ projectId }).items.map(item => item.data.absolutePath))
      .toEqual(existing ? [existing.data.absolutePath] : []);
    if (existing) expect(fs.readFileSync(existing.data.absolutePath).equals(mkvBytes)).toBe(true);
    const retried = await importLocalFile(input) as AssetRecord;
    const original = path.join(rootPath, retried.data.originalRelativePath!);
    if (existing) expect(original).toBe(existing.data.absolutePath);
    expect(fs.readFileSync(original).equals(mkvBytes)).toBe(true);
    expect(fs.existsSync(retried.data.absolutePath)).toBe(true);
    expect(broadcastAssetsUpdated).toHaveBeenCalledTimes(1);
  });

  it("rolls back only owned files when the original and its metadata were replaced during playback publication", async () => {
    const rootPath = makeTempDir("nomi-video-rollback-");
    const { id: projectId } = createProject({ rootPath, name: "Rollback", payload: {} });
    const rename = fs.promises.rename.bind(fs.promises);
    const replacements: string[] = [];
    const fault = new Error("playback publication interrupted");
    const failPlayback = vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      if (path.basename(String(to)) === "pair.mp4") {
        const published = collectFilesRecursively(rootPath).find(file => path.basename(file) === "pair.mkv")!;
        for (const entry of [published, published + ".meta"]) {
          await rename(entry, entry + ".held");
          fs.copyFileSync(entry + ".held", entry, fs.constants.COPYFILE_EXCL);
          replacements.push(entry);
        }
        throw fault;
      }
      await rename(from, to);
    });
    try {
      await expect(importLocalFile({ projectId, bytes: mkvBytes, fileName: "pair.mkv", contentType: "video/x-matroska" })).rejects.toBe(fault);
    } finally { failPlayback.mockRestore(); }
    expect(replacements).toHaveLength(2);
    for (const file of replacements) {
      expect(fs.readFileSync(file).equals(fs.readFileSync(file + ".held"))).toBe(true);
    }
    expect(collectFilesRecursively(rootPath).some(file => /pair\.mp4(?:\.meta)?$/.test(file))).toBe(false);
  });

  it.each(["copy", "publish"])("#165 leaves no cross-project original when playback %s fails", async failure => {
    const rootPath = makeTempDir("nomi-video-copy-failure-");
    const { id: targetProjectId } = createProject({ rootPath, name: "Target", payload: {} });
    const source = await importLocalFile({ projectId: workspaceId, bytes: mkvBytes,
      fileName: "clip.mkv", contentType: "video/x-matroska" }) as AssetRecord;
    const request = { sourceProjectId: workspaceId, targetProjectId, relativePath: path.relative(projectRoot, source.data.absolutePath) };
    const copy = fs.promises.copyFile;
    const rename = fs.promises.rename.bind(fs.promises);
    const failPlayback = failure === "copy"
      ? vi.spyOn(fs.promises, "copyFile").mockImplementation(async (from, to, mode) => {
        if (String(from) === source.data.absolutePath) throw new Error("playback copy failed");
        await copy(from, to, mode);
      })
      : vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
        if (String(to).endsWith(".mp4")) throw new Error("playback publish failed");
        await rename(from, to);
      });
    vi.mocked(broadcastAssetsUpdated).mockClear();
    // mac 的克隆走系统 cp，拦不到 copyFile；两种失败都在整份拷贝那条路上验。
    const platform = vi.spyOn(process, "platform", "get").mockReturnValue("linux");
    try {
      await expect(copyProjectAsset(request)).rejects.toThrow(`playback ${failure} failed`);
      expect(collectFilesRecursively(path.join(rootPath, "assets"))).toEqual([]);
      expect(fs.readdirSync(rootPath).filter(name => name.startsWith(".nomi-upload-"))).toEqual([]);
      expect(broadcastAssetsUpdated).not.toHaveBeenCalled();
    } finally { platform.mockRestore();
      failPlayback.mockRestore(); }
    const retried = await copyProjectAsset(request) as AssetRecord;
    expect(fs.readFileSync(path.join(rootPath, retried.data.originalRelativePath!)).equals(mkvBytes)).toBe(true);
    expect(broadcastAssetsUpdated).toHaveBeenCalledTimes(1);
  });

  it("#165 copies a healed workspace video and rejects escaping original paths and symlinks", async () => {
    const rootPath = makeTempDir("nomi-video-workspace-target-");
    const { id: targetProjectId } = createProject({ rootPath, name: "Target", payload: {} });
    const relative = "footage/legacy.avi";
    fs.mkdirSync(path.join(projectRoot, "footage"), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, relative), aviBytes);
    const healed = await ensurePlayableAsset({ url: localAssetUrl(workspaceId, relative) }) as AssetRecord;
    expect(healed.data.originalRelativePath).toBe(relative);
    const request = { sourceProjectId: workspaceId, targetProjectId, relativePath: path.relative(projectRoot, healed.data.absolutePath) };
    const sidecar = healed.data.absolutePath + ".meta";
    const original = fs.readFileSync(sidecar, "utf8");
    const outside = path.join(makeTempDir("nomi-video-external-"), "outside.avi");
    fs.writeFileSync(outside, aviBytes);
    // Windows 普通用户能建目录联接，不能保证能建文件符号链接。两者都必须挡住项目外的原片。
    const escaped = process.platform === "win32" ? path.join("escape", "outside.avi") : "escape.avi";
    if (process.platform === "win32") fs.symlinkSync(path.dirname(outside), path.join(projectRoot, "escape"), "junction");
    else fs.symlinkSync(outside, path.join(projectRoot, escaped));
    fs.writeFileSync(path.join(projectRoot, "fake.avi"), "not a video");
    try {
      for (const originalRelativePath of [outside, path.relative(projectRoot, outside), escaped]) {
        fs.writeFileSync(sidecar, JSON.stringify({ ...JSON.parse(original), originalRelativePath }));
        await expect(copyProjectAsset(request)).rejects.toThrow(/unsafe|escapes source project/);
      }
      fs.writeFileSync(sidecar, JSON.stringify({ ...JSON.parse(original), originalRelativePath: "fake.avi" }));
      await expect(copyProjectAsset(request)).rejects.toThrow("Invalid playback original");
      expect(collectFilesRecursively(path.join(rootPath, "assets"))).toEqual([]);
    } finally { fs.writeFileSync(sidecar, original); }
    const copied = await copyProjectAsset(request) as AssetRecord;
    expect(fs.readFileSync(path.join(rootPath, copied.data.originalRelativePath!)).equals(aviBytes)).toBe(true);
    expect(fs.readFileSync(copied.data.absolutePath).equals(fs.readFileSync(healed.data.absolutePath))).toBe(true);
    expect(copied.data.playbackNormalizedFrom).toBe("codec:mpeg4");
  });

  it("#165 keeps a repaired generated original in its verified bucket and publishes the pair once", async () => {
    const rootPath = makeTempDir("nomi-video-generated-target-");
    const { id: targetProjectId } = createProject({ rootPath, name: "Target", payload: {} });
    const source = await writeGeneratedAsset(workspaceId, aviBytes, "generated.avi", "video/x-msvideo",
      { kind: "generated", providerTaskId: "task-165" }, "video") as AssetRecord;
    const healed = await ensurePlayableAsset({ url: source.data.url }) as AssetRecord;
    const request = { sourceProjectId: workspaceId, targetProjectId, relativePath: path.relative(projectRoot, healed.data.absolutePath) };
    const stat = fs.statSync;
    const failOriginal = vi.spyOn(fs, "statSync").mockImplementation((file, options) => {
      if (String(file).startsWith(rootPath) && String(file).endsWith("generated.avi")) throw new Error("original stat failed");
      return stat(file, options);
    });
    vi.mocked(broadcastAssetsUpdated).mockClear();
    try {
      await expect(copyProjectAsset(request)).rejects.toThrow("original stat failed");
    } finally { failOriginal.mockRestore(); }
    expect(collectFilesRecursively(path.join(rootPath, "assets"))).toEqual([]);
    expect(broadcastAssetsUpdated).not.toHaveBeenCalled();
    const copied = await copyProjectAsset(request) as AssetRecord;
    expect(copied.data.originalRelativePath).toMatch(/^assets\/generated\//);
    const original = path.join(rootPath, copied.data.originalRelativePath!);
    expect(fs.readFileSync(original).equals(aviBytes)).toBe(true);
    expect(JSON.parse(fs.readFileSync(original + ".meta", "utf8"))).toMatchObject({ kind: "generated", providerTaskId: "task-165" });
    expect(broadcastAssetsUpdated).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("#165 copies a normalized MP4 with its destination original (reuse=%s)", async reuse => {
    const rootPath = makeTempDir("nomi-video-target-");
    const { id: targetProjectId } = createProject({ rootPath, name: "Target", payload: {} });
    const source = await importLocalFile({ projectId: workspaceId, bytes: mkvBytes,
      fileName: "clip.mkv", contentType: "video/x-matroska" }) as AssetRecord;
    const existing = reuse ? await writeAsset(targetProjectId, mkvBytes, "existing.mkv", "video/x-matroska", { kind: "upload" }) as AssetRecord : null;
    const copy = () => copyProjectAsset({ sourceProjectId: workspaceId, targetProjectId,
      relativePath: path.relative(projectRoot, source.data.absolutePath) }) as Promise<AssetRecord>;
    const target = await copy();
    const meta = JSON.parse(fs.readFileSync(target.data.absolutePath + ".meta", "utf8"));
    expect(meta.originalRelativePath).toBe(target.data.originalRelativePath);
    const original = path.join(rootPath, meta.originalRelativePath);
    if (existing) expect(original).toBe(existing.data.absolutePath);
    expect(fs.readFileSync(original).equals(mkvBytes)).toBe(true);
    expect(fs.readFileSync(target.data.absolutePath).equals(fs.readFileSync(source.data.absolutePath))).toBe(true);
    expect((await copy()).data.absolutePath).toBe(target.data.absolutePath);
  });

  it.each(["bytes", "native"])("review #165 — %s keeps the source linked to its playable MP4", async entry => {
    const sourcePath = path.join(makeTempDir("nomi-video-original-"), "keep.mkv");
    fs.writeFileSync(sourcePath, mkvBytes);
    const asset = await importLocalFile({
      projectId: workspaceId, fileName: "keep.mkv", contentType: "video/x-matroska",
      ...(entry === "bytes" ? { bytes: mkvBytes } : { sourcePath }),
    }, { allowSourcePath: true }) as AssetRecord;
    expect(asset.warning).toBeUndefined();
    expect(asset.data.playbackNormalizedFrom).toBe("container:mkv");
    expect(asset.data.originalRelativePath).toMatch(/^assets\/imported\/.+\.mkv$/);
    const meta = JSON.parse(fs.readFileSync(asset.data.absolutePath + ".meta", "utf8"));
    expect(meta.originalRelativePath).toBe(asset.data.originalRelativePath);
    const original = path.join(projectRoot, asset.data.originalRelativePath!);
    expect(fs.readFileSync(original).equals(mkvBytes)).toBe(true);
    expect(videoPacketMd5(asset.data.absolutePath)).toBe(videoPacketMd5(original));
  });

  it("mpeg4 AVI 导入 → 落盘即 h264 MP4，可播（群反馈根治主路径）", async () => {
    const asset = (await importLocalFile({
      projectId: workspaceId,
      bytes: aviBytes,
      contentType: "video/x-msvideo",
      fileName: "clip.avi",
    })) as AssetRecord;
    expect(asset.data.absolutePath.endsWith("clip.mp4")).toBe(true);
    expect(asset.data.contentType).toBe("video/mp4");
    expect(asset.data.playbackNormalizedFrom).toBe("codec:mpeg4");
    const probe = await probeMediaMetadata(asset.data.absolutePath);
    expect(probe.videoCodec).toBe("h264");
  }, 60_000);

  it("h264 MP4 导入 → 原样直落，不白转", async () => {
    const asset = (await importLocalFile({
      projectId: workspaceId,
      bytes: mp4Bytes,
      contentType: "video/mp4",
      fileName: "modern.mp4",
    })) as AssetRecord;
    expect(asset.data.playbackNormalizedFrom).toBeUndefined();
    expect(fs.readFileSync(asset.data.absolutePath).length).toBe(mp4Bytes.length);
  }, 60_000);

  it("登记的真实 H.264 镜头派生 MKV → 只换容器，视频包逐字节没动", async () => {
    const asset = (await importLocalFile({
      projectId: workspaceId,
      bytes: mkvBytes,
      contentType: "video/x-matroska",
      fileName: "real-shot.mkv",
    })) as AssetRecord;
    expect(asset.data.playbackNormalizedFrom).toBe("container:mkv");
    expect((await probeMediaMetadata(asset.data.absolutePath)).videoCodec).toBe("h264");
    expect(videoPacketMd5(asset.data.absolutePath)).toBe(videoPacketMd5(REAL_SHOT));
  }, 60_000);

  // 换容器只换「换得进 MP4、换完放得了」的；用打包的 ffmpeg 真换一遍，换不进去就会退回放不了的原片。
  it("H.264 + FLAC 的 MKV → 只换容器、音轨转 AAC（FLAC 进 MP4 要 -strict -2，原样拷就失败）", async () => {
    const bytes = deriveFromRegistered(REAL_SHOT_WITH_AUDIO, "flac-audio.mkv", ["-map", "0:v:0", "-map", "0:a:0", "-c:v", "copy", "-c:a", "flac"]);
    const asset = (await importLocalFile({ projectId: workspaceId, bytes, contentType: "video/x-matroska", fileName: "flac-audio.mkv" })) as AssetRecord;
    expect(asset.data.playbackNormalizedFrom).toBe("container:mkv");
    const probe = await probeMediaMetadata(asset.data.absolutePath);
    expect([probe.videoCodec, probe.audioCodec]).toEqual(["h264", "aac"]);
    // 视频包和登记素材逐字节相同 = 没走整段重编码（不拿墙钟判快慢，见 check:test-waits）。
    expect(videoPacketMd5(asset.data.absolutePath)).toBe(videoPacketMd5(REAL_SHOT_WITH_AUDIO));
  }, 120_000);

  it("H.264 + Opus 的 MKV → 视频原样拷贝，Opus 转 AAC 以兼容 Chromium 播放 MP4", async () => {
    const bytes = deriveFromRegistered(REAL_SHOT_WITH_AUDIO, "opus-audio.mkv", ["-map", "0:v:0", "-map", "0:a:0", "-c:v", "copy", "-c:a", "libopus", "-b:a", "96k"]);
    const asset = (await importLocalFile({ projectId: workspaceId, bytes, contentType: "video/x-matroska", fileName: "opus-audio.mkv" })) as AssetRecord;
    expect(asset.data.playbackNormalizedFrom).toBe("container:mkv");
    const probe = await probeMediaMetadata(asset.data.absolutePath);
    expect([probe.videoCodec, probe.audioCodec]).toEqual(["h264", "aac"]);
    expect(videoPacketMd5(asset.data.absolutePath)).toBe(videoPacketMd5(REAL_SHOT_WITH_AUDIO));
  }, 120_000);

  it("VP8 的 MKV → MP4 不收 VP8，走整段重编码成 H.264", async () => {
    const bytes = deriveFromRegistered(REAL_SHOT, "vp8.mkv", ["-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "400k"]);
    const asset = (await importLocalFile({ projectId: workspaceId, bytes, contentType: "video/x-matroska", fileName: "vp8.mkv" })) as AssetRecord;
    expect(asset.data.playbackNormalizedFrom).toBe("container:mkv");
    expect((await probeMediaMetadata(asset.data.absolutePath)).videoCodec).toBe("h264");
  }, 120_000);

  it("损坏字节标视频导入 → 回退原样不挡导入（渲染侧守卫兜底报错）", async () => {
    const garbage = Buffer.from("not a real video at all — corrupted payload");
    const asset = (await importLocalFile({
      projectId: workspaceId,
      bytes: garbage,
      contentType: "video/mp4",
      fileName: "broken.mp4",
    })) as AssetRecord;
    expect(asset.data.playbackNormalizedFrom).toBeUndefined();
    expect(fs.readFileSync(asset.data.absolutePath).equals(garbage)).toBe(true);
  }, 60_000);
});

describe("懒自愈（ensurePlayableAsset）", () => {
  // 每例一份旧项目，避免同字节去重复用上一例的播放副本。直接入库原片，不走新版导入归一化。
  async function plantLegacyAvi(fileName: string) {
    const rootPath = makeTempDir("nomi-video-legacy-project-");
    const { id } = createProject({ rootPath, name: "Legacy video", payload: {} });
    const asset = await writeAsset(id, aviBytes, fileName, "video/x-msvideo", { kind: "upload" }) as AssetRecord;
    expect(asset.data.playbackNormalizedFrom).toBeUndefined();
    return asset;
  }

  it("存量播不了的资产 → 转码出新 MP4 资产；已可播 → null（一次收敛）", async () => {
    const planted = await plantLegacyAvi("stale.avi");
    expect(planted.data.absolutePath.endsWith("stale.avi")).toBe(true);
    expect(fs.readFileSync(planted.data.absolutePath).equals(aviBytes)).toBe(true);

    const healed = (await ensurePlayableAsset({ url: planted.data.url })) as AssetRecord | null;
    expect(healed).not.toBeNull();
    expect(healed!.data.absolutePath.endsWith(".mp4")).toBe(true);
    expect(healed!.data.playbackNormalizedFrom).toBe("codec:mpeg4");
    const probe = await probeMediaMetadata(healed!.data.absolutePath);
    expect(probe.videoCodec).toBe("h264");
    // 原文件保留（导出/上游引用不受影响）
    expect(fs.existsSync(planted.data.absolutePath)).toBe(true);

    // 新资产已可播 → 再自愈返回 null（渲染侧一次性防环之外的第二道收敛保证）
    expect(await ensurePlayableAsset({ url: healed!.data.url })).toBeNull();
  }, 60_000)

  it("注入不可播放 codec → 整段重编码并发出单调进度", async () => {
    const fixtureDir = makeTempDir("nomi-video-norm-progress-");
    const inputPath = path.join(fixtureDir, "source.mp4");
    fs.writeFileSync(inputPath, mp4Bytes);
    const progress: number[] = [];
    const result = await transcodeFileToPlayableMp4IfNeeded(inputPath, "source.mp4", {
      projectRoot: fixtureDir,
      playableCodecs: new Set(),
      onProgress: (ratio) => progress.push(ratio),
    }, async ({ outputPath, reason }) => ({ reason, codec: (await probeMediaMetadata(outputPath)).videoCodec }));
    expect(result?.reason).toBe("codec:h264");
    expect(progress.length).toBeGreaterThan(1);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(result?.codec).toBe("h264");
    expect(fs.readdirSync(fixtureDir)).toEqual(["source.mp4"]);
  }, 60_000)

  // 转码进行中的取消 / 退出（按 PID 查进程、查临时目录）在 importTranscodeLifecycle.integration.test.ts。

  it("同一份坏资产被多个播放面各触发一次 → 复用同一份转码产物，不重复转码也不堆副本", async () => {
    // 守卫已从画布节点提到各播放面共用（时间轴/大图/预览…），同一份坏资产会被反复触发自愈。
    const planted = await plantLegacyAvi("shared-across-surfaces.avi");

    const first = (await ensurePlayableAsset({ url: planted.data.url })) as AssetRecord;
    const second = (await ensurePlayableAsset({ url: planted.data.url })) as AssetRecord;
    const third = (await ensurePlayableAsset({ url: planted.data.url })) as AssetRecord;
    expect(second.data.url).toBe(first.data.url);
    expect(third.data.url).toBe(first.data.url);

    // 内容身份目录里只落一份 MP4。
    const producedDir = path.dirname(first.data.absolutePath);
    const copies = fs
      .readdirSync(producedDir)
      .filter((name) => name.endsWith(".mp4"));
    expect(copies).toHaveLength(1);

    // 产物被删（用户清理/同步冲突）→ 标记失效，下次自愈重新转出来，不能死在缓存上。
    fs.rmSync(first.data.absolutePath, { force: true });
    const reheal = (await ensurePlayableAsset({ url: planted.data.url })) as AssetRecord | null;
    expect(reheal).not.toBeNull();
    expect(fs.existsSync(reheal!.data.absolutePath)).toBe(true);
  }, 60_000)

  it("非 nomi-local / 不存在的 URL → null", async () => {
    expect(await ensurePlayableAsset({ url: "https://cdn.example.com/x.mp4" })).toBeNull();
    expect(await ensurePlayableAsset({ url: "nomi-local://asset/no-such-project/assets/x.mp4" })).toBeNull();
  });
});
