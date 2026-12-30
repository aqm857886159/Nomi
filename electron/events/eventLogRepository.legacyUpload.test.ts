import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { buildWorld } from "../../tests/world";
import { withWorkspaceManifestStagedTransaction } from "../workspace/workspaceManifestTransaction";
import { bindWorkspaceLocation } from "../workspace/workspaceRegistry";
import { readLegacyUploadReceipts } from "./eventLogRepository";

vi.mock("electron", () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }));

const projectId = "legacy-drop";
const name = "Legacy drop";

it("probing a registered root-only project must not migrate it or repair its files", async () => {
  const world = buildWorld({ projects: [], builtinSeeds: false });
  const restore = world.activate();
  try {
    const rootPath = path.join(world.projectsDir, "old");
    fs.mkdirSync(rootPath, { recursive: true });
    await withWorkspaceManifestStagedTransaction(rootPath, tx => {
      tx.replaceJson(path.join(tx.canonicalRootPath, "project.json"), { id: projectId, name, version: 1, payload: {} });
    });
    bindWorkspaceLocation(world.settingsDir, { id: projectId, name, rootPath, origin: { source: "folder" } });
    const inventory = () => fs.readdirSync(world.rootDir, { recursive: true, encoding: "utf8" }).sort().map(relative => {
      const file = path.join(world.rootDir, relative);
      return [relative, fs.statSync(file).isFile() ? fs.readFileSync(file, "utf8") : null];
    });
    const before = inventory();
    expect(fs.existsSync(path.join(rootPath, ".nomi", "project.json"))).toBe(false);
    expect(await readLegacyUploadReceipts(projectId, 8)).toEqual([]);
    expect(inventory()).toEqual(before);
  } finally {
    restore();
    world.cleanup();
  }
});

// The exact v1 wire shape. The legacy receipt is only evidence, never a path to read.
function batchLines() {
  const rows: string[] = [];
  const push = (type: string, payload: unknown) => {
    const seq = rows.length + 1;
    rows.push(JSON.stringify({ seq, v: 1, id: "evt_" + seq, ts: new Date(0), source: "user", txnId: "asset-import-folders", type, payload }));
  };
  push("canvas.snapshot.restored", { snapshot: { nodes: [] } });
  const asset = { projectId, id: "asset-" + "a".repeat(20), data: {
    kind: "upload", contentHash: "a".repeat(64), size: 1024, contentType: "image/jpeg", url: "<path>",
  } };
  const finishes = ["saved", "late1", "late2"].map((id, x) => {
    const fileName = id + ".jpg";
    push("canvas.node.added", { node: { id, kind: "asset", status: "idle", title: fileName, position: { x, y: 1 }, history: [] } });
    push("canvas.node.updated", { nodeId: id, patch: {
      status: "idle", meta: { source: "local-drop", fileName, uploadStatus: "uploading" },
    } });
    const result = { type: "image", id: "asset-" + id + "-" + asset.id, assetId: asset.id, raw: { asset }, url: "<path>" };
    return { nodeId: id, patch: { status: "success", result, history: [result],
      meta: { source: "asset-upload", fileName, uploadStatus: "uploaded", serverAssetId: asset.id } } };
  });
  for (const done of finishes) push("canvas.node.updated", done);
  return rows.map(line => line + "\n");
}

it("keeps both late siblings across rotation but never returns partial or over-budget evidence", async () => {
  const world = buildWorld({ projects: [{ id: projectId, name }], builtinSeeds: false });
  const restore = world.activate();
  try {
    const { lastKnownRootPath } = world.projects[0] as { lastKnownRootPath: string };
    const dir = path.join(lastKnownRootPath, ".nomi", "events");
    fs.mkdirSync(dir, { recursive: true });
    const lines = batchLines();
    const read = async () => (await readLegacyUploadReceipts(projectId, 8)).map(r => [r.nodeId, r.sharedNodeId]);
    const expected = [["late1", "saved"], ["late2", "saved"]];
    const write = (index: number, body: string) => fs.writeFileSync(path.join(dir, "log-" + index + ".jsonl"), body);
    // Unrelated history before the checkpoint cannot disqualify a complete recent batch.
    for (let i = 0; i < 4; i++) write(i, "older\n");
    write(4, lines.slice(0, 8).join(""));
    write(5, lines.slice(8).join(""));
    expect(await read()).toEqual(expected);
    const segment = 5 * 1024 * 1024;
    write(5, " ".repeat(segment + 4096) + lines.slice(8).join(""));
    expect.soft(await read(), "oversized last segment").toEqual([]);
    write(4, lines.slice(0, 8).join("").padStart(segment));
    write(5, lines.slice(8).join("").padStart(segment + 1));
    expect.soft(await read(), "total bytes above two rotations").toEqual([]);
    write(4, lines.slice(0, 3).join(""));
    write(5, lines.slice(3, 6).join(""));
    write(6, lines.slice(6, 8).join(""));
    write(7, lines.slice(8).join(""));
    expect.soft(await read(), "checkpoint beyond the three-part window").toEqual([]);
    write(5, lines.slice(0, 6).join(""));
    expect(await read()).toEqual(expected);
    write(7, lines.slice(8).join("") + "{");
    expect(await read()).toEqual([]);
  } finally {
    restore();
    world.cleanup();
  }
});
