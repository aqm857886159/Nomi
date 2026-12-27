// 改草稿那一刀的合并规则：把 patch 并进候选、清掉换模型带来的残留、把调用方这一次点名的
// 参数当场判掉，并算出要报给调用方的 changeset。
//
// 为什么单独成文件：`mcpGenerationTools.ts` 贴着 800 行门岗（R9），而这段逻辑本身是一个
// 完整的单元（两种参数两种待遇那条分界线就住在这里），拆出来比塞在 handler 里更好读、可单测。
import { ContractCompilationError, admitDraftSettings, admitPlanCandidate, type PlanCandidate } from "./executionContract";
import { noteUnlinkedCards, rejectInvalidShots, settingReceipt, type DraftIssue, type DraftStage, type DraftSettingReceipt } from "./generationAuthoredSettings";
import { catalogRowFor } from "./modelAdmissionSchema";
import type { GenerationPlanningCoreDependencies } from "./generationPlanningDependencies";
import { admitExplicitModeInputs, normalizeAuthoredCandidate, normalizeVideoCandidate, seedVideoCandidateAspect, stripParametersNotAccepted, videoCompileOptions } from "./mcpGenerationVideoResolve";
import { admitShotIdentity, declaredModeForModel, pinAssetReference, resolvePatchedModel, type ResolveAssetReferenceIdentity, type SemanticGenerationCandidateDeps } from "./semanticGenerationCandidate";
import { GenerationRefusal, refuseArgument } from "./transportFailure";
import type { ModuleRegistry } from "./moduleRegistry";
import type { VideoModelCandidate } from "../shared/videoCapabilities/recommendation";
import { resolveModelArchetype } from "../shared/modelArchetypes";
import { modeTransportFor } from "../shared/videoCapabilities/modeTransport";
import { statedMode } from "../shared/modelArchetypes/modeForInputs";
import type { ResolvedModelName } from "../shared/agentCapabilities/modelHandle";
import { shotAuthorFields, type ShotAuthorPatch } from "../shared/generationShotEnvelope";
import type { GenerationInvocationContext } from "../shared/agentCapabilities/generationInvocationContext";
import { generationCandidateSchema, type ShotAddress, type ShotRevision, type StoryboardAuthorFields } from "../shared/agentCapabilities/generationPlanSchemas";
import { generationTaskReference } from "../shared/agentCapabilities/taskReference";
import { mergeNamedParameters, parameterChanges } from "../shared/generationParameterPatch";
import type { ReferenceDemand } from "../shared/canvas/edgeAdmission";
import { resolveAnchorIds } from "../shared/visualAnchorKind";
import { GENERATION_DEFAULT_TASK_KINDS } from "../shared/contracts/generationModelDefaultsContract";
import { needsLongClip, starterVideoModelFor } from "../shared/generationAutoPolicy";
import { resolveGenerationPatchTarget } from "../productionRun/productionGenerationPlanEdits";

type RevisionItem = ShotRevision["items"][number];
function mergeEdit(left: RevisionItem["patch"], right: RevisionItem["patch"]): RevisionItem["patch"] {
  const fields = { ...left.storyboard, ...right.storyboard };
  if (left.storyboard?.keyframe && right.storyboard?.keyframe) fields.keyframe = { ...left.storyboard.keyframe, ...right.storyboard.keyframe };
  return { ...left, ...right, ...(Object.keys(fields).length ? { storyboard: fields } : {}),
    ...(left.parameters || right.parameters ? { parameters: { ...left.parameters, ...right.parameters } } : {}) };
}

