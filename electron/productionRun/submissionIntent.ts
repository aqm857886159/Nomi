import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fsyncDirectoryIfDurable } from "../durability";
import { isJsonRecord } from "../jsonUtils";
import { readJsonFile, renameSyncWithRetry, renameWithRetry, writeJsonFileAtomic } from "../jsonFile";
import { logWarn } from "../logging/logger";
import { getSettingsRoot } from "../settings/settingsRoot";
import { createProductionRunRepository } from "./productionRunRepository";
import { createProductionRunLock, inspectProductionRunLockFile } from "./productionRunLock";
import { productionRunPaths, productionRunsRoot } from "./productionRunPaths";
import { createProductionRunRuntimeEnvelope } from "./productionRunRuntimeEnvelope";
import { createRunOwnedGenerationSubmission } from "./generationSubmission";
import { APP_EXECUTIONS_PROJECT_ID, assertPendingSpendIdentity, projectAppPendingSpendConfirm } from "./productionPendingSpend";
import { bindIdempotencyKey } from "../shared/generationIdempotencyKey";
import type { RunTaskFn } from "../capabilityCore/core";
import { SubmissionNotDispatchedError } from "./submissionOutbox";
import { observeSubmissionHandoffs } from "../outboundDispatchEvidence";
import { endedBeforeAcceptance, submissionActions, type SubmissionActionProjection } from "../shared/productionSubmissionActions";
import { PRODUCTION_RUN_SCHEMA_VERSION, type ProductionJob, type ProductionRun, type RunCommand } from "./productionRunTypes";

export class SubmissionDeclinedError extends Error {}
export type AppSpendSource = { kind: "browser"; subject: string; projectId?: string } | { kind: "certification" }
  /** 主窗口里他亲手点的写字：画布文本、改写、起草脚本。那一下点击就是同意，不另弹卡。 */
  | { kind: "text" }
  /** 接入模型时读文档写说明卡：跟着「接入」那一下走，不另弹卡。回答留在账上，重启后接着用，不再叫一次。 */
  | { kind: "adapter-compile" }
  /** 主窗口里他亲手点的查参考、贴链接：那一下点击就是同意，不另弹卡。 */
  | { kind: "connector" }
  /** 试跑请求脚本里会计费的第几单。第一单就是那一下「测试运行」批的，之后每一单都要问。 */
  | { kind: "script-trial"; nth: number }
  /** 拆一条片子里的一单（读一镜，或转写）：同意的是开拆那一下摆出来的一整批（`BatchAgreement`），逐单对得上才发。 */
  | { kind: "deconstruct"; line: string };
/** 回答留在账上的几种：读说明和拆片子，断了重来要接着用，不再花一次钱。别的来源只留结局，不留他的内容。 */
const keepsAnswer = (source: AppSpendSource | undefined) => !source || source.kind === "adapter-compile" || source.kind === "deconstruct";
export type AppSpendRequest = { vendor: string; model: string; kind: string; prompt: string; params: Record<string, unknown>; spendDecidedBy?: string;
  /** The order before this one has an uncertain outcome. Frozen here so the confirmation wording and every retry read one fact. */
  priorOutcomeUnknown?: boolean;
  /** A safe retry is still the same explicit order, including after a declined or closed card. */
  explicitNew?: true; source?: AppSpendSource };
type Result = { id?: string; status?: string; assets?: unknown[]; raw?: unknown; error?: string };

/** Why a record cannot carry another claim in place. Any value means: a plain call stays closed, an explicit new order moves the record aside. */
export type SubmissionRecordDamage =
  | "journal_unreadable" | "journal_missing" | "journal_shape" | "journal_behind" | "snapshot_unreadable"
  | "receipt_unreadable" | "receipt_missing" | "ledger_unreadable" | "record_missing"
  /** Not damage in this record: an earlier one was moved aside and no new order exists yet. */
  | "awaiting_new_order";

export type SubmissionIntentReceipt = SubmissionActionProjection & {
  intentId: string; operationId: string; attemptId: string; taskId?: string; request?: AppSpendRequest; result?: Result;
  acceptance?: import("./paidSubmissionReceipt").PaidSubmissionReceipt;
  errorCode?: string; errorMessage?: string; recordDamage?: SubmissionRecordDamage;
};

