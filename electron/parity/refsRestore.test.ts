import { afterAll, beforeAll, expect, expectTypeOf, it, vi } from "vitest";
import { createGenerationNode } from "../../src/workbench/generationCanvas/model/graphOps";
import type { GenerationCanvasEdge, GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { approveCanvasRequests } from "../../src/workbench/generationCanvas/runner/approvedCanvasRequest";
import { resolveReferencePlacement } from "../../src/workbench/generationCanvas/runner/referenceSlots";
import { catalogTaskOf } from "../../src/workbench/generationCanvas/runner/canvasNodeTask";
import { prepareCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { stillAsShown } from "../../src/workbench/generationCanvas/spend/shownQuote";
import { priceRequest } from "../../src/workbench/generationCanvas/spend/useNodePricePreview";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { readCurrentWorkbenchProjectPayload, restoreWorkbenchProjectPayload } from "../../src/workbench/project/workbenchProjectSession";
import { encodeMention } from "../../src/workbench/assets/promptMentions";
import { createComposerGraphSelector } from "../../src/workbench/generationCanvas/nodes/composerGraphSnapshot";
import type { ReferenceAssetId } from "../shared/canvas/canvasReferenceUrl";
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

function restoreOldCanvas(withEdges: boolean, reopened: boolean) {
  const inputs = media.map((item, index): GenerationCanvasNode => ({
    ...createGenerationNode({ id: item.id, kind: index === 0 ? "character" : "scene", prompt: "Fixture card" }),
    status: "success",
    result: { id: "result-" + item.id, assetId: "asset-" + item.id, type: "image", url: item.original, thumbnailUrl: item.thumbnail, createdAt: 1 },
  }));
  const node = createGenerationNode({
    id: "shot", kind: "image",
    prompt: media.slice().reverse().map(item => encodeMention(item.thumbnail)).join(" then "),
  });
  node.meta = {
    ...models, vendor: "apimart", archetype: { id: "seedream-5-5", modeId: "edit" }, size: "16:9",
    resolution: "2K", output_format: "png", background: "auto", watermark: false, nsfw_check: false,
    referenceImageUrls: media.map(item => item.thumbnail),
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

it("keeps distinct canvas asset IDs even when the provider address is shared", async () => {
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
  expect(resolveReferencePlacement(node, graph.nodes, graph.edges).slots.find(slot => slot.slotKind === "image_ref")?.fills).toHaveLength(2);
  const capture = installFetchCapture();
  try {
    const task = catalogTaskOf(node, { ...graph, projectTarget: project });
    const { vendor, request } = await prepareCatalogTaskRequest(task.node, task.options);
    const result = await driveEngineA(capture, { vendorKey: vendor, ...request, extras: request.extras ?? {} });
    expect(result.failure).toBeUndefined();
    expect(result.request?.body).toMatchObject({ image_urls: [sharedAddress, sharedAddress], prompt: "@image1 then @image2" });
  } finally { capture.restore(); }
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