/** A node id is an address, never an instruction to pick the latest plan. */
function collectShotEdits(revision: ShotRevision, target: GenerationInvocationContext["storyboardTarget"], options: ShotAddress[]) {
  const { items } = revision;
  const choices = options.filter(row => !revision.operationId || row.operationId === revision.operationId);
  const groups = new Map<string, { sourceDocumentId?: string; edits: Map<string, RevisionItem> }>();
  const unchanged: string[] = [], issues: string[] = [];
  for (const [index, { shotId: id, patch }] of items.entries()) {
    const matches = choices.filter(row => row.shotId === id || row.nodeIds.includes(id));
    const path = `items[${index}].shotId: ${id}`, hit = matches[0];
    if (!hit) {
      const known = [...new Set(choices.map(row => row.shotId))].slice(0, 40);
      issues.push(/^(shot|anchor)-\d+$/.test(id) || target
        ? `${path} is not in this plan. Next: use one of ${known.join(", ") || "the ids in the selected storyboard"}.`
        : `${path} has no matching draft. Next: change it on its card, or write a new one with add_shots.`);
    } else if (matches.length > 1) {
      issues.push(`${path} is in multiple plans. Next: add operationId ${matches.map(row => row.operationId + " (" + JSON.stringify(row.title ?? "") + ")").join(" or ")}.`);
    } else if (target?.shotIds && (target.designId !== hit.operationId || !target.shotIds.includes(hit.shotId))) {
      issues.push(`${path} is outside this selection. Next: use only ${target.shotIds.join(", ")}.`);
    } else if (Object.keys(patch).length === 0) {
      unchanged.push(id);
    } else {
      const { operationId, shotId, sourceDocumentId } = hit;
      const group = groups.get(operationId) ?? { sourceDocumentId, edits: new Map<string, RevisionItem>() };
      if (group.sourceDocumentId !== sourceDocumentId) issues.push(`${path} has conflicting plan addresses. Next: check the current plan before retrying.`);
      group.edits.set(shotId, { shotId, patch: mergeEdit(group.edits.get(shotId)?.patch ?? {}, patch) });
      groups.set(operationId, group);
    }
  }
  return { groups, unchanged, issues };
}

/** Validate all edits, including document and canvas batches, before committing the first group. */
export async function applyShotRevision(
  projectId: string,
  revision: ShotRevision,
  target: GenerationInvocationContext["storyboardTarget"],
  { operations, requestRenderer }: Pick<GenerationPlanningCoreDependencies, "operations" | "requestRenderer">,
  prepare: (params: { operationId: string; patches: RevisionItem[] }, sourceDocumentId: string | undefined, stage: DraftStage) => Promise<void>,
) {
  const { items } = revision;
  const options: ShotAddress[] = target ? [] : operations.canvasShots?.(projectId, items.map(item => item.shotId)) ?? [];
  if (requestRenderer) {
    const docs = await requestRenderer("storyboard.has-design", { projectId, inspectTargets: true,
      documentId: target?.sourceDocumentId, designId: revision.operationId ?? target?.designId }, 15_000);
    if (!Array.isArray(docs)) refuseArgument("Could not verify which plan owns these shots. Next: check the current shot ids before retrying.", { field: "items" });
    for (const row of docs as ShotAddress[]) {
      if (target && (projectId !== target.projectId || row.sourceDocumentId !== target.sourceDocumentId
        || !target.plans.some(plan => plan.id === row.operationId) || (target.designId && target.designId !== row.operationId))) continue;
      options.push(row);
    }
  }
  const { groups, unchanged, issues } = collectShotEdits(revision, target, options);
  const pending = new Map<string, Parameters<DraftStage>[0]>();
  for (const [operationId, { edits, sourceDocumentId }] of groups) {
    const params = { operationId, patches: [...edits.values()] };
    const stage: DraftStage = apply => pending.set(operationId, apply);
    try {
      await prepare(params, sourceDocumentId, stage);
    } catch (error) {
      if (!(error instanceof GenerationRefusal || error instanceof ContractCompilationError)) throw error;
      issues.push(`${operationId}: ${error.message}`);
    }
  }
  if (issues.length) refuseArgument(issues.join("\n"), { field: "items" });
  const revised = [], written: string[] = [];
  for (const [operationId, apply] of pending) {
    try {
      revised.push({ operationId, ...await apply(id => written.push(operationId + "/" + id)) });
    } catch (error) {
      if (!written.length) throw error;
      refuseArgument(`Edit interrupted. Confirmed saved: ${written.join(", ")}. Next: read ${operationId} before retrying the remaining edits.`);
    }
  }
  return { revised, unchanged };
}

