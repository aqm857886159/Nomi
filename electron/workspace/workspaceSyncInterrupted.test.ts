import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createWorkspaceProject, readWorkspaceProjectAsync, saveWorkspaceProject } from "./workspaceRepository";
import { workspaceProjectFile } from "./workspacePaths";
import { withWorkspaceManifestStagedTransaction } from "./workspaceManifestTransaction";
import { inspectProjectsSyncBatch } from "./workspaceSyncIpc";
import { inspectWorkspaceSync } from "./workspaceSync";
import { readWorkspaceSyncBaseline, writeWorkspaceSyncBaselineAsync } from "./workspaceSyncBaseline";

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-save-restart-"));
  dirs.push(base);
  const root = path.join(base, "project");
  const deps = { settingsRoot: path.join(base, "local"), defaultProjectsRoot: base };
  const { id } = createWorkspaceProject({ rootPath: root, record: { name: "cut", payload: { cut: 0 } } }, deps);
  const manifest = workspaceProjectFile(root);
  const baseline = path.join(deps.settingsRoot, "workspace-sync-baseline.json");
  const inspect = async (settingsRoot = deps.settingsRoot) =>
    (await inspectProjectsSyncBatch(settingsRoot, [id], { rootPathOf: () => root }))[id]!;
  const read = () => JSON.parse(fs.readFileSync(manifest, "utf8"));
  const replace = (value: unknown) => withWorkspaceManifestStagedTransaction(root, (tx) => {
    tx.replaceJson(tx.manifestPath, value);
  });
  const interrupt = async (change: Parameters<typeof saveWorkspaceProject>[1]) => {
    const old = fs.readFileSync(manifest);
    // Fail opening only the acknowledgement temp file. The real project and preparation have already landed.
    const open = fs.open.bind(fs);
    const interrupted = vi.spyOn(fs, "open").mockImplementation(((...args: unknown[]) => {
      if (String(args[0]).startsWith(path.join(deps.settingsRoot, ".workspace-sync-baseline.json."))
        && !fs.readFileSync(manifest).equals(old)) {
        const callback = args.at(-1) as (error: Error) => void;
        return process.nextTick(callback, Object.assign(new Error("interrupted before acknowledgement"), { code: "ENOSPC" }));
      }
      return (open as (...values: unknown[]) => void)(...args);
    }) as typeof fs.open);
    try {
      await expect(saveWorkspaceProject(id, change, deps)).rejects.toThrow("interrupted before acknowledgement");
    } finally {
      interrupted.mockRestore();
    }
    expect(readWorkspaceSyncBaseline(deps.settingsRoot, id, root)?.pending?.revision).toBe(read().revision);
  };
  return { base, root, deps, id, manifest, baseline, inspect, read, replace, interrupt };
}

