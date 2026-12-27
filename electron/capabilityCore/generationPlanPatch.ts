// 改稿准入、逐镜字段核对和提交回执。候选归 Run，已落地的节点由画布在写回时再核对。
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
import { landedCells, type LandedWrite, checkDraftRows, stamp, UnseenEdit, type DraftRow, type EditReader } from "../shared/agentCapabilities/seenWrite";
import { DRAFT_PROMPT_OMISSIONS, WRITTEN_DRAFT_FIELDS, type CheckedCanvasEdit } from "../shared/agentLane/draftCanvasLanding";
import { shotLabel, generationShotEnvelopeOf, withShotAuthorFields, shotAuthorFields, type GenerationShotEnvelope, type ShotAuthorPatch } from "../shared/generationShotEnvelope";
import type { GenerationInvocationContext } from "../shared/agentCapabilities/generationInvocationContext";
import { generationCandidateSchema, type PresentationTarget, type ShotAddress, type ShotRevision, type StoryboardAuthorFields } from "../shared/agentCapabilities/generationPlanSchemas";
import { generationTaskReference } from "../shared/agentCapabilities/taskReference";
import { mergeNamedParameters, parameterChanges } from "../shared/generationParameterPatch";
import { SECONDS_KEYS } from "../shared/videoCapabilities/paramValue";
import type { ReferenceDemand } from "../shared/canvas/edgeAdmission";
import { resolveAnchorIds } from "../shared/visualAnchorKind";
import { resolveGenerationPatchTarget } from "../productionRun/productionGenerationPlanEdits";

type RevisionItem = ShotRevision["items"][number];
function mergeEdit(left: RevisionItem["patch"], right: RevisionItem["patch"]): RevisionItem["patch"] {
  const fields = { ...left.storyboard, ...right.storyboard };
  if (left.storyboard?.keyframe && right.storyboard?.keyframe) fields.keyframe = { ...left.storyboard.keyframe, ...right.storyboard.keyframe };
  return { ...left, ...right, ...(Object.keys(fields).length ? { storyboard: fields } : {}),
    ...(left.parameters || right.parameters ? { parameters: { ...left.parameters, ...right.parameters } } : {}) };
}

export type AddressedPresentation = {
  operationId: string; sourceDocumentId?: string; shotIds?: string[];
  presentationTargets?: PresentationTarget[]; excludedShotIds?: string[];
};

