import { beforeEach, describe, expect, it, vi } from "vitest";
import { ipcRenderer } from "electron";
import { runtimeBridge } from "./runtimeBridge";
import { mediaBridge } from "./mediaBridge";

vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return { ipcRenderer: Object.assign(new EventEmitter(), { invoke: vi.fn().mockResolvedValue(undefined) }), webUtils: {} };
});

describe("task subscriptions in preload", () => {
  beforeEach(() => vi.clearAllMocks());
  it("does not expose a spend grant", () => { expect(runtimeBridge.tasks).not.toHaveProperty("grantSpend"); });

  it("registers once, filters projects, strips the IPC event and releases the last callback", () => {
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = runtimeBridge.productionRuns.onChange("a", first);
    const offSecond = runtimeBridge.productionRuns.onChange("a", second);
    expect(ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith("nomi:production-runs:subscribe", { projectId: "a", enabled: true });
    offFirst();
    offFirst();
    const channel = "nomi:production-runs:changed";
    const change = { type: "deleted", projectId: "a", runId: "r", revision: 2 };
    ipcRenderer.emit(channel, {}, { type: "upsert", summary: { projectId: "b" } });
    ipcRenderer.emit(channel, {}, change);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledExactlyOnceWith(change);
    expect(ipcRenderer.invoke).toHaveBeenCalledTimes(1);
    offSecond();
    expect(ipcRenderer.listenerCount(channel)).toBe(0);
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith("nomi:production-runs:subscribe", { projectId: "a", enabled: false });
  });

  it("shares forwarding between the task center and an export without a list call", () => {
    const listener = vi.fn();
    const stopTasks = mediaBridge.exports.onEvent(vi.fn());
    const stopExport = mediaBridge.exports.onEvent(listener);
    stopTasks();
    expect(ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith("nomi:exports:subscribe", true);
    ipcRenderer.emit("nomi:exports:event", {}, { jobId: "new" });
    expect(listener).toHaveBeenCalledExactlyOnceWith({ jobId: "new" });
    stopExport();
    expect(ipcRenderer.listenerCount("nomi:exports:event")).toBe(0);
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith("nomi:exports:subscribe", false);
  });
});
