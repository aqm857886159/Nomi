import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setMainWindow } from "../appWindowRegistry";
import { registerProductionRunIpc } from "./productionRunIpc";
import { createProductionRunRepository } from "./productionRunRepository";
import { createProductionRunService } from "./productionRunService";
import type { RunCommand, RunCommandResult } from "./productionRunTypes";

type CommandHandler = (event: unknown, payload: unknown) => Promise<RunCommandResult>;
const handlers = new Map<string, CommandHandler>();
const frame = { routingId: 7, url: "file:///app/index.html" };
const win = {
  id: 3, isDestroyed: () => false,
  webContents: { id: 19, mainFrame: frame, isDestroyed: () => false, getURL: () => frame.url },
};

vi.mock("electron", () => ({
  BrowserWindow: { fromWebContents: (sender: unknown) => (sender === win.webContents ? win : null) },
  ipcMain: { handle: (channel: string, handler: CommandHandler) => handlers.set(channel, handler) },
}));

function trustedEvent() {
  setMainWindow(win as never);
  return { sender: win.webContents, senderFrame: frame };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  setMainWindow(null);
  handlers.clear();
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

describe("U007: Task Center manual resume stamps humanGesture on trusted renderer IPC", () => {
  it("stamps humanGesture=true for run.control resume, but not for pause or cancel", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-u007-resume-"));
    cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
    const now = () => "2026-12-27T00:00:00.000Z";
    const repository = createProductionRunRepository({ projectDirResolver: () => root, now });
    const service = createProductionRunService({
      repository,
      projectRootResolver: () => root,
      previewSecret: "test-preview",
      policyResolver: () => ({ trustedHosts: ["nomi"], allowedProviders: ["loopback"], allowedModels: ["m"], maxSpend: null }),
    });
    const draft = service.createDraft({
      projectId: "proj-1",
      playbook: { name: "brand.promo", version: "1.0.0" },
      brief: { goal: "30s product commercial" },
      origin: { host: "nomi" },
    });
    const observed: RunCommand[] = [];
    vi.spyOn(service, "command").mockImplementation(async (_projectId, _runId, cmd) => {
      observed.push(cmd);
      return { run: draft as unknown as RunCommandResult["run"], events: [] };
    });
    cleanups.push(registerProductionRunIpc(service, { now }));

    const commandHandler = handlers.get("nomi:production-runs:command");
    expect(commandHandler).toBeTypeOf("function");

    await commandHandler!(trustedEvent(), {
      projectId: "proj-1", runId: draft.runId,
      command: { commandId: "cmd-pause", expectedRevision: 1, type: "run.control", payload: { action: "pause" } },
    });
    await commandHandler!(trustedEvent(), {
      projectId: "proj-1", runId: draft.runId,
      command: { commandId: "cmd-resume", expectedRevision: 2, type: "run.control", payload: { action: "resume" } },
    });
    await commandHandler!(trustedEvent(), {
      projectId: "proj-1", runId: draft.runId,
      command: { commandId: "cmd-cancel", expectedRevision: 3, type: "run.control", payload: { action: "cancel" } },
    });

    expect(observed.find((c) => c.commandId === "cmd-pause")?.humanGesture).toBeUndefined();
    expect(observed.find((c) => c.commandId === "cmd-resume")?.humanGesture).toBe(true);
    expect(observed.find((c) => c.commandId === "cmd-cancel")?.humanGesture).toBeUndefined();
  });
});
