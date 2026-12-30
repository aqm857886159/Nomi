/**
 * 起草准入：一份草稿落库之前，每一镜（多镜 / 文稿补镜 / 单镜）都过同一套检查——
 * 候选合成 → 归一 → 身份核对（模型 + 模式）→ 参数值。从 `mcpGenerationTools.ts` 拆出（文件体积冻结线），
 * 规则一条没变：首建、补镜头、单镜都调这里，不另写一台。
 *
 * 认名在合成器里经名字主人（`modelHandle.ts`）发生；`noteResolvedModelName` 只是把「这次不是一字不差
 * 落下的名字」交回给调用方装进回执，这里不判名字、不挑方式。
 */
import type { GenerationDefaultTaskKind } from "../shared/contracts/generationModelDefaultsContract";
import { shotAuthorFields } from "../shared/generationShotEnvelope";
import { storyboardAuthorFieldsSchema } from "../shared/agentCapabilities/generationPlanSchemas";
import { desktopT } from "../desktopStrings";
import { admitPlanCandidate, type PlanCandidate } from "./executionContract";
import { refuseArgument } from "./transportFailure";
import { noteUnlinkedCards, rejectInvalidShots, settingReceipt, type AuthoredCandidate, type DraftSettingReceipt } from "./generationAuthoredSettings";
import type { AssertReferencesResolvable, ComposedShots, GenerationOperationDraftShot, ScriptBatch } from "./mcpGenerationMultiShot";
import { normalizeAuthoredCandidate, videoCompileOptions } from "./mcpGenerationVideoResolve";
import type { ModuleRegistry } from "./moduleRegistry";
import { isShotStill, resolveAnchorIds, takesPlanCards, visualAnchorKindOfPlan, type VisualAnchorKind } from "../shared/visualAnchorKind";
import { admitShotIdentity, DECLARED_DEFAULT_DEVIATION_NOTE, semanticCandidateFromParams, type AssetReferenceIdentity, type DeclaredDefaultDeviation, type SemanticGenerationDefaultResolver } from "./semanticGenerationCandidate";
import type { StoryboardSavedFact } from "./generationDocumentPlan";
import type { ResolvedModelName } from "../shared/agentCapabilities/modelHandle";
import { generationTaskReference } from "../shared/agentCapabilities/taskReference";
import type { VideoModelCandidate } from "../shared/videoCapabilities/recommendation";
import { paramSeconds } from "../shared/videoCapabilities/paramValue";
import { unsavedTitleNote } from "../shared/storyboard/storyboardSubjectAdapter";
import { referenceDemandForRole } from "../shared/canvas/edgeAdmission";
import type { ProjectAgentApprovalPolicy } from "../shared/agentCapabilities/capabilityApprovalPolicy";
import type { GenerationInvocationContext } from "../shared/agentCapabilities/generationInvocationContext";
import type { GenerationOperationStore } from "./generationOperationTypes";

/** 视觉锚才有 `anchorKind`：会落成参考卡的角色 / 场景 / 道具。文本锚（carrier:'text'）和 style 不写，也就不会被连边。 */
function anchorKindOfDraft(shot: Pick<GenerationOperationDraftShot, "role" | "storyboard">): VisualAnchorKind | undefined {
  if (shot.role !== "anchor") return undefined;
  return visualAnchorKindOfPlan(shot.storyboard) ?? undefined;
}

type DraftRegistry = Pick<ModuleRegistry, "resolve"> & Partial<Pick<ModuleRegistry, "snapshot">>;
type NoteResolvedModelName = (entry: ResolvedModelName) => void;
export type DraftNamesReceipt = DraftSettingReceipt & {
  modelNamesResolved?: readonly ResolvedModelName[];
  scriptBatch?: ScriptBatch;
};


export type DraftAdmissionDependencies = {
  registry: DraftRegistry;
  videoModelCandidates?: readonly VideoModelCandidate[];
  defaultModelForTaskKind?: SemanticGenerationDefaultResolver;
  assertReferencesResolvable?: AssertReferencesResolvable;
  resolveAssetReferenceIdentity?: (projectId: string, assetId: string) => AssetReferenceIdentity | undefined;
  candidateFrom: (value: unknown) => PlanCandidate;
  /** 多镜 / 文稿补镜的候选合成（`mcpGenerationMultiShot.ts` 的 `resolveCreateShots`）。 */
  resolveCreateShots: (
    projectId: string,
    params: Record<string, unknown>,
    registry: DraftRegistry,
    noteResolvedModelName?: NoteResolvedModelName,
    previous?: readonly GenerationOperationDraftShot[],
  ) => Promise<ComposedShots | undefined>;
};

