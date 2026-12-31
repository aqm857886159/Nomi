/**
 * 一个镜头放上画布时记什么，只写一次：落卡以后画布上那张卡露面，记的东西一个字都不变。
 *
 * 落卡和画布补写各写各的时，补写多记的那一点（哪一档、自接模型的能力说明、参考图声明）会被
 * 「看过价以后改了花钱的东西」当成真改动，同意一次又弹一张问同一件事。目录里逐个模型跑，外加本机 ComfyUI
 * 和一个用户自己接的模型。出网全截住，不花钱。
 */
import React from "react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rootDir = await vi.hoisted(async () => {
  const { makeTempDir } = await import("../../scripts/_test-temp.mjs");
  return makeTempDir("nomi-landed-card-");
});
vi.mock("electron", async () => {
  const { electronStub } = await import("./parityElectronMock");
  return electronStub(rootDir);
});
vi.mock("../capabilityCore/rendererBridge", () => ({
  requestRendererDecision: async () => ({ confirmed: true }),
  requestRenderer: async (operation: string) => { throw new Error(`no renderer bridge: ${operation}`); },
}));
const catalogRows = vi.hoisted(() => ({ models: [] as Array<{ kind: string }>, vendors: [] as unknown[] }));
vi.mock("../../src/workbench/api/modelCatalogApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/api/modelCatalogApi")>()),
  listWorkbenchModelCatalogModels: async ({ kind }: { kind?: string } = {}) => catalogRows.models.filter((model) => !kind || model.kind === kind),
  listWorkbenchModelCatalogVendors: async () => catalogRows.vendors,
  listWorkbenchModelCatalogMappings: async () => [],
  getWorkbenchAgentModelSnapshot: async () => ({ revision: 1, entries: readLaneAvailableModels() }),
  getWorkbenchModelCatalogHealth: async () => ({ ok: true, counts: {}, byKind: [], issues: [] }),
}));
vi.mock("../../src/workbench/api/taskApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/api/taskApi")>()),
  canvasOpenRuns: async () => [],
}));
// 只把要真 DOM 的展示叶子换掉；生成框、参数控件、挂载时那几笔写都是现役代码。
vi.mock("../../src/workbench/common/useNomiRichTextEditor", () => ({ useNomiTiptapEditor: () => null }));
const translation = vi.hoisted(() => ({ t: (key: string) => key, i18n: { language: "zh-CN", resolvedLanguage: "zh-CN" } }));
vi.mock("react-i18next", async () => ({
  ...(await vi.importActual<typeof import("react-i18next")>("react-i18next")),
  useTranslation: () => translation,
}));
vi.mock("../../src/workbench/generationCanvas/reactFlow/canvasViewportScale", () => ({ useCanvasLiveZoom: () => 1 }));
vi.mock("../../src/workbench/generationCanvas/nodes/InlineParameterBar", () => ({ default: () => null }));
vi.mock("../../src/workbench/assets/AssetReference", () => ({ default: () => null }));
vi.mock("../../src/workbench/generationCanvas/nodes/NodeEffectRecommendations", () => ({ NodeEffectRecommendations: () => null }));
vi.mock("../../src/design/tooltip", () => {
  const pass = ({ children }: { children?: unknown }) => children ?? null;
  return { Tooltip: pass, TooltipContent: () => null, TooltipProvider: pass, TooltipTrigger: pass };
});

