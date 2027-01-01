// 镜头身份、标题和编排字段只供展示与编排，不能进供应商请求。投影用 generationShotEnvelopeOf 整体搬运，
// 避免翻译、密封、门卡或持久化逐字段重建时丢失标题。换模型或改候选版本也须保留这些字段。
import type { PlanShot } from "./storyboard/storyboardPlan";
import type { LegacyKeyframeInput } from "./storyboard/shotFrames";
import { projectPromptForDisplay } from "./storyboard/promptMentions";
import { isShotStill, takesPlanCards, type PlanCardKind } from "./visualAnchorKind";

// 加字段时只改本文件的类型 + 键名常量，两者由下面那行编译期断言钉在一起，漏改当场报错。

/** 信封字段名（各支键名的并集）。运行时可枚举——贯通测试靠它做穷尽性检查，不许手抄第二份。 */
export const GENERATION_SHOT_ENVELOPE_KEYS = ["shotId", "role", "included", "title", "anchorKind", "anchorIds", "sceneId", "keyframe", "learnedFrom"] as const;

export type GenerationShotEnvelopeKey = (typeof GENERATION_SHOT_ENVELOPE_KEYS)[number];

type EnvelopeBase = {
  /** 这一镜的稳定身份；进子合同，也是 jobId / 幂等键的来源。 */
  shotId: string;
  /** 试拍/分批的勾选：密封的合同只覆盖 included 的镜。缺省 = 算数。 */
  included?: boolean;
  /** 模型拟的短标题（如「日落前的一分钟」）。画布节点标签与花钱卡那行都读它。 */
  title?: string;
};

/**
 * `anchor` = 定妆/场景参考图（先生成、并拦住后面的视频镜）。`anchorKind` 是起草准入读一次、写进来的视觉锚种类
 * （只有会落成参考卡的角色 / 场景 / 道具，和一镜的静帧才有；文本锚、style 不写）：落地据它建角色 / 场景节点或图片节点。
 * `anchorIds` 只有静帧有：它照着那一镜的人物卡出。
 */
type AnchorShotEnvelope = EnvelopeBase & { role: "anchor"; anchorKind?: PlanCardKind; anchorIds?: readonly string[] };

/**
 * `shot`（或缺省）= 视频镜。`anchorIds` = 起草准入解析后的、本镜引用的视觉锚的 shotId（只作落地的输入：
 * 落地以后依赖只有画布上的边，没有人再把它当依赖读）。
 */
export type ShotAuthorFields = Pick<PlanShot, "sceneId" | "learnedFrom"> & { keyframe?: LegacyKeyframeInput };
type VideoShotEnvelope = EnvelopeBase & ShotAuthorFields & { role?: "shot"; anchorIds?: readonly string[] };
export type ShotAuthorPatch = ShotAuthorFields & { title?: string; anchorIds?: readonly string[] };

/** 优先用拟定标题，图片和锚可取提示词前缀。其余留空，由渲染层的 shotFallbackTitle 按语言兜底。 */
export function shotLabel(shot: { title?: string; role?: string; anchorKind?: string; candidate?: { mode?: string; prompt?: string } }): string {
  const authored = shot.title?.trim() ?? "";
  // 静帧跟着它那一镜叫（渲染层拼「镜头 N · 静帧」），不拿提示词当名字。
  if (authored || isShotStill(shot)) return authored;
  const isStill = shot.role === "anchor" || /image/i.test(shot.candidate?.mode ?? "");
  return isStill ? projectPromptForDisplay(shot.candidate?.prompt ?? "", []).trim().slice(0, 24) : "";
}

export function shotAuthorFields(shot?: ShotAuthorFields): ShotAuthorFields {
  return {
    ...(shot?.sceneId ? { sceneId: shot.sceneId } : {}),
    ...(shot?.keyframe ? { keyframe: structuredClone(shot.keyframe) } : {}),
    ...(shot?.learnedFrom ? { learnedFrom: structuredClone(shot.learnedFrom) } : {}),
  };
}

export type GenerationShotEnvelope = AnchorShotEnvelope | VideoShotEnvelope;

type KeysOfUnion<T> = T extends unknown ? keyof T : never;

/**
 * 编译期把类型与键名常量钉在一起：给任一支加了字段却没加进 `GENERATION_SHOT_ENVELOPE_KEYS`（或反过来），
 * 这一行就报错。这是本文件唯一允许手写字段名的地方。
 */
const _envelopeKeysAreExhaustive: Record<GenerationShotEnvelopeKey, true> & Record<KeysOfUnion<GenerationShotEnvelope>, true> = {
  shotId: true, role: true, included: true, title: true, anchorKind: true, anchorIds: true, sceneId: true, keyframe: true, learnedFrom: true,
};
void _envelopeKeysAreExhaustive;

/**
 * 把信封整只搬过去（只带真正有值的可选字段，形状与各处手写版逐字节一致）。
 * **任何投影镜头的地方都用它**——手写列表下一次还会漏。按支搬：锚支带锚种类（静帧另带它照着的人物卡），视频支带锚 id。
 */
export function generationShotEnvelopeOf(shot: GenerationShotEnvelope): GenerationShotEnvelope {
  const base = {
    shotId: shot.shotId,
    ...(shot.included !== undefined ? { included: shot.included } : {}),
    ...(shot.title ? { title: shot.title } : {}),
  };
  const cards = takesPlanCards(shot) && shot.anchorIds?.length ? { anchorIds: [...shot.anchorIds] } : {};
  if (shot.role === "anchor") {
    return { ...base, role: "anchor", ...(shot.anchorKind ? { anchorKind: shot.anchorKind } : {}), ...cards };
  }
  return {
    ...base,
    ...shotAuthorFields(shot),
    ...(shot.role ? { role: shot.role } : {}),
    ...cards,
  };
}

/** 标题、所属场、首帧和「照着哪一镜」按点名的格子改。空锚列表解除引用，候选请求永远不带这些字段。 */
export function withShotAuthorFields<T extends GenerationShotEnvelope>(shot: T, patch?: ShotAuthorPatch): T {
  if (!patch) return shot;
  const named = patch.title ? { ...shot, title: patch.title } : shot;
  if (isShotStill(named)) return patch.anchorIds ? { ...named, anchorIds: [...patch.anchorIds] } : named;
  if (named.role === "anchor") return named;
  const result = { ...named } as T & VideoShotEnvelope;
  if (patch.sceneId) result.sceneId = patch.sceneId;
  if (patch.keyframe) result.keyframe = { ...result.keyframe, ...structuredClone(patch.keyframe) };
  if (patch.learnedFrom) result.learnedFrom = structuredClone(patch.learnedFrom);
  if (patch.anchorIds?.length) result.anchorIds = [...patch.anchorIds];
  else if (patch.anchorIds) delete result.anchorIds;
  return result;
}
