// 能力核 · 视频模型解析纯函数（从 mcpGenerationTools.ts 抽出，守 800 行门岗 R9）。
//
// 这份文件把「一份 PlanCandidate ↔ 目录里的视频模型档案」的解析逻辑集中成一处：按 provider/model(+variant)
// 定位视频候选、归一 candidate 的 modelKey/variantId、把模式参数投影成 ParameterField schema、判模型有无参考图
// 槽 / candidate 带不带角色参考 / 时长估计。全是纯函数（吃 candidate + 候选快照，零副作用、零 provider 调用），
// preview/gate/多镜密封都靠它当单一真相源。mcpGenerationTools.ts 与 mcpGenerationMultiShot.ts 单向 import。

import { resolveGenerationPlan } from "../shared/videoCapabilities/planResolver";
import { generationResolveInputSchema } from "../shared/agentCapabilities/generation";
import { refuseArgument, refuseGeneration } from "./transportFailure";
import { ContractCompilationError, type ExecutionContractCompileOptions, type PlanCandidate } from "./executionContract";
import type { ParameterField } from "./moduleManifest";
import type { ResolvedModule } from "./moduleRegistry";
import { archetypeCompileOptions, catalogRowFor, parameterFieldForControl } from "./modelAdmissionSchema";
import type {
  VideoGenerationRecommendationInput,
  VideoModelCandidate,
} from "../shared/videoCapabilities/recommendation";
import { effectiveVideoModes, videoVariantIdsOf } from "../shared/videoCapabilities/recommendation";
import { canonicalArchetypeVariantId, resolveArchetypeVariant } from "../shared/modelArchetypes/variantResolution";
import { modeTransportFor } from "../shared/videoCapabilities/modeTransport";
import type { ArchetypeMode } from "../shared/videoCapabilities/types";
import { constrainParameterControls, validateModeConstraints } from "../shared/videoCapabilities/crossFieldConstraints";
import { modeDurationRange, type ParamRange } from "../shared/videoCapabilities/paramConstraints";
import { modeForInputs, modesInTask, slotCountsForMode, statedMode } from "../shared/modelArchetypes/modeForInputs";
import { effectiveModeParams, modeWhenUnrecorded } from "../shared/modelArchetypes/modeParams";
import { resolveModelArchetype, type ModelArchetype } from "../shared/modelArchetypes";
import { referenceDemandsForCandidate, type ReferenceDemand } from "../shared/canvas/edgeAdmission";
import { modeInputRefusal } from "../catalog/modeInputRefusal";
import { ASPECT_RATIO_META_KEYS, ASPECT_RATIO_SEMANTIC_KEY, aspectRatioControlsOf, aspectRatioParameter, deriveVideoAspectDefault, imageDimensionRatio, parseAspectRatioValue } from "../shared/aspectRatioValue";
import type { ResolveAssetReferenceIdentity } from "./semanticGenerationCandidate";
import { projectSemanticAspectRatio } from "./semanticAspectRatio";
import { settleRowMode, type SettledRow } from "./documentRowMode";
import { migrateLegacyShotKeyframeInput, type ShotFrameFields } from "../shared/storyboard/shotFrames";
import { admitAuthoredSettings, authorInputs, type AuthorInput, type AuthoredCandidate } from "./generationAuthoredSettings";
import { admitNumber, paramSeconds } from "../shared/videoCapabilities/paramValue";

const CAMERA_INTENTS = new Set<NonNullable<VideoGenerationRecommendationInput["cameraIntent"]>>([
  "locked", "pan", "tilt", "dolly", "orbit", "handheld", "path",
]);

// 本文件是 `GENERATION_PLANNING_HINT_KEYS` 的唯一消费者：那张表列的就是下面
// `videoRecommendationInput` 从 `candidate.parameters` 里读走、且绝不上 wire 的那几个键。
// 两边的耦合由 `parameterAdmission.class.test.ts` **按行为**核（逐个键喂进去、看它有没有被读走），
// 不靠一个把常量再导出一遍的别名——那种断言比较的是它自己，永远绿。