import { buildWorld } from "../../tests/world";
import { readLaneAvailableModels } from "../agentLane/laneDesktopAvailableModels";
import { BUILTIN_VENDOR_SEEDS } from "../catalog/builtinVendorSeeds";
import { listModelCatalogModels, listModelCatalogVendors } from "../catalog/catalogStore";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { notifyModelOptionsRefresh, preloadModelOptions } from "../../src/config/modelCatalogCache";
import { createReactTestRenderer } from "../../src/workbench/ai/v4/testReactRenderer";
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from "../../src/workbench/project/projectSessionTestHarness";
import { resetClientIdRegistry } from "../../src/workbench/generationCanvas/agent/clientIdRegistry";
import type { PlanShot, StoryboardPlan } from "../../src/workbench/generationCanvas/agent/storyboardPlan";
import { composerWindow } from "../../src/workbench/generationCanvas/nodes/composerBridgeTestUtils";
import NodeGenerationComposer from "../../src/workbench/generationCanvas/nodes/NodeGenerationComposer";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { selectCanvasNodeById } from "../../src/workbench/generationCanvas/store/canvasNodeGenerationIndex";
import { materializeShotRow, type RowActionContext } from "../../src/workbench/creation/storyboard/exec/storyboardRowActions";
import { driveEngineA, installFetchCapture } from "./generationParityTestUtils";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import { readCatalog } from "../catalog/catalogStore";
import { EVERY_VARIANT, resolveArchetypeVariant } from "../shared/modelArchetypes";
import type { ModelOption } from "../../src/config/models";
import { composerHeadlineSummary } from "../../src/workbench/generationCanvas/nodes/composerHeadlineSummary";
import { resolveArchetypeForOption, resolveRenderedControls } from "../../src/workbench/generationCanvas/nodes/nodeModelArchetype";
import { buildCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { resolveGenerationReferences } from "../../src/workbench/generationCanvas/runner/generationReferenceResolver";
import { nodeMadeWith } from "../../src/workbench/generationCanvas/spend/nodeMadeWith";
import { priceRequest } from "../../src/workbench/generationCanvas/spend/useNodePricePreview";
import { deriveStoryboardRowRuntimes } from "../../src/workbench/creation/storyboard/exec/storyboardRowStatus";
import { nodePointerSummaryFacts } from "../../src/workbench/ai/pointer/nodePointerFace";
import { selectFilmOffer } from "../../src/workbench/ai/v4/remakeSpendCard";

const NOW = "2026-12-31T00:00:00.000Z";
const text = { id: "text", intent: "text", vendorTerm: "Text to video", hint: "", promptRequired: true, transportTaskKind: "text_to_video", slots: [], params: [] };
const world = buildWorld({
  rootDir,
  projects: [],
  catalog: {
    vendors: [
      ...["dreamina", "volcengine_speech", "comfyui-local", "codex-local"].map((key) => ({ key, enabled: true })),
      { key: "my-relay", name: "My relay", enabled: true, authType: "bearer", baseUrlHint: "https://relay.example.com" },
    ],
    models: [
      { vendorKey: "my-relay", modelKey: "my-video-v1", labelZh: "自己接的视频", kind: "video", enabled: true, selectable: true,
        meta: { customCapabilityContract: { version: 1, kind: "video", defaultModeId: "text", transportTaskKind: "text_to_video", modes: [text] } } },
    ],
  },
  encryptedApiKeys: Object.fromEntries([...BUILTIN_VENDOR_SEEDS.map(({ key }) => key), "my-relay"].map((key) =>
    [key, { ...makeApiKeyRecordFromPlain(`sk-parity-${key}`, key, true, NOW, NOW) }])),
});
const leaveWorld = world.activate();
catalogRows.models = listModelCatalogModels();
catalogRows.vendors = listModelCatalogVendors();

const rows = listModelCatalogModels()
  .filter((model) => model.published && (model.kind === "video" || model.kind === "image"))
  .map((model) => ({ modelKey: model.modelKey, vendorKey: model.vendorKey, kind: model.kind as "video" | "image" }));

const canvas = () => useGenerationCanvasStore.getState();
const nodeOf = (id: string) => canvas().nodes.find((node) => node.id === id)!;

function Host({ nodeId }: { nodeId: string }) {
  const node = useGenerationCanvasStore((state) => selectCanvasNodeById(state, nodeId));
  return node ? React.createElement(NodeGenerationComposer, { node, visualSize: { width: 340, height: 192 }, onFeedback: () => undefined }) : null;
}

async function settle(renderer: ReturnType<typeof createReactTestRenderer>): Promise<void> {
  for (let round = 0; round < 8; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    renderer.flushPassiveEffects();
  }
}

/** 把这一镜放上画布：和分镜页点「生成」走同一个函数。 */
async function land(row: (typeof rows)[number]): Promise<{ nodeId: string; option: ModelOption }> {
  const image = await preloadModelOptions("image", "any-published");
  const video = await preloadModelOptions("video", "any-published");
  // 画布那张卡认不出的模型什么都不补，绿了也不算数。
  const option = (row.kind === "video" ? video : image).find((item) => (item.modelKey ?? item.value) === row.modelKey && item.vendor === row.vendorKey);
  expect(option, "这个模型在画布的模型框里").toBeDefined();
  const shot: PlanShot = { index: 1, shotId: "shot-1", shotKind: row.kind, prompt: "雨夜的街口", durationSec: row.kind === "video" ? 5 : 0,
    anchorIds: [], modelKey: row.modelKey, modelVendor: row.vendorKey };
  const plan: StoryboardPlan = { title: "落卡", anchors: [], shots: [shot] };
  const context: RowActionContext = { documentId: "doc", designId: "design", plan, initiator: "user" };
  const [runtime] = deriveStoryboardRowRuntimes({ plan, designId: "design", nodes: [], imageModelOptions: image, videoModelOptions: video });
  // 落卡那一步自己把目录读进来，不靠别处先读过。
  notifyModelOptionsRefresh("all");
  return { nodeId: (await materializeShotRow(context, runtime.shot, runtime.mode)).shotNodeId, option: option! };
}

const capture = installFetchCapture();

/** 他看得见、会发出去、会被报价的四样。请求里那一格档位记录本身除外，它就是被比的那个差别。 */
async function seen(nodeId: string, option: ModelOption, kind: "video" | "image") {
  const { nodes, edges } = canvas();
  const node = nodeOf(nodeId);
  const graph = { nodes, edges };
  let sent: unknown;
  let request: unknown;
  try {
    const built = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, graph) });
    request = structuredClone(built.request);
    delete (request as { extras?: { archetype?: { variantId?: string } } }).extras?.archetype?.variantId;
    const outcome = await driveEngineA(capture, { vendorKey: built.vendor, kind: built.request.kind, prompt: built.request.prompt,
      extras: { ...(built.request.extras as Record<string, unknown>), projectId: "project-landed", idempotencyKey: "k" } });
    sent = outcome.request ?? outcome.failure?.message;
  } catch (error) { sent = String(error); }
  const isImageLike = kind === "image";
  const controls = resolveRenderedControls(option, node.meta ?? {}, isImageLike, !isImageLike, { node, graph });
  return JSON.parse(JSON.stringify({
    request,
    sent,
    price: quoteFinalRequest(priceRequest(node, graph)!, readCatalog()),
    bar: { controls, headline: composerHeadlineSummary({ isImageLike, isVideoLike: !isImageLike, controls, meta: node.meta ?? {}, formatSeconds: (value) => `${value}s`, autoLabel: "auto", autoDurationLabel: "auto-duration" }) },
    confirm: await nodeMadeWith(node, graph),
  }).split(nodeId).join("NODE"));
}

