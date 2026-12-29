// Real path: OS session-end -> quitTeardown owner -> renderer flush request -> the real renderer
// persistence queue -> the real main project store on disk. Only Electron's event source and the
// IPC wire are faked.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }));

import { installQuitTeardown, requestQuit, resetQuitTeardownForTests } from "./quitTeardown";
import { createProject, projectDirById, readProject, readProjectAsync, saveProject } from "./projects/repository";
import { workspaceProjectFile } from "./workspace/workspacePaths";
import { installShutdownProjectFlush, SHUTDOWN_FLUSH_REQUEST_CHANNEL, SHUTDOWN_FLUSH_RESPONSE_CHANNEL } from "./shutdownProjectFlush";
import type { ProjectSaveCommand } from "./shared/contracts/projectSave";
import { useGenerationCanvasStore } from "../src/workbench/generationCanvas/store/generationCanvasStore";
import { normalizeRecord, normalizeSummary } from "../src/workbench/project/projectNormalize";
import { saveProjectRecord } from "../src/workbench/project/projectRepository";
import { subscribeWorkbenchProjectPersistence, type WorkbenchProjectSaveFn } from "../src/workbench/project/workbenchProjectSession";
import { bindShutdownProjectFlush } from "../src/workbench/project/useProjectWindowLifecycle";
import { useWorkbenchStore } from "../src/workbench/workbenchStore";

type SessionListener = (event?: { preventDefault?: () => void }) => void;

function openingBaseline(id: string) {
  const raw = readProject(id)!;
  return {
    savedRecord: normalizeRecord(normalizeSummary(raw)!, raw),
    workbenchRevision: useWorkbenchStore.getState().persistRevision,
    canvasRevision: useGenerationCanvasStore.getState().persistRevision,
  };
}

/** Told when a real save settles, before the queue runs onSaved. */
let onSaveSettled: ((id: string, saved: boolean) => void) | undefined;
const saveFromRenderer: WorkbenchProjectSaveFn = (id, payload, options) => {
  const pending = saveProjectRecord(id, payload, undefined, options);
  void pending.then(() => onSaveSettled?.(id, true), () => onSaveSettled?.(id, false));
  return pending;
};