export function videoRecommendationInput(candidate: PlanCandidate): VideoGenerationRecommendationInput | null {
  if (candidate.references.some((reference) => !reference.kind)) return null;
  const parameters = candidate.parameters;
  const durationSeconds = paramSeconds(parameters);
  const aspectRatio = aspectRatioParameter(parameters, "recommendation");
  const quality = parameters.quality === "draft" || parameters.quality === "balanced" || parameters.quality === "final"
    ? parameters.quality
    : undefined;
  const cameraIntent = typeof parameters.cameraIntent === "string" && CAMERA_INTENTS.has(parameters.cameraIntent as NonNullable<VideoGenerationRecommendationInput["cameraIntent"]>)
    ? parameters.cameraIntent as NonNullable<VideoGenerationRecommendationInput["cameraIntent"]>
    : undefined;
  const goals: NonNullable<VideoGenerationRecommendationInput["goals"]> = {
    ...(typeof parameters.preserveCharacter === "boolean" ? { preserveCharacter: parameters.preserveCharacter } : {}),
    ...(typeof parameters.preserveTransition === "boolean" ? { preserveTransition: parameters.preserveTransition } : {}),
    ...(typeof parameters.useReferenceAudio === "boolean" ? { useReferenceAudio: parameters.useReferenceAudio } : {}),
    ...(typeof parameters.generate_audio === "boolean" ? { generateAudio: parameters.generate_audio } : {}),
    ...(durationSeconds === undefined ? {} : { durationSeconds }),
    ...(aspectRatio === undefined ? {} : { aspectRatio }),
    ...(quality === undefined ? {} : { quality }),
  };
  return {
    prompt: candidate.prompt,
    references: candidate.references.map((reference) => ({ kind: reference.kind!, role: reference.role })),
    ...(cameraIntent === undefined ? {} : { cameraIntent }),
    ...(typeof parameters.preferredFamily === "string" ? { preferredFamily: parameters.preferredFamily } : {}),
    ...(Object.keys(goals).length === 0 ? {} : { goals }),
  };
}

const normalizedModelIdentity = (value: string): string => value.trim().toLowerCase();

/**
 * P4 S2: a shot's duration estimate in seconds from its selected parameters, or undefined when it
 * cannot be honestly estimated (plan §9: "估不出的诚实标未知"). Reads the same duration keys the
 * recommendation input reads (duration / durationSeconds), so the estimate matches the sealed request.
 */
export function shotDurationSeconds(candidate: Pick<PlanCandidate, "parameters">): number | undefined {
  const seconds = paramSeconds(candidate.parameters);
  return seconds !== undefined && seconds >= 0 ? seconds : undefined;
}

/**
 * P4 S2: whether the selected video model exposes a reference-image channel (a mode slot that accepts
 * image references). Used to flag the "该模型认不了脸" degradation for character shots on models with
 * no image-reference slot. When the model is not a known video candidate we cannot prove absence, so we
 * assume support (no false degradation warning).
 */
const IMAGE_REFERENCE_SLOT_KINDS = new Set(["image_ref", "first_frame", "last_frame"]);

export function modelSupportsReferenceImage(candidate: PlanCandidate, candidates: readonly VideoModelCandidate[] | undefined): boolean {
  const selected = candidates ? videoCandidateForPlan(candidate, candidates) : null;
  if (!selected) return true;
  return effectiveVideoModes(selected.videoCandidate).some((mode) => mode.slots.some((slot) => IMAGE_REFERENCE_SLOT_KINDS.has(slot.kind)));
}

/** P4 S2: whether the candidate carries a character reference (role=character), i.e. a face to preserve. */
export function candidateHasCharacterReference(candidate: PlanCandidate): boolean {
  return candidate.references.some((reference) => reference.role === "character");
}

/**
 * Keep recommendations anchored to the model the user currently selected in
 * the GUI/MCP plan. The catalog may contain aliases for a model family, so an
 * exact catalog key wins before falling back to source-declared identifiers.
 * If the selected model is not in the catalog yet (for example, a provider
 * fixture or a newly configured adapter), preserve the existing cross-catalog
 * fallback rather than making preview unusable.
 */
export function candidatesForCurrentVideoModel(
  candidate: PlanCandidate,
  candidates: readonly VideoModelCandidate[],
): readonly VideoModelCandidate[] {
  const providerCandidates = candidates.filter((item) => normalizedModelIdentity(item.provider) === normalizedModelIdentity(candidate.providerId));
  const modelId = normalizedModelIdentity(candidate.modelId);
  const variantsFor = (item: VideoModelCandidate) => item.archetype.variants ?? [];
  const variantForModelId = (item: VideoModelCandidate) => variantsFor(item).find((variant) =>
    normalizedModelIdentity(variant.modelKey) === modelId
      || (variant.identifierPatterns ?? []).some((identity) => normalizedModelIdentity(identity) === modelId),
  );
  const exactMatches = providerCandidates.filter((item) => normalizedModelIdentity(item.modelKey) === modelId || Boolean(variantForModelId(item)));
  const aliasMatches = providerCandidates.filter((item) => item.archetype.identifierPatterns
    .some((identity) => normalizedModelIdentity(identity) === modelId)
    || variantsFor(item).some((variant) => (variant.identifierPatterns ?? [])
      .some((identity) => normalizedModelIdentity(identity) === modelId)));
  const scoped = exactMatches.length > 0 ? exactMatches : aliasMatches;
  // 找行（上面）可以看模型名是不是这个档案的某个身份；**选哪个变体**只问唯一 owner。
  const selectedVariantId = (item: VideoModelCandidate): string | undefined =>
    resolveArchetypeVariant(item.archetype, { variantId: candidate.variantId, modelId: candidate.modelId })?.id;
  if (scoped.length > 0) return scoped.map((item) => ({ ...item, ...(selectedVariantId(item) ? { variantId: selectedVariantId(item) } : {}) }));
  return providerCandidates.length > 0 ? providerCandidates : candidates;
}

