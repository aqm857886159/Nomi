// 自动另存：真的临时文件夹、真的写盘；只有「取字节」和落盘的开关是假的。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getAutoSavePrefs: vi.fn(), fetchAssetBytes: vi.fn(), logCrash: vi.fn() }));
vi.mock("electron", () => ({ app: {}, dialog: {} }));
vi.mock("./downloadPrefs", async (original) => ({
  ...await original<typeof import("./downloadPrefs")>(),
  getAutoSavePrefs: mocks.getAutoSavePrefs,
}));
vi.mock("./downloadAsset", async (original) => ({
  ...await original<typeof import("./downloadAsset")>(),
  fetchAssetBytes: mocks.fetchAssetBytes,
}));
vi.mock("../crashLog", () => ({ logCrash: mocks.logCrash }));

import { autoSaveAssetToDisk, autoSaveFileName, readAutoSaveSettings } from "./autoSaveAsset";

let root: string;
let dir: string;
beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-auto-save-"));
  dir = path.join(root, "成片");
  fs.mkdirSync(dir);
  mocks.getAutoSavePrefs.mockReturnValue({ enabled: true, dir });
  mocks.fetchAssetBytes.mockResolvedValue(Buffer.from("x"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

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
    mocks.getAutoSavePrefs.mockReturnValue(prefs());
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
