// 保存对外行为对照（设计卡 docs/plan/2026-11-13-save-hotpath-safe-subset.md ★9；2026-11-28 SM-durable
// docs/plan/2026-11-28-sm-durable-atomically.md 将保存原子写与锁释放切至异步 atomically，syncWait.sleeps 归零）：
// 同一批输入跑真 saveWorkspaceProject，把「盘上文件集合 + 每个文件内容、修订号、备份、回执、错误类型和文字、同步等待档位」
// 压成一份指纹逐字比。任何一处不同都红——这份测试只许在「有意改保存行为、并写明等价或已获批」时更新。
// 故障按「项目目录 / 设置目录 + 哪种 fs 调用 + 第几次」注入（同 saveFaultSweep 的写法）。
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getDurabilityMode, setDurabilityMode } from "../durability";
import { projectSaveFailure } from "../shared/contracts/projectSaveFailure";
import { createWorkspaceProject, saveWorkspaceProject } from "./workspaceRepository";
import { workspaceProjectFile } from "./workspacePaths";

type Operation = "read" | "rename" | "write";
type Fault = Readonly<{
  operation: Operation;
  /** 只对这个文件名（basename）注入；不给 = 项目目录里这种操作都算。 */
  file?: string;
  /** 只在这个文件名第一次被改名「之后」才注入（「刚写下的文件被杀毒开着」）。 */
  afterRenameOf?: string;
  /** 前几次符合条件的调用放过（「读回比对那一次读到了，求指纹那一次被占」）。 */
  skipFirst?: number;
  code: string;
  /** 持续多久（假时钟毫秒，从第一次注入起）；Infinity = 一直占着。 */
  holdMs: number;
}>;

const realSetImmediate = globalThis.setImmediate.bind(globalThis);
const realSetTimeout = globalThis.setTimeout.bind(globalThis);
const realClearTimeout = globalThis.clearTimeout.bind(globalThis);
const realNowMs = (): number => Number(process.hrtime.bigint() / 1_000_000n);
const native = {
  open: fs.open.bind(fs),
  readFile: fs.readFile.bind(fs),
  rename: fs.rename.bind(fs),
  writeFile: fs.writeFile.bind(fs),
  readFileSync: fs.readFileSync.bind(fs),
  renameSync: fs.renameSync.bind(fs),
  writeFileSync: fs.writeFileSync.bind(fs),
  rmSync: fs.rmSync.bind(fs),
};
const nativePromises = {
  readFile: fs.promises.readFile.bind(fs.promises),
  rename: fs.promises.rename.bind(fs.promises),
  writeFile: fs.promises.writeFile.bind(fs.promises),
};
const roots: string[] = [];
const previousDurability = getDurabilityMode();

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  setDurabilityMode(previousDurability);
  for (const root of roots.splice(0)) native.rmSync(root, { recursive: true, force: true });
});

const sha256 = (bytes: Buffer | string): string => crypto.createHash("sha256").update(bytes).digest("hex");

function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else out.push(file);
    }
  };
  walk(root);
  return out.sort();
}