/**
 * 起草那一刻就过**确认时用的同一个** `compileParameters`（经 `admitPlanCandidate`，不另写一份校验）。
 * 2026-10-18：起草只核了「模型 + 模式」、不核参数值，坏参数（`seed: "abc"`）照样进草稿、出付费卡，
 * 点「生成」才在合同编译口被拒。现在草稿落库之前就判，拒绝是现有的结构化 ParameterRejection，模型当场能改对再交。
 */
function admitDraftParameters(candidate: PlanCandidate, registry: DraftRegistry, videoModelCandidates?: readonly VideoModelCandidate[]): void {
  admitPlanCandidate(candidate, registry, videoCompileOptions(candidate, videoModelCandidates));
}

/**
 * 一镜的准入：候选合成 → 归一 → 身份核对 → 参数值。单镜起草、补一镜、外部助手直接往画布上建节点
 * （`canvasNodeAdmission.ts`）走的是同一扇门：同一个模型、同一组设置，从哪儿说都落成同一份。
 */
export function admitSingleCandidate(
  deps: Omit<DraftAdmissionDependencies, "resolveCreateShots">,
  input: Readonly<{
    projectId: string;
    operationId: string;
    params: Record<string, unknown>;
    registry?: DraftRegistry;
    noteResolvedModelName?: NoteResolvedModelName;
    /** 没点名模型、也没说种类时按哪一种取默认模型（画布节点的种类就是答案）。 */
    taskKindWhenUnstated?: GenerationDefaultTaskKind;
    /** 画布节点先建后连：写了要图的方式、图还没连上，不是错。其余入口照候选写没写 `modeId` 判。 */
    enforceExplicitModeInputs?: false;
    documentRow?: boolean;
  }>,
): AuthoredCandidate {
  const { projectId, params, noteResolvedModelName, registry = deps.registry } = input;
  // A natural-language create request only needs `prompt`.  Keep the
  // explicit candidate path intact, but compile the short path at this
  // boundary so the model never has to invent internal candidate IDs or
  // provider wiring (the previous behavior surfaced as a false refusal).
  const singleCandidate = semanticCandidateFromParams({
    operationId: input.operationId,
    params,
    candidateFrom: deps.candidateFrom,
    ...(input.taskKindWhenUnstated ? { taskKindWhenUnstated: input.taskKindWhenUnstated } : {}),
    ...(deps.defaultModelForTaskKind ? { defaultModelForTaskKind: deps.defaultModelForTaskKind } : {}),
    ...(registry.snapshot ? { registry } : {}),
    ...(deps.resolveAssetReferenceIdentity
      ? { resolveAssetReferenceIdentity: (assetId: string) => deps.resolveAssetReferenceIdentity!(projectId, assetId) }
      : {}),
    ...(noteResolvedModelName ? { noteResolvedModelName } : {}),
  });
  // P4 §5.1.4 锚复用授权面（单镜同守，P2 通用性）：单镜引用外来/不存在资产也当场拒——references 有三个入口，
  // 单镜 candidate 是其一，不能只堵多镜。多镜路已在 resolveCreateShots 内校验过。
  if (deps.assertReferencesResolvable && singleCandidate.references.length > 0) {
    deps.assertReferencesResolvable(projectId, singleCandidate.references);
  }
  const normalizedSingle = normalizeAuthoredCandidate(singleCandidate, registry, deps.videoModelCandidates, undefined, {
    storyboard: params.storyboard === undefined ? undefined : storyboardAuthorFieldsSchema.parse(params.storyboard),
    resolveAsset: assetId => deps.resolveAssetReferenceIdentity?.(projectId, assetId),
    ...(input.enforceExplicitModeInputs === false ? { enforceExplicitModeInputs: false } : {}),
    documentRow: input.documentRow,
  });
  admitShotIdentity(normalizedSingle.candidate, registry);
  admitDraftParameters(normalizedSingle.candidate, registry, deps.videoModelCandidates);
  return normalizedSingle;
}

