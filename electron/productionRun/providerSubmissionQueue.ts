import { AsyncLocalStorage } from "node:async_hooks";
import pLimit from "p-limit";
import { exponentialBackoffMs, retryWithBackoff } from "../shared/retryPolicy";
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
  if (!latest || job?.status !== "authorized" || job.providerTaskId || job.providerBusyCount !== undefined) return;
  input.patchWaiter(latest, input.jobId);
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

/** 并发上限降下去以后，连着成功这么多次就回升 +1（AIMD 加性增）。 */
const CONCURRENCY_RECOVERY_SUCCESSES = 3;

type ProviderLane = {
  users: number;
  admit: ReturnType<typeof pLimit>;
  active: number;
  wake?: () => void;
  capacity: number;
  consecutiveSuccesses: number;
  cooldownUntil: number;
};

const lanes = new Map<string, ProviderLane>();

const providerQueuePermit = Symbol("providerQueuePermit");
const activeQueuePermits = new WeakSet<ProviderQueuePermit>();
export type ProviderQueuePermit = { readonly [providerQueuePermit]: true };

export function isActiveProviderQueuePermit(permit: unknown): permit is ProviderQueuePermit {
  return typeof permit === "object" && permit !== null && activeQueuePermits.has(permit as ProviderQueuePermit);
}

const delayMs = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Adapt only the affected provider during a burst. Never retain a Run lock during backoff. */
export async function submitWhenAvailable<T>(
  provider: string,
  submit: (permit: ProviderQueuePermit) => Promise<T>,
  onQueued?: () => void,
  beforeWait?: () => void,
): Promise<T> {
  const lane: ProviderLane = lanes.get(provider) ?? {
    users: 0,
    admit: pLimit(1),
    active: 0,
    capacity: Infinity,
    consecutiveSuccesses: 0,
    cooldownUntil: 0,
  };
  lanes.set(provider, lane);
  lane.users++;
  // p-limit v3 dequeues from the previous caller's context. Keep this shot's before-send guard.
  const dispatch = AsyncLocalStorage.bind(submit);
  try {
    if (lane.active + lane.admit.pendingCount >= lane.capacity || lane.cooldownUntil > Date.now()) beforeWait?.();
    return await retryWithBackoff(async () => {
      // p-limit v3 has fixed concurrency. Serialize slot reservations only, so a
      // smaller capacity still counts every submission already in flight.
      await lane.admit(async () => {
        for (;;) {
          const cooldown = lane.cooldownUntil - Date.now();
          if (cooldown > 0) {
            await delayMs(cooldown);
            continue;
          }
          if (lane.active >= lane.capacity) {
            await new Promise<void>(resolve => { lane.wake = resolve; });
            continue;
          }
          break;
        }
        lane.active++;
      });
      const permit: ProviderQueuePermit = Object.freeze({ [providerQueuePermit]: true });
      activeQueuePermits.add(permit);
      try {
        const result = await dispatch(permit);
        if (Number.isFinite(lane.capacity)) {
          lane.consecutiveSuccesses += 1;
          if (lane.consecutiveSuccesses >= CONCURRENCY_RECOVERY_SUCCESSES) {
            lane.capacity += 1;
            lane.consecutiveSuccesses = 0;
            lane.wake?.();
            lane.wake = undefined;
          }
        }
        return result;
      } catch (error) {
        if (error instanceof ProviderBusyError) {
          // The rejected request did not fit. Keep one probe when all slots are external.
          lane.consecutiveSuccesses = 0;
          const capacity = Math.max(1, lane.active - 1);
          lane.capacity = Math.min(lane.capacity, capacity);
          if (error.retryAfterMs !== undefined && error.retryAfterMs > 0) {
            lane.cooldownUntil = Math.max(lane.cooldownUntil, Date.now() + error.retryAfterMs);
          }
          onQueued?.();
        }
        throw error;
      } finally {
        activeQueuePermits.delete(permit);
        lane.active--;
        lane.wake?.();
        lane.wake = undefined;
      }
    }, {
      retries: Infinity,
      initialDelayMs: 1000,
      maxDelayMs: 30000,
      shouldRetry: error => error instanceof ProviderBusyError,
      delayAfterFailure: (error, attempt) => {
        if (!(error instanceof ProviderBusyError)) return null;
        // 供应商说「等 0 秒」不算数，照自己的间隔等，否则会一刻不停地重提。
        if (error.retryAfterMs) return error.retryAfterMs;
        return exponentialBackoffMs(1000, attempt - 1, 30000);
      },
    });
  } finally {
    if (--lane.users === 0) lanes.delete(provider);
  }
}
