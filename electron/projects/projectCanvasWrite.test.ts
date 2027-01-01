import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../scripts/_test-temp.mjs";

const dirs = vi.hoisted(() => ({ root: "" }));
vi.mock("electron", () => ({ app: { isPackaged: false, getPath: (name: string) => path.join(dirs.root, name), getAppPath: () => process.cwd(), getName: () => "Nomi", getVersion: () => "0.25.1", on: () => undefined } }));

import { replayCanvasEvents, type CanvasProjection } from "../../src/workbench/generationCanvas/events/canvasEventReducer";
import { normalizeSnapshot } from "../capabilityCore/canvasGraph";
import { appendEvents, readRecoveryTail } from "../events/eventLogRepository";
import { withWorkspaceManifestStagedTransaction } from "../workspace/workspaceManifestTransaction";
import { workspaceProjectBackupFile, workspaceProjectFile } from "../workspace/workspacePaths";
import { applyCanvasNodePatch, withCanvasOnDisk } from "./projectCanvasWrite";
import { fixtureRename } from "./__tests__/fixtureRename";
import { createProject, legacyProjectDirById, listProjects, projectDirById, readProject, readProjectAsync, saveProject, updateProject } from "./repository";

type Payload = { generationCanvas: { nodes: Array<Record<string, unknown>>; edges: Array<Record<string, unknown>> } } & Record<string, unknown>;
const payloadOf = (id: string) => readProject(id)!.payload as Payload;
const titled = (id: string, title: string) => ({ id, kind: "text", title, position: { x: 0, y: 0 }, prompt: "" });

let id = "";
beforeEach(() => {
  dirs.root = makeTempDir("nomi-update-project-");
  vi.stubEnv("NOMI_SETTINGS_DIR", path.join(dirs.root, "settings"));
  vi.stubEnv("NOMI_PROJECTS_DIR", path.join(dirs.root, "projects"));
  id = createProject({ name: "queue", payload: { generationCanvas: { nodes: [titled("n1", "one")], edges: [], groups: [] } } }).id;
});
afterEach(() => vi.unstubAllEnvs());

