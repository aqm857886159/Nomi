// 「去剪映接着改」的主进程流程：找剪映 → 认素材 → 查空间 → 写草稿。同一时间只做一份。
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";

import { locateLocalAssets } from "../../assets/localAssetFile";
import { logError, logWarn } from "../../logging/logger";
import { getSettingsRoot } from "../../settings/settingsRoot";
import type { JianyingSendRequest, JianyingSendResult } from "../../shared/contracts/jianyingTypes";
import { assertValidManifest, type NomiRenderManifestV1 } from "../exportManifest";
import { resolveFfmpegPath } from "../ffmpegRunner";
import { probeMediaMetadata, resolveFfprobePath } from "../mediaProbe";
import {
  assertDiskSpace,
  capcutCompileRunner,
  createStaging,
  claimDraftName,
  findJianying,
  JianyingDiskFullError,
  publishDraft,
  recordOwned,
  removeOwned,
  removeRecordedLeftover,
  type CompileRunner,
  type Owned,
} from "./jianyingDraft";
import { buildJianyingSpec, type JianyingSource } from "./jianyingSpec";

let running: AbortController | null = null;

export function cancelJianyingSend(): void {
  running?.abort();
}

function defaultCompileRunner(): CompileRunner {
  const packageDir = path.dirname(createRequire(__filename).resolve("capcut-cli/package.json"));
  // 打包后它在 asar 外面（package.json 的 asarUnpack），子进程才能按普通文件读。
  const cliPath = path.join(packageDir, "dist/index.js").replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  return capcutCompileRunner({ execPath: process.execPath, cliPath, ffprobePath: resolveFfprobePath() });
}

async function writeBlackImage(target: string, width: number, height: number, signal: AbortSignal): Promise<void> {
  await promisify(execFile)(
    resolveFfmpegPath(),
    ["-loglevel", "error", "-f", "lavfi", "-i", `color=c=black:s=${width}x${height}`, "-frames:v", "1", target],
    { signal },
  );
}

type RawManifest = Omit<NomiRenderManifestV1, "assets"> & { assets: Record<string, { id: string; kind: "image" | "video" | "audio"; url?: unknown }> };

const clipIdsUsing = (manifest: RawManifest, assetIds: ReadonlySet<string>): string[] =>
  manifest.timeline.tracks.flatMap((track) => track.clips.filter((clip) => clip.assetId && assetIds.has(clip.assetId)).map((clip) => clip.id));

export async function sendToJianying(
  request: JianyingSendRequest,
  deps: { compile?: CompileRunner; now?: Date; locate?: typeof findJianying } = {},
): Promise<JianyingSendResult> {
  if (running) return { ok: false, code: "busy" };
  const controller = new AbortController();
  running = controller;
  const { signal } = controller;
  const owned: Owned = {};
  let recordPath: string | null = null;
  // 草稿文件夹的位置不进日志：报错文字里出现就抹掉。
  let draftsDir: string | null = null;
  try {
    const home = await (deps.locate ?? findJianying)();
    if (home.state !== "ready") return { ok: false, code: home.state };
    draftsDir = home.draftsDir;

    const raw = request.manifest as RawManifest;
    const assets: NomiRenderManifestV1["assets"] = {};
    const missing = new Set<string>();
    const entries = Object.entries(raw.assets);
    // 和成片导出问的是同一个函数（信地址自带的项目编号）。
    const files = await locateLocalAssets(entries.map(([, asset]) => asset.url));
    entries.forEach(([assetId, asset], index) => {
      const file = files[index];
      if (file?.state !== "present") missing.add(assetId);
      else assets[assetId] = { id: assetId, kind: asset.kind, absolutePath: file.absolutePath };
    });
    if (missing.size > 0) return { ok: false, code: "asset_missing", clipIds: clipIdsUsing(raw, missing) };
    const manifest: NomiRenderManifestV1 = { ...(raw as unknown as NomiRenderManifestV1), assets };
    assertValidManifest(manifest);

    const sources: Record<string, JianyingSource> = {};
    for (const [assetId, asset] of Object.entries(assets)) {
      signal.throwIfAborted();
      try {
        sources[assetId] = await probeMediaMetadata(asset.absolutePath, { signal });
      } catch (error) {
        signal.throwIfAborted();
        logError("export", "jianying_probe_failed", error, { projectId: request.projectId });
        return { ok: false, code: "asset_unreadable", clipIds: clipIdsUsing(raw, new Set([assetId])) };
      }
    }

    recordPath = path.join(getSettingsRoot(), "jianying-staging.json");
    await removeRecordedLeftover(recordPath);
    const staging = await createStaging(home.draftsDir);
    owned.staging = staging;
    await recordOwned(owned, recordPath);
    await assertDiskSpace(Object.values(assets).map((asset) => asset.absolutePath), staging);
    const draftsRoot = await fs.promises.realpath(home.draftsDir);
    const name = await claimDraftName(request.title, deps.now ?? new Date(), draftsRoot);
    owned.claim = path.join(draftsRoot, name);
    await recordOwned(owned, recordPath);
    const blackImagePath = path.join(staging, "nomi-black.png");
    await writeBlackImage(blackImagePath, manifest.profile.width, manifest.profile.height, signal);
    const { spec, differences } = buildJianyingSpec({ name, manifest, sources, textLayers: request.textLayers, blackImagePath });
    await publishDraft({ staging, draftsDir: home.draftsDir, name, spec, compile: deps.compile ?? defaultCompileRunner(), signal });
    return { ok: true, draftName: name, differences };
  } catch (error) {
    if (signal.aborted) return { ok: false, code: "cancelled" };
    if (error instanceof JianyingDiskFullError) return { ok: false, code: "disk_full", missingMb: error.missingMb };
    const message = error instanceof Error ? error.message : String(error);
    const detail = (draftsDir ? message.replaceAll(path.dirname(draftsDir), "<drafts>") : message).slice(0, 300);
    logError("export", "jianying_send_failed", new Error(detail), { projectId: request.projectId });
    return { ok: false, code: "failed", detail };
  } finally {
    if (recordPath) await removeOwned(owned, recordPath);
    if (running === controller) running = null;
  }
}