export function videoCandidateForPlan(candidate: PlanCandidate, candidates: readonly VideoModelCandidate[]): { candidate: PlanCandidate; videoCandidate: VideoModelCandidate } | null {
  const provider = normalizedModelIdentity(candidate.providerId);
  const modelId = normalizedModelIdentity(candidate.modelId);
  const source = candidates.find((item) => normalizedModelIdentity(item.provider) === provider && (
    normalizedModelIdentity(item.modelKey) === modelId
      || (item.archetype.variants ?? []).some((variant) => normalizedModelIdentity(variant.modelKey) === modelId
        || (variant.identifierPatterns ?? []).some((identity) => normalizedModelIdentity(identity) === modelId))
  ));
  if (!source) return null;
  const requested = typeof candidate.variantId === "string" ? candidate.variantId.trim() : "";
  if (requested && !canonicalArchetypeVariantId(source.archetype, requested)) {
    // 旧实现只说「Unknown video variant: X」——模型读完仍然不知道该填什么，于是下一轮换个名字再猜。
    // 拒绝必须自带出路（合法变体清单），与参数值层同一条纪律（`ParameterRejection`）。
    const allowedVariantIds = videoVariantIdsOf(source.archetype);
    throw new ContractCompilationError(
      `变体 ${requested} 不属于 ${candidate.providerId}/${candidate.modelId}。`
      + `该模型的变体：${allowedVariantIds.length ? allowedVariantIds.join("、") : "（这个模型没有变体，请不要传 variantId）"}。`,
      { code: "unknown_variant", path: "variantId", allowedVariantIds },
      { code: "parameter_not_allowed", field: "variantId", allowed: allowedVariantIds, detail: "unknown variant" },
    );
  }
  // 付费卡与画布问的是同一个函数、同一组输入（variantId + 模型名）。以前这里拿目录模型名反推，
  // 而 `doubao-seedance-2.0` 就是 standard 的 key——卡上写 Fast，派出去是 standard（2026-09-26）。
  const variantId = resolveArchetypeVariant(source.archetype, { variantId: requested, modelId: candidate.modelId })?.id;
  // 身份永远是（供应商, 这家目录里的一行）。档案的基础行 key 只用来把旧的变体串折叠回**这家目录里确实有**的那一行；
  // 这家目录里没有它（共享档案写的是别家的名字）就保留原行——以前直接取 catalogModelKey，把 Runway 的 wan3 改写成 KIE 的
  // wan/3-0-video（R-runway-wan3）。型号名本身按供应商作用域解析（source.archetype 已经由 modelNameSource 收窄过）。
  const declaredBase = source.archetype.catalogModelKey?.trim() ?? "";
  const baseIsThisVendorsRow = Boolean(declaredBase) && candidates.some((item) => normalizedModelIdentity(item.provider) === provider
    && normalizedModelIdentity(item.modelKey) === normalizedModelIdentity(declaredBase));
  const baseModelId = baseIsThisVendorsRow ? declaredBase : source.modelKey;
  return {
    candidate: { ...candidate, modelId: baseModelId, ...(variantId ? { variantId } : {}) },
    videoCandidate: { ...source, ...(variantId ? { variantId } : {}) },
  };
}

