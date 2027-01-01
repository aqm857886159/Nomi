import { afterAll, beforeAll, expect, expectTypeOf, it, vi } from "vitest";
import { createGenerationNode } from "../../src/workbench/generationCanvas/model/graphOps";
import type { GenerationCanvasEdge, GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { approveCanvasRequests } from "../../src/workbench/generationCanvas/runner/approvedCanvasRequest";
import { relocalizedResult } from "../../src/workbench/generationCanvas/runner/resultAssetLocalization";
import { referenceConnections, resolveReferencePlacement } from "../../src/workbench/generationCanvas/runner/referenceSlots";
import { resolveGenerationReferences } from "../../src/workbench/generationCanvas/runner/generationReferenceResolver";
import { catalogTaskOf } from "../../src/workbench/generationCanvas/runner/canvasNodeTask";
import { buildCatalogTaskRequest, prepareCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { stillAsShown } from "../../src/workbench/generationCanvas/spend/shownQuote";
import { priceRequest } from "../../src/workbench/generationCanvas/spend/useNodePricePreview";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { readCurrentWorkbenchProjectPayload, restoreWorkbenchProjectPayload } from "../../src/workbench/project/workbenchProjectSession";
import { encodeMention } from "../../src/workbench/assets/promptMentions";
import { createComposerGraphSelector } from "../../src/workbench/generationCanvas/nodes/composerGraphSnapshot";
import { canvasReferenceAssets, type ReferenceAssetId } from "../shared/canvas/canvasReferenceUrl";
import { referenceSendTally } from "../../src/workbench/generationCanvas/nodes/controls/referenceRowModel";
import { migrateProjectV51ToV60 } from "../../src/workbench/project/projectV51ToV60Migration";
import { matchApprovedRequest, sameApprovableRequest, withAwaitedFilled } from "../shared/canvas/approvedRequest";
import type { ProjectBinding } from "../shared/projectBinding";
import { spendReferenceKey } from "../shared/contracts/pendingSpendConfirm";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import { driveEngineA, driveEngineB, driveEngineCanvasRun, installFetchCapture } from "./generationParityTestUtils";
import { buildWorld, type World } from "../../tests/world";
import { listModelCatalogModels, listModelCatalogVendors, readCatalog } from "../catalog/catalogStore";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";

vi.mock("electron", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { electronStub } = await import("./parityElectronMock");
  return electronStub(mkdtempSync(join(tmpdir(), "nomi-ref-identity-")));
});

const available = vi.hoisted(() => ({
  models: [] as ReturnType<typeof import("../catalog/catalogStore").listModelCatalogModels>,
  vendors: [] as ReturnType<typeof import("../catalog/catalogStore").listModelCatalogVendors>,
}));

vi.mock("../../src/workbench/api/modelCatalogApi", async (original) => ({
  ...(await original<typeof import("../../src/workbench/api/modelCatalogApi")>()),
  listWorkbenchModelCatalogModels: async ({ kind, vendorKey }: Parameters<typeof import("../../src/workbench/api/modelCatalogApi").listWorkbenchModelCatalogModels>[0] = {}) => available.models.filter(
    model => (!kind || model.kind === kind) && (!vendorKey || model.vendorKey === vendorKey),
  ),
  listWorkbenchModelCatalogVendors: async () => available.vendors,
}));

const project: ProjectBinding = { projectId: "identity-fixture", immutableProjectUuid: "identity-fixture-uuid", projectGeneration: 1 };
const models = { modelKey: "seedream-5-5", modelVendor: "apimart" };
const origin = "https://assets.example.com/test/";
const media = ["a", "b"].map((name, index) => ({
  id: name,
  original: origin + name + "-source.png",
  thumbnail: origin + name + "-thumb.jpeg",
  originalBytes: [index, 1, 2, 3],
  previewBytes: [index, 1],
}));
const localMedia = media.map(item => ({
  id: "receipt-" + item.id,
  url: "nomi-local://asset/identity-fixture/assets/" + item.id + "-source.png",
  preview: "nomi-local://asset/identity-fixture/assets/" + item.id + ".preview.jpg",
}));
const bytesByUrl = new Map(media.flatMap(item => [
  [item.original, item.originalBytes] as const,
  [item.thumbnail, item.previewBytes] as const,
]));

let catalog: ReturnType<typeof readCatalog>;
let world: World;
let leaveWorld: () => void;
beforeAll(() => {
  const now = new Date().toISOString();
  world = buildWorld({ projects: [], encryptedApiKeys: { apimart: makeApiKeyRecordFromPlain("sk-parity-apimart", "apimart", true, now, now) } });
  leaveWorld = world.activate();
  catalog = readCatalog();
  available.models = listModelCatalogModels();
  available.vendors = listModelCatalogVendors();
});

afterAll(() => {
  leaveWorld?.();
  world?.cleanup();
});

function restoreOldCanvas(withEdges: boolean, reopened: boolean, alreadyLocal = false) {
  const sourceAt = (index: number) => alreadyLocal ? localMedia[index].url : media[index].original;
  const previewAt = (index: number) => alreadyLocal ? localMedia[index].preview : media[index].thumbnail;
  const inputs = media.map((item, index): GenerationCanvasNode => ({
    ...createGenerationNode({ id: item.id, kind: index === 0 ? "character" : "scene", prompt: "Fixture card" }),
    status: "success",
    result: { id: "result-" + item.id, assetId: "asset-" + item.id, type: "image", url: sourceAt(index), thumbnailUrl: previewAt(index), createdAt: 1,
      ...(alreadyLocal ? { providerUrl: item.original, previewState: "ready" } : {}) },
  })).map(input => ({ ...input, history: [input.result!] }));
  const node = createGenerationNode({
    id: "shot", kind: "image",
    prompt: media.map((_, index) => encodeMention(previewAt(index))).reverse().join(" then "),
  });
  node.meta = {
    ...models, vendor: "apimart", archetype: { id: "seedream-5-5", modeId: "edit" }, size: "16:9",
    resolution: "2K", output_format: "png", background: "auto", watermark: false, nsfw_check: false,
    referenceImageUrls: media.map((_, index) => previewAt(index)),
  };
  const edges: GenerationCanvasEdge[] = withEdges
    ? inputs.map((input, order) => ({ id: "edge-" + input.id, source: input.id, target: node.id, mode: "character_ref", order }))
    : [];
  const snapshot = readCurrentWorkbenchProjectPayload();
  const payload = {
    ...snapshot,
    generationCanvas: { nodes: [...inputs, node], edges, groups: [], selectedNodeIds: [] },
  };
  const saved = { version: 1 as const, id: project.projectId, name: "Legacy fixture", createdAt: 1, updatedAt: 1, payload };
  const opened = reopened ? migrateProjectV51ToV60(saved).record : saved;
  if (reopened) expect(opened.payload.generationCanvas.edges).toHaveLength(2);
  restoreWorkbenchProjectPayload(structuredClone(opened.payload), project.projectId);
  const graph = useGenerationCanvasStore.getState();
  return { snapshot, node: graph.nodes.find(value => value.id === node.id)!, graph: { edges: graph.edges, nodes: graph.nodes } };
}

it.each([
  { name: "a restored shot has the originals both as edges and as saved preview references", withEdges: true, reopened: false },
  { name: "a restored copy has only saved preview references", withEdges: false, reopened: false },
  { name: "opening a legacy copy migrates the reference edges and retains both prompt positions", withEdges: false, reopened: true },
])("$name", async ({ withEdges, reopened }) => {
  const { snapshot, node, graph } = restoreOldCanvas(withEdges, reopened);
  const capture = installFetchCapture();
  try {
    const task = catalogTaskOf(node, { ...graph, projectTarget: project });
    const single = await prepareCatalogTaskRequest(task.node, task.options);
    const batch = await approveCanvasRequests({
      plan: { waves: [[node.id]], edgesUsed: [] }, graph, projectTarget: project,
    });
    expect([...batch.unsendable.values()].map(error => error.message)).toEqual([]);
    const priced = priceRequest(node, graph);
    expect(priced).not.toBeNull();
    const shown = resolveReferencePlacement(node, graph.nodes, graph.edges).slots.find(slot => slot.slotKind === "image_ref");
    expect.soft(shown?.fills).toHaveLength(2);
    const approved = batch.shots[0].approved;
    expect(matchApprovedRequest(approved, single.request)).toEqual({ request: 0, values: {} });
    const changedGraph = { ...graph, nodes: graph.nodes.map(source => source.id === "a" && source.result
      ? { ...source, result: { ...source.result, url: origin + "different-original.png" } }
      : source) };
    const changed = catalogTaskOf(node, { ...changedGraph, projectTarget: project });
    const differentOriginal = await prepareCatalogTaskRequest(changed.node, changed.options);
    expect(sameApprovableRequest(approved.requests[0], differentOriginal.request)).toBe(false);
    const changedQuote = priceRequest(node, changedGraph);
    expect(changedQuote).not.toBeNull();
    expect(quoteFinalRequest(changedQuote!, catalog)).toMatchObject({ kind: "estimate", credits: expect.closeTo(0.408) });
    expect(stillAsShown({ rowId: node.id, request: priced }, { rowId: node.id, request: changedQuote })).toBe(false);
    const matched = matchApprovedRequest(approved, differentOriginal.request);
    expect(matched).toEqual({ request: 0, values: {} });
    expect(withAwaitedFilled(approved.requests[matched!.request], matched!.values).extras?.referenceImages)
      .toEqual(media.map(item => item.original));
    for (const { request, dispatch, route } of [
      { request: single.request, dispatch: driveEngineA, route: "single" },
      { request: approved.requests[0], dispatch: driveEngineCanvasRun, route: "approved batch" },
    ]) {
      const record = await dispatch(capture, { vendorKey: single.vendor, ...request, extras: request.extras ?? {} });
      expect(capture.calls, route).toHaveLength(1);
      const body = record.request?.body as { image_urls: string[]; prompt: string } | undefined;
      expect.soft(body?.image_urls, route).toEqual(media.map(item => item.original));
      expect.soft(body?.image_urls.map(url => bytesByUrl.get(url)), route).toEqual(media.map(item => item.originalBytes));
      expect.soft(body?.prompt, route).toBe("@image2 then @image1");
      const quoted = quoteFinalRequest({ vendorKey: single.vendor, request }, catalog);
      const canvasPrice = quoteFinalRequest(priced!, catalog);
      expect.soft(quoted).toMatchObject({ kind: "estimate", credits: expect.closeTo(0.408) });
      expect.soft(canvasPrice).toMatchObject({ kind: "estimate", credits: expect.closeTo(0.408) });
    }
    expect(useGenerationCanvasStore.getState().nodes.find(value => value.id === node.id)?.meta?.referenceImageUrls)
      .toEqual(reopened ? undefined : media.map(item => item.thumbnail));
  } finally {
    capture.restore();
    restoreWorkbenchProjectPayload(snapshot, project.projectId);
  }
});

it("only accepts an asset identity at the original lookup", () => {
  expectTypeOf<string>().not.toExtend<ReferenceAssetId>();
});

function seedanceTarget(modeId: string, prompt: string) {
  const node = createGenerationNode({ id: "video-shot", kind: "video", prompt });
  node.meta = {
    modelKey: "doubao-seedance-2.5", modelVendor: "apimart", vendor: "apimart",
    archetype: { id: "seedance-2.5-apimart", modeId }, modeChosenBy: "human", duration: 5,
  };
  return node;
}

it("keeps two explicitly connected frame roles when both select the same asset", async () => {
  const node = seedanceTarget("firstlast", "Keep the two frame roles.");
  const [mediaA] = media;
  const source = createGenerationNode({ id: "original-card", kind: "image" });
  source.result = { type: "image", id: "original", assetId: "frame-asset", url: mediaA.original, thumbnailUrl: mediaA.thumbnail, createdAt: 1 };
  const copy = createGenerationNode({ id: "copy-card", kind: "image" });
  copy.result = { type: "image", id: "old-copy", assetId: "frame-asset", thumbnailUrl: mediaA.thumbnail, createdAt: 1 };
  const edges: GenerationCanvasEdge[] = [
    { id: "first", source: source.id, target: node.id, mode: "first_frame", order: 0 },
    { id: "last", source: copy.id, target: node.id, mode: "last_frame", order: 1 },
  ];
  const graph = { nodes: [node, source, copy], edges };
  const capture = installFetchCapture();
  try {
    const task = catalogTaskOf(node, { ...graph, projectTarget: project });
    const { vendor, request } = await prepareCatalogTaskRequest(task.node, task.options);
    const result = await driveEngineA(capture, { vendorKey: vendor, ...request, extras: request.extras ?? {} });
    expect(result.failure).toBeUndefined();
    expect(result.request?.body).toMatchObject({ image_with_roles: [
      { url: mediaA.original, role: "first_frame" },
      { url: mediaA.original, role: "last_frame" },
    ] });
    expect(result.request?.body).not.toHaveProperty("image_urls");
  } finally { capture.restore(); }
});

it("counts one source clip in an omni request with a saved provider alias and a live connection", async () => {
  const video = origin + "source.mp4";
  const alias = origin + "provider-copy.mp4";
  const card = createGenerationNode({ id: "video-source", kind: "asset" });
  card.result = { type: "video", id: "video-result", assetId: "video-asset", url: video, providerUrl: alias, createdAt: 1 };
  const node = seedanceTarget("omni", "Follow " + encodeMention(alias));
  node.meta = { ...node.meta, referenceVideoUrls: [alias] };
  const edges: GenerationCanvasEdge[] = [{ id: "source", source: card.id, target: node.id, mode: "reference", order: 0 }];
  const graph = { nodes: [node, card], edges };
  const capture = installFetchCapture();
  try {
    const task = catalogTaskOf(node, { ...graph, projectTarget: project });
    const { vendor, request } = await prepareCatalogTaskRequest(task.node, task.options);
    const result = await driveEngineA(capture, { vendorKey: vendor, ...request, extras: request.extras ?? {} });
    expect(result.failure).toBeUndefined();
    expect(result.request?.body).toMatchObject({ video_urls: [video], prompt: "Follow @video1" });
  } finally { capture.restore(); }
});

it("refreshes a copy's reference view when a disconnected source original becomes available", () => {
  const asset = media[0];
  const node = createGenerationNode({ id: "old-copy", kind: "image", prompt: "Fixture" });
  node.meta = { ...models, referenceImageUrls: [asset.thumbnail] };
  const edges: GenerationCanvasEdge[] = [];
  const select = createComposerGraphSelector(node.id);
  const before = select({ nodes: [node], edges });
  const source = createGenerationNode({ id: "restored-source", kind: "image", prompt: "Fixture source" });
  source.result = { id: "found", assetId: "restored-asset", type: "image", url: asset.original, thumbnailUrl: asset.thumbnail, createdAt: 1 };
  const after = select({ nodes: [node, source], edges });
  expect(after).not.toBe(before);
  expect(after.nodes).toContain(source);
});

it("shows, quotes and sends one picture for cards that only share its web address, keeping both lines", async () => {
  const node = createGenerationNode({ id: "shot", kind: "image", prompt: "Use both cards." });
  node.meta = { ...models, vendor: "apimart", archetype: { id: "seedream-5-5", modeId: "edit" } };
  const sharedAddress = media[0].original;
  const cards = media.map(item => {
    const card = createGenerationNode({ id: item.id, kind: "character", prompt: "Card" });
    card.result = { type: "image", id: item.id, assetId: "asset-" + item.id, url: sharedAddress, thumbnailUrl: item.thumbnail, createdAt: 1 };
    return card;
  });
  node.prompt = media.map(item => encodeMention(item.thumbnail)).join(" then ");
  const edges: GenerationCanvasEdge[] = cards.map((card, order) => ({
    id: "edge-" + card.id, source: card.id, target: node.id, mode: "character_ref", order,
  }));
  const graph = { nodes: [...cards, node], edges };
  expect(resolveReferencePlacement(node, graph.nodes, graph.edges).slots.find(slot => slot.slotKind === "image_ref")?.fills).toHaveLength(1);
  expect(priceRequest(node, graph)?.request.extras?.referenceImages).toEqual([sharedAddress]);
  const capture = installFetchCapture();
  try {
    const task = catalogTaskOf(node, { ...graph, projectTarget: project });
    const { vendor, request } = await prepareCatalogTaskRequest(task.node, task.options);
    const result = await driveEngineA(capture, { vendorKey: vendor, ...request, extras: request.extras ?? {} });
    expect(result.failure).toBeUndefined();
    expect(result.request?.body).toMatchObject({ image_urls: [sharedAddress], prompt: "@image1 then @image1" });
  } finally { capture.restore(); }
});

it("keeps a picture in every position he placed it in: first and last frame, and A/B/A", () => {
  const web = media[0].original;
  const card = (id: string, url: string, meta: Record<string, unknown> = {}) => {
    const next = createGenerationNode({ id, kind: "image", prompt: "Card" });
    next.meta = meta;
    next.result = { type: "image", id, assetId: "asset-" + id, url, createdAt: 1 };
    return next;
  };
  const line = (source: GenerationCanvasNode, target: GenerationCanvasNode, order: number, mode: GenerationCanvasEdge["mode"]) =>
    ({ id: "edge-" + source.id, source: source.id, target: target.id, order, mode });
  const video = seedanceTarget("firstlast", "Go.");
  const ends = [card("first", web), card("last", web)];
  const endsGraph = { nodes: [...ends, video], edges: [line(ends[0], video, 0, "first_frame"), line(ends[1], video, 1, "last_frame")] };
  const sent = buildCatalogTaskRequest(video, { references: resolveGenerationReferences(video, endsGraph), referenceContext: endsGraph }).request.extras;
  expect([sent?.firstFrameUrl, sent?.lastFrameUrl]).toEqual([web, web]);

  const frames = [web, media[1].original, web].map((url, index) =>
    card("f" + index, url, { storyboardFrameId: "f" + index, storyboardDesignId: "d", shotId: "s" }));
  const shot = createGenerationNode({ id: "sequence", kind: "image", prompt: "Go." });
  shot.meta = { ...models, vendor: "apimart", archetype: { id: "seedream-5-5", modeId: "edit" },
    storyboardFrameOrder: ["f0", "f1", "f2"], storyboardDesignId: "d", shotId: "s" };
  const fills = resolveReferencePlacement(shot, [...frames, shot], frames.map((frame, order) => line(frame, shot, order, "reference")))
    .slots.find(slot => slot.slotKind === "image_ref")?.fills;
  expect(fills?.map(fill => fill.url)).toEqual([web, media[1].original, web]);
});

// 只有网址的卡并成一张以外，两种不能认错的：本机文件认来源网址（发有文件的那份）、两份不同的本机文件不并。
it.each([
  "one card with the local file and one with only its web address",
  "two different local files from one web address",
])("keeps the right pictures for %s", label => {
  const web = media[0].original;
  const local = (name: string) => "nomi-local://asset/identity-fixture/" + name + ".png";
  const results = label.startsWith("one") ? [{ url: web }, { url: local("a"), providerUrl: web }]
    : [{ url: local("a"), providerUrl: web }, { url: local("b"), providerUrl: web }];
  const cards = results.map((result, index) => {
    const card = createGenerationNode({ id: "card" + index, kind: "image", prompt: "Card" });
    card.result = { type: "image", id: "r" + index, assetId: "asset" + index, ...result, createdAt: 1 };
    return card;
  });
  const node = createGenerationNode({ id: "shot", kind: "image", prompt: "Go." });
  node.meta = { ...models, vendor: "apimart", archetype: { id: "seedream-5-5", modeId: "edit" } };
  const edges: GenerationCanvasEdge[] = cards.map((card, order) => ({
    id: "edge" + order, source: card.id, target: node.id, order, mode: "character_ref",
  }));
  const graph = { nodes: [...cards, node], edges };
  const placement = resolveReferencePlacement(node, graph.nodes, graph.edges);
  const shown = placement.slots.flatMap(slot => slot.fills.map(fill => fill.url));
  const sent = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, graph), referenceContext: graph }).request.extras;
  const sentUrls = sent?.referenceImages;
  expect({ shown: shown.length, sentUrls, notSent: referenceSendTally(node, placement, referenceConnections(node, graph.nodes, graph.edges),
    undefined, canvasReferenceAssets(graph.nodes).identify).notSent.image }).toEqual({
    shown: label.startsWith("one") ? 1 : 2,
    sentUrls: label.startsWith("one") ? [local("a")] : [local("a"), local("b")],
    notSent: 0,
  });
});

