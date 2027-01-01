import { createHash } from "node:crypto";
import { copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import fsp from "node:fs/promises";
import { basename, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { cleanupTestTemp, makeTempDir } from "../../scripts/_test-temp.mjs";
import { seedOldUserData } from "../../tests/world";
import { loadCanvas, saveCanvas } from "../../src/workbench/generationCanvas/store/canvasSavedForm";
import { localAssetUrl, stableAssetId } from "../assets/assetPaths";
import { renameSyncOnce } from "../jsonFile";
import { projectShotTableForAgent } from "../shared/agentCapabilities/canvasReadShotTable";
import { readShotTable, readShotTableFilm } from "../shared/canvas/shotTable";
import type { CaseTableMeta } from "../shared/canvas/shotTableCase";
import { initializeFreshWorkspaceAsync, initializeWorkspace, readWorkspaceManifest, readWorkspaceManifestSnapshotAsync, writeWorkspaceManifest } from "../workspace/workspaceManifest";
import { discoverLegacyProjects } from "../workspace/legacyProjectMigration";
import { workspaceProjectFile } from "../workspace/workspacePaths";
import { listWorkspaceProjects, readWorkspaceProjectAsync, saveWorkspaceProject } from "../workspace/workspaceRepository";
import { protectStoryboardFrames } from "../workspace/workspaceStoryboardFrames";
import { readWorkspaceSyncBaselineAsync } from "../workspace/workspaceSyncBaseline";
import { caseProjectContent } from "./caseProjectContent";
import { prepareCaseCreation, prepareCaseProject } from "./prepareCaseProject";
import { openCaseProject } from "./repository";

function destination(id = "project-A") {
  let n = 0;
  return { id, name: "Copied title", newId: (kind: string) => id + "-" + kind + "-" + ++n };
}

// Two actors, one shot. The preceding shot version used the OLD first image.
// Images have identical basenames in different directories. Definitions follow their consumers.
function example() {
  const source = "project-original";
  const files = new Map<string, { relativePath: string; size: number; sha256: string; contentType: string }>();
  function asset(relativePath: string) {
    files.set(relativePath, { relativePath, size: 2, sha256: "a".repeat(64),
      contentType: relativePath.endsWith(".mp4") ? "video/mp4" : "image/jpeg" });
    return localAssetUrl(source, relativePath);
  }
  function version(nodeId: string, versionNo: number, upstream: Record<string, string> = {}) {
    const shot = nodeId === "v";
    const folder = "assets/" + nodeId + "/第 " + versionNo + " 版/";
    const path = folder + (shot ? "clip.mp4" : "photo.jpg");
    const url = asset(path);
    const thumbnailUrl = asset(folder + "preview.jpg");
    const images = shot ? [asset("assets/a/第 " + versionNo + " 版/photo.jpg"), asset("assets/b/第 1 版/photo.jpg")] : [];
    const kind = shot ? "video" : "character";
    const type = shot ? "video" : "image";
    const extras = { nodeId, nodeKind: kind, projectId: source, refSnapshot: upstream,
      activeAssetUrls: [...images], referenceImages: [...images], characterReferenceImages: [...images],
      archetypeInput: { reference_image_urls: [...images] }, modelKey: "test-model", forceRerun: true,
      productionCandidateId: "discard", materializationClientId: "discard" };
    return { id: nodeId + versionNo, versionNo, type, taskKind: type, previewState: "ready", createdAt: 4,
      url, thumbnailUrl, assetId: stableAssetId(source, path), raw: { task: { taskId: "discard" } },
      provenance: { modelKey: "test-model", timestamp: 3, provider: "synthetic", prompt: source, params: { extras } } };
  }
  function node(key: string, history: ReturnType<typeof version>[]) {
    const shot = key === "v";
    return {
      id: key, title: key, categoryId: "shots", kind: shot ? "video" : "character", status: "success",
      position: { x: 15, y: 40 }, size: { width: 100, height: 120 }, prompt: "keep " + source, references: [],
      resultVersionMax: history[0].versionNo, result: structuredClone(history[0]), history, runs: [{ taskId: "discard" }],
      ...(shot ? { groupId: "g", shotIndex: 1 } : {}),
      meta: { refSnapshot: { ...history[0].provenance.params.extras.refSnapshot }, modelKey: "test-model",
        ...(shot ? {} : { creationDocumentId: "doc", storyboardDesignId: "design", anchorId: key }) },
    };
  }
  const a = node("a", [version("a", 2), version("a", 1)]);
  const b = node("b", [version("b", 1)]);
  const v = node("v", [version("v", 2, { a: "a2", b: "b1" }), version("v", 1, { a: "a1", b: "b1" })]);
  const canvas = {
    nodes: [v, b, a],
    edges: ["b", "a"].map((key, i) => ({ id: "edge-" + key, source: key, target: "v", order: 1 - i, mode: "character_ref" })),
    groups: [{ id: "g", name: "shots", categoryId: "shots", nodeIds: ["v"], createdAt: 1, updatedAt: 2 }],
    selectedNodeIds: ["a", "v"], workflowTemplates: [],
  };
  const timeline = {
    version: 1, fps: 30, aspect: "9:16", aspectAuthority: "explicit", resolution: "1080p", quality: "standard",
    scale: 1, playheadFrame: 0, textClips: [], tracks: [{ id: "video", type: "video", label: "Video", clips: [{
      id: "c", type: "video", label: "Clip", sourceNodeId: "v", url: v.result.url, thumbnailUrl: v.result.thumbnailUrl,
      startFrame: 2, endFrame: 29, frameCount: 30, offsetStartFrame: 1, offsetEndFrame: 2, audio: { muted: false },
    }] }],
  };
  const plan = {
    title: "Plan", anchors: ["a", "b"].map(key => ({ id: key, name: key, description: key, kind: "character", carrier: "visual" })),
    shots: [{ index: 1, shotId: "shot", shotKind: "video", durationSec: 1, anchorIds: ["a", "b"], prompt: source }],
  };
  const payload = {
    activeDocumentId: "doc", workbenchDocuments: [{ id: "doc", version: 1, title: "Doc", updatedAt: 2,
      contentJson: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: source }] }] } }],
    storyboardDesignsByDocumentId: { doc: [{ id: "design", documentId: "doc", title: "Design", plan, committed: false,
      status: "draft", sourceDocumentUpdatedAt: 1, createdAt: 2, updatedAt: 3 }] },
    categories: [{ id: "shots", name: "Shots", icon: "", order: 1, isBuiltin: true, defaultNodeRenderKind: "shot-frame" }],
    generationCanvas: canvas, timeline, pendingAssetDeletions: ["discard"], categoryViewports: {},
    generationCanvasLastSeq: 4, generationCanvasScopeStamp: { old: 1 },
  };
  const sourceRecord = { id: source, name: "Original", version: 2, createdAt: 1, updatedAt: 2,
    savedAt: 3, revision: 1, draft: true, seedKey: "discard", payload };
  return { source: sourceRecord, assets: [...files.values()], canvas, v, b, a, plan, timeline };
}