/** patch 入口的参考素材身份补齐。与 create 那条同一个解析器，只是调用点不同。 */
export function resolvePatchReferencesFor(
  deps: Pick<GenerationPlanningCoreDependencies, "resolveAssetReferenceIdentity">,
  projectId: string,
  value: unknown,
): PlanCandidate["references"] {
  if (!Array.isArray(value)) refuseArgument("references must be an array of asset ids.");
  const resolve = deps.resolveAssetReferenceIdentity;
  return generationCandidateSchema.shape.references.parse(
    value.map((item) => pinAssetReference(item, resolve ? (assetId: string) => resolve(projectId, assetId) : undefined)),
  ) as PlanCandidate["references"];
}

/** 读盘归一只需要草稿的这几样（避免把 handler 的大类型拖进来）。 */
type GenerationOperationLike = {
  state: string;
  candidate: PlanCandidate;
  shots?: ReadonlyArray<{ shotId: string; candidate: PlanCandidate }>;
};

/** 方式 id / 任务种类的写法宽容（大小写、首尾空白）。模型名不在这里比：它先经名字主人认成目录原样，再一字不差地比。 */
const normalizedWord = (value: string): string => value.trim().toLowerCase();
/** 目录里任务种类的两种拼法（`text-to-image` / `text_to_image`）是同一个种类。 */
const sameTaskKind = (left: string, right: string): boolean =>
  left.trim().toLowerCase().replace(/[-\s]/g, "_") === right.trim().toLowerCase().replace(/[-\s]/g, "_");

/**
 * 档案里的一个生成方式（`t2i` / `i2i` / `i2v` …）在这个模型上是哪一种任务，按目录里这个模型的拼法写出来。
 * 种类只由 `modeTransportFor` 定（供应商特化 > 模式 > 档案）——画布挑 mapping 桶、视频候选归一用的都是它；
 * 这里不另写一张表；写的方式 id 是哪一个只查表（`statedMode`，与归一同一个，大小写 / 连字符宽容）。
 * 认不出这个模型或这个模式 = undefined（不改种类）。
 */
function modeForArchetypeMode(
  registry: Parameters<typeof declaredModeForModel>[0],
  providerId: string,
  modelId: string,
  modeId: string,
): string | undefined {
  const row = catalogRowFor(providerId, modelId);
  const archetype = resolveModelArchetype(
    { modelKey: modelId, modelAlias: row?.modelAlias ?? null, vendorKey: providerId, meta: row?.meta },
    { variant: { variantId: undefined, modelId } },
  );
  const mode = archetype ? statedMode(archetype, modeId) : undefined;
  const transport = mode && archetype ? modeTransportFor(mode, archetype, providerId) : undefined;
  if (!transport) return undefined;
  return declaredModeForModel(registry, providerId, modelId, transport) ?? transport;
}

export type PlanPatchResolution = DraftSettingReceipt & {
  storyboard?: StoryboardAuthorFields;
  normalizedPatch: Partial<Omit<PlanCandidate, "candidateId" | "revision">>;
  changeset?: Record<string, unknown>;
  /** 换的模型名不是一字不差落下的（大小写 / 别名 / 同名多家按默认落）：回执里告诉调用方落成了谁。 */
  modelNameResolved?: ResolvedModelName;
};

/** These fields stay with the shot, outside the provider candidate. */
export type PlanPatchEnvelope = ShotAuthorPatch;

/**
 * 宿主替新装的人挑的那一镜（`modelAuto`）改稿时怎么跟：
 *  · 这次点名了模型 / 供应商 / 档位 → 是他自己选的了，戳去掉；
 *  · 只改时长、跨过了 15 秒 → 按新时长重挑一个（5 秒改 20 秒，便宜那个出不了这么长），戳留着；
 *  · 其余照原样。没有戳的镜头（老用户、点过名的）一个键都不加。
 */
function followNewcomerPick(
  base: PlanCandidate,
  patch: Partial<Omit<PlanCandidate, "candidateId" | "revision">>,
  defaultFor: SemanticGenerationCandidateDeps["defaultModelForTaskKind"],
): Partial<Omit<PlanCandidate, "candidateId" | "revision">> {
  if (!base.modelAuto) return patch;
  if (patch.modelId || patch.providerId || patch.variantId) return { ...patch, modelAuto: null };
  const parameters = mergeNamedParameters(base.parameters, patch.parameters);
  if (needsLongClip(parameters) === needsLongClip(base.parameters)) return patch;
  const taskKind = GENERATION_DEFAULT_TASK_KINDS.find((kind) => sameTaskKind(kind, patch.mode ?? base.mode));
  const starter = taskKind && defaultFor?.(taskKind)?.starter;
  return { ...patch, ...(starter && starterVideoModelFor(starter, parameters)) };
}

