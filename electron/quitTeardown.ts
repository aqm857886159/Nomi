export type QuitLifecycleEvent = { preventDefault: () => void };
/** Electron passes an Event to session-end listeners; the typings for powerMonitor `shutdown` omit it. */
type SystemSessionEndEvent = { preventDefault?: () => void };
interface SystemSessionEndSource {
  on(event: string, listener: (event?: SystemSessionEndEvent) => void): unknown;
}

export interface QuitLifecycleApp {
  on(event: "before-quit" | "will-quit", listener: (event: QuitLifecycleEvent) => void): unknown;
  on(event: "browser-window-created", listener: (event: unknown, window: SystemSessionEndSource) => void): unknown;
  whenReady(): Promise<unknown>;
  quit(): void;
  exit(code?: number): void;
  /** Electron `app.relaunch`: each call starts one more instance after exit, so only `finish` calls it, at most once. */
  relaunch?(): void;
}

type QuitReceiptEvent = "quit-step" | "quit-exit";
export type QuitDrainOptions = {
  required?: boolean;
  timeoutMs?: number;
  /**
   * Runs ONLY when the OS ends the session (Windows session-end, Linux shutdown), never on a normal quit
   * (will-quit skips critical entries). Nobody can confirm anything there and the whole budget is `CRITICAL_EXIT_TIMEOUT_MS`. It runs beside the built-in critical
   * chain, so it neither delays nor is delayed by the Agent lane close.
   */
  critical?: boolean;
};

type QuitDrain = {
  name: string;
  drain: () => void | Promise<void>;
  required: boolean;
  timeoutMs?: number;
  critical: boolean;
};

/**
 * 退出的最后一步，全程只有一个（装更新）：别的都存好、关干净以后才跑，谁登记得再晚也排不到它后面。
 * reopen = 退出以后要不要再打开；handOver(true) = 安装程序起来了，由它开，退出的主人不再自己开。
 */
export type QuitFinalStep = {
  name: string;
  run: (reopen: boolean, handOver: (taken: boolean) => void) => void | Promise<void>;
  timeoutMs: number;
};

export interface QuitTeardownDependencies {
  disposeBackgroundLifecycle(): void;
  stopDesktopCapabilityCore(): void;
  disposeDesktopLaneIpc(): Promise<void>;
  abortAllActiveExports(): number;
  onError?(stage: string, error: unknown): void;
  /** Receipts: one `quit-step` per built-in / registered drain, one `quit-exit` when the owner ends the process. */
  onReceipt?(event: QuitReceiptEvent, fields: Record<string, string | number>): void;
  timeoutMs?: number;
  /**
   * Operating-system session end that bypasses before-quit / will-quit.
   * Electron 43 typings (electron.d.ts, App `before-quit`): "On Windows, this event will not be
   * emitted if the app is closed due to a shutdown/restart of the system or a user logout."
   * Windows delivers BrowserWindow `query-session-end` / `session-end`; Linux delivers
   * powerMonitor `shutdown`. macOS logout/shutdown goes through the normal quit lifecycle.
   */
  systemSession?: { platform: NodeJS.Platform; powerMonitor: () => SystemSessionEndSource };
}

const registeredDrains = new Map<string, QuitDrain>();
// 「退出开始那一刻」的快照：排空项会改变世界（先 abort 导出、关窗口），后面的排空项再去读「现在忙不忙」
// 就读到被前一个排空项清掉的结果。要在退出开始时、跑任何排空项之前读一次，之后只读这份（修在 owner 边界，不在各排空项里补）。
const quitStartProbes = new Map<string, () => boolean>();
const quitStartResults = new Map<string, boolean>();
let quitRequested = false;
let teardownStarted = false;
let releaseTeardown: (() => void) | undefined;
let ownerApp: QuitLifecycleApp | undefined;
let requestedExitCode: number | undefined;
let finalStep: QuitFinalStep | null = null;
// 退出以后要不要再打开，只记在这里：点了「重启以更新」，或退出途中又被叫回来。由谁开（自己 / 安装程序）到最后才定。
let reopenWanted = false;
let exitWithCriticalDrains: ((reason: string) => void) | undefined;
const BUILTIN_FAST_DRAIN_TIMEOUT_CAP_MS = 250;
const BUILTIN_FAST_DRAIN_COUNT = 3;
// Unattended exits share one deadline across registered saves, export cancellation and lane close.
const CRITICAL_EXIT_TIMEOUT_MS = 500;