it("compiles repeated assistant references as one asset before the provider request is approved", async () => {
  const refs = media.map(item => ({
    assetId: "asset-" + item.id, contentHash: item.id.repeat(64), version: 1, kind: "image" as const, role: "reference" as const,
  }));
  const capture = installFetchCapture();
  try {
    const result = await driveEngineB(capture, {
      vendorKey: "apimart", modelId: "doubao-seedance-2.5", mode: "image_to_video", modeId: "omni",
      prompt: media.map(item => encodeMention(item.original)).join(" then "),
      parameters: {},
      references: [refs[0], refs[0], refs[1]],
      referenceUrls: Object.fromEntries(refs.map((ref, i) => [spendReferenceKey(ref), media[i].original])),
    });
    expect(result.failure).toBeUndefined();
    expect(result.request?.body).toMatchObject({ image_urls: media.map(item => item.original), prompt: "@image1 then @image2" });
  } finally { capture.restore(); }
});

it("keeps the lines from a card and from its copy through reopenings, quoting and sending one picture until the copy changes", () => {
  const picture = (index: number) => ({ id: "result-" + media[index].id, assetId: "asset-" + media[index].id, type: "image" as const, url: localMedia[index].url, createdAt: 1 });
  const card = (id: string, index: number): GenerationCanvasNode => ({
    ...createGenerationNode({ id, kind: "character", prompt: "Fixture card" }), status: "success", result: picture(index), history: [picture(index)],
  });
  const shot = createGenerationNode({ id: "shot", kind: "image", prompt: "Fixture shot" });
  shot.meta = { ...models, vendor: "apimart", archetype: { id: "seedream-5-5", modeId: "edit" }, size: "16:9", resolution: "2K" };
  const edges: GenerationCanvasEdge[] = ["a", "a-copy"].map((source, order) => ({ id: "edge-" + source, source, target: shot.id, mode: "character_ref", order }));
  const snapshot = readCurrentWorkbenchProjectPayload();
  const reopenThreeTimes = (nodes: GenerationCanvasNode[]) => {
    let payload = { ...snapshot, generationCanvas: { nodes, edges, groups: [], selectedNodeIds: [] as string[] } };
    for (let times = 0; times < 3; times += 1) {
      payload = migrateProjectV51ToV60({ version: 1, id: project.projectId, name: "Fixture", createdAt: 1, updatedAt: 1, payload }).record.payload as typeof payload;
    }
    restoreWorkbenchProjectPayload(structuredClone(payload), project.projectId);
    const graph = useGenerationCanvasStore.getState();
    const node = graph.nodes.find(value => value.id === shot.id)!;
    return {
      lines: graph.edges.map(edge => edge.source),
      quoted: priceRequest(node, graph)?.request.extras?.referenceImages,
      sent: buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, graph), referenceContext: graph }).request.extras?.referenceImages,
    };
  };
  try {
    expect(reopenThreeTimes([card("a", 0), card("a-copy", 0), shot]))
      .toEqual({ lines: ["a", "a-copy"], quoted: [localMedia[0].url], sent: [localMedia[0].url] });
    const both = localMedia.map(item => item.url);
    expect(reopenThreeTimes([card("a", 0), card("a-copy", 1), shot])).toEqual({ lines: ["a", "a-copy"], quoted: both, sent: both });
  } finally {
    restoreWorkbenchProjectPayload(snapshot, project.projectId);
  }
});