/**
 * 这一份候选按哪种方式发——**问方式主人**（`modeForInputs`），这里不另判（2026-11-17 删掉了按桶筛、取推荐首项、退档案默认的那一份）。
 *  · 说明白了 `modeId`：查表（`statedMode`），不是这个模型的方式 → `mode_not_in_model`；起草写入口紧接着在
 *    `normalizeAuthoredCandidate` 里经唯一判据 `validateModeConstraints` 核必填参考槽，喂不饱当场以 `mode_input_missing` 拒收
 *    （铁律 ⑩「说的 = 摆的」：画布 0 输入会把多模模型退化成文生视频，不再假装「缺图照收与画布同一状态」）；
 *  · `mode` 本身就是这个档案的某个方式 id（老草稿的写法）：同样查表；
 *  · 否则 `mode` 是任务桶（未显式写 `modeId`）：在这一桶里按这次真放进来的参考选（`modeForInputs` + `task`，桶由 `modeTransportFor` 三级判）。
 *    说的是图生、带了参考、这一桶却没有方式：有的模型把图生也收在文生那个端点上，就在它全部方式里按参考选，
 *    全收得下才用，收不全就拒并说收得下几件（不许少发一张还照收钱）；一件都收不下 → `mode_not_in_model`；放了参考却没有方式收得下（`inputsNotAccepted`）→ 拒并列出这一桶的方式——不偷偷按文生发；
 *    纯图生空占位（`needsInput`，未显式写 `modeId`）照实留位，由草稿回执首行显式标出缺口并在发送前由 `taskParams.ts` 兜底。
 */
function videoModeForCandidate(candidate: PlanCandidate, videoCandidate: VideoModelCandidate): ArchetypeMode {
  const archetype = { ...videoCandidate.archetype, modes: effectiveVideoModes(videoCandidate) };
  const model = `${candidate.providerId}/${candidate.modelId}`;
  const requestedModeId = typeof candidate.modeId === "string" ? candidate.modeId.trim() : "";
  if (requestedModeId) {
    const stated = statedMode(archetype, requestedModeId);
    if (!stated) {
      refuseGeneration({ code: "mode_not_in_model", field: "modeId", model, value: requestedModeId, allowed: archetype.modes.map((item) => item.id) });
    }
    return stated;
  }
  const byId = statedMode(archetype, candidate.mode);
  if (byId) return byId;
  const task = { kind: candidate.mode, vendor: videoCandidate.provider };
  const bucket = modesInTask(archetype, task);
  const demands = referenceDemandsForCandidate(candidate.references);
  if (bucket.length === 0 && candidate.mode === "image_to_video" && demands.length > 0) {
    const anywhere = modeForInputs(archetype, demands, null);
    if (anywhere.taken === demands.length) return anywhere.mode;
    if (anywhere.taken > 0) {
      refuseArgument(`No mode on ${model} takes all ${demands.length} of these references; the closest, ${anywhere.mode.id}, takes ${anywhere.taken}. Drop the references it cannot take, or change their roles.`,
        { field: "references", allowed: archetype.modes.map((item) => item.id) });
    }
  }
  if (bucket.length === 0) {
    refuseGeneration({ code: "mode_not_in_model", field: "taskKind", model, value: candidate.mode,
      allowed: archetype.modes.map((item) => {
        const transport = modeTransportFor(item, archetype, videoCandidate.provider);
        return transport ? `${item.id} (${transport})` : item.id;
      }) });
  }
  const choice = modeForInputs(archetype, demands, null, { task });
  if (choice.status === "inputsNotAccepted") {
    refuseArgument(`No ${candidate.mode} mode on ${model} takes these references; its ${candidate.mode} modes are: ${bucket.map((item) => item.id).join(", ")}. Set modeId to one of them with references it takes, or drop the references.`,
      { field: "references", allowed: bucket.map((item) => item.id) });
  }
  return choice.mode;
}

export function normalizeVideoCandidate(
  candidate: PlanCandidate,
  candidates: readonly VideoModelCandidate[] | undefined,
  extraReferences: readonly ReferenceDemand[] = [],
): PlanCandidate {
  const selected = candidates ? videoCandidateForPlan(candidate, candidates) : null;
  if (!selected) return candidate;
  let mode = videoModeForCandidate(selected.candidate, selected.videoCandidate);
  // 仅明确声明零素材的自动方式可按画布同一路径落文生。带素材、待交锚点或已封合同不重选。
  if (mode.attachmentLimits?.minCount === 0 && !candidate.references.length && !extraReferences.length && !candidate.sealedContractHash) {
    // 只写图生任务的空占位不能因本次推断被写成明选，下一次归一仍要等素材。
    if (!candidate.modeId?.trim() && !statedMode({ modes: [mode] }, candidate.mode)) return selected.candidate;
    const archetype = { ...selected.videoCandidate.archetype, modes: effectiveVideoModes(selected.videoCandidate) };
    const text = modeForInputs(archetype, [], null).mode;
    // 只接受文生参数。PDF、任务号、帧和非法附件即使没出现在 references 中也必须留给原守卫。
    if (candidate.prompt.trim() && text.intent === "text" &&
        Object.keys(candidate.parameters).every(key => text.params.some(control => control.key === key))) mode = text;
  }
  return {
    ...selected.candidate,
    // Transport bucket comes from the one helper (vendor specialization > mode > archetype):
    // the same model identity is a single kie endpoint but a distinct Runway image endpoint.
    // Falls back to the plan's own declared mode when the archetype declares no transport.
    mode: modeTransportFor(mode, selected.videoCandidate.archetype, selected.videoCandidate.provider)
      ?? selected.candidate.mode,
    modeId: mode.id,
  };
}