const digest = (value: unknown) => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const UNREADABLE_ATTEMPT_PREFIX = "unreadable-r";

/** The one decision on who may allocate an order. Callers that only want to observe and the claim itself both ask here.
 * A synthetic id stands in for attempts Nomi can no longer read, so any id the caller still holds reaches the human
 * confirmation: at worst one more card, never one more order. */
function admission(previousReceipt: SubmissionIntentReceipt | null, newAttemptOf?: string) {
  const previous = previousReceipt?.attemptId;
  const explicitNew = !!newAttemptOf && (!previous || previous === newAttemptOf || previous.startsWith(UNREADABLE_ATTEMPT_PREFIX));
  const retry = !newAttemptOf && !!previousReceipt?.allowedActions.includes("retry");
  if (previous && !explicitNew && !retry) return { owned: false as const, receipt: previousReceipt! };
  return { owned: true as const, explicitNew, retry };
}

function namesIn(dir: string): string[] {
  try { return fs.readdirSync(dir); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return [];
    throw error;
  }
}

/** Same envelope the repository writes. Its own check is private, and a read here must not repair or rewrite anything. */
function parseSnapshot(bytes: string): { snapshotCursor: number } | null {
  try {
    const raw = JSON.parse(bytes);
    const value = { schemaVersion: raw.schemaVersion, snapshotCursor: raw.snapshotCursor, run: raw.run };
    return raw.schemaVersion === PRODUCTION_RUN_SCHEMA_VERSION && raw.checksum === digest(value) ? raw : null;
  } catch { return null; }
}

/** App-scoped callers use the same Run journal, jobs, submission outbox and receipt as project generation.
 * The short claim lease owns only identity allocation. Network waits never hold it; an existing job is
 * observation-only even if the owner died before dispatch. No timeout or request change reallocates it.
 *
 * A record that cannot be read is neither proof that no order exists nor permission to send, and the
 * identity is a fixed path, so one broken record must not lock it forever. The way out is one human-confirmed
 * new order that moves the whole record aside untouched. What must outlive that move (the lease, the moved
 * records, the fact that an order was ever issued) lives beside the Run directory, never inside it.
 */
