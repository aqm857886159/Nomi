import fs from "node:fs";
import { app, ipcMain, shell } from "electron";
import { desktopT } from "../i18n";
import { buildDownloadPageUrl, buildRollbackUrl } from "./downloadPage";

import { assertTrustedSender } from "../ipcSenderGuard";
import { recordTelemetryEvent } from "../telemetry/telemetryOutbox";
import { isAutomatedLaunch } from "../telemetry/telemetryEvents";
import { projectDomainProblem, type NomiProblemIdentity } from "../shared/observability/errorTaxonomy";
import { recordTaskSettlement } from "../telemetry/taskSettlement";
import type { TelemetryResult } from "../shared/contracts/telemetry";
import { AUTO_CHECK_FIRST_DELAY_MS, classifyUpdateError, createAutoCheckScheduler, createVersionNotifyGate, describeUpdateFailure } from "./autoCheck";
import { hasInFlightProductionWork } from "../backgroundLaunch";
import type { WorkspaceRelocation } from "../workspace/workspaceSyncBaseline";
import { markMainWindowQuitting } from "../mainWindowPresence";
import { createInstallGate, type UpdaterInstaller } from "./installGate";
import { createInstallOnQuit } from "./installOnQuit";
import { isUpdateHeld, onPausedChange } from "./pausedFeatures";
import { createUpdateBusyGate } from "./updateBusyGate";
import { digestReleaseNotesHtml } from "../shared/releaseNotesDigest";
import { currentUpdaterState, publishUpdateEvent } from "./updateHub";
import { openUpdateReminderStore, type UpdateReminderStore } from "./updateReminderStore";
import { quitStartProbeResult, registerQuitDrain, registerQuitStartProbe } from "../quitTeardown";
import type { UpdateInfo } from "electron-updater";
import type { UpdateSources } from "./updateSources";
import { buildReleaseNotesUrl, EMPTY_UPDATE_MEMORY, withReleaseShowcase, type UpdaterErrorStage, type UpdateSnapshot, type VersionNotes } from "../shared/updateReminder";
// 版本号 + 检查更新 + 一键更新（功能需求 1/2/3）。
// 去哪儿查、从哪儿下在 updateSources.ts：先我们自己的域名，不通就 GitHub。
// 下载与安装都由用户显式触发（P2 用户掌控）：点「下载更新」= 同意更新，下好后下次退出时自动装
// （installOnQuit.ts，走退出唯一 owner 的排空项）；autoInstallOnAppQuit 保持关，库自己不订阅 quit。

type AppInfo = {
  version: string;
  platform: NodeJS.Platform;
  arch: string;
  // macOS 的 Squirrel.Mac 强制校验代码签名，未签名包无法就地装（electron-builder 官方：
  // "macOS application must be signed in order for auto updating to work"）。当前包未签名，
  // 故 darwin 下走「检测到新版→开浏览器手动下载」兜底；Windows NSIS 未签名也能就地装。
  // 真相源在主进程，UI 纯 derive，别在渲染层 hardcode 平台分支。
  canAutoInstall: boolean;
  canCheckUpdates: boolean;
};

// 未签名 mac 无法就地自动安装；其余平台（Windows NSIS）可以。
const CAN_AUTO_INSTALL = process.platform !== "darwin";
const CAN_CHECK_UPDATES = app.getName().trim().toLowerCase() === "nomi";

function trackUpdate(action: "check" | "download" | "install", result: Exclude<TelemetryResult, "cancel">, startedAt: number, problem = projectDomainProblem("update", "unknown") as NomiProblemIdentity): void {
  const outcome = result === "failure" ? { result, ...problem } : { result };
  // Installer handoff is synchronous. The next launch supplies the actual installation outcome.
  if (action !== "install" || result === "failure") recordTaskSettlement(`app.update.${action}`, Date.now() - startedAt, outcome);
  const props = { action, ...outcome };
  recordTelemetryEvent({ eventName: "update.action", props }, app.getVersion());
}