describe("changing a project on disk", () => {
  const addNode = (nodeId: string) => updateProject(id, (current) => {
    const payload = current.payload as Payload;
    return { ...current, payload: { ...payload, generationCanvas: { ...payload.generationCanvas, nodes: [...payload.generationCanvas.nodes, titled(nodeId, nodeId)] } } };
  });

  it("each change starts from what the one before it left, whoever queued it", async () => {
    await addNode("before");
    const current = readProject(id)!;
    const whole = {
      kind: "content" as const, baseRevision: current.revision ?? 0,
      payload: { ...current.payload as Payload, generationCanvas: { nodes: [titled("saved", "whole save")], edges: [], groups: [] } },
    };
    await Promise.all([saveProject(id, whole), addNode("after-1"), addNode("after-2")]);
    expect(payloadOf(id).generationCanvas.nodes.map((node) => node.id)).toEqual(["saved", "after-1", "after-2"]);
  });

  it("rejects a stale whole save queued after a node edit and still drains later edits", async () => {
    const previous = readProject(id)!;
    const baseRevision = previous.revision ?? 0;
    await Promise.all([
      addNode("before"),
      expect(saveProject(id, { kind: "content", baseRevision, payload: previous.payload as Payload }))
        .rejects.toThrow("project_binding_stale"),
      addNode("after-1"),
      addNode("after-2"),
    ]);
    expect(payloadOf(id).generationCanvas.nodes.map((node) => node.id)).toEqual(["n1", "before", "after-1", "after-2"]);
    expect(readProject(id)?.revision).toBe(baseRevision + 3);
  });

  it("a change that throws writes nothing and does not stop the next one", async () => {
    const before = readProject(id)!.revision ?? 0;
    const failed = updateProject(id, () => { throw new Error("cannot be computed"); });
    const next = addNode("n2");
    await expect(failed).rejects.toThrow("cannot be computed");
    await next;
    expect(payloadOf(id).generationCanvas.nodes.map((node) => node.id)).toEqual(["n1", "n2"]);
    expect(readProject(id)!.revision).toBe(before + 1);
  });

  it("nothing to change leaves the file and its revision alone", async () => {
    const before = readProject(id)!;
    await expect(updateProject(id, () => null)).resolves.toMatchObject({ id, revision: before.revision });
    expect(readProject(id)).toEqual(before);
  });

  it("a project that is not there is null, not an empty project", async () => {
    const change = vi.fn();
    await expect(updateProject("no-such-project", change)).resolves.toBeNull();
    expect(change).not.toHaveBeenCalled();
  });

  it("an unregistered project keeps its name and unrecognised fields across a canvas update", async () => {
    // 登记表里没有、只有根目录 project.json：走 updateProject 的另一支。这时没有画布日志，改动只在项目文件里。
    const record = readProject(id)!;
    vi.stubEnv("NOMI_SETTINGS_DIR", path.join(dirs.root, "settings-without-it"));
    const projects = path.join(dirs.root, "legacy-projects");
    vi.stubEnv("NOMI_PROJECTS_DIR", projects);
    const folder = path.join(projects, "old");
    fs.mkdirSync(folder, { recursive: true });
    await withWorkspaceManifestStagedTransaction(folder, (tx) => {
      tx.replaceJson(path.join(tx.canonicalRootPath, "project.json"), {
        id, version: 1, name: "My/Film", extra: "legacy", payload: record.payload,
      });
    });
    expect(legacyProjectDirById(id)).toBe(folder);
    expect(fs.existsSync(path.join(folder, ".nomi", "project.json"))).toBe(false);
    await updateProject(id, (current) => {
      const patch = withCanvasOnDisk(current, (now) => ({ ...now, nodes: [titled("n1", "renamed")] }));
      return patch && { ...patch, name: "not a rename", autoName: true };
    });
    const latest = JSON.parse(fs.readFileSync(path.join(folder, "project.json"), "utf8"));
    expect(latest).toMatchObject({ id, version: 1, name: "My/Film", extra: "legacy", revision: 1 });
    expect(latest).not.toHaveProperty("autoName");
    await listProjects();
    const opened = (await readProjectAsync(id))!;
    expect(opened).toMatchObject({ id, name: "My/Film", revision: 1 });
    expect((opened.payload as Payload).generationCanvas.nodes[0].title).toBe("renamed");
    expect(readRecoveryTail(id, 0)).toEqual([]);
  });

  it("an unregistered project that lost its manifest never falls back to the draft from before the upgrade", async () => {
    await addNode("n2");
    const folder = projectDirById(id)!;
    await withWorkspaceManifestStagedTransaction(folder, (tx) => {
      tx.replaceJson(path.join(tx.canonicalRootPath, "project.json"), { id, version: 1, name: "Before the upgrade", payload: {} });
    });
    fs.rmSync(workspaceProjectFile(folder));
    vi.stubEnv("NOMI_SETTINGS_DIR", path.join(dirs.root, "settings-without-it"));
    const files = () => [path.join(folder, "project.json"), workspaceProjectBackupFile(folder)].map((file) => fs.readFileSync(file, "utf8"));
    const before = files();
    const change = vi.fn((current) => ({ ...current, payload: { overwritten: true } }));

    expect.soft(readProject(id)).toBeNull();
    await expect.soft(readProjectAsync(id)).resolves.toBeNull();
    await expect.soft(updateProject(id, change)).resolves.toBeNull();
    expect.soft(change).not.toHaveBeenCalled();
    expect.soft(files()).toEqual(before);
    expect.soft(fs.existsSync(workspaceProjectFile(folder))).toBe(false);
  });

  it("a read for opening sees every change queued before it", async () => {
    const writing = addNode("n2");
    const read = (await readProjectAsync(id))!.payload as Payload;
    expect(read.generationCanvas.nodes.map((node) => node.id)).toEqual(["n1", "n2"]);
    await writing;
  });
});

describe("a result delivered to a project that is not open", () => {
  it("changes that one node and keeps the rest, or says it did not land", async () => {
    await expect(applyCanvasNodePatch({ projectId: id, nodeId: "n1", patch: { prompt: "landed" } })).resolves.toEqual({ applied: true });
    expect(payloadOf(id).generationCanvas.nodes).toEqual([expect.objectContaining({ id: "n1", title: "one", prompt: "landed" })]);
    await expect(applyCanvasNodePatch({ projectId: id, nodeId: "gone", patch: { prompt: "x" } })).resolves.toEqual({ applied: false });
    await expect(applyCanvasNodePatch({ projectId: "no-such-project", nodeId: "n1", patch: {} })).resolves.toEqual({ applied: false });
    await expect(applyCanvasNodePatch({ projectId: id, nodeId: "n1", patch: { prompt: "stale" },
      expectedBinding: { projectId: id, immutableProjectUuid: "11111111-1111-4111-8111-111111111111", projectGeneration: 9 } })).rejects.toThrow("project_binding_stale");
  });
});