async function settleWithFakeTimers<T>(
  pending: Promise<T>,
  options: Readonly<{ tickMs?: number; maxRealMs?: number; maxFakeTicks?: number }> = {},
): Promise<T> {
  const tickMs = options.tickMs ?? 10;
  const maxRealMs = options.maxRealMs ?? 15_000;
  const maxFakeTicks = options.maxFakeTicks ?? 16_384;
  let settled = false;
  let wakeOnSettle: (() => void) | null = null;
  const tracked = pending.then(
    (value) => {
      settled = true;
      wakeOnSettle?.();
      return value;
    },
    (reason: unknown) => {
      settled = true;
      wakeOnSettle?.();
      throw reason;
    },
  );
  tracked.catch(() => undefined);

  const yieldToRealIo = (): Promise<void> =>
    new Promise<void>((resolve) => {
      if (settled) {
        resolve();
        return;
      }
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        realClearTimeout(timer);
        if (wakeOnSettle === finish) wakeOnSettle = null;
        resolve();
      };
      const timer = realSetTimeout(finish, 1);
      wakeOnSettle = finish;
    });

  const startedRealMs = realNowMs();
  let fakeTicks = 0;
  while (!settled) {
    await new Promise<void>((resolve) => realSetImmediate(resolve));
    await new Promise<void>((resolve) => realSetImmediate(resolve));
    if (settled) break;
    const elapsedRealMs = realNowMs() - startedRealMs;
    if (elapsedRealMs >= maxRealMs) {
      throw new Error(
        `saveParity fake-timer pump timed out after ${elapsedRealMs}ms real time (fake ticks: ${fakeTicks}, pending fake timers: ${vi.getTimerCount()})`,
      );
    }
    if (vi.getTimerCount() > 0) {
      fakeTicks += 1;
      if (fakeTicks > maxFakeTicks) {
        throw new Error(
          `saveParity fake-timer pump exceeded ${maxFakeTicks} fake ticks (pending fake timers: ${vi.getTimerCount()})`,
        );
      }
      await vi.advanceTimersByTimeAsync(tickMs);
    } else {
      await yieldToRealIo();
    }
  }
  return tracked;
}

function savePaths(root: string, paths = path) {
  const defaultProjectsRoot = paths.join(root, "projects");
  const projectRoot = paths.join(defaultProjectsRoot, "project");
  const fileKey = (file: string) => paths.relative(root, file).split(paths.sep).join("/");
  // 文件用缩进 JSON，回执用紧凑 JSON。只替换路径字段的完整序列化值，正文和排版逐字保留。
  function portableJson(text: string): string {
    for (const [field, dir] of [["lastKnownRootPath", projectRoot], ["rootPath", projectRoot], ["nativeRootPath", defaultProjectsRoot]] as const) {
      for (const colon of [": ", ":"]) {
        const key = JSON.stringify(field) + colon;
        text = text.replaceAll(key + JSON.stringify(dir), key + JSON.stringify(`<root>/${fileKey(dir)}`));
      }
    }
    return text;
  }
  return { defaultProjectsRoot, projectRoot, fileKey, portableJson };
}

it.each([["C:\\测试 目录", path.win32], ["/测试 目录", path.posix]] as const)("只统一路径字段与文件键，保留正文、转义和错误路径：%s", (root, paths) => {
  const { defaultProjectsRoot, projectRoot, fileKey, portableJson } = savePaths(root, paths);
  expect(fileKey(paths.join(projectRoot, ".nomi", "project.json"))).toBe("projects/project/.nomi/project.json");
  const original = { lastKnownRootPath: projectRoot, nativeRootPath: defaultProjectsRoot, rootPath: projectRoot + "-other", payload: { text: projectRoot } };
  const expected = { ...original, lastKnownRootPath: "<root>/projects/project", nativeRootPath: "<root>/projects" };
  for (const spaces of [0, 2]) {
    expect(portableJson(JSON.stringify(original, null, spaces))).toBe(JSON.stringify(expected, null, spaces));
  }
});

