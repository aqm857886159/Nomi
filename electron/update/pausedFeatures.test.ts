// 目标：名单上停一样，创作者那边只有那一样停下，别的照常用；拿不准的时候一样都不停。
// 两种偷懒都过不了：什么都不停（第一条红）、全都停（「别的照常」和「拿不准」那几条红）。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOTHING_PAUSED, PAUSABLE_FEATURES, readPausedList, type PausedList } from "../shared/contracts/pausedFeatures";
import { adoptPausedList, isFeaturePaused, isModelPaused, isUpdateHeld, onPausedChange, PAUSED_LIST_MAX_AGE_MS, announcePausedChange } from "./pausedFeatures";

const NOW = new Date("2026-12-27T10:00:00Z").getTime();
const paused = () => PAUSABLE_FEATURES.filter((feature) => isFeaturePaused(feature));
const adopt = (raw: unknown, fetchedAt = NOW) => adoptPausedList(readPausedList(typeof raw === "string" ? raw : JSON.stringify(raw)).list, fetchedAt);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => { adoptPausedList(NOTHING_PAUSED, NOW); vi.useRealTimers(); });

describe("停一样，只停那一样", () => {
  it("写了谁停谁，删掉就恢复", () => {
    adopt({ pausedFeatures: ["jianying"], heldUpdates: [] });
    expect(paused()).toEqual(["jianying"]);
    adopt({ pausedFeatures: [], heldUpdates: [] });
    expect(paused()).toEqual([]);
  });

  it("不认得的名字只跳过那一个，同一份名单里认得的照停", () => {
    adopt({ pausedFeatures: ["time-machine", "listen"], heldUpdates: [] });
    expect(paused()).toEqual(["listen"]);
  });

  it("停一个模型要供应商和模型名都对上：别家的同名模型、同一家别的模型照常", () => {
    adopt({ pausedFeatures: [], pausedModels: [{ vendor: "apimart", model: "gpt-image-2" }], heldUpdates: [] });
    expect(isModelPaused("apimart", "gpt-image-2")).toBe(true);
    expect(isModelPaused("relay", "gpt-image-2")).toBe(false);
    expect(isModelPaused("apimart", "gpt-image-1")).toBe(false);
    expect(paused()).toEqual([]);
    adopt({ pausedFeatures: [], pausedModels: [{ vendor: "apimart" }, "gpt-image-2"], heldUpdates: [] });
    expect(isModelPaused("apimart", "gpt-image-2")).toBe(false);
  });

  it("一直取不到：满一天之前还算数，过了一天自己恢复，并且说一声", () => {
    const heard = vi.fn();
    const off = onPausedChange(heard);
    adopt({ pausedFeatures: ["tidy"], heldUpdates: [] });
    expect(heard).toHaveBeenCalledTimes(1);
    vi.setSystemTime(NOW + PAUSED_LIST_MAX_AGE_MS);
    announcePausedChange();
    expect(paused()).toEqual(["tidy"]);
    vi.setSystemTime(NOW + PAUSED_LIST_MAX_AGE_MS + 1);
    announcePausedChange();
    expect(paused()).toEqual([]);
    expect(heard).toHaveBeenCalledTimes(2);
    off();
  });

  it("电脑的钟往回拨过：存着的那份作废，不会一直停着", () => {
    adopt({ pausedFeatures: ["tidy"], heldUpdates: [] }, NOW + 60_000);
    expect(paused()).toEqual([]);
  });

  it("名单没变就不出声", () => {
    const heard = vi.fn();
    const off = onPausedChange(heard);
    adopt({ pausedFeatures: ["listen"], heldUpdates: [] });
    adopt({ pausedFeatures: ["listen"], heldUpdates: [] }, NOW);
    expect(heard).toHaveBeenCalledTimes(1);
    off();
  });
});

describe("写坏的名单 = 什么都没停", () => {
  it.each([
    ["不是 JSON", "{ pausedFeatures: [jianying"],
    ["空文件", ""],
    ["网页", "<!doctype html><title>404</title>"],
    ["只有一个词", "\"jianying\""],
    ["数组", "[\"jianying\"]"],
    ["该是数组的地方写成了字", "{\"pausedFeatures\":\"jianying\",\"heldUpdates\":\"0.26.0\"}"],
  ])("%s", (_name, text) => {
    const { list, problems } = readPausedList(text);
    expect(list).toEqual(NOTHING_PAUSED);
    expect(problems.length).toBeGreaterThan(0);
  });

  it("写对的那份没有毛病；写错的每一处都点出来，给改名单的人看", () => {
    const good: PausedList = { pausedFeatures: ["deconstruct"], pausedModels: [{ vendor: "apimart", model: "gpt-image-2" }], heldUpdates: [{ version: "0.26.0", platform: "win32", arch: "x64" }] };
    expect(readPausedList(JSON.stringify(good))).toEqual({ list: good, problems: [] });
    const { problems } = readPausedList(JSON.stringify({ pausedFeatures: ["jianyin"], pausedModels: [{ model: "gpt-image-2" }], heldUpdates: [{ version: "0.26" }], unlockPaid: true }));
    expect(problems).toHaveLength(4);
    expect(problems.join("\n")).toMatch(/unlockPaid[\s\S]*jianyin[\s\S]*gpt-image-2[\s\S]*0\.26/);
  });

  it("写不出「打开」：多写的键没有任何作用", () => {
    expect(readPausedList(JSON.stringify({ pausedFeatures: [], heldUpdates: [], enabled: ["paid"] })).list).toEqual(NOTHING_PAUSED);
  });
});

describe("停住一次更新", () => {
  const here = { platform: process.platform, arch: process.arch };
  const otherPlatform = process.platform === "win32" ? "darwin" : "win32";
  const otherArch = process.arch === "x64" ? "arm64" : "x64";
  const held = (entry: Record<string, unknown>, version = "0.26.0") => {
    adopt({ pausedFeatures: [], heldUpdates: [entry] });
    return isUpdateHeld(version);
  };

  it("版本、系统、芯片都对上才停；换一版、换一种电脑照常推", () => {
    vi.stubGlobal("process", { ...process, platform: "win32", arch: "x64" });
    try {
      expect(held({ version: "0.26.0", platform: "win32", arch: "x64" })).toBe(true);
      expect(held({ version: "0.26.0", platform: "win32" })).toBe(true);
      expect(held({ version: "0.26.0" })).toBe(true);
      expect(held({ version: "0.26.0", platform: "darwin" })).toBe(false);
      expect(held({ version: "0.26.0", platform: "win32", arch: "arm64" })).toBe(false);
      expect(held({ version: "0.26.0" }, "0.26.1")).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("这一条写得不认得（错字、多一个条件）就整条不算，宁可照常推", () => {
    expect(held({ version: "0.26.0", os: "win10" })).toBe(false);
    expect(held({ version: "0.26.0", platform: "windows" })).toBe(false);
    expect(held({ version: "0.26.x" })).toBe(false);
    expect(held({ ...here })).toBe(false);
    expect(held({ version: "0.26.0", platform: otherPlatform, arch: otherArch })).toBe(false);
  });
});
