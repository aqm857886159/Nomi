import { ipcMain } from "electron";
import { assertTrustedSender } from "../ipcSenderGuard";
import { parseAntigravityTestRequest, type AntigravityConnectionStatus } from "../shared/antigravity";
import { antigravityConnection, isAntigravitySessionLost } from "./antigravityConnection";
import { syncAntigravityCatalog } from "../catalog/antigravityCatalog";
import { readAntigravityEvidence, writeAntigravityEvidence } from "./antigravityEvidenceStore";
import { isQuitRequested, registerQuitDrain } from "../quitTeardown";

let refresh: (() => Promise<AntigravityConnectionStatus>) | undefined;
const listeners = new Set<() => void>();

export function onAntigravityConnectionChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Explicit main-process refresh. Directory projection only reads the synchronous snapshot. */
export async function refreshAntigravityConnection(): Promise<AntigravityConnectionStatus> {
  if (!refresh) throw new Error("ANTIGRAVITY_IPC_UNAVAILABLE");
  return refresh();
}

export function registerAntigravityIpc(): void {
  let initialized = false;
  let active: { owner: number; promise: Promise<AntigravityConnectionStatus> } | undefined;
  let completed: { owner: number; status: AntigravityConnectionStatus } | undefined;
  let reading: Promise<AntigravityConnectionStatus> | undefined;
  registerQuitDrain("antigravity-connection", async () => {
    antigravityConnection.cancel();
    await active?.promise.catch(() => undefined);
  }, { required: true, timeoutMs: 2500 });
  const initialize = () => {
    if (initialized) return;
    initialized = true;
    antigravityConnection.restore(readAntigravityEvidence());
  };
  const persist = async (status: AntigravityConnectionStatus, isCurrent?: () => boolean) => {
    if (isCurrent && !isCurrent()) return status;
    if (status.models.length || !status.code || isAntigravitySessionLost(status.code)) {
      writeAntigravityEvidence(status.checks ?? []);
    }
    await syncAntigravityCatalog(status, isCurrent);
    if (!isCurrent || isCurrent()) for (const listener of listeners) listener();
    return status;
  };
  const checkStatus = (join: boolean): Promise<AntigravityConnectionStatus> => {
    if (isQuitRequested()) throw new Error("ANTIGRAVITY_SHUTTING_DOWN");
    // A test holds the write boundary until both its native work and persistence settle.
    if (active) return active.promise;
    if (join && reading) return reading;
    initialize();
    const current = antigravityConnection.status((status, isCurrent) => persist(status, () => !isQuitRequested() && isCurrent())).finally(() => {
      if (reading === current) reading = undefined;
    });
    reading = current;
    return current;
  };
  refresh = () => checkStatus(true);
  ipcMain.handle("nomi:antigravity:status", async (event) => {
    assertTrustedSender(event);
    return checkStatus(false);
  });
  ipcMain.handle("nomi:antigravity:test", async (event, value: unknown) => {
    assertTrustedSender(event);
    if (isQuitRequested()) throw new Error("ANTIGRAVITY_SHUTTING_DOWN");
    const request = parseAntigravityTestRequest(value);
    if (active) throw new Error("ANTIGRAVITY_TEST_ACTIVE");
    initialize();
    const cancel = () => antigravityConnection.cancel();
    completed = undefined;
    // Submission, cancellation and shutdown share the complete durable operation.
    const run = { owner: event.sender.id, promise: antigravityConnection.test(request).then(persist) };
    active = run;
    event.sender.once("destroyed", cancel);
    try {
      const status = await run.promise;
      completed = { owner: run.owner, status };
      return status;
    }
    finally {
      event.sender.removeListener("destroyed", cancel);
      if (active === run) active = undefined;
    }
  });
  ipcMain.handle("nomi:antigravity:cancel", async (event) => {
    assertTrustedSender(event);
    // A finished test reply can cross an already-sent cancel request in IPC.
    if (!active) return completed?.owner === event.sender.id ? completed.status : undefined;
    if (active.owner !== event.sender.id) throw new Error("ANTIGRAVITY_OWNER_MISMATCH");
    antigravityConnection.cancel();
    return await active.promise;
  });
}
