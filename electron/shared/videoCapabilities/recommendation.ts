import type { ArchetypeMode, ArchetypeReferenceSlot, ModelArchetype, ModelParameterControl, ModelParameterControlOption } from "./types";
import { aspectRatioControlKey, aspectRatioControlsOf } from "../aspectRatioValue";
import {
  constrainParameterControls,
  normalizeConditionalParameters,
  validateModeConstraints,
  type ReferenceCounts,
} from "./crossFieldConstraints";
import { nearestNumber } from "./paramConstraints";
import { declaredNumericOptions } from "./paramValue";
import { resolveArchetypeVariant } from "../modelArchetypes/variantResolution";
import { modeTakesAllInputs, slotCountsForMode, type ModeInput } from "../modelArchetypes/modeForInputs";
import { rescopeArchetypeVariant } from "../modelArchetypes/entry";

type Scalar = ModelParameterControlOption["value"];

export type VideoReferenceInput = {
  kind: "image" | "video" | "audio";
  role?: "character" | "first_frame" | "last_frame" | "reference" | "audio";
};

export type VideoGenerationRecommendationInput = {
  prompt?: string;
  references?: readonly VideoReferenceInput[];
  cameraIntent?: "locked" | "pan" | "tilt" | "dolly" | "orbit" | "handheld" | "path";
  preferredFamily?: string;
  goals?: {
    preserveCharacter?: boolean;
    preserveTransition?: boolean;
    useReferenceAudio?: boolean;
    generateAudio?: boolean;
    durationSeconds?: number;
    aspectRatio?: string;
    quality?: "draft" | "balanced" | "final";
  };
};

export type VideoModelCandidate = {
  provider: string;
  modelKey: string;
  label: string;
  archetype: ModelArchetype;
  variantId?: string;
  variantChoices?: readonly { id: string; label: string; modelKey: string }[];
};

export type VideoGenerationRecommendation = {
  provider: string;
  modelKey: string;
  label: string;
  variantId?: string;
  modeId: string;
  modeLabel: string;
  params: Record<string, Scalar>;
  editableParams: string[];
  reasons: string[];
  limitations: string[];
  score: number;
};

export type VideoGenerationRecommendationResult = {
  recommendations: VideoGenerationRecommendation[];
  nextAction?: string;
};

type ReferenceSummary = {
  hasAny: boolean;
  first: number;
  last: number;
  images: number;
  videos: number;
  audios: number;
  characterImages: number;
};

const slotForKind = (mode: ArchetypeMode, kind: ArchetypeReferenceSlot["kind"]): ArchetypeReferenceSlot | undefined =>
  mode.slots.find((slot) => slot.kind === kind);

const summarizeReferences = (references: readonly VideoReferenceInput[]): ReferenceSummary => ({
  hasAny: references.length > 0,
  first: references.filter((reference) => reference.role === "first_frame").length,
  last: references.filter((reference) => reference.role === "last_frame").length,
  images: references.filter((reference) => reference.kind === "image" && !["first_frame", "last_frame"].includes(reference.role ?? "")).length,
  videos: references.filter((reference) => reference.kind === "video").length,
  audios: references.filter((reference) => reference.kind === "audio").length,
  characterImages: references.filter((reference) => reference.kind === "image" && reference.role === "character").length,
});

// 推荐保留明确的首尾帧和角色用途，不把普通视频截成首帧。只有模型没有普通图槽时，
// 单张未指定用途的图片才交给首帧槽。每个方式实际能接几件由 modeForInputs 分配。
function recommendationInputs(references: readonly VideoReferenceInput[], modes: readonly ArchetypeMode[]): ModeInput[] {
  const singleFrame = references.length === 1 && !modes.some((mode) => slotForKind(mode, "image_ref"));
  return references.map(({ kind, role }): ModeInput => {
    if (role === "first_frame" || role === "last_frame") return { asset: kind, slots: kind === "image" ? [role] : [] };
    if (kind === "video") return { asset: kind, slots: ["video_ref", "source_video"] };
    if (kind === "audio") return { asset: kind, slots: ["audio_ref"] };
    const plain = role === undefined || role === "reference";
    return { asset: kind, slots: plain && singleFrame ? ["first_frame"] : ["image_ref"] };
  });
}

