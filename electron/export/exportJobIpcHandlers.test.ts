import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CommittedSurfaceProjectSelection } from "../capabilityCore/canvasReadSurfaceRegistry";

const mocks = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  return {
    handlers,
    send: vi.fn(),
    subscribe: vi.fn(),
    startExportJob: vi.fn(),
    waitForExportJob: vi.fn(),
    listExportJobs: vi.fn(),
    getExportJobStatus: vi.fn(),
    cancelExportJob: vi.fn(),
    showExportInFolder: vi.fn(),
    sendToJianying: vi.fn(),
  };
});

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => mocks.handlers.set(channel, handler),
  },
}));

vi.mock("../ipcSenderGuard", () => ({ assertTrustedSender: vi.fn() }));

vi.mock("./jianying/jianyingSend", () => ({ sendToJianying: mocks.sendToJianying }));

vi.mock("./exportJobs", () => ({
  startExportJob: mocks.startExportJob,
  waitForExportJob: mocks.waitForExportJob,
  listExportJobs: mocks.listExportJobs,
  getExportJobStatus: mocks.getExportJobStatus,
  cancelExportJob: mocks.cancelExportJob,
  showExportInFolder: mocks.showExportInFolder,
  subscribeExportJobEvents: mocks.subscribe,
}));

import { NOTHING_PAUSED } from "../shared/contracts/pausedFeatures";
import { adoptPausedList } from "../update/pausedFeatures";
import { desktopT } from "../desktopStrings";

const PROJECT_A: CommittedSurfaceProjectSelection = Object.freeze({
  projectId: "project-a",
  immutableProjectUuid: "11111111-1111-4111-8111-111111111111",
  projectGeneration: 1,
  canonicalRootDigest: "root-a",
});

const PROJECT_B: CommittedSurfaceProjectSelection = Object.freeze({
  projectId: "project-b",
  immutableProjectUuid: "22222222-2222-4222-8222-222222222222",
  projectGeneration: 2,
  canonicalRootDigest: "root-b",
});

function event(id = 7) {
  return { sender: Object.assign(new EventEmitter(), { id, isDestroyed: () => false, send: mocks.send }) };
}

