import { isStoppedRunStatus } from "../shared/productionRunStop";
import { isSharingViolation } from "../sharingRetry";
import { AnsweredScriptStall, definitiveAnsweredFailure, receiptQueryMapping, withPaidReceiptWriter, type PaidSubmissionReceipt } from "./paidSubmissionReceipt";
import { CustomCallScriptError } from "../catalog/customCallScriptError";
import { dedupeSubmission } from "../submissionLedger";
import { answeredSubmissionFailure, providerBusyRetryAfterMs, providerExplicitlyRejected, rejectedForConcurrency, type NotDispatchedReason } from "../outboundDispatchEvidence";
import { observeGenerationSubmission, ProviderBusyError } from "../tasks/generationSettlement";
import { matchNomiErrorCode, tagNomiError } from "../shared/nomiErrorCodes";
import { authorizeSubmission } from "./approvalPolicy";
import { explainedMessageOf } from "../shared/generationDefiniteSendRefusal";
import { ProductionRunRevisionConflictError, type ProductionRunRepository } from "./productionRunRepository";
import type { ProductionRunIntentLog } from "./productionRunIntentLog";
import { ProductionRunLockBusyError, ProductionRunLockLostError, type ProductionRunLock, type ProductionRunLockLease } from "./productionRunLock";
import { isActiveProviderQueuePermit, type ProviderQueuePermit } from "./providerSubmissionQueue";
import { OUTPUT_RETRIEVAL_FAILED, type ProductionJob, type ProductionRun, type RunCommand } from "./productionRunTypes";

/**
 * 「这次提交确定没离开本机」——判据只在 `outboundDispatchEvidence.observeSubmissionHandoffs`，这里只是它的带类型结论。
 * `code` / `reason` 穿 IPC（`taskIpcGuard` 把带 code + reason 的错误编成结构化标记），渲染层按它说「没发出去」和为什么，
 * 不靠猜文案。`reason` 区分在本机被拦（`never_reached_network`）和连不上（`connect_failed`）：前者重发一次也一样，不自动重发。
 */
export class SubmissionNotDispatchedError extends Error {
  readonly code = "submission_not_sent" as const;
  readonly reason: NotDispatchedReason;

  // 只收原错误：原因跟着原错误走进消息和 cause，「包了一层就丢原因」写不出来。
  constructor(original: Error, reason: NotDispatchedReason) {
    super(explainedMessageOf(original), { cause: original });
    this.name = "SubmissionNotDispatchedError";
    this.reason = reason;
  }
}

/**
 * 只用在「请求还没交给供应商」的地方：那时本机文件被占着写不下去，事实是没发出去，不是结果未知。
 * 交出去以后的错不许经过这里。
 */
export function notSentIfOccupied(error: unknown): unknown {
  return isSharingViolation(error) ? new SubmissionNotDispatchedError(error as Error, "never_reached_network") : error;
}

export class SubmissionReceiptUnknownError extends Error {
  constructor(message = "Provider submission receipt is unknown; reconciliation is required") {
    // 机器码标记让渲染层按「结果未知」说话，而不是按原始网络报错字面归成「连不上服务商 / 请求没发到」。
    super(matchNomiErrorCode(message) === "submission-unknown" ? message : tagNomiError("submission-unknown", message));
    this.name = "SubmissionReceiptUnknownError";
  }
}

function isLockConflict(error: unknown): boolean {
  return error instanceof ProductionRunLockLostError || error instanceof ProductionRunLockBusyError;
}

export async function recoverFencedSubmission<T>(
  error: unknown,
  runLock: ProductionRunLock,
  sentUnder: ProductionRunLockLease | undefined,
  finish: () => T | null | Promise<T | null>,
): Promise<T> {
  if (!sentUnder || !isLockConflict(error)) throw error;
  // A PID cannot distinguish two writers in this host. Only recover our own
  // expired attempt, under a fresh fence, without dispatching again.
  try {
    const accepted = await runLock.recoverExpired(sentUnder, finish);
    if (accepted) return accepted;
  } catch (recoveryError) {
    if (!isLockConflict(recoveryError)) throw recoveryError;
  }
  throw new SubmissionReceiptUnknownError();
}

export class SubmissionReconciliationRequiredError extends Error {
  constructor(message = "Submission reconciliation is required before another provider call") {
    super(message);
    this.name = "SubmissionReconciliationRequiredError";
  }
}