export function createDraftAdmission(deps: DraftAdmissionDependencies) {
  /**
   * 起草的每一镜：同一套准入（候选合成 → 归一 → 身份核对 → 参数值），全镜一次扫完合并报全，消除串行遮挡。
   * `rows` 是写进分镜表的那一份：没点过名的方式不在里面。不落文稿时就是 `shots`。
   */
  const admitDraftShots = async (
    projectId: string,
    params: Record<string, unknown>,
    registry: DraftRegistry = deps.registry,
    noteResolvedModelName?: NoteResolvedModelName,
    existingShots: readonly GenerationOperationDraftShot[] = [],
    documentRow = false,
  ): Promise<{ shots: GenerationOperationDraftShot[]; rows: GenerationOperationDraftShot[]; receipt: DraftNamesReceipt } | undefined> => {
    const composed = await deps.resolveCreateShots(projectId, params, registry, noteResolvedModelName, existingShots);
    if (!composed) return undefined;
    const { shots: draftShots, indices, failures, scriptBatch, targetDurationSeconds } = composed;
    // 锚种类 / 锚 id 在这里读一次、写进信封（锚先于镜：同一次起草的锚也认得到）。
    const kinded = draftShots.map((shot) => {
      const anchorKind = anchorKindOfDraft(shot);
      return anchorKind ? { ...shot, anchorKind } as GenerationOperationDraftShot : shot;
    });
    const allShots = existingShots.length ? [...existingShots, ...kinded] : kinded;
    const linked = kinded.map((shot) => {
      if (!takesPlanCards(shot)) return shot;
      const anchorIds = resolveAnchorIds(shot.storyboard?.anchorIds, shot.shotId, allShots);
      return anchorIds.length > 0 ? { ...shot, anchorIds } as GenerationOperationDraftShot : shot;
    });
    const normalizedShots: GenerationOperationDraftShot[] = [];
    const rows: GenerationOperationDraftShot[] = [];
    const receipts: Array<{ shotId: string } & DraftSettingReceipt> = [];
    for (const [index, shot] of linked.entries()) {
      try {
        const { candidate, storyboard, row, ...receipt } = normalizeAuthoredCandidate(shot.candidate, registry, deps.videoModelCandidates, undefined, {
          documentRow, role: shot.role, storyboard: isShotStill(shot) ? undefined : shot.storyboard,
          resolveAsset: assetId => deps.resolveAssetReferenceIdentity?.(projectId, assetId),
          // 已保存的锚只留 anchorKind。和落地连边用同一批视觉锚，文字说明不能填图片槽。
          extraReferenceDemands: !takesPlanCards(shot) ? [] : shot.anchorIds?.map(() => referenceDemandForRole(undefined, "image")),
        });
        admitShotIdentity(candidate, registry, shot.role);
        admitDraftParameters(candidate, registry, deps.videoModelCandidates);
        const admitted = { ...shot, candidate, ...(storyboard ? { storyboard } : {}),
          ...(shot.role !== "anchor" ? shotAuthorFields(storyboard) : {}) };
        normalizedShots.push(admitted);
        rows.push({ ...admitted, candidate: row ?? candidate });
        if (takesPlanCards(shot)) noteUnlinkedCards(receipt, shot.storyboard?.anchorIds, shot.anchorIds);
        receipts.push({ shotId: shot.shotId, ...receipt });
      } catch (error) {
        failures.push({ index: indices[index]!, shotId: shot.shotId, error });
      }
    }
    rejectInvalidShots(failures);
    const receipt = settingReceipt(receipts);
    // A mode may snap a proposed duration to a legal tier. Only admitted clips
    // can establish coverage, including for planners without a batch cursor.
    if (!scriptBatch && targetDurationSeconds === undefined) return { shots: normalizedShots, rows, receipt };
    const wholeScript = !scriptBatch || (scriptBatch.startSegment === 1 && !scriptBatch.hasMore);
    const requiredDurationSeconds = wholeScript ? targetDurationSeconds ?? scriptBatch?.durationSeconds
      : scriptBatch.durationSeconds ?? targetDurationSeconds;
    const durations = normalizedShots
      .filter(shot => shot.role !== "anchor" && shot.included !== false)
      .map(shot => paramSeconds(shot.candidate.parameters) ?? 0);
    const durationSeconds = durations.length > 0 && durations.every(value => value > 0)
      ? durations.reduce((sum, value) => sum + value, 0) : undefined;
    if (requiredDurationSeconds !== undefined && (durationSeconds === undefined || durationSeconds < requiredDurationSeconds)) {
      refuseArgument(`拟镜未覆盖目标时长 ${requiredDurationSeconds} 秒；每个视频镜头必须带有效 duration`);
    }
    const batch = scriptBatch && durationSeconds !== undefined ? { ...scriptBatch, durationSeconds } : scriptBatch;
    return { shots: normalizedShots, rows, receipt: { ...receipt, ...(batch ? { scriptBatch: batch } : {}) } };
  };

  return {
    admitDraftShots,
    /** 单镜起草（一句话生成一张图）的准入。新建单镜草稿与「补一镜到这一请求的方案」共用。 */
    admitSingleCandidate: (
      projectId: string,
      operationId: string,
      params: Record<string, unknown>,
      registry: DraftRegistry = deps.registry,
      noteResolvedModelName?: NoteResolvedModelName,
      documentRow = false,
    ): AuthoredCandidate => admitSingleCandidate(deps, {
      projectId, operationId, params, registry, documentRow, ...(noteResolvedModelName ? { noteResolvedModelName } : {}),
    }),
  };
}

