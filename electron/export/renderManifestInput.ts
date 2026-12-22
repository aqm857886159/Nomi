// 渲染层交来的清单 → 能喂给 FFmpeg 的清单。导出和看成片读的是同一份：同一条片子，两边看到同一批素材。
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { absolutePathFromLocalAssetUrlAnyProject } from "../assets/localAssetFile";
import { logWarn } from "../logging/logger";
import type { NomiRenderManifestV1 } from "./exportManifest";
import type { FfmpegTextOverlayInput } from "./ffmpegTextOverlayGraph";

/** 素材为什么拿不到：没有文件（没生成、被删），或者还是网页链接、没存到本机。 */
export type Unavailable = "no_file" | "web_link";

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function profileWithAudio(rawProfile: Record<string, unknown>, anyHasAudio: boolean): NomiRenderManifestV1["profile"] {
  return {
    ...(rawProfile as NomiRenderManifestV1["profile"]),
    audioCodec: anyHasAudio ? ("aac" as const) : ("none" as const),
    audioMode: anyHasAudio ? ("mixdown" as const) : ("mute" as const),
    ...(anyHasAudio ? { audioBitrateKbps: 192 } : {}),
  } satisfies NomiRenderManifestV1["profile"];
}

/** 读不成清单（缺字段、帧率或时长不合法）返回 null；拿不到的素材列在 `unavailable`，由调用方决定怎么办。 */
export function readRenderManifest(raw: unknown, projectId: string): { manifest: NomiRenderManifestV1; unavailable: Map<string, Unavailable> } | null {
  if (!isPlainRecord(raw)) return null;
  const { timeline, profile, assets } = raw;
  if (!isPlainRecord(timeline) || !isPlainRecord(profile) || !isPlainRecord(assets)) return null;
  if (!Array.isArray(timeline.tracks)) return null;

  const resolved: NomiRenderManifestV1["assets"] = {};
  const unavailable = new Map<string, Unavailable>();
  for (const [id, asset] of Object.entries(assets)) {
    if (!isPlainRecord(asset)) return null;
    const { kind, url } = asset;
    if (kind !== "image" && kind !== "video" && kind !== "audio") return null;
    // 信 URL 自带 projectId(C4)：跨项目拖进来的素材也能用。
    const absolutePath = absolutePathFromLocalAssetUrlAnyProject(url);
    if (!absolutePath) unavailable.set(id, typeof url === "string" && url && !url.startsWith("nomi-local:") ? "web_link" : "no_file");
    resolved[id] = { id, kind, absolutePath: absolutePath ?? "" };
  }

  const fps = Number(timeline.fps);
  const durationFrames = Number(timeline.durationFrames);
  if (!Number.isFinite(fps) || fps <= 0 || !Number.isFinite(durationFrames) || durationFrames <= 0) return null;
  return {
    unavailable,
    manifest: {
      version: 1,
      projectId,
      createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
      timeline: {
        fps, durationFrames, range: { startFrame: 0, endFrame: durationFrames },
        tracks: timeline.tracks as NomiRenderManifestV1["timeline"]["tracks"],
        ...(Array.isArray(timeline.transitions) ? { transitions: timeline.transitions as NomiRenderManifestV1["timeline"]["transitions"] } : {}),
      },
      profile: profileWithAudio(profile, false),
      assets: resolved,
    },
  };
}

/** 从 raw manifest 的 textOverlays 把每条字幕 PNG（base64）落成 dir 下的临时 PNG，返回 filtergraph overlay 输入。 */
export async function writeTextOverlayFiles(rawManifest: unknown, dir: string): Promise<FfmpegTextOverlayInput[]> {
  if (!isPlainRecord(rawManifest) || !Array.isArray(rawManifest.textOverlays)) return [];
  const out: FfmpegTextOverlayInput[] = [];
  for (const [index, overlay] of rawManifest.textOverlays.entries()) {
    if (!isPlainRecord(overlay)) continue;
    const base64 = typeof overlay.pngBase64 === "string" ? overlay.pngBase64 : "";
    const startFrame = Number(overlay.startFrame);
    const endFrame = Number(overlay.endFrame);
    if (!base64 || !Number.isFinite(startFrame) || !Number.isFinite(endFrame) || endFrame <= startFrame) continue;
    const filePath = path.join(dir, `text-overlay-${index}.png`);
    try {
      await writeFile(filePath, Buffer.from(base64, "base64"));
      out.push({ path: filePath, startFrame, endFrame });
    } catch (error) {
      logWarn("export", "text-overlay-write-failed", { index }, error);
    }
  }
  return out;
}