it.each(["already local", "remote-to-local"] as const)("keeps a saved preview mention through a %s opening", state => {
  const { snapshot, node, graph } = restoreOldCanvas(false, true, state === "already local");
  try {
    const nodes = graph.nodes.map(source => {
      const at = media.findIndex(item => item.id === source.id);
      if (state === "already local" || at < 0 || !source.result) return source;
      const receipt = {
        id: localMedia[at].id, name: media[at].id + ".png", projectId: project.projectId,
        userId: "fixture-user", createdAt: new Date(1).toISOString(), updatedAt: new Date(1).toISOString(),
        data: { url: localMedia[at].url, previewState: "source" },
      };
      return {
        ...source,
        result: relocalizedResult(source.result, receipt) ?? source.result,
        history: source.history?.map(result => relocalizedResult(result, receipt) ?? result),
      };
    });
    const ready = { ...graph, nodes };
    const references = resolveGenerationReferences(node, ready);
    const request = buildCatalogTaskRequest(node, { references, referenceContext: ready }).request;
    expect(request.prompt).toBe("@image2 then @image1");
    expect(request.extras?.referenceImages).toEqual(localMedia.map(item => item.url));
  } finally {
    restoreWorkbenchProjectPayload(snapshot, project.projectId);
  }
});

it("preserves each indexed old keyframe position after resolving two addresses for the same asset", () => {
  const { snapshot, node, graph } = restoreOldCanvas(false, false);
  try {
    const target = { ...node, prompt: "Loop back to the first frame", meta: {
      ...node.meta, shotId: "loop-fixture", storyboardFrameOrder: [0, 1, 2],
      referenceImageUrls: [media[0].thumbnail, media[1].original, media[0].original],
    } };
    const canvas = { ...graph, groups: [], selectedNodeIds: [], nodes: graph.nodes.map(item => item.id === target.id ? target : item) };
    const opened = migrateProjectV51ToV60({
      version: 1, id: project.projectId, name: "Indexed fixture", createdAt: 1, updatedAt: 1,
      payload: { ...snapshot, generationCanvas: canvas },
    });
    const ready = opened.record.payload.generationCanvas;
    expect(ready.edges).toHaveLength(0);
    const expected = [media[0].original, media[1].original, media[0].original];
    const shown = resolveReferencePlacement(target, ready.nodes, ready.edges).slots.find(slot => slot.slotKind === "image_ref");
    expect(shown?.fills.map(fill => fill.position)).toEqual([0, 1, 2]);
    const request = buildCatalogTaskRequest(target, {
      references: resolveGenerationReferences(target, ready), referenceContext: ready,
    }).request;
    expect(request.extras?.referenceImages).toEqual(expected);
    expect(request.extras?.archetypeInput).toMatchObject({ image_urls: expected });
  } finally {
    restoreWorkbenchProjectPayload(snapshot, project.projectId);
  }
});

