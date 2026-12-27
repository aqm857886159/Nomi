import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { framingSchema, previewAspectSchema as aspect } from "../shared/agentCapabilities/timelineVisuals";

// 0.25.1 存盘时按旧格式重建整个 payload，却会保留清单外层字段。这里仅带走旧版丢掉的
// 画幅和取景。清单是唯一提交点，时间轴有自己的画幅时永远以它为准。
type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => !!value && typeof value === "object" && !Array.isArray(value);
const digest = (tuple: unknown[]) => createHash("sha256").update(JSON.stringify(tuple)).digest("hex");
const owner = (record: Row) => digest([record.id, record.immutableProjectUuid, record.projectGeneration]);
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const framingIn = z.record(z.union([aspect, z.literal("every")]), framingSchema);
const frame = z.object({ framing: framingSchema.optional(), framingIn: framingIn.optional() });
const header = z.object({
  aspect,
  otherAspects: z.array(aspect).nonempty().max(aspect.options.length - 1),
  viewAspect: aspect.optional(),
});
const sourceFrame = z.number().int().nonnegative();
const span = z.tuple([sourceFrame, sourceFrame]).refine(([start, end]) => start < end);
const savedFrame = frame.extend({ source: span.optional() }).strict();
const archive = header.extend({ owner: fingerprint, frames: z.record(fingerprint, savedFrame) }).strict();
type Archive = z.infer<typeof archive>;

function validRatios(data: z.infer<typeof header>): boolean {
  const ratios = new Set(data.otherAspects);
  return !ratios.has(data.aspect) && ratios.size === data.otherAspects.length && (!data.viewAspect || ratios.has(data.viewAspect));
}

// 同一张卡换了素材，片段编号和节点编号都可能没变。只存指纹，不另存文件名、路径或链接。
function shotKey(clip: Row): string | undefined {
  if (clip.type !== "video" && clip.type !== "image") return;
  const identity = [clip.id, clip.type, clip.sourceNodeId, clip.url];
  if (identity.every(value => typeof value === "string" && value.trim())) return digest(identity);
}

// 旧版可能删掉右半段再拆，沿用同一个片段编号。比素材帧区间，不能用片段在时间轴上的位置。
function sourceSpan(clip: Row): [number, number] | undefined {
  const { frameCount, offsetStartFrame: start, offsetEndFrame: trim } = clip;
  if (clip.type !== "video" || typeof frameCount !== "number" || typeof start !== "number" || typeof trim !== "number") return;
  if (![frameCount, start, trim].every(value => Number.isSafeInteger(value) && value >= 0)) return;
  const end = frameCount - trim;
  if (start < end) return [start, end];
}

function timelineOf(record: Row) {
  const timeline = isRow(record.payload) && record.payload.timeline;
  return isRow(timeline) && timeline.version === 1 && Array.isArray(timeline.tracks) ? timeline : undefined;
}

function capture(record: Row): Archive | undefined {
  const timeline = timelineOf(record);
  if (!timeline || !Array.isArray(timeline.otherAspects)) return;
  const parsed = header.safeParse(timeline);
  if (!parsed.success || !validRatios(parsed.data)) return;
  const frames: Archive["frames"] = {};
  for (const track of timeline.tracks as unknown[]) {
    if (!isRow(track) || !Array.isArray(track.clips)) continue;
    for (const clip of track.clips) {
      if (!isRow(clip) || (!clip.framing && !clip.framingIn)) continue;
      const key = shotKey(clip);
      if (!key) continue;
      const parsedFrame = frame.safeParse(clip);
      if (parsedFrame.success) frames[key] ??= { ...parsedFrame.data, source: sourceSpan(clip) };
    }
  }
  return { ...parsed.data, owner: owner(record), frames };
}

/** 在原始外层合并之后调用。删到只剩一个画幅时，不能让上次的副本随外层字段一起留下。 */
export function protectTimelineAspects(record: Row, raw?: Row | null, opened?: Row | null): Row {
  // 只改画布视角等操作会沿用锁内读出的同一条时间轴。不要把读时补回的取景顺手写回。
  if (raw && opened && isRow(record.payload) && isRow(raw.payload) && isRow(opened.payload) &&
      record.payload.timeline === opened.payload.timeline && opened.payload.timeline !== raw.payload.timeline) {
    return { ...record, payload: { ...record.payload, timeline: raw.payload.timeline } };
  }
  const copy = capture(record);
  if (copy) return { ...record, timelineAspectsV1: copy };
  if (!("timelineAspectsV1" in record)) return record;
  const { timelineAspectsV1: _removed, ...rest } = record;
  return rest;
}

function restoreClip(clip: unknown, copy: Archive, primary: Archive["aspect"]) {
  if (!isRow(clip)) return clip;
  const key = shotKey(clip);
  if (!key) return clip;
  const saved = copy.frames[key];
  if (!saved) return clip;
  // 0.25.1 从素材库追加同一张图会复用编号。和时间轴读盘一样，原编号只归第一镜。
  // copy 是本次解析出的独立副本，消费一次，不改项目原件。
  delete copy.frames[key];
  if ("framingIn" in clip) return clip;
  if (saved.source) {
    const source = sourceSpan(clip);
    if (!source || source[0] >= saved.source[1] || source[1] <= saved.source[0]) return clip;
  }
  const others = { ...saved.framingIn };
  if (saved.framing) others[copy.aspect] = saved.framing;
  const target = others[primary];
  delete others[primary];
  // 旧版换画幅会把上一种的构图原封带过去。只切换时取回此画幅的构图，实际调过则保留新调整。
  const switched = primary !== copy.aspect && target && isDeepStrictEqual(clip.framing, saved.framing);
  return {
    ...clip,
    ...(switched ? { framing: target } : {}),
    ...(Object.keys(others).length ? { framingIn: others } : {}),
  };
}

/** 只投影到这次读出的 payload。原始清单、备份、同步依据和打开时的项目版本号均不改。 */
export function restoreTimelineAspects(input: unknown, payload: unknown): unknown {
  if (!isRow(input) || !("timelineAspectsV1" in input) || !isRow(payload)) return payload;
  const timeline = timelineOf(input);
  if (!timeline || "otherAspects" in timeline || "viewAspect" in timeline) return payload;
  const current = aspect.safeParse(timeline.aspect);
  const parsed = archive.safeParse(input.timelineAspectsV1);
  if (!current.success || !parsed.success || !validRatios(parsed.data) || parsed.data.owner !== owner(input)) return payload;
  const copy = parsed.data;
  const primary = current.data;
  const tracks = (timeline.tracks as unknown[]).map(track => !isRow(track) || !Array.isArray(track.clips)
    ? track
    : { ...track, clips: track.clips.map((clip: unknown) => restoreClip(clip, copy, primary)) });
  return {
    ...payload,
    timeline: {
      ...timeline,
      otherAspects: [copy.aspect, ...copy.otherAspects].filter(ratio => ratio !== primary),
      ...(primary === copy.aspect && copy.viewAspect ? { viewAspect: copy.viewAspect } : {}),
      tracks,
    },
  };
}