async function runSave(fault?: Fault) {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-11-13T00:00:00Z"));
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  setDurabilityMode("durable");
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nomi-save-parity-")));
  roots.push(root);
  const { defaultProjectsRoot, projectRoot, fileKey, portableJson } = savePaths(root);
  const deps = { settingsRoot: path.join(root, "settings"), defaultProjectsRoot };
  fs.mkdirSync(deps.settingsRoot);
  const created = createWorkspaceProject({ rootPath: projectRoot, record: { name: "Parity", payload: { text: "before" } } }, deps);
  const manifest = workspaceProjectFile(projectRoot);
  // 不随机的那一份指纹：把这次跑出来的随机身份、根路径换成占位。
  const before = JSON.parse(native.readFileSync(manifest, "utf8")) as { id: string; immutableProjectUuid?: string };
  const normalize = (text: string): string => {
    let out = text;
    for (const [value, label] of [[before.id, "<id>"], [before.immutableProjectUuid ?? "", "<uuid>"]] as const) {
      if (value) out = out.split(value).join(label);
    }
    return out.replace(/[a-f0-9]{64}/g, "<sha256>").replace(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/g, "<rand>");
  };

  const sleeps: number[] = [];
  const injectedAt: string[] = [];
  const renamed = new Set<string>();
  let firstInjectAt: number | null = null;
  let skipped = 0;
  let active = true;
  const inProject = (file: unknown): boolean => String(file).startsWith(projectRoot + path.sep);
  const maybeFail = (operation: Operation, file: unknown): void => {
    if (!active || !fault || fault.operation !== operation || !inProject(file)) return;
    const name = path.basename(String(file));
    if (fault.file && name !== fault.file) return;
    if (fault.afterRenameOf && !renamed.has(fault.afterRenameOf)) return;
    if (skipped < (fault.skipFirst ?? 0)) {
      skipped += 1;
      return;
    }
    firstInjectAt ??= Date.now();
    if (Date.now() - firstInjectAt >= fault.holdMs) return;
    injectedAt.push(`${operation} ${name}`);
    throw Object.assign(new Error(`injected ${fault.code} ${operation}`), { code: fault.code, syscall: operation === "read" ? "open" : operation });
  };
  vi.spyOn(Atomics, "wait").mockImplementation((_array, _index, _value, timeout) => {
    const ms = Number(timeout);
    if (active) sleeps.push(ms);
    vi.setSystemTime(Date.now() + ms);
    return "timed-out";
  });
  vi.spyOn(fs, "fsyncSync").mockImplementation(() => undefined);
  vi.spyOn(fs, "fsync").mockImplementation(((_fd: number, cb: (err: NodeJS.ErrnoException | null) => void) => {
    process.nextTick(() => cb(null));
  }) as typeof fs.fsync);
  vi.spyOn(fs, "readFileSync").mockImplementation(((...args: Parameters<typeof fs.readFileSync>) => {
    maybeFail("read", args[0]);
    return native.readFileSync(...args);
  }) as typeof fs.readFileSync);
  vi.spyOn(fs, "readFile").mockImplementation(((...args: unknown[]) => {
    const cb = args[args.length - 1] as (err: unknown) => void;
    try { maybeFail("read", args[0]); } catch (err) { process.nextTick(() => cb(err)); return; }
    return (native.readFile as (...inner: unknown[]) => unknown)(...args);
  }) as typeof fs.readFile);
  vi.spyOn(fs.promises, "readFile").mockImplementation((async (...args: Parameters<typeof fs.promises.readFile>) => {
    maybeFail("read", args[0]);
    return nativePromises.readFile(...args);
  }) as typeof fs.promises.readFile);
  vi.spyOn(fs, "writeFileSync").mockImplementation((...args: Parameters<typeof fs.writeFileSync>) => {
    // 写进 fd 的那一次：按 fd 打开时的临时文件名认不出来，只在给了 file 的故障里按「下一个改名目标」间接注入，这里不认 fd。
    if (typeof args[0] !== "number") maybeFail("write", args[0]);
    return native.writeFileSync(...args);
  });
  vi.spyOn(fs, "writeFile").mockImplementation(((...args: unknown[]) => {
    const cb = args[args.length - 1] as (err: unknown) => void;
    try {
      if (typeof args[0] !== "number") maybeFail("write", args[0]);
    } catch (err) {
      process.nextTick(() => cb(err));
      return;
    }
    return (native.writeFile as (...inner: unknown[]) => unknown)(...args);
  }) as typeof fs.writeFile);
  vi.spyOn(fs.promises, "writeFile").mockImplementation((async (...args: Parameters<typeof fs.promises.writeFile>) => {
    if (typeof args[0] !== "number") maybeFail("write", args[0]);
    return nativePromises.writeFile(...args);
  }) as typeof fs.promises.writeFile);
  vi.spyOn(fs, "renameSync").mockImplementation((...args: Parameters<typeof fs.renameSync>) => {
    maybeFail("rename", args[1]);
    native.renameSync(...args);
    if (inProject(args[1])) renamed.add(path.basename(String(args[1])));
  });
  vi.spyOn(fs, "rename").mockImplementation(((from: fs.PathLike, to: fs.PathLike, cb: fs.NoParamCallback) => {
    try { maybeFail("rename", to); } catch (err) { process.nextTick(() => cb(err as NodeJS.ErrnoException)); return; }
    native.rename(from, to, (err) => {
      if (!err && inProject(to)) renamed.add(path.basename(String(to)));
      cb(err);
    });
  }) as typeof fs.rename);
  vi.spyOn(fs.promises, "rename").mockImplementation((async (from: fs.PathLike, to: fs.PathLike) => {
    maybeFail("rename", to);
    await nativePromises.rename(from, to);
    if (inProject(to)) renamed.add(path.basename(String(to)));
  }) as typeof fs.promises.rename);

  let error: unknown;
  let saved: unknown;
  const startedAt = Date.now();
  const pending = saveWorkspaceProject(created.id, { kind: "content", baseRevision: created.revision, payload: { text: "after" } }, deps).then(
    (value) => { saved = value; },
    (reason: unknown) => { error = reason; },
  );
  await settleWithFakeTimers(pending);
  const elapsedMs = Date.now() - startedAt;
  active = false;
  vi.restoreAllMocks();

  const files = Object.fromEntries(
    [...listFiles(projectRoot), ...listFiles(deps.settingsRoot)].map((file) => [normalize(fileKey(file)), normalize(portableJson(native.readFileSync(file, "utf8")))]),
  );
  const manifestNow = JSON.parse(native.readFileSync(manifest, "utf8")) as { revision: number };
  const baselineFile = path.join(deps.settingsRoot, "workspace-sync-baseline.json");
  const baseline = fs.existsSync(baselineFile)
    ? (JSON.parse(native.readFileSync(baselineFile, "utf8")) as { projects: Record<string, { revision: number; contentHash: string }> }).projects[created.id]
    : undefined;
  const e = error as { name?: string; code?: string; message?: string } | undefined;
  return {
    files,
    revision: manifestNow.revision,
    baseline: baseline ? { revision: baseline.revision, hashMatchesManifest: baseline.contentHash === sha256(native.readFileSync(manifest)) } : null,
    receipt: saved ? normalize(portableJson(JSON.stringify(saved))) : null,
    error: e ? { name: e.name, code: e.code ?? null, message: normalize(String(e.message).replaceAll(root, "<root>")), ipc: projectSaveFailure(error, "save-project") } : null,
    syncWait: { sleeps, totalMs: sleeps.reduce((sum, ms) => sum + ms, 0), elapsedMs },
    injectedAt,
  };
}