/**
 * 编译执行契约时该带的那两样：这个模型此刻的参数表，以及它声明过的变体清单。
 * 三个编译点（单镜 preview / 单镜 gate_request / 多镜 seal）共用这一处，
 * 免得「preview 核了变体、gate 没核」这种两道闸不一致。
 */
export function videoCompileOptions(
  candidate: PlanCandidate,
  candidates: readonly VideoModelCandidate[] | undefined,
): ExecutionContractCompileOptions {
  // 一次解析出这个候选对应的视频档案，参数表与变体清单都从它来。
  // 认不出（image/audio/3D、或尚未接入的视频模型）→ 交给通用档案判据，它对全部 kind 成立。
  // 2026-09-22 之前这里直接 `return {}`，于是 95% 的模型落进准入层的「没有声明就放行」分支。
  const selected = candidates ? videoCandidateForPlan(candidate, candidates) : null;
  if (!selected) return archetypeCompileOptions(candidate, catalogRowFor(candidate.providerId, candidate.modelId));
  return {
    parameterSchema: Object.fromEntries(
      videoModeForCandidate(selected.candidate, selected.videoCandidate).params
        .map((control) => [control.key, parameterFieldForControl(control)]),
    ),
    allowedVariantIds: videoVariantIdsOf(selected.videoCandidate.archetype),
  };
}

type ParameterSchemaRegistry = { resolve(input: { moduleId: string; providerId: string; modelId: string; mode: string }): ResolvedModule };

/**
 * 这个候选**此刻接受**的参数表：档案投影优先（视频按所选模式、其余按通用档案判据），否则 registry 那份。
 * 与准入层（`admitPlanCandidate` 的 `options.parameterSchema ?? module.parameterSchema`）同一个次序；
 * 清残留与语义翻译都读这一份，不各答一次。解析不出来 → undefined（交给准入层报它自己的错）。
 */
function acceptedParameterSchema(
  candidate: PlanCandidate,
  registry: ParameterSchemaRegistry,
  candidates: readonly VideoModelCandidate[] | undefined,
): Record<string, ParameterField> | undefined {
  try {
    return videoCompileOptions(candidate, candidates).parameterSchema
      ?? registry.resolve({
        moduleId: candidate.moduleId, providerId: candidate.providerId,
        modelId: candidate.modelId, mode: candidate.mode,
      }).parameterSchema;
  } catch {
    return undefined;
  }
}

type AuthoredCandidateAdmissionOptions = AuthorInput & {
  /** 写的是分镜表的一行：方式由行的主人按画面和参考定，结果里另带要存的那一份（`row`）。 */
  documentRow?: boolean;
  resolveAsset?: ResolveAssetReferenceIdentity;
  /** A patch translates only the named fields. Seed after the merge. */
  partial?: boolean;
  /** 同批次分镜通过 `storyboard.anchorIds` 传入的锚点产出需求（非 text 锚点才计入参考输入）。 */
  extraReferenceDemands?: readonly ReferenceDemand[];
  /** 是否在本次归一中校验显式 `modeId` 的必填参考槽；默认按入参候选是否显式写了 `modeId` 判定。 */
  enforceExplicitModeInputs?: boolean;
};

/** 认出候选此刻的档案（视频走视频候选特化，其余图像/音频/3D 走通用档案入口）。 */
export function archetypeForCandidate(
  candidate: Pick<PlanCandidate, "providerId" | "modelId" | "variantId">,
  candidates: readonly VideoModelCandidate[] | undefined,
): ModelArchetype | null {
  const selected = candidates ? videoCandidateForPlan(candidate as PlanCandidate, candidates) : null;
  if (selected) return { ...selected.videoCandidate.archetype, modes: effectiveVideoModes(selected.videoCandidate) };
  const row = catalogRowFor(candidate.providerId, candidate.modelId);
  return resolveModelArchetype({
    modelKey: candidate.modelId,
    modelAlias: row?.modelAlias ?? null,
    vendorKey: candidate.providerId,
    meta: row?.meta,
  }, { variant: { variantId: candidate.variantId, modelId: candidate.modelId } });
}