function createHarness(options: { renderer?: "answers" | "silent"; windows?: Array<"answers" | "silent">; platform?: NodeJS.Platform }) {
  const kinds = options.windows ?? [options.renderer ?? "answers"];
  let signalAt: number | undefined;
  const timeline: Array<{ event: string; at: number; fields: object }> = [];
  const mark = (event: string, fields: object = {}) => {
    const at = performance.now();
    timeline.push({ event, at, fields });
    return at;
  };
  const details = () => JSON.stringify(timeline.map(({ event, at, fields }) => ({
    event, fromSignalMs: at - (signalAt ?? at), ...fields,
  })));
  const appListeners = new Map<string, (...args: never[]) => void>();
  const app = {
    on: vi.fn((event: string, listener: (...args: never[]) => void) => { appListeners.set(event, listener); return app; }),
    whenReady: vi.fn(() => Promise.resolve()),
    quit: vi.fn(),
    exit: vi.fn(),
  };
  const sessionListeners = new Map<string, SessionListener>();
  const sessionEnd = () => {
    signalAt ??= mark("session-end");
    sessionListeners.get("session-end")?.();
  };
  const osWindow = { on: vi.fn((event: string, listener: SessionListener) => { sessionListeners.set(event, listener); return osWindow; }) };
  const responseListeners: Array<(payload: unknown) => void> = [];
  let rendererHandler: (() => Promise<void>) | undefined;
  vi.stubGlobal("window", {
    ...window,
    nomiDesktop: {
      window: { onProjectFlushRequest: (cb: () => Promise<void>) => { rendererHandler = cb; return () => { rendererHandler = undefined; }; } },
      projects: {
        readAsync: async (id: string) => {
          mark("pre-read", { id });
          const previous = await readProjectAsync(id);
          mark("pre-read-resolved", { id, revision: previous?.revision });
          return previous;
        },
        save: async (id: string, command: ProjectSaveCommand) => {
          mark("save-request", { id });
          if (command.kind === "rename") throw new Error("Unexpected rename during shutdown");
          const value = await saveProject(id, structuredClone(command));
          mark("save-resolved", { id, revision: value.revision });
          return { ok: true, value };
        },
      },
    },
  });
  // The preload wiring: run the renderer handler, answer on the response channel.
  const replies: Promise<void>[] = [];
  const responses: Array<{ index: number; ok: boolean; ms: number }> = [];
  const elapsed = () => performance.now() - (signalAt ?? NaN);
  const windows = kinds.map((kind, index) => ({
    send: vi.fn((channel: string, payload: { requestId: string }) => {
      mark("flush-request", { index, kind });
      expect(channel).toBe(SHUTDOWN_FLUSH_REQUEST_CHANNEL);
      if (kind === "silent") return;
      const handler = rendererHandler;
      if (!handler) throw new Error("Shutdown flush handler was not bound");
      replies.push((async () => {
        let ok = true;
        try { await handler(); } catch { ok = false; }
        responses.push({ index, ok, ms: elapsed() });
        mark("flush-response", { index, ok });
        responseListeners.forEach((listener) => listener({ requestId: payload.requestId, ok }));
        expect(SHUTDOWN_FLUSH_RESPONSE_CHANNEL).toBeTruthy();
      })());
    }),
  }));
  const webContents = windows[0]!;
  const errors: string[] = [];
  const onError = (stage: string) => { mark(stage); errors.push(stage); };
  let recordExit!: (fields: Record<string, string | number>) => void;
  const exitReceipt = new Promise<Record<string, string | number>>((resolve) => { recordExit = resolve; });
  installQuitTeardown(app, {
    disposeBackgroundLifecycle: vi.fn(),
    stopDesktopCapabilityCore: vi.fn(),
    disposeDesktopLaneIpc: vi.fn(async () => undefined),
    abortAllActiveExports: vi.fn(() => 0),
    onError,
    onReceipt: (event, fields) => {
      mark(event, fields);
      if (event === "quit-exit") recordExit(fields);
    },
    systemSession: { platform: options.platform ?? "win32", powerMonitor: () => ({ on: vi.fn() }) },
  });
  installShutdownProjectFlush({ windows: () => windows, onResponse: (listener) => { responseListeners.push(listener); }, onError });
  (appListeners.get("browser-window-created") as unknown as ((event: unknown, window: unknown) => void) | undefined)?.({}, osWindow);
  const emitApp = (event: "before-quit" | "will-quit") => (appListeners.get(event) as unknown as (e: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
  const unbind = bindShutdownProjectFlush();
  const finishReplies = () => Promise.all(replies);
  const settle = async () => {
    try {
      if (windows.some(({ send }) => send.mock.calls.length)) await exitReceipt;
      await finishReplies();
    } finally {
      unbind?.();
    }
  };
  return {
    app, errors, webContents, windows, emitApp, sessionEnd, settle, mark, details, responses,
    elapsed, exitReceipt, finishReplies,
  };
}

function manifestSnapshot(raw: string) {
  const record = JSON.parse(raw) as { id: string; revision: number; payload: { categories?: Array<{ name: string }> } };
  return { id: record.id, revision: record.revision, names: record.payload.categories?.map(({ name }) => name) ?? [] };
}

describe("OS session end silently saves the project", () => {
  let projectsRoot = "";
  let settingsRoot = "";
  let projectId = "";
  const saveSpy = vi.fn(saveFromRenderer);
  let dispose: () => Promise<void>;
  let releaseWrite: (() => void) | undefined;
  let stopObserving: (() => Promise<void>) | undefined;
  let current: ReturnType<typeof createHarness> | undefined;
  const initialWorkbench = useWorkbenchStore.getState();
  const harness = (options: Parameters<typeof createHarness>[0]) => {
    current = createHarness(options);
    return current;
  };

  function observeProject(run: ReturnType<typeof createHarness>, measureVisibility = false, secondId?: string) {
    const secondFile = secondId ? fs.realpathSync(workspaceProjectFile(projectDirById(secondId)!)) : undefined;
    let secondDisk: ReturnType<typeof manifestSnapshot> | undefined;
    const file = fs.realpathSync(workspaceProjectFile(projectDirById(projectId)!));
    let read: Promise<void> | undefined;
    type Visibility = { ms: number; disk: ReturnType<typeof manifestSnapshot> };
    let reportRead!: (result: Visibility) => void;
    const firstRead = new Promise<Visibility>((resolve) => { reportRead = resolve; });
    let atExit: {
      ms: number;
      disk: ReturnType<typeof manifestSnapshot>;
      writes: number;
      replies: typeof run.responses;
      errors: string[];
    } | undefined;
    let writes = 0;

    // The save returning is an upper bound on publication. Only a completed read of the primary
    // file proves visibility.
    onSaveSettled = (id, saved) => {
      if (id !== projectId) return;
      if (!saved) { run.mark("project-save-failed"); return; }
      run.mark("project-save-resolved", { write: ++writes });
      if (!measureVisibility || read || atExit) return;
      read = fs.promises.readFile(file, "utf8").then((raw) => {
        const disk = manifestSnapshot(raw);
        reportRead({ ms: run.elapsed(), disk });
        run.mark("manifest-read", disk);
      }).catch((error: unknown) => { run.mark("manifest-read-failed", { error: String(error) }); });
    };
    stopObserving = async () => { onSaveSettled = undefined; await read; };
    run.app.exit.mockImplementationOnce(() => {
      const ms = run.elapsed();
      run.mark("app.exit");
      try {
        const disk = manifestSnapshot(fs.readFileSync(file, "utf8"));
        atExit = { ms, disk, writes, replies: [...run.responses], errors: [...run.errors] };
        run.mark("exit-file", disk);
        if (secondFile) {
          secondDisk = manifestSnapshot(fs.readFileSync(secondFile, "utf8"));
          run.mark("exit-file", secondDisk);
        }
      } catch (error) {
        run.mark("exit-read-failed", { error: String(error) });
      }
    });
    return {
      firstRead,
      async exit(receipt: Record<string, string | number>, ...answeringWindows: [number, ...number[]]) {
        // Include late work in diagnostics only. Neither disposal nor a late reply can change atExit.
        await run.finishReplies();
        await read;
        const details = run.details();
        expect(run.app.exit, details).toHaveBeenCalledWith(0);
        expect(run.app.exit, details).toHaveBeenCalledOnce();
        if (!atExit) throw new Error(`Missing project snapshot at exit: ${details}`);
        expect(atExit.disk.id, details).toBe(projectId);
        expect(atExit.ms, details).toBeLessThanOrEqual(500);
        expect(receipt.reason, details).toBe("session-end");
        expect(run.windows.every(({ send }) => send.mock.calls.length === 1), details).toBe(true);
        expect(atExit.replies.map(({ index }) => index).sort((a, b) => a - b), details).toEqual(answeringWindows);
        for (const reply of atExit.replies) {
          expect(reply.ok, details).toBe(true);
          expect(reply.ms, details).toBeLessThanOrEqual(400);
        }
        if (secondId) expect(secondDisk?.id, details).toBe(secondId);
        return { ...atExit, secondDisk };
      },
    };
  }

  function holdFirstSave() {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    saveSpy.mockImplementationOnce(async (...args) => {
      current?.mark("first-save-held");
      await gate;
      return saveFromRenderer(...args);
    });
    releaseWrite = release;
    return () => {
      current?.mark("first-save-released");
      release();
      releaseWrite = undefined;
    };
  }

  beforeEach(() => {
    vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
    resetQuitTeardownForTests();
    projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-shutdown-proj-"));
    settingsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-shutdown-set-"));
    vi.stubEnv("NOMI_PROJECTS_DIR", projectsRoot);
    vi.stubEnv("NOMI_SETTINGS_DIR", settingsRoot);
    projectId = createProject({ name: "shutdown-save" }).id;
    saveSpy.mockReset();
    dispose = subscribeWorkbenchProjectPersistence({
      projectId, baseline: openingBaseline(projectId), isHydrating: () => false, canPersist: () => true,
      saveProject: saveSpy, onSaved: ({ revision }) => { current?.mark("onSaved", { revision }); },
    });
  });
  afterEach(async () => {
    // If an assertion fails before release, settle this case's write and quit before resetting the owner.
    releaseWrite?.();
    releaseWrite = undefined;
    try {
      try { await current?.settle(); } finally {
        try { await stopObserving?.(); } finally { await dispose(); }
      }
    } finally {
      stopObserving = undefined;
      current = undefined;
      resetQuitTeardownForTests();
      useWorkbenchStore.setState(initialWorkbench, true);
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      fs.rmSync(projectsRoot, { recursive: true, force: true });
      fs.rmSync(settingsRoot, { recursive: true, force: true });
    }
  });

  const savedCategoryNames = (): string[] => ((readProject(projectId)?.payload as { categories?: Array<{ name: string }> } | undefined)?.categories ?? []).map((c) => c.name);

  it("writes the unsaved edit into the project file before the process exits", async () => {
    const run = harness({ renderer: "answers" });
    useWorkbenchStore.getState().addCategory("关机前的新分组"); // debounced: not on disk yet
    expect(savedCategoryNames()).not.toContain("关机前的新分组");

    run.sessionEnd();
    await vi.waitFor(() => expect(run.app.exit).toHaveBeenCalledWith(0));
    expect(savedCategoryNames()).toContain("关机前的新分组");
    expect(run.errors).toEqual([]);
  });

  it("an upgraded quit sends the live renderer once and waits for the real project write", async () => {
    const run = harness({ renderer: "answers" });
    const name = "普通退出中收到系统结束信号";
    let atExit: string[] = [];
    run.app.exit.mockImplementation(() => { atExit = savedCategoryNames(); });
    useWorkbenchStore.getState().addCategory(name);
    expect(savedCategoryNames()).not.toContain(name);
    run.emitApp("will-quit");
    run.sessionEnd();
    run.sessionEnd();
    await vi.waitFor(() => expect(run.app.exit).toHaveBeenCalledWith(0));
    expect(run.webContents.send).toHaveBeenCalledOnce();
    expect(saveSpy).toHaveBeenCalledOnce();
    expect(atExit).toContain(name);
    expect(run.errors).toEqual([]);
  });

  it("lets the shutdown go within the budget and logs it when the renderer never answers", async () => {
    const run = harness({ renderer: "silent" });
    useWorkbenchStore.getState().addCategory("没人回执的分组");
    run.sessionEnd();
    await vi.waitFor(() => expect(run.app.exit).toHaveBeenCalledWith(0), { timeout: 1500 });
    expect(run.errors).toContain("renderer-project-flush-timeout");
  });

  it("does not touch the disk when nothing changed since the last save", async () => {
    const run = harness({ renderer: "answers" });
    run.sessionEnd();
    await vi.waitFor(() => expect(run.app.exit).toHaveBeenCalledWith(0));
    expect(run.webContents.send).toHaveBeenCalledOnce();
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it("reports a failed save (read-only or full disk) and still lets the shutdown go", async () => {
    saveSpy.mockRejectedValueOnce(new Error("ENOSPC"));
    const run = harness({ renderer: "answers" });
    useWorkbenchStore.getState().addCategory("磁盘满的分组");
    run.sessionEnd();
    await vi.waitFor(() => expect(run.app.exit).toHaveBeenCalledWith(0));
    expect(run.errors).toContain("renderer-project-flush-failed");
  });

  it("waits for the save already in flight, then writes the newest edit once, losing nothing", async () => {
    const release = holdFirstSave();
    const run = harness({ renderer: "answers" });
    const observation = observeProject(run);
    useWorkbenchStore.getState().addCategory("在途那次的分组");
    await vi.waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1), { timeout: 2000 }); // debounce fired, write blocked
    useWorkbenchStore.getState().addCategory("存盘途中新改的分组");

    run.sessionEnd();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(run.app.exit, run.details()).not.toHaveBeenCalled(); // receipt waits for the in-flight write
    release();
    const receipt = await vi.waitFor(() => run.exitReceipt);
    const exit = await observation.exit(receipt, 0);
    const details = run.details();
    expect(exit.disk.names, details).toEqual(expect.arrayContaining(["在途那次的分组", "存盘途中新改的分组"]));
    expect(saveSpy, details).toHaveBeenCalledTimes(2); // the in-flight one + exactly one catch-up write
    expect(exit.writes, details).toBe(2);
    expect(run.errors, details).toEqual([]);
  });

  it("saves every window's project when two windows both answer, writing each once", async () => {
    const secondId = createProject({ name: "shutdown-save-2" }).id;
    const secondSave = vi.fn(saveFromRenderer);
    const disposeSecond = subscribeWorkbenchProjectPersistence({
      projectId: secondId, baseline: openingBaseline(secondId), isHydrating: () => false, canPersist: () => true, saveProject: secondSave, onSaved: vi.fn(),
    });
    try {
      const run = harness({ windows: ["answers", "answers"] });
      const observation = observeProject(run, false, secondId);
      useWorkbenchStore.getState().addCategory("两个窗口的新分组");
      run.sessionEnd();
      await vi.waitFor(() => expect(run.app.exit).toHaveBeenCalledWith(0));
      const names = (id: string) => ((readProject(id)?.payload as { categories?: Array<{ name: string }> } | undefined)?.categories ?? []).map((c) => c.name);
      expect(names(projectId), run.details()).toContain("两个窗口的新分组");
      expect(names(secondId), run.details()).toContain("两个窗口的新分组");
      expect(saveSpy).toHaveBeenCalledTimes(1);
      expect(secondSave).toHaveBeenCalledTimes(1);
      expect(run.windows.every((w) => w.send.mock.calls.length === 1)).toBe(true);
      const exit = await observation.exit(await run.exitReceipt, 0, 1);
      expect(exit.disk.names, run.details()).toContain("两个窗口的新分组");
      expect(exit.secondDisk?.names, run.details()).toContain("两个窗口的新分组");
      expect(run.errors).toEqual([]);
    } finally {
      await disposeSecond();
    }
  });

  it("one silent window does not hold back the other window's save, and the whole thing stays in budget", async () => {
    const run = harness({ windows: ["silent", "answers"] });
    const observation = observeProject(run, true);
    const name = "另一个窗口没回执的分组";
    useWorkbenchStore.getState().addCategory(name);
    run.sessionEnd();
    // Both waits subscribe to one-shot signals. Keep collecting the exit evidence on a missed read.
    const [visibility, receipt] = await Promise.allSettled([
      vi.waitFor(() => observation.firstRead, { timeout: 300 }),
      vi.waitFor(() => run.exitReceipt, { timeout: 1500 }),
    ]);
    if (receipt.status === "rejected") throw new Error(run.details(), { cause: receipt.reason });
    const exit = await observation.exit(receipt.value, 1);
    const details = run.details();
    if (visibility.status === "rejected") throw new Error(`No project read within 300 ms: ${details}`, { cause: visibility.reason });
    expect(visibility.value.disk.id, details).toBe(projectId);
    expect(visibility.value.disk.names, details).toContain(name);
    expect(visibility.value.ms, details).toBeLessThanOrEqual(300);
    expect(visibility.value.ms, details).toBeLessThanOrEqual(exit.ms);
    expect(exit.disk.names, details).toContain(name);
    expect(exit.errors, details).toContain("renderer-project-flush-timeout");
  });

  it("a flush held up by an in-flight write still catches an edit made after the flush began", async () => {
    const release = holdFirstSave();
    const run = harness({ renderer: "answers" });
    useWorkbenchStore.getState().addCategory("首笔卡住的分组");
    await vi.waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1), { timeout: 2000 });

    run.sessionEnd(); // flush starts and waits on the blocked first write
    await vi.waitFor(() => expect(run.webContents.send).toHaveBeenCalledTimes(1));
    useWorkbenchStore.getState().addCategory("flush 开始后才产生的分组"); // re-arms saveScheduled
    expect(run.app.exit).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => expect(run.app.exit).toHaveBeenCalledWith(0));
    expect(savedCategoryNames()).toEqual(expect.arrayContaining(["首笔卡住的分组", "flush 开始后才产生的分组"]));
    expect(saveSpy).toHaveBeenCalledTimes(2);
  });

  describe("normal quits never ask the renderer to flush", () => {
    it.each(["win32", "darwin", "linux"] as const)("plain will-quit on %s", async (platform) => {
      const run = harness({ renderer: "answers", platform });
      useWorkbenchStore.getState().addCategory("普通退出前的分组");
      run.emitApp("before-quit");
      run.emitApp("will-quit");
      await vi.waitFor(() => expect(run.app.exit).toHaveBeenCalledWith(0));
      expect(run.windows.every((w) => w.send.mock.calls.length === 0)).toBe(true);
    });

    it("app.quit() requested by the app, then the close confirmation, then will-quit", async () => {
      const run = harness({ renderer: "answers", platform: "darwin" });
      requestQuit(); // what a confirmed close resumes with
      expect(run.app.quit).toHaveBeenCalled();
      run.emitApp("before-quit");
      run.emitApp("will-quit");
      await vi.waitFor(() => expect(run.app.exit).toHaveBeenCalledWith(0));
      expect(run.windows.every((w) => w.send.mock.calls.length === 0)).toBe(true);
    });
  });
});