// 自动检查是「静默」的：不闪「检查中」、不报错、没有新版不吭声，只有发现新版才走现有角标。
// 手动检查（点按钮）行为不变。silentCheck 只在自动检查进行时为 true。
let silentCheck = false;
let manualCheckInFlight = false;
// 下载已开始或已下载完：自动检查不再插手（再广播 checking 会冲掉「已下载」状态）。
let downloadStarted = false;
const notifyGate = createVersionNotifyGate();

function describeError(error: unknown): string {
  if (error == null) return desktopT("common.unknownError");
  if (error instanceof Error) return error.message || String(error);
  return String(error);
}

// 当前正在做的是哪一步：错误事件带上它，界面的「重试」才能直接重做失败的那一步（一次点击生效）。
let stage: UpdaterErrorStage = "check";
let downloadInFlight = false;
let installRequested = false;
// 正在下的那一版被停住了：不再报进度、不报错、下完也不装。
let downloadWithdrawn = false;
let loadedUpdater: Awaited<ReturnType<typeof loadAutoUpdater>> | null = null;
let updateSources: UpdateSources | null = null;
let reminderStore: UpdateReminderStore | null = null;

function publishError(error: unknown, at: UpdaterErrorStage = stage): void {
  publishUpdateEvent({ type: "error", message: describeError(error), stage: at, reason: describeUpdateFailure(error) });
}

/** 从 electron-updater 给的 releaseNotes（单段 HTML，或 fullChangelog 下每个新版本一段）摘出每个版本的两种语言摘要。 */
function toVersionNotes(info: UpdateInfo): VersionNotes[] {
  const raw = info.releaseNotes;
  const notes = typeof raw === "string"
    ? [digestReleaseNotesHtml(raw, info.version)]
    : (raw ?? []).filter((entry) => entry.note).map((entry) => digestReleaseNotesHtml(entry.note ?? "", entry.version));
  return withReleaseShowcase(notes, info.version, (info as UpdateInfo & { releaseShowcase?: unknown }).releaseShowcase);
}

/** 安装包大小：Windows 取 .exe 那一项，其余取最大的一项；更新信息没给就返回 null（界面不写这一行）。 */
function installerSizeBytes(info: UpdateInfo): number | null {
  const files = (info.files ?? []).filter((file) => typeof file.size === "number" && file.size > 0);
  if (!files.length) return null;
  const exe = files.find((file) => /\.exe$/i.test(file.url));
  return (exe ?? files.reduce((largest, file) => ((file.size ?? 0) > (largest.size ?? 0) ? file : largest))).size ?? null;
}

const UPDATE_BUSY_PROBE = "update-busy";
const busySenders = new Set<number>();
const busyGate = createUpdateBusyGate({ hasMainBusy: hasInFlightProductionWork });
/**
 * 「有活在跑」的唯一真相：主进程自己的活（任务缓存、制作 Run、本次运行建的导出）+ 渲染层上报的活。
 * 关窗藏 / 退（mainWindowPresence）、后台冷启空闲退出、退出时装更新都读这一份，不另数。
 */
export const isProductionWorkBusy = (): boolean => busyGate.isBusyAtQuit();

// 只给原生选目录的复核。关窗、后台退出和升级始终使用上面的全局判断。
export const isWorkspacePickerBusy = (move?: WorkspaceRelocation): boolean =>
  move ? busyGate.hasRendererWork() || hasInFlightProductionWork(move) : isProductionWorkBusy();

const installOnQuit = createInstallOnQuit({
  registerDrain: registerQuitDrain,
  install: () => installGate.installIfIdleNow("quit"),
});

/** 全仓唯一的安装入口：判忙和调用库在同一个同步块里（见 installGate.ts）。 */
const installGate = createInstallGate({
  getUpdater: () => loadedUpdater as unknown as UpdaterInstaller | null,
  isBusy: (mode, senderId) => mode === "restart"
    ? busyGate.isBusyForInstall(senderId ?? -1)
    // 退出时：读退出开始那一刻的快照（owner 在任何排空项之前读的）+ 现在的读数；别的排空项 abort 导出之后也不会读到 0。
    : (quitStartProbeResult(UPDATE_BUSY_PROBE) ?? false) || busyGate.isBusyAtQuit(),
  // 调安装之前进入「退出中」：安装器先关窗、后发 before-quit，这期间来的叫回不建窗、不重开。
  markStarted: () => { markMainWindowQuitting("update-install"); installOnQuit.markInstallStarted(); },
  markFailed: () => installOnQuit.markInstallFailed(),
  onAttempt: (_mode, outcome) => { if (outcome !== "busy") trackUpdate("install", outcome === "started" ? "success" : "failure", Date.now()); },
});

