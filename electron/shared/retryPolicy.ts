import pRetry from "p-retry";
import { isProviderUnreachableError, isTransientPollError } from "./generationFailureWire";

export type NetworkWakeReason = "online" | "resume";

export type PollConnectivityState = "offline" | "provider_unreachable" | "online";

export type ConnectivitySource = {
  /** 只有返回 false 才可信（代表系统确认无网）；返回 true 不证明上游真可达。 */
  isOnline: () => boolean;
  subscribeWake?: (listener: (reason: NetworkWakeReason) => void) => () => void;
};

let connectivitySource: ConnectivitySource | null = null;
let unsubscribeSourceWake: (() => void) | null = null;
const wakeListeners = new Set<(reason: NetworkWakeReason) => void>();

/** 全仓唯一的网络在线与唤醒源装配口（主进程在 electron/main.ts 接 net.isOnline + powerMonitor resume）。 */
export function installConnectivitySource(source: ConnectivitySource | null): () => void {
  unsubscribeSourceWake?.();
  unsubscribeSourceWake = null;
  connectivitySource = source;
  if (source?.subscribeWake) {
    unsubscribeSourceWake = source.subscribeWake((reason) => notifyNetworkWake(reason));
  }
  return () => {
    if (connectivitySource !== source) return;
    unsubscribeSourceWake?.();
    unsubscribeSourceWake = null;
    connectivitySource = null;
  };
}

/** 只有系统明确说没网（主进程 net.isOnline() === false 或渲染层 navigator.onLine === false）才算断网。 */
export function isKnownOffline(): boolean {
  if (connectivitySource) {
    try {
      if (connectivitySource.isOnline() === false) return true;
    } catch {
      /* ignore probe errors */
    }
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return false;
}

/**
 * 三处轮询（渲染层 catalogTaskPolling、主进程 pollTaskToTerminal、主进程观察者）共用的唯一连通性判定：
 * - "offline"：只有系统明确说没网（net.isOnline() === false 或 navigator.onLine === false）→ 停表，等联网/唤醒。
 * - "provider_unreachable"：系统有网但连不上该供应商 → 总预算照扣，免费接着问，到点落待取回。
 * - "online"：系统有网且非连接失败（正常回复或 HTTP 4xx/5xx）。
 */
export function classifyPollConnectivity(options: {
  isOnline?: () => boolean;
  error?: unknown;
} = {}): PollConnectivityState {
  const systemOffline = options.isOnline ? options.isOnline() === false : isKnownOffline();
  if (systemOffline) return "offline";
  if (options.error !== undefined && isProviderUnreachableError(options.error)) return "provider_unreachable";
  return "online";
}

/** 供应商明确拒绝查询（非断网且非 429/5xx/连不上等瞬态错，如 401/403/404/400）连续持续多久就带原话落待取回（全仓唯一常量）。 */
export const DEFINITE_POLL_FAILURE_GRACE_MS = 45_000;

export type PollErrorDisposition =
  | { kind: "offline" }
  | { kind: "transient"; connectivity: "provider_unreachable" | "online" }
  | { kind: "definite_retry" }
  | { kind: "definite_give_up"; error: unknown };

/**
 * 画布轮询与主进程 pollTaskToTerminal 共用的唯一「查结果报错怎么判」：
 * - 系统断网 → offline（停表，清零非瞬态连续计时）；
 * - 连不上供应商 / 429 / 5xx（isTransientPollError 为真）→ transient（总预算照扣，清零非瞬态连续计时）；
 * - 其余（供应商明确说不行：401/403/404/400 等）→ 连续满 45 秒就带着该次原话落待取回；中间查成一次或换成暂时性的，重新计。
 */
export function createPollErrorTracker(now: () => number = Date.now) {
  let definiteStreakStartedAt: number | null = null;
  return {
    reset(): void {
      definiteStreakStartedAt = null;
    },
    onError(error: unknown, isOnline?: () => boolean): PollErrorDisposition {
      const connectivity = classifyPollConnectivity({ isOnline, error });
      if (connectivity === "offline") {
        definiteStreakStartedAt = null;
        return { kind: "offline" };
      }
      if (connectivity === "provider_unreachable" || isTransientPollError(error)) {
        definiteStreakStartedAt = null;
        return { kind: "transient", connectivity };
      }
      const at = now();
      if (definiteStreakStartedAt === null) definiteStreakStartedAt = at;
      if (at - definiteStreakStartedAt >= DEFINITE_POLL_FAILURE_GRACE_MS) {
        return { kind: "definite_give_up", error };
      }
      return { kind: "definite_retry" };
    },
  };
}

/** 联网或系统从休眠唤醒（powerMonitor resume）时立即唤醒所有等待中的轮询。 */
export function notifyNetworkWake(reason: NetworkWakeReason): void {
  for (const listener of [...wakeListeners]) {
    try {
      listener(reason);
    } catch {
      /* one listener must not block sibling polls from waking */
    }
  }
}

export function subscribeNetworkWake(listener: (reason: NetworkWakeReason) => void): () => void {
  wakeListeners.add(listener);
  return () => {
    wakeListeners.delete(listener);
  };
}

/** 等一段时间，或被联网 / 系统唤醒提前叫醒；不留悬挂定时器与监听。 */
export function waitForPollOrWake(
  ms: number,
  options: {
    signal?: AbortSignal;
    sleep?: (ms: number) => Promise<void>;
    unref?: boolean;
    subscribeWake?: (listener: (reason: NetworkWakeReason) => void) => () => void;
  } = {},
): Promise<{ woken: boolean; reason?: NetworkWakeReason }> {
  const { signal, sleep, unref } = options;
  const subscribe = options.subscribeWake ?? subscribeNetworkWake;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribeWake: (() => void) | undefined;
    const dispose = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      unsubscribeWake?.();
      unsubscribeWake = undefined;
      signal?.removeEventListener("abort", onAbort);
    };
    const finish = (result: { woken: boolean; reason?: NetworkWakeReason }) => {
      if (settled) return;
      settled = true;
      dispose();
      resolve(result);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      dispose();
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    unsubscribeWake = subscribe((reason) => finish({ woken: true, reason }));
    if (settled) return;
    const wait = sleep
      ? Promise.resolve().then(() => {
        signal?.throwIfAborted();
        return sleep(ms);
      })
      : new Promise<void>((done) => {
        timer = setTimeout(done, ms);
        if (unref) timer.unref?.();
      });
    void wait.then(
      () => finish({ woken: false }),
      (error: unknown) => {
        if (settled) return;
        settled = true;
        dispose();
        reject(error);
      },
    );
  });
}

