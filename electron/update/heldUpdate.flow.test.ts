// 目标：查清楚对某类电脑有毛病的那一版，不推给那类电脑、也不反复提示；别的电脑照常收到；解除后都收得到。
// 目标：打开「抢先体验」的人不用排队先拿到新版，随时退得回上一版。
//
// 真的：electron-updater 自己的检查（系统版本够不够、放量轮没轮到、比不比当前新）、提醒记忆文件、autoUpdater.ts。
// 假的只有：electron、更新服务器回的那份版本信息、下载安装包那一下。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NOTHING_PAUSED, type HeldUpdate } from "../shared/contracts/pausedFeatures";
import type { UpdateReminderMemory, UpdaterState } from "../shared/updateReminder";

type Handler = (event: unknown, payload?: unknown) => unknown;

/** 抽签抽到最后一号：放量不到百分之百就轮不到。 */
const LAST_IN_LINE = "00000000-0000-4000-8000-0000ffffffff";
const HERE: HeldUpdate = { version: "0.26.0", platform: "win32", arch: "x64" };

let root = "";
let latest: Record<string, unknown> = {};

async function open(version = "0.25.1") {
  vi.resetModules();
  const handlers = new Map<string, Handler>();
  const opened: string[] = [];
  const drains = new Map<string, () => unknown>();
  vi.doMock("electron", () => ({
    app: { isPackaged: true, getName: () => "Nomi", getVersion: () => version },
    BrowserWindow: { getAllWindows: () => [] },
    ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) },
    shell: { openExternal: async (url: string) => { opened.push(url); } },
  }));
  vi.doMock("../i18n", () => ({ desktopT: (key: string) => key }));
  vi.doMock("../ipcSenderGuard", () => ({ assertTrustedSender: vi.fn() }));
  vi.doMock("../telemetry/telemetryOutbox", () => ({ recordTelemetryEvent: vi.fn() }));
  vi.doMock("../backgroundLaunch", () => ({ hasInFlightProductionWork: () => false }));
  vi.doMock("../mainWindowPresence", () => ({ markMainWindowQuitting: vi.fn() }));
  vi.doMock("../settings/settingsRoot", () => ({ getSettingsRoot: () => root }));
  vi.doMock("../quitTeardown", () => ({
    registerQuitDrain: (name: string, drain: () => unknown) => { drains.set(name, drain); return () => drains.delete(name); },
    registerQuitStartProbe: vi.fn(), quitStartProbeResult: () => false,
  }));
  const { NsisUpdater } = await import("electron-updater/out/NsisUpdater");
  const updater = new NsisUpdater(null, {
    version, name: "Nomi", isPackaged: true, appUpdateConfigPath: "", userDataPath: root, baseCachePath: root,
    whenReady: async () => undefined, quit: vi.fn(), relaunch: vi.fn(), onQuit: vi.fn(),
  });
  updater.setFeedURL({ provider: "custom", updateProvider: class { setRequestHeaders() {} async getLatestVersion() { return latest; } } } as never);
  let finishDownload = () => {};
  vi.spyOn(updater, "downloadUpdate").mockImplementation(() => new Promise((resolve) => {
    finishDownload = () => { updater.emit("update-downloaded", { ...latest, downloadedFile: installer() } as never); resolve([]); };
  }));
  const install = vi.spyOn(updater, "install").mockReturnValue(true);
  const checks = vi.spyOn(updater, "checkForUpdates");
  vi.doMock("electron-updater", () => ({ autoUpdater: updater }));

  const paused = await import("./pausedFeatures");
  const mod = await import("./autoUpdater");
  mod.registerUpdaterIpc();
  mod.startAutoUpdateCheck();
  const call = <T,>(channel: string, payload?: unknown) => handlers.get(channel)!({ sender: { id: 1, once: vi.fn() } }, payload) as Promise<T>;
  const snapshot = () => call<{ state: UpdaterState; memory: UpdateReminderMemory }>("nomi:update:snapshot");
  return {
    call, install, opened, updater,
    hold: (...heldUpdates: HeldUpdate[]) => paused.adoptPausedList({ ...NOTHING_PAUSED, heldUpdates }, Date.now()),
    finishDownload: () => finishDownload(),
    /** 界面此刻显示哪一版可更新；没有就是 null。 */
    offered: async () => (await snapshot()).state.latestVersion,
    phase: async () => (await snapshot()).state.phase,
    memory: async () => (await snapshot()).memory,
    check: () => call("nomi:update:check"),
    /** 时间走过去，走过的自动检查都查完。返回一共查过几次。 */
    wait: async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      await Promise.all(checks.mock.results.map(({ value }) => value));
      return checks.mock.calls.length;
    },
    quit: async () => { for (const drain of drains.values()) await drain(); },
  };
}

function installer(): string {
  const file = path.join(root, "Nomi-Setup-0.26.0.exe");
  fs.writeFileSync(file, "installer");
  return file;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-held-"));
  fs.writeFileSync(path.join(root, ".updaterId"), LAST_IN_LINE);
  latest = { version: "0.26.0", files: [], releaseNotes: null };
  vi.stubEnv("NOMI_E2E", "");
  vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" }, arch: { value: "x64" } }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
  fs.rmSync(root, { recursive: true, force: true });
});

it("停住这一版：这台电脑看不到它，自己点检查也说已是最新；没被停的电脑照常看到", async () => {
  const app = await open();
  app.hold(HERE);
  expect(await app.check()).toEqual({ ok: true });
  expect(await app.offered()).toBeNull();
  expect(await app.phase()).toBe("up-to-date");

  app.hold({ ...HERE, arch: "arm64" });
  await app.check();
  expect(await app.offered()).toBe("0.26.0");
});

