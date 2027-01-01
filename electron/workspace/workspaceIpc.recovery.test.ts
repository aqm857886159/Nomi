import type { MessageBoxOptions } from "electron";
import { describe, expect, it, vi } from "vitest";
import { recoverLibraryAtStartup, createWorkspacePicker, localRecoveryDestination } from "./workspaceIpc";
import type { RecoveryInspection, RecoveryItem, RecoveryResult } from "./workspaceRegistryRecovery";
import { desktopT } from "../desktopStrings";
import path from "node:path";
import os from "node:os";
import fs from "node:fs/promises";

const entry = (id: string): RecoveryItem => ({ id, name: id, rootPath: path.join(os.tmpdir(), "nomi-recovery-preview", id), source: "native", state: "add" });

function rehearsal(steps: number[], initial = [entry("X")], status: RecoveryResult["status"] = "committed") {
  const commit = vi.fn(async (): Promise<RecoveryResult> => status === "committed" ? { status, ids: ["X"] } : { status });
  const preview = vi.fn(async (roots: readonly string[]) => ({
    items: [...initial, ...roots.map((rootPath) => ({ ...entry("Y"), rootPath }))],
    canCommit: !initial.some((item) => item.state === "blocked"), commit,
  }));
  const inspect = vi.fn(async (): Promise<RecoveryInspection> => ({ status: "damaged", preview }));
  const backupPath = path.join(os.tmpdir(), "nomi-recovery-preview", "original-test.json");
  const dialog = {
    showMessageBox: vi.fn(async (_options: MessageBoxOptions) => ({ response: steps.shift() ?? 0 })),
    showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: [entry("Y").rootPath] })),
    showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: backupPath })),
  };
  const boot = { dialog, isSafe: vi.fn(() => true), isLocal: vi.fn(() => true), inspect };
  return { boot, commit, preview, inspect, backupPath, ...dialog };
}