/**
 * 这个档案声明过的全部变体 id（含别名指向的 id，去重、保声明序）。
 * 拒绝一个变体时要说得出「那合法的是哪些」；认不认得一个 id 由唯一 owner
 * `modelArchetypes/variantResolution.canonicalArchetypeVariantId` 判，这里只负责列清单。
 */
export function videoVariantIdsOf(archetype: ModelArchetype): string[] {
  return [...new Set([
    ...(archetype.variants ?? []).map((variant) => variant.id),
    ...Object.values(archetype.variantIdAliases ?? {}),
  ])];
}

/** 这个候选这一档的方式（按档收窄只在入口一处：候选的档案来自入口，换档也从它的全部档版本重收，不在这里抄一份）。 */
export const effectiveVideoModes = (candidate: VideoModelCandidate): ArchetypeMode[] =>
  rescopeArchetypeVariant(candidate.archetype, { variantId: candidate.variantId, modelId: candidate.modelKey }).modes;

const chooseParamValue = (control: ModelParameterControl, input: VideoGenerationRecommendationInput): Scalar | undefined => {
  const requestedDuration = input.goals?.durationSeconds;
  if (control.key === "duration" && typeof requestedDuration === "number" && Number.isFinite(requestedDuration)) {
    const options = declaredNumericOptions(control);
    if (options.length > 0) return nearestNumber(requestedDuration, options);
    const min = typeof control.min === "number" ? control.min : requestedDuration;
    const max = typeof control.max === "number" ? control.max : requestedDuration;
    return Math.min(max, Math.max(min, requestedDuration));
  }
  const requestedRatio = input.goals?.aspectRatio;
  if (requestedRatio && aspectRatioControlKey(aspectRatioControlsOf([control])) === control.key) {
    const supported = control.options.some((option) => option.value === requestedRatio);
    if (supported) return requestedRatio;
  }
  if (control.key === "resolution" && input.goals?.quality) {
    const options = control.options.map((option) => option.value).filter((value): value is string => typeof value === "string");
    if (options.length > 0) return input.goals.quality === "draft" ? options[0] : input.goals.quality === "final" ? options[options.length - 1] : control.defaultValue;
  }
  if (control.key === "generate_audio" && typeof input.goals?.generateAudio === "boolean") return input.goals.generateAudio;
  return control.defaultValue;
};

const durationSupport = (controls: readonly ModelParameterControl[], target: number): { supported: boolean; description: string } | null => {
  const control = controls.find((item) => item.key === "duration");
  if (!control) return null;
  const options = declaredNumericOptions(control);
  if (options.length > 0) {
    const supported = options.includes(target);
    return { supported, description: supported ? `${target} 秒` : `${options.join("/ ")} 秒` };
  }
  const min = typeof control.min === "number" ? control.min : Number.NEGATIVE_INFINITY;
  const max = typeof control.max === "number" ? control.max : Number.POSITIVE_INFINITY;
  return { supported: target >= min && target <= max, description: `${min}–${max} 秒` };
};

const buildParams = (
  mode: ArchetypeMode,
  input: VideoGenerationRecommendationInput,
  counts: ReferenceCounts,
): { params: Record<string, Scalar>; editableParams: string[]; constrainedControls: ModelParameterControl[] } => {
  const params: Record<string, Scalar> = {};
  for (const [key, value] of Object.entries(mode.fixedParams ?? {})) params[key] = value;
  for (let index = 0; index < mode.params.length; index += 1) {
    const constrained = constrainParameterControls(mode.params, params, counts)[index] ?? mode.params[index]!;
    const value = chooseParamValue(constrained, input);
    if (typeof value !== "undefined") params[constrained.key] = value;
  }
  const normalized = normalizeConditionalParameters(mode.params, params, counts);
  for (const [key, value] of Object.entries(normalized)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") params[key] = value;
  }
  for (const [key, value] of Object.entries(mode.fixedParams ?? {})) params[key] = value;
  const constrainedControls = constrainParameterControls(mode.params, params, counts);
  return { params, editableParams: mode.params.map((control) => control.key), constrainedControls };
};