/** 只写一镜的那一份：`shots` 去核准和报价，`rows` 写进分镜表。 */
export function singleDraftShot(shotId: string, { candidate, row, storyboard }: AuthoredCandidate): Record<"shots" | "rows", GenerationOperationDraftShot[]> {
  const shot = { shotId, candidate, ...(storyboard ? { storyboard, ...shotAuthorFields(storyboard) } : {}) };
  return { shots: [shot], rows: [{ ...shot, candidate: row ?? candidate }] };
}

export function draftContinuationNextAction(names: DraftNamesReceipt) {
  return names.scriptBatch?.hasMore ? "nomi_operation_plan" : "preview";
}

/** Persist a draft, save its document plan (when scoped), and build its receipt with any in-flight duplicate notice. */
export async function persistCreatedDraft(input: {
  operations: Pick<GenerationOperationStore, "create" | "findGeneratingDuplicate">;
  saveDocumentPlan: (
    projectId: string,
    sourceDocument: NonNullable<Parameters<GenerationOperationStore["create"]>[0]["origin"]>["sourceDocument"],
    operationId: string,
    shots: readonly GenerationOperationDraftShot[],
    storyboardTarget?: GenerationInvocationContext["storyboardTarget"],
    turnId?: string,
  ) => Promise<StoryboardSavedFact | undefined>;
  operationId: string;
  projectId: string;
  candidate: PlanCandidate;
  shots?: readonly GenerationOperationDraftShot[];
  planShots: readonly GenerationOperationDraftShot[];
  now: string;
  origin?: Parameters<GenerationOperationStore["create"]>[0]["origin"];
  storyboardTarget?: GenerationInvocationContext["storyboardTarget"];
  turnId?: string;
  cardHidden?: boolean;
  policySnapshot?: ProjectAgentApprovalPolicy;
  namesReceipt: DraftNamesReceipt;
  deviations: readonly DeclaredDefaultDeviation[];
  anchorsOnly?: boolean;
}): Promise<Record<string, unknown>> {
  const operation = await input.operations.create({
    operationId: input.operationId,
    projectId: input.projectId,
    candidate: input.candidate,
    ...(input.shots ? { shots: input.shots } : {}),
    now: input.now,
    origin: input.origin,
    ...(input.cardHidden === true ? { cardHidden: true } : {}),
    ...(input.policySnapshot ? { policySnapshot: input.policySnapshot } : {}),
  });
  const savedPlan = await input.saveDocumentPlan(
    input.projectId,
    input.origin?.sourceDocument,
    operation.operationId,
    input.planShots,
    input.storyboardTarget,
    input.turnId,
  );
  return buildCreatedDraftReceipt({
    operation,
    savedPlan,
    namesReceipt: input.namesReceipt,
    deviations: input.deviations,
    anchorsOnly: input.anchorsOnly,
    titleNote: savedPlan && unsavedTitleNote(input.planShots),
    duplicateRunId: input.operations.findGeneratingDuplicate?.(input.projectId, operation),
  });
}

/** 构造新建草稿（多镜或单镜）的统一回执（含默认偏离提示、仅参考卡提示、模型名解析与参数吸附回执）。 */
export function buildCreatedDraftReceipt(input: {
  operation: { operationId: string };
  savedPlan?: StoryboardSavedFact;
  namesReceipt: DraftNamesReceipt;
  deviations: readonly DeclaredDefaultDeviation[];
  anchorsOnly?: boolean;
  titleNote?: string;
  duplicateRunId?: string;
}): Record<string, unknown> {
  const { deviations } = input;
  const anchorsNote = input.savedPlan
    ? `This plan has only reference cards so far; no shot reuses them yet. ${input.savedPlan.addShots}`
    : "This draft has only reference cards; no shot reuses them yet. That is fine — generate the cards on their own, or draft the shots that reuse them.";
  return {
    operation: input.operation,
    taskRef: generationTaskReference(input.operation.operationId),
    nextAction: draftContinuationNextAction(input.namesReceipt),
    ...(input.savedPlan ? { storyboardSaved: input.savedPlan } : {}),
    ...input.namesReceipt,
    ...(deviations.length ? { modelDeviatesFromUserDefault: deviations, defaultDeviationNote: DECLARED_DEFAULT_DEVIATION_NOTE } : {}),
    ...(input.anchorsOnly ? { note: anchorsNote } : input.titleNote ? { note: input.titleNote } : {}),
    ...(input.duplicateRunId ? { notice: desktopT("operation.duplicateGenerating", { operationId: input.duplicateRunId }) } : {}),
  };
}
