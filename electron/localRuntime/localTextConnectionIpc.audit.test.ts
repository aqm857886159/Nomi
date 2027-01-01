import { expect, it, vi } from "vitest";
import { buildWorld } from "../../tests/world";
import type { Vendor } from "../catalog/types";

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown) => Promise<unknown>>(),
  fetch: vi.fn<typeof fetch>(),
}));

vi.mock("electron", async (importOriginal) => ({
  ...await importOriginal<typeof import("electron")>(),
  ipcMain: { handle: (name: string, handler: (event: unknown) => Promise<unknown>) => mocks.handlers.set(name, handler) },
}));
vi.mock("../ipcSenderGuard", () => ({ assertTrustedSender: () => undefined }));
vi.mock("../appFetch", () => ({ appFetch: mocks.fetch }));

import { confirmNewModelConnection } from "../catalog/catalogConnectionRefresh";
import { readCatalog } from "../catalog/catalogStore";
import { readExternalConnection, syncExternalConnections } from "../catalog/externalConnectionEvidence";
import { registerLocalTextEndpointIpc } from "./localTextEndpointHandlers";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

it("rejects a submission waiting on the first address even if settings confirms the same address after a switch away and back", async () => {
  vi.stubEnv("NOMI_LOCAL_TEXT_PROBE_BASE_URLS", undefined);
  const a: Vendor = {
    key: "local-text", name: "Local Text", enabled: true, authType: "none",
    baseUrlHint: "http://127.0.0.1:11434/v1", createdAt: "2026-01-01", updatedAt: "2026-01-01",
  };
  const b = { ...a, baseUrlHint: "http://127.0.0.1:1234/v1" };
  const world = buildWorld({ projects: [], catalog: { vendors: [{ ...a }] } });
  const movedWorld = buildWorld({ projects: [], catalog: { vendors: [{ ...b }] } });
  const leave = world.activate();
  const model = { modelKey: "fixture-model" };
  const firstStarted = deferred<void>();
  const original = deferred<Response>();
  let callsToA = 0;
  mocks.fetch.mockImplementation(async (input) => {
    if (String(input) !== `${a.baseUrlHint}/models`) return new Response("", { status: 404 });
    if (++callsToA === 1) {
      firstStarted.resolve();
      return original.promise;
    }
    return Response.json({ data: [{ id: model.modelKey }] });
  });
  registerLocalTextEndpointIpc();
  syncExternalConnections(readCatalog("shared").vendors);
  const oldVendor = readCatalog("shared").vendors.find((vendor) => vendor.key === a.key)!;
  const oldSubmission = confirmNewModelConnection(oldVendor, model);
  try {
    await firstStarted.promise;
    const leaveMoved = movedWorld.activate();
    try {
      syncExternalConnections(readCatalog("shared").vendors);
    } finally {
      leaveMoved();
    }
    syncExternalConnections(readCatalog("shared").vendors);
    const settingsProbe = mocks.handlers.get("nomi:local-text:probe")!;
    await settingsProbe({});
    expect(readExternalConnection(oldVendor, model)).toBe("ready");
    expect(callsToA).toBe(2);

    const refusal = expect(oldSubmission).rejects.toMatchObject({ refusalCode: "model-config" });
    original.resolve(new Response("", { status: 404 }));
    await refusal;

    // A new submission still works and shares the successful result of its own check.
    const verifyCurrent = await confirmNewModelConnection(oldVendor, model);
    expect(verifyCurrent).not.toThrow();
    expect(callsToA).toBe(3);
  } finally {
    original.resolve(new Response("", { status: 404 }));
    await oldSubmission.catch(() => undefined);
    vi.unstubAllEnvs();
    syncExternalConnections([]);
    leave();
    world.cleanup();
    movedWorld.cleanup();
  }
});