describe("保存对外行为对照（和 origin/main 录下的指纹逐字相同）", () => {
  it("保存成功", async () => {
    expect(await runSave()).toMatchInlineSnapshot(`
      {
        "baseline": {
          "hashMatchesManifest": true,
          "revision": 1,
        },
        "error": null,
        "files": {
          "projects/project/.nomi/project.backup.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 0,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "before"
        }
      }
      ",
          "projects/project/.nomi/project.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 1,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "after"
        }
      }
      ",
          "settings/recent-workspaces.json": "[
        {
          "id": "<id>",
          "name": "Parity",
          "rootPath": "<root>/projects/project",
          "lastOpenedAt": 1794528000000,
          "missing": false,
          "source": "native",
          "nativeRootPath": "<root>/projects"
        }
      ]
      ",
          "settings/workspace-sync-baseline.json": "{
        "schemaVersion": 1,
        "projects": {
          "<id>": {
            "rootPath": "<root>/projects/project",
            "revision": 1,
            "contentHash": "<sha256>"
          }
        }
      }
      ",
        },
        "injectedAt": [],
        "receipt": "{"id":"<id>","name":"Parity","version":2,"createdAt":1794528000000,"updatedAt":1794528000000,"savedAt":1794528000000,"revision":1,"immutableProjectUuid":"<uuid>","projectGeneration":1,"lastKnownRootPath":"<root>/projects/project","payload":{"text":"after"}}",
        "revision": 1,
        "syncWait": {
          "elapsedMs": 0,
          "sleeps": [],
          "totalMs": 0,
        },
      }
    `);
  });

  it("项目目录改名被占 300ms 后成功", async () => {
    expect(await runSave({ operation: "rename", code: "EBUSY", holdMs: 300 })).toMatchInlineSnapshot(`
      {
        "baseline": {
          "hashMatchesManifest": true,
          "revision": 1,
        },
        "error": null,
        "files": {
          "projects/project/.nomi/project.backup.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 0,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "before"
        }
      }
      ",
          "projects/project/.nomi/project.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000300,
        "savedAt": 1794528000300,
        "revision": 1,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "after"
        }
      }
      ",
          "settings/recent-workspaces.json": "[
        {
          "id": "<id>",
          "name": "Parity",
          "rootPath": "<root>/projects/project",
          "lastOpenedAt": 1794528000000,
          "missing": false,
          "source": "native",
          "nativeRootPath": "<root>/projects"
        }
      ]
      ",
          "settings/workspace-sync-baseline.json": "{
        "schemaVersion": 1,
        "projects": {
          "<id>": {
            "rootPath": "<root>/projects/project",
            "revision": 1,
            "contentHash": "<sha256>"
          }
        }
      }
      ",
        },
        "injectedAt": [
          "rename owner.json",
          "rename owner.json",
          "rename owner.json",
        ],
        "receipt": "{"id":"<id>","name":"Parity","version":2,"createdAt":1794528000000,"updatedAt":1794528000300,"savedAt":1794528000300,"revision":1,"immutableProjectUuid":"<uuid>","projectGeneration":1,"lastKnownRootPath":"<root>/projects/project","payload":{"text":"after"}}",
        "revision": 1,
        "syncWait": {
          "elapsedMs": 300,
          "sleeps": [],
          "totalMs": 0,
        },
      }
    `);
  });

  it("项目目录改名一直被占：失败", async () => {
    expect(await runSave({ operation: "rename", code: "EBUSY", holdMs: Infinity })).toMatchInlineSnapshot(`
      {
        "baseline": {
          "hashMatchesManifest": true,
          "revision": 0,
        },
        "error": {
          "code": "EBUSY",
          "ipc": {
            "code": "EBUSY",
            "errno": null,
            "kind": "in-use",
            "stage": "save-project",
            "syscall": "rename",
          },
          "message": "injected EBUSY rename",
          "name": "Error",
        },
        "files": {
          "projects/project/.nomi/project.backup.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 0,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "before"
        }
      }
      ",
          "projects/project/.nomi/project.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 0,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "before"
        }
      }
      ",
          "settings/recent-workspaces.json": "[
        {
          "id": "<id>",
          "name": "Parity",
          "rootPath": "<root>/projects/project",
          "lastOpenedAt": 1794528000000,
          "missing": false,
          "source": "native",
          "nativeRootPath": "<root>/projects"
        }
      ]
      ",
          "settings/workspace-sync-baseline.json": "{
        "schemaVersion": 1,
        "projects": {
          "<id>": {
            "rootPath": "<root>/projects/project",
            "revision": 0,
            "contentHash": "<sha256>"
          }
        }
      }
      ",
        },
        "injectedAt": [
          "rename owner.json",
          "rename owner.json",
          "rename owner.json",
          "rename owner.json",
          "rename owner.json",
        ],
        "receipt": null,
        "revision": 0,
        "syncWait": {
          "elapsedMs": 400,
          "sleeps": [],
          "totalMs": 0,
        },
      }
    `);
  });

  it("保存到一半抛错：清单改名时磁盘满", async () => {
    expect(await runSave({ operation: "rename", file: "project.json", code: "ENOSPC", holdMs: Infinity })).toMatchInlineSnapshot(`
      {
        "baseline": {
          "hashMatchesManifest": true,
          "revision": 0,
        },
        "error": {
          "code": "ENOSPC",
          "ipc": {
            "code": "ENOSPC",
            "errno": null,
            "kind": "disk-full",
            "stage": "save-project",
            "syscall": "rename",
          },
          "message": "injected ENOSPC rename",
          "name": "Error",
        },
        "files": {
          "projects/project/.nomi/project.backup.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 0,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "before"
        }
      }
      ",
          "projects/project/.nomi/project.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 0,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "before"
        }
      }
      ",
          "settings/recent-workspaces.json": "[
        {
          "id": "<id>",
          "name": "Parity",
          "rootPath": "<root>/projects/project",
          "lastOpenedAt": 1794528000000,
          "missing": false,
          "source": "native",
          "nativeRootPath": "<root>/projects"
        }
      ]
      ",
          "settings/workspace-sync-baseline.json": "{
        "schemaVersion": 1,
        "projects": {
          "<id>": {
            "rootPath": "<root>/projects/project",
            "revision": 0,
            "contentHash": "<sha256>"
          }
        }
      }
      ",
        },
        "injectedAt": [
          "rename project.json",
        ],
        "receipt": null,
        "revision": 0,
        "syncWait": {
          "elapsedMs": 0,
          "sleeps": [],
          "totalMs": 0,
        },
      }
    `);
  });

  it("刚写下的清单被杀毒开着读不了（读回 / 求指纹那一次）", async () => {
    expect(await runSave({ operation: "read", file: "project.json", afterRenameOf: "project.json", code: "EBUSY", holdMs: Infinity })).toMatchInlineSnapshot(`
      {
        "baseline": {
          "hashMatchesManifest": true,
          "revision": 1,
        },
        "error": null,
        "files": {
          "projects/project/.nomi/project.backup.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 0,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "before"
        }
      }
      ",
          "projects/project/.nomi/project.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 1,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "after"
        }
      }
      ",
          "settings/recent-workspaces.json": "[
        {
          "id": "<id>",
          "name": "Parity",
          "rootPath": "<root>/projects/project",
          "lastOpenedAt": 1794528000000,
          "missing": false,
          "source": "native",
          "nativeRootPath": "<root>/projects"
        }
      ]
      ",
          "settings/workspace-sync-baseline.json": "{
        "schemaVersion": 1,
        "projects": {
          "<id>": {
            "rootPath": "<root>/projects/project",
            "revision": 1,
            "contentHash": "<sha256>"
          }
        }
      }
      ",
        },
        "injectedAt": [],
        "receipt": "{"id":"<id>","name":"Parity","version":2,"createdAt":1794528000000,"updatedAt":1794528000000,"savedAt":1794528000000,"revision":1,"immutableProjectUuid":"<uuid>","projectGeneration":1,"lastKnownRootPath":"<root>/projects/project","payload":{"text":"after"}}",
        "revision": 1,
        "syncWait": {
          "elapsedMs": 0,
          "sleeps": [],
          "totalMs": 0,
        },
      }
    `);
  });

  it("刚写下的清单读回比对读到了，提交后求指纹那一次被占", async () => {
    expect(await runSave({ operation: "read", file: "project.json", afterRenameOf: "project.json", skipFirst: 1, code: "EBUSY", holdMs: Infinity })).toMatchInlineSnapshot(`
      {
        "baseline": {
          "hashMatchesManifest": true,
          "revision": 1,
        },
        "error": null,
        "files": {
          "projects/project/.nomi/project.backup.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 0,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "before"
        }
      }
      ",
          "projects/project/.nomi/project.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 1,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "after"
        }
      }
      ",
          "settings/recent-workspaces.json": "[
        {
          "id": "<id>",
          "name": "Parity",
          "rootPath": "<root>/projects/project",
          "lastOpenedAt": 1794528000000,
          "missing": false,
          "source": "native",
          "nativeRootPath": "<root>/projects"
        }
      ]
      ",
          "settings/workspace-sync-baseline.json": "{
        "schemaVersion": 1,
        "projects": {
          "<id>": {
            "rootPath": "<root>/projects/project",
            "revision": 1,
            "contentHash": "<sha256>"
          }
        }
      }
      ",
        },
        "injectedAt": [],
        "receipt": "{"id":"<id>","name":"Parity","version":2,"createdAt":1794528000000,"updatedAt":1794528000000,"savedAt":1794528000000,"revision":1,"immutableProjectUuid":"<uuid>","projectGeneration":1,"lastKnownRootPath":"<root>/projects/project","payload":{"text":"after"}}",
        "revision": 1,
        "syncWait": {
          "elapsedMs": 0,
          "sleeps": [],
          "totalMs": 0,
        },
      }
    `);
  });

  it("清单改名被占 300ms 后成功", async () => {
    expect(await runSave({ operation: "rename", file: "project.json", code: "EPERM", holdMs: 300 })).toMatchInlineSnapshot(`
      {
        "baseline": {
          "hashMatchesManifest": true,
          "revision": 1,
        },
        "error": null,
        "files": {
          "projects/project/.nomi/project.backup.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 0,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "before"
        }
      }
      ",
          "projects/project/.nomi/project.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 1,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "after"
        }
      }
      ",
          "settings/recent-workspaces.json": "[
        {
          "id": "<id>",
          "name": "Parity",
          "rootPath": "<root>/projects/project",
          "lastOpenedAt": 1794528000000,
          "missing": false,
          "source": "native",
          "nativeRootPath": "<root>/projects"
        }
      ]
      ",
          "settings/workspace-sync-baseline.json": "{
        "schemaVersion": 1,
        "projects": {
          "<id>": {
            "rootPath": "<root>/projects/project",
            "revision": 1,
            "contentHash": "<sha256>"
          }
        }
      }
      ",
        },
        "injectedAt": [
          "rename project.json",
          "rename project.json",
          "rename project.json",
        ],
        "receipt": "{"id":"<id>","name":"Parity","version":2,"createdAt":1794528000000,"updatedAt":1794528000000,"savedAt":1794528000000,"revision":1,"immutableProjectUuid":"<uuid>","projectGeneration":1,"lastKnownRootPath":"<root>/projects/project","payload":{"text":"after"}}",
        "revision": 1,
        "syncWait": {
          "elapsedMs": 300,
          "sleeps": [],
          "totalMs": 0,
        },
      }
    `);
  });

  it("清单改名一直被占：失败（备份已写）", async () => {
    expect(await runSave({ operation: "rename", file: "project.json", code: "EPERM", holdMs: Infinity })).toMatchInlineSnapshot(`
      {
        "baseline": {
          "hashMatchesManifest": true,
          "revision": 0,
        },
        "error": {
          "code": "EPERM",
          "ipc": {
            "code": "EPERM",
            "errno": null,
            "kind": "write-denied",
            "stage": "save-project",
            "syscall": "rename",
          },
          "message": "injected EPERM rename",
          "name": "Error",
        },
        "files": {
          "projects/project/.nomi/project.backup.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 0,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "before"
        }
      }
      ",
          "projects/project/.nomi/project.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 0,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "before"
        }
      }
      ",
          "settings/recent-workspaces.json": "[
        {
          "id": "<id>",
          "name": "Parity",
          "rootPath": "<root>/projects/project",
          "lastOpenedAt": 1794528000000,
          "missing": false,
          "source": "native",
          "nativeRootPath": "<root>/projects"
        }
      ]
      ",
          "settings/workspace-sync-baseline.json": "{
        "schemaVersion": 1,
        "projects": {
          "<id>": {
            "rootPath": "<root>/projects/project",
            "revision": 0,
            "contentHash": "<sha256>"
          }
        }
      }
      ",
        },
        "injectedAt": [
          "rename project.json",
          "rename project.json",
          "rename project.json",
          "rename project.json",
          "rename project.json",
        ],
        "receipt": null,
        "revision": 0,
        "syncWait": {
          "elapsedMs": 400,
          "sleeps": [],
          "totalMs": 0,
        },
      }
    `);
  });

  it("刚写下的备份被杀毒开着读不了", async () => {
    expect(await runSave({ operation: "read", file: "project.backup.json", afterRenameOf: "project.backup.json", code: "EBUSY", holdMs: Infinity })).toMatchInlineSnapshot(`
      {
        "baseline": {
          "hashMatchesManifest": true,
          "revision": 1,
        },
        "error": null,
        "files": {
          "projects/project/.nomi/project.backup.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 0,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "before"
        }
      }
      ",
          "projects/project/.nomi/project.json": "{
        "id": "<id>",
        "name": "Parity",
        "version": 2,
        "createdAt": 1794528000000,
        "updatedAt": 1794528000000,
        "savedAt": 1794528000000,
        "revision": 1,
        "immutableProjectUuid": "<uuid>",
        "projectGeneration": 1,
        "lastKnownRootPath": "<root>/projects/project",
        "payload": {
          "text": "after"
        }
      }
      ",
          "settings/recent-workspaces.json": "[
        {
          "id": "<id>",
          "name": "Parity",
          "rootPath": "<root>/projects/project",
          "lastOpenedAt": 1794528000000,
          "missing": false,
          "source": "native",
          "nativeRootPath": "<root>/projects"
        }
      ]
      ",
          "settings/workspace-sync-baseline.json": "{
        "schemaVersion": 1,
        "projects": {
          "<id>": {
            "rootPath": "<root>/projects/project",
            "revision": 1,
            "contentHash": "<sha256>"
          }
        }
      }
      ",
        },
        "injectedAt": [],
        "receipt": "{"id":"<id>","name":"Parity","version":2,"createdAt":1794528000000,"updatedAt":1794528000000,"savedAt":1794528000000,"revision":1,"immutableProjectUuid":"<uuid>","projectGeneration":1,"lastKnownRootPath":"<root>/projects/project","payload":{"text":"after"}}",
        "revision": 1,
        "syncWait": {
          "elapsedMs": 0,
          "sleeps": [],
          "totalMs": 0,
        },
      }
    `);
  });
});

