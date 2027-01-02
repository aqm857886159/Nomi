import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { localAssetUrl } from "../assets/assetPaths";
import { workspaceNomiDir, workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";
import { inspectWorkspaceSync } from "./workspaceSync";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-sync-"));
  roots.push(root);
  fs.mkdirSync(workspaceNomiDir(root), { recursive: true });
  return root;
}

function writeManifest(root: string, payload: unknown): void {
  fs.writeFileSync(workspaceProjectFile(root), JSON.stringify({ id: "project-1", name: "Film", version: 2, createdAt: 1, updatedAt: 2, revision: 2, payload }), "utf8");
}

describe("workspace sync inspection", () => {
  it("reports a missing manifest as corrupt-manifest", async () => {
    const root = makeRoot();
    expect((await inspectWorkspaceSync(root, "project-1")).status).toBe("corrupt-manifest");
  });

  it.each([false, true])("distinguishes missing and damaged project.json without adopting either (backup: %s)", async (backupExists) => {
    const root = makeRoot();
    if (backupExists) {
      writeManifest(root, {});
      fs.renameSync(workspaceProjectFile(root), workspaceProjectBackupFile(root));
    }
    const unreadable = { status: "corrupt-manifest", backupExists, observedRevision: null, contentHash: null };
    expect.soft(await inspectWorkspaceSync(root, "project-1")).toMatchObject({ ...unreadable, manifestProblem: "main-missing" });
    for (const bytes of ["{", JSON.stringify({ id: "project-1", version: 2, revision: 2 })]) {
      fs.writeFileSync(workspaceProjectFile(root), bytes);
      expect.soft(await inspectWorkspaceSync(root, "project-1")).toMatchObject({ ...unreadable, manifestProblem: "main-damaged" });
    }
  });

  it("counts local assets and reports missing references", async () => {
    const root = makeRoot();
    fs.mkdirSync(path.join(root, "assets", "imported"), { recursive: true });
    fs.writeFileSync(path.join(root, "assets", "imported", "ok.png"), "image", "utf8");
    writeManifest(root, { image: localAssetUrl("project-1", "assets/imported/ok.png"), video: localAssetUrl("project-1", "assets/imported/missing.mp4") });
    const report = (await inspectWorkspaceSync(root, "project-1"));
    expect(report.referencedAssetCount).toBe(2);
    expect(report.missingAssetCount).toBe(1);
    expect(report.status).toBe("missing-assets");
  });

  it("does not count another project's assets as missing from this folder", async () => {
    // 从「全部素材」拖进来的素材 URL 编的是源项目 id，文件住在源项目文件夹——不归本文件夹同步。
    const root = makeRoot();
    fs.mkdirSync(path.join(root, "assets", "imported"), { recursive: true });
    fs.writeFileSync(path.join(root, "assets", "imported", "own.png"), "image", "utf8");
    writeManifest(root, {
      own: localAssetUrl("project-1", "assets/imported/own.png"),
      borrowed: localAssetUrl("project-other", "assets/generated/hero shot.png"),
    });
    const report = (await inspectWorkspaceSync(root, "project-1"));
    expect(report.referencedAssetCount).toBe(1);
    expect(report.missingAssetCount).toBe(0);
    expect(report.status).toBe("ready");
  });

  it("decodes encoded path segments the same way the protocol does", async () => {
    const root = makeRoot();
    fs.mkdirSync(path.join(root, "assets", "imported"), { recursive: true });
    fs.writeFileSync(path.join(root, "assets", "imported", "雨夜 1.png"), "image", "utf8");
    writeManifest(root, { image: localAssetUrl("project-1", "assets/imported/雨夜 1.png") });
    expect((await inspectWorkspaceSync(root, "project-1")).status).toBe("ready");
  });

  it("detects an external revision or content change", async () => {
    const root = makeRoot();
    writeManifest(root, { title: "A" });
    const first = (await inspectWorkspaceSync(root, "project-1"));
    writeManifest(root, { title: "B" });
    expect((await inspectWorkspaceSync(root, "project-1", { revision: first.observedRevision ?? 0, contentHash: first.contentHash ?? "" })).status).toBe("external-change");
  });
});

describe("workspace sync state", () => {
  it("keeps an existing backup visible to diagnostics", async () => {
    const root = makeRoot();
    writeManifest(root, { title: "A" });
    fs.copyFileSync(workspaceProjectFile(root), workspaceProjectBackupFile(root));
    expect((await inspectWorkspaceSync(root, "project-1")).backupExists).toBe(true);
  });
});