let eventsWired = false;
// 启动时从磁盘恢复「上次没装上」的更新时，后台静默地重新核对缓存包，这期间库的事件不广播给界面。
let quietPrepare = false;
let autoUpdaterPromise: Promise<typeof import("electron-updater")["autoUpdater"]> | null = null;

function wireUpdaterEvents(autoUpdater: typeof import("electron-updater")["autoUpdater"]): void {
  if (eventsWired) return;
  eventsWired = true;
  autoUpdater.on("checking-for-update", () => { if (!silentCheck) publishUpdateEvent({ type: "checking" }); });
  autoUpdater.on("update-available", (info) => {
    if (quietPrepare) return;
    if (!notifyGate.shouldNotify(info.version, silentCheck)) return;
    publishUpdateEvent({
      type: "available",
      version: info.version,
      notes: toVersionNotes(info),
      sizeBytes: installerSizeBytes(info),
      releaseUrl: buildReleaseNotesUrl(info.version),
    });
  });
  autoUpdater.on("update-not-available", () => { if (!silentCheck) publishUpdateEvent({ type: "up-to-date" }); });
  autoUpdater.on("download-progress", (progress) =>
    quietPrepare || downloadWithdrawn ? undefined : publishUpdateEvent({ type: "progress", percent: Math.max(0, Math.min(100, Math.round(progress.percent))) }));
  autoUpdater.on("update-downloaded", (info) => {
    if (downloadWithdrawn) return;
    installOnQuit.markDownloaded();
    // 同意 + 已下载的目标版本和缓存路径落盘：进程退出后「退出时安装」的意愿不会跟着内存一起丢。
    reminderStore?.rememberDownloaded({ version: info.version, file: (info as { downloadedFile?: string }).downloadedFile ?? "" });
    if (!quietPrepare) publishUpdateEvent({ type: "downloaded", version: info.version });
  });
  autoUpdater.on("error", (error) => {
    // 下载失败由等着它的那一步来报：从我们的域名下不动时还要换 GitHub 再下，那时还不算失败。
    if (silentCheck || stage === "download") return;
    if (stage === "install") { installRequested = false; installOnQuit.markInstallFailed(); }
    publishError(error);
  });
}

async function loadAutoUpdater(): Promise<typeof import("electron-updater")["autoUpdater"]> {
  autoUpdaterPromise ??= Promise.all([import("electron-updater"), import("./updateSources")]).then(([{ autoUpdater }, { connectUpdateSources }]) => {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    // 跳了几版的用户要在「已更新」卡里看到每一版改了什么：让库返回当前版本之后每个版本的说明。
    autoUpdater.fullChangelog = true;
    // electron-updater 默认日志器会刷屏 + 抢崩溃日志，错误统一走事件透传给用户，关掉它。
    autoUpdater.logger = null;
    // 「不推给谁」和「先给谁」都接在库自己留的两个口上：先加我们那一句，剩下的照它原来的判断（系统版本够不够、放量轮没轮到）。
    const isSupported = autoUpdater.isUpdateSupported;
    const isInRollout = autoUpdater.isUserWithinRollout;
    autoUpdater.isUpdateSupported = (info) => !isUpdateHeld(info.version) && isSupported(info);
    autoUpdater.isUserWithinRollout = (info) => reminderStore?.memory().earlyAccess || isInRollout(info);
    updateSources = connectUpdateSources(autoUpdater);
    wireUpdaterEvents(autoUpdater);
    loadedUpdater = autoUpdater;
    return autoUpdater;
  });
  return autoUpdaterPromise;
}

