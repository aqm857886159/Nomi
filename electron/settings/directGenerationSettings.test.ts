import fs from "node:fs";
import path from "node:path";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildWorld, damageWorldFile, seedOldUserData, type World } from "../../tests/world";
import { setMainWindow } from "../appWindowRegistry";
import { configBackupPath, configQuarantineNotice, configReadFailure } from "../configFileStore";
import { agentApprovalPolicySettingsPath, readAgentApprovalPolicy, writeAgentApprovalPolicy } from "./agentApprovalPolicySettings";
import { registerGenerationModelDefaultsIpc } from "./generationModelDefaultsIpc";
import { readGenerationModelDefaults, writeGenerationModelDefaults } from "./generationModelDefaultsSettings";

// 保留实际 IPC 发送者检查；只替代 Electron 的窗口和通道注册。
const ipc = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown) => Promise<unknown>>();
  const mainFrame = { routingId: 1, url: "file:///app/index.html" };
  const sender = { id: 1, mainFrame, getURL: () => mainFrame.url, isDestroyed: () => false };
  const window = { id: 1, webContents: sender, isDestroyed: () => false };
  return { handlers, window, get: () => handlers.get("nomi:settings:generation-model-defaults-get")!({ sender, senderFrame: mainFrame }) };
});
vi.mock("electron", async original => ({
  ...await original<typeof import("electron")>(),
  ipcMain: { handle: (name: string, fn: (event: unknown) => Promise<unknown>) => ipc.handlers.set(name, fn) },
  BrowserWindow: { fromWebContents: () => ipc.window },
}));

let world: World;
let restore: () => void;
const modelFile = "generation-model-defaults.json";
const unavailable = "CONFIG_UNREADABLE_READ_ONLY";
beforeEach(() => {
  setMainWindow(ipc.window as unknown as BrowserWindow);
  registerGenerationModelDefaultsIpc();
});
afterEach(() => {
  vi.restoreAllMocks();
  setMainWindow(null);
  ipc.handlers.clear();
  restore();
  world.cleanup();
});

function failNextRead() {
  vi.spyOn(fs, "readFileSync").mockImplementationOnce(() => {
    throw Object.assign(new Error("busy"), { code: "EACCES" });
  });
}

it("没有档位可以确认空值，但暂时读不到已有 720p 不能给窗口一份确认过的默认值", async () => {
  world = buildWorld({ builtinSeeds: false, projects: [] });
  restore = world.activate();
  const file = path.join(world.settingsDir, modelFile);
  const empty = { schemaVersion: 2, byKind: {} };
  await expect(ipc.get()).resolves.toEqual(empty);
  expect(fs.existsSync(file)).toBe(false);
  const current = writeGenerationModelDefaults({ ...empty, starterVideoResolution: "720p" });
  const bytes = fs.readFileSync(file);
  failNextRead();
  expect(readGenerationModelDefaults()).toEqual(empty);
  failNextRead();
  await expect(ipc.get()).rejects.toThrow(unavailable);
  expect(configReadFailure(file)?.reason).toBe("unreadable");
  expect(fs.readFileSync(file)).toEqual(bytes);
  await expect(ipc.get()).resolves.toEqual(current);
});

it("老用户手选模型照常读，损坏隔离后的缺文件不能冒充从未设置", async () => {
  world = seedOldUserData("generation-defaults/main-by-scene");
  restore = world.activate();
  await expect(ipc.get()).resolves.toMatchObject({ byKind: { video: { modelKey: "kling-v3" } } });
  const file = damageWorldFile(world, modelFile, "truncate");
  const damaged = fs.readFileSync(file);
  expect(readGenerationModelDefaults().byKind).toEqual({});
  expect(fs.readFileSync(configQuarantineNotice(file)!.quarantinedPath!)).toEqual(damaged);
  await expect(ipc.get()).rejects.toThrow(unavailable);
  expect(fs.existsSync(file)).toBe(false);
  const current = writeGenerationModelDefaults({ schemaVersion: 2, byKind: {}, starterVideoResolution: "480p" });
  await expect(ipc.get()).resolves.toEqual(current);
});

it("原来直接生成，撤回时暂时读不了不能报保存成功，恢复后能撤回且同档不重写", () => {
  world = buildWorld({ builtinSeeds: false, projects: [] });
  restore = world.activate();
  const file = agentApprovalPolicySettingsPath();
  const direct = writeAgentApprovalPolicy({ mode: "direct" });
  const bytes = fs.readFileSync(file);
  failNextRead();
  expect(() => writeAgentApprovalPolicy({ mode: "request" })).toThrow(unavailable);
  expect(configReadFailure(file)?.reason).toBe("unreadable");
  expect(fs.readFileSync(file)).toEqual(bytes);
  expect(readAgentApprovalPolicy()).toEqual(direct);
  expect(writeAgentApprovalPolicy({ mode: "request" })).toEqual({ mode: "request" });
  expect(readAgentApprovalPolicy()).toEqual({ mode: "request" });
  writeAgentApprovalPolicy({ mode: "request" });
  expect(fs.readFileSync(configBackupPath(file))).toEqual(bytes);
});
