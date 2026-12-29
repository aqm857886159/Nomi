import { createHash } from "node:crypto";
import { z } from "zod";
import {
  frameImagePlanSchema,
  frameTransitionSchema,
  mergeLegacyKeyframeWithArchivedFrames,
  shotEndpointChoiceSchema,
  shotFrameSchema,
  type FrameImagePlan,
  type FrameTransition,
  type ShotEndpointChoice,
  type ShotFrame,
} from "../shared/storyboard/shotFrames";
import { stableShotId } from "../shared/storyboard/storyboardSubjectIdentity";
import { protectTimelineAspects } from "./workspaceTimelineAspects";

// 0.25.1 存盘时按旧 planShotSchema 重建 payload（剥掉不认得的新键），却会保留清单外层字段
// （workspaceManifest.ts:407 `merged = { ...(mainRawBaseline ?? {}), ...nextRaw }`）。
// 这里仅带走旧版会丢的多画面字段（frames / frameTransitions / endpointChoice / inactiveFirstFrameDraft）。
// 清单是唯一提交点，payload 里的镜头已有新字段时永远以它为准；风格与 workspaceTimelineAspects.ts 一致。
type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => !!value && typeof value === "object" && !Array.isArray(value);
const digest = (tuple: unknown[]) => createHash("sha256").update(JSON.stringify(tuple)).digest("hex");
const owner = (record: Row) => digest([record.id, record.immutableProjectUuid, record.projectGeneration]);
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);

const shotBundleSchema = z.object({
  frames: z.array(shotFrameSchema).optional(),
  frameTransitions: z.array(frameTransitionSchema).optional(),
  endpointChoice: shotEndpointChoiceSchema.optional(),
  inactiveFirstFrameDraft: frameImagePlanSchema.optional(),
}).strict();

const archiveSchema = z.object({
  owner: fingerprint,
  // documentId -> designId -> stableShotId -> bundle
  designs: z.record(z.record(z.record(shotBundleSchema))),
}).strict();

type ShotBundle = z.infer<typeof shotBundleSchema>;
type Archive = z.infer<typeof archiveSchema>;

function hasCanonicalFrameData(shot: Row): boolean {
  return (Array.isArray(shot.frames) && shot.frames.length > 0)
    || (Array.isArray(shot.frameTransitions) && shot.frameTransitions.length > 0)
    || shot.endpointChoice !== undefined
    || shot.inactiveFirstFrameDraft !== undefined;
}