type Fixture = ReturnType<typeof example>;
function success(f: Fixture, name: string) {
  const answer = caseProjectContent(f.source, f.assets, destination(name));
  if (!answer.ok) throw Error(answer.reason + " " + answer.location);
  return { ...answer, payload: answer.input.payload as typeof f.source.payload };
}

function blocked(f: Fixture, target = destination()) {
  const result = caseProjectContent(f.source, f.assets, target);
  expect(result).toEqual({ ok: false, reason: expect.any(String), location: expect.any(String) });
  expect(JSON.stringify(result)).not.toMatch(/nomi-local|project-original|assets\/|private-marker/);
}

function filmMeta(): CaseTableMeta {
  return { shotTableFilm: { cuts: [1], hook: "先听人声，再看见空屋。",
      parts: [{ firstRowId: "fact-1", lastRowId: "fact-1", title: "留疑问", how: "空镜里有人说话" }] },
    shotTable: {
    schemaVersion: 1, columnSetId: "facts", view: { selectedRowIds: [], density: "auto" },
    revision: 0, updatedAt: "2026-12-27T00:00:00.000Z",
    // 同号是刻意的。单镜 v 不是案例的成片。
    source: { kind: "deconstruction", sourceNodeId: "v", title: "回声", status: "ready", durationSeconds: 1 },
    columns: [
      { columnId: "visual", kind: "builtin", labelKey: "visual", order: 0, visible: true },
      { columnId: "dialogue", kind: "builtin", labelKey: "dialogue", order: 1, visible: true },
      { columnId: "purpose", kind: "custom", labelKey: "这一镜的作用", order: 2, visible: true },
    ],
    rows: [{ rowId: "fact-1", order: 1, startSeconds: 0, endSeconds: 1, durationSeconds: 1, carriedOver: false,
      cells: { visual: "门自己开了", dialogue: "谁呀？", speakers: "客人", purpose: "留疑问" } }],
  } };
}