/**
 * 两种参数，两种待遇（与 `admitAuthoredSettings` 同一条边界）：
 *  · 不认识的参数键（无论换模型带来的旧残留还是这一次传的）→ 清掉并经 `clearedParameters` 如实上报，落盘无残留；
 *  · 认识的参数键但类型 / 取值不合法 → 当场拒绝；直编合同（`compileExecutionContract`）仍拒 `unknown_parameter`。
 */
export function resolvePlanPatch(input: {
  documentRow?: boolean;
  resolveAsset?: ResolveAssetReferenceIdentity;
  role?: string;
  storyboard?: StoryboardAuthorFields;
  baseCandidate: PlanCandidate;
  userPatch: Partial<Omit<PlanCandidate, "candidateId" | "revision">>;
  registry: Pick<ModuleRegistry, "resolve"> & Partial<Pick<ModuleRegistry, "snapshot">>;
  videoModelCandidates?: readonly VideoModelCandidate[];
  /** 用户给每一种任务设的默认（多家同名时只看这一个事实，U1）。 */
  defaultModelForTaskKind?: SemanticGenerationCandidateDeps["defaultModelForTaskKind"];
  /** 同计划通过 `storyboard.anchorIds` 传入的锚点产出需求。 */
  extraReferenceDemands?: readonly ReferenceDemand[];
}): PlanPatchResolution {
  const { baseCandidate, registry, videoModelCandidates } = input;
  const requested = followNewcomerPick(baseCandidate, input.userPatch, input.defaultModelForTaskKind);
  // 换模型时写下的名字先经名字主人认出目录里那一行（与起草同一个阶梯）：落盘的是目录原样的两段。
  const renamed = typeof requested.modelId === "string" && requested.modelId.trim()
    ? resolvePatchedModel({ registry, ...(input.defaultModelForTaskKind ? { defaultModelForTaskKind: input.defaultModelForTaskKind } : {}) },
      { ...(typeof requested.providerId === "string" ? { providerId: requested.providerId } : {}), modelId: requested.modelId },
      baseCandidate.mode, baseCandidate.providerId)
    : undefined;
  const userPatch = renamed ? {
    ...(renamed.resolved?.modeId ? { modeId: renamed.resolved.modeId } : {}),
    ...(renamed.resolved?.variantId ? { variantId: renamed.resolved.variantId } : {}),
    ...requested,
    providerId: renamed.providerId,
    modelId: renamed.modelId,
  } : requested;
  const nextProviderId = typeof userPatch.providerId === "string" ? userPatch.providerId : baseCandidate.providerId;
  const nextModelId = typeof userPatch.modelId === "string" ? userPatch.modelId : baseCandidate.modelId;
  const modelChanged = nextProviderId !== baseCandidate.providerId || nextModelId !== baseCandidate.modelId;
  // 只换了生成方式（档案模式 id）、没写种类：种类跟着这个生成方式走（付费卡上切「文生图 / 图生图」、画布连来参考图时卡自己
  // 切过去，都是这一下）。不跟的话候选就成了「模式 id 说改图、种类说文生图」——派发按种类挑供应商的 mapping，
  // 文生图那一份不收参考图，点下去在出站前被拒（2026-10-02 pb02：`catalog generation parameter is unsupported: image_urls`）。
  const modeIdChanged = typeof userPatch.modeId === "string" && userPatch.modeId.trim() !== ""
    && normalizedWord(userPatch.modeId) !== normalizedWord(baseCandidate.modeId ?? "");
  const modeFromModeId = userPatch.mode === undefined && modeIdChanged
    ? modeForArchetypeMode(registry, nextProviderId, nextModelId, userPatch.modeId as string)
    : undefined;
  const modeChanged = (typeof userPatch.mode === "string" && normalizedWord(userPatch.mode) !== normalizedWord(baseCandidate.mode))
    || (modeFromModeId !== undefined && !sameTaskKind(modeFromModeId, baseCandidate.mode));
  // 换了模型、没另写模式：这一镜还是同一种任务（图还是图），只是模式字符串按新模型目录里的拼法来。
  // 新模型做不了这一种就不换——下面 `admitShotIdentity` 当场拒绝，不悄悄把图片镜头变成视频镜头（第 9 条）。
  const followedMode = modelChanged && userPatch.mode === undefined && modeFromModeId === undefined
    ? declaredModeForModel(registry, nextProviderId, nextModelId, baseCandidate.mode)
    : undefined;
  const nextMode = modeFromModeId !== undefined && !sameTaskKind(modeFromModeId, baseCandidate.mode) ? modeFromModeId : followedMode;
  // 身份那一半先并（模型 / 模式 / 变体），参数先留着原来那份：原有参数要按**新的**身份清残留。
  const identityCandidate = {
    ...baseCandidate,
    ...userPatch,
    ...(nextMode ? { mode: nextMode } : {}),
    ...(modelChanged && userPatch.variantId === undefined ? { variantId: undefined } : {}),
    ...((modelChanged || modeChanged) && userPatch.modeId === undefined ? { modeId: undefined } : {}),
    parameters: baseCandidate.parameters,
    references: userPatch.references ?? baseCandidate.references,
  } as PlanCandidate;
  // Editing an old shot may be the first use after its provider was removed.
  // Validate before pruning parameters so a missing catalog row retains the provider and a corrective action.
  admitShotIdentity(identityCandidate, registry, input.role);
  // 原有参数里新身份不接受的（换模型带来的残留）清掉并上报；这一次传的未知键也在 `normalizeAuthoredCandidate` → `admitAuthoredSettings` 里清掉并上报，认识但非法的取值仍由下面准入当场拒。
  const stripped = stripParametersNotAccepted(identityCandidate, registry, videoModelCandidates);
  const kept = stripped.candidate.parameters;
  // ── 改草稿 = 只改被点名的参数，其余不动（2026-10-05 协调会话定的规则）──
  // 以前这里是 `userPatch.parameters ?? base`：整份替换。Agent 写 `{resolution: "4K"}` 是想改清晰度，
  // 结果比例被清回默认；只改比例时 4K 掉回 1K（验收线实测）。现在点名的键合并进原有参数；
  // 要清掉一个键必须显式写 `null`。付费卡每次带的是这一镜的完整参数集，合并与替换结果相同。
  // 点名的参数单独过语义翻译（比例 → 这个模式的真实键），与 create 两扇门同一个函数；原有参数只当「同一档」的参照。
  // 合并规则（点名的键覆盖、null 删键）与文稿方案改一镜是同一个函数（`mergeNamedParameters`）。
  const normalizedIdentity = normalizeVideoCandidate(stripped.candidate, videoModelCandidates);
  const reseed = modelChanged || modeChanged || modeIdChanged || userPatch.references !== undefined || userPatch.variantId !== undefined;
  const derivedKey = baseCandidate.derivedVideoAspectKey;
  const retained = { ...kept };
  if (derivedKey && reseed) delete retained[derivedKey];
  let derivedVideoAspectKey = derivedKey && reseed ? null : derivedKey;
  const written = mergeNamedParameters({}, userPatch.parameters);
  const { candidate, storyboard, adjustments, clearedParameters: unused } = normalizeAuthoredCandidate(
    { ...stripped.candidate, parameters: written }, registry, videoModelCandidates, kept,
    { partial: true, enforceExplicitModeInputs: false, role: input.role, storyboard: input.storyboard },
  );
  const reset = Object.fromEntries(adjustments.filter(item => item.applied === null).map(item => [item.field, null]));
  const merged = mergeNamedParameters(retained, { ...userPatch.parameters, ...reset }, () => candidate.parameters);
  if (derivedKey && (derivedKey in candidate.parameters || userPatch.parameters?.[derivedKey] === null)) derivedVideoAspectKey = null;
  const composed = { ...normalizedIdentity, parameters: merged, derivedVideoAspectKey };
  const normalizedCandidate = reseed ? seedVideoCandidateAspect(composed, videoModelCandidates, input.resolveAsset) : composed;
  const mergedParameters = normalizedCandidate.parameters;
  const clearedParameters = [...new Set([...stripped.cleared, ...unused])];
  const changedParameters = parameterChanges(baseCandidate.parameters, mergedParameters);
  // 改了方式或改了参考（例如清空 references 但还留着 modeId="firstlast"，或切到吃图方式未给图）：与建草稿走同一套必填槽准入。
  if ((userPatch.modeId !== undefined || userPatch.references !== undefined) && normalizedCandidate.modeId) {
    admitExplicitModeInputs(normalizedCandidate, videoModelCandidates, input.extraReferenceDemands);
  }
  // 判的是**归一之后**的候选：变体别名（`fast-face` → `fast`）要先被认成正名，
  // 否则合法的别名会被自己的变体清单拒掉。
  // 点名的档位同样要过准入：不归视频归一管的模型以前只改档位时没有人核过，写错的档位会原样落盘。
  if (userPatch.parameters !== undefined || userPatch.variantId !== undefined || (reseed && normalizedCandidate.derivedVideoAspectKey)) {
    // 只做**准入**那一趟，不做提示词投影：plan 这条路拿不到 `referenceSourceUrls`，
    // 整份合同编译一遍会让任何一份 prompt 里带 `@[asset:…]` 的草稿改一次参数就被
    // 「投影不出 @image1」打回。判据与 preview/gate_request 是同一趟（`admitPlanCandidate`）。
    const admit = input.documentRow && userPatch.prompt === undefined && !baseCandidate.prompt.trim() ? admitDraftSettings : admitPlanCandidate;
    admit(normalizedCandidate, registry, videoCompileOptions(normalizedCandidate, videoModelCandidates));
  }
  return {
    ...(storyboard ? { storyboard } : {}),
    normalizedPatch: {
      ...userPatch,
      ...(nextMode && nextMode !== baseCandidate.mode ? { mode: nextMode } : {}),
      // 清理过就必须**连同清理后的参数一起落盘**。漏掉这一行时清理只是算了一遍、报了一遍，
      // 存的还是旧参数——「不上报 clearedParameters」那个变异当时因此杀不掉（2026-09-22 验收）。
      //
      // 调用方这一次写了参数时，落盘的是**翻译之后**的那份（语义比例已换成真实键）；只落 userPatch 原样，
      // 下一次读盘归一会把 `aspectRatio` 当残留清掉——用户说的比例就又悄悄没了。
      ...(clearedParameters.length || changedParameters.length || userPatch.parameters !== undefined ? { parameters: mergedParameters } : {}),
      ...(normalizedCandidate.derivedVideoAspectKey !== derivedKey ? { derivedVideoAspectKey: normalizedCandidate.derivedVideoAspectKey } : {}),
      ...(normalizedCandidate.variantId ? { variantId: normalizedCandidate.variantId } : { variantId: undefined }),
      ...(normalizedCandidate.modeId ? { modeId: normalizedCandidate.modeId } : { modeId: undefined }),
    },
    ...(modelChanged || modeChanged || changedParameters.length || clearedParameters.length ? {
      changeset: {
        modelChanged, modeChanged,
        // 这一次实际改了哪几个键（改前 → 改后；不在 = 这一镜原来没有 / 现在没有）。Agent 照它向用户说改了什么。
        ...(changedParameters.length ? { changedParameters } : {}),
        ...(modelChanged && userPatch.variantId === undefined && baseCandidate.variantId ? { clearedVariantId: baseCandidate.variantId } : {}),
        ...((modelChanged || modeChanged) && userPatch.modeId === undefined && baseCandidate.modeId ? { clearedModeId: baseCandidate.modeId } : {}),
        ...(clearedParameters.length ? { clearedParameters } : {}),
        previousModel: `${baseCandidate.providerId}/${baseCandidate.modelId}`,
        nextModel: `${nextProviderId}/${nextModelId}`,
      },
    } : {}),
    ...(renamed?.resolved ? { modelNameResolved: renamed.resolved } : {}),
    ...(adjustments.length ? { adjustments } : {}),
    ...(clearedParameters.length ? { clearedParameters } : {}),
  };
}

