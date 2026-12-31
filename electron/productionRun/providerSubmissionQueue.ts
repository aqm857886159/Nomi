import { AsyncLocalStorage } from "node:async_hooks";
import PQueue from "p-queue";
import { retryWithBackoff } from "../shared/retryPolicy";
import type { ProductionRun } from "./productionRunTypes";
import type { ProductionRunRepository } from "./productionRunRepository";
import type { ProductionGenerationSubmission } from "./productionGenerationSubmission";
import { admitShotsForDispatch } from "./shotLandingAdmission";
import { latestJobForShot, queuedForProvider } from "../shared/productionShotJobs";
import { ProviderBusyError } from "../tasks/generationSettlement";

export { queuedForProvider } from "../shared/productionShotJobs";

/** Persist a local waiter before yielding when another shot already discovered the provider limit. */
export function persistLocalProviderWaiter(input: {
  repository: Pick<ProductionRunRepository, "read">;
  projectId: string;
  operationId: string;
  jobId: string;
  shotId?: string;
  onQueued?: () => void;
  patchWaiter: (run: ProductionRun, jobId: string) => void;
}): void {
  if (input.shotId) {
    input.onQueued?.();
    return;
  }
  const latest = input.repository.read(input.projectId, input.operationId);
  const job = latest?.jobs.find((candidate) => candidate.jobId === input.jobId);
  if (!latest || job?.status !== "authorized" || job.providerTaskId) return;
  if (job.providerBusyCount === undefined) input.patchWaiter(latest, input.jobId);
  input.onQueued?.();
}

/** Re-open only a persisted single-shot refusal. Never recreate a deleted landing. */
export async function resumeProviderQueue(
  repository: Pick<ProductionRunRepository, "read">,
  submission: Pick<ProductionGenerationSubmission, "start">,
  run: ProductionRun,
) {
  const { projectId, runId } = run;
  const job = latestJobForShot(run);
  if (!job || !queuedForProvider(job)) return;
  const { admitted } = await admitShotsForDispatch({
    repository, projectId, runId, shotIds: [undefined],
    land: async () => { throw new Error("Queued shot no longer landed"); },
  });
  const admission = admitted.values().next().value;
  if (!admission) return;
  return submission.start({ projectId, operationId: runId, attempt: job.attempt, admission });
}

type ProviderQueueControl = { beforeAttempt: () => Promise<void>; paused: () => boolean };
const queueControl = new AsyncLocalStorage<ProviderQueueControl>();

/** The batch owns pause and withdrawal. The transport must consult it again after waiting. */
export function withProviderQueueControl<T>(control: ProviderQueueControl, work: () => Promise<T>): Promise<T> {
  return queueControl.run(control, work);
}

const lanes = new Map<string, { users: number; queue: PQueue }>();

const providerQueuePermit = Symbol("providerQueuePermit");
const activeQueuePermits = new WeakSet<ProviderQueuePermit>();
export type ProviderQueuePermit = { readonly [providerQueuePermit]: true };

export function isActiveProviderQueuePermit(permit: unknown): permit is ProviderQueuePermit {
  return typeof permit === "object" && permit !== null && activeQueuePermits.has(permit as ProviderQueuePermit);
}

/** Adapt only the affected provider during a burst. Never retain a Run lock during backoff. */
export async function submitWhenAvailable<T>(
  provider: string,
  submit: (permit: ProviderQueuePermit) => Promise<T>,
  onQueued?: () => void,
  beforeWait?: () => void,
): Promise<T> {
  const lane = lanes.get(provider) ?? { users: 0, queue: new PQueue() };
  lanes.set(provider, lane);
  lane.users++;
  const { queue } = lane;
  const control = queueControl.getStore();
  // A different shot can release the slot. Restore this shot's batch and before-send guards.
  const dispatch = AsyncLocalStorage.bind(async () => {
    if (control?.paused()) return;
    const permit: ProviderQueuePermit = Object.freeze({ [providerQueuePermit]: true });
    activeQueuePermits.add(permit);
    try {
      return { value: await submit(permit) };
    } catch (error) {
      if (error instanceof ProviderBusyError) {
        // The rejected request still counts as pending. Keep one probe for external load.
        queue.concurrency = Math.min(queue.concurrency, Math.max(1, queue.pending - 1));
        onQueued?.();
      }
      throw error;
    } finally {
      activeQueuePermits.delete(permit);
    }
  });
  try {
    const willWait = () => queue.pending >= queue.concurrency || control?.paused();
    let marked = willWait();
    if (marked) beforeWait?.();
    return await retryWithBackoff(async (attempt) => {
      for (;;) {
        if (control) await control.beforeAttempt();
        if (attempt === 1 && !marked && willWait()) {
          beforeWait?.();
          marked = true;
        }
        const result = await queue.add(dispatch);
        // Paused while waiting for capacity. Give the slot back before waiting on the batch.
        if (result) return result.value;
      }
    }, {
      retries: Infinity,
      initialDelayMs: 1000,
      maxDelayMs: 30000,
      shouldRetry: error => error instanceof ProviderBusyError,
    });
  } finally {
    if (--lane.users === 0) lanes.delete(provider);
  }
}
