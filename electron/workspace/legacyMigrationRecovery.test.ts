import { fork, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../scripts/_test-temp.mjs";
import { buildWorld } from "../../tests/world";
import { readProjectForOpening } from "../projects/projectOpenRead";
import { legacyProjectFile } from "./legacyProjectSnapshot";
import { withWorkspaceManifestStagedTransaction } from "./workspaceManifestTransaction";
import { workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";
import { bindWorkspaceLocation } from "./workspaceRegistry";
import { readWorkspaceSyncBaselineAsync } from "./workspaceSyncBaseline";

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

async function interruptWithOwnedPrimarySlot() {
  // Pause a real Node writer at the existing atomic publication boundary, then kill the process without unwinding.
  const script = path.join(runRoot, "interrupt.cts");
  const repository = path.resolve("electron/workspace/workspaceRepository.ts");
  fs.writeFileSync(script, `
    const fs = require("node:fs");
    const { readWorkspaceProjectAsync } = require(${JSON.stringify(repository)});
    const rename = fs.promises.rename.bind(fs.promises);
    fs.promises.rename = async (from, to) => {
      if (String(to) === process.env.NOMI_TEST_MANIFEST) {
        process.send("reserved");
        await new Promise(() => {});
      }
      return rename(from, to);
    };
    readWorkspaceProjectAsync(${JSON.stringify(projectId)}, { settingsRoot: process.env.NOMI_SETTINGS_DIR }, "before-replay")
      .then(() => process.exit(2), () => process.exit(3));
  `);
  const writer = fork(script, {
    execArgv: ["--require", createRequire(import.meta.url).resolve("tsx/cjs")],
    env: { ...process.env, ...isolatedEnv(settingsRoot), NOMI_TEST_MANIFEST: workspaceProjectFile(projectRoot) },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  child = writer;
  await new Promise<void>((resolve, reject) => {
    writer.on("message", message => {
      if (message === "reserved") writer.kill("SIGKILL");
    });
    writer.once("error", reject);
    writer.once("exit", (code, signal) => {
      if (signal === "SIGKILL") resolve();
      else reject(new Error(`Migration writer exited before its checkpoint (${code}, ${signal})`));
    });
  });
  child = undefined;
  expect(fs.statSync(workspaceProjectFile(projectRoot)).size).toBe(0);
  expect(fs.existsSync(workspaceProjectBackupFile(projectRoot))).toBe(false);
}

describe("first migration recovery with isolated local settings", () => {
  it("reopens after the first writer is killed with its own empty primary", async () => {
    await interruptWithOwnedPrimarySlot();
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
    expect(table.legacyMigrations).toBeUndefined();
    expect(fs.readFileSync(legacyProjectFile(projectRoot), "utf8")).toBe(draft);
  });

  it("leaves the project untouched when writing the start record fails", async () => {
    const table = path.join(settingsRoot, "workspace-sync-baseline.json");
    const rename = fs.promises.rename.bind(fs.promises);
    let attempted = false;
    vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      if (String(to) === table) {
        attempted = true;
        throw Object.assign(new Error("Synthetic baseline write failure"), { code: "ENOSPC" });
      }
      return rename(from, to);
    });
    const opened = await readProjectForOpening(projectId).catch(() => null);
    expect(attempted).toBe(true);
    expect(opened).toBeNull();
    expect(fs.readdirSync(projectRoot)).toEqual(["project.json"]);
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
