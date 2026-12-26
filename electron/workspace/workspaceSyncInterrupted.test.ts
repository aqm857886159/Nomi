import { createHash } from "node:crypto";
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
    expect(readWorkspaceSyncBaseline(deps.settingsRoot, id, root)?.pending?.revision).toBe(read().revision ?? 0);
  };
  return { base, root, deps, id, manifest, baseline, inspect, read, replace, interrupt };
}

function beforeStage(target: string, observe: () => void | Promise<void>) {
  const prefix = path.join(path.dirname(target), `.${path.basename(target)}.`);
  const open = fs.open.bind(fs) as (...args: unknown[]) => void;
  vi.spyOn(fs, "open").mockImplementation(((...args: unknown[]) => {
    if (!String(args[0]).startsWith(prefix)) return open(...args);
    void Promise.resolve().then(observe).then(() => open(...args), args.at(-1) as (error: Error) => void);
  }) as typeof fs.open);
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

  it("keeps the next preparation when the library repairs its predecessor before the rename", async () => {
    const f = setup();
    await f.interrupt({ payload: { cut: 1 } });
    let observed: Awaited<ReturnType<typeof f.inspect>> | undefined;
    beforeStage(f.baseline, async () => {
      observed ??= await f.inspect();
    });
    await saveWorkspaceProject(f.id, { payload: { cut: 2 } }, f.deps);
    expect(observed).toMatchObject({ status: "ready", observedRevision: 1 });
    expect(f.read().payload).toMatchObject({ cut: 2 });
    const inspection = await f.inspect();
    expect(inspection).toMatchObject({ status: "ready", observedRevision: 2 });
    expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)).toEqual({
      rootPath: f.root, revision: 2, contentHash: inspection.contentHash,
    });
  });

  it("publishes only the prepared final manifest when saving an embedded-media project", async () => {
    const f = setup();
    await f.replace({ ...f.read(), extra: "data:image/png;base64,aGVsbG8=" });
    fs.unlinkSync(f.baseline);
    expect((await f.inspect()).status).toBe("ready");
    const prepared: unknown[] = [];
    const published: unknown[] = [];
    const snapshot = () => ({
      revision: f.read().revision,
      contentHash: createHash("sha256").update(fs.readFileSync(f.manifest)).digest("hex"),
    });
    beforeStage(f.manifest, () => {
      if (prepared.length) published.push(snapshot());
      prepared.push(readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)?.pending);
    });
    await saveWorkspaceProject(f.id, { payload: { cut: 1 } }, f.deps);
    published.push(snapshot());
    expect(published).toEqual(prepared);
    expect(published).toHaveLength(1);
    expect(f.read().extra).toMatch(/^nomi-local:\/\/asset\//);
    expect(await f.inspect()).toMatchObject({ status: "ready", referencedAssetCount: 1, missingAssetCount: 0 });
  });

  it("accepts a prepared legacy viewport save with an omitted revision as revision zero", async () => {
    const f = setup();
    await f.replace({ ...f.read(), revision: undefined });
    fs.unlinkSync(f.baseline);
    expect((await f.inspect()).observedRevision).toBe(0);
    await f.interrupt({ viewportsOnly: true, payload: { categoryViewports: { cast: { zoom: 0.5, offset: { x: 1, y: 2 } } } } });
    expect(f.read()).not.toHaveProperty("revision");
    await saveWorkspaceProject(f.id, { payload: { cut: 2 } }, f.deps);
    expect(await f.inspect()).toMatchObject({ status: "ready", observedRevision: 1 });
    expect(f.read().payload).toMatchObject({ cut: 2 });
  });

  it("acknowledges the same manifest through an in-workspace metadata directory alias", async () => {
    const f = setup();
    const dir = path.dirname(f.manifest);
    const actual = path.join(f.root, "metadata");
    fs.renameSync(dir, actual);
    fs.symlinkSync(actual, dir, "junction");
    await saveWorkspaceProject(f.id, { payload: { cut: 1 } }, f.deps);
    expect(f.read().payload).toMatchObject({ cut: 1 });
    expect(await f.inspect()).toMatchObject({ status: "ready", observedRevision: 1 });
  });

  it.each(["ready", "missing-assets", "external-change"])("reconciles a repair reread crossing the next publication (%s)", async expected => {
    const f = setup();
    await f.interrupt({ payload: { cut: 1 } });
    let first = true;
    const paused = new Promise<() => void>(resolve => {
      beforeStage(f.baseline, () => {
        if (!first) return;
        first = false;
        return new Promise<void>(resume => resolve(resume));
      });
    });
    const asset = expected === "missing-assets" ? `nomi-local://asset/${f.id}/lost.png` : undefined;
    const saving = saveWorkspaceProject(f.id, { payload: { cut: 2, asset } }, f.deps);
    const release = await Promise.race([paused, saving.then(() => { throw new Error("Missing preparation"); })]);
    let reads = 0;
    try {
      const result = await inspectProjectsSyncBatch(f.deps.settingsRoot, [f.id], {
        rootPathOf: () => f.root,
        inspect: async (...args) => {
          if (++reads === 2) {
            release();
            await saving;
            if (expected === "external-change") await f.replace({ ...f.read(), payload: { cut: 3 } });
          }
          return inspectWorkspaceSync(...args);
        },
      });
      expect(reads).toBe(2);
      expect(result[f.id]).toMatchObject({ status: expected, observedRevision: 2 });
      const confirmed = readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root);
      expect(confirmed?.contentHash === result[f.id]?.contentHash).toBe(expected !== "external-change");
    } finally {
      release();
      await saving;
    }
  });

  it.each(["ready", "missing-assets", "other-id", "external-change"])(
    "checks the fresh preparation during a reread before acknowledgement (%s)", async scenario => {
      const f = setup();
      let reads = 0;
      let saving: Promise<unknown> | undefined;
      let confirm: (() => void) | undefined;
      let prepared: Buffer | undefined;
      try {
        const result = await inspectProjectsSyncBatch(f.deps.settingsRoot, [f.id], {
          rootPathOf: () => f.root,
          inspect: async (...args) => {
            if (++reads === 1) await f.interrupt({ payload: { cut: 1 } });
            if (reads === 2) {
              const published = new Promise<void>(resolve => {
                beforeStage(f.baseline, () => {
                  if (f.read().revision !== 2) return;
                  return new Promise<void>(resume => { confirm = resume; resolve(); });
                });
              });
              if (scenario === "other-id" || scenario === "external-change") {
                // Publish a matching hash for the wrong project, or different bytes for the right project.
                const next = { ...f.read(), revision: 2, id: scenario === "other-id" ? "other" : f.id };
                const expected = JSON.stringify(next);
                const contentHash = createHash("sha256").update(expected).digest("hex");
                const bytes = Buffer.from(scenario === "other-id" ? expected : JSON.stringify({ ...next, payload: { cut: 3 } }));
                saving = writeWorkspaceSyncBaselineAsync(f.deps.settingsRoot, f.id, { rootPath: f.root, revision: 2, contentHash }, {
                  beforeHash: createHash("sha256").update(fs.readFileSync(f.manifest)).digest("hex"),
                  beforeRevision: 1,
                  publish: () => withWorkspaceManifestStagedTransaction(f.root, tx => tx.writeFile(tx.manifestPath, bytes)),
                });
              } else {
                const asset = scenario === "missing-assets" ? `nomi-local://asset/${f.id}/lost.png` : undefined;
                saving = saveWorkspaceProject(f.id, { payload: { cut: 2, asset } }, f.deps);
              }
              await Promise.race([published, saving.then(() => { throw new Error("Missing acknowledgement"); })]);
              prepared = fs.readFileSync(f.baseline);
            }
            return inspectWorkspaceSync(...args);
          },
        });
        expect(reads).toBe(2);
        expect(confirm).toBeDefined();
        expect(fs.readFileSync(f.baseline)).toEqual(prepared);
        const pending = readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root);
        expect(pending).toMatchObject({ revision: 1, pending: { revision: 2 } });
        expect(pending?.pending?.contentHash === result[f.id]?.contentHash).toBe(scenario !== "external-change");
        expect(result[f.id]).toMatchObject({
          status: scenario === "other-id" ? "external-change" : scenario,
          observedRevision: 2,
          missingAssetCount: scenario === "missing-assets" ? 1 : 0,
        });
      } finally {
        confirm?.();
        await saving;
      }
    },
  );

  it("queues another project's first inspection without rewriting this preparation", async () => {
    const f = setup();
    const other = setup();
    let preparations = 0;
    let registration: ReturnType<typeof inspectProjectsSyncBatch> | undefined;
    beforeStage(f.baseline, async () => {
      if (f.read().revision || ++preparations !== 1) return;
      await new Promise<void>(resolve => {
        registration = inspectProjectsSyncBatch(f.deps.settingsRoot, [other.id], {
          rootPathOf: () => other.root,
          inspect: async (...args) => {
            const seen = await inspectWorkspaceSync(...args);
            setImmediate(resolve);
            return seen;
          },
        });
      });
    });
    await saveWorkspaceProject(f.id, { payload: { cut: 1 } }, f.deps);
    const otherResult = (await registration)?.[other.id];
    expect(otherResult?.status).toBe("ready");
    expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, other.id, other.root)?.contentHash).toBe(otherResult?.contentHash);
    expect(await f.inspect()).toMatchObject({ status: "ready", observedRevision: 1 });
    expect(preparations).toBe(1);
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