/**
 * **读盘归一**：把一张**存量草稿**身上这个模型已经不接受的参数清掉，并**落盘一次**。
 *
 * 为什么在读点做而不是逐入口补（2026-09-22 第二轮验收）：上一轮只在 `plan` 那条路清理，
 * 于是 `preview` 算了一遍但不回写、`gate_request` 压根不清——同一张未改动的草稿
 * **预览看得见、点确认时炸**（`unknown_parameter`）。破坏没关闭，只是从预览挪到了付费闸。
 * 所有 capability 都经 `operations.read` 这一个读点，所以归一放这里：
 * 读出来的就是干净的，下游不必各自记得清一次。
 *
 * 只动 `draft`：已密封/已提交的操作是花钱闸的凭据，一个字都不能改。
 */
export async function normalizeStoredDraft(input: {
  operation: GenerationOperationLike;
  projectId: string;
  operationId: string;
  now: string;
  registry: Pick<ModuleRegistry, "resolve">;
  videoModelCandidates?: readonly VideoModelCandidate[];
  patch: (projectId: string, operationId: string, patch: Partial<Omit<PlanCandidate, "candidateId" | "revision">>, now: string, shotId?: string) => GenerationOperationLike | Promise<GenerationOperationLike>;
}): Promise<{ operation: GenerationOperationLike; clearedParameters: string[] }> {
  const { operation, registry, videoModelCandidates } = input;
  if (operation.state !== "draft") return { operation, clearedParameters: [] };
  const cleared = new Set<string>();
  let current = operation;
  // 有镜表时逐镜清理，顶层预览由镜头写口同步，避免重复改同一镜。
  const units = operation.shots?.length ? operation.shots : [{ candidate: operation.candidate, shotId: undefined }];
  for (const unit of units) {
    const stripped = stripParametersNotAccepted(unit.candidate, registry, videoModelCandidates);
    if (stripped.cleared.length === 0) continue;
    for (const key of stripped.cleared) cleared.add(key);
    current = await input.patch(input.projectId, input.operationId, { parameters: stripped.candidate.parameters }, input.now, unit.shotId);
  }
  return { operation: current, clearedParameters: [...cleared].sort() };
}

function recordObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) refuseArgument(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

/**
 * 画布草稿的单镜或批量多镜原子改稿：全批先扫完准入（缺 shotId / 缺素材 / 非法参数一次合并报全且零脏写），
 * 全部通过后再按序写回 store 并汇总 modelNamesResolved 与 adjustments。
 */
export async function executeCanvasPlanPatchBatch<Op extends {
  operationId: string;
  candidate: PlanCandidate;
  shots?: ReadonlyArray<{ shotId: string; role?: string; anchorKind?: string; candidate: PlanCandidate }>;
}>(input: {
  current: Op;
  params: Record<string, unknown>;
  projectId: string;
  operationId: string;
  now: () => string;
  registry: Pick<ModuleRegistry, "resolve"> & Partial<Pick<ModuleRegistry, "snapshot">>;
  videoModelCandidates?: readonly VideoModelCandidate[];
  defaultModelForTaskKind?: SemanticGenerationCandidateDeps["defaultModelForTaskKind"];
  resolveAsset?: ResolveAssetReferenceIdentity;
  resolvePatchReferences: (projectId: string, value: unknown) => PlanCandidate["references"];
  stage?: DraftStage;
  applyPatch: (patch: Partial<Omit<PlanCandidate, "candidateId" | "revision">>, now: string, shotId?: string, envelope?: PlanPatchEnvelope) => Op | Promise<Op>;
}): Promise<Record<string, unknown>> {
  const { current, params, projectId, operationId } = input;
  const batchEntries = Array.isArray(params.patches)
    ? params.patches.map((entry, idx) => {
        const rec = recordObject(entry, `generation patches[${idx}]`);
        const entryShotId = typeof rec.shotId === "string" && rec.shotId.trim() ? rec.shotId.trim() : undefined;
        if (!entryShotId) refuseArgument(`patches[${idx}] requires shotId.`);
        return { shotId: entryShotId, rawPatch: recordObject(rec.patch, `generation patches[${idx}].patch`) };
      })
    : [{
        shotId: params.shotId,
        rawPatch: recordObject(params.patch, "generation patch"),
      }];

  const resolvedBatch: Array<{ shotId?: string; envelope?: PlanPatchEnvelope; changedFields: string[] } & PlanPatchResolution> = [];
  const failures: DraftIssue[] = [];

  for (const [index, entry] of batchEntries.entries()) {
    try {
      const { shot: targetShot, baseCandidate } = resolveGenerationPatchTarget(current, entry.shotId);
      const { references: patchedReferences, storyboard: patchedStoryboard, title, ...patchRest } = entry.rawPatch as
        Partial<Omit<PlanCandidate, "candidateId" | "revision">> & { references?: unknown; title?: string; storyboard?: StoryboardAuthorFields };
      const userPatch: Partial<Omit<PlanCandidate, "candidateId" | "revision">> = patchedReferences === undefined
        ? patchRest
        : { ...patchRest, references: input.resolvePatchReferences(projectId, patchedReferences) };
      const resolved = resolvePlanPatch({
        baseCandidate, role: targetShot?.role, storyboard: patchedStoryboard,
        userPatch,
        resolveAsset: input.resolveAsset,
        registry: input.registry,
        videoModelCandidates: input.videoModelCandidates,
        ...(input.defaultModelForTaskKind ? { defaultModelForTaskKind: input.defaultModelForTaskKind } : {}),
      });
      const story = targetShot?.role === "anchor" ? undefined : resolved.storyboard;
      const envelope: PlanPatchEnvelope | undefined = targetShot && (story || title) ? {
        ...(title ? { title } : {}),
        ...shotAuthorFields(story),
        ...(story?.anchorIds ? { anchorIds: resolveAnchorIds(story.anchorIds, targetShot.shotId, current.shots ?? []) } : {}),
      } : undefined;
      noteUnlinkedCards(resolved, story?.anchorIds, envelope?.anchorIds);
      const previousTitle = targetShot && "title" in targetShot && typeof (targetShot as { title?: unknown }).title === "string"
        ? (targetShot as { title: string }).title
        : undefined;
      const changedFields = [
        ...(userPatch.prompt !== undefined && userPatch.prompt !== baseCandidate.prompt ? ["prompt"] : []),
        ...(title !== undefined && title !== previousTitle ? ["title"] : []),
        ...(userPatch.references !== undefined ? ["references"] : []),
        ...(story && Object.keys(story).length ? ["storyboard"] : []),
        ...(resolved.changeset?.modelChanged ? ["model"] : []),
        ...(resolved.changeset?.modeChanged ? ["mode"] : []),
        ...(Array.isArray(resolved.changeset?.changedParameters)
          ? resolved.changeset.changedParameters.map((item) => (item as { key?: string }).key).filter((key): key is string => Boolean(key))
          : []),
      ];
      resolvedBatch.push({ shotId: targetShot?.shotId, ...resolved, ...(envelope ? { envelope } : {}), changedFields: [...new Set(changedFields)] });
    } catch (error) {
      failures.push({ index, shotId: typeof entry.shotId === "string" ? entry.shotId : undefined, error });
    }
  }

  rejectInvalidShots(failures);

  const apply = async (saved?: (shotId: string) => void) => {
    let operation = current;
    const resolvedNames: ResolvedModelName[] = [];
    const changesets: Array<Record<string, unknown>> = [];
    const editedShots: Array<Record<string, unknown>> = [];
    for (const item of resolvedBatch) {
      operation = await input.applyPatch(item.normalizedPatch, input.now(), item.shotId, item.envelope);
      if (item.shotId) saved?.(item.shotId);
      if (item.modelNameResolved) resolvedNames.push(item.modelNameResolved);
      if (item.changeset) changesets.push(item.shotId ? { shotId: item.shotId, ...item.changeset } : item.changeset);
      editedShots.push({
        shotId: item.shotId ?? "shot-1",
        changedFields: item.changedFields,
        ...(item.changeset ? { changeset: item.changeset } : {}),
      });
    }

    return {
      operation,
      taskRef: generationTaskReference(operation.operationId ?? operationId),
      nextAction: "preview",
      ...(batchEntries.length === 1 && resolvedBatch[0]?.changeset ? { changeset: resolvedBatch[0].changeset } : {}),
      ...(batchEntries.length > 1 && changesets.length ? { changesets } : {}),
      ...(editedShots.length ? { editedShots } : {}),
      ...(resolvedNames.length ? { modelNamesResolved: resolvedNames } : {}),
      ...settingReceipt(resolvedBatch.map(item => ({ ...item, shotId: item.shotId ?? "shot-1" }))),
    };
  };
  if (!input.stage) return apply();
  input.stage(apply);
  return {};
}
