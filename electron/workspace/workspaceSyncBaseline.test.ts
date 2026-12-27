import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  drainWorkspaceSyncBaselines,
  followWorkspaceSyncBaselineAfterOwnWrite,
  readWorkspaceSyncBaseline,
  writeWorkspaceSyncBaseline,
  writeWorkspaceSyncBaselineAsync,
} from "./workspaceSyncBaseline";

const roots: string[] = [];
afterEach(async () => {
  await drainWorkspaceSyncBaselines();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
function tempRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-sync-baseline-"));
  roots.push(root);
  return root;
}

describe("workspace sync baseline", () => {
  it("round-trips a device-local baseline including revision 0 and trims projectId", () => {
    const settingsRoot = tempRoot();
    const projectRoot = path.join(settingsRoot, "projects", "Film One");
    writeWorkspaceSyncBaseline(settingsRoot, "  project-1  ", { rootPath: projectRoot, revision: 0, contentHash: "hash-0" });

    expect(readWorkspaceSyncBaseline(settingsRoot, "project-1", projectRoot)).toEqual({
      rootPath: path.resolve(projectRoot),
      revision: 0,
      contentHash: "hash-0",
    });
  });

  it("rejects blank projectId on sync and async writes", async () => {
    const settingsRoot = tempRoot();
    const baseline = { rootPath: path.join(settingsRoot, "p"), revision: 1, contentHash: "h1" };
    expect(() => writeWorkspaceSyncBaseline(settingsRoot, "   ", baseline)).toThrow(/projectId is required/);
    await expect(writeWorkspaceSyncBaselineAsync(settingsRoot, "", baseline)).rejects.toThrow(/projectId is required/);
  });

  it("does not reuse a baseline when the project moves to another root", () => {
    const settingsRoot = tempRoot();
    writeWorkspaceSyncBaseline(settingsRoot, "project-1", { rootPath: path.join(settingsRoot, "old"), revision: 1, contentHash: "hash-1" });

    expect(readWorkspaceSyncBaseline(settingsRoot, "project-1", path.join(settingsRoot, "new"))).toBeNull();
    expect(readWorkspaceSyncBaseline(settingsRoot, "missing", path.join(settingsRoot, "old"))).toBeNull();
  });

  it("strictly validates persisted schemaVersion, projects container, revision integer >= 0, and non-empty contentHash", () => {
    const settingsRoot = tempRoot();
    const projectRoot = path.join(settingsRoot, "project");
    const file = path.join(settingsRoot, "workspace-sync-baseline.json");

    // Wrong schemaVersion resets entire store even if entry looks valid
    fs.writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 2,
        projects: { ok: { rootPath: projectRoot, revision: 1, contentHash: "h1" } },
      }),
      "utf8",
    );
    expect(readWorkspaceSyncBaseline(settingsRoot, "ok", projectRoot)).toBeNull();

    // Missing or non-object projects resets store
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, projects: null }), "utf8");
    expect(readWorkspaceSyncBaseline(settingsRoot, "ok", projectRoot)).toBeNull();

    // Mixed valid + each invalid field shape in projects
    fs.writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 1,
        projects: {
          nullEntry: null,
          primitiveEntry: "bad",
          badRoot: { rootPath: 1, revision: 1, contentHash: "h1" },
          floatRev: { rootPath: projectRoot, revision: 1.5, contentHash: "h1" },
          negRev: { rootPath: projectRoot, revision: -1, contentHash: "h1" },
          nanRev: { rootPath: projectRoot, revision: "1", contentHash: "h1" },
          emptyHash: { rootPath: projectRoot, revision: 1, contentHash: "" },
          nonStringHash: { rootPath: projectRoot, revision: 1, contentHash: 123 },
          goodZero: { rootPath: projectRoot, revision: 0, contentHash: "h0" },
        },
      }),
      "utf8",
    );

    for (const badId of ["nullEntry", "primitiveEntry", "badRoot", "floatRev", "negRev", "nanRev", "emptyHash", "nonStringHash"]) {
      expect(readWorkspaceSyncBaseline(settingsRoot, badId, projectRoot)).toBeNull();
    }
    expect(readWorkspaceSyncBaseline(settingsRoot, "goodZero", projectRoot)).toEqual({
      rootPath: path.resolve(projectRoot),
      revision: 0,
      contentHash: "h0",
    });
  });

  it("followWorkspaceSyncBaselineAfterOwnWrite returns absent, diverged, or followed without overwriting foreign edits", () => {
    const settingsRoot = tempRoot();
    const projectRoot = path.join(settingsRoot, "p1");

    expect(
      followWorkspaceSyncBaselineAfterOwnWrite(settingsRoot, "p1", {
        beforeHash: "h1",
        after: { revision: 2, contentHash: "h2" },
      }),
    ).toBe("absent");

    writeWorkspaceSyncBaseline(settingsRoot, "p1", { rootPath: projectRoot, revision: 1, contentHash: "h-other-device" });
    expect(
      followWorkspaceSyncBaselineAfterOwnWrite(settingsRoot, "p1", {
        beforeHash: "h-stale",
        after: { revision: 2, contentHash: "h2" },
      }),
    ).toBe("diverged");
    expect(readWorkspaceSyncBaseline(settingsRoot, "p1", projectRoot)?.contentHash).toBe("h-other-device");

    expect(
      followWorkspaceSyncBaselineAfterOwnWrite(settingsRoot, "p1", {
        beforeHash: "h-other-device",
        after: { revision: 3, contentHash: "h3" },
      }),
    ).toBe("followed");
    expect(readWorkspaceSyncBaseline(settingsRoot, "p1", projectRoot)).toEqual({
      rootPath: path.resolve(projectRoot),
      revision: 3,
      contentHash: "h3",
    });
  });

  it("serializes async writes, preserves concurrent sync writes, and settles via drainWorkspaceSyncBaselines", async () => {
    const settingsRoot = tempRoot();
    const rootA = path.join(settingsRoot, "a");
    const rootB = path.join(settingsRoot, "b");
    const rootC = path.join(settingsRoot, "c");

    const pA = writeWorkspaceSyncBaselineAsync(settingsRoot, "proj-a", { rootPath: rootA, revision: 1, contentHash: "ha" });
    // Concurrent sync write while async write is queued/active must not be clobbered
    writeWorkspaceSyncBaseline(settingsRoot, "proj-sync", { rootPath: rootC, revision: 7, contentHash: "hc" });
    const pB = writeWorkspaceSyncBaselineAsync(settingsRoot, "proj-b", { rootPath: rootB, revision: 2, contentHash: "hb" });

    await drainWorkspaceSyncBaselines();
    await Promise.all([pA, pB]);

    expect(readWorkspaceSyncBaseline(settingsRoot, "proj-a", rootA)).toEqual({
      rootPath: path.resolve(rootA),
      revision: 1,
      contentHash: "ha",
    });
    expect(readWorkspaceSyncBaseline(settingsRoot, "proj-b", rootB)).toEqual({
      rootPath: path.resolve(rootB),
      revision: 2,
      contentHash: "hb",
    });
    expect(readWorkspaceSyncBaseline(settingsRoot, "proj-sync", rootC)).toEqual({
      rootPath: path.resolve(rootC),
      revision: 7,
      contentHash: "hc",
    });
  });
});
