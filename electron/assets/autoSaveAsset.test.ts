// 自动另存：真的临时设置、文件夹和写盘；只有「取字节」是假的。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetchAssetBytes: vi.fn(), logCrash: vi.fn() }));
vi.mock("electron", () => ({ app: {}, dialog: {} }));
vi.mock("../runtimePaths", async (original) => ({
  ...await original<typeof import("../runtimePaths")>(),
  getSettingsRoot: () => path.join(root, "settings"),
}));
vi.mock("./downloadAsset", async (original) => ({
  ...await original<typeof import("./downloadAsset")>(),
  fetchAssetBytes: mocks.fetchAssetBytes,
}));
vi.mock("../crashLog", () => ({ logCrash: mocks.logCrash }));

import * as download from "./downloadAsset";
import { getLastDownloadDir, rememberDownloadDir, setAutoSavePrefs } from "./downloadPrefs";
import { autoSaveAssetToDisk, autoSaveFileName, readAutoSaveSettings } from "./autoSaveAsset";

let root: string;
let dir: string;
let prefsFile: string;
beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-auto-save-"));
  dir = path.join(root, "成片");
  fs.mkdirSync(dir);
  prefsFile = path.join(root, "settings", "download-prefs.json");
  setAutoSavePrefs({ enabled: true, dir });
  mocks.fetchAssetBytes.mockResolvedValue(Buffer.from("x"));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("autoSaveFileName — 扩展名补齐", () => {
  it.each([
    ["镜头 1", "镜头 1.png"],
    ["a.jpg", "a.jpg"],
    ["", "nomi-asset.png"],
  ])("%s → %s", (title, name) => {
    expect(autoSaveFileName(title, "https://x.com/a.png")).toBe(name);
  });
});

