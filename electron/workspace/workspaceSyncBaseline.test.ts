import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readWorkspaceSyncBaseline, writeWorkspaceSyncBaseline } from "./workspaceSyncBaseline";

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

  it("ignores malformed persisted entries", () => {
    const settingsRoot = tempRoot();
    fs.writeFileSync(path.join(settingsRoot, "workspace-sync-baseline.json"), JSON.stringify({ schemaVersion: 1, projects: { bad: { rootPath: 1 } } }), "utf8");

    expect(readWorkspaceSyncBaseline(settingsRoot, "bad", path.join(settingsRoot, "project"))).toBeNull();
  });
});
