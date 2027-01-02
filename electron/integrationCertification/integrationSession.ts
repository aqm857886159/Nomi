import crypto from "node:crypto";
import path from "node:path";
import { capabilityCoreDir, type CapabilityOriginHost } from "../capabilityCore/security";
import { UnresolvedCertificationSubmissionError, writeCertificationJsonAtomic } from "./certificationPersistence";
import { logError } from "../logging/logger";
import { ConnectionCertificationService, getConnectionCertificationService } from "./service";
import type {
  AdapterAuthType,
  ProviderAdapterDraft,
  ProviderAdapterModelSelection,
} from "../providerAdapter/types";
import { VENDOR_AUTH_TYPE_SET } from "../shared/catalog/vendorAuth";
import { hasCompilerLanguageModel } from "../providerAdapter/serviceLanguageModels";
import {
  cancelCertifyingRun,
  projectIntegrationSession,
  sessionModelResults,
  type IntegrationSessionProjection,
} from "./integrationSessionRunView";
import {
  createIntegrationSessionReaper,
  integrationCertifyingDeadlineAt,
  isCertifyingIntegrationStage, isTerminalIntegrationStage,
  persistWatchdogTerminalWrite,
} from "./integrationSessionTerminal";
import type { TerminalReaper } from "../providerAdapter/terminalGuarantee";
import { adapterDraftFromProposal, compileRequestFor } from "./integrationAdapterContract";
import type { HandoffRequest, IntegrationHandoff } from "./handoffQueue";
import { listIntegrationHandoffs } from "./handoffQueue";
import { mutateCatalog, readCatalog, normalizeProviderKind } from "../catalog/catalogStore";
import { sessionVendorKey } from "./sessionVendorKey";
import { ComfyTaskFailedError } from "./comfyuiConnector";
import type { OperationLedger, submissionRevision } from "./operationLedger";
import type { CertificationModeOperation, CertificationOperationRecord } from "./types";
import type { WorkflowBinding, WorkflowEnumOption } from "../catalog/comfyuiWorkflowImport";
import {
  proposalCandidates,
  proposalRejected,
  proposalSelections,
} from "./integrationProposalValidation";
import {
  adapterTerminalReasonCode,
  assertIntegrationSessionCapacity,
  integrationStageFromAdapterRun,
  persistIntegrationSessionState,
  readIntegrationSessionState,
  safeCertificationFailureCode,
} from "./integrationSessionRecord";
import { assertRecord, rejectWorkflowKeys } from "./integrationWorkflowBinding";
import { id, MAX_WORKFLOW, submittedWorkflow, text, type ComfyWorkflowSubmission } from "./integrationSessionInput";
import { discoverAndPersistHttpCandidates } from "./httpModelDiscovery";
import { ComfyHistoryRecovery, type ComfyHistoryObservation } from "./integrationSessionComfyHistory";
import { planComfySourceVendorKey } from "./comfySourceVendor";
import { safeHandoffOrigin } from "./integrationHandoffOrigin";
import {
  assertIntegrationRevision,
  INTEGRATION_STAGES,
  IntegrationRequestError,
  type IntegrationCredentialStatus,
  type IntegrationStage,
} from "../shared/integrationContract";
export type IntegrationKind = "http-api-provider" | "comfyui-workflow";
export type { IntegrationStage } from "../shared/integrationContract";
export type IntegrationUnresolvedField = { key: string; reasonCode: string; candidates?: unknown[] };
export type IntegrationCandidate = {
  modelKey: string;
  label?: string;
  kind: string;
  modes?: string[];
  evidence?: Array<"remote" | "manual" | "docs" | "runtime">;
  classification?: "supported" | "unknown" | "unavailable";
  estimatedCalls?: number;
};
/**
 * 「Nomi 自己编不动，请你来编」的结构化交底（B 路，见 providerAdapter/agentCompileRequest.ts）。
 * 落盘的只有这几个小字段；目标 schema 与撰写规则是常量，在投影时现加，不占会话文件。
 */
// 这个类型跟着**产生它的那条判据**住（R9：巨壳只减不增，且类型该在它的生产者旁边）。
import type { IntegrationCompileRequest } from "./integrationAdapterContract";
export type { IntegrationCompileRequest };
export type IntegrationSession = {
  schemaVersion: 1;
  id: string;
  revision: number;
  ownerClientId: CapabilityOriginHost;
  capabilityDigest: string;
  kind: IntegrationKind;
  stage: IntegrationStage;
  configDigest: string;
  credentialStatus: IntegrationCredentialStatus;
  childRunRef?: { runId: string; revisionDigest: string };
  unresolvedFields: IntegrationUnresolvedField[];
  blockingReason?: { code: string; params?: Record<string, string | number> };
  persistenceProof?: { journalId: string; freshProcessBootId: string; catalogRevision: number };
  createdAt: string;
  updatedAt: string;
  config: {
    name: string;
    baseUrl?: string;
    authType?: AdapterAuthType;
    authHeader?: string;
    authQueryParam?: string;
    providerKind?: string;
    docs?: string;
    workflow?: string;
    workflowVendorKey?: string;
    uiWorkflow?: string;
    workflowBinding?: WorkflowBinding;
    workflowEnumOptions?: WorkflowEnumOption[];
    modelKey?: string;
    clientRequestId?: string;
  };
  candidates: IntegrationCandidate[];
  selections: IntegrationCandidate[];
  credentialRef?: string;
  startIdempotencyKey?: string;
  /**
   * 这次认证最晚什么时候必须有结论。进入 `certifying` 时落盘，由会话层看门狗
   * （integrationSessionTerminal.ts）到点强制终态化。没有它 = 会话可以无限期停在中间态，
   * 那就是 2026-09-11 那次死锁的形状。
   */
  certifyingDeadlineAt?: string;
  /** 待驱动 Agent 编译时的交底；收到合法 adapterDraft 后清空。 */
  compileRequest?: IntegrationCompileRequest;
  /** 驱动 Agent 交回并已通过 validateProviderAdapterDraft 的说明卡。 */
  adapterDraft?: ProviderAdapterDraft;
};

