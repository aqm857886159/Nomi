import { beforeEach, describe, expect, it, vi } from "vitest";
import { ipcRenderer } from "electron";
import { runtimeBridge } from "./runtimeBridge";
import { mediaBridge } from "./mediaBridge";
import { settleCapabilityApply } from "../shared/capabilityApplyReply";

vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return { ipcRenderer: Object.assign(new EventEmitter(), { invoke: vi.fn().mockResolvedValue(undefined), sendSync: vi.fn().mockReturnValue({ ok: true, value: {} }), send: vi.fn() }), webUtils: {} };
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

// 主进程只在这一声之后才往这份文档发请求（electron/capabilityCore/rendererBridge.ts）。
describe("capability apply slot in preload", () => {
  beforeEach(() => vi.clearAllMocks());
  const replies = () => vi.mocked(ipcRenderer.send).mock.calls.filter(([channel]) => channel === "nomi:capability:apply-reply").map(([, reply]) => reply);
  const readiness = () => vi.mocked(ipcRenderer.send).mock.calls.filter(([channel]) => channel === "nomi:capability:apply-ready").map(([, state]) => state);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("announces ready when a handler is attached and not-ready when it is taken down", async () => {
    const off = runtimeBridge.capability.onApply(async (op) => ({ ok: true, result: { handled: op } }));
    expect(readiness()).toEqual([{ ready: true }]);
    ipcRenderer.emit("nomi:capability:apply", {}, { id: 1, op: "canvas.read-doc", payload: {} });
    await settle();
    expect(replies()).toEqual([{ id: 1, ok: true, result: { handled: "canvas.read-doc" } }]);
    off();
    off();
    expect(readiness()).toEqual([{ ready: true }, { ready: false }]);
    expect(ipcRenderer.listenerCount("nomi:capability:apply")).toBe(1);
  });

  it("answers honestly instead of dropping a request that lands while no handler is attached", async () => {
    runtimeBridge.capability.onApply(async () => ({ ok: true, result: "taken down before the request lands" }))();
    vi.clearAllMocks();
    ipcRenderer.emit("nomi:capability:apply", {}, { id: 2, op: "spend.confirm", payload: {} });
    await settle();
    expect(replies()).toEqual([{ id: 2, ok: false, unavailable: true }]);
  });

  it("marks 'that project is not open here' as a fact of its own, not something to read out of the message", async () => {
    runtimeBridge.capability.onApply((op) => settleCapabilityApply(() => {
      throw Object.assign(new Error(`refused ${op}`), op === "canvas.apply" ? { code: "project_binding_mismatch" } : {});
    }));
    ipcRenderer.emit("nomi:capability:apply", {}, { id: 4, op: "canvas.apply", payload: {} });
    ipcRenderer.emit("nomi:capability:apply", {}, { id: 5, op: "timeline.read", payload: {} });
    await settle();
    expect(replies()).toEqual([
      { id: 4, ok: false, error: "refused canvas.apply", projectNotOpen: true },
      { id: 5, ok: false, error: "refused timeline.read" },
    ]);
  });

  it("answers a failure when the result itself cannot cross into the preload", async () => {
    runtimeBridge.capability.onApply(async () => { throw new Error("An object could not be cloned."); });
    ipcRenderer.emit("nomi:capability:apply", {}, { id: 6, op: "canvas.read-doc", payload: {} });
    await settle();
    expect(replies()).toEqual([{ id: 6, ok: false, error: "An object could not be cloned." }]);
  });

  it("lets the newest handler take over, and an old unregister does not take the new one down", async () => {
    const offOld = runtimeBridge.capability.onApply(async () => ({ ok: true, result: "old" }));
    runtimeBridge.capability.onApply(async () => ({ ok: true, result: "new" }));
    offOld();
    ipcRenderer.emit("nomi:capability:apply", {}, { id: 3, op: "canvas.read-doc", payload: {} });
    await settle();
    expect(replies()).toEqual([{ id: 3, ok: true, result: "new" }]);
    expect(readiness()).toEqual([{ ready: true }, { ready: true }]);
  });
});

it('preserves observed targets and explicit intent across both MCP transports', async () => {
  const target = { client: 'cursor', revision: 'a'.repeat(64) }
  runtimeBridge.capability.installMcp({ ...target, intent: 'switch' })
  runtimeBridge.capability.uninstallMcp({ ...target, intent: 'revoke' })
  await runtimeBridge.capability.migrateMcpHosts([target])
  expect(ipcRenderer.sendSync).toHaveBeenCalledWith('nomi:capability:mcp-install', { ...target, intent: 'switch' })
  expect(ipcRenderer.sendSync).toHaveBeenCalledWith('nomi:capability:mcp-uninstall', { ...target, intent: 'revoke' })
  expect(ipcRenderer.invoke).toHaveBeenCalledWith('nomi:capability:mcp-migrate', [target])
})