function reopen(root: string) {
  const record = readWorkspaceManifest(root);
  if (!record) throw Error("missing manifest");
  const payload = record.payload as Record<string, unknown>;
  const { snapshot, unread } = loadCanvas(payload.generationCanvas);
  expect(unread).toBeNull();
  return { record, payload, snapshot, unread };
}

function caseRelease() {
  const f = example();
  const fixture = join(__dirname, "../providerAdapter/__fixtures__/certification-media");
  const jpeg = readFileSync(join(fixture, "valid.jpg"));
  const video = readFileSync(join(fixture, "valid.mp4"));
  const bytes = (file: string) => file.endsWith(".mp4") ? video : jpeg;
  const assets = f.assets.map(file => ({ ...file, size: bytes(file.relativePath).length,
    sha256: createHash("sha256").update(bytes(file.relativePath)).digest("hex") }));
  const source = { key: "case", version: "cut-1", name: "Copy", record: f.source, assets, shotTable: filmMeta() };
  let incomplete = false;
  return {
    source, bytes,
    truncateVideo: () => { incomplete = true; },
    resolveTrusted: async () => ({
      ...source,
      readAsset: async (file: string) => incomplete && file.endsWith(".mp4") ? video.subarray(1) : bytes(file),
    }),
  };
}

describe("case shot table persistence", () => {
  it("only hands off complete, independently reopened media and manifests from the requested release", async () => {
    const { source: { assets }, bytes, resolveTrusted, truncateVideo } = caseRelease();
    const folders = new Set<string>();
    const host = {
      resolveTrusted,
      reserveInvisibleFolder: async () => {
        const rootPath = makeTempDir("nomi-prepared-case-");
        folders.add(rootPath);
        return { rootPath, discard: async () => { cleanupTestTemp(rootPath); folders.delete(rootPath); } };
      },
    };
    try {
      expect(await prepareCaseProject("other", host)).toMatchObject({ ok: false, reason: "source" });
      expect(folders.size).toBe(0);
      const [a, b] = await Promise.all([prepareCaseProject("case", host), prepareCaseProject("case", host)]);
      if (!a.ok || !b.ok) throw new Error(JSON.stringify([a, b].map(item => item.ok ? "ok" : item.location)));
      expect(a.record.id).not.toBe(b.record.id);
      expect(a.record.immutableProjectUuid).not.toBe(b.record.immutableProjectUuid);
      expect(a.contentHash).not.toBe(b.contentHash);
      expect(reopen(a.rootPath).snapshot.nodes).toHaveLength(4);
      expect(reopen(b.rootPath).snapshot.nodes).toHaveLength(4);
      for (const file of assets) {
        expect(readFileSync(join(a.rootPath, file.relativePath))).toEqual(bytes(file.relativePath));
      }
      truncateVideo();
      expect(await prepareCaseProject("case", host)).toMatchObject({ ok: false, location: "assets" });
      expect(folders.size).toBe(2);
    } finally {
      for (const root of folders) cleanupTestTemp(root);
    }
  });

  it("opens the same case twice in one library and never registers an incomplete copy", async () => {
    const { source, bytes, resolveTrusted, truncateVideo } = caseRelease();
    const original = structuredClone(source);
    const root = makeTempDir("nomi-case-library-");
    const deps = { settingsRoot: join(root, "settings"), defaultProjectsRoot: join(root, "projects") };
    const ids = async () => (await listWorkspaceProjects(deps)).map(item => item.id).sort();
    const read = async (id: string) => {
      const record = await readWorkspaceProjectAsync(id, deps);
      if (!record?.lastKnownRootPath || !record.immutableProjectUuid || !record.projectGeneration) throw Error("Missing case identity");
      const binding = { projectId: id, immutableProjectUuid: record.immutableProjectUuid, projectGeneration: record.projectGeneration };
      const payload = record.payload as Record<string, unknown>;
      const { snapshot, unread } = loadCanvas(payload.generationCanvas);
      expect(unread).toBeNull();
      const tables = snapshot.nodes.filter(node => node.kind === "shot_table");
      expect(tables).toHaveLength(1);
      const [card] = tables;
      const table = readShotTable(card.meta)!;
      return { record, rootPath: record.lastKnownRootPath, binding, payload, snapshot, unread, card, table };
    };
    try {
      mkdirSync(deps.settingsRoot);
      mkdirSync(deps.defaultProjectsRoot);
      const first = await openCaseProject("case", resolveTrusted, deps);
      const second = await openCaseProject("case", resolveTrusted, deps);
      expect(first.id).not.toBe(second.id);
      const expected = [first.id, second.id].sort();
      expect(await ids()).toEqual(expected);
      const a = await read(first.id);
      const b = await read(second.id);
      expect(a.binding.immutableProjectUuid).not.toBe(b.binding.immutableProjectUuid);
      expect(a.record.lastKnownRootPath).not.toBe(b.record.lastKnownRootPath);
      expect(b.table.rows).toEqual(original.shotTable.shotTable.rows);
      for (const { record, rootPath } of [a, b]) {
        const contentHash = createHash("sha256").update(readFileSync(workspaceProjectFile(rootPath))).digest("hex");
        expect(await readWorkspaceSyncBaselineAsync(deps.settingsRoot, record.id, rootPath))
          .toMatchObject({ revision: 0, rootPath, contentHash });
      }

      a.table.rows[0].cells.purpose = "只改第一份的镜头用途";
      a.table.revision++;
      a.card.meta = { ...a.card.meta, shotTable: a.table };
      await saveWorkspaceProject(first.id, {
        kind: "content", baseRevision: a.record.revision, expectedBinding: a.binding,
        expectedRootPath: a.record.lastKnownRootPath, expectedRootInstance: a.record.nativeDirectoryInstance,
        payload: { ...a.payload, generationCanvas: saveCanvas(a.snapshot, a.unread) },
      }, deps);
      const library = () => readdirSync(deps.defaultProjectsRoot).sort();
      const before = library();
      expect(before).toHaveLength(2);
      truncateVideo();
      const failure = { reason: "incomplete", location: "assets" };
      await expect(openCaseProject("case", resolveTrusted, deps)).rejects.toMatchObject(failure);
      expect(library()).toEqual(before);

      expect(await ids()).toEqual(expected);
      expect(discoverLegacyProjects(deps.defaultProjectsRoot, { settingsRoot: deps.settingsRoot })).toEqual([]);
      expect((await read(first.id)).table).toEqual(a.table);
      expect((await read(second.id)).record).toEqual(b.record);
      expect(source).toEqual(original);
      for (const asset of original.assets) {
        expect(createHash("sha256").update(bytes(asset.relativePath)).digest("hex")).toBe(asset.sha256);
      }
    } finally {
      cleanupTestTemp(root);
    }
  });

  it("refuses to publish over a target that appeared after reservation and leaves it untouched", async () => {
    const root = makeTempDir("nomi-case-occupied-");
    try {
      const creation = await prepareCaseCreation("workspace-taken", "case", caseRelease().resolveTrusted, root);
      mkdirSync(creation.rootPath);
      const theirs = join(creation.rootPath, "theirs.txt");
      writeFileSync(theirs, "原件");
      await expect(creation.prepareFresh!([])).rejects.toThrow("Workspace already exists");
      expect(readdirSync(creation.rootPath)).toEqual(["theirs.txt"]);
      expect(readFileSync(theirs, "utf8")).toBe("原件");
    } finally {
      cleanupTestTemp(root);
    }
  });

  it("refuses a case without volume identity before library discovery", async () => {
    const root = makeTempDir("nomi-case-volume-");
    const deps = { settingsRoot: join(root, "settings"), defaultProjectsRoot: join(root, "projects") };
    const lstat = fsp.lstat;
    const probe = vi.spyOn(fsp, "lstat").mockImplementation(async (...args) => {
      const stat = await lstat(...args);
      if (stat.isDirectory() && basename(String(args[0])) === ".nomi" && typeof stat.dev === "bigint") {
        Object.defineProperty(stat, "dev", { value: 0n });
      }
      return stat;
    });
    try {
      mkdirSync(deps.settingsRoot);
      await expect(openCaseProject("case", caseRelease().resolveTrusted, deps)).rejects.toThrow("project_binding_stale");
      probe.mockRestore();
      expect(discoverLegacyProjects(deps.defaultProjectsRoot, deps)).toEqual([]);
      expect(await listWorkspaceProjects(deps)).toEqual([]);
      const { id } = await openCaseProject("case", caseRelease().resolveTrusted, deps);
      expect((await listWorkspaceProjects(deps)).map(project => project.id)).toEqual([id]);
    } finally {
      probe.mockRestore();
      cleanupTestTemp(root);
    }
  });

  it.each(["truncated", "complete"])("never publishes or deletes swapped case media (%s)", async mode => {
    const root = makeTempDir("nomi-case-swap-");
    const deps = { settingsRoot: join(root, "settings"), defaultProjectsRoot: join(root, "projects") };
    const { source, bytes, resolveTrusted, truncateVideo } = caseRelease();
    const firstImage = source.assets[0].relativePath;
    let replaced = "";
    try {
      mkdirSync(deps.settingsRoot);
      if (mode === "truncated") truncateVideo();
      await expect(openCaseProject("case", async () => {
        const release = await resolveTrusted();
        return { ...release, async readAsset(file: string) {
          if (mode === "truncated" ? file.endsWith(".mp4") : file === source.assets.at(-1)?.relativePath) {
            const [stage] = readdirSync(deps.defaultProjectsRoot);
            replaced = join(deps.defaultProjectsRoot, stage, "copy", firstImage);
            renameSyncOnce(replaced, replaced + ".other");
            copyFileSync(replaced + ".other", replaced);
          }
          return release.readAsset(file);
        } };
      }, deps)).rejects.toMatchObject({ reason: "incomplete", location: "assets" });
      expect(readFileSync(replaced)).toEqual(bytes(firstImage));
      expect(readFileSync(replaced + ".other")).toEqual(bytes(firstImage));
      expect(discoverLegacyProjects(deps.defaultProjectsRoot, deps)).toEqual([]);
      expect(await listWorkspaceProjects(deps)).toEqual([]);
    } finally {
      cleanupTestTemp(root);
    }
  });

  it("opens an old multi-page project unchanged and refuses to claim it as a fresh copy", async () => {
    // 这份旧版样本只有项目，空的 userData 目录不随 Git 保存。
    const rootDir = makeTempDir("nomi-old-case-");
    mkdirSync(join(rootDir, "old-user", "userData"), { recursive: true });
    const world = seedOldUserData("projects/v0.25.1-multipage", { rootDir });
    try {
      const root = join(world.rootDir, "old-user", "project");
      const identity = lstatSync(root, { bigint: true });
      const file = join(root, ".nomi", "project.json");
      const before = readFileSync(file);
      const opened = await readWorkspaceManifestSnapshotAsync(root);
      expect(opened?.payload).toEqual(JSON.parse(before.toString("utf8")).payload);
      await expect(initializeFreshWorkspaceAsync(root, identity, { id: "copy" })).rejects.toThrow();
      expect(readFileSync(file)).toEqual(before);
    } finally {
      world.cleanup();
    }
  });

  it("adds just one native table, leaves old cases intact and reopens the edited cells", () => {
    const f = example();
    const original = filmMeta();
    const old = success(f, "A");
    const copy = caseProjectContent(f.source, f.assets, destination("A"), original);
    if (!copy.ok) throw Error(copy.reason + " " + copy.location);
    expect(copy.assets).toEqual(old.assets);
    const root = makeTempDir("nomi-case-table-");
    const a = join(root, "A");
    const b = join(root, "B");
    try {
      initializeWorkspace(b, success(f, "B").input);
      expect(reopen(b).snapshot.nodes.map(n => n.kind)).toEqual(["video", "character", "character"]);
      initializeWorkspace(a, copy.input);
      const { record, payload, snapshot, unread } = reopen(a);
      const cards = snapshot.nodes.filter(n => n.kind === "shot_table");
      expect(cards).toHaveLength(1);
      const [card] = cards;
      const table = readShotTable(card.meta)!;
      const sourceNodeId = table.source.sourceNodeId;
      expect([f.v.id, ...snapshot.nodes.map(n => n.id)]).not.toContain(sourceNodeId);
      expect(table).toEqual({ ...original.shotTable, source: { ...original.shotTable.source, sourceNodeId } });
      expect(readShotTableFilm(card.meta, table)).toEqual(original.shotTableFilm);
      const graph = payload.generationCanvas as { nodes: { id: string }[] };
      expect({ ...payload, generationCanvas: { ...graph, nodes: graph.nodes.filter(n => n.id !== card.id) } })
        .toEqual(old.payload);

      // 编辑时可以清空画面。导入时的完整性要求不能用来拒绝用户保存的项目。
      table.rows[0].cells.visual = "";
      table.rows[0].cells.purpose = "换成门锁声。";
      table.revision++;
      card.meta = { ...card.meta, shotTable: table };
      const generationCanvas = saveCanvas(snapshot, unread);
      writeWorkspaceManifest(a, { ...record, payload: { ...payload, generationCanvas } });
      const saved = reopen(a).snapshot.nodes.find(n => n.id === card.id);
      expect(readShotTable(saved?.meta)).toEqual(table);
      const projected = projectShotTableForAgent(saved?.meta);
      expect(projected?.rows[0].cells).toMatchObject({ purpose: "换成门锁声。" });
      expect(projected).toMatchObject({ film: {
        hook: original.shotTableFilm!.hook,
        parts: [{ firstShot: 1, lastShot: 1, title: "留疑问", how: "空镜里有人说话" }],
      } });
      expect(projected?.rows[0].cells).not.toHaveProperty("speakers");
      expect(original).toEqual(filmMeta());
    } finally {
      cleanupTestTemp(root);
    }
  });

  it("rejects an embedded still even when it is a verified asset in this very case", () => {
    const f = example();
    const meta = filmMeta();
    meta.shotTable.rows[0].keyframeRef = f.v.result.thumbnailUrl;
    expect(caseProjectContent(f.source, f.assets, destination(), meta))
      .toEqual({ ok: false, reason: "shape", location: "shotTable" });
  });

  it("reserves the old film id before remapping even the first ordinary card", () => {
    const f = example();
    const meta = filmMeta();
    meta.shotTable.source.sourceNodeId = destination("A").newId("node");
    expect(caseProjectContent(f.source, f.assets, destination("A"), meta))
      .toEqual({ ok: false, reason: "identity", location: "nodes[0]" });
  });
});