export type PersistedIntegrationState = { version: 1; revision: number; sessions: IntegrationSession[] };
type PersistedState = PersistedIntegrationState;
export type IntegrationSessionDependencies = {
  filePath?: string;
  certification?: ConnectionCertificationService;
  save?: (filePath: string, state: PersistedState) => void;
  certifyComfy?: (
    session: IntegrationSession,
    idempotencyKey: string,
    options?: { signal: AbortSignal; previousOutcomeUnknown: boolean; locallyConfirmedRetry?: true },
  ) => Promise<{ runId: string; revisionDigest: string; remoteTaskId?: string }>;
  /**
   * The only restart path for a remote ComfyUI submission. The caller gets
   * the durable opaque prompt id, and must reconcile `/history` (and the
   * resulting `/view`/decode/promotion path) without issuing `/prompt`.
   */
  reconcileComfy?: (session: IntegrationSession, operation: CertificationOperationRecord, remoteTaskId: string) => Promise<void>;
  cancelComfy?: (session: IntegrationSession, remoteTaskId: string) => Promise<boolean>;
  comfyBilling?: (session: IntegrationSession) => Promise<"local" | "partner" | "unknown">;
  comfyAppPromptId?: (session: IntegrationSession, operation: CertificationOperationRecord, mode: CertificationModeOperation) => string | undefined;
  credentialResolver?: (session: IntegrationSession) => string | undefined;
  /** 「Nomi 自己有没有文本模型可以拿来读文档」。默认问真实 catalog；测试注入布尔。 */
  compilerAvailable?: () => boolean;
  /** Durable UI handoff sink. The session service never emits an event-only handoff. */
  enqueueHandoff?: (input: HandoffRequest) => unknown;
  retireHandoff?: (sessionId: string, target: IntegrationHandoff["target"]) => unknown;
  now?: () => string;
  /** Durable reservation for native ComfyUI certification submissions. */
  comfyOperationLedger?: OperationLedger;
  /** 会话看门狗的周期；只给测试注入，生产用共享默认（TERMINAL_REAPER_INTERVAL_MS）。 */
  reaperIntervalMs?: number;
};
export function installRuntimeIntegrationSessionService(service: IntegrationSessionService): IntegrationSessionService {
  singleton = service;
  return service;
}
const WRITE_STAGES = new Set<IntegrationStage>([
  ...INTEGRATION_STAGES.filter(
    (stage) => !["certifying", "committing", "completed", "partial", "failed", "cancelled"].includes(stage),
  ),
]);
const AUTH_FIELD_NAME = /^[A-Za-z][A-Za-z0-9!#$%&'*+.^_`|~-]{0,199}$/;
function digest(value: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function clone<T>(value: T): T {
  return structuredClone(value);
}

/** Only an explicit return from self-check can replace a pending draft. A URL alone never identifies one. */
function returnedWorkflow(open: IntegrationSession[], sessionId: string, config: IntegrationSession["config"]): IntegrationSession {
  const previous = open.find((entry) => entry.id === sessionId);
  if (!previous || previous.stage !== "ready_to_certify" || previous.startIdempotencyKey || previous.childRunRef ||
      !config.modelKey || previous.config.modelKey !== config.modelKey ||
      previous.config.workflowVendorKey !== config.workflowVendorKey || previous.config.baseUrl !== config.baseUrl)
    throw new Error("comfy_return_target_changed");
  return previous;
}

function integrationContractDigest(session: IntegrationSession, idempotencyKey: string): string {
  return digest({
    kind: session.kind,
    sessionId: session.id,
    configDigest: session.configDigest,
    selections: session.selections.map(({ modelKey, kind, modes }) => ({ modelKey, kind, modes })),
    idempotencyKey,
  });
}
export class IntegrationSessionService {
  private state: PersistedState;
  private readonly filePath: string;
  private readonly certification: ConnectionCertificationService;
  private readonly save: (filePath: string, state: PersistedState) => void;
  /** 会话层看门狗：过了认证 deadline 还非终态的会话由它强制收掉（见 integrationSessionTerminal.ts）。 */
  private readonly reaper: TerminalReaper;
  private readonly comfyActive = new Map<string, AbortController>();
  private readonly acknowledgedComfyRetries = new Map<string, ReturnType<typeof submissionRevision>[]>();
  private readonly comfyHistory = new ComfyHistoryRecovery({
    findSession: (owner, runId) => this.state.sessions.find((entry) => entry.kind === "comfyui-workflow"
      && entry.ownerClientId === owner && entry.startIdempotencyKey
      && runId.startsWith(`integration-${entry.id}-`) && /^[a-f0-9]{24}$/.test(runId.slice(-24))
      && runId.length === `integration-${entry.id}-`.length + 24),
    isActive: (sessionId) => this.comfyActive.has(sessionId),
    isOperationActive: (runId) => this.state.sessions.some((entry) => entry.kind === "comfyui-workflow"
      && this.comfyActive.has(entry.id)
      && runId.startsWith(`integration-${entry.id}-`) && /^[a-f0-9]{24}$/.test(runId.slice(-24))
      && runId.length === `integration-${entry.id}-`.length + 24),
    getOperation: (runId) => this.deps.comfyOperationLedger?.getByRunId(runId),
    getUnresolved: (root) => this.deps.comfyOperationLedger?.unresolvedAtRoot(root) ?? [],
    recover: (session, operation) => this.recoverComfyOperation(session, operation),
    billing: (session) => this.deps.comfyBilling?.(session),
  });
  constructor(private readonly deps: IntegrationSessionDependencies = {}) {
    this.filePath = deps.filePath || path.join(capabilityCoreDir(), "integration-sessions.json");
    this.certification = deps.certification || getConnectionCertificationService();
    this.save = deps.save || writeCertificationJsonAtomic;
    this.state = this.read();
    this.reaper = createIntegrationSessionReaper({
      activeSessions: () => this.state.sessions.filter((session) =>
        !this.comfyActive.has(session.id) || !this.comfySubmissionOf(session)?.remoteTaskId),
      forceTimeout: (sessionId) => this.finishLocalCertificationWait(sessionId),
      now: () => (this.deps.now || (() => new Date().toISOString()))(),
      ...(deps.reaperIntervalMs ? { intervalMs: deps.reaperIntervalMs } : {}),
    });
  }

  /**
   * 启动补偿 + 开看门狗。盘上停在 `certifying`/`committing` 的会话背后**没有任何在飞的
   * promise** 支撑它们（上一个进程带着走了），所以先扫一遍已过期的，再开周期看门狗。
   * 返回这一轮收掉的会话 id，给调用方留证，而不是静默处理。
   */
  resumeInterrupted(): string[] {
    const interrupted = this.state.sessions.filter((session) => {
      if (this.comfyActive.has(session.id) || session.kind !== "comfyui-workflow"
        || session.stage === "completed" || session.stage === "cancelled") return false;
      const operation = this.comfySubmissionOf(session);
      if (operation && this.completeComfyOperation(session, operation, true)) return true;
      if (!isCertifyingIntegrationStage(session.stage) || !this.pendingComfySubmission(session)) return false;
      this.finishLocalCertificationWait(session.id);
      return true;
    });
    const reaped = this.reaper.sweep();
    this.reaper.start();
    return [...interrupted.map((session) => session.id), ...reaped];
  }

  /** 关停时别把定时器留在 event loop 上（测试里会拖住进程）。 */
  stopWatchdog(): void {
    this.reaper.stop();
  }

  /** 手动扫一次（测试与诊断用；生产靠 `resumeInterrupted` 装上的周期看门狗）。 */
  sweepExpiredSessions(at?: string): string[] {
    return this.reaper.sweep(at);
  }

  /** A local observer can expire while the accepted order is still on ComfyUI. */
  private finishLocalCertificationWait(sessionId: string): void {
    const session = this.state.sessions.find((entry) => entry.id === sessionId);
    if (!session || isTerminalIntegrationStage(session.stage)) return;
    const operation = this.comfySubmissionOf(session);
    if (operation && this.completeComfyOperation(session, operation, true)) return;
    const pending = this.pendingComfySubmission(session);
    session.stage = pending ? "ready_to_certify" : "failed";
    session.blockingReason = { code: pending ? "comfy_certification_recovery_required" : adapterTerminalReasonCode("timed_out") };
    session.revision += 1;
    session.updatedAt = (this.deps.now || (() => new Date().toISOString()))();
    this.state.revision += 1;
    persistWatchdogTerminalWrite(() => this.persist());
  }
  private read(): PersistedState {
    return readIntegrationSessionState(this.filePath, (state) => this.save(this.filePath, state));
  }
  private persist(next = this.state): void {
    persistIntegrationSessionState(next, (state) => this.save(this.filePath, state));
    this.state = next;
  }
  private comfySubmissionOf(session: IntegrationSession) {
    return session.kind === "comfyui-workflow" && session.startIdempotencyKey
      ? this.deps.comfyOperationLedger?.getByIdempotencyKey(`${session.id}:${session.startIdempotencyKey}`)
      : undefined;
  }

  private pendingComfySubmission(session: IntegrationSession) {
    const operation = this.comfySubmissionOf(session);
    return operation && ["submitting", "submitted", "unknown"].includes(operation.submissionState) ? operation : undefined;
  }

  private comfyRecoveryProjection(session: IntegrationSession, observed: Omit<ComfyHistoryObservation, "canRetry">): IntegrationSessionProjection {
    return { ...this.projection(session), ...this.comfyHistory.bind(session, observed) };
  }

  private adoptComfyResult(session: IntegrationSession, idempotencyKey: string, result: NonNullable<IntegrationSession["childRunRef"]>) {
    session.childRunRef = result;
    session.stage = "completed";
    session.blockingReason = undefined;
    session.startIdempotencyKey = idempotencyKey;
    return this.commitAndRetireCredentialHandoffs(session);
  }

  /**
   * A submitted ComfyUI prompt is never safe to create again. When a durable
   * prompt id exists, give the injected production reconciler exactly that id
   * and promote only after it has completed its history/view/decode work.
   */
  private async recoverComfyOperation(
    session: IntegrationSession,
    operation: CertificationOperationRecord | undefined,
  ): Promise<boolean> {
    if (!operation || !this.deps.comfyOperationLedger) return false;
    if (this.completeComfyOperation(session, operation)) return true;
    if (!this.deps.reconcileComfy) return false;
    if (Object.values(operation.modeOperations).some((candidate) => candidate.settledResult?.ok === false)) return this.closeFailedComfyOperation(session, operation);
    const mode = Object.values(operation.modeOperations).find((candidate) =>
      ["submitting", "submitted", "unknown"].includes(candidate.submissionState));
    if (!mode) return false;
    const remoteTaskId = mode.remoteTaskId ?? this.deps.comfyAppPromptId?.(session, operation, mode);
    if (!remoteTaskId) return false;

    // The staged model key is part of the durable operation contract. Restore it
    // into the in-memory session before the runtime reconciler rebuilds the
    // prepared workflow; projections never expose workflow or credential data.
    const recoverySession = { ...session, config: { ...session.config, modelKey: mode.modelKey } };
    let current = operation;
    const markReconciled = () => {
      if (current.modeOperations[mode.operationKey]?.submissionState === "unknown") {
        current = this.deps.comfyOperationLedger!.markReconciled(current.runId, {
          operationKey: mode.operationKey, remoteTaskId, expectedRevision: current.revision,
          now: (this.deps.now || (() => new Date().toISOString()))(),
        });
      }
    };
    if (mode.submissionState === "submitting") {
      current = this.deps.comfyOperationLedger.markSubmitted(current.runId, {
        operationKey: mode.operationKey, remoteTaskId, expectedRevision: current.revision,
        now: (this.deps.now || (() => new Date().toISOString()))(),
      });
    } else if (!mode.remoteTaskId) {
      markReconciled();
    }
    try {
      await this.deps.reconcileComfy(recoverySession, operation, remoteTaskId);
    } catch (error) {
      if (!(error instanceof ComfyTaskFailedError)) throw error;
      markReconciled();
      return this.closeFailedComfyOperation(session, this.deps.comfyOperationLedger.markSettled(current.runId, {
        operationKey: mode.operationKey, expectedRevision: current.revision, result: { ok: false, taskKind: mode.taskKind },
        now: (this.deps.now || (() => new Date().toISOString()))(),
      }));
    }
    current = this.deps.comfyOperationLedger.getByRunId(current.runId) || current;
    markReconciled();
    const settledMode = current.modeOperations[mode.operationKey];
    if (settledMode?.submissionState === "submitted") {
      current = this.deps.comfyOperationLedger.markSettled(current.runId, {
        operationKey: settledMode.operationKey,
        expectedRevision: current.revision,
        result: { ok: true, taskKind: settledMode.taskKind },
        now: (this.deps.now || (() => new Date().toISOString()))(),
      });
    }
    return this.completeComfyOperation(session, current);
  }

  private completeComfyOperation(session: IntegrationSession, operation: CertificationOperationRecord, watchdog = false): boolean {
    if (operation.settledResult?.ok !== true || !["settled", "finalized"].includes(operation.checkpoint)) return false;
    if (watchdog) {
      persistWatchdogTerminalWrite(() => { this.completeComfyOperation(session, operation); });
      return true;
    }
    if (operation.checkpoint === "settled") {
      this.deps.comfyOperationLedger!.markCheckpoint(operation.runId, {
        checkpoint: "finalized", expectedRevision: operation.revision,
        now: (this.deps.now || (() => new Date().toISOString()))(),
      });
    }
    this.supersedeAcknowledgedComfyOperations(operation);
    if (this.comfySubmissionOf(session)?.runId !== operation.runId || session.childRunRef?.runId === operation.runId) return true;
    session.childRunRef = operation.childRunRef;
    session.stage = "completed";
    session.blockingReason = undefined;
    session.revision += 1;
    session.updatedAt = (this.deps.now || (() => new Date().toISOString()))();
    this.state.revision += 1;
    this.persist();
    return true;
  }
  /** 确认重跑的新单做完后，把当时点过头的旧单收成 superseded（保留原回执事实），避免下一次再问。 */
  private supersedeAcknowledgedComfyOperations(completed: CertificationOperationRecord): void {
    const ledger = this.deps.comfyOperationLedger;
    if (!ledger) return;
    const now = (this.deps.now || (() => new Date().toISOString()))();
    const exact = this.acknowledgedComfyRetries.get(completed.runId);
    this.acknowledgedComfyRetries.delete(completed.runId);
    const unresolved = ledger.unresolvedAtRoot(completed.lineageRootVendorKey);
    const completedAt = Date.parse(completed.createdAt);
    for (const prior of unresolved) {
      if (prior.runId === completed.runId) continue;
      const matchedExact = exact?.some((item) => item.runId === prior.runId && item.revision === prior.revision);
      const precededCreation = !exact && Object.values(prior.modeOperations).some((mode) =>
        ["submitting", "submitted", "unknown"].includes(mode.submissionState)
        && Date.parse(mode.createdAt) < completedAt);
      if (!matchedExact && !precededCreation) continue;
      const latest = ledger.getByRunId(prior.runId);
      if (!latest || ["finalized", "cancelled", "superseded"].includes(latest.checkpoint)) continue;
      if (exact && latest.revision !== prior.revision) continue;
      ledger.markCheckpoint(latest.runId, { checkpoint: "superseded", expectedRevision: latest.revision, now });
    }
  }

  /** ComfyUI 说这一单跑失败了：两本账都结案，会话按失败收尾；想再试是新的一单。 */
  private closeFailedComfyOperation(session: IntegrationSession, operation: CertificationOperationRecord): boolean {
    const now = (this.deps.now || (() => new Date().toISOString()))();
    if (operation.checkpoint !== "cancelled") {
      this.deps.comfyOperationLedger!.cancel(operation.runId, { expectedRevision: operation.revision, leaseToken: operation.lease.token, now });
    }
    if (this.comfySubmissionOf(session)?.runId !== operation.runId) return true;
    session.stage = "failed";
    session.blockingReason = { code: "provider_failed" };
    session.revision += 1;
    session.updatedAt = now;
    this.state.revision += 1;
    this.persist();
    return true;
  }
  private getOrThrow(sessionId: unknown): IntegrationSession {
    const found = this.state.sessions.find((entry) => entry.id === id(sessionId, "sessionId"));
    if (!found)
      throw new IntegrationRequestError(
        "integration_session_not_found",
        "Integration session not found. List the open setups with nomi_read target=setup (no setupId) instead of guessing an id",
      );
    return found;
  }
  private mutate(
    sessionId: unknown,
    expectedRevision: unknown,
    owner: CapabilityOriginHost,
    fn: (session: IntegrationSession) => void,
  ): IntegrationSessionProjection {
    const session = this.getOrThrow(sessionId);
    if (session.ownerClientId !== owner) throw new IntegrationRequestError("integration_owner_mismatch", "Integration session belongs to a different signed client");
    assertIntegrationRevision(expectedRevision, session.revision);
    if (!WRITE_STAGES.has(session.stage) || (session.kind === "comfyui-workflow" && session.startIdempotencyKey))
      throw new IntegrationRequestError(
        "integration_stage_not_allowed",
        `Integration session stage "${session.stage}" does not allow this action`,
        { stage: session.stage },
      );
    const before = session.stage;
    fn(session);
    session.revision += 1;
    session.updatedAt = (this.deps.now || (() => new Date().toISOString()))();
    this.state.revision += 1;
    this.persist();
    if (before !== "ready_to_certify" && session.stage === "ready_to_certify") this.announceReadyToCertify(session);
    return this.projection(session);
  }
  /**
   * 会话走到「该跑自检了」时给 Nomi 窗口递一张交接单，模型页据此弹出「开始自检」那一屏。
   *
   * 交接单只定位到待核对页。HTTP 走连接检查，ComfyUI 须在显示真实试跑风险后由用户启动。
   * 仅给 Nomi 自己的会话递单，外部宿主由各自的 Agent 启动。
   *
   * 完整工作流在 begin 直接就绪，分步接入在 mutate 转为就绪。两者在持久化成功后从这里递单。
   */
  private announceReadyToCertify(session: IntegrationSession): void {
    if (session.ownerClientId !== "nomi") return;
    this.deps.enqueueHandoff?.({
      target: "verification",
      ...(session.kind === "comfyui-workflow" ? { reusePending: true } : {}),
      sessionId: session.id,
      revision: session.revision,
      ownerClientId: session.ownerClientId,
      display: {
        name: session.config.name,
        ...(session.config.baseUrl ? safeHandoffOrigin(session.config.baseUrl) : {}),
      },
    });
  }
  projection(session: IntegrationSession): IntegrationSessionProjection {
    return projectIntegrationSession(session, sessionModelResults(this.certification, session));
  }
  private syncHttpCertification(session: IntegrationSession): void {
    if (
      session.kind !== "http-api-provider" ||
      !session.childRunRef ||
      (session.stage !== "certifying" && session.stage !== "committing")
    )
      return;
    const run = this.certification.get(session.childRunRef.runId);
    if (!run) return;
    const nextStage = integrationStageFromAdapterRun(run.stage);
    if (nextStage === session.stage) return;
    session.stage = nextStage;
    session.blockingReason = nextStage === "failed" ? { code: adapterTerminalReasonCode(run.stage) } : undefined;
    session.revision += 1;
    session.updatedAt = (this.deps.now || (() => new Date().toISOString()))();
    this.state.revision += 1;
    this.persist();
  }
  get(sessionId: unknown, owner?: CapabilityOriginHost): IntegrationSessionProjection {
    const session = this.getOrThrow(sessionId);
    if (owner && session.ownerClientId !== owner) throw new IntegrationRequestError("integration_owner_mismatch", "Integration session belongs to a different signed client");
    this.syncHttpCertification(session);
    return this.projection(session);
  }
  /**
   * 「key 存好了，但这次没能替他读出模型清单」——把原因记在会话上，而不是把存 key 判成失败。
   *
   * 为什么是一个方法而不是在 IPC 里直接改字段：`blockingReason` 是会话状态的一部分，
   * 只能由拥有这份状态的这一层写（写完要 persist + 进投影）。调用方只给一个稳定的码，
   * 界面按码说人话（`modelSetup.credentialSavedBlocked`），不把供应商原文直接摆给用户。
   */
  blockDiscovery(sessionId: unknown, code: string): IntegrationSessionProjection {
    const session = this.getOrThrow(sessionId);
    session.blockingReason = { code };
    session.updatedAt = (this.deps.now || (() => new Date().toISOString()))();
    this.state.revision += 1;
    this.persist();
    return this.projection(session);
  }

  /**
   * 列出本客户端的接入会话，未完成的排前面。修复前不带 sessionId 直接报错，而 MCP 面上没有
   * 第二条路——实测里 agent 只能去盘上 grep 我们的日志找回 id。丢了上下文不是模型的问题。
   */
  list(owner: CapabilityOriginHost, limit = 20): { sessions: IntegrationSessionProjection[] } {
    const mine = this.state.sessions.filter((entry) => entry.ownerClientId === owner);
    const ranked = [...mine].sort((left, right) => {
      const openness = Number(isTerminalIntegrationStage(left.stage)) - Number(isTerminalIntegrationStage(right.stage));
      if (openness !== 0) return openness;
      return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
    });
    return { sessions: ranked.slice(0, limit).map((entry) => this.get(entry.id, owner)) };
  }

  begin(
    input: {
      kind: IntegrationKind;
      name: string;
      sessionId?: string;
      baseUrl?: string;
      docs?: string;
      clientRequestId?: string;
      authType?: AdapterAuthType;
      authHeader?: string;
      authQueryParam?: string;
      providerKind?: string;
      comfyWorkflow?: ComfyWorkflowSubmission & { vendorKey: string; resume?: { sessionId: string; revision: unknown } };
    },
    owner: CapabilityOriginHost,
  ): IntegrationSessionProjection {
    if (owner === "external") throw new Error("Signed client identity is required");
    // 带 sessionId 的 begin 是「接着上次做」，不是「再开一个」。修复前它照样新建，于是同一个
    // baseUrl 冒出第二个会话并报 credentialStatus: missing，用户被要求把存过的 key 再填一遍。
    if (input.sessionId !== undefined) return this.get(input.sessionId, owner);
    if (input.clientRequestId) {
      const existing = this.state.sessions.find((entry) => entry.config.clientRequestId === input.clientRequestId);
      if (existing) return this.projection(existing);
    }
    if (input.kind !== "http-api-provider" && input.kind !== "comfyui-workflow")
      throw new Error("Invalid integration kind");
    const name = text(input.name, "name", 240);
    const baseUrl = input.baseUrl ? text(input.baseUrl, "baseUrl", 2_000).replace(/\/+$/, "") : undefined;
    if (input.kind === "http-api-provider" && !baseUrl) throw new Error("baseUrl is required");
    if (input.authType !== undefined && !VENDOR_AUTH_TYPE_SET.has(input.authType)) throw new Error("Invalid authType");
    const authField = (value: string | undefined, field: string): string | undefined => {
      if (value === undefined) return undefined;
      const normalized = text(value, field, 200);
      if (!AUTH_FIELD_NAME.test(normalized)) throw new Error(`Invalid ${field}`);
      return normalized;
    };
    const open = this.state.sessions.filter((entry) =>
      entry.ownerClientId === owner && entry.kind === input.kind && !isTerminalIntegrationStage(entry.stage));
    if (input.kind === "http-api-provider" && baseUrl) {
      const found = open.find((entry) => String(entry.config.baseUrl || "").replace(/\/+$/, "") === baseUrl);
      if (found) return this.get(found.id, owner);
    }
    const submission = input.kind === "comfyui-workflow" && input.comfyWorkflow;
    const timestamp = (this.deps.now || (() => new Date().toISOString()))();
    const config: IntegrationSession["config"] = {
      name,
      ...(baseUrl ? { baseUrl } : {}),
      ...(input.authType ? { authType: input.authType } : {}),
      ...(authField(input.authHeader, "authHeader") ? { authHeader: authField(input.authHeader, "authHeader") } : {}),
      ...(authField(input.authQueryParam, "authQueryParam")
        ? { authQueryParam: authField(input.authQueryParam, "authQueryParam") }
        : {}),
      ...(input.providerKind ? { providerKind: text(input.providerKind, "providerKind", 80) } : {}),
      ...(input.docs ? { docs: text(input.docs, "docs") } : {}),
      ...(input.clientRequestId ? { clientRequestId: text(input.clientRequestId, "clientRequestId", 200) } : {}),
      ...(submission ? { workflowVendorKey: submission.vendorKey, ...submittedWorkflow(submission) } : {}),
    };
    // 完整配置包含连接身份。同址兄弟、不同图和不同模型都不能借用上一份确认。
    const configDigest = digest(config);
    const resume = submission && submission.resume;
    const previous = resume ? returnedWorkflow(open, resume.sessionId, config) : undefined;
    if (submission) {
      const existing = open.find((entry) => (!previous || previous === entry)
        && (!entry.startIdempotencyKey || entry.stage !== "ready_to_certify")
        && entry.configDigest === configDigest && digest(entry.config) === configDigest);
      if (existing) {
        if (existing.stage === "ready_to_certify") this.announceReadyToCertify(existing);
        return this.get(existing.id, owner);
      }
    }
    if (resume && previous) {
      assertIntegrationRevision(resume.revision, previous.revision);
      if (listIntegrationHandoffs().some(row => row.sessionId === previous.id && row.target === "verification"))
        throw new Error("comfy_verification_still_pending");
    }
    const session: IntegrationSession = {
      schemaVersion: 1,
      id: previous?.id ?? `integration-${crypto.randomUUID()}`,
      revision: (previous?.revision ?? 0) + 1,
      ownerClientId: owner,
      capabilityDigest: digest({ owner, kind: input.kind }),
      kind: input.kind,
      stage: submission ? "ready_to_certify" : "draft",
      configDigest,
      credentialStatus: "missing",
      unresolvedFields: [],
      createdAt: previous?.createdAt ?? timestamp,
      updatedAt: timestamp,
      config,
      candidates: [],
      selections: [],
    };
    // 这个 baseUrl 的 key 可能早就在 Nomi 的安全存储里。报 missing 等于让用户再填一遍已经填过
    // 的东西；这里如实读一次既有凭据边界，不新增第二份真相。
    const credentialReady = input.kind === "http-api-provider" && Boolean(this.deps.credentialResolver?.(session));
    if (credentialReady) {
      session.credentialStatus = "ready";
    } else if (input.kind === "http-api-provider") {
      session.stage = "needs_credential";
    }
    // 返回编辑只替换刚才那一稿。先按新集合验容量，原子写成功才换内存，不能提前移除旧稿。
    const kept = previous ? this.state.sessions.filter((entry) => entry !== previous) : this.state.sessions;
    assertIntegrationSessionCapacity(kept, session);
    this.persist({ ...this.state, revision: this.state.revision + 1, sessions: [...kept, session] });
    if (submission) this.announceReadyToCertify(session);
    return this.projection(session);
  }
  openCredentials(
    sessionId: unknown,
    expectedRevision: unknown,
    owner: CapabilityOriginHost,
  ): IntegrationSessionProjection {
    const result = this.mutate(sessionId, expectedRevision, owner, (session) => {
      session.stage = "needs_credential";
      session.credentialStatus = "missing";
      session.blockingReason = { code: "credential_required" };
    });
    const session = this.getOrThrow(sessionId);
    this.deps.enqueueHandoff?.({
      target: "credential",
      sessionId: session.id,
      revision: session.revision,
      ownerClientId: session.ownerClientId,
      display: {
        name: session.config.name,
        ...(session.config.baseUrl ? safeHandoffOrigin(session.config.baseUrl) : {}),
        ...(session.config.authType ? { authType: session.config.authType } : {}),
      },
    });
    return result;
  }
  markCredentialReady(sessionId: string, credentialRef: string, owner: CapabilityOriginHost): IntegrationSessionProjection {
    const session = this.getOrThrow(sessionId);
    if (session.ownerClientId !== owner || owner === "external") throw new Error("Signed client identity is required");
    session.credentialRef = id(credentialRef, "credentialRef");
    session.credentialStatus = "ready";
    session.stage = "draft";
    return this.commitAndRetireCredentialHandoffs(session);
  }
  /** Both credential writes and cancellation end the request for a key, but only after the session is durable. */
  private commitAndRetireCredentialHandoffs(session: IntegrationSession): IntegrationSessionProjection {
    session.revision += 1;
    session.updatedAt = (this.deps.now || (() => new Date().toISOString()))();
    this.state.revision += 1;
    this.persist();
    this.deps.retireHandoff?.(session.id, "credential");
    return this.projection(session);
  }

  /** Trusted UI credential write. The secret never enters a projection or the MCP layer. */
  saveCredential(
    sessionId: unknown,
    expectedRevision: unknown,
    owner: CapabilityOriginHost,
    apiKey: unknown,
  ): IntegrationSessionProjection {
    const session = this.getOrThrow(sessionId);
    if ((session.ownerClientId !== owner && owner !== "nomi") || owner === "external")
      throw new Error("Signed client identity is required");
    assertIntegrationRevision(expectedRevision, session.revision);
    if (session.kind !== "http-api-provider" || !session.config.baseUrl)
      throw new Error("Credential is only valid for an HTTP provider");
    const clean = text(apiKey, "apiKey", 8 * 1024);
    const catalogVendors = readCatalog().vendors;
    const vendorKey = sessionVendorKey(session, catalogVendors);
    const existing = catalogVendors.find((vendor) => vendor.key === vendorKey);
    // A credential write creates only a disabled/configured vendor. Promotion by the
    // canonical certification run is the sole path that can make it selectable.
    // Vendor metadata and encrypted credential are one Catalog transaction. A
    // failed safeStorage encryption or validation therefore cannot leave a
    // half-created vendor behind for a later run to mistake as configured.
    mutateCatalog((tx) => {
      tx.upsertVendor({
        key: vendorKey,
        name: session.config.name,
        // Credential entry is staging only. Even when this vendor already
        // exists, saving a new key must not publish or re-enable it; only the
        // canonical certification promotion may do that.
        enabled: false,
        baseUrlHint: session.config.baseUrl,
        authType: session.config.authType || existing?.authType || "bearer",
        ...(session.config.authHeader ? { authHeader: session.config.authHeader } : {}),
        ...(session.config.authQueryParam ? { authQueryParam: session.config.authQueryParam } : {}),
        providerKind: normalizeProviderKind(session.config.providerKind || existing?.providerKind),
      });
      tx.upsertApiKey(vendorKey, { apiKey: clean, enabled: true });
    });
    session.credentialRef = `catalog:${vendorKey}`;
    session.credentialStatus = "ready";
    session.stage = "draft";
    session.blockingReason = undefined;
    return this.commitAndRetireCredentialHandoffs(session);
  }
  async propose(
    sessionId: unknown,
    expectedRevision: unknown,
    owner: CapabilityOriginHost,
    rawProposal: unknown,
  ): Promise<IntegrationSessionProjection> {
    if (!rawProposal || typeof rawProposal !== "object" || Array.isArray(rawProposal))
      proposalRejected("proposal", "is required and must be an object", "send candidates and selections for HTTP, or workflow for ComfyUI");
    assertRecord(rawProposal);
    rejectWorkflowKeys(rawProposal, ["candidates", "selections", "workflow", "modelKey", "adapterDraft"], "proposal");
    const session = this.getOrThrow(sessionId);
    if (session.kind === "http-api-provider") {
      if (session.credentialStatus !== "ready")
        proposalRejected("proposal", "cannot be accepted before the credential is ready", "call open_credentials and save the key in Nomi's secure page first");
      if (rawProposal.workflow !== undefined || rawProposal.modelKey !== undefined)
        proposalRejected("proposal", "contains ComfyUI-only fields for an HTTP provider", "send candidates and selections only");
      if (rawProposal.candidates === undefined && rawProposal.selections === undefined)
        return discoverAndPersistHttpCandidates({ session, owner, expectedRevision, certification: this.certification, credentialResolver: this.deps.credentialResolver, now: this.deps.now || (() => new Date().toISOString()), persist: () => { this.state.revision += 1; this.persist(); }, project: () => this.projection(session) });
      const candidates = proposalCandidates(rawProposal.candidates);
      const keys = new Set<string>();
      for (const candidate of candidates) {
        if (keys.has(candidate.modelKey)) proposalRejected("proposal.candidates.modelKey", "contains a duplicate", "send each modelKey once");
        keys.add(candidate.modelKey);
      }
      const selections = proposalSelections(rawProposal.selections, candidates);
      const draft = adapterDraftFromProposal(session, selections, rawProposal.adapterDraft);
      // Nomi 编不动 + 外部也没交说明卡 → 不假装能编，也不判死：停在 needs_input，
      // 把「要什么形状、锁死了哪些身份、按什么规则写」交回给驱动 Agent（B 路）。
      const compileRequest = draft
        ? undefined
        : compileRequestFor(session, selections, this.deps.compilerAvailable || hasCompilerLanguageModel);
      return this.mutate(sessionId, expectedRevision, owner, (current) => {
        current.candidates = clone(candidates);
        current.selections = clone(selections);
        current.adapterDraft = draft ? clone(draft) : undefined;
        current.compileRequest = compileRequest;
        current.unresolvedFields = compileRequest
          ? [{ key: "proposal.adapterDraft", reasonCode: compileRequest.reasonCode }]
          : [];
        current.stage = compileRequest ? "needs_input" : "ready_to_certify";
      });
    }
    if (rawProposal.candidates !== undefined || rawProposal.selections !== undefined || rawProposal.adapterDraft !== undefined)
      proposalRejected("proposal", "contains HTTP-only fields for a ComfyUI workflow", "send workflow and optionally modelKey only");
    const workflow = text(rawProposal.workflow, "proposal.workflow", MAX_WORKFLOW);
    const modelKey = rawProposal.modelKey === undefined ? undefined : id(rawProposal.modelKey, "proposal.modelKey");
    let analyzed: Awaited<ReturnType<ConnectionCertificationService["analyzeComfyWorkflow"]>>;
    try {
      analyzed = await this.certification.analyzeComfyWorkflow(workflow);
    } catch (error) {
      proposalRejected("proposal.workflow", "could not be analyzed", `fix the workflow JSON and retry (${error instanceof Error ? error.message.slice(0, 240) : "invalid workflow"})`);
    }
    if (!analyzed.ok)
      proposalRejected("proposal.workflow", "was rejected by the ComfyUI analyzer", "send an API-format workflow with a usable output node");
    return this.mutate(sessionId, expectedRevision, owner, (current) => {
      current.config.workflow = analyzed.convertedText || workflow;
      current.config.workflowBinding = analyzed.analysis.suggested;
      if (modelKey) current.config.modelKey = modelKey;
      current.configDigest = digest(current.config);
      current.candidates = [];
      current.selections = [];
      current.unresolvedFields = [];
      current.stage = "ready_to_certify";
    });
  }

  submitWorkflow(
    sessionId: unknown,
    expectedRevision: unknown,
    owner: CapabilityOriginHost,
    workflow: string,
    binding?: unknown,
    options: { enumOptions?: unknown; modelKey?: unknown; uiWorkflow?: unknown } = {},
  ): IntegrationSessionProjection {
    return this.mutate(sessionId, expectedRevision, owner, (session) => {
      Object.assign(session.config, submittedWorkflow({ ...options, workflow, binding }));
      session.configDigest = digest(session.config);
      session.stage = "needs_input";
    });
  }
  resolveInput(
    sessionId: unknown,
    expectedRevision: unknown,
    owner: CapabilityOriginHost,
    answers: Record<string, unknown>,
  ): IntegrationSessionProjection {
    return this.mutate(sessionId, expectedRevision, owner, (session) => {
      assertRecord(answers);
      const allowedKeys = new Set(session.unresolvedFields.map((field) => field.key));
      const extra = Object.keys(answers).find((key) => !allowedKeys.has(key));
      if (extra) throw new Error(`Unexpected answer: ${extra}`);
      for (const field of session.unresolvedFields)
        if (!(field.key in answers)) throw new Error(`Missing answer: ${field.key}`);
      session.unresolvedFields = [];
      session.stage = session.candidates.length ? "needs_selection" : "ready_to_certify";
    });
  }
  /**
   * 跑一次**不花钱**的自检，通过就落库。2026-09-12 用户拍板：接模型没有付费验证，
   * 因此这里没有收据、没有挑战、没有真人手势章——谁拥有这个会话，谁就能直接调它。
   * （删掉的那套东西唯一的作用是「授权花钱」；钱的闸只剩画布每次提交时的报价卡。）
   */
  async start(
    sessionId: unknown,
    expectedRevision: unknown,
    owner: CapabilityOriginHost,
    idempotencyKey: string,
    confirmComfyRetry = false,
    recoverComfyOnly = false,
    comfyRecoveryToken?: string,
  ) {
    if (owner === "external") throw new Error("Signed client identity is required");
    const session = this.getOrThrow(sessionId);
    if (session.ownerClientId !== owner) throw new IntegrationRequestError("integration_owner_mismatch", "Integration session belongs to a different signed client");
    assertIntegrationRevision(expectedRevision, session.revision);
    let normalizedIdempotencyKey = text(idempotencyKey, "idempotencyKey", 200);
    if (this.comfyActive.has(session.id)) return this.projection(session);
    // 同一把 idempotency key 重放：上一次已经把会话推进到跑/落库中但还没拿到 childRunRef，
    // 就接着那一次走，不重开一次远端提交。
    const resumableStart =
      session.startIdempotencyKey === normalizedIdempotencyKey &&
      (session.stage === "certifying" || session.stage === "committing") &&
      !session.childRunRef;

    if (session.childRunRef && (session.startIdempotencyKey === normalizedIdempotencyKey
      || (session.kind === "comfyui-workflow" && session.stage === "completed"))) return this.get(session.id, owner);
    if (!resumableStart && (session.stage === "certifying" || session.stage === "committing"))
      throw new Error("Integration session certification is already in progress");
    if (!resumableStart && session.stage !== "ready_to_certify")
      throw new IntegrationRequestError(
        "integration_stage_not_allowed",
        `Integration session stage "${session.stage}" is not ready to start`,
        { stage: session.stage },
      );
    if (recoverComfyOnly && comfyRecoveryToken) {
      const observed = await this.comfyHistory.recoverReceipt(session, comfyRecoveryToken);
      if (session.revision !== Number(expectedRevision)) return this.projection(session);
      if (observed.recovered) return this.adoptComfyResult(session, normalizedIdempotencyKey, observed.recovered);
      return this.comfyRecoveryProjection(session, observed);
    }
    const submission = this.comfySubmissionOf(session);
    if (submission && this.completeComfyOperation(session, submission)) return this.projection(session);
    const ledger = this.deps.comfyOperationLedger;
    const previous = this.pendingComfySubmission(session);
    if (previous && ledger && !confirmComfyRetry) {
      const observed = await this.comfyHistory.observePrior(session, ledger.unresolvedAtRoot(previous.lineageRootVendorKey));
      if (session.revision !== Number(expectedRevision)) return this.projection(session);
      if (observed.recovered) return this.adoptComfyResult(session, normalizedIdempotencyKey, observed.recovered);
      return this.comfyRecoveryProjection(session, observed);
    }
    if (recoverComfyOnly) return this.comfyRecoveryProjection(session, { code: "comfy_recovery_receipt_changed" });
    const offer = confirmComfyRetry ? this.comfyHistory.takeRetry(session, comfyRecoveryToken) : undefined;
    if (offer && previous) normalizedIdempotencyKey = `comfy-retry-${digest([normalizedIdempotencyKey, offer.token])}`;
    const canonicalComfyKey =
      session.kind === "comfyui-workflow" ? `${session.id}:${normalizedIdempotencyKey}` : undefined;
    let comfyReservation: ReturnType<OperationLedger["begin"]> | undefined;
    let previousOutcomeUnknown = false;
    if (session.kind === "comfyui-workflow" && this.deps.comfyOperationLedger) {
      const contractDigest = integrationContractDigest(session, normalizedIdempotencyKey);
      const runId = `integration-${session.id}-${digest(normalizedIdempotencyKey).slice(0, 24)}`;
      const { sourceVendorKey } = planComfySourceVendorKey(session.config);
      const reservation = {
        runId,
        contractDigest,
        idempotencyKey: canonicalComfyKey!,
        lineageRootVendorKey: sourceVendorKey,
        sourceVendorKey,
        selectedModels: [],
        leaseOwner: `integration-session-${process.pid}`,
        leaseToken: crypto.randomUUID(),
        attempt: 1,
        childRunRef: { runId, revisionDigest: contractDigest },
        providerIdempotency: "unknown" as const,
        now: (this.deps.now || (() => new Date().toISOString()))(),
      };
      try {
        // A confirmation is for the unresolved order shown in this session.
        // If it ended after the warning, inspect it before considering any new send.
        if (confirmComfyRetry) {
          const previous = this.deps.comfyOperationLedger.unresolvedAtRoot(sourceVendorKey);
          if (!previous.length) {
            return { ...this.projection(session), blockingReason: { code: "comfy_previous_finished" } };
          }
          throw new UnresolvedCertificationSubmissionError(previous);
        }
        comfyReservation = this.deps.comfyOperationLedger.begin(reservation);
      } catch (error) {
        if (!(error instanceof UnresolvedCertificationSubmissionError)) throw error;
        const previous = await this.comfyHistory.observePrior(session, error.operations);
        if (session.stage !== "ready_to_certify" || session.revision !== Number(expectedRevision)) return this.projection(session);
        if (previous.recovered) {
          return this.adoptComfyResult(session, normalizedIdempotencyKey, previous.recovered);
        }
        if (!offer || !this.comfyHistory.retryStillMatches(offer, previous)) return this.comfyRecoveryProjection(session, previous);
        comfyReservation = this.deps.comfyOperationLedger.begin({ ...reservation, acknowledgedComfySubmissions: offer.operations });
        if (comfyReservation.status === "created" && comfyReservation.operation) {
          this.acknowledgedComfyRetries.set(comfyReservation.operation.runId, offer.operations);
        }
        previousOutcomeUnknown = true;
      }
      if (comfyReservation.status === "duplicate") {
        const operation =
          comfyReservation.operation || this.deps.comfyOperationLedger.getByRunId(comfyReservation.canonicalRunId);
        // Only a finalized ledger record is a replayable certification result.
        // A durable remote prompt id is reconciled through `/history`; all
        // other in-flight records intentionally stop here because a second
        // `/prompt` would be a duplicate paid job.
        if (!operation || !["finalized", "promotion_committed"].includes(operation.checkpoint)) {
          session.stage = "failed";
          session.blockingReason = { code: "comfy_certification_recovery_required" };
          session.revision += 1;
          session.updatedAt = (this.deps.now || (() => new Date().toISOString()))();
          this.state.revision += 1;
          this.persist();
          return this.projection(session);
        }
        return this.adoptComfyResult(session, normalizedIdempotencyKey, operation.childRunRef);
      }
    }
    session.startIdempotencyKey = normalizedIdempotencyKey;
    // 先把「开跑」这个意图落盘再真正开跑：进程死在这中间时，重放同一把 key 能接着走。
    session.stage = "certifying";
    // 意图和它的**到期时间**必须同一次落盘。只落意图 = 盘上多一条没有尽头的 `certifying`，
    // 进程再也不回来时没人知道该什么时候放弃它（2026-09-11 死锁就停在这个形状）。
    session.certifyingDeadlineAt = integrationCertifyingDeadlineAt(
      (this.deps.now || (() => new Date().toISOString()))(),
    );
    session.revision += 1;
    session.updatedAt = (this.deps.now || (() => new Date().toISOString()))();
    this.state.revision += 1;
    this.persist();
    const credential = this.deps.credentialResolver?.(session);
    // Credential lookup happens after the durable start intent is persisted.
    // A missing/undecryptable key is therefore a terminal,
    // diagnosable certification failure, never an uncaught exception that
    // leaves the session permanently in `certifying`.
    if (session.kind === "http-api-provider" && !credential) {
      session.stage = "failed";
      session.blockingReason = { code: "credential_unavailable" };
      session.revision += 1;
      session.updatedAt = (this.deps.now || (() => new Date().toISOString()))();
      this.state.revision += 1;
      this.persist();
      return this.projection(session);
    }
    const connection = {
      vendorName: session.config.name,
      baseUrl: session.config.baseUrl || "",
      apiKey: credential || "",
      authType: session.config.authType || "bearer",
      ...(session.config.authHeader ? { authHeader: session.config.authHeader } : {}),
      ...(session.config.authQueryParam ? { authQueryParam: session.config.authQueryParam } : {}),
      providerKind: (session.config.providerKind || "openai-compatible") as never,
      // 用户 / 驱动 Agent 交进来的两样东西，从这里才真正流到编译器与认证：
      // 文档正文或 URL 列表（首选文档来源），以及外部编译好的说明卡（跳过编译，不跳过校验）。
      ...(session.config.docs ? { docs: session.config.docs } : {}),
      ...(session.adapterDraft ? { adapterDraft: clone(session.adapterDraft) } : {}),
      models: session.selections.map((item) => ({
        modelKey: item.modelKey,
        kind: item.kind as ProviderAdapterModelSelection["kind"],
        ...(item.label ? { labelZh: item.label } : {}),
      })),
    };
    /**
     * 认证结果先攒在局部变量里，**最后**才决定要不要写回会话。
     *
     * 因为这中间有 await：用户或看门狗可能在我们等着的时候已经把会话收成终态了
     * （`cancel` 现在任何非终态都可达——见 integrationSessionRunView.cancelCertifyingRun）。
     * 直接写回 = 一个迟到的 `completed` 把用户亲手按下的 `cancelled` 覆盖掉，
     * 也就是「放开逃生口」换来「两个真相」。会话的终态一旦定下就是封的。
     */
    let outcome: { stage: IntegrationStage; blockingReason?: { code: string }; childRunRef?: { runId: string; revisionDigest: string } } | undefined;
    try {
      if (session.kind === "comfyui-workflow") {
        if (!this.deps.certifyComfy) throw new Error("comfy_certification_unavailable");
        const controller = new AbortController();
        this.comfyActive.set(session.id, controller);
        let callbackRef: Awaited<ReturnType<NonNullable<IntegrationSessionDependencies["certifyComfy"]>>>;
        try {
          callbackRef = await this.deps.certifyComfy(session, normalizedIdempotencyKey, {
            signal: controller.signal, previousOutcomeUnknown,
            ...(previousOutcomeUnknown && offer?.retryBilling === "local" ? { locallyConfirmedRetry: true } : {}),
          });
        } finally {
          this.comfyActive.delete(session.id);
        }
        // The durable reservation is the canonical run identity. The callback
        // may return a catalog revision handle, but that handle is not allowed
        // to become a second idempotency/run identity.
        outcome = {
          stage: "completed",
          childRunRef: comfyReservation?.operation?.childRunRef || callbackRef,
        };
      } else {
        const run = await this.certification.startHttp({
          entryPoint: "programmatic-session",
          idempotencyKey: normalizedIdempotencyKey,
          connection,
        });
        const nextStage = integrationStageFromAdapterRun(run.stage);
        outcome = {
          stage: nextStage,
          childRunRef: { runId: run.id, revisionDigest: run.childRunRef.revisionDigest },
          ...(nextStage === "failed" ? { blockingReason: { code: adapterTerminalReasonCode(run.stage) } } : {}),
        };
      }
    } catch (error) {
      const pending = this.pendingComfySubmission(session);
      const code = pending ? "comfy_certification_recovery_required" : safeCertificationFailureCode(error);
      outcome = { stage: pending ? "ready_to_certify" : "failed", blockingReason: { code } };
      // blockingReason 只留一个粗码（provider_failed / invalid_input / …），原始错误以前
      // 在这里被彻底丢掉：真机上「明明 /prompt 成功了却报失败」时，盘上和界面上都没有任何
      // 线索可查。日志已做脱敏（redactError），记下来才有得排。
      logError("onboarding", "integration-certification-failed", error, {
        sessionId: session.id,
        kind: session.kind,
        code,
      });
    }
    // 会话已经落终态（用户按了 cancel / 看门狗收了尸）：认账，不覆写。
    // 下面那段预留账本（comfyOperationLedger）照旧按**远端真实发生了什么**记，
    // 因为「用户放弃了本地会话」和「远端那次提交成没成」是两件不同的事实，各自都要如实。
    if (!isTerminalIntegrationStage(session.stage) && outcome) {
      session.stage = outcome.stage;
      session.blockingReason = outcome.blockingReason;
      if (outcome.childRunRef) session.childRunRef = outcome.childRunRef;
    }
    if (session.kind === "comfyui-workflow" && this.deps.comfyOperationLedger && comfyReservation?.operation) {
      const current = this.deps.comfyOperationLedger.getByRunId(comfyReservation.operation.runId);
      if (
        current &&
        current.checkpoint !== "finalized" &&
        current.checkpoint !== "cancelled" &&
        current.checkpoint !== "superseded"
      ) {
        // 「远端那次提交成没成」就看 outcome 的阶段，不再另存一个布尔——
        // 同一个事实两处记录，日后只会改到其中一个（ponytail 2026-09-15 指出）。
        if (outcome?.stage === "completed") {
          this.deps.comfyOperationLedger.markCheckpoint(comfyReservation.operation.runId, {
            checkpoint: "finalized",
            expectedRevision: current.revision,
            now: (this.deps.now || (() => new Date().toISOString()))(),
          });
          this.supersedeAcknowledgedComfyOperations(current);
        } else if (["submitting", "submitted"].includes(current.submissionState)) {
          this.deps.comfyOperationLedger.markUnknown(comfyReservation.operation.runId, {
            expectedRevision: current.revision,
            userAction: "reconcile_or_contact_provider",
            now: (this.deps.now || (() => new Date().toISOString()))(),
            ...(current.remoteTaskId ? { remoteTaskId: current.remoteTaskId } : {}),
          });
        } else if (current.submissionState !== "unknown") {
          this.acknowledgedComfyRetries.delete(comfyReservation.operation.runId);
          this.deps.comfyOperationLedger.cancel(comfyReservation.operation.runId, {
            expectedRevision: current.revision,
            leaseToken: current.lease.token,
            now: (this.deps.now || (() => new Date().toISOString()))(),
          });
        }
      }
    }
    session.revision += 1;
    session.updatedAt = (this.deps.now || (() => new Date().toISOString()))();
    this.state.revision += 1;
    this.persist();
    return this.projection(session);
  }
  cancel(sessionId: unknown, expectedRevision: unknown, owner: CapabilityOriginHost): IntegrationSessionProjection {
    const session = this.getOrThrow(sessionId);
    if (session.ownerClientId !== owner) throw new IntegrationRequestError("integration_owner_mismatch", "Integration session belongs to a different signed client");
    assertIntegrationRevision(expectedRevision, session.revision);
    if (isTerminalIntegrationStage(session.stage)) return this.projection(session);
    // 逃生口：HTTP 会话的 certifying 不再是无出口的黑洞（见 integrationSessionRunView.ts）。
    if (session.stage === "certifying" || session.stage === "committing")
      session.blockingReason = cancelCertifyingRun(this.certification, session);
    session.stage = "cancelled";
    this.comfyActive.get(session.id)?.abort();
    this.comfyHistory.clearRetry(session.id);
    return this.commitAndRetireCredentialHandoffs(session);
  }

  async stopComfySelfCheck(sessionId: unknown, owner: CapabilityOriginHost): Promise<IntegrationSessionProjection> {
    const session = this.getOrThrow(sessionId);
    if (session.kind !== "comfyui-workflow" || session.ownerClientId !== owner) throw new Error("comfy_self_check_unavailable");
    if (session.stage !== "certifying") return this.projection(session);
    const operation = this.comfySubmissionOf(session);
    const stopped = this.cancel(session.id, session.revision, owner);
    if (operation?.remoteTaskId && this.deps.cancelComfy) {
      await this.deps.cancelComfy(session, operation.remoteTaskId).catch(() => false);
    }
    // ComfyUI acknowledges the interrupt request before execution necessarily ends.
    // Only history or a proven non-submission can settle the receipt.
    return stopped;
  }
}
let singleton: IntegrationSessionService | null = null;
/**
 * 进程内唯一实例的取用口。**没装过就炸，不再零参兜底造一个**——那个兜底造出来的实例
 * 拿不到 runTask/fetchTaskResult，ComfyUI 认证必炸且静默（见
 * `ComfyCertificationRuntime` 注释）。装配只走 `installIntegrationSessionRuntime()`
 * （integrationSessionRuntimeInstall.ts），发生在各进程入口的启动期；
 * 所以这里抛 = 启动顺序坏了，而不是某个用户动作坏了。
 */
export function getIntegrationSessionService(): IntegrationSessionService {
  if (!singleton) throw new Error("integration_session_service_not_installed");
  return singleton;
}