it("已经提示出来了才停住：提示当场收回；解除后再推一次", async () => {
  const app = await open();
  await app.check();
  expect(await app.offered()).toBe("0.26.0");
  app.hold(HERE);
  expect(await app.offered()).toBeNull();
  app.hold();
  await app.check();
  expect(await app.offered()).toBe("0.26.0");
});

it("后台自动检查：停住期间一次都不提示，解除后自己又提示一次", async () => {
  vi.useFakeTimers();
  const app = await open();
  expect(await app.wait(31_000)).toBe(1);
  expect(await app.offered()).toBe("0.26.0");
  app.hold(HERE);
  expect(await app.wait(6 * 60 * 60 * 1000)).toBe(2);
  expect(await app.offered()).toBeNull();
  app.hold();
  expect(await app.wait(6 * 60 * 60 * 1000)).toBe(3);
  expect(await app.offered()).toBe("0.26.0");
});

it("下到一半停住：下完也不装、不报错；解除后重新点一次就能装上", async () => {
  const app = await open();
  await app.check();
  const downloading = app.call("nomi:update:download");
  await vi.waitFor(() => expect(app.updater.downloadUpdate).toHaveBeenCalled());
  app.hold(HERE);
  app.finishDownload();
  await downloading;
  expect(await app.phase()).toBe("up-to-date");
  await app.quit();
  expect(app.install).not.toHaveBeenCalled();

  app.hold();
  await app.check();
  const again = app.call("nomi:update:download");
  await vi.waitFor(() => expect(app.updater.downloadUpdate).toHaveBeenCalledTimes(2));
  app.finishDownload();
  await again;
  expect(await app.phase()).toBe("downloaded");
  await app.quit();
  expect(app.install).toHaveBeenCalledOnce();
});

it("下好了等着退出时装，这时停住：退出时不装；没停就照装", async () => {
  const app = await open();
  await app.check();
  const downloading = app.call("nomi:update:download");
  await vi.waitFor(() => expect(app.updater.downloadUpdate).toHaveBeenCalled());
  app.finishDownload();
  await downloading;
  app.hold({ ...HERE, platform: "darwin" });
  expect(await app.phase()).toBe("downloaded");
  app.hold(HERE);
  await app.quit();
  expect(app.install).not.toHaveBeenCalled();

  const next = await open();
  next.hold(HERE);
  expect(await next.offered()).toBeNull();
});

it.each([0, 1])("重试核对缓存时这一版被停住（有 %i 个任务）：不重启，之后空闲退出也不装", async (busy) => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const first = await open();
  await first.check();
  const downloading = first.call("nomi:update:download");
  await vi.waitFor(() => expect(first.updater.downloadUpdate).toHaveBeenCalledOnce());
  first.finishDownload();
  await downloading;
  first.install.mockReturnValue(false);
  await expect(first.quit()).rejects.toThrow("update installer did not start");
  expect(first.install).toHaveBeenCalledOnce();

  const app = await open();
  expect(await app.phase()).toBe("error");
  const restart = vi.spyOn(app.updater, "quitAndInstall").mockImplementation(() => {});
  await app.call("nomi:update:report-busy", 0);
  const retry = app.call("nomi:update:install");
  await vi.waitFor(() => expect(app.updater.downloadUpdate).toHaveBeenCalledOnce());
  await app.call("nomi:update:report-busy", busy);
  app.hold(HERE);
  app.finishDownload();
  const result = await retry;
  await app.call("nomi:update:report-busy", 0);
  await app.quit();

  expect(restart).not.toHaveBeenCalled();
  expect(app.install).not.toHaveBeenCalled();
  expect(result).toEqual({ ok: false, reason: "superseded" });
  expect(await app.offered()).toBeNull();
  expect(JSON.parse(fs.readFileSync(path.join(root, "update-reminder.json"), "utf8")).pendingInstall).toBeNull();
});

it("抢先体验：没轮到的人照常排队；打开开关就先拿到，关了又回去排队；被停住的那一版谁都拿不到", async () => {
  latest = { ...latest, stagingPercentage: 10 };
  const app = await open();
  await app.check();
  expect(await app.offered()).toBeNull();
  expect(await app.call("nomi:update:set-early-access", true)).toMatchObject({ earlyAccess: true });
  await app.check();
  expect(await app.offered()).toBe("0.26.0");
  app.hold(HERE);
  await app.check();
  expect(await app.offered()).toBeNull();
  app.hold();
  await app.call("nomi:update:set-early-access", false);
  await app.check();
  expect(await app.offered()).toBeNull();
});

it("抢先装上以后，记得从哪一版来：给得出那一版的安装包，退回时顺手离开抢先体验", async () => {
  await (await open("0.25.1")).call("nomi:update:set-early-access", true);
  const newer = await open("0.26.0");
  expect(await newer.memory()).toMatchObject({ earlyAccess: true, rollbackVersion: "0.25.1" });
  expect(await newer.call("nomi:update:open-rollback")).toMatchObject({ earlyAccess: false, rollbackVersion: "0.25.1" });
  expect(newer.opened).toEqual(["https://github.com/aqm857886159/Nomi/releases/download/v0.25.1/Nomi-windows-setup.exe"]);

  const back = await open("0.25.1");
  expect(await back.memory()).toMatchObject({ earlyAccess: false, rollbackVersion: null, updatedCard: null });
  // 退回来的人以后正常更新，照样算一次更新，出「已更新」卡；没开抢先体验就没有退回这一项。
  const later = await open("0.26.1");
  expect(await later.memory()).toMatchObject({ rollbackVersion: null, updatedCard: { fromVersion: "0.25.1", toVersion: "0.26.1" } });
});
