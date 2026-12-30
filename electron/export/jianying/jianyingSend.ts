// 「去剪映接着改」的主进程流程：找剪映 → 认素材 → 查空间 → 写草稿。同一时间只做一份。
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { locateLocalAssets } from "../../assets/localAssetFile";
import { desktopT } from "../../desktopStrings";
import { logError, logWarn } from "../../logging/logger";
import { getSettingsRoot } from "../../settings/settingsRoot";
import { asarUnpackedPath } from "../../shared/asarUnpackedPath";
import type { JianyingSendRequest, JianyingSendResult } from "../../shared/contracts/jianyingTypes";
import { assertValidManifest, type NomiRenderManifestV1 } from "../exportManifest";
import { probeExportAsset, probeUnavailable } from "../exportAssetProbe";
import { resolveFfmpegPath } from "../ffmpegRunner";
import { isDiskFull } from "../renderFilm";
import { resolveFfprobePath, runBoundedProcess } from "../mediaProbe";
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
import { buildJianyingSpec, sourceFrames, type JianyingSource } from "./jianyingSpec";

let running: AbortController | null = null;

export function cancelJianyingSend(): void {
  running?.abort();
}

function defaultCompileRunner(): CompileRunner {
  const require = createRequire(__filename);
  // 打包后它在 asar 外面（package.json 的 asarUnpack），子进程才能按普通文件读。
  const cliPath = asarUnpackedPath(path.join(path.dirname(require.resolve("capcut-cli/package.json")), "dist/index.js"));
  return capcutCompileRunner({ execPath: process.execPath, cliPath, ffprobePath: resolveFfprobePath() });
}

async function writeBlackImage(target: string, width: number, height: number, signal: AbortSignal): Promise<void> {
  await runFfmpeg(["-f", "lavfi", "-i", `color=c=black:s=${width}x${height}`, "-frames:v", "1", target], signal);
}

/** 取消时等进程真退出才返回；非零退出带上 ffmpeg 说的原话。 */
async function runFfmpeg(args: string[], signal: AbortSignal): Promise<void> {
  const { code, stderr } = await runBoundedProcess(resolveFfmpegPath(), ["-loglevel", "error", ...args], {
    signal, timeoutMs: 60_000, maxStdoutBytes: 1024, maxStderrBytes: 4096, stderrMode: "tail",
  });
  if (code !== 0) throw new Error(`ffmpeg exited ${code}: ${stderr.trim()}`);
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
  // 清不掉只记一笔：不改这一次的结果，也不许让下一次一直「忙」。记录留着，下次再清。
  const tolerate = (cleanup: Promise<void>) => cleanup.catch((error) => logWarn("export", "jianying_leftover_kept", {}, error));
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
    const lost = raw.timeline.tracks.flatMap((track) => track.clips)
      .filter((clip) => !clip.assetId || missing.has(clip.assetId) || !raw.assets[clip.assetId]).map((clip) => clip.id);
    if (lost.length > 0) return { ok: false, code: "asset_missing", clipIds: lost };
    const manifest: NomiRenderManifestV1 = { ...(raw as unknown as NomiRenderManifestV1), assets };
    assertValidManifest(manifest);

    // 查素材走成片导出的同一个入口；读不出的全部查完再一起点名。
    const sources: Record<string, JianyingSource> = {};
    const broken = new Map<string, unknown>();
    for (const [assetId, asset] of Object.entries(assets)) {
      try {
        signal.throwIfAborted();
        sources[assetId] = await probeExportAsset(asset, signal);
      } catch (error) {
        signal.throwIfAborted();
        logError("export", "jianying_probe_failed", error, { projectId: request.projectId });
        broken.set(assetId, error);
      }
    }
    // 组件起不来不是哪一段的错。
    if ([...broken.values()].some(probeUnavailable)) return { ok: false, code: "failed", sentence: desktopT("export.probeUnavailable") };
    if (broken.size > 0) return { ok: false, code: "asset_unreadable", clipIds: clipIdsUsing(raw, new Set(broken.keys())) };

    recordPath = path.join(getSettingsRoot(), "jianying-staging.json");
    await tolerate(removeRecordedLeftover(recordPath));
    const draftsRoot = await fs.promises.realpath(home.draftsDir);
    const staging = await createStaging(draftsRoot);
    owned.staging = staging;
    await recordOwned(owned, recordPath);
    await assertDiskSpace(Object.values(assets).map((asset) => asset.absolutePath), staging);
    const name = await claimDraftName(request.title, deps.now ?? new Date(), draftsRoot);
    if (process.platform !== "win32") {
      owned.claim = path.join(draftsRoot, name);
      await recordOwned(owned, recordPath);
    }
    const blackImagePath = path.join(staging, "nomi-black.png");
    await writeBlackImage(blackImagePath, manifest.profile.width, manifest.profile.height, signal);
    const lastFrames: Record<string, string> = {};
    for (const [index, asset] of Object.values(assets).entries()) {
      const available = sourceFrames(asset.kind, sources[asset.id], manifest.timeline.fps);
      const runsPast = available !== undefined && asset.kind === "video" && manifest.timeline.tracks.some((track) =>
        track.clips.some((clip) => clip.assetId === asset.id && (clip.sourceStartFrame ?? 0) + clip.endFrame - clip.startFrame > available));
      if (!runsPast) continue;
      lastFrames[asset.id] = path.join(staging, `nomi-last-${index + 1}.png`);
      // 从结尾前一秒起逐帧覆盖同一张图，留下的就是最后一帧。
      await runFfmpeg(["-ss", String(Math.max(0, available / manifest.timeline.fps - 1)), "-i", asset.absolutePath, "-map", "0:v:0", "-update", "1", lastFrames[asset.id]], signal);
    }
    const { spec, differences } = buildJianyingSpec({ name, manifest, sources, textLayers: request.textLayers, blackImagePath, lastFrames });
    await publishDraft({ staging, draftsDir: draftsRoot, name, spec, compile: deps.compile ?? defaultCompileRunner(), signal });
    return { ok: true, draftName: name, differences };
  } catch (error) {
    if (signal.aborted) return { ok: false, code: "cancelled" };
    if (error instanceof JianyingDiskFullError) return { ok: false, code: "disk_full", missingMb: error.missingMb };
    // 写、复制、编译哪一步满都到这里；中途满的不知道还差多少。
    if (isDiskFull(error)) return { ok: false, code: "disk_full" };
    const message = error instanceof Error ? error.message : String(error);
    const detail = (draftsDir ? message.replaceAll(path.dirname(draftsDir), "<drafts>") : message).slice(0, 300);
    logError("export", "jianying_send_failed", new Error(detail), { projectId: request.projectId });
    return { ok: false, code: "failed", detail };
  } finally {
    if (recordPath) await tolerate(removeOwned(owned, recordPath));
    running = null;
  }
}