// 上次断开留下的尾巴里有一份整张画布：项目关着时改的盘，重开会被它整个盖掉——除非这一改也在日志里。
describe("a change made while the project is closed survives the tail the last crash left behind", () => {
  const edge = (from: string, to: string, mode = "reference") => ({ id: `edge-${from}::${to}::0`, source: from, target: to, mode, order: 0 });
  const canvas: CanvasProjection = {
    nodes: ["n1", "n2", "n3"].map((nodeId) => ({ ...titled(nodeId, nodeId), categoryId: "shots", error: "old" })) as unknown as CanvasProjection["nodes"],
    edges: [edge("n1", "n2"), edge("n1", "n3")] as CanvasProjection["edges"],
    groups: [{ id: "g1", name: "g1", nodeIds: ["n1"] }, { id: "g2", name: "g2", nodeIds: ["n2"] }] as unknown as CanvasProjection["groups"],
  };
  const reopened = () => {
    const { nodes, edges, groups } = payloadOf(id).generationCanvas as unknown as CanvasProjection;
    return replayCanvasEvents(readRecoveryTail(id, 0), { nodes, edges, groups });
  };
  beforeEach(async () => {
    const current = readProject(id)!;
    await saveProject(id, {
      kind: "content", baseRevision: current.revision ?? 0, payload: { ...current.payload as Payload, generationCanvas: canvas },
    });
    appendEvents(id, [{ id: "open", source: "runtime", type: "canvas.snapshot.restored", payload: { snapshot: canvas } }]);
  });

  it("a paid result landing on one node", async () => {
    appendEvents(id, [{ id: "last", source: "user", type: "canvas.node.prompt-changed", payload: { nodeId: "n1", prompt: "last words" } }]);
    const result = { id: "paid", type: "image", url: "nomi-local://asset/p/paid.png" };
    await applyCanvasNodePatch({ projectId: id, nodeId: "n1", patch: { result, status: "success", error: undefined } });
    const node = reopened().nodes[0];
    expect(node).toMatchObject({ result, status: "success", prompt: "last words" });
    expect(node).not.toHaveProperty("error");
  });

  it("a closed-project edit can remove one legacy parallel edge without logging a rewrite of its sibling", async () => {
    const first = edge("n1", "n2", "character_ref");
    const second = { ...first, mode: "reference", order: 1 };
    const legacy = { ...canvas, edges: [first, second] };
    await saveProject(id, { kind: "content", baseRevision: readProject(id)!.revision ?? 0, payload: { generationCanvas: legacy } });
    const [checkpoint] = appendEvents(id, [{ id: "legacy", source: "runtime", type: "canvas.snapshot.restored", payload: { snapshot: legacy } }]);
    const saved = payloadOf(id).generationCanvas;
    const graph = normalizeSnapshot(saved);
    expect(saved.edges).toEqual(legacy.edges);
    expect(graph.edges[0].id).not.toBe(graph.edges[1].id);
    expect(graph.edges).toEqual(reopened().edges);
    await updateProject(id, current => withCanvasOnDisk(current, raw => ({ ...raw, edges: graph.edges.slice(1) })));
    expect(readRecoveryTail(id, checkpoint.seq).map(event => event.type)).toEqual(["canvas.edge.removed"]);
    expect(reopened().edges).toEqual([graph.edges[1]]);
  });

  it("an outside agent adding, removing and rewiring", async () => {
    await updateProject(id, (current) => withCanvasOnDisk(current, () => ({
      nodes: [canvas.nodes[0], { ...canvas.nodes[1], title: "renamed" }, { ...titled("n4", "new"), categoryId: "shots" }],
      edges: [edge("n1", "n2", "first_frame"), edge("n2", "n4")],
      groups: [{ ...canvas.groups[0], name: "renamed", nodeIds: ["n1", "n4"] }, { id: "g3", name: "g3", nodeIds: ["n2"] }],
    })));
    const { nodes, edges, groups } = payloadOf(id).generationCanvas as unknown as CanvasProjection;
    expect(reopened()).toEqual({ nodes, edges, groups });
    expect(nodes.map((node) => node.title)).toEqual(["n1", "renamed", "new"]);
  });

  it("nothing changed on the canvas, nothing logged", async () => {
    await expect(saveProject(id, fixtureRename(id, "renamed"))).resolves.toMatchObject({ kind: "rename", name: "renamed" });
    expect(readProject(id)?.name).toBe("renamed");
    expect(readRecoveryTail(id, 0)).toHaveLength(1);
  });
});
