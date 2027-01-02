import { classifyPollConnectivity, pollWithBackoff, type NetworkWakeReason } from "../shared/retryPolicy";
import { isTransientPollError } from "../shared/generationFailureWire";
import { GenerationMaterializationError } from "./productionGenerationMaterialization";
import type {
  GenerationSubmissionMaterializeResult,
  GenerationSubmissionPollResult,
  GenerationSubmissionStartInput,
  ProductionGenerationSubmission,
} from "./productionGenerationSubmission";

/**
 * The single-shot submission seam intentionally stops at `nextAction: observe`
 * after the provider accepts a task.  This observer owns only the follow-up
 * read path: query the existing provider task, materialize exactly one output
 * when it settles, and notify the domain owner to project the durable result.
 * It never calls `start`, so observing/restarting can never create a second
 * provider job or charge.
 */
export type SingleShotGenerationObserverInput = {
  submission: Pick<ProductionGenerationSubmission, "poll" | "materialize">;
  input: GenerationSubmissionStartInput;
  onMaterialized?: (result: GenerationSubmissionMaterializeResult) => void | Promise<void>;
  /** Capability-core lifecycle signal. Aborting stops future polls and side effects. */
  signal?: AbortSignal;
  /** Optional epoch guard for callers that replace the capability-core instance. */
  isCurrent?: () => boolean;
  /** Injectable in tests; production uses the same horizon as the batch path. */
  pollHorizonMs?: number;
  /** Vendor-safe initial delay between queries (minimum 3s in production). */
  initialDelayMs?: number;
  /** Maximum delay between queries. */
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Injectable clock; the horizon counts wall time (poll round-trips included), not just sleeps. */
  now?: () => number;
  /** Injectable connectivity probe / wake subscription (defaults to the repo single owner in retryPolicy). */
  isOnline?: () => boolean;
  subscribeWake?: (listener: (reason: NetworkWakeReason) => void) => () => void;
};

export type SingleShotGenerationObservation = {
  nextAction: "completed" | "attention" | "observe";
  polls: number;
  lastPoll?: GenerationSubmissionPollResult;
  materialized?: GenerationSubmissionMaterializeResult;
  /** Last error when continuous online transient failures exhaust the observation horizon. */
  lastError?: unknown;
  /** True when the observer was stopped by its owner rather than by provider state. */
  aborted?: boolean;
};