describe("假时钟驱动面对真实 libuv I/O 延迟不死锁且有超时护栏", () => {
  it("真实 fs.open 延迟超过旧 4096 轮自旋窗口时，清单改名 300ms 退避仍确定性通过且指纹一致", async () => {
    let delayedOnce = false;
    vi.spyOn(fs, "open").mockImplementation(((...args: unknown[]) => {
      const target = String(args[0] ?? "");
      const cb = args[args.length - 1];
      if (!delayedOnce && target.includes(".project.json.") && typeof cb === "function") {
        delayedOnce = true;
        return (native.open as (...inner: unknown[]) => unknown)(
          ...args.slice(0, -1),
          (...cbArgs: unknown[]) => {
            realSetTimeout(() => (cb as (...inner: unknown[]) => void)(...cbArgs), 250);
          },
        );
      }
      return (native.open as (...inner: unknown[]) => unknown)(...args);
    }) as typeof fs.open);

    const result = await runSave({ operation: "rename", file: "project.json", code: "EPERM", holdMs: 300 });
    expect(delayedOnce).toBe(true);
    expect(result.error).toBeNull();
    expect(result.revision).toBe(1);
    expect(result.baseline).toEqual({ revision: 1, hashMatchesManifest: true });
    expect(result.injectedAt).toEqual(["rename project.json", "rename project.json", "rename project.json"]);
    expect(result.syncWait).toEqual({ sleeps: [], totalMs: 0, elapsedMs: 300 });
  });

  it("未落定的异步操作触发明确超时错误，不静默挂死到 vitest testTimeout", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    await expect(settleWithFakeTimers(new Promise<void>(() => undefined), { maxRealMs: 50 })).rejects.toThrow(
      /saveParity fake-timer pump timed out/i,
    );
  });

  it("无限假时钟循环触发明确 tick 上限错误，不静默挂死", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const loop = (): void => {
      setTimeout(loop, 10);
    };
    loop();
    await expect(settleWithFakeTimers(new Promise<void>(() => undefined), { maxFakeTicks: 10 })).rejects.toThrow(
      /exceeded 10 fake ticks/i,
    );
  });
});