class SubmissionAuthorizationError extends Error {
  constructor(reason: string) {
    super(`Production submission is not authorized: ${reason}`);
    this.name = "SubmissionAuthorizationError";
  }
}

export type SubmissionOutboxRequest = {
  projectId: string;
  runId: string;
  jobId: string;
  approvalId: string;
  planHash: string;
  costCeiling: number | null;
  currency: string;
  /** 要和预留一起、在交给供应商之前落盘的命令（这次执行的绑定）。 */
  leadingCommands?: ReadonlyArray<Omit<RunCommand, "expectedRevision">>;
  /** 供应商受理之后、和「已受理」同一次落盘的收尾命令（计划记成已交、单镜 Run 记成进行中），按受理前那一刻的 Run 算。 */
  acceptedCommands?: (run: ProductionRun) => ReadonlyArray<Omit<RunCommand, "expectedRevision">>;
};

type ProviderDispatchInput = {
  run: ProductionRun;
  job: ProductionJob;
  idempotencyKey: string;
  /** `null` = 目录算不出价。绝不是 0 元。 */
  costCeiling: number | null;
};

type ProviderDispatchResult = {
  providerTaskId: string;
};

export type SubmissionOutboxDependencies = {
  repository: ProductionRunRepository;
  queuePermit?: ProviderQueuePermit;
  dispatch: (input: ProviderDispatchInput) => Promise<ProviderDispatchResult>;
  /** Optional Run-owned durable claim. Legacy callers without it retain their existing behavior. */
  intentLog?: ProductionRunIntentLog;
  /** Optional cross-process fencing lease. The durable claim carries its epoch. */
  lock?: ProductionRunLock;
  /** Reuse an already-held Run lock; prevents nested acquisition in one-shot orchestration. */
  lockLease?: ProductionRunLockLease;
  now?: () => string;
  /**
   * 派发准入闸：在这次尝试的**第一笔耐久写**（预算预留 / 提交意向）之前调用，拿到的是还没落盘的 Run 与 job。
   * 抛错 = 这一镜这次不提交：什么都没写，job 原样停在原状态，没有要释放或对账的东西。
   * 生产里由提交出口（`productionGenerationSubmission`）自己接上镜头认领闸（画布接手 / 删节点 / 急停），装配方换不掉。
   */
  beforeDispatch?: (input: ProviderDispatchInput) => void | Promise<void>;
  /** 同步复核即将交给 executeBatch 的那一版 Run，不得在复核与落盘之间让出执行权。 */
  assertDispatchSnapshot?: (input: Pick<ProviderDispatchInput, "run" | "job">) => void;
  /** Keep a paid reply in memory for fenced recovery only. */
  onFencedReceipt?: (receipt: PaidSubmissionReceipt) => void;
  /**
   * 存收据。返回的 promise 完成 = 已经落盘；文件被占着时它一直不完成，出口就一直等着，不往「结果未知」走。
   * `onSaved` 由实现方在写成的那一下同步调（出口借它当场记「已受理」）；没调的，出口在 promise 完成后补调。
   */
  persistAcceptance?: (receipt: PaidSubmissionReceipt, input: ProviderDispatchInput, onSaved: () => void) => void | Promise<unknown>;
  afterDispatch?: (result: ProviderDispatchResult, input: ProviderDispatchInput) => void | Promise<void>;
  /** Callers with a durable cross-call retry budget can keep retries there instead. */
  safeRetryLimit?: 0 | 1;
};

export type SubmissionOutboxResult = ProviderDispatchResult & {
  run: ProductionRun;
};

/**
 * 交的那一下没拿到受理号时，这次提交落在哪一档——**封闭的**五档，出口按档逐个落盘（加一档，每个 switch 都得表态，编译器拦）。
 * 判据全在 `outboundDispatchEvidence.ts`（证据 owner）；拿不出证据的一律 `unknown`：
 *   · `not_dispatched`：一个字节都没写出去——供应商那边什么都没发生；
 *   · `provider_busy`：明确并发占满且没有受理，保留原授权与预留；
 *   · `provider_rejected`：供应商当场明确拒绝、没有任务号——没受理；
 *   · `result_landing_failed`：供应商答了、结果就在回答里，Nomi 本机把它落地失败（落地门挂的正证据）——答过了、可能已扣，不是未知；
 *   · `unknown`：其余——可能已被收下、结果不明。
 */