it.each([false, true])("does not block a full-size address two cards share, with an upload entry set to %s", hasUpload => {
  const { snapshot, node, graph } = restoreOldCanvas(true, false);
  try {
    const address = media[0].original;
    const target = { ...node, prompt: "Select " + encodeMention(address), meta: {
      ...node.meta, referenceImageUrls: hasUpload ? [address] : [],
    } };
    const sources = graph.nodes.map(source => source.id === media[1].id && source.result
      ? { ...source, result: { ...source.result, url: address } } : source);
    const ready = { ...graph, nodes: sources };
    const request = buildCatalogTaskRequest(target, {
      references: resolveGenerationReferences(target, ready), referenceContext: ready,
    }).request;
    const shown = resolveReferencePlacement(target, ready.nodes, ready.edges).slots.find(slot => slot.slotKind === "image_ref")?.fills;
    expect(request.extras?.referenceImages).toEqual(shown?.map(fill => fill.url));
    expect(shown).toHaveLength(1);
    expect(request.prompt).toBe("Select @image1");
  } finally {
    restoreWorkbenchProjectPayload(snapshot, project.projectId);
  }
});

it("erases a mention of a picture that is not sent, and sends a web picture listed with its small copy once", () => {
  const snapshot = readCurrentWorkbenchProjectPayload();
  const full = "https://assets.example.com/p/hero.png";
  const small = "https://assets.example.com/p/hero.preview.jpg";
  const shot = createGenerationNode({ id: "shot", kind: "image",
    prompt: [small, "https://assets.example.com/p/removed.png"].map(encodeMention).join(" then ") });
  shot.meta = { ...models, vendor: "apimart", archetype: { id: "seedream-5-5", modeId: "edit" }, size: "16:9", resolution: "2K",
    referenceImageUrls: [small, full] };
  const graph = { nodes: [shot], edges: [] };
  try {
    restoreWorkbenchProjectPayload({ ...snapshot, generationCanvas: { ...graph, groups: [], selectedNodeIds: [] } }, project.projectId);
    const request = buildCatalogTaskRequest(shot, { references: resolveGenerationReferences(shot, graph), referenceContext: graph }).request;
    expect({
      shown: resolveReferencePlacement(shot, graph.nodes, graph.edges).slots.find(slot => slot.slotKind === "image_ref")?.fills.map(fill => fill.url),
      quoted: priceRequest(shot, graph)?.request.extras?.referenceImages,
      sent: request.extras?.referenceImages,
      words: request.prompt,
    }).toEqual({ shown: [full], quoted: [full], sent: [full], words: "@image1 then" });
  } finally {
    restoreWorkbenchProjectPayload(snapshot, project.projectId);
  }
});

it("keeps same-session copy mentions with no migration or restored edges", () => {
  const { snapshot, node, graph } = restoreOldCanvas(false, false);
  try {
    const next = graph.nodes.map(source => {
      const at = media.findIndex(item => item.id === source.id);
      if (at < 0 || !source.result) return source;
      const result = relocalizedResult(source.result, {
        id: localMedia[at].id, name: media[at].id + ".png", projectId: project.projectId,
        userId: "fixture-user", createdAt: new Date(1).toISOString(), updatedAt: new Date(1).toISOString(),
        data: { url: localMedia[at].url, previewState: "source" },
      });
      return result ? { ...source, result, history: [result] } : source;
    });
    const ready = { ...graph, nodes: next };
    const request = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, ready), referenceContext: ready }).request;
    expect(request.prompt).toBe("@image2 then @image1");
    expect(request.extras?.referenceImages).toEqual(localMedia.map(item => item.url));
  } finally {
    restoreWorkbenchProjectPayload(snapshot, project.projectId);
  }
});