function defaultPollHorizonMs(): number {
  const value = Number(process.env.NOMI_POLL_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : 300_000;
}

function isObserverCurrent(deps: SingleShotGenerationObserverInput): boolean {
  return !deps.signal?.aborted && (deps.isCurrent ? deps.isCurrent() : true);
}

/**
 * Observe one already-submitted single-shot task until it settles or the
 * bounded horizon expires.  A pending return is honest: the durable Run still
 * owns the provider task and a later resume/re-kick can call this function
 * again.  When the system is online yet the provider remains unreachable or
 * returns transient errors across the entire horizon, the observer exits with
 * `nextAction: "attention"` so the creator gets an explicit "retrieve again"
 * button instead of spinning forever.  No submission is attempted from this path.
 */
export async function observeSingleShotGeneration(
  deps: SingleShotGenerationObserverInput,
): Promise<SingleShotGenerationObservation> {
  const pollHorizonMs = deps.pollHorizonMs ?? defaultPollHorizonMs();
  const initialDelayMs = Math.max(0, deps.initialDelayMs ?? 3_000);
  const maxDelayMs = Math.max(initialDelayMs, deps.maxDelayMs ?? 15_000);
  const wallNow = deps.now ?? Date.now;
  let polls = 0;
  let lastPoll: GenerationSubmissionPollResult | undefined;
  let lastTransientError: unknown;
  let transientFailureStartedAt: number | null = null;
  let offlinePausedAt: number | null = null;
  let pausedTotalMs = 0;
  const pauseClock = () => {
    if (offlinePausedAt === null) offlinePausedAt = wallNow();
  };
  const resumeClock = () => {
    if (offlinePausedAt !== null) {
      pausedTotalMs += Math.max(0, wallNow() - offlinePausedAt);
      offlinePausedAt = null;
    }
  };
  // 只有系统明确断网期间的时间不计入观察窗；系统有网但连不上供应商时照常走表，走满观察窗（默认 5 分钟）落待取回给用户出口。
  const activeNow = (): number => {
    const current = wallNow();
    const activePause = offlinePausedAt === null ? 0 : Math.max(0, current - offlinePausedAt);
    return current - pausedTotalMs - activePause;
  };
  const recordTransientFailure = (error: unknown) => {
    lastTransientError = error;
    if (transientFailureStartedAt === null) transientFailureStartedAt = activeNow();
  };
  const clearTransientFailure = () => {
    lastTransientError = undefined;
    transientFailureStartedAt = null;
  };
  const aborted = (): SingleShotGenerationObservation => ({ nextAction: "observe", polls, lastPoll, aborted: true });

  const read = async (): Promise<SingleShotGenerationObservation> => {
    if (!isObserverCurrent(deps)) return aborted();
    if (classifyPollConnectivity({ isOnline: deps.isOnline }) === "offline") {
      pauseClock();
      return { nextAction: "observe", polls, lastPoll };
    }
    try {
      lastPoll = await deps.submission.poll(deps.input);
    } catch (error) {
      if (!isObserverCurrent(deps)) return aborted();
      const connectivity = classifyPollConnectivity({ isOnline: deps.isOnline, error });
      if (connectivity === "offline") {
        pauseClock();
        return { nextAction: "observe", polls, lastPoll };
      }
      if (connectivity === "provider_unreachable" || isTransientPollError(error)) {
        resumeClock();
        recordTransientFailure(error);
        return { nextAction: "observe", polls, lastPoll };
      }
      throw error;
    }
    resumeClock();
    polls += 1;
    // A provider query cannot always be cancelled, so re-check the lifecycle
    // boundary before interpreting its response or touching the durable store.
    if (!isObserverCurrent(deps)) return aborted();
    if (lastPoll.nextAction === "materialize") {
      if (!isObserverCurrent(deps)) return aborted();
      let materialized: GenerationSubmissionMaterializeResult;
      try {
        materialized = await deps.submission.materialize(deps.input);
      } catch (error) {
        if (!isObserverCurrent(deps)) return aborted();
        if (!(error instanceof GenerationMaterializationError)) {
          const connectivity = classifyPollConnectivity({ isOnline: deps.isOnline, error });
          if (connectivity === "offline") {
            pauseClock();
            return { nextAction: "observe", polls, lastPoll };
          }
          if (connectivity === "provider_unreachable" || isTransientPollError(error)) {
            resumeClock();
            recordTransientFailure(error);
            return { nextAction: "observe", polls, lastPoll };
          }
        }
        throw error;
      }
      clearTransientFailure();
      if (!isObserverCurrent(deps)) return aborted();
      await deps.onMaterialized?.(materialized);
      if (!isObserverCurrent(deps)) return aborted();
      return { nextAction: "completed", polls, lastPoll, materialized };
    }
    clearTransientFailure();
    if (lastPoll.nextAction === "attention") return { nextAction: "attention", polls, lastPoll };
    return { nextAction: "observe", polls, lastPoll };
  };

  try {
    const outcome = await pollWithBackoff(
      read,
      (value) => value.nextAction === "observe" && !value.aborted,
      {
        initialDelayMs,
        maxDelayMs,
        horizonMs: pollHorizonMs,
        signal: deps.signal,
        sleep: deps.sleep,
        now: activeNow,
        wakeOnNetwork: true,
        subscribeWake: deps.subscribeWake,
      },
    );
    // 系统有网但整个观察窗内（默认 300_000ms = 5 分钟）持续查不到供应商：到点落待取回，给创作者「重新取回」按钮，不再无限重踢。
    // 慢视频仍正常回 in_progress、或临近窗口结束偶发一次抖动则照旧返回 observe 交 15s 重踢。
    if (
      !outcome.aborted
      && outcome.nextAction === "observe"
      && lastTransientError !== undefined
      && (polls === 0 || (transientFailureStartedAt !== null && activeNow() - transientFailureStartedAt >= pollHorizonMs))
    ) {
      return { nextAction: "attention", polls, lastPoll, lastError: lastTransientError };
    }
    return outcome;
  } catch (error) {
    if (deps.signal?.aborted && Object.is(error, deps.signal.reason)) return aborted();
    throw error;
  }
}
