import type { GenerationOperationState, GenerationPresentation, GenerationPresentationCloser, ProductionGateStatus } from "../shared/contracts/productionRunTypes";
import type { GeneratePresentationOutcome } from "../shared/productionGenerationPresentation";
// 生成 operation 的**数据形状与存储接口**（从 `mcpGenerationTools.ts` 拆出：那个文件顶着 800 行门岗，
// 而这一段是纯类型、零运行时）。两份 store（内存版 / Run 账本版）与规划 handler 都从这里取同一份。
import type { ExecutionContractV1, PlanCandidate } from "./executionContract";
import type { GenerationOperationDraftShot, GenerationSealMultiShot } from "./mcpGenerationMultiShot";
import type { CheckedCanvasEdit } from "../shared/agentLane/draftCanvasLanding";
import type { PlanPatchEnvelope } from "./generationPlanPatch";
import type { GenerationShotEnvelope } from "../shared/generationShotEnvelope";
import type { GenerationInvocationContext } from "../shared/agentCapabilities/generationInvocationContext";
import type { ProductionGenerationAuthorizationEnvelopeV1 } from "../productionRun/productionGenerationAuthorization";
import type { ProjectAgentApprovalPolicy } from "../shared/agentCapabilities/capabilityApprovalPolicy";



/**
 * P4 S4: one shot within a multi-shot operation, projected for the MCP surface. `role` distinguishes
 * anchor (identity image) from video shot; `included` drives 试拍/分批. Present only when the operation's
 * plan has shots[]; a single-shot operation omits `shots` entirely (byte-identical to today).
 */
type GenerationOperationShot = Readonly<GenerationShotEnvelope & {
  candidate: PlanCandidate;
  contract?: ExecutionContractV1;
}>;

// P4 S6.5: the multi-shot create/seal shapes live in mcpGenerationMultiShot.ts (the entrance's home; keeps
// this shell under the 800-line gate). Re-exported so downstream imports stay on mcpGenerationTools.

export type GenerationOperation = Readonly<{
  /** Set when the draft was admitted from a document: its author body lives in that document's plan. */
  sourceDocumentId?: string;
  operationId: string;
  projectId: string;
  runRevision?: number;
  candidate: PlanCandidate;
  state: GenerationOperationState;
  /** 草稿建好但报价卡还没摆到用户面前（由出价账派生：`productionGenerationPresentation.draftCardHidden`）。 */
  cardHidden?: boolean;
  contract?: ExecutionContractV1;
  /** P4 S4: multi-shot entries (anchors + video shots). Absent = single-shot (today's flat path). */
  shots?: ReadonlyArray<GenerationOperationShot>;
  planVersion?: number;
  /**
   * 最近一份授权（最近那道付费门，信封住在门上）。每点一次一份，所以这里只是「最近那一次」的投影，
   * 给 gate_request 回执与 start 前置判断读；派发永远按「批这个 job 的那道门」核，不读这一格。
   */
  authorization?: GenerationOperationAuthorization;
  /** 这一次出价（付费卡）的结局：宿主从 Run 现算，Agent 的 generate 回执只读它。 */
  presentationOutcome?: GeneratePresentationOutcome;
  /** Durable presentation records (open/closed, handOvers, canvasRunId, settlement) for MCP operation reads. */
  presentations?: ReadonlyArray<GenerationPresentation>;
  presentationId?: string;
  presentationEpoch?: number;
  policySnapshot?: ProjectAgentApprovalPolicy;
  /**
   * 账本里有没有任何一笔**可能**到过供应商：制作 Run 自己的作业（`productionShotJobs.anySubmissionMayHaveReachedProvider`）与交给画布的那几镜
   * （`productionGenerationPresentation.handOverMayHaveReachedProvider`）。`false` = 一个字节都没离开过这台机器、没花钱。
   */
  submissionStarted?: boolean;
  /**
   * 只在 `cancel` 的回话上、且这份计划交给过画布时带：停这一下之后逐镜的实情。`number` = 计划里第几镜。
   * `alreadySent` 撤不回（这时计划**不**记成 cancelled），`notSent` 一下都没交、也不会再交。
   */
  stop?: Readonly<{
    alreadySent: ReadonlyArray<Readonly<{ shotId: string; number: number }>>;
    notSent: ReadonlyArray<Readonly<{ shotId: string; number: number }>>;
    note: string;
  }>;
  updatedAt: string;
}>;

type GenerationOperationAuthorization = Readonly<{
  gateId: string;
  digest: string;
  envelope: ProductionGenerationAuthorizationEnvelopeV1;
  /** 就是那道门的状态（同一个词表，不另起一份）。 */
  status: ProductionGateStatus;
}>;

export type GenerationAuthorizationPreparation = Readonly<{
  envelope: ProductionGenerationAuthorizationEnvelopeV1;
  authorizationDigest: string;
}>;

/** The exact pending quote identified by the main process's signed challenge. */
export type TrialNarrowTarget = Readonly<{
  projectId: string;
  operationId: string;
  gateId: string;
  authorizationDigest: string;
}>;