/** 画布上这张卡露面：和他点开它是同一个生成框。 */
async function show(nodeId: string): Promise<void> {
  const renderer = createReactTestRenderer();
  try {
    canvas().selectNode(nodeId);
    renderer.render(React.createElement(Host, { nodeId }));
    await settle(renderer);
  } finally {
    renderer.close();
  }
}

describe("落卡一次写全：画布露面不再改记下的东西", () => {
  let session: ProjectSessionTestHarness;
  beforeEach(async () => {
    notifyModelOptionsRefresh("all");
    resetClientIdRegistry();
    canvas().restoreSnapshot({ nodes: [], edges: [], groups: [] });
    session = createProjectSessionTestHarness();
    await session.open("project-landed");
    vi.stubGlobal("window", composerWindow({}));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  });
  afterEach(() => { vi.unstubAllGlobals(); session.dispose(); });
  afterAll(() => { capture.restore(); leaveWorld(); world.cleanup(); });

  it.each(rows)("$vendorKey · $modelKey", async (row) => {
    const { nodeId: shotNodeId } = await land(row);
    const landed = structuredClone(nodeOf(shotNodeId).meta ?? {});

    await show(shotNodeId);
    expect(nodeOf(shotNodeId).meta).toEqual(landed);
  }, 60_000);

  // 存着的东西：这几份是改之前的版本实际写进项目里的记录（原样抄下来的）。
  const OWNED = { shotId: "shot-1", creationDocumentId: "doc", storyboardDesignId: "design", materializationOperationId: "storyboard:design" };
  const SEEDANCE = { ...OWNED, modelKey: "doubao-seedance-2.0", modelAlias: "doubao-seedance-2.0", modelLabel: "Seedance 2.0", modelVendor: "apimart", vendor: "apimart",
    materializationClientId: "video:shot-1", size: "16:9", resolution: "720p", duration: 5, generate_audio: true, referenceImageUrls: [] };
  const COMFY = { ...OWNED, modelKey: "comfyui-txt2img", modelAlias: "comfyui-txt2img", modelLabel: "本地 · 文生图", modelVendor: "comfyui-local", vendor: "comfyui-local",
    materializationClientId: "image:shot-1", imageDurationSec: 3 };
  const COMFY_FILLED = { ...COMFY, imageModel: "comfyui-txt2img", imageModelVendor: "comfyui-local", parameterReferenceSlots: { modelKey: "comfyui-txt2img", vendorKey: "comfyui-local", slots: [] } };

  it.each([
    ["老版本补过默认档的卡，一个字不改", "video", { ...SEEDANCE, archetype: { id: "seedance-2-apimart", modeId: "t2v", variantId: "fast" } }, undefined],
    ["老版本落下、从没在画布上露过面的卡，档位照旧空着", "video", { ...SEEDANCE, archetype: { id: "seedance-2-apimart", modeId: "t2v" } }, undefined],
    ["老版本落下、缺目录事实的卡，照旧补这一次", "image", COMFY, COMFY_FILLED],
  ] as const)("老项目 · %s", async (_name, kind, old, expected) => {
    await preloadModelOptions("image", "any-published");
    await preloadModelOptions("video", "any-published");
    canvas().restoreSnapshot({ nodes: [{ id: "old", kind, title: "老卡", prompt: "雨夜的街口", position: { x: 0, y: 0 }, meta: structuredClone(old) as Record<string, unknown> }], edges: [], groups: [] });
    await show("old");
    expect(nodeOf("old").meta).toEqual(expected ?? old);
  }, 60_000);

  it("老项目 · 没点过档、存着默认档出不了的清晰度：底栏、确认卡印的和真发出去的一致", async () => {
    await preloadModelOptions("image", "any-published");
    const video = await preloadModelOptions("video", "any-published");
    const option = video.find((item) => (item.modelKey ?? item.value) === "doubao-seedance-2.0" && item.vendor === "apimart")!;
    const meta = { ...SEEDANCE, resolution: "1080p", archetype: { id: "seedance-2-apimart", modeId: "t2v" } };
    canvas().restoreSnapshot({ nodes: [{ id: "old", kind: "video", title: "老卡", prompt: "雨夜的街口", position: { x: 0, y: 0 }, meta: structuredClone(meta) }], edges: [], groups: [] });
    await show("old");
    const card = await seen("old", option, "video");
    expect((card.sent as { body: Record<string, unknown> }).body).toMatchObject({ model: "seedance-2.0-fast", resolution: "720p" });
    // 「存的 → 真发的」：单印存的那个值会让他以为要出 1080p。
    expect(card.bar.headline).toContain("1080p → 720p");
    expect(card.confirm.params).toBe(card.bar.headline);
    // 聊天里的花钱卡、指向元素的摘要、重拍卡读的是这一份。
    expect(nodePointerSummaryFacts(nodeOf("old"), "").resolution).toBe("720p");
    expect(nodeOf("old").meta).toEqual(meta);
    // 重拍卡拿「拍那一条时发的」比「现在会发的」：同样发 720p 就不算换了。
    const taken = { ...nodeOf("old"), status: "success" as const, shotIndex: 1, meta: { ...meta, archetype: { id: "seedance-2-apimart", modeId: "t2v" }, learnedFrom: { tableNodeId: "table", rowIds: [] } },
      result: { id: "take", type: "video" as const, url: "nomi-local://take.mp4", createdAt: 1, provenance: { timestamp: 1, params: { extras: card.request.extras } } } };
    expect(selectFilmOffer(["old"], [taken], [])?.shots.old).toMatchObject({ again: true, switched: false });
    // 挂着参考图时方式跟着变，印的和发的还是同一个。
    canvas().restoreSnapshot({
      nodes: [
        { id: "ref", kind: "image", title: "参考", prompt: "", position: { x: 0, y: 0 }, status: "success", result: { id: "r", type: "image", url: "https://picked.test/ref.png", createdAt: 1 } },
        { id: "old", kind: "video", title: "老卡", prompt: "雨夜的街口", position: { x: 400, y: 0 }, meta: structuredClone(meta) },
      ],
      edges: [{ id: "e", source: "ref", target: "old", mode: "reference" }], groups: [],
    });
    await show("old");
    const withReference = await seen("old", option, "video");
    expect((withReference.sent as { body: Record<string, unknown> }).body).toMatchObject({ resolution: "720p" });
    expect(nodePointerSummaryFacts(nodeOf("old"), "").resolution).toBe("720p");
  }, 60_000);

  let withVariants = 0;
  it.each(rows)("档位空着和写着默认档一样 · $vendorKey · $modelKey", async (row) => {
    const { nodeId, option } = await land(row);
    const archetype = resolveArchetypeForOption(option, EVERY_VARIANT);
    if (!archetype?.variants?.length) return;
    withVariants += 1;
    const meta = nodeOf(nodeId).meta as { archetype: { variantId?: string } };
    expect(meta.archetype.variantId, "没人点过档就不写").toBeUndefined();
    const empty = await seen(nodeId, option, row.kind);
    const variantId = resolveArchetypeVariant(archetype, { modelId: row.modelKey })!.id;
    canvas().restoreSnapshot({ nodes: canvas().nodes.map((node) => node.id === nodeId ? { ...node, meta: { ...meta, archetype: { ...meta.archetype, variantId } } } : node), edges: canvas().edges, groups: [] });
    expect(await seen(nodeId, option, row.kind)).toEqual(empty);
  }, 60_000);

  it("矩阵不是空转", () => {
    expect(rows.length).toBeGreaterThan(50);
    expect(withVariants).toBeGreaterThanOrEqual(11);
    expect(rows.map((row) => row.vendorKey)).toEqual(expect.arrayContaining(["comfyui-local", "my-relay"]));
  });
});
