import { beforeEach, expect, it, vi } from "vitest";
import type { ExternalConnectionProbeResult } from "./connectionChecks";
import {
  externalConnectionGeneration,
  onExternalConnectionChange,
  observeExternalConnectionProbe,
  readExternalConnection,
  refreshExternalConnection,
  syncExternalConnections,
} from "./externalConnectionEvidence";
import type { Vendor } from "./types";

const probe = vi.hoisted(() => vi.fn<(vendor: Vendor) => Promise<ExternalConnectionProbeResult>>());
vi.mock("./connectionChecks", async (importOriginal) => ({
  ...await importOriginal<typeof import("./connectionChecks")>(),
  probeExternalConnection: probe,
}));

const local = vendor("local-text", "http://127.0.0.1:11434/v1");
const comfy = vendor("comfyui-local-workstation", "http://127.0.0.1:8189/workflow");
function vendor(key: string, baseUrlHint: string): Vendor {
  return { key, name: key, baseUrlHint, authType: "none", enabled: true, createdAt: "", updatedAt: "" };
}
function deferred() {
  let resolve!: (result: ExternalConnectionProbeResult) => void;
  const promise = new Promise<ExternalConnectionProbeResult>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  syncExternalConnections([]);
  probe.mockReset();
});

it("reads and syncs without probing and ignores refreshes for unregistered, disabled and stale configurations", async () => {
  expect(readExternalConnection(local)).toBe("unknown");
  await refreshExternalConnection(local);
  const disabled = { ...local, enabled: false };
  syncExternalConnections([disabled, comfy, vendor("other", "https://invalid.example")]);
  await refreshExternalConnection(disabled);
  await refreshExternalConnection({ ...comfy, baseUrlHint: "http://127.0.0.1:8190/workflow" });
  expect(readExternalConnection(comfy)).toBe("unknown");
  expect(externalConnectionGeneration(disabled)).toBeUndefined();
  expect(probe).not.toHaveBeenCalled();
});

it("coalesces refreshes and preserves ready while repeating an equivalent check", async () => {
  const first = deferred();
  const next = deferred();
  probe.mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise);
  syncExternalConnections([comfy]);
  const changes = vi.fn();
  const unsubscribe = onExternalConnectionChange(changes);
  try {
    const a = refreshExternalConnection(comfy);
    const b = refreshExternalConnection({ ...comfy, name: "Renamed" });
    expect(a).toBe(b);
    expect(readExternalConnection(comfy)).toBe("checking");
    expect(changes).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(probe).toHaveBeenCalledOnce();
    first.resolve({ status: "ready" });
    await a;
    const generation = externalConnectionGeneration(comfy);
    expect(readExternalConnection(comfy)).toBe("ready");
    expect(changes).toHaveBeenCalledTimes(2);

    const repeating = refreshExternalConnection(comfy);
    expect(readExternalConnection(comfy)).toBe("ready");
    next.resolve({ status: "ready" });
    await repeating;
    expect(changes).toHaveBeenCalledTimes(2);
    expect(externalConnectionGeneration(comfy)).toBe(generation);
  } finally {
    unsubscribe();
  }
});

it("does not let in-flight results cross A to B to A, disablement or deletion", async () => {
  const old = deferred();
  const middle = deferred();
  const current = deferred();
  const removed = deferred();
  probe.mockReturnValueOnce(old.promise).mockReturnValueOnce(middle.promise)
    .mockReturnValueOnce(current.promise).mockReturnValueOnce(removed.promise);
  const moved = { ...comfy, baseUrlHint: "http://127.0.0.1:8190/workflow" };
  syncExternalConnections([comfy]);
  const firstGeneration = externalConnectionGeneration(comfy);
  const a = refreshExternalConnection(comfy);
  await Promise.resolve();
  syncExternalConnections([moved]);
  const b = refreshExternalConnection(moved);
  await Promise.resolve();
  syncExternalConnections([comfy]);
  expect(externalConnectionGeneration(comfy)).not.toBe(firstGeneration);
  const latest = refreshExternalConnection(comfy);
  current.resolve({ status: "unreachable" });
  await latest;
  old.resolve({ status: "ready" });
  middle.resolve({ status: "ready" });
  await Promise.all([a, b]);
  expect(readExternalConnection(comfy)).toBe("unreachable");
  expect(readExternalConnection(moved)).toBe("unknown");

  const pendingRemoval = refreshExternalConnection(comfy);
  await Promise.resolve();
  syncExternalConnections([{ ...comfy, enabled: false }]);
  syncExternalConnections([]);
  removed.resolve({ status: "ready" });
  await pendingRemoval;
  expect(readExternalConnection(comfy)).toBe("unknown");
  expect(externalConnectionGeneration(comfy)).toBeUndefined();
});