/** 认出候选此刻的档案与方式。视频候选没写方式 = 还没定（空占位），不替它补一个。 */
function archetypeAndModeFor(
  candidate: PlanCandidate,
  candidates: readonly VideoModelCandidate[] | undefined,
): { archetype: ModelArchetype; mode: ArchetypeMode } | null {
  const modeId = typeof candidate.modeId === "string" ? candidate.modeId.trim() : "";
  const archetype = archetypeForCandidate(candidate, candidates);
  if (!archetype) return null;
  const mode = modeId || (candidates && videoCandidateForPlan(candidate, candidates)) ? statedMode(archetype, modeId)
    : modeWhenUnrecorded(archetype, candidate.mode, candidate.providerId);
  return mode ? { archetype, mode } : null;
}

/** 起草的一行：画面从首帧图来。认不出视频档案 → null（方式照旧只看点没点名）。 */
function settleDraftedRow(
  candidate: PlanCandidate,
  named: string | undefined,
  storyboard: AuthorInput["storyboard"],
  candidates: readonly VideoModelCandidate[] | undefined,
): { candidate: PlanCandidate; settled: SettledRow } | null {
  const archetype = archetypeForCandidate(candidate, candidates);
  if (archetype?.kind !== "video") return null;
  const { frames } = migrateLegacyShotKeyframeInput({ keyframe: storyboard?.keyframe }) as ShotFrameFields;
  const settled = settleRowMode(archetype, { named }, { frames }, candidate.references);
  return { settled, candidate: { ...candidate, modeId: settled.mode.id, mode: modeTransportFor(settled.mode, archetype, candidate.providerId) ?? candidate.mode } };
}

/** Use the same mode as admission, including options restricted by resolution or reference slots. */
export function storyboardDurationRange(
  candidate: PlanCandidate,
  registry: ParameterSchemaRegistry,
  candidates: readonly VideoModelCandidate[] | undefined,
): ParamRange | undefined {
  const normalized = normalizeVideoCandidate(candidate, candidates);
  const resolved = archetypeAndModeFor(normalized, candidates);
  if (resolved) {
    const { mode } = resolved;
    const counts = slotCountsForMode(mode, referenceDemandsForCandidate(normalized.references));
    const params = constrainParameterControls(mode.params, normalized.parameters, counts);
    return modeDurationRange({ ...mode, params }) ?? undefined;
  }
  // Registry-only models can declare the legacy durationSeconds key.
  const schema = acceptedParameterSchema(normalized, registry, candidates);
  const field = schema?.duration ?? schema?.durationSeconds;
  const values = field?.enum?.map(admitNumber).filter((n): n is number => n !== undefined && n > 0);
  if (values?.length) return { min: Math.min(...values), max: Math.max(...values), enum: values };
  if (field?.min !== undefined && field.max !== undefined) return { min: field.min, max: field.max };
  return undefined;
}

/**
 * 显式写了吃图/吃参考 `modeId` 的起草准入：唯一判据只问 `validateModeConstraints`（与发送口同一套规则，不另写第二份）。
 * 喂不饱必填参考槽时当场以 `mode_input_missing` 拒收，不落脏草稿、不放空壳到画布。
 */
export function admitExplicitModeInputs(
  candidate: PlanCandidate,
  candidates: readonly VideoModelCandidate[] | undefined,
  extraReferenceDemands: readonly ReferenceDemand[] = [],
): void {
  if (!candidate.modeId?.trim()) return;
  const resolved = archetypeAndModeFor(candidate, candidates);
  if (!resolved) return;
  const { archetype, mode } = resolved;
  const demands = [...referenceDemandsForCandidate(candidate.references), ...extraReferenceDemands];
  if (demands.length > 0 && mode.slots.length === 0) {
    const model = `${candidate.providerId}/${candidate.modelId}`;
    const fit = modeForInputs(archetype, demands, null);
    const fits = fit.status === "ok" && fit.taken === demands.length && fit.mode.id !== mode.id ? fit.mode : undefined;
    const acceptedModes = archetype.modes.filter((item) => item.slots.length > 0).map((item) => item.id);
    const hint = fits
      ? `Use modeId "${fits.id}" instead, or drop the references.`
      : acceptedModes.length
        ? `Use one of: ${acceptedModes.join(", ")}, or drop the references.`
        : "Drop the references.";
    refuseArgument(
      `Mode "${mode.id}" on ${model} takes no references, got ${candidate.references.length} reference(s)${extraReferenceDemands.length ? ` and ${extraReferenceDemands.length} visual anchor(s)` : ""}. ${hint}`,
      { field: "references", allowed: fits ? [fits.id] : acceptedModes },
    );
  }
  const counts = slotCountsForMode(mode, demands);
  const { params: effective } = effectiveModeParams({
    archetype,
    variantId: candidate.variantId,
    modeId: mode.id,
    stored: candidate.parameters,
  });
  const violation = validateModeConstraints(mode, effective, counts);
  if (!violation || (violation.kind !== "slotMissing" && violation.kind !== "companionMissing" && violation.kind !== "optionNeedsSlot")) {
    return;
  }
  const refusal = modeInputRefusal(archetype, mode, counts, violation);
  const slot = mode.slots.find((item) => item.kind === violation.slot);
  const slotLabel = slot?.label ? `${slot.label} (${violation.slot})` : violation.slot;
  const detail = `${refusal.message} [mode_input_missing: mode "${mode.id}" requires ${slotLabel}, got ${candidate.references.length} reference(s).]`;
  throw new ContractCompilationError(
    detail,
    { code: "mode_input_missing", path: "references", ...(slot && slot.min > 0 ? { min: slot.min } : {}) },
    { code: "parameter_not_allowed", field: "references", detail },
  );
}

