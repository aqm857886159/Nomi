import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readWorkspaceSyncBaseline, writeWorkspaceSyncBaseline, writeWorkspaceSyncBaselineAsync } from "./workspaceSyncBaseline";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
function tempRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-sync-baseline-"));
  roots.push(root);
  return root;
}

describe("workspace sync baseline", () => {
  it("round-trips a device-local baseline for the same project root", () => {
    const settingsRoot = tempRoot();
    const projectRoot = path.join(settingsRoot, "projects", "Film One");
    writeWorkspaceSyncBaseline(settingsRoot, "project-1", { rootPath: projectRoot, revision: 4, contentHash: "hash-4" });

    expect(readWorkspaceSyncBaseline(settingsRoot, "project-1", projectRoot)).toEqual({
      rootPath: path.resolve(projectRoot),
      revision: 4,
      contentHash: "hash-4",
    });
  });

  it("does not reuse a baseline when the project moves to another root", () => {
    const settingsRoot = tempRoot();
    writeWorkspaceSyncBaseline(settingsRoot, "project-1", { rootPath: path.join(settingsRoot, "old"), revision: 1, contentHash: "hash-1" });

    expect(readWorkspaceSyncBaseline(settingsRoot, "project-1", path.join(settingsRoot, "new"))).toBeNull();
  });

  it("rejects a stale acknowledgement when the prepared write changed under the same old fingerprint", () => {
    const settingsRoot = tempRoot();
    const file = path.join(settingsRoot, "workspace-sync-baseline.json");
    const old = { rootPath: settingsRoot, revision: 4, contentHash: "hash-4" };
    const pending = { revision: 5, contentHash: "a".repeat(64) };
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, projects: { film: { ...old, pending } } }));
    const stale = { ...old, revision: 5, contentHash: "b".repeat(64) };
    expect(writeWorkspaceSyncBaseline(settingsRoot, "film", stale, old.contentHash)).toBe(false);
    expect(readWorkspaceSyncBaseline(settingsRoot, "film", settingsRoot)).toEqual({ ...old, pending });
    expect(writeWorkspaceSyncBaseline(settingsRoot, "film", { ...old, ...pending }, old.contentHash)).toBe(true);
    expect(readWorkspaceSyncBaseline(settingsRoot, "film", settingsRoot)).toEqual({ ...old, ...pending });
  });

  it.each(["EACCES", "EIO"])("preserves other projects on a failed initial registration read (%s)", async code => {
    const settings = tempRoot();
    const file = path.join(settings, "workspace-sync-baseline.json");
    const x = {
      rootPath: path.join(settings, "x"), revision: 4, contentHash: "a".repeat(64),
      pending: { revision: 5, contentHash: "b".repeat(64) },
    };
    const y = { rootPath: path.join(settings, "y"), revision: 0, contentHash: "c".repeat(64) };
    const original = JSON.stringify({ schemaVersion: 1, projects: { x } });
    fs.writeFileSync(file, original);
    const read = fs.readFile.bind(fs) as (...args: unknown[]) => void;
    let faults = 0;
    const fault = vi.spyOn(fs, "readFile").mockImplementation(((...args: unknown[]) => {
      if (args[0] !== file || faults) return read(...args);
      faults++;
      process.nextTick(args.at(-1) as (error: Error) => void, Object.assign(new Error(code), { code }));
    }) as typeof fs.readFile);
    try {
      const result = await writeWorkspaceSyncBaselineAsync(settings, "y", y).catch((error: unknown) => error);
      expect(faults).toBe(1);
      expect(fs.readFileSync(file, "utf8")).toBe(original);
      expect(result).toMatchObject({ code });
      await expect(writeWorkspaceSyncBaselineAsync(settings, "y", y)).resolves.toBe(true);
      expect(JSON.parse(fs.readFileSync(file, "utf8")).projects).toEqual({ x, y });
    } finally {
      fault.mockRestore();
    }
  });

  it("distinguishes unknown entries from a missing registration", () => {
    const settingsRoot = tempRoot();
    fs.writeFileSync(path.join(settingsRoot, "workspace-sync-baseline.json"), JSON.stringify({ schemaVersion: 1, projects: { bad: { rootPath: 1 } } }), "utf8");

    expect(readWorkspaceSyncBaseline(settingsRoot, "bad", path.join(settingsRoot, "project"))).toBeUndefined();
  });
});