it("binds text availability to the model alias and treats incomplete listings as unknown for absent IDs", async () => {
  const actual = { modelKey: "catalog-name", modelAlias: "served:tag" };
  const other = { modelKey: "other" };
  syncExternalConnections([local]);
  probe.mockResolvedValueOnce({ status: "ready", models: ["served:tag"], complete: false })
    .mockResolvedValueOnce({ status: "ready", models: ["served:tag"], complete: true })
    .mockResolvedValueOnce({ status: "ready", models: [], complete: true });
  const listener = vi.fn();
  const unsubscribe = onExternalConnectionChange(listener);
  try {
    await refreshExternalConnection(local);
    expect(readExternalConnection(local, actual)).toBe("ready");
    expect(readExternalConnection(local, other)).toBe("unknown");
    const availableGeneration = externalConnectionGeneration(local);
    await refreshExternalConnection(local);
    expect(readExternalConnection(local, other)).toBe("unreachable");
    expect(externalConnectionGeneration(local)).toBe(availableGeneration);
    await refreshExternalConnection(local);
    expect(readExternalConnection(local, actual)).toBe("unreachable");
    expect(externalConnectionGeneration(local)).not.toBe(availableGeneration);
    expect(listener).toHaveBeenCalledTimes(4);
  } finally {
    unsubscribe();
  }
});

it("changes the generation on connection loss and recovery and treats a rejected observation as unknown", async () => {
  syncExternalConnections([comfy]);
  probe.mockResolvedValueOnce({ status: "ready" })
    .mockRejectedValueOnce(new Error("fixture"))
    .mockResolvedValueOnce({ status: "ready" });
  await refreshExternalConnection(comfy);
  const online = externalConnectionGeneration(comfy);
  await refreshExternalConnection(comfy);
  expect(readExternalConnection(comfy)).toBe("unknown");
  const lost = externalConnectionGeneration(comfy);
  expect(lost).not.toBe(online);
  await refreshExternalConnection(comfy);
  expect(readExternalConnection(comfy)).toBe("ready");
  expect(externalConnectionGeneration(comfy)).not.toBe(lost);
});

it("uses the same newer settings probe receipt and ignores the older background request", async () => {
  syncExternalConnections([comfy]);
  probe.mockResolvedValueOnce({ status: "ready" });
  await refreshExternalConnection(comfy);
  const background = deferred();
  const settings = deferred();
  probe.mockReturnValueOnce(background.promise);
  const older = refreshExternalConnection(comfy);
  await Promise.resolve();

  const checked = observeExternalConnectionProbe(comfy, settings.promise);
  expect(refreshExternalConnection(comfy)).toBe(checked);
  expect(readExternalConnection(comfy)).toBe("ready");
  settings.resolve({ status: "unreachable" });
  await checked;
  background.resolve({ status: "ready" });
  await older;
  expect(readExternalConnection(comfy)).toBe("unreachable");
  expect(probe).toHaveBeenCalledTimes(2);
});

it("cannot apply a settings receipt from an unregistered address or an earlier configuration", async () => {
  const old = deferred();
  const moved = { ...comfy, baseUrlHint: "http://127.0.0.1:8190/workflow" };
  syncExternalConnections([comfy]);
  await observeExternalConnectionProbe(moved, Promise.resolve({ status: "ready" }));
  expect(readExternalConnection(comfy)).toBe("unknown");
  const pending = observeExternalConnectionProbe(comfy, old.promise);
  syncExternalConnections([moved]);
  syncExternalConnections([comfy]);
  old.resolve({ status: "ready" });
  await pending;
  expect(readExternalConnection(comfy)).toBe("unknown");
  expect(probe).not.toHaveBeenCalled();
});