export function registerQuitDrain(name: string, drain: () => void | Promise<void>, options: QuitDrainOptions = {}): () => void {
  if (!name.trim()) throw new Error("quit drain name is required");
  const entry = { name, drain, required: options.required ?? true, timeoutMs: options.timeoutMs, critical: options.critical ?? false } satisfies QuitDrain;
  registeredDrains.set(name, entry);
  return () => { if (registeredDrains.get(name) === entry) registeredDrains.delete(name); };
}

export function setQuitFinalStep(step: QuitFinalStep | null): void {
  finalStep = step;
}

/** 登记一个「退出开始时」要读的布尔事实（如「还有导出 / 任务在跑吗」）；读不出来按 true。 */
export function registerQuitStartProbe(name: string, probe: () => boolean): () => void {
  if (!name.trim()) throw new Error("quit start probe name is required");
  quitStartProbes.set(name, probe);
  return () => { if (quitStartProbes.get(name) === probe) { quitStartProbes.delete(name); quitStartResults.delete(name); } };
}

/** 退出开始时那份快照；退出还没开始过就是 undefined。 */
export function quitStartProbeResult(name: string): boolean | undefined {
  return quitStartResults.get(name);
}

function sampleQuitStartProbes(keepTrue: boolean): void {
  for (const [name, probe] of quitStartProbes) {
    let value: boolean;
    try { value = probe(); } catch { value = true; }
    quitStartResults.set(name, keepTrue ? (quitStartResults.get(name) ?? false) || value : value);
  }
}

export function isQuitRequested(): boolean {
  return quitRequested;
}

function requireOwner(): QuitLifecycleApp {
  if (!ownerApp) throw new Error("quit owner is not installed");
  return ownerApp;
}

/**
 * Normal quit: Electron closes windows (close confirmation applies), then the owner drains.
 * reopen = 用户点的就是「重启」：不再问他要不要关，退出以后再打开。
 */
export function requestQuit(options: { exitCode?: number; reopen?: true } = {}): void {
  const app = requireOwner();
  if (options.exitCode !== undefined) requestedExitCode = options.exitCode;
  if (options.reopen) reopenWanted = true;
  app.quit();
}

/** The main-window owner was asked to bring the window back while the app is already quitting. */
export function reopenAfterExit(): void {
  reopenWanted = true;
}

export function isReopenWanted(): boolean {
  return reopenWanted;
}

/** Exit without asking anyone: bounded critical drains, then app.exit(0). */
export function exitWithoutConfirmation(reason: string): void {
  if (!exitWithCriticalDrains) throw new Error("quit owner is not installed");
  exitWithCriticalDrains(reason);
}

/**
 * Pre-boot immediate exit before single-instance lock, lifecycle, or quit owner is installed
 * (e.g. unexpected macOS Nomi Helper main-process launch, #1754). Keeps `app.exit` owned solely by quitTeardown.
 */
export function exitBeforeBoot(app: Pick<QuitLifecycleApp, "exit">, code = 0): void {
  app.exit(code);
}

/** A cancellable close confirmation may undo a before-quit request. */
export function resetQuitRequest(): void {
  if (!teardownStarted) {
    quitRequested = false;
    requestedExitCode = undefined;
    reopenWanted = false;
  }
}

/** Vitest isolation hook; the production owner is installed exactly once. @internal 只给测试用 */
export function resetQuitTeardownForTests(): void {
  registeredDrains.clear();
  quitStartProbes.clear();
  quitStartResults.clear();
  quitRequested = false;
  releaseTeardown?.();
  releaseTeardown = undefined;
  teardownStarted = false;
  ownerApp = undefined;
  requestedExitCode = undefined;
  finalStep = null;
  reopenWanted = false;
  exitWithCriticalDrains = undefined;
}

function report(onError: ((stage: string, error: unknown) => void) | undefined, stage: string, error: unknown): void {
  onError?.(stage, error);
}

type DrainOutcome = "done" | "timeout" | "failed";
type Receipt = QuitTeardownDependencies["onReceipt"];