describe("cold library recovery", () => {
  it("keeps the first window closed through an unfinished inspection and drops a revoked session", async () => {
    const r = rehearsal([2, 1, 1]);
    let safe = true;
    const inspect = async () => {
      const result = await r.inspect();
      safe = false;
      return result;
    };
    await recoverLibraryAtStartup({ ...r.boot, inspect, isSafe: () => safe });
    expect(r.inspect).toHaveBeenCalledTimes(1);
    expect(r.showMessageBox).not.toHaveBeenCalled();
    expect(r.commit).not.toHaveBeenCalled();
  });

  it("reads again before choosing, previews an additional folder and commits only after final consent", async () => {
    const r = rehearsal([1, 2, 2, 1, 1]);
    await recoverLibraryAtStartup(r.boot);
    expect(r.inspect).toHaveBeenCalledTimes(2);
    expect(r.preview.mock.calls).toEqual([[[]], [[entry("Y").rootPath]]]);
    expect(r.showOpenDialog).toHaveBeenCalledWith(expect.objectContaining({ properties: ["openDirectory"] }));
    expect(r.commit).toHaveBeenCalledExactlyOnceWith({ backupPath: r.backupPath, confirmed: true, isSafe: r.boot.isSafe });
    expect(r.commit.mock.invocationCallOrder[0]).toBeGreaterThan(r.showMessageBox.mock.invocationCallOrder[4]);
    for (const [options] of r.showMessageBox.mock.calls) {
      expect(options).toMatchObject({ defaultId: 0, cancelId: 0 });
    }
    expect(r.showMessageBox.mock.calls.at(-1)?.[0].detail).toContain(r.backupPath);
  });

  it.each(["healthy", "unknown", "unavailable"] as const)("never proposes rebuilding a %s list", async (status) => {
    const r = rehearsal([2]);
    r.inspect.mockResolvedValue({ status });
    await recoverLibraryAtStartup(r.boot);
    expect(r.showMessageBox).toHaveBeenCalledTimes(status === "healthy" ? 0 : 1);
    expect(r.showMessageBox.mock.calls[0]?.[0].buttons ?? []).not.toContain(desktopT("workspace.recovery.find"));
    expect(r.showSaveDialog).not.toHaveBeenCalled();
    expect(r.commit).not.toHaveBeenCalled();
  });

  it("cancels review, saving, picking or final consent without writing", async () => {
    for (const steps of [[0], [2, 0], [2, 1, 0], [2, 2, 0]]) {
      const r = rehearsal(steps);
      r.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
      await recoverLibraryAtStartup(r.boot);
      expect(r.commit).not.toHaveBeenCalled();
    }
    const canceled = rehearsal([2, 1, 1]);
    canceled.showSaveDialog.mockResolvedValue({ canceled: true, filePath: "" });
    await recoverLibraryAtStartup(canceled.boot);
    expect(canceled.preview).not.toHaveBeenCalled();
  });

  it("requires an explicit empty start and never accepts a blocked candidate", async () => {
    const empty = rehearsal([2, 1, 1], []);
    await recoverLibraryAtStartup(empty.boot);
    expect(empty.commit).toHaveBeenCalledWith(expect.objectContaining({ startEmpty: true }));
    const conflict = rehearsal([2, 0], [{ ...entry("X"), state: "blocked" }]);
    await recoverLibraryAtStartup(conflict.boot);
    expect(conflict.showMessageBox.mock.calls[1][0].buttons).not.toContain(desktopT("workspace.recovery.next"));
    expect(conflict.commit).not.toHaveBeenCalled();
  });

  it("paginates every item before allowing final consent and goes back without changing assignments", async () => {
    const r = rehearsal([2, 1, 2, 1, 1, 1], Array.from({ length: 5 }, (_, index) => entry("item-" + index)));
    await recoverLibraryAtStartup(r.boot);
    expect(r.showMessageBox.mock.calls[1][0].detail).toContain("item-3");
    expect(r.showMessageBox.mock.calls[2][0].detail).toContain("item-4");
    expect(r.showMessageBox.mock.calls[3][0].detail).toBe(r.showMessageBox.mock.calls[1][0].detail);
    expect(r.commit).toHaveBeenCalledTimes(1);
  });

  it("shows retained offline locations and the saved copy after confirmation", async () => {
    const offline = { ...entry("offline"), state: "missing" as const };
    const r = rehearsal([2, 1, 1], [entry("X"), offline]);
    await recoverLibraryAtStartup(r.boot);
    const result = r.showMessageBox.mock.calls.at(-1)?.[0];
    expect(result?.detail).toContain(r.backupPath);
    expect(result?.detail).toContain(offline.rootPath);
    expect(result?.detail).not.toContain(entry("X").rootPath);
  });

  it("stops when a writer appears at confirmation and never replays an unverified change", async () => {
    const unsafe = rehearsal([2, 1, 1]);
    unsafe.boot.isSafe.mockImplementation(() => unsafe.showMessageBox.mock.calls.length < 3);
    await recoverLibraryAtStartup(unsafe.boot);
    expect(unsafe.commit).not.toHaveBeenCalled();
    const interrupted = rehearsal([2, 1, 1, 0, 2, 1, 1], undefined, "unverified");
    await recoverLibraryAtStartup(interrupted.boot);
    expect(interrupted.commit).toHaveBeenCalledTimes(1);
    expect(interrupted.showMessageBox.mock.calls.at(-1)?.[0].message).toBe(desktopT("workspace.recovery.unverified"));
  });

  it("checks a new local name without creating a file and refuses an existing entry", async () => {
    const home = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), "nomi-confirm-copy-"));
    try {
      const file = path.join(home, "original.json");
      await expect(localRecoveryDestination(file, home)).resolves.toBe(true);
      expect(await fs.readdir(home)).toEqual([]);
      await fs.mkdir(file);
      await expect(localRecoveryDestination(file, home)).resolves.toBe(false);
    } finally {
      await fs.rm(home, { recursive: true, force: true });
    }
  });

  it("does not commit if a writer appears while checking the final copy location", async () => {
    const r = rehearsal([2, 1, 1]);
    const isLocal = vi.fn(async () => {
      if (r.showMessageBox.mock.calls.length === 3) r.boot.isSafe.mockReturnValue(false);
      return true;
    });
    await recoverLibraryAtStartup({ ...r.boot, isLocal });
    expect(isLocal).toHaveBeenCalledTimes(2);
    expect(r.commit).not.toHaveBeenCalled();
  });

  it("refuses remote and cloud destinations before publishing", async () => {
    await expect(localRecoveryDestination(path.join(os.tmpdir(), "OneDrive", "list.json"), os.tmpdir())).resolves.toBe(false);
    await expect(localRecoveryDestination("\\\\server\\share\\list.json")).resolves.toBe(false);
    const r = rehearsal([2, 0, 0]);
    r.boot.isLocal.mockReturnValue(false);
    await recoverLibraryAtStartup(r.boot);
    expect(r.commit).not.toHaveBeenCalled();
  });
});

describe("one native folder selection", () => {
  it("binds consent to the picking frame, consumes it once and refuses a stale session", async () => {
    const { boot, commit } = rehearsal([1]);
    const item = entry("Y");
    const picker = createWorkspacePicker({
      dialog: boot.dialog, prepare: async () => ({ status: "candidate", item, commit }),
      isSafe: boot.isSafe, createProject: vi.fn(),
    });
    const owner = { mainFrame: {}, isDestroyed: () => false };
    const payload = { rootPath: item.rootPath };
    await picker.select(owner);
    await expect(picker.open({ ...owner, mainFrame: {} }, payload)).rejects.toThrow(/native picker/);
    await expect(picker.open(owner, payload)).resolves.toEqual({ registeredOnly: true });
    await expect(picker.open(owner, payload)).rejects.toThrow(/native picker/);
    expect(boot.isSafe, "a pure addition never asks whether other projects are busy").not.toHaveBeenCalled();
    // Changing the location of a listed project still asks everything.
    item.previousRoot = entry("X").rootPath;
    await picker.select(owner);
    boot.isSafe.mockReturnValue(false);
    await expect(picker.open(owner, payload)).resolves.toEqual({ canceled: true });
    expect(commit).toHaveBeenCalledTimes(1);
  });
});