describe("export job IPC project authority", () => {
  beforeEach(() => {
    mocks.handlers.clear();
    vi.clearAllMocks();
    mocks.subscribe.mockReturnValue(() => undefined);
  });

  it("injects the current main-issued project selection into every ExportJob operation", async () => {
    let current: CommittedSurfaceProjectSelection | null = PROJECT_A;
    const { registerExportJobIpc } = await import("./exportJobIpc");
    registerExportJobIpc({ getActiveProjectSelection: () => current });

    const ipcEvent = event(8);
    await mocks.handlers.get("nomi:exports:start-job")!(ipcEvent, { projectId: "renderer-claim" });
    await mocks.handlers.get("nomi:exports:list")!(ipcEvent);
    await mocks.handlers.get("nomi:exports:wait")!(ipcEvent, "job-a");
    await mocks.handlers.get("nomi:exports:status")!(ipcEvent, "job-a");
    await mocks.handlers.get("nomi:exports:cancel")!(ipcEvent, "job-a");

    expect(mocks.startExportJob).toHaveBeenCalledWith({ projectId: "renderer-claim" }, PROJECT_A);
    expect(mocks.listExportJobs).toHaveBeenCalledWith(PROJECT_A);
    expect(mocks.waitForExportJob).toHaveBeenCalledWith(PROJECT_A, "job-a");
    expect(mocks.getExportJobStatus).toHaveBeenCalledWith(PROJECT_A, "job-a");
    expect(mocks.cancelExportJob).toHaveBeenCalledWith(PROJECT_A, "job-a");

    current = null;
    await expect(mocks.handlers.get("nomi:exports:list")!(ipcEvent)).rejects.toThrow(/active project/i);
    await expect(mocks.handlers.get("nomi:exports:wait")!(ipcEvent, "job-a")).rejects.toThrow(/active project/i);
    await expect(mocks.handlers.get("nomi:exports:status")!(ipcEvent, "job-a")).rejects.toThrow(/active project/i);
    await expect(mocks.handlers.get("nomi:exports:cancel")!(ipcEvent, "job-a")).rejects.toThrow(/active project/i);
  });

  it("stops forwarding an old project's event after project rotation", async () => {
    let current: CommittedSurfaceProjectSelection | null = PROJECT_A;
    const { registerExportJobIpc } = await import("./exportJobIpc");
    registerExportJobIpc({ getActiveProjectSelection: () => current });
    const ipcEvent = event();
    await mocks.handlers.get("nomi:exports:subscribe")!(ipcEvent, true);
    await mocks.handlers.get("nomi:exports:status")!(ipcEvent, "job-a");
    const forward = mocks.subscribe.mock.calls[0][0] as (payload: unknown) => void;

    forward({ projectId: "project-a", snapshot: { projectIdentity: PROJECT_A } });
    expect(mocks.send).toHaveBeenCalledTimes(1);

    current = PROJECT_B;
    forward({ projectId: "project-a", snapshot: { projectIdentity: PROJECT_A } });
    expect(mocks.send).toHaveBeenCalledTimes(1);
    forward({ projectId: "project-b", snapshot: { projectIdentity: PROJECT_B } });
    expect(mocks.send).toHaveBeenCalledTimes(2);
    ipcEvent.sender.emit("destroyed");
  });

  it("subscribes before any selection or list, restores history on binding and cleans up both listeners", async () => {
    const { registerExportJobIpc } = await import("./exportJobIpc");
    const current: { value: CommittedSurfaceProjectSelection | null } = { value: null };
    const offJobs = vi.fn();
    const offSelection = vi.fn();
    const subscribeCommittedProject = vi.fn((listener: (selection: CommittedSurfaceProjectSelection | null) => void) => {
      listener(current.value);
      return offSelection;
    });
    mocks.subscribe.mockReturnValue(offJobs);
    const dispose = registerExportJobIpc({ getActiveProjectSelection: () => current.value, subscribeCommittedProject });
    const ipcEvent = event();
    const toggle = mocks.handlers.get("nomi:exports:subscribe")!;
    await Promise.all([toggle(ipcEvent, true), toggle(ipcEvent, true)]);
    expect(mocks.subscribe).toHaveBeenCalledTimes(1);
    expect(ipcEvent.sender.listenerCount("destroyed")).toBe(1);
    await expect(mocks.handlers.get("nomi:exports:list")!(ipcEvent)).rejects.toThrow(/active project/i);
    const forward = mocks.subscribe.mock.calls[0][0];
    const snapshot = { id: "job-a", projectId: "project-a", projectIdentity: PROJECT_A };
    const payload = { type: "progress", jobId: "job-a", projectId: "project-a", snapshot };
    forward(payload);
    expect(mocks.send).not.toHaveBeenCalled();
    mocks.listExportJobs.mockReturnValueOnce([snapshot]);
    current.value = PROJECT_A;
    subscribeCommittedProject.mock.calls[0][0](PROJECT_A);
    expect(mocks.send).toHaveBeenCalledWith("nomi:exports:event", { ...payload, type: "status" });
    forward(payload);
    expect(mocks.send).toHaveBeenCalledWith("nomi:exports:event", payload);
    current.value = { ...PROJECT_A, projectGeneration: 2 };
    forward(payload);
    expect(mocks.send).toHaveBeenCalledTimes(2);
    await toggle(ipcEvent, false);
    await toggle(ipcEvent, false);
    expect(offJobs).toHaveBeenCalledTimes(1);
    expect(offSelection).toHaveBeenCalledTimes(1);
    expect(ipcEvent.sender.listenerCount("destroyed")).toBe(0);
    await toggle(ipcEvent, true);
    ipcEvent.sender.emit("destroyed");
    dispose();
    expect(offJobs).toHaveBeenCalledTimes(2);
    expect(offSelection).toHaveBeenCalledTimes(2);
  });

  it("does not resurrect a subscription when destroyed while loading exportJobs", async () => {
    const { registerExportJobIpc } = await import("./exportJobIpc");
    const dispose = registerExportJobIpc({ getActiveProjectSelection: () => PROJECT_A });
    const ipcEvent = event();
    const loading = mocks.handlers.get("nomi:exports:subscribe")!(ipcEvent, true);
    ipcEvent.sender.emit("destroyed");
    await loading;
    expect(mocks.subscribe).not.toHaveBeenCalled();
    dispose();
  });

  it("去剪映停用：只回那一句话、不动剪映；MP4 照常出；放回来又能送", async () => {
    const { registerExportJobIpc } = await import("./exportJobIpc");
    registerExportJobIpc({ getActiveProjectSelection: () => PROJECT_A });
    const send = () => mocks.handlers.get("nomi:exports:send-to-jianying")!(event(), { projectId: PROJECT_A.projectId });
    mocks.sendToJianying.mockResolvedValue({ ok: true });
    mocks.startExportJob.mockResolvedValue({ jobId: "job-1" });
    adoptPausedList({ ...NOTHING_PAUSED, pausedFeatures: ["jianying"] }, Date.now());
    try {
      expect(await send()).toEqual({ ok: false, code: "failed", sentence: desktopT("feature.paused") });
      expect(mocks.sendToJianying).not.toHaveBeenCalled();
      await mocks.handlers.get("nomi:exports:start-job")!(event(), { projectId: PROJECT_A.projectId });
      expect(mocks.startExportJob).toHaveBeenCalledOnce();
    } finally {
      adoptPausedList(NOTHING_PAUSED, Date.now());
    }
    expect(await send()).toEqual({ ok: true });
  });
});