describe("library after manifest replacement but before local sync acknowledgement", () => {
  it.each([false, true])("repairs the local baseline once, preserving the last edit (view only: %s)", async viewportsOnly => {
    const f = setup();
    const fields = Object.keys(f.read());
    const cast = { zoom: 0.5, offset: { x: 10, y: 20 } };
    const payload = viewportsOnly ? { categoryViewports: { cast } } : { cut: 1 };
    await f.interrupt({ viewportsOnly, payload });
    expect(Object.keys(f.read())).toEqual(fields);
    const saved = fs.readFileSync(f.manifest);
    const first = await f.inspect();
    expect(first.status).toBe("ready");
    const committed = readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root);
    expect(committed?.contentHash).toBe(first.contentHash);
    expect(committed).not.toHaveProperty("pending");
    expect((await f.inspect()).status).toBe("ready");
    expect((await readWorkspaceProjectAsync(f.id, f.deps))?.payload).toMatchObject(payload);
    expect(fs.readFileSync(f.manifest)).toEqual(saved);
  });

  it.each([false, true])("accepts a second local save after a missed acknowledgement without reopening (view only: %s)", async viewportsOnly => {
    const f = setup();
    const payload = viewportsOnly ? { categoryViewports: { cast: { zoom: 0.5, offset: { x: 1, y: 2 } } } } : { cut: 1 };
    await f.interrupt({ viewportsOnly, payload });
    const first = f.read();
    await saveWorkspaceProject(f.id, { payload: { cut: 2 } }, f.deps);
    const final = f.read();
    expect(final.revision).toBe(first.revision + 1);
    expect(final.payload).toMatchObject({ cut: 2 });
    const beforeInspection = readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root);
    expect(beforeInspection).not.toHaveProperty("pending");
    const inspection = await f.inspect();
    expect(inspection.status).toBe("ready");
    expect(beforeInspection).toMatchObject({ revision: final.revision, contentHash: inspection.contentHash });
  });

  it("can recover the later write after two interrupted acknowledgements without inspecting in between", async () => {
    const f = setup();
    await f.interrupt({ payload: { cut: 1 } });
    const previous = f.read();
    await f.interrupt({ payload: { cut: 2 } });
    expect((await f.inspect()).status).toBe("ready");
    expect(f.read().payload).toMatchObject({ cut: 2 });
    await f.replace(previous);
    expect((await f.inspect()).status).toBe("external-change");
  });

  it.each([false, true])("keeps one inspection consistent during continuous local saves (missing asset: %s)", async missing => {
    const f = setup();
    let calls = 0;
    const result = await inspectProjectsSyncBatch(f.deps.settingsRoot, [f.id], {
      rootPathOf: () => f.root,
      inspect: async (...args) => {
        const asset = missing ? `nomi-local://asset/${f.id}/lost.png` : undefined;
        await saveWorkspaceProject(f.id, { payload: { cut: ++calls, asset } }, f.deps);
        return inspectWorkspaceSync(...args);
      },
    });
    expect(result[f.id]).toMatchObject({
      status: missing ? "missing-assets" : "ready",
      observedRevision: 1,
      missingAssetCount: missing ? 1 : 0,
    });
    expect(calls).toBe(1);
  });

  it("keeps the newest registration if an initial inspection comes back late", async () => {
    const f = setup();
    const other = path.join(f.base, "other");
    let calls = 0;
    const result = await inspectProjectsSyncBatch(other, [f.id], {
      rootPathOf: () => f.root,
      inspect: async (...args) => {
        const info = await inspectWorkspaceSync(...args);
        if (++calls === 1) {
          await saveWorkspaceProject(f.id, { payload: { cut: 1 } }, f.deps);
          await f.inspect(other);
        }
        return info;
      },
    });
    expect(result[f.id]).toMatchObject({ status: "ready", observedRevision: 1 });
    expect(readWorkspaceSyncBaseline(other, f.id, f.root)).toMatchObject({ revision: 1, contentHash: result[f.id]?.contentHash });
  });

  it("rejects a stored pending revision that does not match the locked manifest", async () => {
    const f = setup();
    await f.interrupt({ payload: { cut: 1 } });
    const store = JSON.parse(fs.readFileSync(f.baseline, "utf8"));
    store.projects[f.id].pending.revision = 0;
    fs.writeFileSync(f.baseline, JSON.stringify(store));
    await saveWorkspaceProject(f.id, { payload: { cut: 2 } }, f.deps);
    expect((await f.inspect()).status).toBe("external-change");
  });

  it("preserves a prepared predecessor if the second publication fails", async () => {
    const f = setup();
    await f.interrupt({ payload: { cut: 1 } });
    const pending = readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)!.pending!;
    await expect(writeWorkspaceSyncBaselineAsync(f.deps.settingsRoot, f.id,
      { rootPath: f.root, revision: 2, contentHash: "a".repeat(64) }, {
        beforeHash: pending.contentHash, beforeRevision: 1,
        publish: async () => { throw new Error("publication failed"); },
      })).rejects.toThrow("publication failed");
    expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)).toEqual({ rootPath: f.root, ...pending });
    expect((await f.inspect()).status).toBe("ready");
  });

  it("keeps other installations, a missing preparation and old content external", async () => {
    const f = setup();
    const other = path.join(f.base, "other");
    expect((await f.inspect(other)).status).toBe("ready");
    const before = fs.readFileSync(f.baseline);
    await saveWorkspaceProject(f.id, { payload: { cut: 1 } }, f.deps);
    const previous = f.read();
    expect((await f.inspect(other)).status).toBe("external-change");
    const local = fs.readFileSync(f.baseline);
    fs.writeFileSync(f.baseline, before);
    expect((await f.inspect()).status).toBe("external-change");
    await f.replace({ ...previous, payload: { cut: 99 } });
    expect((await f.inspect()).status).toBe("external-change");
    fs.writeFileSync(f.baseline, local);
    await f.replace(previous);
    await saveWorkspaceProject(f.id, { payload: { cut: 2 } }, f.deps);
    await f.replace(previous);
    expect((await f.inspect()).status).toBe("external-change");
  });

  it("keeps a legacy manifest readable but never adopts an unmarked edit", async () => {
    const f = setup();
    expect((await f.inspect()).status).toBe("ready");
    await f.replace({ ...f.read(), revision: 1, payload: { cut: 9 } });
    expect((await f.inspect()).status).toBe("external-change");
  });

  it("rejects a rewrite that kept every field but changed the prepared bytes", async () => {
    const f = setup();
    await f.interrupt({ payload: { cut: 2 } });
    const before = fs.readFileSync(f.baseline);
    const saved = f.read();
    await withWorkspaceManifestStagedTransaction(f.root, (tx) => {
      tx.writeFile(tx.manifestPath, Buffer.from(JSON.stringify(saved) + "\n"));
    });
    expect(f.read()).toEqual(saved);
    expect((await f.inspect()).status).toBe("external-change");
    expect(fs.readFileSync(f.baseline)).toEqual(before);
  });

  it("does not let a delayed inspection roll the baseline back across a later save", async () => {
    const f = setup();
    await f.interrupt({ payload: { cut: 1 } });
    let raced = false;
    const delayed = await inspectProjectsSyncBatch(f.deps.settingsRoot, [f.id], {
      rootPathOf: () => f.root,
      inspect: async (...args) => {
        const result = await inspectWorkspaceSync(...args);
        if (!raced) {
          raced = true;
          expect((await f.inspect()).status).toBe("ready");
          await saveWorkspaceProject(f.id, { payload: { cut: 2 } }, f.deps);
        }
        return result;
      },
    });
    expect(delayed[f.id]).toMatchObject({ status: "ready", observedRevision: 2 });
    expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)?.contentHash).toBe(delayed[f.id]?.contentHash);
    expect(f.read().payload).toMatchObject({ cut: 2 });
  });

  it("keeps the old version usable and leaves the preparation intact until publication", async () => {
    const f = setup();
    const prior = readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)!;
    const next = { rootPath: f.root, revision: 1, contentHash: "a".repeat(64) };
    await expect(writeWorkspaceSyncBaselineAsync(f.deps.settingsRoot, f.id, next, {
      beforeHash: prior.contentHash,
      publish: async () => {
        expect(await f.inspect()).toMatchObject({ status: "ready", observedRevision: 0 });
        expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)?.pending?.revision).toBe(1);
        throw new Error("publication failed");
      },
    })).rejects.toThrow("publication failed");
    expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)).toEqual(prior);
    expect((await f.inspect()).status).toBe("ready");
  });
});