async function runDrain(entry: QuitDrain, totalTimeoutMs: number, onError: QuitTeardownDependencies["onError"], onReceipt: Receipt): Promise<boolean> {
  const timeoutMs = Math.max(0, Math.min(entry.timeoutMs ?? totalTimeoutMs, totalTimeoutMs));
  const startedAt = Date.now();
  let outcome: DrainOutcome = "done";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), timeoutMs); });
  try {
    const result = await Promise.race([Promise.resolve().then(entry.drain).then(() => "done" as const), timeout]);
    if (result === "timeout") {
      outcome = "timeout";
      report(onError, `${entry.name}-timeout`, { timeoutMs, required: entry.required });
    }
  } catch (error) {
    outcome = "failed";
    report(onError, `${entry.name}-failed`, error);
  } finally {
    if (timer) clearTimeout(timer);
  }
  onReceipt?.("quit-step", { step: entry.name, outcome, ms: Date.now() - startedAt });
  return outcome === "timeout";
}

/** The only owner allowed to subscribe to Electron's quit lifecycle and to end the GUI process. */
export function installQuitTeardown(app: QuitLifecycleApp, dependencies: QuitTeardownDependencies): void {
  if (ownerApp) return;
  ownerApp = app;
  const ownerTimeoutMs = dependencies.timeoutMs ?? 3000;
  // The first three drains are synchronous bookkeeping and get a small cap. The lane
  // close is different: laneHost.close records the pending Agent turn before closing
  // its trace and harness, so it receives every millisecond left in the owner budget.
  // Scale the cap only for tiny test/embedded budgets so the three caps never exceed it.
  const fastTimeoutMs = Math.min(
    BUILTIN_FAST_DRAIN_TIMEOUT_CAP_MS,
    Math.max(1, Math.floor(ownerTimeoutMs / (BUILTIN_FAST_DRAIN_COUNT + 1))),
  );
  const backgroundLifecycle: QuitDrain = { name: "background-lifecycle", drain: dependencies.disposeBackgroundLifecycle, required: true, timeoutMs: fastTimeoutMs, critical: false };
  const capabilityCore: QuitDrain = { name: "capability-core", drain: dependencies.stopDesktopCapabilityCore, required: true, timeoutMs: fastTimeoutMs, critical: false };
  const activeExports: QuitDrain = {
    name: "active-exports",
    drain: () => {
      const aborted = dependencies.abortAllActiveExports();
      if (aborted > 0) report(dependencies.onError, "exports-aborted", { count: aborted });
    },
    required: true,
    timeoutMs: fastTimeoutMs,
    critical: true,
  };
  // workspace.close records the pending Agent turn under .nomi/agent-sessions before
  // trace/harness close, so it takes whatever budget remains.
  const desktopLane: QuitDrain = { name: "desktop-lane-ipc", drain: dependencies.disposeDesktopLaneIpc, required: true, critical: true };
  const criticalDrains = [activeExports, desktopLane];
  const { onError, onReceipt } = dependencies;
  let teardownStartedAt = 0;
  let deadlineAt = Infinity;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  let finished = false;
  let installerReopens = false;
  let unattended: { reason: string; timeoutMs: number; pending: Promise<boolean[]> } | undefined;

  const stop = () => {
    finished = true;
    if (deadlineTimer) clearTimeout(deadlineTimer);
  };
  releaseTeardown = stop;

  // Electron may ignore app.quit() inside the will-quit dispatch it just prevented (V-1125).
  // The owner always ends the GUI process once, including when the deadline wins.
  // Only the owner deadline can finish without a result from the drains.
  const finish = (drains?: { timedOut: boolean }): void => {
    if (finished) return;
    stop();
    if (!drains || drains.timedOut) {
      if (unattended) report(onError, "critical-exit-timeout", { reason: unattended.reason, timeoutMs: unattended.timeoutMs });
      else report(onError, "quit-timeout", { timeoutMs: ownerTimeoutMs });
    }
    const reason = unattended
      ? unattended.reason + (drains ? "" : "-deadline")
      : !drains ? "deadline" : drains.timedOut ? "step-timeout" : "completed";
    const code = unattended ? 0 : requestedExitCode ?? 0;
    onReceipt?.("quit-exit", { reason, code, ms: Date.now() - teardownStartedAt });
    if (reopenWanted && !installerReopens) app.relaunch?.();
    app.exit(code);
  };

  const armDeadline = (at: number): void => {
    if (deadlineAt <= at) return;
    deadlineAt = at;
    if (deadlineTimer) clearTimeout(deadlineTimer);
    deadlineTimer = setTimeout(finish, Math.max(0, at - Date.now()));
  };

  const drain = (entry: QuitDrain) => runDrain(entry, deadlineAt - Date.now(), onError, onReceipt);
  const drainToExit = async (entries: QuitDrain[]) => {
    let timedOut = false;
    for (const entry of entries) {
      if (finished) return;
      if (unattended && !entry.critical) {
        onReceipt?.("quit-step", { step: entry.name, outcome: "skipped", ms: 0 });
      } else if (await drain(entry)) {
        timedOut = true;
      }
    }
    const last = finalStep;
    if (last && !unattended && !finished) {
      const run = () => last.run(reopenWanted, (taken) => { installerReopens = taken; });
      if (await drain({ name: last.name, drain: run, required: true, timeoutMs: last.timeoutMs, critical: false })) timedOut = true;
    }
    // An unattended request can arrive during any step. Join it even after an earlier timeout.
    if (unattended && (await unattended.pending).some(Boolean)) timedOut = true;
    finish({ timedOut });
  };

  app.on("before-quit", () => {
    // 窗口还开着：渲染层报的排队 / 生成中任务此刻还在册。可能被「取消关闭」撤销，所以每次重新读。
    if (!teardownStarted) sampleQuitStartProbes(false);
    quitRequested = true;
  });

  app.on("will-quit", (event) => {
    if (finished) return;
    event.preventDefault();
    if (teardownStarted) return;
    teardownStarted = true;
    quitRequested = true;
    sampleQuitStartProbes(true); // 任何排空项开始之前：before-quit 时忙过的，到这里仍算忙
    teardownStartedAt = Date.now();
    armDeadline(teardownStartedAt + ownerTimeoutMs);
    const ordinary = [...registeredDrains.values()].filter((entry) => !entry.critical);
    // Optional drains never delay a normal exit.
    for (const entry of ordinary) if (!entry.required && !unattended) void drain(entry);
    void drainToExit([backgroundLifecycle, capabilityCore, ...criticalDrains, ...ordinary.filter((entry) => entry.required)]);
  });

  exitWithCriticalDrains = (reason) => {
    if (finished || unattended) return;
    const now = Date.now();
    const timeoutMs = Math.max(0, Math.min(deadlineAt - now, ownerTimeoutMs, CRITICAL_EXIT_TIMEOUT_MS));
    armDeadline(now + timeoutMs);
    // Start the registered work immediately, even if a normal drain is still running.
    const critical = [...registeredDrains.values()].filter((entry) => entry.critical);
    unattended = { reason, timeoutMs, pending: Promise.all(critical.map(drain)) };
    if (teardownStarted) return;
    teardownStarted = true;
    quitRequested = true;
    teardownStartedAt = now;
    void drainToExit(criticalDrains);
  };

  const session = dependencies.systemSession;
  if (session?.platform === "win32") {
    app.on("browser-window-created", (_event, window) => {
      // preventDefault keeps Windows waiting (it shows its "app is preventing shutdown" screen)
      // until the critical drains finish and the process exits.
      window.on("query-session-end", (event) => {
        if (!finished) event?.preventDefault?.();
        exitWithoutConfirmation("query-session-end");
      });
      window.on("session-end", () => { exitWithoutConfirmation("session-end"); });
    });
  } else if (session?.platform === "linux") {
    void app.whenReady().then(() => {
      // Electron 43 types this listener as `() => void`, but its docs (same d.ts entry) say
      // `e.preventDefault()` delays shutdown, and lib/browser/api/power-monitor.ts takes a logind
      // shutdown-delay lock (setListeningForShutdown) only so that preventDefault can work. The
      // native emitter passes the event as the first argument. Real Linux shutdown: unverified.
      session.powerMonitor().on("shutdown", (event) => {
        if (!finished) event?.preventDefault?.();
        exitWithoutConfirmation("shutdown");
      });
    });
  }
}
