import PQueue from "p-queue";
import { logWarn } from "../logging/logger";
import { canvasRunIdFor, openCanvasRuns } from "../productionRun/canvasShotRunIndex";
import { withProviderQueueControl } from "../productionRun/providerSubmissionQueue";
import type { ProductionRun } from "../productionRun/productionRunTypes";
import { matchNomiErrorCode } from "../shared/nomiErrorCodes";
import { productionJobPhase } from "../shared/productionShotPhase";
import { queuedForProvider } from "../shared/productionShotJobs";
import { readCanvasNodeScopeFromRecord } from "../shared/canvas/canvasNodeScopeSnapshot";
import { DEFAULT_CANVAS_BATCH_CONCURRENCY, isCanvasQueueEntrySettled, QUEUE_BRAKE_THRESHOLD, type CanvasGenerationQueueSnapshot } from "../shared/canvas/canvasGenerationQueue";
import type { TaskRequest } from "../taskTypes";
import type { CanvasShotDeps, CanvasShotSubmitInput } from "./appIntegrationCanvasShot";
import { assertCanvasPrice, type CanvasPrice } from "./canvasApprovedSubmit";
import { consentForRun, dispatchScopeHash, type CanvasApprovalRow, type CanvasApprovalStore, type CanvasBatchApproval } from "./canvasBatchApproval";
import { modelKeyOf, requestOfRun } from "./canvasShotApproval";
import type { ConsentEnd } from "./canvasShotHandover";
import { blockingReason, latestJob } from "./canvasShotResult";
import { consentedDraft } from "./canvasShotRunApi";
import type { CanvasTaskResult } from "./canvasTransportProvider";

type Entry = CanvasGenerationQueueSnapshot["entries"][number];
type Batch = CanvasGenerationQueueSnapshot["batches"][number];
type QueueDeps = Pick<CanvasShotDeps, "readProject" | "quote" | "resolveProjectRoot"> & {
  approvals: CanvasApprovalStore;
  owners: ReadonlyMap<string, { projectId: string; senderId: number }>;
  read: (projectId: string, runId: string) => ProductionRun | null;
  dispatch: (input: CanvasShotSubmitInput) => Promise<CanvasTaskResult>;
  withdraw: (projectId: string, runId: string, end: ConsentEnd) => boolean;
  stop: (projectId: string, ids: readonly string[], by: "stopped" | "removed") => void;
  detach: (projectId: string, runId: string) => void;
  resumeBusy: (run: ProductionRun) => void;
};

function entryState(row: CanvasApprovalRow, run: ProductionRun | null): Entry["state"] {
  if (!run) return "cancelled";
  if (row.needsApproval) return "needs_approval";
  if (run.status === "cancelled") return "cancelled";
  const job = latestJob(run);
  if (!job) return consentedDraft(run) ? "queued" : "cancelled";
  if (queuedForProvider(job)) return "queued";
  const open = blockingReason(run);
  if (open === "needs_reconcile") return open;
  if (open) return "running";
  return productionJobPhase(job.status) === "done" ? "success" : "error";
}

function ordered(card: CanvasBatchApproval) {
  return [...card.rows].sort((a, b) => a.waveIndex - b.waveIndex || b.priority - a.priority);
}

function queueBatch(card: CanvasBatchApproval) {
  const queue = new PQueue({ concurrency: DEFAULT_CANVAS_BATCH_CONCURRENCY, autoStart: !card.pauseReason });
  return {
    queue, card,
    // A renderer reply (including a busy handle) can precede settlement by minutes.
    jobs: new Map<string, { waiting?: AbortController; release?: () => void; reply: Promise<CanvasTaskResult | void> }>(),
    wake: new Set<() => void>(),
  };
}
type BatchRuntime = ReturnType<typeof queueBatch>;

const stopped = () => Object.assign(new Error("canvas_generation_withdrawn"), { code: "canvas_generation_withdrawn", reason: "withdrawn" });