type BackoffOptions = {
  initialDelayMs: number;
  maxDelayMs?: number;
  horizonMs?: number;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  unref?: boolean;
  /** 收到联网/唤醒事件时提前结束当前等待，立刻接着问。 */
  wakeOnNetwork?: boolean;
  subscribeWake?: (listener: (reason: NetworkWakeReason) => void) => () => void;
};

type RetryOptions = BackoffOptions & {
  retries: number;
  shouldRetry?: (error: unknown) => boolean;
  /** Override the wait after a failed attempt, or return null to stop. */
  delayAfterFailure?: (error: unknown, attempt: number) => number | null;
};

/** Zero-based exponential sequence for schedulers which own the timer or must reset the sequence. */
export function exponentialBackoffMs(initialDelayMs: number, step: number, capMs = Infinity): number {
  return initialDelayMs === 0 ? 0 : Math.min(capMs, initialDelayMs * 2 ** step);
}

function waitForRetry(ms: number, options: BackoffOptions): Promise<void> {
  if (ms <= 0 && !options.sleep) {
    options.signal?.throwIfAborted();
    return Promise.resolve();
  }
  if (options.wakeOnNetwork || options.subscribeWake) {
    return waitForPollOrWake(ms, options).then(() => undefined);
  }
  const { signal, sleep, unref } = options;
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const dispose = () => {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      dispose();
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const wait = sleep ? Promise.resolve().then(() => {
      signal?.throwIfAborted();
      return sleep(ms);
    }) : new Promise<void>((done) => {
      timer = setTimeout(done, ms);
      if (unref) timer.unref?.();
    });
    void wait.then(() => { dispose(); resolve(); }, (error: unknown) => { dispose(); reject(error); });
  });
}