function captureBundle(shot: Row): ShotBundle | undefined {
  if (!hasCanonicalFrameData(shot)) return undefined;
  const candidate: Record<string, unknown> = {};
  if (Array.isArray(shot.frames) && shot.frames.length > 0) candidate.frames = shot.frames;
  if (Array.isArray(shot.frameTransitions) && shot.frameTransitions.length > 0) candidate.frameTransitions = shot.frameTransitions;
  if (shot.endpointChoice !== undefined) candidate.endpointChoice = shot.endpointChoice;
  if (shot.inactiveFirstFrameDraft !== undefined) candidate.inactiveFirstFrameDraft = shot.inactiveFirstFrameDraft;
  const parsed = shotBundleSchema.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

function shotKeyOf(shot: Row): string | undefined {
  if (typeof shot.index !== "number" || !Number.isInteger(shot.index)) return undefined;
  return stableShotId({
    index: shot.index,
    ...(typeof shot.shotId === "string" ? { shotId: shot.shotId } : {}),
  });
}

function capture(record: Row): Archive | undefined {
  const payload = isRow(record.payload) ? record.payload : undefined;
  const byDoc = payload && isRow(payload.storyboardDesignsByDocumentId) ? payload.storyboardDesignsByDocumentId : undefined;
  if (!byDoc) return undefined;
  const designs: Archive["designs"] = {};
  let count = 0;
  for (const [docId, list] of Object.entries(byDoc)) {
    if (!Array.isArray(list)) continue;
    for (const design of list) {
      if (!isRow(design) || typeof design.id !== "string" || !design.id) continue;
      const plan = isRow(design.plan) ? design.plan : undefined;
      if (!plan || !Array.isArray(plan.shots)) continue;
      for (const shot of plan.shots) {
        if (!isRow(shot)) continue;
        const shotKey = shotKeyOf(shot);
        if (!shotKey) continue;
        const bundle = captureBundle(shot);
        if (!bundle) continue;
        ((designs[docId] ??= {})[design.id] ??= {})[shotKey] = bundle;
        count += 1;
      }
    }
  }
  return count > 0 ? { owner: owner(record), designs } : undefined;
}

/** 在原始外层合并之后调用。清空所有多画面与草稿后，清除上次的副本，不让已删画面随外层留下。 */
export function protectStoryboardFrames(record: Row, raw?: Row | null, opened?: Row | null): Row {
  // 只改画布视角等操作会沿用锁内读出的同一份分镜表。不要把读时补回的画面顺手写回。
  if (
    raw && opened && isRow(record.payload) && isRow(raw.payload) && isRow(opened.payload)
    && record.payload.storyboardDesignsByDocumentId === opened.payload.storyboardDesignsByDocumentId
    && opened.payload.storyboardDesignsByDocumentId !== raw.payload.storyboardDesignsByDocumentId
  ) {
    return {
      ...record,
      payload: {
        ...record.payload,
        storyboardDesignsByDocumentId: raw.payload.storyboardDesignsByDocumentId,
      },
    };
  }
  const copy = capture(record);
  if (copy) return { ...record, storyboardFramesV1: copy };
  if (!("storyboardFramesV1" in record)) return record;
  const { storyboardFramesV1: _removed, ...rest } = record;
  return rest;
}

/** 合并写入清单全部兼容外层字段（时间轴画幅 + 分镜多画面），供清单提交点单步调用。 */
export function protectManifestSidecars(record: Row, raw?: Row | null, opened?: Row | null): Row {
  return protectStoryboardFrames(protectTimelineAspects(record, raw, opened), raw, opened);
}

function applyBundle(shot: Row, bundle: ShotBundle): Row {
  return {
    ...shot,
    ...(bundle.frames ? { frames: structuredClone(bundle.frames) as ShotFrame[] } : {}),
    ...(bundle.frameTransitions ? { frameTransitions: structuredClone(bundle.frameTransitions) as FrameTransition[] } : {}),
    ...(bundle.endpointChoice ? { endpointChoice: structuredClone(bundle.endpointChoice) as ShotEndpointChoice } : {}),
    ...(bundle.inactiveFirstFrameDraft ? { inactiveFirstFrameDraft: structuredClone(bundle.inactiveFirstFrameDraft) as FrameImagePlan } : {}),
  };
}

/** 只投影到这次读出的 payload。原始清单、备份、同步依据和打开时的项目版本号均不改。 */
export function restoreStoryboardFrames(input: unknown, payload: unknown): unknown {
  if (!isRow(input) || !("storyboardFramesV1" in input) || !isRow(payload)) return payload;
  const byDoc = isRow(payload.storyboardDesignsByDocumentId) ? payload.storyboardDesignsByDocumentId : undefined;
  if (!byDoc) return payload;
  const parsed = archiveSchema.safeParse(input.storyboardFramesV1);
  if (!parsed.success || parsed.data.owner !== owner(input)) return payload;
  const archive = parsed.data;
  let changed = false;
  const nextByDoc: Record<string, unknown> = {};
  for (const [docId, list] of Object.entries(byDoc)) {
    const docArchive = archive.designs[docId];
    if (!docArchive || !Array.isArray(list)) {
      nextByDoc[docId] = list;
      continue;
    }
    nextByDoc[docId] = list.map((design) => {
      if (!isRow(design) || typeof design.id !== "string") return design;
      const designArchive = docArchive[design.id];
      const plan = isRow(design.plan) ? design.plan : undefined;
      if (!designArchive || !plan || !Array.isArray(plan.shots)) return design;
      let designChanged = false;
      const nextShots = plan.shots.map((shot) => {
        if (!isRow(shot)) return shot;
        // payload 已有规范字段时，以 payload 为准。
        if (hasCanonicalFrameData(shot)) return shot;
        const shotKey = shotKeyOf(shot);
        const bundle = shotKey ? designArchive[shotKey] : undefined;
        if (!bundle) return shot;
        // 同一镜既有外层归档又有旧版写回的 keyframe（回到 0.25.1 新开或改了首帧）：
        // 两样都不丢——旧版首帧放第一位、原归档画面按原序跟在后面、编号不撞。
        if (shot.keyframe !== undefined) {
          const merged = mergeLegacyKeyframeWithArchivedFrames(shot.keyframe, bundle);
          if (!merged) return shot;
          designChanged = true;
          changed = true;
          const { keyframe: _legacy, ...shotRest } = shot;
          return { ...shotRest, ...merged };
        }
        designChanged = true;
        changed = true;
        return applyBundle(shot, bundle);
      });
      return designChanged ? { ...design, plan: { ...plan, shots: nextShots } } : design;
    });
  }
  return changed ? { ...payload, storyboardDesignsByDocumentId: nextByDoc } : payload;
}