async function downloadUpdate(): Promise<void> {
  await loadAutoUpdater();
  await updateSources?.download(() => downloadWithdrawn);
}

/** 打包的正式版才自动检查；开发版、RC / 预览并行版、自动化启动都不查。 */
const autoCheckScheduler = createAutoCheckScheduler({
  enabled: () => app.isPackaged && CAN_CHECK_UPDATES && !isAutomatedLaunch(),
  busy: () => manualCheckInFlight || downloadStarted,
  run: async () => {
    silentCheck = true;
    try {
      const autoUpdater = await loadAutoUpdater();
      await autoUpdater.checkForUpdates();
    } finally {
      silentCheck = false;
    }
  },
});

/**
 * 上次同意并下载好、却没装上（装包程序起不来是异步报错，进程已退出，拿不到）：
 * 启动时如果当前版本还低于目标版本、缓存包还在，就把「退出时安装」重新设好——核对缓存用库自己的
 * check + downloadUpdate（缓存命中不会重下），不自己写更新器能力。返回错误对象，null = 成功。
 */
type PrepareResult = { kind: "ready" } | { kind: "superseded" } | { kind: "failed"; error: unknown };

async function prepareCachedInstall(version: string): Promise<PrepareResult> {
  quietPrepare = true;
  silentCheck = true;
  try {
    const updater = await loadAutoUpdater();
    const result = await updater.checkForUpdates();
    if (!result?.isUpdateAvailable || result.updateInfo.version !== version) {
      // 缓存的那一版已经不是最新，或这一版现在不推给这台电脑了：旧的待装记录作废，走正常的「有新版 / 已是最新」流程，
      // 不再反复显示「上次没装上」。
      installOnQuit.revoke();
      reminderStore?.clearPendingInstall();
      if (result?.isUpdateAvailable) {
        publishUpdateEvent({
          type: "available",
          version: result.updateInfo.version,
          notes: toVersionNotes(result.updateInfo),
          sizeBytes: installerSizeBytes(result.updateInfo),
          releaseUrl: buildReleaseNotesUrl(result.updateInfo.version),
        });
      } else {
        publishUpdateEvent({ type: "up-to-date" });
      }
      return { kind: "superseded" };
    }
    installOnQuit.consent();
    downloadWithdrawn = false;
    await downloadUpdate();
    if (downloadWithdrawn) return { kind: "superseded" };
    installOnQuit.markDownloaded();
    return { kind: "ready" };
  } catch (error) {
    installOnQuit.revoke();
    return { kind: "failed", error };
  } finally {
    quietPrepare = false;
    silentCheck = false;
  }
}

/** 启动时：把磁盘上记着的「上次没装上」恢复成界面状态（胶囊「上次没装上，点一下重试」），稍后在后台重新设好退出时安装。 */
function restorePendingInstall(): void {
  const pending = reminderStore?.pendingInstall();
  if (!pending) return;
  if (!pending.file || !fs.existsSync(pending.file)) {
    reminderStore?.clearPendingInstall(); // 缓存包已经没了：没有东西可装，别让界面撒谎
    return;
  }
  const remembered = reminderStore?.pendingNotes() ?? [];
  publishUpdateEvent({ type: "available", version: pending.version, notes: remembered, sizeBytes: null, releaseUrl: buildReleaseNotesUrl(pending.version) });
  publishUpdateEvent({ type: "error", message: "", stage: "install", reason: "other" });
  const timer = setTimeout(() => { void prepareCachedInstall(pending.version); }, AUTO_CHECK_FIRST_DELAY_MS);
  timer.unref?.();
}

/**
 * 名单停住了正显示着、正下着或已经下好的那一版：收回来，当它没来过，不提示、退出时也不装。
 * 解除以后，下一次自动检查照常再推一次（安装包还在本机，不用重下）。
 */