export function createSubmissionIntent(input: { root: string; scope: readonly string[]; operationId?: string; networkTransport?: "app-fetch" }) {
  const projectId = APP_EXECUTIONS_PROJECT_ID;
  const intentId = input.operationId ?? `intent-${digest(input.scope)}`;
  const repository = createProductionRunRepository({ projectDirResolver: (id) => id === projectId ? input.root : null });
  const claimDir = path.join(input.root, ".nomi", "intent-claims", intentId);
  const claims = { lock: path.join(claimDir, "claim.lock"), epoch: path.join(claimDir, "claim.lock.epoch"),
    issued: path.join(claimDir, "issued.json"), quarantine: path.join(claimDir, "quarantine") };
  // issued.json already survives a lost Run. It points at the latest attempt, never at a permission.
  // Old markers have no operationId and their entire history lives under intentId.
  function issuedOperation(): string | undefined {
    let marker: unknown;
    try { marker = readJsonFile(claims.issued); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") return undefined;
      throw error;
    }
    if (!isJsonRecord(marker) || marker.schemaVersion !== 1) throw new Error("Invalid intent marker");
    const id = marker.operationId ?? intentId;
    if (typeof id !== "string" || (id !== intentId && !id.startsWith(`${intentId}-attempt-`))) throw new Error("Invalid attempt identity");
    return id;
  }
  const latestId = () => issuedOperation() ?? intentId;
  const pathsOf = (id: string) => productionRunPaths(input.root, id);
  function operationFor(attemptId?: string) {
    if (!attemptId) return latestId();
    if (attemptId === "attempt-1") return intentId;
    const id = `${intentId}-${attemptId}`;
    return fs.existsSync(pathsOf(id).dir) ? id : intentId;
  }
  const envelopeFor = (runId: string, jobId: string) => createProductionRunRuntimeEnvelope({ filePath: path.join(pathsOf(runId).jobsDir, jobId, "runtime.json") });
  const jobDirectories = (runId: string) => namesIn(pathsOf(runId).jobsDir).filter((name) => name.startsWith("attempt-"));
  const setAsideCount = () => Math.max(0, ...namesIn(claims.quarantine).map((name) => Number(/^r(\d+)$/.exec(name)?.[1] ?? 0)));

  /** One record judged whole. Writers go job row, then job directory and approval; journal, then snapshot.
   * A lock-free reader goes the other way round, so what it sees last can only be newer than what it saw first. */
  function readRecord(runId: string): { run: ProductionRun | null; damage?: SubmissionRecordDamage } {
    const paths = pathsOf(runId);
    let approvalIds: string[] | null;
    try { approvalIds = repository.readApprovals(projectId, runId).map((row) => row.approvalId); } catch { approvalIds = null; }
    const directories = jobDirectories(runId);
    let snapshotBytes: string | null;
    try { snapshotBytes = fs.readFileSync(paths.snapshot, "utf8"); } catch { snapshotBytes = null; }
    let run: ProductionRun | null;
    try { run = repository.read(projectId, runId); } catch { return { run: null, damage: "journal_unreadable" }; }
    if (!run) return { run: null };
    if (!Array.isArray(run.jobs)) return { run: null, damage: "journal_shape" };
    const events = repository.readEvents(projectId, runId);
    if (!events.length) return { run, damage: "journal_missing" };
    if (run.schemaVersion !== PRODUCTION_RUN_SCHEMA_VERSION || events.some((event) => event.schemaVersion !== PRODUCTION_RUN_SCHEMA_VERSION)) return { run, damage: "journal_shape" };
    const snapshot = snapshotBytes === null ? null : parseSnapshot(snapshotBytes);
    if (snapshotBytes !== null && !snapshot) return { run, damage: "snapshot_unreadable" };
    const known = new Set(run.jobs.map((job) => job.jobId));
    if ((snapshot && snapshot.snapshotCursor > events.at(-1)!.cursor) || directories.some((name) => !known.has(name)) || approvalIds?.some((id) => !known.has(id))) {
      return { run, damage: "journal_behind" };
    }
    if (!approvalIds) return { run, damage: "ledger_unreadable" };
    try { repository.readBudgetLedger(projectId, runId); } catch { return { run, damage: "ledger_unreadable" }; }
    return { run };
  }

  function receipt(runId: string, job: ProductionJob, recordDamage?: SubmissionRecordDamage): SubmissionIntentReceipt {
    let envelope: ReturnType<ReturnType<typeof envelopeFor>["read"]> = null;
    let damage = recordDamage;
    try { envelope = envelopeFor(runId, job.jobId).read(); } catch { damage ??= "receipt_unreadable"; }
    // The only moment a job has no receipt yet is the crash window right after it was allocated.
    if (!envelope && job.status !== "authorized" && job.status !== "authorization_required") damage ??= "receipt_missing";
    const result = (envelope?.lastPoll?.raw ?? (envelope?.rawReceipt as { result?: Result } | undefined)?.result) as Result | undefined;
    const providerTaskId = job.providerTaskId ?? envelope?.providerTaskId;
    const actions: SubmissionActionProjection = damage ? submissionActions({ status: "submission_unknown" })
      : submissionActions({ ...job, providerTaskId, materialized: envelope?.state === "materialized" });
    return {
      intentId, operationId: runId, attemptId: job.jobId,
      ...actions,
      ...(providerTaskId ? { taskId: providerTaskId } : {}),
      request: envelope?.request as AppSpendRequest | undefined,
      acceptance: envelope?.acceptance, result: result ?? (envelope?.acceptance ? { id: providerTaskId, status: "queued", assets: [] } : undefined), errorCode: job.errorCode, errorMessage: job.errorMessage,
      ...(damage ? { recordDamage: damage } : {}),
    };
  }
  function unreadableReceipt(recordDamage: SubmissionRecordDamage): SubmissionIntentReceipt {
    let moved = 0;
    try { moved = setAsideCount(); } catch { /* the id only has to be stable enough to refer back to */ }
    return { intentId, operationId: intentId, attemptId: `${UNREADABLE_ATTEMPT_PREFIX}${moved}`, ...submissionActions({ status: "submission_unknown" }), recordDamage };
  }
  /** Null = nothing here yet. Never throws: a record that cannot be read still answers. */
  function inspect(attemptId: string | undefined, underLease: boolean): SubmissionIntentReceipt | null {
    try {
      const runId = operationFor(attemptId);
      const paths = pathsOf(runId);
      const { run, damage } = readRecord(runId);
      const job = (attemptId ? run?.jobs.find((row) => row.jobId === attemptId) : undefined) ?? run?.jobs.at(-1);
      if (job) return receipt(runId, job, damage);
      // Someone is allocating right now: only the claim, which waits for them, may judge this.
      if (!underLease && inspectProductionRunLockFile(claims.lock, "lease") === "held") return null;
      if (damage) return unreadableReceipt(damage);
      if (setAsideCount() > 0) return unreadableReceipt("awaiting_new_order");
      const residue = [paths.commands, paths.approvals, paths.budgetLedger, paths.intents].some((file) => fs.existsSync(file) && fs.statSync(file).size > 0)
        || jobDirectories(runId).length > 0;
      return residue || issuedOperation() ? unreadableReceipt("record_missing") : null;
    } catch { return unreadableReceipt("journal_unreadable"); }
  }
  function read(attemptId?: string) { return inspect(attemptId, false); }
  /** After a dispatch there was a record, so an absent one is news, not an empty state. */
  function current(attemptId?: string) { return read(attemptId) ?? unreadableReceipt("record_missing"); }
  /** The order this call can only observe, or null when the claim has to decide. Lets callers answer before validating anything. */
  function observation(newAttemptOf?: string) {
    const admitted = admission(read(), newAttemptOf);
    return admitted.owned ? null : admitted.receipt;
  }

  /** A dead lock file guards no writer and says nothing about any order, so it may be replaced. It stays beside the lock for diagnosis. */
  function replaceDeadLockFiles(files: ReadonlyArray<{ file: string; kind: "lease" | "epoch" }>) {
    const dead = files.filter(({ file, kind }) => inspectProductionRunLockFile(file, kind) === "dead");
    for (const { file } of dead) renameSyncWithRetry(file, `${file}.corrupt.${crypto.randomUUID()}`);
    return dead.length > 0;
  }
  function acquireClaim() {
    const lock = createProductionRunLock({ filePath: claims.lock, epochPath: claims.epoch });
    try { return { lock, lease: lock.acquire() }; }
    catch (error) {
      if (!replaceDeadLockFiles([{ file: claims.lock, kind: "lease" }, { file: claims.epoch, kind: "epoch" }])) throw error;
      return { lock, lease: lock.acquire() };
    }
  }

  /** An explicit new order may move the record, so it judges and moves with the repository's own lock held: no writer
   * is mid-append meanwhile, and a half-written line cannot pass for damage. Null when no writer could be there. */
  function quietWriters(paths: ReturnType<typeof pathsOf>) {
    if (!fs.statSync(paths.dir, { throwIfNoEntry: false })?.isDirectory()) return null;
    const writers = createProductionRunLock({ filePath: paths.repositoryLock, epochPath: paths.repositoryLockEpoch, durability: "ephemeral" });
    const lease = writers.acquire();
    let held = true;
    return { release() { if (held) { held = false; writers.release(lease); } }, moved() { held = false; } };
  }

  /** Atomic: the record is either all here or all in `quarantine`. Nothing in it is rewritten or deleted. */
  function setAside(paths: ReturnType<typeof pathsOf>, quiet: ReturnType<typeof quietWriters>) {
    const target = path.join(claims.quarantine, `r${setAsideCount() + 1}`);
    fs.mkdirSync(claims.quarantine, { recursive: true });
    if (fs.existsSync(paths.dir)) {
      renameSyncWithRetry(paths.dir, target);
      quiet?.moved();
      // Our own lease came along; everything else in the moved record stays byte for byte.
      if (quiet) fs.rmSync(path.join(target, path.basename(paths.repositoryLock)), { force: true });
      fsyncDirectoryIfDurable(path.dirname(paths.dir));
    } else {
      fs.mkdirSync(target);
    }
    fsyncDirectoryIfDurable(claims.quarantine);
  }

  function claim(request: AppSpendRequest, newAttemptOf?: string) {
    const { lock, lease } = acquireClaim();
    let quiet: ReturnType<typeof quietWriters> = null;
    try {
      const paths = pathsOf(latestId());
      replaceDeadLockFiles([{ file: paths.repositoryLock, kind: "lease" }]);
      if (newAttemptOf) quiet = quietWriters(paths);
      const previousReceipt = inspect(undefined, true);
      const admitted = admission(previousReceipt, newAttemptOf);
      if (!admitted.owned) return admitted;
      if (input.operationId && previousReceipt) return { owned: false as const, receipt: previousReceipt };
      const { explicitNew, retry } = admitted;
      const damage = previousReceipt?.recordDamage;
      if (explicitNew && (!previousReceipt || (damage && damage !== "awaiting_new_order"))) setAside(paths, quiet);
      // The repository takes this same lock for every write below.
      quiet?.release();
      const priorRequest = previousReceipt?.request;
      const priorOutcomeUnknown = retry ? !!priorRequest?.priorOutcomeUnknown
        : explicitNew && (!previousReceipt || !!damage || previousReceipt.accepted === "unknown" || (endedBeforeAcceptance(previousReceipt) && !!priorRequest?.priorOutcomeUnknown));
      if (explicitNew || (retry && priorRequest?.explicitNew)) request = { ...request, explicitNew: true, spendDecidedBy: "user" };
      // The mode is read at every attempt. A retry skips the person only when full-auto held at both ends,
      // so neither turning full-auto off nor turning it on after a human decision slips past the card.
      if (retry) request = { ...request, spendDecidedBy: request.spendDecidedBy === "policy:full_auto" && priorRequest?.spendDecidedBy === "policy:full_auto" ? "policy:full_auto" : "user" };
      if (priorOutcomeUnknown) request = { ...request, priorOutcomeUnknown: true };
      const moved = setAsideCount();
      const previousNumber = Number(previousReceipt?.attemptId.split("-").at(-1)) || 0;
      // A crash before publication can leave an incomplete draft. Its id is spent forever.
      // Only the atomically published operation can be approved. Never adopt an orphan's payload.
      let number = damage ? 1 : previousNumber + 1;
      const attemptName = () => `attempt-${moved ? `r${moved}-` : ""}${number}`;
      while (previousReceipt && fs.existsSync(pathsOf(`${intentId}-${attemptName()}`).dir)) number++;
      const jobId = attemptName();
      const runId = jobId === "attempt-1" ? intentId : `${intentId}-${jobId}`;
      const prior = jobId === "attempt-1" ? repository.read(projectId, runId) : null;
      if (prior?.jobs.length) throw new Error("Submission attempt already exists");
      const frozen = structuredClone(request);
      const fingerprint = digest(frozen);
      // Ad hoc media and page URLs are needed only in memory until the card closes.
      const persisted = request.source ? { vendor: request.vendor, model: request.model, kind: request.kind, prompt: "", params: {} } : frozen;
      const run = prior ?? repository.createGenerationDraft({
        operationId: runId, projectId, origin: { host: "nomi" }, cardHidden: true,
        candidate: { candidateId: runId, revision: 1, moduleId: "generation", providerId: request.vendor, modelId: request.model,
          mode: request.kind, prompt: persisted.prompt, parameters: persisted.params, references: [] },
        policy: { trustedHosts: ["nomi"], allowedProviders: [request.vendor], allowedModels: [request.model], maxSpend: null, maxAttemptsPerJob: 1 },
      });
      const now = new Date().toISOString();
      const job: ProductionJob = { jobId, stageId: "generate", status: "authorization_required", attempt: 1,
        provider: request.vendor, model: request.model, idempotencyKey: `${runId}:${jobId}:1`,
        retryCount: retry ? 1 : 0,
        createdAt: now, updatedAt: now };
      const claimed = repository.execute(projectId, runId, { type: "job.add", payload: { job }, expectedRevision: run.revision,
        commandId: `claim:${jobId}`, issuedAt: now }).run;
      const store = envelopeFor(runId, jobId);
      store.seal({ runId, jobId, runtimeTaskId: jobId, contractHash: fingerprint,
        providerIdempotencyKey: job.idempotencyKey, requestFingerprint: fingerprint, request: persisted });
      const pending = projectAppPendingSpendConfirm(claimed, jobId);
      if (!pending) throw new Error("Submission has no pending spend");
      writeJsonFileAtomic(claims.issued, { schemaVersion: 1, operationId: runId });
      fsyncDirectoryIfDurable(claimDir);
      return { owned: true as const, job, envelope: store.read()!, pending, revision: claimed.revision,
        receipt: receipt(runId, job), fingerprint, frozen };
    } finally {
      try { quiet?.release(); } finally { lock.release(lease); }
    }
  }
  const ownerFile = path.join(claimDir, "project-run.json");
  function projectRunOwner(): string | undefined {
    // The claim re-reads this small journal record under its synchronous allocation lease.
    try {
      const owner = readJsonFile(ownerFile);
      if (isJsonRecord(owner) && typeof owner.runId === "string" && owner.runId) return owner.runId;
      throw new Error("Invalid submission intent Run identity");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  /** Project callers already have a Run. Publish its approved job and identity under the
   * scope lease. Network work starts only after this returns to the winning caller. */
  function claimProjectRun(candidate: string, mayReplace: (previous: string) => boolean, approve: () => void): string {
    const { lock, lease } = acquireClaim();
    try {
      const previous = projectRunOwner();
      if (previous && previous !== candidate && !mayReplace(previous)) return previous;
      approve();
      writeJsonFileAtomic(ownerFile, { runId: candidate });
      fsyncDirectoryIfDurable(claimDir);
      return candidate;
    } finally { lock.release(lease); }
  }

  type Claim = Extract<ReturnType<typeof claim>, { owned: true }>;

  function assertCurrent(claimed: Claim) {
    const { runId } = claimed.pending;
    const run = repository.read(projectId, runId);
    const pending = run && projectAppPendingSpendConfirm(run, claimed.job.jobId);
    if (!run || run.revision !== claimed.revision || !pending || pending.operationId !== runId || latestId() !== runId
      || claimed.fingerprint !== digest(claimed.frozen)
      || envelopeFor(runId, claimed.job.jobId).read()?.requestFingerprint !== claimed.fingerprint) {
      throw new Error("Submission attempt is not current");
    }
    assertPendingSpendIdentity(pending, claimed.pending);
  }

  // Reacquire only for the commit. A late answer cannot authorize a replacement attempt.
  function decide(claimed: Claim, confirmed: boolean) {
    const { lock, lease } = acquireClaim();
    try {
      assertCurrent(claimed);
      const { runId } = claimed.pending;
      const { jobId } = claimed.job;
      const { vendor, model } = claimed.frozen;
      const issuedAt = new Date().toISOString();
      const commands: Omit<RunCommand, "expectedRevision">[] = [
        { commandId: "decision", type: "job.status", issuedAt, payload: { jobId,
          status: confirmed ? "authorized" : "needs_attention", patch: confirmed ? {} : { errorCode: "provider_not_reached" } } },
      ];
      if (confirmed) commands.push({ commandId: `approval:${jobId}`, type: "approval.record", issuedAt, payload: { approval: {
        approvalId: jobId, runId, scope: "job_set", planHash: claimed.fingerprint, jobIds: [jobId],
        allowedProviders: [vendor], allowedModels: [model], currency: "CNY", maxSpend: 0, maxAttemptsPerJob: 1,
        decidedAt: issuedAt, expiresAt: issuedAt,
      } } });
      commands.push({ commandId: "start", type: "run.status", issuedAt, payload: confirmed
        ? { status: "running" } : { status: "cancelled", reason: "user_cancelled" } });
      repository.executeBatch(projectId, runId, claimed.revision, commands);
    } finally { lock.release(lease); }
  }

  function settle(runId: string, jobId: string, status?: string) {
    const run = repository.read(projectId, runId);
    if (!run || run.status !== "running") return;
    const job = run.jobs.find((row) => row.jobId === jobId);
    const success = status === "succeeded";
    if (!success && status !== "failed" && status !== "cancelled") return;
    const issuedAt = new Date().toISOString();
    const commands: Omit<RunCommand, "expectedRevision">[] = [];
    if (job?.status === "provider_accepted") commands.push({ commandId: "result", type: "job.status", issuedAt,
      payload: { jobId, status: success ? "ready" : "needs_attention", patch: { providerStatus: status } } });
    commands.push({ commandId: "finish", type: "run.status", issuedAt,
      payload: success ? { status: "completed" } : { status: "needs_attention", reason: "failed" } });
    repository.executeBatch(projectId, runId, run.revision, commands);
  }

  /** `agreement`：他对一整批点过一次头的那种（拆片子），这一单在不在那一批里由它认。 */
  async function submit(claimed: Claim, dispatch: RunTaskFn, isActive?: () => boolean, agreement?: import("./appSpendDecision").BatchAgreement) {
    assertCurrent(claimed);
    const { runId } = claimed.pending;
    const order = structuredClone(claimed.frozen);
    const { vendor, model: modelKey } = order;
    const request = { kind: order.kind as import("../taskTypes").TaskRequest["kind"], prompt: order.prompt,
      extras: { ...order.params, modelKey, modelAlias: modelKey, nodeId: runId } };
    let confirmed = false;
    let requestDigest = "";
    try {
      const [{ askForAppSpend }, { approvedRequestDigest }] = await Promise.all([import("./appSpendDecision"), import("./runApprovedAdmission")]);
      // 问他之前记下指纹：他点头的就是这一份。
      requestDigest = approvedRequestDigest({ vendor, request });
      const agreed = await askForAppSpend(claimed.pending, order, request, claimed.receipt.newAttemptRequiresUserConfirmation, agreement);
      confirmed = agreed && (isActive?.() ?? true);
    } finally { decide(claimed, confirmed); }
    if (!confirmed) throw new SubmissionDeclinedError("Submission was not confirmed");
    let result: Result | undefined;
    const submission = createRunOwnedGenerationSubmission({
      repository, envelopeFor: ({ jobId }) => envelopeFor(runId, jobId), safeRetryLimit: 0,
      dispatch: async ({ idempotencyKey }) => {
        const { admitApprovedRequest } = await import("./runApprovedAdmission");
        const admission = admitApprovedRequest(requestDigest, (charge) => charge.nodeId === runId && charge.vendorKey === vendor
          && charge.modelKey === modelKey && charge.request.kind === order.kind);
        const observed = await observeSubmissionHandoffs(input.networkTransport, () =>
          dispatch({ vendor, request }, admission, { idempotencyKey: bindIdempotencyKey(idempotencyKey) }));
        if (!observed.ok) {
          if (observed.notDispatched && !(observed.error instanceof SubmissionNotDispatchedError)) {
            throw new SubmissionNotDispatchedError(observed.error instanceof Error ? observed.error : new Error(String(observed.error)), observed.notDispatched);
          }
          throw observed.error;
        }
        result = observed.value;
        if (!result.id) throw new Error("Provider result has no durable task identity");
        return { providerTaskId: result.id, ...(keepsAnswer(order.source) ? { result } : {}) };
      },
    });
    try {
      await submission.submit({
        request: { projectId, runId, jobId: claimed.job.jobId, approvalId: claimed.job.jobId,
          planHash: claimed.fingerprint, costCeiling: null, currency: "CNY" },
        envelope: claimed.envelope,
      });
    } catch (error) {
      settle(runId, claimed.job.jobId, "failed");
      throw error;
    }
    if (!result) throw new Error("Submission was not dispatched");
    settle(runId, claimed.job.jobId, result.status);
    return result;
  }
  /** Best effort by design: losing this write only means the next observation asks the provider again. */
  async function recordResult(attemptId: string, result: Result) {
    try {
      const { lock, lease } = acquireClaim();
      await lock.withLock(async () => {
        const envelope = envelopeFor(operationFor(attemptId), attemptId);
        const observed = envelope.read();
        if (!observed || observed.state === "materialized") return;
        const polled = await envelope.markPolled({ observed, status: result.status || "unknown", raw: result });
        settle(observed.runId, attemptId, result.status);
        if (polled.providerStatus === "succeeded" && result.assets?.length) await envelope.withMaterialization(polled.envelope, async (_current, complete) => complete());
      }, lease);
    } catch (error) { logWarn("production-run", "submission-intent-record-result-failed", { intentId }, error); }
  }

  /** 这一单从头到尾说得清：每一次要么从没点过头，要么收了尾、而且知道对方收没收。有一次说不准、有挪开的坏记录，都不算。 */
  async function settledBefore(cutoff: number, attempts: readonly string[]): Promise<boolean> {
    for (const runId of attempts) if ((await fs.promises.stat(pathsOf(runId).dir)).mtimeMs >= cutoff) return false;
    if (setAsideCount() > 0 || projectRunOwner() || !attempts.includes(issuedOperation() ?? attempts[0])) return false;
    return attempts.every((runId) => {
      const { run, damage } = readRecord(runId);
      if (!run || damage || !(Date.parse(run.updatedAt) < cutoff)) return false;
      if (run.status === "draft") return true;
      return ["completed", "cancelled", "needs_attention"].includes(run.status)
        && run.jobs.every((job) => { const seen = receipt(runId, job); return !seen.recordDamage && seen.accepted !== "unknown"; });
    });
  }
  /** 有结局、又放过了期限的一单整份忘掉，下次再来就是新的一单。先挪走再删：半路断电，留下的也不会被读成「记录坏了」。 */
  async function forget(cutoff: number, attempts: readonly string[]): Promise<boolean> {
    if (!await settledBefore(cutoff, attempts)) return false;
    const gone = await createProductionRunLock({ filePath: claims.lock, durability: "ephemeral" }).withLock(async () => {
      // 拿到锁之前可能刚有人又发了一次。
      if (!await settledBefore(cutoff, attempts)) return false;
      const leaving = path.join(claimDir, "forgotten");
      await fs.promises.rm(leaving, { recursive: true, force: true });
      await fs.promises.mkdir(leaving);
      for (const runId of attempts) await renameWithRetry(pathsOf(runId).dir, path.join(leaving, runId));
      for (const file of [claims.issued, claims.epoch, leaving]) await fs.promises.rm(file, { recursive: true, force: true });
      return true;
    });
    if (gone && !namesIn(claimDir).length) await fs.promises.rmdir(claimDir);
    return gone;
  }

  return { read, current, observation, claim, submit, recordResult, intentId, projectRunOwner, claimProjectRun, forget };
}

/** 不属于任何项目的单子（写字、试跑、查参考、拆片子……）都记在这里。 */
export const appExecutionsRoot = () => path.join(getSettingsRoot(), "app-executions");
const KEEP_SETTLED_MS = 30 * 24 * 60 * 60_000;

/** 有结局的单子放够 30 天就清（留着的回答也一样）；说不准成没成的一直留着。一单一单来，中间都让一下。 */
export async function forgetSettledAppOrders(root = appExecutionsRoot(), now = Date.now()): Promise<number> {
  const orders = new Map<string, string[]>();
  for (const runId of namesIn(productionRunsRoot(root)).sort()) {
    const intentId = runId.replace(/-attempt-(?:r\d+-)?\d+$/, "");
    orders.set(intentId, [...(orders.get(intentId) ?? []), runId]);
  }
  let forgotten = 0;
  for (const [intentId, attempts] of orders) {
    await new Promise<void>((resolve) => { setImmediate(resolve); });
    try { if (await createSubmissionIntent({ root, scope: [], operationId: intentId }).forget(now - KEEP_SETTLED_MS, attempts)) forgotten += 1; }
    catch (error) { logWarn("production-run", "settled-order-not-forgotten", { intentId }, error); }
  }
  return forgotten;
}