/** One scheduler per consent card. The Run ledger, never a promise or a renderer reply, frees a slot. */
export function createCanvasGenerationQueue(deps: QueueDeps) {
  const batches = new Map<string, BatchRuntime>();
  // Keep the last result visible without retaining every finished prompt in memory.
  const lastBatch = new Map<string, string>();
  const key = (projectId: string, id: string) => `${projectId}\u0000${id}`;
  function load(projectId: string, id: string) {
    const existing = batches.get(key(projectId, id));
    if (existing && deps.approvals.current(existing.card)) return existing;
    if (existing) batches.delete(key(projectId, id));
    const card = deps.approvals.read(projectId, id);
    if (!card) return;
    const batch = queueBatch(card);
    batches.set(key(projectId, id), batch);
    return batch;
  }

  function change(batch: BatchRuntime, patch: Partial<CanvasBatchApproval>) {
    const updated = { ...batch.card, ...patch };
    deps.approvals.save(updated);
    batch.card = updated;
    if (updated.pauseReason) batch.queue.pause();
    else batch.queue.start();
    if (!updated.pauseReason || updated.cancelRequested) {
      for (const wake of batch.wake) wake();
      batch.wake.clear();
    }
  }

  function control(batch: BatchRuntime, runId: string) {
    const paused = () => {
      const current = deps.read(batch.card.lease.projectId, runId);
      if (batch.card.cancelRequested || !current || current.status === "cancelled" || !deps.approvals.current(batch.card)) throw stopped();
      return Boolean(batch.card.pauseReason);
    };
    return {
      paused,
      async beforeAttempt() {
        while (paused()) await new Promise<void>(resolve => batch.wake.add(resolve));
      },
    };
  }

  function recordOutcome(batch: BatchRuntime, runId: string, recovered: boolean) {
    if (batch.card.cancelRequested) return;
    const run = deps.read(batch.card.lease.projectId, runId);
    const job = run && latestJob(run);
    if (!run || !job || run.status === "cancelled") return;
    const phase = productionJobPhase(job.status);
    const uncertain = blockingReason(run) === "needs_reconcile";
    if (phase !== "done" && phase !== "failed" && !uncertain) return;
    const consecutiveFailures = phase === "done" ? 0 : batch.card.consecutiveFailures + 1;
    const reason = matchNomiErrorCode(job.errorMessage ?? "");
    // Until controls are wired to main, the live window still owns its failure prompt.
    const brake = uncertain || reason === "network-not-ready" ? "network"
      : consecutiveFailures >= QUEUE_BRAKE_THRESHOLD ? "consecutive-failures" : undefined;
    const pauseReason = batch.card.pauseReason ?? (recovered ? brake : undefined);
    if (consecutiveFailures !== batch.card.consecutiveFailures || pauseReason !== batch.card.pauseReason) {
      change(batch, { consecutiveFailures, pauseReason });
    }
  }

  /** Reserve before add(), including the time spent in preview. Repeated opens share one slot. */
  function schedule(batch: BatchRuntime, runId: string, priority: number, recovered: boolean,
    work?: () => Promise<CanvasTaskResult | void>) {
    const existing = batch.jobs.get(runId);
    if (existing) return existing.reply;
    const controller = new AbortController();
    let resolve!: (reply: CanvasTaskResult | void) => void;
    let reject!: (error: unknown) => void;
    const reply = new Promise<CanvasTaskResult | void>((ok, fail) => { resolve = ok; reject = fail; });
    const slot = { waiting: controller as AbortController | undefined, release: undefined as (() => void) | undefined, reply };
    batch.jobs.set(runId, slot);
    void batch.queue.add(async () => {
      slot.waiting = undefined;
      try {
        if (work && (batch.card.cancelRequested || !deps.approvals.current(batch.card))) throw stopped();
        resolve(work ? await withProviderQueueControl(control(batch, runId), work) : undefined);
        if (blockingReason(deps.read(batch.card.lease.projectId, runId)) === "in_flight") {
          await new Promise<void>(done => { slot.release = done; });
        }
      } finally {
        recordOutcome(batch, runId, recovered);
      }
    }, { id: runId, priority, signal: controller.signal }).catch(error => {
      reject(controller.signal.aborted ? stopped() : error);
      if (!controller.signal.aborted) logWarn("production-run", "canvas-queue-dispatch-failed", { runId }, error);
    }).finally(() => {
      batch.jobs.delete(runId);
      const { id, lease: { projectId } } = batch.card;
      if (!batch.jobs.size && batches.get(key(projectId, id)) === batch) {
        batches.delete(key(projectId, id));
        lastBatch.set(projectId, id);
      }
    });
    return reply;
  }

  function consent(projectId: string, runId: string) {
    const run = deps.read(projectId, runId);
    const id = run?.origin.canvasBatchId;
    if (!id || !consentedDraft(run)) return;
    const batch = load(projectId, id);
    return batch && consentForRun(batch.card, run, deps.read, deps.owners.has(runId));
  }

  /** Until the renderer becomes a projection it still supplies fills and requests each live turn. */
  async function submit(input: CanvasShotSubmitInput): Promise<CanvasTaskResult> {
    if (!("fill" in input)) return deps.dispatch(input);
    const { projectId } = input;
    const runId = canvasRunIdFor(input.runRecordId);
    const run = deps.read(projectId, runId);
    if (!consentedDraft(run)) return deps.dispatch(input);
    const id = run.origin.canvasBatchId;
    const batch = id && load(projectId, id);
    const row = batch && batch.card.rows.find(item => item.runId === runId);
    const owner = deps.owners.get(runId);
    if (owner && (owner.projectId !== projectId || owner.senderId !== input.senderId)) throw stopped();
    // Only main may reclaim a signed orphan. A stale renderer turn must not consume it.
    if (!owner && row && batch.card.gesture) throw stopped();
    if (!batch || !row || !owner) {
      if (batch && batch.jobs.has(runId)) throw stopped();
      deps.withdraw(projectId, runId, { outcome: "not_sent" });
      throw Object.assign(new Error("canvas_consent_predates_upgrade"), { code: "canvas_consent_predates_upgrade", reason: "predates_upgrade" });
    }
    const result = await schedule(batch, runId, row.priority, false, () => deps.dispatch(input));
    if (!result) throw stopped();
    return result;
  }

  function invalidate(batch: BatchRuntime, row: CanvasApprovalRow, code: string) {
    const { projectId } = batch.card.lease;
    const run = deps.read(projectId, row.runId);
    if (run && queuedForProvider(latestJob(run))) {
      deps.stop(projectId, [row.runId], "stopped");
      if (deps.read(projectId, row.runId)?.status !== "cancelled") return;
    } else if (!deps.withdraw(projectId, row.runId, { outcome: "not_sent", failure: { kind: "not_sent", code } })) return;
    change(batch, { rows: batch.card.rows.map(item => item.runId === row.runId ? { ...item, needsApproval: true } : item) });
  }

  async function resume(batch: BatchRuntime, row: CanvasApprovalRow) {
    const { projectId } = batch.card.lease;
    const { runId, nodeId, runRecordId } = row;
    const run = deps.read(projectId, runId);
    if (!run || run.status === "cancelled") return;
    const waiting = queuedForProvider(latestJob(run));
    if (!waiting && !consentedDraft(run)) return;
    const { gesture, senderId } = batch.card;
    const scope = readCanvasNodeScopeFromRecord(deps.readProject(projectId), nodeId);
    if (scope.status === "missing") {
      deps.stop(projectId, [runId], "removed");
      return;
    }
    // A refusal already has a sealed, possibly filled request. Never fill its template again.
    const sealed = waiting ? run.generationPlan?.contract?.parameters : undefined;
    const wire = waiting ? requestOfRun(run) : { vendor: row.vendor, request: row.approved.requests[0] };
    const expected = waiting ? sealed?.dispatchScopeHash : row.scopeHash;
    if (!wire || scope.status !== "present" || dispatchScopeHash(scope.snapshot) !== expected) {
      return invalidate(batch, row, "generation_input_changed");
    }
    // A ledger-only approval has no extra contract field. Only an unambiguous signed price can stand in.
    const price = (sealed?.dispatchQuote as CanvasPrice | undefined) ?? (row.prices.length === 1 ? row.prices[0] : undefined);
    const current = deps.quote({ vendorKey: wire.vendor, modelKey: modelKeyOf(wire.request), request: wire.request as TaskRequest });
    try {
      if (!waiting && row.shownPrice && price) assertCanvasPrice(row.shownPrice, price);
      assertCanvasPrice(price, current);
    } catch {
      return invalidate(batch, row, "generation_requote_required");
    }
    if (waiting) return deps.resumeBusy(run);
    // There is no trusted template choice or derived frame to invent on restart.
    if (!gesture || gesture.webContentsId !== senderId || !consent(projectId, runId)
      || row.approved.requests.length !== 1 || row.approved.awaits.length) {
      return invalidate(batch, row, "generation_input_changed");
    }
    await deps.dispatch({ projectId, nodeId, runRecordId, gesture, senderId, scopeSnapshot: scope.snapshot, fill: { request: 0, values: {} } });
    deps.detach(projectId, runId);
  }

  /** Count all surviving accepted tasks before starting any recovered drafts, regardless of directory order. */
  function recover(projectId: string, runIds: readonly string[]) {
    const claimed = new Set<string>();
    const restored = new Set<BatchRuntime>();
    for (const runId of runIds) {
      try {
        const run = deps.read(projectId, runId);
        const id = run?.origin.canvasBatchId;
        if (!run || !id || deps.owners.has(runId)) continue;
        const needsDispatch = (queuedForProvider(latestJob(run)) && run.status !== "cancelled") || consentedDraft(run);
        if (needsDispatch) claimed.add(runId);
        const batch = load(projectId, id);
        if (batch?.jobs.has(runId)) {
          claimed.add(runId);
          continue;
        }
        if (needsDispatch) {
          if (!batch || batch.card.cancelRequested || !batch.card.rows.some(row => row.runId === runId)) {
            deps.stop(projectId, [runId], "stopped");
            continue;
          }
          restored.add(batch);
        } else if (batch && blockingReason(run) === "in_flight") {
          // Observation itself starts immediately in handOff, even when this batch is paused.
          void schedule(batch, runId, Number.MAX_SAFE_INTEGER, true).catch(() => undefined);
        }
      } catch (error) {
        logWarn("production-run", "canvas-queue-read-failed", { runId }, error);
      }
    }
    for (const batch of restored) {
      for (const row of ordered(batch.card)) {
        const { runId } = row;
        if (!claimed.has(runId) || batch.jobs.has(runId)) continue;
        void schedule(batch, runId, row.priority, true, () => resume(batch, row)).catch(() => undefined);
      }
    }
    return claimed;
  }

  function followRunChange(run: ProductionRun) {
    const { canvasBatchId } = run.origin;
    const batch = canvasBatchId && batches.get(key(run.projectId, canvasBatchId));
    if (!batch || blockingReason(run) === "in_flight") return;
    if (run.status === "cancelled" || (!run.jobs.length && !consentedDraft(run))) {
      batch.jobs.get(run.runId)?.waiting?.abort();
      for (const wake of batch.wake) wake();
      batch.wake.clear();
    }
    batch.jobs.get(run.runId)?.release?.();
  }

  function snapshot(projectId: string): CanvasGenerationQueueSnapshot {
    const root = deps.resolveProjectRoot(projectId);
    const entries: Entry[] = [];
    const summaries: Batch[] = [];
    if (!root) return { batches: summaries, entries };
    const ids = new Set<string>();
    const last = lastBatch.get(projectId);
    if (last) ids.add(last);
    for (const { runId } of openCanvasRuns(root)) {
      const id = deps.read(projectId, runId)?.origin.canvasBatchId;
      if (id) ids.add(id);
    }
    for (const { card } of batches.values()) if (card.lease.projectId === projectId) ids.add(card.id);
    for (const batchId of ids) {
      const card = batches.get(key(projectId, batchId))?.card ?? deps.approvals.read(projectId, batchId);
      if (!card || !deps.approvals.current(card)) continue;
      const { id, createdAt, pauseReason, consecutiveFailures } = card;
      summaries.push({ id, projectId, createdAt, total: card.rows.length, paused: Boolean(pauseReason),
        pauseReason, consecutiveFailures, cancelRequested: Boolean(card.cancelRequested) });
      for (const row of ordered(card)) {
        const run = deps.read(projectId, row.runId);
        const job = run && latestJob(run);
        const state = entryState(row, run);
        entries.push({
          batchId: id, runRecordId: row.runRecordId, nodeId: row.nodeId, waveIndex: row.waveIndex, state,
          enqueuedAt: createdAt, startedAt: job ? Date.parse(job.createdAt) : undefined,
          endedAt: run && isCanvasQueueEntrySettled(state) ? Date.parse(run.updatedAt) : undefined,
          waitingForProvider: state === "queued" && queuedForProvider(job ?? undefined),
          dependsOn: row.approved.awaits.map(slot => slot.from),
          quotes: row.prices.flatMap(price => price.line ? [structuredClone(price.line)] : []),
        });
      }
    }
    return { batches: summaries, entries };
  }

  return {
    submit, consent, followRunChange, recover, snapshot,
    pause(projectId: string, id: string, reason: NonNullable<Batch["pauseReason"]> = "manual") {
      const batch = load(projectId, id);
      if (batch) change(batch, { pauseReason: reason });
    },
    resume(projectId: string, id: string) {
      const batch = load(projectId, id);
      if (batch && !batch.card.cancelRequested) change(batch, { pauseReason: undefined, consecutiveFailures: 0 });
    },
    moveToFront(projectId: string, id: string, nodeId: string) {
      const batch = load(projectId, id);
      const row = batch?.card.rows.find(item => item.nodeId === nodeId);
      if (!batch || !row || !consentedDraft(deps.read(projectId, row.runId))) return;
      const priority = Math.max(...batch.card.rows.map(item => item.priority)) + 1;
      change(batch, { rows: batch.card.rows.map(item => item === row ? { ...item, priority } : item) });
      if (batch.jobs.get(row.runId)?.waiting) batch.queue.setPriority(row.runId, priority);
    },
    cancel(projectId: string, id: string) {
      const batch = load(projectId, id);
      if (!batch) return;
      change(batch, { cancelRequested: true, pauseReason: undefined });
      deps.stop(projectId, batch.card.rows.map(row => row.runId), "stopped");
    },
  };
}