export type GenerationOperationStore = {
  canvasShots?(projectId: string, ids: readonly string[], inspection?: "present"): import("../shared/agentCapabilities/generationPlanSchemas").ShotAddress[];
  // P4 S6.5: `shots` seeds a multi-shot draft (anchor + video shots). Absent → single-shot (unchanged).
  create(input: { operationId: string; projectId: string; candidate: PlanCandidate; now: string; origin?: { host: string; actorId?: string; sourceDocument?: { documentId: string; revision: number; contentHash: string } }; shots?: ReadonlyArray<GenerationOperationDraftShot>; cardHidden?: boolean; policySnapshot?: ProjectAgentApprovalPolicy }): GenerationOperation | Promise<GenerationOperation>;
  read(projectId: string, operationId: string): GenerationOperation | null | Promise<GenerationOperation | null>;
  /** Advisory lookup: returns the runId of an identical in-flight run (never blocks create). */
  findGeneratingDuplicate?(projectId: string, operation: GenerationOperation): string | undefined;
  /** 限同一份未提交的画布草稿。期望版本取自本次准入前的快照。 */
  append(current: GenerationOperation, shots: readonly GenerationOperationDraftShot[], now: string): GenerationOperation | Promise<GenerationOperation>;
  /** 多镜草稿必传已有 shotId，只给目标镜的候选 revision +1。单镜可省略，顶层预览跟随对应镜头。 */
  patch(projectId: string, operationId: string, patch: Partial<Omit<PlanCandidate, "candidateId" | "revision">>, now: string, shotId?: string, target?: GenerationInvocationContext['storyboardTarget'], envelope?: PlanPatchEnvelope, verify?: (latest: GenerationOperation) => CheckedCanvasEdit | undefined): GenerationOperation | Promise<GenerationOperation>;
  /**
   * `generate` 动词：摆出这一次出价，报价卡从这一刻起可投影。`requested` 是模型给的 `shotIds` 原样（`undefined` = 没点名）：
   * 摆哪几镜只由 Run 主人按出价账算（`resolveUndecidedGenerationShotScope`），调用方不预解析、不补缺省。
   */
  present(projectId: string, operationId: string, now: string, requested: unknown, target?: GenerationInvocationContext['storyboardTarget'], policySnapshot?: ProjectAgentApprovalPolicy, bindings?: { presentationTargets?: import("../shared/agentCapabilities/generationPlanSchemas").PresentationTarget[]; excludedShotIds?: string[] }): GenerationOperation | Promise<GenerationOperation>;
  // P4 S6.5: `multiShot` seals per-shot sub-contracts + planHash (reducer freezes the whole batch). Absent
  // → single-shot seal of the one top-level contract (byte-identical to today).
  seal(projectId: string, operationId: string, contract: ExecutionContractV1, now: string, multiShot?: GenerationSealMultiShot, authorization?: GenerationAuthorizationPreparation): GenerationOperation | Promise<GenerationOperation>;
  /**
   * 终结一份还没提交的计划（**计划级终态**）。只有一条路走到这里：用户自己不要这份草稿了
   * （左侧栏删草稿 / 外部宿主撤草稿）。报价卡上的 × **不**走这里——它收回的只是这一次出价，见 `withdraw`。
   */
  cancel(projectId: string, operationId: string, now: string): GenerationOperation | Promise<GenerationOperation>;
  /**
   * 收回**这一次出价**，计划留着（回到 draft / 未 present）。三种回答者共用这一条边：
   * 报价卡上的 ×（2026-09-22 用户拍板「× 只关这次请求，节点和草稿都留着」）、
   * 用户在卡待决时打字、以及「问这句话的那个回合没了」（重启 / 按停止 / 关窗，裁决 C）。
   * 幂等；钱的事已经定了的（门已决 / 已提交 / 已终结）原样返回。
   */
  withdraw(projectId: string, operationId: string, now: string, reason?: GenerationPresentationCloser): GenerationOperation | Promise<GenerationOperation>;
  /** 一次点击没点完（门封了、还没决）留下的那份等人的授权：撤掉，只解封它盖着的那几镜。下一次点击封新的一份之前调。 */
  abandonWaitingAuthorization?(projectId: string, operationId: string, now: string): GenerationOperation | Promise<GenerationOperation>;
  /** 付费卡上「不生成 ×」：这一镜不生成（这一次出价里记下，以后也不再自动摆上卡）。 */
  removeShot?(projectId: string, operationId: string, shotId: string, now: string): GenerationOperation | Promise<GenerationOperation>;
  /** 付费卡上「不生成 ×」再点一次：这一镜回到这一次出价里等人决定。 */
  restoreShot?(projectId: string, operationId: string, shotId: string, now: string): GenerationOperation | Promise<GenerationOperation>;
  /** P4 S4 试拍首镜: invalidate the waiting authority and return a narrowed plan to draft for re-seal. */
  trialNarrow?(target: TrialNarrowTarget, now: string): GenerationOperation | Promise<GenerationOperation>;
};