const scoreMode = (
  mode: ArchetypeMode,
  summary: ReferenceSummary,
  input: VideoGenerationRecommendationInput,
  constrainedControls: readonly ModelParameterControl[],
): number => {
  let score = 0;
  if (!summary.hasAny) score += mode.intent === "text" ? 100 : 0;
  if (summary.first > 0 && summary.last > 0) score += mode.intent === "firstlast" ? 140 : 0;
  else if (summary.first > 0) score += mode.intent === "single" ? 105 : mode.intent === "firstlast" ? 80 : 0;
  if (summary.characterImages > 0) score += mode.intent === "character" ? 130 : mode.intent === "single" ? 90 : 0;
  if (summary.videos > 0) score += 110;
  if (summary.audios > 0) score += mode.slots.some((slot) => slot.kind === "audio_ref") ? 90 : 0;
  if (input.goals?.preserveTransition && mode.intent === "firstlast") score += 35;
  if (input.goals?.preserveCharacter && mode.intent === "character") score += 30;
  if (typeof input.goals?.durationSeconds === "number") score += durationSupport(constrainedControls, input.goals.durationSeconds)?.supported ? 30 : -30;
  return score;
};

const buildReasons = (mode: ArchetypeMode, summary: ReferenceSummary, input: VideoGenerationRecommendationInput): string[] => {
  const reasons: string[] = [];
  if (!summary.hasAny) reasons.push("没有参考素材，文生视频可以让模型自由构图");
  if (summary.characterImages > 0 && mode.intent === "character") reasons.push("有角色参考图，优先锁定角色身份和外观");
  if (summary.first > 0 && summary.last > 0 && mode.intent === "firstlast") reasons.push("同时提供首帧和尾帧，优先让模型负责两张图之间的过渡");
  if (summary.videos > 0) reasons.push("有参考视频，当前模式可以利用它提供动作或镜头节奏");
  if (summary.audios > 0) reasons.push("有参考音频，当前模式允许把音频作为参考输入");
  if (input.goals?.durationSeconds) reasons.push(`按目标时长 ${input.goals.durationSeconds} 秒选择当前模型允许的值`);
  return reasons;
};

const expressionChannelsFor = (mode: ArchetypeMode) => {
  const channels = mode.expressionChannels ?? [];
  const hasCameraChannel = channels.some((channel) => channel.signal === "camera_motion");
  const hasMotionReferenceChannel = channels.some((channel) => channel.signal === "motion_reference");
  const hasTrajectoryChannel = channels.some((channel) => channel.signal === "trajectory");
  return {
    camera: channels.filter((channel) => channel.signal === "camera_motion"),
    motionReference: channels.filter((channel) => channel.signal === "motion_reference"),
    trajectory: channels.filter((channel) => channel.signal === "trajectory"),
    hasCameraChannel,
    hasMotionReferenceChannel,
    hasTrajectoryChannel,
  };
};

