import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { exitWithoutConfirmation, installQuitTeardown, quitStartProbeResult, registerQuitDrain, registerQuitStartProbe, reopenAfterExit, requestQuit, resetQuitTeardownForTests, setQuitFinalStep } from "../quitTeardown";
import { createInstallOnQuit } from "./installOnQuit";

// 走真实的退出 owner：装更新是不是真的排在最后、装完谁来重开，不靠假的登记自说自话。
type Listener = (event: { preventDefault: () => void }) => void;

function setup(options: { busy?: () => boolean; abortExports?: () => number } = {}) {
  const order: string[] = [];
  const listeners = new Map<string, Listener>();
  const app = {
    on: vi.fn((event: string, listener: Listener) => { listeners.set(event, listener); return app; }),
    whenReady: vi.fn(() => Promise.resolve()),
    quit: vi.fn(() => {
      listeners.get("before-quit")?.({ preventDefault: vi.fn() });
      listeners.get("will-quit")?.({ preventDefault: vi.fn() });
    }),
    relaunch: vi.fn(),
    exit: vi.fn(),
  };
  installQuitTeardown(app as never, {
    disposeBackgroundLifecycle: () => { order.push("background"); },
    stopDesktopCapabilityCore: () => { order.push("core"); },
    abortAllActiveExports: options.abortExports ?? (() => 0),
    disposeDesktopLaneIpc: async () => { order.push("lane"); },
  });
  const install = vi.fn((_silent: boolean, _reopen: boolean) => { order.push("install"); return true; });
  const updater = Object.assign(new EventEmitter(), { install });
  const attempts: boolean[] = [];
  const update = createInstallOnQuit({ setFinalStep: setQuitFinalStep, getUpdater: () => updater, isBusy: options.busy ?? (() => false), onAttempt: (started) => attempts.push(started) });
  const quit = async (reopen?: true) => {
    requestQuit(reopen ? { reopen } : {});
    await vi.waitFor(() => expect(app.exit).toHaveBeenCalledWith(0));
  };
  return { app, order, install, updater, update, attempts, quit };
}

describe("装更新是退出的最后一步", () => {
  beforeEach(() => resetQuitTeardownForTests());

  it("点了下载、下好了：退出时静默装，不重开", async () => {
    const { app, install, update, attempts, quit } = setup();
    update.consent();
    update.consent();
    update.markDownloaded();
    await quit();
    expect(install).toHaveBeenCalledExactlyOnceWith(true, false);
    expect(app.relaunch).not.toHaveBeenCalled();
    expect(attempts).toEqual([true]);
  });

  it("比装更新登记得还晚的收尾，也在它前面做完：安装程序一起来就会强关 Nomi", async () => {
    const { order, update, quit } = setup();
    update.consent();
    update.markDownloaded();
    registerQuitDrain("late-save", async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); order.push("late-save"); });
    await quit();
    expect(order).toEqual(["background", "core", "lane", "late-save", "install"]);
  });

  it("点「重启以更新」：装完由安装程序打开，Nomi 自己不再开一份", async () => {
    const { app, install, update, quit } = setup();
    update.consent();
    update.markDownloaded();
    await quit(true);
    expect(install).toHaveBeenCalledExactlyOnceWith(true, true);
    expect(app.relaunch).not.toHaveBeenCalled();
  });

  it("退出时顺手装，收尾途中又被叫回来：交给安装程序装完打开，不会一边装一边把旧版打开", async () => {
    const { app, install, update, quit } = setup();
    update.consent();
    update.markDownloaded();
    registerQuitDrain("double-click-meanwhile", () => reopenAfterExit());
    await quit();
    expect(install).toHaveBeenCalledExactlyOnceWith(true, true);
    expect(app.relaunch).not.toHaveBeenCalled();
  });

  it.each([
    ["当场没起来", (updater: EventEmitter) => { updater.emit("error", new Error("spawn")); return false; }],
    ["抛错", () => { throw new Error("spawn EACCES"); }],
    ["下一拍才报没起来", (updater: EventEmitter) => { process.nextTick(() => updater.emit("error", new Error("spawn EACCES"))); return true; }],
  ])("点了「重启」但安装程序%s：Nomi 自己打开，不让人对着空桌面", async (_label, attempt) => {
    const { app, install, update, updater, attempts, quit } = setup();
    install.mockImplementation(() => attempt(updater));
    update.consent();
    update.markDownloaded();
    await quit(true);
    expect(app.relaunch).toHaveBeenCalledOnce();
    expect(attempts).toEqual([false]);
    expect(update.isDownloaded()).toBe(true);
  });

  it.each([
    ["没点下载", () => undefined],
    ["还没下好", (update: { consent(): void }) => update.consent()],
    ["下载失败、或这一版被停住", (update: { consent(): void; markDownloaded(): void; revoke(): void }) => { update.consent(); update.markDownloaded(); update.revoke(); }],
  ])("%s：退出什么都不装", async (_label, act) => {
    const { install, update, quit } = setup();
    act(update);
    await quit();
    expect(install).not.toHaveBeenCalled();
  });

  it("系统关机 / 登出这类无人值守退出不装", async () => {
    const { app, install, update } = setup();
    update.consent();
    update.markDownloaded();
    exitWithoutConfirmation("session-end");
    await vi.waitFor(() => expect(app.exit).toHaveBeenCalledWith(0));
    expect(install).not.toHaveBeenCalled();
  });

  it("退出开始时有导出在跑：收尾先把导出停掉（计数随即归零），仍按退出开始那一刻算忙，不装", async () => {
    const exportsRunning = { count: 1 };
    const { install, update, quit } = setup({
      busy: () => (quitStartProbeResult("update-busy") ?? false) || exportsRunning.count > 0,
      abortExports: () => { const aborted = exportsRunning.count; exportsRunning.count = 0; return aborted; },
    });
    registerQuitStartProbe("update-busy", () => exportsRunning.count > 0);
    update.consent();
    update.markDownloaded();
    await quit();
    expect(install).not.toHaveBeenCalled();
  });
});