export type SubmissionFailureOutcome = "provider_busy" | "not_dispatched" | "provider_rejected" | "result_landing_failed" | "unknown";

/** `anyAttemptMayHaveReached`：这一次之前有没有哪一次尝试可能已被收下——最不确定的那一次说了算（见 submitOnce）。 */
export function submissionFailureOutcome(error: unknown, anyAttemptMayHaveReached: boolean): SubmissionFailureOutcome {
  if (error instanceof SubmissionNotDispatchedError) return "not_dispatched";
  if (anyAttemptMayHaveReached) return "unknown";
  // 答过了先于「拒绝」判：落地失败那一刻供应商已经给了结果，取片时碰上的 4xx 不是对这次提交的拒绝。
  if (answeredSubmissionFailure(error)) return "result_landing_failed";
  if (rejectedForConcurrency(error)) return "provider_busy";
  if (providerExplicitlyRejected(error)) return "provider_rejected";
  return "unknown";
}

function requiredRun(repository: ProductionRunRepository, projectId: string, runId: string): ProductionRun {
  const run = repository.read(projectId, runId);
  if (!run) throw new Error(`Production run not found: ${runId}`);
  return run;
}

function requiredJob(run: ProductionRun, jobId: string): ProductionJob {
  const job = run.jobs.find((value) => value.jobId === jobId);
  if (!job) throw new Error(`Production job not found: ${jobId}`);
  return job;
}

function isRevisionConflict(error: unknown): boolean {
  return error instanceof ProductionRunRevisionConflictError
    || (error instanceof Error && error.name === "ProductionRunRevisionConflictError");
}

/** A job and its outstanding reservation move together. Keeping the receipt is not a new submission. */
export function markSubmissionUnconfirmed(
  repository: ProductionRunRepository, run: ProductionRun, job: ProductionJob, issuedAt: string,
  evidence: "interrupted" | "unconfirmed_script",
  /** 知道为什么不明时记下那句话（带码）：卡、分镜表、任务中心都从 Job 上读。 */
  reason?: string,
): ProductionRun {
  const { projectId, runId } = run;
  const reservationId = `${runId}:${job.jobId}:${job.attempt}`;
  const commands: Omit<RunCommand, "expectedRevision">[] = [];
  const script = evidence === "unconfirmed_script";
  if (script || job.status === "submit_intent_persisted" || job.status === "submitting") commands.push({
    commandId: `${reservationId}:submission-unknown`, type: "job.status", issuedAt,
    payload: { jobId: job.jobId, status: "submission_unknown", patch: script ? {
      scriptWritesAnswered: false, providerTaskId: "", errorCode: "script_writes_unconfirmed",
      errorMessage: new SubmissionReceiptUnknownError().message,
    } : reason ? { errorMessage: reason.slice(0, 512) } : {} },
  });
  if (repository.readBudgetLedger(projectId, runId).reservations[reservationId]?.status === "reserved") {
    commands.push({
      commandId: `${reservationId}:budget:mark-unsettled`, type: "budget.entry", issuedAt,
      payload: { entry: { billingEntryId: `${reservationId}:mark-unsettled`, kind: "mark_unsettled", reservationId, occurredAt: issuedAt } },
    });
  }
  if (!commands.length) return run;
  return repository.executeBatch(projectId, runId, run.revision, commands).at(-1)!.run;
}

/**
 * 「供应商当场明确拒绝了这次提交」——和「没写出去」同属**确定**态：对方亲口说了不收，没有任务号，
 * 所以预留 provider-safe 地释放、job 落确定的 `needs_attention`（errorCode `provider_rejected`），可以正常重来，
 * 不交给人去供应商核对（2026-10-05 用户拍板，F3）。判据只在 `outboundDispatchEvidence.providerExplicitlyRejected`。
 */