function withdrawHeldUpdate(): void {
  const versions = [currentUpdaterState().latestVersion, reminderStore?.pendingInstall()?.version];
  if (installRequested || !versions.some((version) => version && isUpdateHeld(version))) return;
  installOnQuit.revoke();
  reminderStore?.clearPendingInstall();
  downloadStarted = false;
  downloadWithdrawn = true;
  notifyGate.forget();
  publishUpdateEvent({ type: "up-to-date" });
}

export function startAutoUpdateCheck(): void {
  onPausedChange(withdrawHeldUpdate);
  withdrawHeldUpdate();
  if (app.isPackaged && CAN_CHECK_UPDATES && !isAutomatedLaunch()) restorePendingInstall();
  autoCheckScheduler.start();
}

function pendingFromState(): { fromVersion: string; toVersion: string; notes: readonly VersionNotes[] } | null {
  const state = currentUpdaterState();
  if (!state.latestVersion) return null;
  return { fromVersion: app.getVersion(), toVersion: state.latestVersion, notes: state.notes };
}

export function registerUpdaterIpc(): void {
  reminderStore = openUpdateReminderStore(app.getVersion(), undefined, () => recordTaskSettlement("app.update.install", null, { result: "success" }));
  registerQuitStartProbe(UPDATE_BUSY_PROBE, () => busyGate.isBusyAtQuit());

  ipcMain.handle("nomi:app:version", (): AppInfo => ({
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    canAutoInstall: CAN_AUTO_INSTALL,
    canCheckUpdates: CAN_CHECK_UPDATES,
  }));

  // 渲染层挂载时补上已经发生的事（项目库页可能晚于「发现新版」事件才打开），再靠事件跟随。
  ipcMain.handle("nomi:update:snapshot", (event): UpdateSnapshot => {
    assertTrustedSender(event);
    return { state: currentUpdaterState(), memory: reminderStore?.memory() ?? EMPTY_UPDATE_MEMORY };
  });

  // 渲染层报「我这边还有几个排队 / 生成中的任务」：只报事实，能不能重启由主进程判。
  ipcMain.handle("nomi:update:report-busy", (event, count: unknown) => {
    assertTrustedSender(event);
    const senderId = event.sender.id;
    busyGate.report(senderId, typeof count === "number" ? count : 1);
    if (!busySenders.has(senderId)) {
      busySenders.add(senderId);
      event.sender.once("destroyed", () => { busySenders.delete(senderId); busyGate.forget(senderId); });
    }
    return { ok: true };
  });

  // 热修横幅 ✕ / 「已更新」卡 ✕：只记「看过了」，一次性。
  ipcMain.handle("nomi:update:dismiss", (event, payload: unknown) => {
    assertTrustedSender(event);
    const request = payload as { kind?: unknown; version?: unknown } | null;
    if (request?.kind === "banner" && typeof request.version === "string") return reminderStore?.dismissBanner(request.version) ?? null;
    if (request?.kind === "updated-card") return reminderStore?.dismissUpdatedCard() ?? null;
    return null;
  });

  // 「抢先体验」：开了就不用等放量轮到，每次新版先拿到；关了照常排队。
  ipcMain.handle("nomi:update:set-early-access", (event, enabled: unknown) => {
    assertTrustedSender(event);
    return reminderStore?.setEarlyAccess(enabled === true) ?? null;
  });

  // 退回抢先前的那一版：打开那一版的安装包，同时关掉抢先体验（不然装回去马上又推同一个新版）。
  ipcMain.handle("nomi:update:open-rollback", async (event) => {
    assertTrustedSender(event);
    const version = reminderStore?.memory().rollbackVersion;
    if (!version) return null;
    await shell.openExternal(buildRollbackUrl(version, process.platform, process.arch));
    return reminderStore?.setEarlyAccess(false) ?? null;
  });

  // 手动更新兜底（未签名 Mac）：把主进程已知的真实平台/架构交给官网，由官网直接启动对应安装包下载。
  ipcMain.handle("nomi:update:open-download", async (event) => {
    // shell.openExternal：能让任意内容驱动系统去打开外部 URL。
    assertTrustedSender(event);
    try {
      await shell.openExternal(buildDownloadPageUrl(process.platform, process.arch));
      const pending = pendingFromState();
      if (pending) reminderStore?.rememberPending(pending);
      return { ok: true };
    } catch (error) {
      publishError(error, "download");
      return { ok: false };
    }
  });

  ipcMain.handle("nomi:update:check", async (event) => {
    assertTrustedSender(event);
    // 未打包（dev）时 electron-updater 不可用——诚实回错，不假装能更新。
    // 开发版 / 非正式版不是「检查失败」：回错给界面，但不上报成 failure。
    if (!app.isPackaged) {
      publishUpdateEvent({ type: "error", message: desktopT("updater.devUnavailable"), stage: "check", reason: "other" });
      return { ok: false, reason: "not-packaged" };
    }
    if (!CAN_CHECK_UPDATES) return { ok: false, reason: "non-stable-build" };
    manualCheckInFlight = true;
    stage = "check";
    const startedAt = Date.now();
    try {
      const autoUpdater = await loadAutoUpdater();
      await autoUpdater.checkForUpdates();
      trackUpdate("check", "success", startedAt);
      return { ok: true };
    } catch (error) {
      publishError(error, "check");
      trackUpdate("check", "failure", startedAt, classifyUpdateError(error));
      return { ok: false };
    } finally {
      manualCheckInFlight = false;
    }
  });

  ipcMain.handle("nomi:update:download", async (event) => {
    assertTrustedSender(event);
    // 连点「下载更新」只开一次下载。
    if (downloadInFlight) return { ok: true };
    downloadInFlight = true;
    downloadStarted = true;
    downloadWithdrawn = false;
    stage = "download";
    // 点下载 = 同意更新：下好后下次退出时自动装；同时记下「从哪版到哪版 + 说明」，装好后第一次打开出「已更新」卡。
    installOnQuit.consent();
    const pending = pendingFromState();
    if (pending) reminderStore?.rememberPending(pending);
    const startedAt = Date.now();
    publishUpdateEvent({ type: "progress", percent: 0 });
    try {
      await downloadUpdate();
      trackUpdate("download", "success", startedAt);
      return { ok: true };
    } catch (error) {
      downloadStarted = false;
      installOnQuit.revoke();
      if (!downloadWithdrawn) publishError(error, "download");
      trackUpdate("download", "failure", startedAt, classifyUpdateError(error));
      return { ok: false };
    } finally {
      downloadInFlight = false;
    }
  });

  ipcMain.handle("nomi:update:install", async (event) => {
    // 装更新会立刻重启整个应用，是最强的一条控制权。
    assertTrustedSender(event);
    // 连点「重启以更新」只触发一次；还没下好不装；安装失败后（phase=error、stage=install）允许再点一次重试。
    const state = currentUpdaterState();
    const restored = !installOnQuit.isDownloaded() ? reminderStore?.pendingInstall() ?? null : null;
    const retryingInstall = state.phase === "error" && state.errorStage === "install" && (installOnQuit.isDownloaded() || restored !== null);
    if (installRequested || (state.phase !== "downloaded" && !retryingInstall)) return { ok: false };
    installRequested = true;
    let started = false;
    try {
      // ── 异步准备：全部在安装入口前面做完 ──
      // 上个进程留下的「没装上」：这个进程还没核对过缓存包，先核对（命中缓存不重下）。
      if (restored) {
        const prepared = await prepareCachedInstall(restored.version);
        if (prepared.kind === "superseded") return { ok: false, reason: "superseded" };
        if (prepared.kind === "failed") {
          publishError(prepared.error, "download");
          return { ok: false };
        }
      }
      await loadAutoUpdater();
      // ── 唯一安装入口：从这里开始到调用库之间没有 await；判忙在里面同步做（任务可能在上面的 await 期间开始）──
      stage = "install";
      const outcome = installGate.installIfIdleNow("restart", event.sender.id);
      if (outcome === "busy") return { ok: false, reason: "busy" };
      if (outcome === "failed") {
        publishError(new Error("update installer did not start"), "install");
        return { ok: false };
      }
      started = true;
      return { ok: true };
    } finally {
      if (!started) installRequested = false;
    }
  });
}