/** History is evidence of a former binding, never evidence that the card still belongs to it. */
export async function addressPresentation(
  projectId: string, params: Record<string, unknown>, target: GenerationInvocationContext["storyboardTarget"],
  { operations, requestRenderer }: Pick<GenerationPlanningCoreDependencies, "operations" | "requestRenderer">,
): Promise<AddressedPresentation | undefined> {
  const planId = typeof params.operationId === "string" ? params.operationId.trim() : undefined;
  const names = params.shotIds as string[] | undefined;
  const reject = (why: string): never => refuseArgument(
    why + " No card was offered. Use look_at_canvas for current node ids and name cards of one plan at a time.", { field: "shotIds" });
  if (!planId && !names?.length) return reject("Name canvas cards or a plan.");
  if (target && target.projectId !== projectId) return reject("The project has changed.");

  const history = (operations.canvasShots?.(projectId, names ?? [], "present") ?? []).filter(row =>
    (row.operationId === planId && (!names || names.includes(row.shotId))) || row.nodeIds.some(id => names?.includes(id)));
  if (planId && !history.some(row => row.nodeIds.length) && (!names || !requestRenderer)) return;
  if (!requestRenderer) return reject("The current bindings could not be verified.");
  const canvasTargets = target ? [] : history.filter(row => !row.sourceDocumentId && row.nodeIds.length);
  const reply = await requestRenderer("storyboard.has-design", { projectId, inspectTargets: true, forPresentation: true,
    ...(target ? { documentId: target.sourceDocumentId } : {}), canvasTargets }, 15_000);
  if (!Array.isArray(reply)) return reject("The current bindings could not be verified.");

  const allowed = (row: ShotAddress) => !target || (row.sourceDocumentId === target.sourceDocumentId
    && target.plans.some(plan => plan.id === row.operationId) && (!target.designId || row.operationId === target.designId)
    && (!target.shotIds || target.shotIds.includes(row.shotId)));
  const same = (a: ShotAddress, b: ShotAddress) => a.operationId === b.operationId && a.shotId === b.shotId && a.sourceDocumentId === b.sourceDocumentId;
  const live = (reply as ShotAddress[]).filter(row => {
    const point = row.presentation;
    if (!allowed(row) || !point || point.shotId !== row.shotId || row.nodeIds.length !== 1 || row.nodeIds[0] !== point.nodeId) return false;
    if (row.sourceDocumentId) return true;
    return canvasTargets.some(saved => same(saved, row) && saved.nodeIds.includes(point.nodeId) &&
      typeof saved.prior === "number" && saved.prior === point.prior);
  });
  const excludedShotIds = history.filter(row => row.operationId === planId && row.nodeIds.length &&
    !live.some(current => same(current, row) && row.nodeIds.includes(current.presentation!.nodeId))).map(row => row.shotId);
  if (!names) {
    // A canvas result can predate this Run's offer ledger. It may only subtract from the
    // pending set. Never turn this inspection into an explicit request for all other cards.
    const presentationTargets = live.flatMap(row => {
      if (row.operationId !== planId || row.sourceDocumentId || !row.presentation) return [];
      if (row.presentation.hasResult) {
        excludedShotIds.push(row.shotId);
        return [];
      }
      return [row.presentation];
    });
    if (!planId || (!excludedShotIds.length && !presentationTargets.length)) return;
    const sourceDocumentId = history.find(row => row.operationId === planId)?.sourceDocumentId;
    return { operationId: planId, sourceDocumentId, ...(excludedShotIds.length ? { excludedShotIds } : {}),
      ...(presentationTargets.length ? { presentationTargets } : {}) };
  }

  const selected: ShotAddress[] = [];
  for (const name of names) {
    // A plan + stable shot id may also refer to a draft which has never been materialized.
    const byShot = planId && history.find(row => row.operationId === planId && row.shotId === name);
    const byNode = live.filter(row => row.presentation!.nodeId === name);
    if (byNode.length) {
      if (byNode.length !== 1) return reject(name + " has conflicting current bindings.");
      selected.push(byNode[0]);
      continue;
    }
    if (!planId) return reject(name + " is not a unique current canvas card in this selection.");
    const rows = (reply as ShotAddress[]).filter(row => row.operationId === planId && row.shotId === name && allowed(row));
    if (excludedShotIds.includes(name) || rows.length > 1 || rows.some(row => row.nodeIds.length && !live.includes(row))) {
      return reject(name + " is no longer bound to this plan.");
    }
    if (rows.length) selected.push(rows[0]);
    else if (byShot && !byShot.sourceDocumentId && !byShot.nodeIds.length && !target) selected.push(byShot);
    else return reject(name + " is not in this plan or selection.");
  }
  const first = selected[0];
  if (!first) return reject("No cards were named.");
  if (selected.some(row => row.operationId !== first.operationId || row.sourceDocumentId !== first.sourceDocumentId ||
    (planId && row.operationId !== planId))) {
    return reject(selected.map((row, i) => names[i] + " belongs to " + row.operationId + " (" + row.shotId + ").").join("\n"));
  }
  const shotIds = selected.map(row => row.shotId);
  if (new Set(shotIds).size !== shotIds.length) return reject("Name each card only once.");
  const presentationTargets = selected.flatMap(row => row.presentation ? [row.presentation] : []);
  return { operationId: first.operationId, sourceDocumentId: first.sourceDocumentId, shotIds,
    ...(presentationTargets.length ? { presentationTargets } : {}) };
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
  prepare: (params: { operationId: string; patches: RevisionItem[] }, sourceDocumentId: string | undefined, stage: DraftStage, addresses: ShotAddress[]) => Promise<void>,
  editReader?: EditReader,
) {
  const { items } = revision;
  const options: ShotAddress[] = target ? [] : operations.canvasShots?.(projectId, items.map(item => item.shotId)) ?? [];
  if (requestRenderer) {
    const canvasTargets = editReader && options.flatMap(option => {
      if (revision.operationId && option.operationId !== revision.operationId) return [];
      const edits = items.filter(item => option.shotId === item.shotId || option.nodeIds.includes(item.shotId));
      const keys = new Set(edits.flatMap(item => Object.keys(item.patch.parameters ?? {})));
      if (SECONDS_KEYS.some(key => keys.has(key))) SECONDS_KEYS.forEach(key => keys.add(key));
      return edits.length ? [{ ...option, parameterKeys: [...keys] }] : [];
    });
    const docs = await requestRenderer("storyboard.has-design", { projectId, inspectTargets: true,
      ...(canvasTargets?.length ? { canvasTargets } : {}),
      documentId: target?.sourceDocumentId, designId: revision.operationId ?? target?.designId }, 15_000);
    if (!Array.isArray(docs)) refuseArgument("Could not verify which plan owns these shots. Next: check the current shot ids before retrying.", { field: "items" });
    for (const row of docs as ShotAddress[]) {
      if (row.live) {
        const address = options.find(option => option.operationId === row.operationId && option.shotId === row.shotId);
        if (address) Object.assign(address, row);
        continue;
      }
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
      await prepare(params, sourceDocumentId, stage, options);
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
  // 换模型时写下的名字先经名字主人认出目录里那一行（与起草同一个阶梯）：落盘的是目录原样的两段。
  const renamed = typeof input.userPatch.modelId === "string" && input.userPatch.modelId.trim()
    ? resolvePatchedModel({ registry, ...(input.defaultModelForTaskKind ? { defaultModelForTaskKind: input.defaultModelForTaskKind } : {}) },
      { ...(typeof input.userPatch.providerId === "string" ? { providerId: input.userPatch.providerId } : {}), modelId: input.userPatch.modelId },
      baseCandidate.mode, baseCandidate.providerId)
    : undefined;
  const userPatch = renamed ? {
    ...(renamed.resolved?.modeId ? { modeId: renamed.resolved.modeId } : {}),
    ...(renamed.resolved?.variantId ? { variantId: renamed.resolved.variantId } : {}),
    ...input.userPatch,
    providerId: renamed.providerId,
    modelId: renamed.modelId,
  } : input.userPatch;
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
  // 只翻译本次点名的键，按实际键合并到保留的参数上。null 显式清除，未点名的值不动。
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
      // 语义键翻译和残留清理后的值必须一起提交。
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

// 预览与出价共用读盘清理。已密封或提交的候选是授权凭据，原样保留。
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

type StoredShot = GenerationShotEnvelope & { candidate: PlanCandidate };
function draftFields(candidate: PlanCandidate, shot?: GenerationShotEnvelope) {
  const { revision: _revision, candidateId: _id, modelId, providerId, modeId, variantId, ...fields } = candidate;
  // Corrections can include both the draft and the live projection. Never expose library metadata.
  return { ...fields, references: candidate.references.map(stamp), model: { providerId, modelId, modeId, variantId },
    ...(shot && generationShotEnvelopeOf(shot)), title: shotLabel({ ...shot, candidate }) };
}

export function newDraftReceipt(operationId: string, shots: readonly StoredShot[]) {
  const result = checkDraftRows(shots.map(({ candidate, ...shot }) => ({
    target: ["draft", operationId, shot.shotId], before: {}, after: draftFields(candidate, shot),
  })), undefined);
  return { [WRITTEN_DRAFT_FIELDS]: result.status === "ready" ? result.written : [] };
}

/** 落画布这一笔写上去的格子记成见过：草稿那一半和核对时是同一个投影。文稿方案的格子不在这儿记。 */
export function landedDraftReceipt(operationId: string, operation: {
  sourceDocumentId?: string; candidate: PlanCandidate; shots?: ReadonlyArray<StoredShot>;
}, wrote: readonly LandedWrite[]) {
  if (operation.sourceDocumentId) return [];
  return wrote.flatMap((entry) => {
    const stored = operation.shots?.find(shot => shot.shotId === entry.shotId);
    if (!stored && entry.shotId !== operation.candidate.candidateId) return [];
    const { candidate, ...shot } = stored ?? { candidate: operation.candidate };
    return landedCells(["draft", operationId, entry.shotId], draftFields(candidate, stored ? shot as GenerationShotEnvelope : undefined), entry);
  });
}

/**
 * 画布草稿的单镜或批量多镜原子改稿：全批先扫完准入（缺 shotId / 缺素材 / 非法参数一次合并报全且零脏写），
 * 全部通过后再按序写回 store 并汇总 modelNamesResolved 与 adjustments。
 */
export async function executeCanvasPlanPatchBatch<Op extends {
  operationId: string;
  candidate: PlanCandidate;
  shots?: ReadonlyArray<StoredShot>;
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
  editReader?: EditReader;
  addresses?: ShotAddress[];
  applyPatch: (patch: Partial<Omit<PlanCandidate, "candidateId" | "revision">>, now: string, shotId?: string, envelope?: PlanPatchEnvelope, verify?: (latest: Op) => CheckedCanvasEdit | undefined) => Op | Promise<Op>;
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

  const resolvedBatch: Array<PlanPatchResolution & { shotId?: string; envelope?: PlanPatchEnvelope;
    changedFields: string[]; base: PlanCandidate }> = [];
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
      const { modelChanged, modeChanged, changedParameters } = resolved.changeset ?? {};
      const changedFields = [
        ...(userPatch.prompt !== undefined && userPatch.prompt !== baseCandidate.prompt ? ["prompt"] : []),
        ...(title !== undefined && title !== targetShot?.title ? ["title"] : []),
        ...(resolved.normalizedPatch.references !== undefined
          && stamp(resolved.normalizedPatch.references) !== stamp(baseCandidate.references) ? ["references"] : []),
        ...(story && Object.keys(story).length ? ["storyboard"] : []),
        ...(modelChanged ? ["model"] : []), ...(modeChanged ? ["mode"] : []),
        ...(Array.isArray(changedParameters) ? changedParameters.map(({ key }) => key as string) : []),
      ];
      resolvedBatch.push({ ...resolved, shotId: targetShot?.shotId, base: baseCandidate, envelope, changedFields: [...new Set(changedFields)] });
    } catch (error) {
      failures.push({ index, shotId: typeof entry.shotId === "string" ? entry.shotId : undefined, error });
    }
  }

  rejectInvalidShots(failures);

  const addressOf = (id: string) => input.addresses?.find(row => row.operationId === operationId && row.shotId === id);
  const seen = input.editReader?.capture(resolvedBatch.map(item => ["draft", operationId, item.shotId ?? item.base.candidateId]));
  function verify(source: Op, items = resolvedBatch) {
    const rows = items.map((item): DraftRow => {
      const { shot, baseCandidate } = resolveGenerationPatchTarget(source, item.shotId);
      const id = shot?.shotId ?? baseCandidate.candidateId;
      // The store consumes a complete parameter bag. Rebase only the admitted delta onto a newer snapshot.
      const patch = item.normalizedPatch;
      if (seen && baseCandidate.revision !== item.base.revision && patch.parameters && !item.changeset?.modelChanged && !item.changeset?.modeChanged) {
        const delta = parameterChanges(item.base.parameters, patch.parameters);
        patch.parameters = mergeNamedParameters(baseCandidate.parameters, Object.fromEntries(delta.map(({ key, after }) => [key, after ?? null])));
      }
      const before = draftFields(baseCandidate, shot);
      const after = draftFields({ ...baseCandidate, ...patch }, shot && withShotAuthorFields(shot, item.envelope));
      const live = addressOf(id)?.live;
      if (!item.envelope?.title && live && live.title !== before.title) after.title = before.title;
      return { target: ["draft", operationId, id], before, after, live };
    });
    const check = checkDraftRows(rows, seen);
    if (check.status === "changed") throw new UnseenEdit(check.feedback);
    return check;
  }
  verify(current);
  const apply = async (saved?: (shotId: string) => void) => {
    let operation = current;
    const resolvedNames: ResolvedModelName[] = [];
    const changesets: Array<Record<string, unknown>> = [];
    const committed = new Map<string, ReturnType<typeof verify>>();
    for (const item of resolvedBatch) {
      operation = await input.applyPatch(item.normalizedPatch, input.now(), item.shotId, item.envelope, latest => {
        const id = item.shotId ?? latest.candidate.candidateId;
        const check = verify(latest, [item]);
        committed.set(id, check);
        const address = addressOf(id);
        if (!address?.live) return;
        const { shotId, nodeIds, prior, live } = address;
        const fields = Object.fromEntries(check.written.filter(({ field }) => field in live).map(({ field }) => [field, stamp(live[field])]));
        if ("model" in fields && typeof live.modelStamp === "string") {
          fields.model = live.modelStamp;
          // 档案默认值也可能覆盖同名控件。随模型选择交接旧值，但不把它们算作助手写入的字段。
          for (const [key, value] of Object.entries(live)) if (key.startsWith("parameters.")) fields[key] = stamp(value);
        }
        if (check.written.some(cell => cell.field === "references") && typeof live.referenceListStamp === "string") fields.references = live.referenceListStamp;
        return { shotId, nodeId: nodeIds[0], prior, fields };
      });
      if (item.shotId) saved?.(item.shotId);
      if (item.modelNameResolved) resolvedNames.push(item.modelNameResolved);
      if (item.changeset) changesets.push(item.shotId ? { shotId: item.shotId, ...item.changeset } : item.changeset);
    }
    const editedShots = resolvedBatch.map(({ shotId, changedFields, changeset, base }) => ({
      shotId: shotId ?? base.candidateId, changedFields, ...(changeset ? { changeset } : {}),
    }));
    const checks = [...committed.values()];
    const notice = checks.map(check => check.notice).filter(Boolean).join("; ");
    return {
      operation,
      [DRAFT_PROMPT_OMISSIONS]: checks.flatMap(check => check.omissions ?? []),
      [WRITTEN_DRAFT_FIELDS]: checks.flatMap(check => check.written),
      ...(notice ? { notice } : {}),
      taskRef: generationTaskReference(operation.operationId ?? operationId),
      nextAction: "preview",
      ...(batchEntries.length === 1 && resolvedBatch[0]?.changeset ? { changeset: resolvedBatch[0].changeset } : {}),
      ...(batchEntries.length > 1 && changesets.length ? { changesets } : {}),
      ...(editedShots.length ? { editedShots } : {}),
      ...(resolvedNames.length ? { modelNamesResolved: resolvedNames } : {}),
      ...settingReceipt(resolvedBatch.map(item => ({ ...item, shotId: item.shotId ?? item.base.candidateId }))),
    };
  };
  if (!input.stage) return apply();
  input.stage(apply);
  return {};
}