/** Use the selected mode and project-owned asset facts. Dimensions never enter the signed reference. */
export function seedVideoCandidateAspect(
  candidate: PlanCandidate,
  candidates: readonly VideoModelCandidate[] | undefined,
  resolveAsset?: ResolveAssetReferenceIdentity,
): PlanCandidate {
  const images = candidate.references.filter(ref => (ref.kind ?? "image") === "image" && ref.role !== "character" && ref.role !== "audio");
  if (!images.length) return candidate;
  const resolved = archetypeAndModeFor(candidate, candidates);
  const mode = resolved?.mode;
  if (!mode || resolved.archetype.kind !== "video" || mode.intent === "edit" || mode.intent === "text") return candidate;
  // add_shots supplies asset ids without roles. Let the mode's slot allocation identify a first frame.
  const first = images.find(ref => ref.role === "first_frame")
    ?? (mode.intent === "single" || slotCountsForMode(mode, referenceDemandsForCandidate(images)).first_frame
      ? images.find(ref => ref.role !== "last_frame") : undefined);
  const ratioOf = (ref: PlanCandidate["references"][number]) => {
    const asset = resolveAsset?.(ref.assetId);
    return asset?.kind === "image" && asset.contentHash === ref.contentHash && asset.version === ref.version
      ? imageDimensionRatio(asset.width, asset.height) : null;
  };
  const choice = deriveVideoAspectDefault(aspectRatioControlsOf(mode.params), {
    firstFrame: first && ratioOf(first),
    otherRatios: images.filter(ref => ref !== first).map(ref => parseAspectRatioValue(ratioOf(ref))).filter(value => value !== null),
  });
  if (!choice || candidate.parameters[choice.key] != null) return candidate;
  return { ...candidate, parameters: { ...candidate.parameters, [choice.key]: choice.value }, derivedVideoAspectKey: choice.key };
}

/** Draft authoring reports every change before the unchanged pricing and execution boundary. */
export function normalizeAuthoredCandidate(
  candidate: PlanCandidate,
  registry: ParameterSchemaRegistry,
  candidates: readonly VideoModelCandidate[] | undefined,
  /** 改草稿时这一镜原有的参数（只用来判像素档的「同一档」，见 `projectSemanticAspectRatio`）。 */
  tierReference?: Readonly<Record<string, unknown>>,
  options?: AuthoredCandidateAdmissionOptions,
): AuthoredCandidate {
  const named = candidate.modeId?.trim() || undefined;
  const authored = authorInputs(candidate, options);
  const byTask = normalizeVideoCandidate(authored.candidate, candidates, options?.extraReferenceDemands);
  const drafted = options?.documentRow ? settleDraftedRow(byTask, named, authored.storyboard, candidates) : null;
  const normalized = drafted?.candidate ?? byTask;
  const accepted = acceptedParameterSchema(normalized, registry, candidates);
  // 目录里认不出这个模型 / 模式：这里不替它编一句「没有比例」——紧接着的身份准入（`admitShotIdentity` /
  // `admitPlanCandidate`）会说出真正的原因；语义键原样留着，到不了线缆（编合同时是未知参数，当场拒）。
  const result = accepted
    ? admitAuthoredSettings(projectSemanticAspectRatio(normalized, accepted, tierReference), accepted)
    : { candidate: normalized, adjustments: [], clearedParameters: [] };
  if (options?.enforceExplicitModeInputs ?? Boolean(drafted ? drafted.settled.modeId : named)) {
    admitExplicitModeInputs(result.candidate, candidates, [...options?.extraReferenceDemands ?? [], ...drafted?.settled.inputs ?? []]);
  }
  const admitted = options?.partial ? result.candidate : seedVideoCandidateAspect(result.candidate, candidates, options?.resolveAsset);
  const { settled } = drafted ?? {};
  const cleared = withoutUsedAspect(result.clearedParameters, settled?.pendingPicture, authored.candidate.parameters);
  const aspect = cleared === result.clearedParameters ? undefined : aspectRatioParameter(authored.candidate.parameters, "display");
  return {
    ...result,
    ...(authored.storyboard ? { storyboard: authored.storyboard } : {}),
    adjustments: [...result.adjustments, ...(settled?.adjustment ? [settled.adjustment] : [])],
    clearedParameters: [...cleared, ...authored.clearedParameters],
    candidate: admitted,
    ...(options?.documentRow ? { row: { ...admitted, modeId: settled ? settled.modeId : named, references: settled?.references ?? admitted.references,
      ...(aspect ? { parameters: { ...admitted.parameters, [ASPECT_RATIO_SEMANTIC_KEY]: aspect } } : {}) } } : {}),
  };
}