/** Let p-retry drive attempts; only bridge waits needing a custom clock, cancellation, or clipping. */
export function retryWithBackoff<T>(
  action: (attempt: number) => T | Promise<T>,
  options: RetryOptions,
): Promise<T> {
  return runWithBackoff(action, options, false);
}

function runWithBackoff<T>(
  action: (attempt: number) => T | Promise<T>,
  options: RetryOptions,
  finalReadAtHorizon: boolean,
): Promise<T> {
  const { signal, retries, horizonMs, initialDelayMs, maxDelayMs = Infinity, shouldRetry, delayAfterFailure } = options;
  const now = options.now ?? Date.now;
  const deadline = horizonMs === undefined ? Infinity : now() + horizonMs;
  const forever = retries === Infinity;
  const customWait = forever || signal !== undefined || options.sleep !== undefined || horizonMs !== undefined || delayAfterFailure !== undefined;
  // p-retry v4 annotates its thrown Error and has its own TypeError policy. A local marker
  // keeps the caller's classification and exact thrown value, including frozen errors.
  const retryMarker = new Error("Retry requested");
  let failure: unknown;
  return pRetry(async (attempt) => {
    try {
      signal?.throwIfAborted();
      if (attempt > 1 && !finalReadAtHorizon && deadline !== Infinity && now() >= deadline) throw failure;
      const value = await action(attempt);
      signal?.throwIfAborted();
      return value;
    } catch (error) {
      if (error instanceof pRetry.AbortError && !signal?.aborted) throw error;
      failure = error;
      throw retryMarker;
    }
  }, {
    retries: forever ? 1024 : retries,
    forever,
    minTimeout: customWait ? 0 : Math.min(initialDelayMs, maxDelayMs),
    maxTimeout: customWait || initialDelayMs === 0 ? 0 : maxDelayMs,
    unref: options.unref,
    onFailedAttempt: async ({ attemptNumber }) => {
      signal?.throwIfAborted();
      if ((failure as Error | null)?.name === "AbortError" ||
          attemptNumber > retries || (shouldRetry && !shouldRetry(failure))) throw failure;
      if (!customWait) return;
      const remaining = deadline === Infinity ? Infinity : deadline - now();
      if (remaining <= 0) throw failure;
      const delay = delayAfterFailure
        ? delayAfterFailure(failure, attemptNumber)
        : exponentialBackoffMs(initialDelayMs, attemptNumber - 1, maxDelayMs);
      if (delay === null) throw failure;
      await waitForRetry(Math.min(delay, remaining), options);
      // v4 owns the next attempt and adds a minimum timer tick after the injected wait.
      signal?.throwIfAborted();
      if (!finalReadAtHorizon && deadline !== Infinity && now() >= deadline) throw failure;
    },
  });
}

/** After a positive clipped wait, preserve the final read at the observation boundary unless disabled. */
export async function pollWithBackoff<T>(
  read: () => T | Promise<T>,
  shouldContinue: (value: T) => boolean,
  options: BackoffOptions & {
    horizonMs: number;
    delayAfterFailure?: (error: unknown, attempt: number) => number | null;
    /** 默认 true（到边界补查一次）；严格预算路径（如试跑 40s 共享预算）传 false，到点即停不超发。 */
    finalReadAtHorizon?: boolean;
  },
): Promise<T> {
  const pending = new Error("Poll is pending");
  let last: T;
  try {
    return await runWithBackoff(async () => {
      last = await read();
      if (shouldContinue(last)) throw pending;
      return last;
    }, {
      ...options,
      retries: Infinity,
      shouldRetry: (error) =>
        error === pending && (options.initialDelayMs > 0 || options.delayAfterFailure !== undefined),
    }, options.finalReadAtHorizon ?? true);
  } catch (error) {
    if (error === pending) return last!;
    throw error;
  }
}