export function markProviderRejected(
  repository: ProductionRunRepository,
  run: ProductionRun,
  job: ProductionJob,
  reason: string,
  issuedAt: string,
): ProductionRun {
  const { projectId, runId } = run;
  const { jobId, attempt } = job;
  if (job.providerTaskId || !(job.status === "submitting" || job.status === "submit_intent_persisted"
    || (job.status === "authorized" && job.providerBusyCount !== undefined))) throw new SubmissionReconciliationRequiredError();
  const reservationId = `${runId}:${jobId}:${attempt}`;
  const errorCode = job.status === "authorized" && job.providerBusyCount === 0 ? "provider_not_reached" : "provider_rejected";
  const commands: Array<Omit<RunCommand, "expectedRevision">> = [{
    commandId: `${reservationId}:provider-rejected`,
    type: "job.status",
    payload: { jobId, status: "needs_attention", patch: { errorCode, errorMessage: reason.slice(0, 512) } },
    issuedAt,
  }];
  if (repository.readBudgetLedger(projectId, runId).reservations[reservationId]?.status === "reserved") {
    commands.push({
      commandId: `${reservationId}:budget:release-provider-rejected`,
      type: "budget.entry",
      payload: { entry: {
        billingEntryId: `${reservationId}:release-provider-rejected`,
        kind: "release",
        reservationId,
        providerSafe: true,
        occurredAt: issuedAt,
      } },
      issuedAt,
    });
  }
  return repository.executeBatch(projectId, runId, run.revision, commands).at(-1)!.run;
}