/** 视频这边没有画幅可选、但这一镜的画面还要先出：写着的画幅给那张画面用，不说成清掉了。`adaptive` 这类不是比例，画面也用不上，照实说。 */
export function withoutUsedAspect(cleared: readonly string[], pendingPicture: boolean | undefined, written: Readonly<Record<string, unknown>>): readonly string[] {
  const shapeless = ASPECT_RATIO_META_KEYS.some((key) => typeof written[key] === "string") && !aspectRatioParameter(written, "display");
  const unused = pendingPicture && !shapeless ? cleared.filter((key) => !(ASPECT_RATIO_META_KEYS as readonly string[]).includes(key)) : cleared;
  return unused.length === cleared.length ? cleared : unused;
}

/**
 * 去掉候选身上这个模型不接受的参数，返回**新候选**与被清掉的键。
 *
 * 不原地改：候选常常来自冻结的持久化对象（preview 读的就是），就地写会当场 TypeError；
 * 而且「读一份、得一份」比「读一份、它变了」好推理。
 *
 * 用在两处、都不是拒绝：换模型那一刻的残留清理，以及 preview 读到的**存量**残留。
 * 调用方这一次点名的参数不走这里——那一档在 plan 里当场判、错了就拒。
 */
export function stripParametersNotAccepted(
  candidate: PlanCandidate,
  registry: ParameterSchemaRegistry,
  candidates: readonly VideoModelCandidate[] | undefined,
): { candidate: PlanCandidate; cleared: string[] } {
  // 「哪些键合法」读的就是准入层那一份——清理与校验不许各答一次。解析不出来 → 什么都不清。
  const accepted = acceptedParameterSchema(candidate, registry, candidates);
  if (!accepted || Object.keys(accepted).length === 0) return { candidate, cleared: [] };
  const cleared = Object.keys(candidate.parameters).filter((key) => !(key in accepted)).sort();
  if (cleared.length === 0) return { candidate, cleared };
  return {
    candidate: {
      ...candidate,
      parameters: Object.fromEntries(Object.entries(candidate.parameters).filter(([key]) => !cleared.includes(key))),
    },
    cleared,
  };
}

/** 只按本轮真实目录给出拆并建议。文稿和 Agent 均由同一份输入契约校验，不创建草稿、报价或派发。 */
export function resolvePlanAdvisory(candidates: readonly VideoModelCandidate[] | undefined, params: Record<string, unknown>): unknown {
  const parsed = generationResolveInputSchema.safeParse(params);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const where = first?.path?.length ? ` at ${first.path.join(".")}` : "";
    throw Object.assign(new Error(`resolve input is invalid${where}: ${first?.message ?? "unknown"}`), { code: "generation_input_invalid" });
  }
  const planResolution = resolveGenerationPlan({
    shots: parsed.data.shots,
    candidates: candidates ?? [],
    ...(parsed.data.goals ? { goals: parsed.data.goals } : {}),
  });
  return {
    resolvedShots: planResolution.shots.map((shot) => ({
      id: shot.id,
      modelKey: shot.candidate?.modelKey ?? null,
      modeId: shot.modeId,
      modeLabel: shot.modeLabel,
      durationMin: shot.durationMin,
      durationMax: shot.durationMax,
      params: shot.params,
      issues: shot.issues,
    })),
    mergeProposals: planResolution.mergeProposals,
    splitProposals: planResolution.splitProposals,
    planIssues: planResolution.issues,
    nextAction: "create",
  };
}