describe("caseProjectContent", () => {
  it("preserves ownership under reordering and keeps original text while isolating A and B", () => {
    const f = example();
    const before = structuredClone(f.source);
    const A = success(f, "A");
    const B = success(f, "B");
    const backup = structuredClone(B);
    const graph = A.payload.generationCanvas;
    const [shot, right, left] = graph.nodes;
    expect(Object.keys(A.input).sort()).toEqual(["id", "name", "payload"]);
    expect(A.input.name).toBe("Copied title");
    expect(shot.prompt).toBe(f.v.prompt);
    expect(shot.result.provenance.prompt).toBe(f.source.id);
    expect(A.payload.workbenchDocuments).toEqual(before.payload.workbenchDocuments);
    expect(A.payload.storyboardDesignsByDocumentId).toEqual(before.payload.storyboardDesignsByDocumentId);
    expect(graph.selectedNodeIds).toEqual([left.id, shot.id]);
    expect(graph.groups[0].nodeIds).toEqual([shot.id]);
    expect(shot.groupId).toBe(graph.groups[0].id);
    expect(graph.edges.map(edge => [edge.source, edge.target, edge.mode, edge.order]))
      .toEqual([[right.id, shot.id, "character_ref", 1], [left.id, shot.id, "character_ref", 0]]);
    expect(shot.result.id).toBe(shot.history[0].id);
    expect(shot.history.map(r => r.versionNo)).toEqual([2, 1]);
    expect(shot.meta.refSnapshot).toEqual({ [left.id]: left.result.id, [right.id]: right.result.id });
    const old = shot.history[1].provenance.params.extras;
    expect(old.refSnapshot).toEqual({ [left.id]: left.history[1].id, [right.id]: right.result.id });
    expect(old.archetypeInput.reference_image_urls).toEqual([left.history[1].url, right.result.url]);
    expect(shot.result.provenance.params.extras.referenceImages).toEqual([left.result.url, right.result.url]);
    expect(left.result.assetId).toBe(stableAssetId("A", "assets/a/第 2 版/photo.jpg"));
    expect(right.result.url).toBe(localAssetUrl("A", "assets/b/第 1 版/photo.jpg"));
    expect(A.payload.timeline.tracks[0].clips[0]).toEqual({ ...f.timeline.tracks[0].clips[0],
      sourceNodeId: shot.id, url: shot.result.url, thumbnailUrl: shot.result.thumbnailUrl });
    expect(A.payload.timeline.textClips).toEqual([]);
    expect(A.assets.slice().sort()).toEqual(f.assets.map(file => file.relativePath).sort());
    expect(JSON.stringify(A.input)).not.toMatch(/discard|forceRerun|generationCanvasLastSeq|generationCanvasScopeStamp|categoryViewports/);
    expect(shot.id).not.toBe(B.payload.generationCanvas.nodes[0].id);
    left.result.url = "changed";
    shot.prompt = "changed";
    old.referenceImages.length = 0;
    A.payload.workbenchDocuments.length = 0;
    A.assets.length = 0;
    expect(B).toEqual(backup);
    expect(f.source).toEqual(before);
  });

  it("keeps a selection with no groups and accepts an older explicitly selected version", () => {
    const f = example();
    f.canvas.groups = [];
    delete f.v.groupId;
    f.v.result = structuredClone(f.v.history[1]);
    f.v.meta.refSnapshot = { a: "a1", b: "b1" };
    const copy = success(f, "A").payload.generationCanvas;
    expect(copy.nodes[0].result.id).toBe(copy.nodes[0].history[1].id);
    expect(copy.groups).toEqual([]);
    expect(copy.selectedNodeIds).toHaveLength(2);
  });

  it("refuses source-bound frames, including a surviving archive after an older editor saved", () => {
    const f = example();
    const binding = { url: f.a.result.url, sourceNodeId: f.a.id };
    const shot = f.plan.shots[0];
    const frames = [{ id: "opening", source: { kind: "asset", binding } }];
    Object.assign(shot, { frames });
    const saved = protectStoryboardFrames(f.source);
    expect(saved).toHaveProperty("storyboardFramesV1");
    // 画面留在正文时不能保留旧地址。旧版只留外层时也不能把缺少画面的副本当成成功。
    blocked(f);
    Reflect.deleteProperty(shot, "frames");
    expect(caseProjectContent(saved, f.assets, destination())).toMatchObject({ ok: false, location: "record" });
    expect(caseProjectContent(f.source, f.assets, destination()).ok).toBe(true);
  });

  it("rejects old, empty or repeated identifiers", () => {
    const f = example();
    blocked(f, destination(""));
    blocked(f, destination(f.source.id));
    for (const value of ["", "v", "g", "a1", "same"]) {
      blocked(f, { ...destination(), newId: () => value });
    }
  });

  const invalid: [string, (item: Fixture) => void][] = [
    ["invalid outer record", f => { f.source.version = 1; }],
    ["inactive frame uses the old asset", f => {
      Object.assign(f.plan.shots[0], { inactiveFirstFrameDraft: {
        prompt: "Opening", referenceBindings: { image: [{ url: f.a.result.url, sourceNodeId: f.a.id }] },
      } });
    }],
    ["reference to another film table", f => {
      Object.assign(f.plan.shots[0], { learnedFrom: { tableNodeId: "elsewhere", rowIds: ["fact-1"] } });
    }],
    ["unknown active document", f => { f.source.payload.activeDocumentId = "private-marker"; }],
    ["stale design key", f => { f.source.payload.storyboardDesignsByDocumentId.doc[0].documentId = "other"; }],
    ["missing anchor", f => { f.plan.anchors.pop(); }],
    ["unknown key affecting ownership", f => { Object.assign(f.a.meta, { nestedNodeId: "private-marker" }); }],
    ["empty nodes", f => { f.canvas.nodes.length = 0; }],
    ["dangling edge", f => { f.canvas.edges[0].target = "missing"; }],
    ["detached group member", f => { f.canvas.groups[0].nodeIds[0] = "b"; }],
    ["detached selection", f => { f.canvas.selectedNodeIds.push("missing"); }],
    ["wrong clip owner", f => { f.timeline.tracks[0].clips[0].sourceNodeId = "a"; }],
    ["lost in point", f => { f.timeline.tracks[0].clips[0].offsetStartFrame = 0; }],
    ["missing result", f => { f.a.history.length = 0; }],
    ["wrong selected version", f => { f.v.result.id = "v1"; }],
    ["swapped actor versions", f => { f.v.meta.refSnapshot = { b: "a2", a: "b1" }; }],
    ["forced current version", f => { f.v.history[1].provenance.params.extras.refSnapshot.a = "a2"; }],
    ["wrong nested order", f => { f.v.history[1].provenance.params.extras.archetypeInput.reference_image_urls.reverse(); }],
    ["old foreign project", f => { f.v.history[1].provenance.params.extras.projectId = "private-marker"; }],
    ["wrong asset identity", f => { f.v.history[1].assetId = f.v.result.assetId; }],
    ["missing thumbnail", f => { f.assets = f.assets.filter(x => x.relativePath !== "assets/a/第 1 版/preview.jpg"); }],
    ["mixed case collision", f => { f.assets.push({ ...f.assets[0], relativePath: f.assets[0].relativePath.replace("/a/", "/A/") }); }],
    ["mismatched file kind", f => { f.assets[0].contentType = "video/mp4"; }],
    ["ambiguous inventory folder", f => { f.assets[0].relativePath = "assets/../photo.jpg"; }],
    ["old run nested in params", f => { Object.assign(f.v.history[1].provenance.params, { runs: ["private-marker"] }); }],
  ];
  it.each(invalid)("blocks %s without partial data", (_label, damage) => {
    const f = example();
    damage(f);
    blocked(f);
  });

  it.each(["/assets//", "/assets/../", "/assets/%2E/", "/assets%2F", "/assets%5C", "/assets\\", "/assets/%",
    "/assets/?", "/assets/#", "/assets/%252F", "/ASSETS/"])("rejects ambiguous media path %s", bad => {
    const f = example();
    const old = f.v.history[1];
    old.thumbnailUrl = old.thumbnailUrl.replace("/assets/", bad);
    blocked(f);
  });
});