export function createSubmissionOutbox(deps: SubmissionOutboxDependencies) {
  const now = deps.now ?? (() => new Date().toISOString());
  const inflight = new Map();

  function jobCommand(
    request: SubmissionOutboxRequest,
    suffix: string,
    status: ProductionJob["status"],
    patch: Partial<ProductionJob> = {},
  ): ProductionRun {
    const run = requiredRun(deps.repository, request.projectId, request.runId);
    return deps.repository.execute(request.projectId, request.runId, {
      commandId: `${request.runId}:${request.jobId}:${requiredJob(run, request.jobId).attempt}:${suffix}`,
      expectedRevision: run.revision,
      type: "job.status",
      payload: { jobId: request.jobId, status, patch },
      issuedAt: now(),
    }).run;
  }

  function markSubmissionUnknown(request: SubmissionOutboxRequest, evidence: "interrupted" | "unconfirmed_script" = "interrupted", reason?: string): ProductionRun {
    const run = requiredRun(deps.repository, request.projectId, request.runId);
    return markSubmissionUnconfirmed(deps.repository, run, requiredJob(run, request.jobId), now(), evidence, reason);
  }

  /**
   * 「供应商答了、结果就在回答里，Nomi 本机把它落地失败」——确定态（2026-10-28，同步供应商：创建请求的回答就是结果）。
   * 与引擎 B 的取回失败同一状态 / 码（`needs_attention` + `output_retrieval_failed`）、同一记账：预留照旧 `reserved`
   * （答过了、可能已扣——不释放，也不挂成 `unsettled` 交人核对）。错误原话是落地错误自己的（第一个码就是真原因）。
   * job 上没有任务号：同步结果没有可再查的任务，`jobAwaitsRetrieval` 不成立、不给「重新取回」；这一镜落「失败」，可以再点。
   */
  function markResultLandingFailed(
    request: SubmissionOutboxRequest,
    reason: string,
    options?: { clearUnqueryableTaskId?: boolean; scriptWritesAnswered?: boolean },
  ): ProductionRun {
    let run = requiredRun(deps.repository, request.projectId, request.runId);
    const job = requiredJob(run, request.jobId);
    if (job.status === "submitting" || job.status === "submit_intent_persisted" || job.status === "provider_accepted") {
      run = jobCommand(request, "result-landing-failed", "needs_attention", {
        errorCode: OUTPUT_RETRIEVAL_FAILED,
        // The encoded local explanation includes a structured marker. Slicing that marker
        // breaks both the error card and old-project recovery for e.g. Chinese.
        errorMessage: options?.scriptWritesAnswered ? reason : reason.slice(0, 512),
        ...(options?.clearUnqueryableTaskId ? { providerTaskId: "" } : {}),
        ...(options?.scriptWritesAnswered ? { scriptWritesAnswered: true } : {}),
      });
    }
    return run;
  }

  /**
   * 「这次提交**一个字节都没写出去**」——确定态，不是未知态。
   *
   * 与 `markSubmissionUnknown` 的区别就是这条轴上的全部意义：unknown 说的是
   * 「供应商可能已经收下并开始扣费」，所以它把预留改成 `unsettled`（钱悬着）、
   * 把这一镜交给人工对账；而这里说的是「供应商那边什么都没发生」，
   * 所以预留可以 **provider-safe 地释放**（钱一分没花），job 落在 `needs_attention`
   * 这个**确定**的失败态上——它可以被正常重试路径重新授权，不需要任何人去供应商核对。
   *
   * 判据不在这里：它由 `outboundDispatchEvidence.ts` 一个人答，而且拿不出证据就算 unknown。
   */
  function markNotDispatched(request: SubmissionOutboxRequest, reason: string): ProductionRun {
    const run = requiredRun(deps.repository, request.projectId, request.runId);
    const job = requiredJob(run, request.jobId);
    const reservationId = `${request.runId}:${request.jobId}:${job.attempt}`;
    // 状态和放预留一次落盘：分两次写，第一次撞上占用就会断在中间，留下一笔永远占着的预留。
    const issuedAt = now();
    const commands: Array<Omit<RunCommand, "expectedRevision">> = [];
    if (job.status === "submitting" || job.status === "submit_intent_persisted") {
      commands.push({
        commandId: `${reservationId}:not-dispatched`,
        type: "job.status",
        payload: { jobId: request.jobId, status: "needs_attention", patch: { errorCode: "provider_not_reached", errorMessage: reason } },
        issuedAt,
      });
    }
    if (deps.repository.readBudgetLedger(request.projectId, request.runId).reservations[reservationId]?.status === "reserved") {
      commands.push({
        commandId: `${reservationId}:budget:release-not-dispatched`,
        type: "budget.entry",
        payload: { entry: {
          billingEntryId: `${reservationId}:release-not-dispatched`,
          kind: "release",
          reservationId,
          providerSafe: true,
          occurredAt: issuedAt,
        } },
        issuedAt,
      });
    }
    return commands.length ? deps.repository.executeBatch(request.projectId, request.runId, run.revision, commands).at(-1)!.run : run;
  }

  /** 发之前的那几笔账写不下去：能记就记成「没发出去」，记不下也照样这么说（此时一个字节都没交给网络）。 */
  function beforeSend<T>(request: SubmissionOutboxRequest, write: () => T): T {
    try {
      return write();
    } catch (error) {
      if (!isSharingViolation(error)) throw error;
      try {
        markNotDispatched(request, (error as Error).message);
      } catch (ledgerError) {
        if (!isSharingViolation(ledgerError)) throw ledgerError;
      }
      throw notSentIfOccupied(error);
    }
  }

  async function submitOnce(
    request: SubmissionOutboxRequest,
    fencingEpoch = 0,
    assertOwned: () => void = () => undefined,
  ): Promise<SubmissionOutboxResult> {
    let run = requiredRun(deps.repository, request.projectId, request.runId);
    const job = requiredJob(run, request.jobId);
    if (job.status === "provider_accepted" && job.providerTaskId) {
      return { providerTaskId: job.providerTaskId, run };
    }
    if (["submission_unknown", "reconciling", "needs_attention", "cancel_requested"].includes(job.status)) {
      throw new SubmissionReconciliationRequiredError();
    }
    if (job.status === "submitting" || job.status === "submit_intent_persisted") {
      markSubmissionUnknown(request);
      throw new SubmissionReconciliationRequiredError();
    }
    if (job.status !== "authorized" || job.providerTaskId) {
      throw new Error(`Production job cannot be submitted from status: ${job.status}`);
    }

    // One reservation and provider key per approval. Each proven refusal closes one local delivery.
    const reservationId = `${request.runId}:${request.jobId}:${job.attempt}`;
    const intentKey = job.providerBusyCount ? `${reservationId}:busy:${job.providerBusyCount}` : reservationId;
    const committedIntent = deps.intentLog?.list().find((intent) => intent.key === intentKey && intent.status === "committed");
    if (committedIntent) {
      markSubmissionUnknown(request);
      throw new SubmissionReconciliationRequiredError();
    }

    const approval = deps.repository.readApprovals(request.projectId, request.runId)
      .find((value) => value.approvalId === request.approvalId);
    if (!approval) throw new SubmissionAuthorizationError("approval-not-found");
    const authorization = authorizeSubmission({
      approval,
      job,
      policy: run.policy,
      now: now(),
      planHash: request.planHash,
      originHost: run.origin.host,
      estimatedCost: request.costCeiling,
      currency: request.currency,
      runId: request.runId,
    });
    if (!authorization.ok) throw new SubmissionAuthorizationError(authorization.reason);
    // 2026-09-21：`costCeiling === null`（目录算不出价）不再是拒绝的理由。它当初存在是因为
    // 账本只收金额，未知只能落成 0 —— 那才是真正要防的事。现在预留自己带「未知」这一档
    // （`amount: null`），于是「不当 0」和「能生成」同时成立，这道拒绝没有剩余的合法用途。
    // 已知价那条硬上限由 `authorizeSubmission` + 账本 reserve 原样守着。

    // 准入闸排在**第一笔耐久写之前**：它看到的是这一镜还没被写成「提交中」的真实状态，一拒就什么都没写。
    // 以前它排在 submit_intent_persisted 之后，看到的永远是「制作已经在提交」（认领判据里的 in_flight），
    // 于是从来拒不了：急停之后同一轮里剩下的镜照样派发扣费（2026-09-29 #921 真额度验收）。
    await deps.beforeDispatch?.({ run, job, idempotencyKey: reservationId, costCeiling: request.costCeiling });

    // 预留 → 提交意向 → 提交中：三条命令、同样的命令号、同样的先后，**一次落盘**（发动机收敛第一刀第 3 步的性能尾巴；
    // 以前是三次完整落盘）。顺序与崩溃语义不变：这一批要么整体在盘上、要么整体不在，都发生在交给供应商之前。
    const commandPrefix = intentKey;
    // 准入闸是异步的：落这一批之前重读一次（别的写手可能刚落了一条，修订号以盘上为准）。
    run = requiredRun(deps.repository, request.projectId, request.runId);
    const current = requiredJob(run, request.jobId);
    const ledger = deps.repository.readBudgetLedger(request.projectId, request.runId);
    if (current.status !== "authorized" || current.providerTaskId || current.attempt !== job.attempt || current.providerBusyCount !== job.providerBusyCount) {
      throw new SubmissionReconciliationRequiredError();
    }
    deps.assertDispatchSnapshot?.({ run, job: current });
    if (ledger.reservations[reservationId]?.status === "released") {
      throw new SubmissionAuthorizationError("reservation-released");
    }
    const issuedAt = now();
    const preDispatch: Array<Omit<RunCommand, "expectedRevision">> = [...(request.leadingCommands ?? [])];
    if (!ledger.reservations[reservationId]) {
      preDispatch.push({ commandId: `${commandPrefix}:budget:reserve`, type: "budget.entry", issuedAt, payload: { entry: {
        billingEntryId: `${reservationId}:reserve`,
        kind: "reserve",
        reservationId,
        jobId: request.jobId,
        amount: request.costCeiling,
        occurredAt: issuedAt,
      } } });
    }
    if (current.status === "authorized") {
      preDispatch.push({ commandId: `${commandPrefix}:submit-intent`, type: "job.status", issuedAt, payload: { jobId: request.jobId, status: "submit_intent_persisted", patch: {} } });
    }
    preDispatch.push({ commandId: `${commandPrefix}:submitting`, type: "job.status", issuedAt, payload: { jobId: request.jobId, status: "submitting", patch: {} } });
    assertOwned();
    run = beforeSend(request, () => deps.repository.executeBatch(request.projectId, request.runId, run.revision, preDispatch).at(-1)!.run);
    let acceptedId: string | undefined;
    function recordAcceptance(taskId: string): void {
      if (acceptedId === taskId) {
        assertOwned();
        const current = requiredRun(deps.repository, request.projectId, request.runId);
        if (requiredJob(current, request.jobId).status === "provider_accepted") run = current;
        return;
      }
      if (acceptedId || !taskId.trim()) throw new Error("Conflicting submission receipt");
      for (let attempt = 0; attempt < 2; attempt += 1) {
        assertOwned();
        const accepting = requiredRun(deps.repository, request.projectId, request.runId);
        const acceptingJob = requiredJob(accepting, request.jobId);
        if (acceptingJob.status === "provider_accepted") {
          if (acceptingJob.providerTaskId && acceptingJob.providerTaskId !== taskId) {
            throw new Error("Conflicting submission receipt");
          }
          if (acceptingJob.providerTaskId === taskId) {
            const trailing = request.acceptedCommands?.(accepting) ?? [];
            if (trailing.length > 0) {
              try {
                run = deps.repository.executeBatch(request.projectId, request.runId, accepting.revision, trailing).at(-1)!.run;
              } catch (error) {
                if (attempt === 0 && isRevisionConflict(error)) continue;
                throw error;
              }
            } else {
              run = accepting;
            }
            acceptedId = taskId;
            return;
          }
        }
        try {
          // 已受理 + 收尾一次落盘（发动机收敛第一刀第 3 步的性能尾巴：受理之后原来是三次整份落盘）。
          const accepted = deps.repository.executeBatch(request.projectId, request.runId, accepting.revision, [{
            commandId: `${request.runId}:${request.jobId}:${acceptingJob.attempt}:provider-accepted`,
            type: "job.status",
            payload: { jobId: request.jobId, status: "provider_accepted", patch: { providerTaskId: taskId } },
            issuedAt: now(),
          }, ...(request.acceptedCommands?.(accepting) ?? [])]);
          run = accepted.at(-1)!.run;
          acceptedId = taskId;
          return;
        } catch (error) {
          if (attempt === 0 && isRevisionConflict(error)) continue;
          throw error;
        }
      }
    }
    const dispatchInput: ProviderDispatchInput = {
      run,
      job: requiredJob(run, request.jobId),
      idempotencyKey: reservationId,
      costCeiling: request.costCeiling,
    };

    const submitIntent = beforeSend(request, () => deps.intentLog?.prepare({
      runId: request.runId,
      kind: "provider.submit",
      key: intentKey,
      payload: {
        projectId: request.projectId,
        runId: request.runId,
        jobId: request.jobId,
        attempt: dispatchInput.job.attempt,
        provider: dispatchInput.job.provider,
        model: dispatchInput.job.model,
        idempotencyKey: dispatchInput.idempotencyKey,
      },
      fencingEpoch,
    }));
    if (submitIntent) beforeSend(request, () => deps.intentLog!.commit(submitIntent.intentId, { fencingEpoch }));

    return observeGenerationSubmission(async () => {
      let durableId: string | undefined;
      let canQuery = false;
      let saving: Promise<void> | undefined;
      // 供应商那一路回话时当场开始存；派发结束（成败都算）先等它存完，再往下判这次提交落在哪一档。
      const dispatch = async () => {
        try {
          return await withPaidReceiptWriter((receipt) => {
            if (saving || !deps.persistAcceptance) return;
            try {
              assertOwned();
            } catch (error) {
              deps.onFencedReceipt?.(receipt);
              throw error;
            }
            const accept = () => {
              durableId = receipt.taskId;
              canQuery = Boolean(receipt.source === "script" ? receiptQueryMapping(receipt) : receipt.remoteTaskId);
              recordAcceptance(durableId);
            };
            saving = Promise.resolve(deps.persistAcceptance(receipt, dispatchInput, accept)).then(accept);
            saving.catch(() => undefined); // 由下面的 await 如实抛出
          }, () => deps.dispatch(dispatchInput));
        } finally {
          await saving;
        }
      };

      let response: ProviderDispatchResult;
      try {
        try {
          assertOwned();
          response = await dispatch();
        } catch (error) {
          if (durableId || !(error instanceof SubmissionNotDispatchedError) || error.reason !== "connect_failed" || deps.safeRetryLimit === 0) throw error;
          assertOwned();
          // A lease can remain valid after cancellation. Re-read the same attempt before
          // reconnecting. Preserve the known pre-send failure to release its reservation.
          const latest = requiredRun(deps.repository, request.projectId, request.runId);
          const pending = requiredJob(latest, request.jobId);
          if (pending.attempt !== job.attempt || pending.providerTaskId || pending.providerBusyCount !== job.providerBusyCount) {
            throw new SubmissionReconciliationRequiredError();
          }
          if (isStoppedRunStatus(latest.status) || pending.status !== "submitting") throw error;
          response = await dispatch();
        }
        if (durableId) response = { ...response, providerTaskId: durableId };
        if (!response.providerTaskId.trim()) throw new Error("Provider returned an empty task id");
        assertOwned();
        await deps.afterDispatch?.(response, dispatchInput);
        recordAcceptance(response.providerTaskId);
        return { ...response, run };
      } catch (error) {
        assertOwned();
        // A superseded attempt cannot settle or release the new attempt.
        if (error instanceof SubmissionReconciliationRequiredError) throw error;
        const outcome = submissionFailureOutcome(error, false);
        // 同步供应商先落盘受理收据（防崩溃/网络中断时重复下单）后，若同一份回话再取一次结果一样（坏图、脚本停不下来），
        // 不能因已有 durableId 吞错并返回 queued；暂时性下载中断仍走下方 durableId 恢复路，保住零重扣。
        // 有独立查询途径的留着。脚本即使没留下收据，也可能已经拿到全部回话。
        const evidence = outcome === "result_landing_failed" ? "answered"
          : canQuery ? "queryable" : durableId ? "answered" : "unconfirmed";
        const replies = error instanceof CustomCallScriptError ? error.writeReplies : "none";
        if (durableId && !canQuery && replies === "incomplete") {
          markSubmissionUnknown(request, "unconfirmed_script");
          throw new SubmissionReceiptUnknownError();
        }
        const definitive = definitiveAnsweredFailure(error, evidence);
        // 坏图抛原错误（它带着阶段码），停不下来抛带码的那一个。
        const surfaced = definitive instanceof AnsweredScriptStall || (definitive && outcome !== "result_landing_failed") ? definitive : error;
        const message = surfaced instanceof Error ? surfaced.message : String(surfaced);
        if (!definitive) {
          if (durableId) {
            recordAcceptance(durableId);
            return { providerTaskId: durableId, run };
          }
          const recovered = requiredRun(deps.repository, request.projectId, request.runId);
          const recoveredJob = requiredJob(recovered, request.jobId);
          if (recoveredJob.status === "provider_accepted" && recoveredJob.providerTaskId) {
            return { providerTaskId: recoveredJob.providerTaskId, run: recovered };
          }
        }
        // 按封闭的结局逐档落盘（`submissionFailureOutcome`）。确定的三档原样抛回原错误（渲染层读它自己的码）；
        // 只有拿不出证据的那一档才交人核对。历史：能证明没写出去的失败以前也被 catch-all 记成「可能已受理」，一次根本没发生过的
        // 提交把这一镜冻在人工对账里（2026-09-18）；供应商答了、本机落地失败也曾掉进同一个兜底（2026-10-28 pb07）。
        const settled = definitive
          ? "result_landing_failed" as const
          : outcome === "provider_busy" && !isActiveProviderQueuePermit(deps.queuePermit)
            ? "provider_rejected" as const
            : outcome;
        switch (settled) {
          case "not_dispatched":
            markNotDispatched(request, message);
            throw error;
          case "provider_busy": {
            const providerBusyCount = (job.providerBusyCount ?? 0) + 1;
            jobCommand(request, `provider-busy:${providerBusyCount}`, "authorized", { providerBusyCount });
            throw new ProviderBusyError(message, { retryAfterMs: providerBusyRetryAfterMs(error) });
          }
          case "provider_rejected":
            run = requiredRun(deps.repository, request.projectId, request.runId);
            markProviderRejected(deps.repository, run, requiredJob(run, request.jobId), message, now());
            throw error;
          case "result_landing_failed":
            markResultLandingFailed(request, message, {
              clearUnqueryableTaskId: Boolean(durableId && !canQuery),
              scriptWritesAnswered: definitive instanceof AnsweredScriptStall && replies === "complete",
            });
            throw surfaced;
          case "unknown":
            markSubmissionUnknown(request, "interrupted", matchNomiErrorCode(message) === "submission-unknown" ? message : undefined);
            throw new SubmissionReceiptUnknownError(error instanceof Error ? error.message : undefined);
          default: {
            // 编译期穷举：新加一档不在上面处理，typecheck 就红。运行期走不到；万一走到，按最不确定的「结果未知」落（不释放、不放行）。
            const unhandled: never = settled;
            markSubmissionUnknown(request);
            throw new SubmissionReceiptUnknownError(`${message} (unhandled submission outcome: ${String(unhandled)})`);
          }
        }
      }
    }, { taskIdOf: (result) => result.providerTaskId, taskMode: job.taskKind });
  }

  function submit(request: SubmissionOutboxRequest): Promise<SubmissionOutboxResult> {
    const key = `${request.projectId}:${request.runId}:${request.jobId}`;
    // 交的整段（落「提交中」→ 派发 → 受理 / 未知）登记在本宿主仓库上：恢复门凭它不把同一宿主手上还在交的这一笔判成结果未知。
    const execute = () => deps.repository.trackSubmission(request.projectId, request.runId, async () => deps.lockLease
      ? (deps.lock?.assertOwned(deps.lockLease), submitOnce(request, deps.lockLease.fencingEpoch, () => deps.lock?.assertOwned(deps.lockLease!)))
      : deps.lock
        ? deps.lock.withLock((lease) => submitOnce(request, lease.fencingEpoch, () => deps.lock!.assertOwned(lease)))
        : submitOnce(request));
    return dedupeSubmission(inflight, key, execute, { ttlMs: 0 });
  }

  return { submit };
}
