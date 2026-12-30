// 目标：改一行名单，开着的软件十分钟内跟上；名单取不到、取得慢，软件不受一点影响。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { hardenedFetchText } from "../hardenedFetch";

const world = vi.hoisted(() => ({
  isPackaged: true,
  sent: [] as unknown[][],
  handlers: new Map<string, (event: unknown) => unknown>(),
  fetchText: vi.fn(),
}));
vi.mock("electron", () => ({
  app: { get isPackaged() { return world.isPackaged; } },
  BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: (...args: unknown[]) => world.sent.push(args) } }] },
  ipcMain: { handle: (channel: string, handler: (event: unknown) => unknown) => world.handlers.set(channel, handler) },
}));
vi.mock("../ipcSenderGuard", () => ({ assertTrustedSender: vi.fn() }));
vi.mock("../hardenedFetch", () => ({ hardenedFetchText: world.fetchText }));
vi.mock("../logging/logger", () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }));

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const listOf = (...pausedFeatures: string[]) => JSON.stringify({ pausedFeatures, heldUpdates: [] });
const reply = (text: string, truncated = false): Awaited<ReturnType<typeof hardenedFetchText>> =>
  ({ text, truncated, contentType: "application/json", status: 200, finalUrl: "" });

let root = "";
let running: { stop: () => void } | undefined;
const file = () => path.join(root, "paused-features.json");

/** 开一次软件：模块状态全新，盘上那份照旧。 */
async function open() {
  running?.stop();
  vi.resetModules();
  world.sent.length = 0;
  const feed = await import("./pausedFeaturesFeed");
  const config = await import("../configFileStore");
  const { isFeaturePaused } = await import("./pausedFeatures");
  feed.registerPausedFeaturesIpc();
  running = feed.startPausedFeatures(file());
  return { config, isFeaturePaused, shown: () => world.handlers.get("nomi:paused-features:snapshot")!({}) };
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-paused-"));
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-27T10:00:00Z"));
  vi.stubEnv("NOMI_E2E", "");
  vi.stubEnv("NOMI_PAUSED_LIST_URL", "");
  world.isPackaged = true;
  world.fetchText.mockReset().mockResolvedValue(reply(listOf()));
});
afterEach(() => {
  running?.stop();
  running = undefined;
  vi.unstubAllEnvs();
  vi.useRealTimers();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("取名单", () => {
  it("开着软件：停一样、放回来，各在十分钟内跟上，界面也收到", async () => {
    const app = await open();
    expect(world.fetchText).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(app.isFeaturePaused("jianying")).toBe(false);

    world.fetchText.mockResolvedValue(reply(listOf("jianying")));
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(app.isFeaturePaused("jianying")).toBe(true);
    expect(app.isFeaturePaused("deconstruct")).toBe(false);
    expect(world.sent).toEqual([["nomi:paused-features:changed", ["jianying"]]]);
    expect(app.shown()).toEqual(["jianying"]);

    world.fetchText.mockResolvedValue(reply(listOf()));
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(app.isFeaturePaused("jianying")).toBe(false);
    expect(world.sent.at(-1)).toEqual(["nomi:paused-features:changed", []]);
  });

  it("请求认不出是谁：只有一个固定地址，不带参数、不带头", async () => {
    await open();
    await vi.advanceTimersByTimeAsync(3_000);
    const [url, options] = world.fetchText.mock.calls[0]!;
    expect(url).toBe("https://nomiaqm.com/paused-features.json");
    expect(options).toEqual({ timeoutMs: 10_000, maxBytes: 64 * 1024, allowRedirect: false });
  });

  it("断网重开：上一次取到的马上算数；一直连不上，满一天自己恢复", async () => {
    world.fetchText.mockResolvedValue(reply(listOf("tidy")));
    await open();
    await vi.advanceTimersByTimeAsync(3_000);

    world.fetchText.mockRejectedValue(new Error("offline"));
    const again = await open();
    expect(again.isFeaturePaused("tidy")).toBe(true);
    await vi.advanceTimersByTimeAsync(DAY - 20 * MINUTE);
    expect(again.isFeaturePaused("tidy")).toBe(true);
    await vi.advanceTimersByTimeAsync(40 * MINUTE);
    expect(again.isFeaturePaused("tidy")).toBe(false);
    expect(world.sent.at(-1)).toEqual(["nomi:paused-features:changed", []]);
  });

  it("名单切换后写盘失败，下一轮收到相同内容也补存，断网重开沿用新名单", async () => {
    const first = listOf("jianying");
    const changed = listOf("deconstruct");
    world.fetchText.mockResolvedValue(reply(first));
    const app = await open();
    const { readConfigFile, recordConfigReadFailure } = app.config;
    await vi.advanceTimersByTimeAsync(3_000);
    expect(app.shown()).toEqual(["jianying"]);

    recordConfigReadFailure(file(), "unreadable", "busy");
    world.fetchText.mockResolvedValue(reply(changed));
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(app.shown()).toEqual(["deconstruct"]);
    // 重新读通旧缓存才解除写保护。下一轮名单相同，仍应补落盘。
    expect(readConfigFile(file())).toMatchObject({ status: "ok", value: { text: first } });
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(world.fetchText).toHaveBeenCalledTimes(3);

    world.fetchText.mockRejectedValue(new Error("offline"));
    const offline = await open();
    expect(offline.isFeaturePaused("jianying")).toBe(false);
    expect(offline.isFeaturePaused("deconstruct")).toBe(true);
    expect(offline.shown()).toEqual(["deconstruct"]);
  });

  it("官网那份写坏了、大得离谱：写坏的当没停；大得离谱的当没取到", async () => {
    world.fetchText.mockResolvedValue(reply(listOf("listen")));
    const app = await open();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(app.isFeaturePaused("listen")).toBe(true);
    world.fetchText.mockResolvedValue(reply("x".repeat(100), true));
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(app.isFeaturePaused("listen")).toBe(true);
    world.fetchText.mockResolvedValue(reply("{ oops"));
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(app.isFeaturePaused("listen")).toBe(false);
  });

  it("名单没变就不反复写盘，但时间最多落后一小时", async () => {
    world.fetchText.mockResolvedValue(reply(listOf("listen")));
    await open();
    await vi.advanceTimersByTimeAsync(3_000);
    const first = JSON.parse(fs.readFileSync(file(), "utf8")).fetchedAt;
    await vi.advanceTimersByTimeAsync(50 * MINUTE);
    expect(JSON.parse(fs.readFileSync(file(), "utf8")).fetchedAt).toBe(first);
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(JSON.parse(fs.readFileSync(file(), "utf8")).fetchedAt).toBeGreaterThan(first);
  });

  it("走查和开发版默认不出网；给了本机假地址才取；正式版不看那个变量", async () => {
    vi.stubEnv("NOMI_E2E", "1");
    await open();
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(world.fetchText).not.toHaveBeenCalled();

    vi.stubEnv("NOMI_PAUSED_LIST_URL", "http://127.0.0.1:9/list.json");
    await open();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(world.fetchText.mock.calls[0]![0]).toBe("http://127.0.0.1:9/list.json");

    vi.stubEnv("NOMI_E2E", "");
    world.fetchText.mockClear();
    await open();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(world.fetchText.mock.calls[0]![0]).toBe("https://nomiaqm.com/paused-features.json");
  });
});