describe("autoSaveAssetToDisk", () => {
  it("真的没有设置才默认关闭；旧配置临时被占用时不假装关闭、不覆盖，恢复后接着另存", async () => {
    rememberDownloadDir(root);
    const old = fs.readFileSync(prefsFile);
    // 同 configFileStore.test.ts，用 EISDIR 复现临时读失败，旧文件完整保留在原目录里。
    const settings = path.dirname(prefsFile);
    const held = path.join(root, "held");
    fs.renameSync(settings, held);
    fs.mkdirSync(prefsFile, { recursive: true });
    expect(() => readAutoSaveSettings()).toThrow();
    await expect(autoSaveAssetToDisk("https://x.com/a.png", "图")).resolves.toEqual({ ok: false, reason: "failed" });
    expect(() => setAutoSavePrefs({ enabled: false, dir })).toThrow();
    expect(fs.statSync(prefsFile).isDirectory()).toBe(true);
    expect(mocks.fetchAssetBytes).not.toHaveBeenCalled();
    expect(fs.readdirSync(dir)).toEqual([]);
    fs.rmdirSync(prefsFile);
    fs.rmdirSync(settings);
    fs.renameSync(held, settings);
    expect(fs.readFileSync(prefsFile)).toEqual(old);
    expect(readAutoSaveSettings()).toEqual({ enabled: true, dir, folderMissing: false });
    await expect(autoSaveAssetToDisk("https://x.com/a.png", "图")).resolves.toMatchObject({ ok: true });
    expect(fs.readFileSync(path.join(dir, "图.png"), "utf8")).toBe("x");
    setAutoSavePrefs({ enabled: false, dir });
    expect(getLastDownloadDir()).toBe(root);
    fs.unlinkSync(prefsFile);
    expect(readAutoSaveSettings()).toEqual({ enabled: false, dir: "", folderMissing: false });
  });

  it("关掉后读设置和出图都不再探测旧目录，重开仍记得原位置", async () => {
    const probe = vi.spyOn(download, "isDirectory");
    setAutoSavePrefs({ enabled: false, dir });
    expect(readAutoSaveSettings()).toEqual({ enabled: false, dir, folderMissing: false });
    await expect(autoSaveAssetToDisk("https://x.com/a.png", "图")).resolves.toEqual({ ok: false, reason: "off" });
    expect(probe).not.toHaveBeenCalled();
    setAutoSavePrefs({ enabled: true, dir });
    expect(readAutoSaveSettings().folderMissing).toBe(false);
    expect(probe).toHaveBeenCalledExactlyOnceWith(dir);
  });

  it.each([
    ["关闭", false],
    ["关闭再开", true],
  ] as const)("取字节途中%s自动另存，不再写旧目录也不留暂存件", async (_what, reopen) => {
    const original = path.join(dir, "镜头.png");
    fs.writeFileSync(original, "原来的");
    const pending = ["a", "b"].map((id) => autoSaveAssetToDisk(`nomi-local://asset/test/${id}.png`, "镜头"));
    expect(mocks.fetchAssetBytes).toHaveBeenCalledTimes(2);
    setAutoSavePrefs({ enabled: false, dir });
    if (reopen) setAutoSavePrefs({ enabled: true, dir });

    const results = await Promise.all(pending);
    expect(results).toEqual([{ ok: false, reason: "off" }, { ok: false, reason: "off" }]);
    expect(fs.readdirSync(dir)).toEqual(["镜头.png"]);
    expect(fs.readFileSync(original, "utf8")).toBe("原来的");

    // 之后新发起的任务仍照常写入。
    setAutoSavePrefs({ enabled: true, dir });
    await expect(autoSaveAssetToDisk("nomi-local://asset/test/c.png", "镜头"))
      .resolves.toEqual({ ok: true, path: path.join(dir, "镜头-1.png") });
  });

  it("取字节或落盘途中换了存放文件夹，按新设置存进新文件夹并清掉老文件夹里的暂存件", async () => {
    const other = path.join(root, "switched-dir");
    fs.mkdirSync(other);
    const original = path.join(dir, "镜头.png");
    fs.writeFileSync(original, "原来的");
    mocks.fetchAssetBytes.mockImplementation(async (url: string) => Buffer.from(`bytes:${url}`));

    const pending = ["a", "b"].map((id) => autoSaveAssetToDisk(`nomi-local://asset/test/${id}.png`, "镜头"));
    expect(mocks.fetchAssetBytes).toHaveBeenCalledTimes(2);
    setAutoSavePrefs({ enabled: true, dir: other });
    rememberDownloadDir(root);

    const results = await Promise.all(pending);
    expect(results.every((item) => item.ok && path.dirname(item.path) === other)).toBe(true);
    expect(fs.readdirSync(dir)).toEqual(["镜头.png"]);
    expect(fs.readFileSync(original, "utf8")).toBe("原来的");
    expect(fs.readdirSync(other).sort()).toEqual(["镜头-1.png", "镜头.png"]);
    const savedContents = results.map((item) => item.ok && fs.readFileSync(item.path, "utf8")).sort();
    expect(savedContents).toEqual([
      "bytes:nomi-local://asset/test/a.png",
      "bytes:nomi-local://asset/test/b.png",
    ]);
  });

  it("开着 → 复制进选好的文件夹；同名的排 -1、-2，不互相顶掉", async () => {
    for (const name of ["镜头.png", "镜头-1.png", "镜头-2.png"]) {
      await expect(autoSaveAssetToDisk("https://x.com/a.png", "镜头")).resolves.toEqual({ ok: true, path: path.join(dir, name) });
    }
    expect(fs.readdirSync(dir).sort()).toEqual(["镜头-1.png", "镜头-2.png", "镜头.png"]);
  });

  it("一次出四张同名的图、同时存 → 四个文件，内容各是各的，文件夹里原来那张没动", async () => {
    fs.writeFileSync(path.join(dir, "镜头.png"), "原来的");
    mocks.fetchAssetBytes.mockImplementation(async (url: string) => Buffer.from(url));
    const urls = [1, 2, 3, 4].map((n) => `https://x.com/${n}.png`);
    const saved = await Promise.all(urls.map((url) => autoSaveAssetToDisk(url, "镜头")));
    expect(saved.map((outcome) => outcome.ok && fs.readFileSync(outcome.path, "utf8"))).toEqual(urls);
    expect(fs.readdirSync(dir).sort()).toEqual(["镜头-1.png", "镜头-2.png", "镜头-3.png", "镜头-4.png", "镜头.png"]);
    expect(fs.readFileSync(path.join(dir, "镜头.png"), "utf8")).toBe("原来的");
  });

  it.each([
    ["关着", () => ({ enabled: false, dir })],
    ["开着但还没选文件夹", () => ({ enabled: true, dir: "" })],
  ])("%s → 不取字节、不写盘", async (_name, prefs) => {
    setAutoSavePrefs(prefs());
    await expect(autoSaveAssetToDisk("https://x.com/a.png", "a")).resolves.toEqual({ ok: false, reason: "off" });
    expect(mocks.fetchAssetBytes).not.toHaveBeenCalled();
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("文件夹被改名或删掉 → 说不在了，不在老地方重建一个空的；放回来就接着存", async () => {
    const moved = path.join(root, "成片-改名");
    fs.renameSync(dir, moved);
    expect(readAutoSaveSettings()).toEqual({ enabled: true, dir, folderMissing: true });
    await expect(autoSaveAssetToDisk("https://x.com/a.png", "a")).resolves.toEqual({ ok: false, reason: "folder-missing" });
    expect(fs.existsSync(dir)).toBe(false);
    fs.renameSync(moved, dir);
    expect(readAutoSaveSettings().folderMissing).toBe(false);
    await expect(autoSaveAssetToDisk("https://x.com/a.png", "a")).resolves.toMatchObject({ ok: true });
  });

  it("取不到字节 → 不抛（绝不打断生成），记一条日志，说没存上", async () => {
    mocks.fetchAssetBytes.mockRejectedValue(new Error("network"));
    await expect(autoSaveAssetToDisk("https://x.com/a.png", "a")).resolves.toEqual({ ok: false, reason: "failed" });
    expect(mocks.logCrash).toHaveBeenCalledWith("assets:auto-save", expect.any(Error));
  });
});