const buildLimitations = (
  mode: ArchetypeMode,
  input: VideoGenerationRecommendationInput,
  constrainedControls: readonly ModelParameterControl[],
): string[] => {
  const limitations: string[] = [];
  if (input.cameraIntent) {
    const channels = expressionChannelsFor(mode);
    const declaredChannels = [...channels.camera, ...channels.motionReference, ...channels.trajectory];
    const documentedChannels = declaredChannels.filter((channel) => channel.status === "documented");
    const unknownChannels = declaredChannels.filter((channel) => channel.status === "unknown");
    const unsupportedChannels = declaredChannels.filter((channel) => channel.status === "unsupported");
    if (documentedChannels.length === 0 && unsupportedChannels.length > 0 && unknownChannels.length === 0) {
      limitations.push("当前模式的官方文档明确不支持这种运镜表达");
    } else if (documentedChannels.length === 0) {
      limitations.push("当前模式的运镜表达尚未完成对账，建议先确认生成效果");
    } else {
      const via = [
        channels.hasCameraChannel ? "提示词" : "",
        channels.hasMotionReferenceChannel ? "参考视频" : "",
        channels.hasTrajectoryChannel ? "结构化运动参数" : "",
      ].filter(Boolean);
      limitations.push(`当前模式通过${via.join("或")}表达运镜意图`);
      if (channels.hasTrajectoryChannel && !channels.hasCameraChannel) limitations.push("结构化运动参数只在档案声明的任务和字段路径下有效，不等同于统一的相机轨迹控件");
      if (unsupportedChannels.length > 0) limitations.push("当前模式中的另一种运镜通道被官方明确限制，已保留可用的表达方式");
    }
  }
  if (mode.fixedParams?.size === "adaptive") limitations.push("当前供应商要求此模式使用 adaptive 比例，比例不能自由改");
  if (input.goals?.generateAudio && !mode.params.some((control) => control.key === "generate_audio")) limitations.push("当前模式没有可验证的生成音频参数");
  if (typeof input.goals?.durationSeconds === "number") {
    const support = durationSupport(constrainedControls, input.goals.durationSeconds);
    if (support && !support.supported) limitations.push(`目标时长 ${input.goals.durationSeconds} 秒超出当前模式范围，已选 ${support.description} 内的最近值`);
  }
  return limitations;
};

const hasDependentAudioMode = (candidates: readonly VideoModelCandidate[]): boolean => candidates.some((candidate) =>
  effectiveVideoModes(candidate).some((mode) => Boolean(slotForKind(mode, "audio_ref")?.requiresAnyOf?.length)),
);

const modeLabel = (mode: ArchetypeMode): string => mode.vendorTerm || mode.id;

export function recommendVideoGeneration(input: VideoGenerationRecommendationInput, candidates: readonly VideoModelCandidate[]): VideoGenerationRecommendationResult {
  const references = input.references ?? [];
  const summary = summarizeReferences(references);
  const recommendations = candidates.flatMap((candidate) => {
    const modes = effectiveVideoModes(candidate);
    const demands = recommendationInputs(references, modes);
    return modes.flatMap((mode) => {
      if (summary.hasAny ? mode.intent === "text" : mode.intent !== "text") return [];
      if (summary.first > 0 && summary.last > 0 && mode.intent !== "firstlast") return [];
      if (!modeTakesAllInputs(mode, demands)) return [];
      const counts = slotCountsForMode(mode, demands);
      const built = buildParams(mode, input, counts);
      if (validateModeConstraints(mode, built.params, counts) !== null) return [];
      const familyBonus = input.preferredFamily && candidate.archetype.family === input.preferredFamily ? 25 : 0;
      return [{
        provider: candidate.provider,
        modelKey: candidate.modelKey,
        label: candidate.label,
        variantId: resolveArchetypeVariant(candidate.archetype, { variantId: candidate.variantId, modelId: candidate.modelKey })?.id,
        modeId: mode.id,
        modeLabel: modeLabel(mode),
        params: built.params,
        editableParams: built.editableParams,
        reasons: buildReasons(mode, summary, input),
        limitations: buildLimitations(mode, input, built.constrainedControls),
        score: scoreMode(mode, summary, input, built.constrainedControls) + familyBonus,
      } satisfies VideoGenerationRecommendation];
    });
  }).sort((left, right) => right.score - left.score);

  if (recommendations.length > 0) return { recommendations };
  if (summary.audios > 0 && summary.images === 0 && summary.videos === 0 && hasDependentAudioMode(candidates)) {
    return { recommendations: [], nextAction: "请再提供参考图或参考视频；当前候选模式要求参考音频与其中一种素材一起使用" };
  }
  return { recommendations: [], nextAction: "当前模型没有同时满足这些素材和目标的模式，请减少一种参考类型或切换到支持它的模型" };
}
