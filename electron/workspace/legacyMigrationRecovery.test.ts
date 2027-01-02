import { fork, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../scripts/_test-temp.mjs";
import { buildWorld } from "../../tests/world";
import { readProjectForOpening } from "../projects/projectOpenRead";
import { legacyProjectFile } from "./legacyProjectSnapshot";
import { legacyReservationStamp, readLegacyMigrationReceipt } from "./legacyManifestPublication";
import { withWorkspaceManifestStagedTransaction } from "./workspaceManifestTransaction";
import { workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";
import { bindWorkspaceLocation } from "./workspaceRegistry";
import { readWorkspaceSyncBaselineAsync } from "./workspaceSyncBaseline";
import { saveWorkspaceProject } from "./workspaceRepository";

const projectId = "first-migration-recovery";
const payload = { cut: 7 };
const draft = JSON.stringify({ id: projectId, version: 1, name: "Synthetic cut", createdAt: 1, updatedAt: 2, revision: 7, payload });
let runRoot: string;
let projectRoot: string;
let settingsRoot: string;
let child: ChildProcess | undefined;
let leaveWorld: (() => void) | undefined;
let world: ReturnType<typeof buildWorld> | undefined;

function isolatedEnv(settings: string) {
  return {
    NOMI_CAPABILITY_DIR: path.join(runRoot, "capability"),
    NOMI_SETTINGS_DIR: settings,
    NOMI_ELECTRON_USER_DATA_DIR: path.join(runRoot, "user-data"),
    NOMI_PROJECTS_DIR: path.join(runRoot, "projects"),
    NOMI_HOST_CONFIG_ROOT: path.join(runRoot, "host-config"),
  };
}

function selectSettings(settings: string) {
  const roots = isolatedEnv(settings);
  for (const [key, directory] of Object.entries(roots)) {
    if (!directory.startsWith(runRoot + path.sep)) throw new Error("Migration test isolation escaped");
    fs.mkdirSync(directory, { recursive: true });
    vi.stubEnv(key, directory);
  }
  bindWorkspaceLocation(settings, { id: projectId, name: "Synthetic cut", rootPath: projectRoot, origin: { source: "folder" } });
}

beforeEach(async () => {
  world = buildWorld({ builtinSeeds: false, projects: [] });
  leaveWorld = world.activate();
  runRoot = fs.realpathSync(makeTempDir("nomi-legacy-recovery-"));
  settingsRoot = path.join(runRoot, "settings");
  projectRoot = path.join(runRoot, "root-draft");
  fs.mkdirSync(projectRoot);
  await withWorkspaceManifestStagedTransaction(projectRoot, tx => tx.writeFile(legacyProjectFile(tx.canonicalRootPath), Buffer.from(draft)));
  fs.rmdirSync(path.dirname(workspaceProjectFile(projectRoot)));
  selectSettings(settingsRoot);
});

afterEach(() => {
  child?.kill("SIGKILL");
  child = undefined;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  leaveWorld?.();
  world?.cleanup();
});

async function interruptLegacyWriter(checkpoint: "primary" | "backup" | "finish") {
  // Pause a real Node writer at an atomic publication boundary, then kill the process without unwinding.
  const script = path.join(runRoot, "interrupt.cts");
  const repository = path.resolve("electron/workspace/workspaceRepository.ts");
  fs.writeFileSync(script, `
    const fs = require("node:fs");
    const rename = fs.promises.rename.bind(fs.promises);
    const renameCb = fs.rename.bind(fs);
    const hitFinish = (target) => process.env.NOMI_TEST_CHECKPOINT === "finish"
      && target === process.env.NOMI_TEST_BASELINE && fs.existsSync(process.env.NOMI_TEST_MANIFEST) && fs.existsSync(process.env.NOMI_TEST_BACKUP);
    fs.rename = (from, to, cb) => {
      if (hitFinish(String(to))) {
        process.send("checkpoint");
        return;
      }
      return renameCb(from, to, cb);
    };
    fs.promises.rename = async (from, to) => {
      const target = String(to);
      const main = process.env.NOMI_TEST_MANIFEST;
      const backup = process.env.NOMI_TEST_BACKUP;
      const reached = process.env.NOMI_TEST_CHECKPOINT === "primary"
        ? target === main
        : process.env.NOMI_TEST_CHECKPOINT === "backup"
          ? target === backup
          : hitFinish(target);
      if (reached) {
        process.send("checkpoint");
        await new Promise(() => {});
      }
      return rename(from, to);
    };
    const { readWorkspaceProjectAsync } = require(${JSON.stringify(repository)});
    readWorkspaceProjectAsync(${JSON.stringify(projectId)}, { settingsRoot: process.env.NOMI_SETTINGS_DIR }, "before-replay")
      .then(() => process.exit(2), () => process.exit(3));
  `);
  const home = os.homedir();
  if (!home.startsWith(fs.realpathSync(os.tmpdir()) + path.sep) || process.env.HOME !== home || process.env.USERPROFILE !== home) {
    throw new Error("Migration writer home is outside the isolated test world");
  }
  const writer = fork(script, {
    execArgv: ["--require", createRequire(import.meta.url).resolve("tsx/cjs")],
    env: {
      ...process.env, ...isolatedEnv(settingsRoot), HOME: home, USERPROFILE: home, NOMI_TEST_CHECKPOINT: checkpoint,
      NOMI_TEST_MANIFEST: workspaceProjectFile(projectRoot), NOMI_TEST_BACKUP: workspaceProjectBackupFile(projectRoot),
      NOMI_TEST_BASELINE: path.join(settingsRoot, "workspace-sync-baseline.json"),
    },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  child = writer;
  await new Promise<void>((resolve, reject) => {
    writer.on("message", message => {
      if (message === "checkpoint") writer.kill("SIGKILL");
    });
    writer.once("error", reject);
    writer.once("exit", (code, signal) => {
      if (signal === "SIGKILL") resolve();
      else reject(new Error(`Migration writer exited before its checkpoint (${code}, ${signal})`));
    });
  });
  child = undefined;
}

describe("first migration recovery with isolated local settings", () => {
  it("reopens after the first writer is killed with its own empty primary", async () => {
    await interruptLegacyWriter("primary");
    expect(fs.statSync(workspaceProjectFile(projectRoot)).size).toBe(0);
    expect(fs.existsSync(workspaceProjectBackupFile(projectRoot))).toBe(false);
    const extra = path.join(path.dirname(workspaceProjectFile(projectRoot)), "project (newer copy).json");
    const newer = JSON.stringify({ ...JSON.parse(draft), version: 2, revision: 9, payload: { cut: 9 } });
    fs.writeFileSync(extra, newer);
    await expect(readProjectForOpening(projectId)).resolves.toBeNull();
    expect(fs.readFileSync(extra, "utf8")).toBe(newer);
    expect(fs.statSync(workspaceProjectFile(projectRoot)).size).toBe(0);
    fs.unlinkSync(extra);
    await expect(readProjectForOpening(projectId)).resolves.toMatchObject({ id: projectId, payload, revision: 7 });
    for (const file of [workspaceProjectFile(projectRoot), workspaceProjectBackupFile(projectRoot)]) {
      expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({ id: projectId, payload });
    }
    expect(await readWorkspaceSyncBaselineAsync(settingsRoot, projectId, projectRoot)).toMatchObject({ revision: 7 });
    const table = JSON.parse(fs.readFileSync(path.join(settingsRoot, "workspace-sync-baseline.json"), "utf8"));
    expect(Object.keys(table).sort()).toEqual(["projects", "schemaVersion"]);
    const receipts = JSON.parse(fs.readFileSync(path.join(settingsRoot, "workspace-legacy-migrations.json"), "utf8"));
    expect(receipts.migrations[projectId]).toBeUndefined();
    expect(fs.readFileSync(legacyProjectFile(projectRoot), "utf8")).toBe(draft);
  });

  it("leaves the project untouched when writing the start record fails", async () => {
    const receipts = path.join(settingsRoot, "workspace-legacy-migrations.json");
    const rename = fs.promises.rename.bind(fs.promises);
    let attempted = false;
    vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      if (String(to) === receipts) {
        attempted = true;
        throw Object.assign(new Error("Synthetic receipt write failure"), { code: "ENOSPC" });
      }
      return rename(from, to);
    });
    const opened = await readProjectForOpening(projectId).catch(() => null);
    expect(attempted).toBe(true);
    expect(opened).toBeNull();
    expect(fs.readdirSync(projectRoot)).toEqual(["project.json"]);
    expect(fs.readFileSync(legacyProjectFile(projectRoot), "utf8")).toBe(draft);
  });

  it("retries its recorded slot but does not recreate a published pair that disappeared", async () => {
    const main = workspaceProjectFile(projectRoot);
    const backup = workspaceProjectBackupFile(projectRoot);
    const receipts = path.join(settingsRoot, "workspace-legacy-migrations.json");
    const open = fs.promises.open.bind(fs.promises);
    const primaryFailure = vi.spyOn(fs.promises, "open").mockImplementation(async (file, flags, mode) => {
      if (typeof flags === "number" && path.basename(String(file)).startsWith(".project.json.") && fs.existsSync(main)) {
        throw Object.assign(new Error("Synthetic primary publish failure"), { code: "ENOSPC" });
      }
      return open(file, flags, mode);
    });
    await expect(readProjectForOpening(projectId)).rejects.toThrow("Synthetic primary publish failure");
    primaryFailure.mockRestore();
    const reserved = fs.lstatSync(main, { bigint: true });
    expect(reserved.size).toBe(0n);
    expect(fs.existsSync(backup)).toBe(false);
    expect(fs.existsSync(path.join(settingsRoot, "workspace-sync-baseline.json"))).toBe(false);
    const started = fs.readFileSync(receipts, "utf8");
    const claim = JSON.parse(started).migrations[projectId].claim;
    expect(claim.stamp).toBe(legacyReservationStamp(reserved));

    await interruptLegacyWriter("finish");
    for (const file of [main, backup]) {
      expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({ id: projectId, payload });
    }
    const stranded = fs.readFileSync(receipts, "utf8");
    expect(stranded).toBe(started);

    const delivered = [main, backup].map((file, i) => {
      const content = fs.readFileSync(file);
      const moved = path.join(runRoot, `synced-away-${i}.json`);
      fs.renameSync(file, moved);
      return { moved, content };
    });
    await expect(readProjectForOpening(projectId)).resolves.toBeNull();
    expect(fs.existsSync(main)).toBe(false);
    expect(fs.existsSync(backup)).toBe(false);
    expect(fs.readFileSync(receipts, "utf8")).toBe(stranded);
    expect(fs.readFileSync(legacyProjectFile(projectRoot), "utf8")).toBe(draft);
    for (const { moved, content } of delivered) expect(fs.readFileSync(moved)).toEqual(content);
  });

  it("rejects a changed source with the same file stamp and length", async () => {
    const source = legacyProjectFile(projectRoot);
    const receipts = path.join(settingsRoot, "workspace-legacy-migrations.json");
    const replacement = draft.replace('"cut":7', '"cut":8');
    expect(Buffer.byteLength(replacement)).toBe(Buffer.byteLength(draft));
    const sourceStamp = fs.lstatSync(source, { bigint: true });
    const lstat = fs.lstatSync.bind(fs);
    const lstatAsync = fs.promises.lstat.bind(fs.promises);
    vi.spyOn(fs, "lstatSync").mockImplementation(((file, options) =>
      String(file) === source && options?.bigint ? sourceStamp : lstat(file, options)) as typeof fs.lstatSync);
    vi.spyOn(fs.promises, "lstat").mockImplementation((async (file, options) =>
      String(file) === source && options?.bigint ? sourceStamp : lstatAsync(file, options)) as typeof fs.promises.lstat);
    let replaced = false;
    const rename = fs.promises.rename.bind(fs.promises);
    const startWrite = vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      if (String(to) !== receipts) return rename(from, to);
      startWrite.mockRestore();
      await rename(from, to);
      replaced = true;
      await withWorkspaceManifestStagedTransaction(projectRoot, tx =>
        tx.writeFile(legacyProjectFile(tx.canonicalRootPath), Buffer.from(replacement)));
    });
    await expect(readProjectForOpening(projectId)).rejects.toThrow("project_binding_stale");
    expect(replaced).toBe(true);
    expect(fs.existsSync(workspaceProjectFile(projectRoot))).toBe(false);
    expect(fs.existsSync(workspaceProjectBackupFile(projectRoot))).toBe(false);
    expect(JSON.parse(fs.readFileSync(receipts, "utf8")).migrations[projectId]).toBeUndefined();
    expect(fs.readFileSync(source, "utf8")).toBe(replacement);
  });

  it("opens, saves, repairs the empty backup, and voids the receipt when killed after backup reservation", async () => {
    await interruptLegacyWriter("backup");
    expect(JSON.parse(fs.readFileSync(workspaceProjectFile(projectRoot), "utf8"))).toMatchObject({ id: projectId, payload, revision: 7 });
    expect(fs.statSync(workspaceProjectBackupFile(projectRoot)).size).toBe(0);

    const reopened = await readProjectForOpening(projectId);
    expect(reopened).toMatchObject({ id: projectId, payload, revision: 7 });
    const saved = await saveWorkspaceProject(
      projectId,
      { kind: "content", baseRevision: 7, expectedRootPath: projectRoot, payload: { cut: 8 } },
      { settingsRoot, defaultProjectsRoot: path.join(runRoot, "projects") },
    );
    expect(saved).toMatchObject({ id: projectId, revision: 8, payload: { cut: 8 } });
    expect(JSON.parse(fs.readFileSync(workspaceProjectBackupFile(projectRoot), "utf8"))).toMatchObject({ id: projectId, payload, revision: 7 });
    expect(await readWorkspaceSyncBaselineAsync(settingsRoot, projectId, projectRoot)).toMatchObject({ revision: 8 });
    const table = JSON.parse(fs.readFileSync(path.join(settingsRoot, "workspace-sync-baseline.json"), "utf8"));
    expect(Object.keys(table).sort()).toEqual(["projects", "schemaVersion"]);
    expect(await readLegacyMigrationReceipt(settingsRoot, projectId)).toBeUndefined();
    expect(fs.readFileSync(legacyProjectFile(projectRoot), "utf8")).toBe(draft);
  });

  it("does not rewind another settings profile's successfully upgraded but now empty primary", async () => {
    await expect(readProjectForOpening(projectId)).resolves.toMatchObject({ id: projectId, payload });
    await withWorkspaceManifestStagedTransaction(projectRoot, tx =>
      tx.writeFile(workspaceProjectBackupFile(tx.canonicalRootPath), Buffer.alloc(0)));
    await expect(readProjectForOpening(projectId)).resolves.toMatchObject({ id: projectId, payload });
    expect(fs.statSync(workspaceProjectBackupFile(projectRoot)).size).toBe(0);
    selectSettings(path.join(runRoot, "second-settings"));
    await withWorkspaceManifestStagedTransaction(projectRoot, tx => tx.writeFile(tx.manifestPath, Buffer.alloc(0)));
    fs.unlinkSync(workspaceProjectBackupFile(projectRoot));
    const zero = fs.statSync(workspaceProjectFile(projectRoot), { bigint: true });
    await expect(readProjectForOpening(projectId)).resolves.toBeNull();
    const after = fs.statSync(workspaceProjectFile(projectRoot), { bigint: true });
    expect([after.size, after.ino, after.mtimeNs]).toEqual([zero.size, zero.ino, zero.mtimeNs]);
    expect(fs.existsSync(workspaceProjectBackupFile(projectRoot))).toBe(false);
    expect(fs.readFileSync(legacyProjectFile(projectRoot), "utf8")).toBe(draft);
  });
});
