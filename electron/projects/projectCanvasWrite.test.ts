import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../scripts/_test-temp.mjs";

const dirs = vi.hoisted(() => ({ root: "" }));
vi.mock("electron", () => ({ app: { isPackaged: false, getPath: (name: string) => path.join(dirs.root, name), getAppPath: () => process.cwd(), getName: () => "Nomi", getVersion: () => "0.25.1", on: () => undefined } }));

import { applyCanvasNodePatch } from "./projectCanvasWrite";
import { createProject, readProject, readProjectAsync, saveProject, updateProject } from "./repository";

type Payload = { generationCanvas: { nodes: Array<Record<string, unknown>> } } & Record<string, unknown>;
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
    // 整份保存是另一个写者：它排在两次改动中间，后面那次改动从它写下的内容推。
    const whole = { ...readProject(id)!, payload: { ...payloadOf(id), generationCanvas: { nodes: [titled("saved", "whole save")], edges: [], groups: [] } } };
    await Promise.all([addNode("before"), saveProject(id, whole), addNode("after-1"), addNode("after-2")]);
    expect(payloadOf(id).generationCanvas.nodes.map((node) => node.id)).toEqual(["saved", "after-1", "after-2"]);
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
