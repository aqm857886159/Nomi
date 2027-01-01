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
vi.mock("../catalog/dreaminaCli", async () => (await import("./parityElectronMock")).dreaminaCliStub());
const codexLoginStatus = vi.hoisted(() => vi.fn<() => Promise<CodexLoginStatus>>());
vi.mock("../catalog/codexCliProbe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../catalog/codexCliProbe")>()),
  probeCodexLoginStatus: codexLoginStatus,
  resolveCodexBin: async () => undefined,
}));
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
import { refreshCatalogConnection } from "../catalog/catalogConnectionRefresh";
import { listModelCatalogModels, listModelCatalogVendors, readCatalog } from "../catalog/catalogStore";
import type { CodexLoginStatus } from "../catalog/codexCliProbe";
import { dreaminaStatus } from "../catalog/dreaminaLoginIpc";
import { syncExternalConnections } from "../catalog/externalConnectionEvidence";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { notifyModelOptionsRefresh, peekCatalogModelOptions, preloadModelOptions } from "../../src/config/modelCatalogCache";
import { createReactTestRenderer } from "../../src/workbench/ai/v4/testReactRenderer";
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from "../../src/workbench/project/projectSessionTestHarness";
import { resetClientIdRegistry } from "../../src/workbench/generationCanvas/agent/clientIdRegistry";
import type { PlanShot, StoryboardPlan } from "../../src/workbench/generationCanvas/agent/storyboardPlan";
import { composerWindow } from "../../src/workbench/generationCanvas/nodes/composerBridgeTestUtils";
import NodeGenerationComposer from "../../src/workbench/generationCanvas/nodes/NodeGenerationComposer";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { selectCanvasNodeById } from "../../src/workbench/generationCanvas/store/canvasNodeGenerationIndex";
import { projectStoryboardDesign } from "../../src/workbench/creation/storyboard/exec/storyboardProjection";
import { materializeShots, type MaterializeShotInput } from "../../src/workbench/capability/multiShotCanvasLanding";
import { materializeShotRow, type RowActionContext } from "../../src/workbench/creation/storyboard/exec/storyboardRowActions";
import { driveEngineA, installFetchCapture } from "./generationParityTestUtils";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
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
const slot = { key: "input_image", label: "首帧图", type: "image-url" };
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
      { vendorKey: "my-relay", modelKey: "my-gone-video", labelZh: "后来下架的", kind: "video", enabled: true, selectable: true,
        meta: { parameters: [
          { key: "seed", label: "种子", type: "number", defaultValue: 424242 },
          { key: "resolution", label: "清晰度", type: "select", options: [{ value: "4k", label: "4k" }], defaultValue: "4k" },
          { key: "motion_strength", label: "运动幅度", type: "number", defaultValue: 77 },
        ] } },
      { vendorKey: "my-relay", modelKey: "my-slot-video", labelZh: "自己接的带图片槽", kind: "video", enabled: true, selectable: true,
        meta: { parameters: [slot] } },
      { vendorKey: "comfyui-local", modelKey: "my-comfy-video", labelZh: "自己导的工作流", kind: "video", enabled: true, selectable: true,
        meta: { comfyWorkflowImport: {}, parameters: [slot] } },
    ],
  },
  encryptedApiKeys: Object.fromEntries([...BUILTIN_VENDOR_SEEDS.map(({ key }) => key), "my-relay"].map((key) =>
    [key, { ...makeApiKeyRecordFromPlain(`sk-parity-${key}`, key, true, NOW, NOW) }])),
});
const leaveWorld = world.activate();
await dreaminaStatus();
const { vendors } = readCatalog("shared");
const codexVendor = vendors.find((vendor) => vendor.key === "codex-local")!;
syncExternalConnections(vendors);
codexLoginStatus.mockResolvedValueOnce({ status: "not-logged-in" }).mockResolvedValue({ status: "chatgpt" });
const codexAvailability = () => listModelCatalogModels().find((model) => model.vendorKey === "codex-local" && model.modelKey === "codex-imagegen")?.availability;
await refreshCatalogConnection(codexVendor);
const codexBeforeLogin = codexAvailability();
await refreshCatalogConnection(codexVendor);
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
async function land(row: (typeof rows)[number], aspectRatio?: string): Promise<{ nodeId: string; option: ModelOption }> {
  const image = await preloadModelOptions("image", "any-published");
  const video = await preloadModelOptions("video", "any-published");
  // 画布那张卡认不出的模型什么都不补，绿了也不算数。
  const option = (row.kind === "video" ? video : image).find((item) => (item.modelKey ?? item.value) === row.modelKey && item.vendor === row.vendorKey);
  expect(option, "这个模型在画布的模型框里").toBeDefined();
  const shot: PlanShot = { index: 1, shotId: "shot-1", shotKind: row.kind, prompt: "雨夜的街口", durationSec: row.kind === "video" ? 5 : 0,
    anchorIds: [], modelKey: row.modelKey, modelVendor: row.vendorKey };
  const plan: StoryboardPlan = { title: "落卡", anchors: [], shots: [shot], ...(aspectRatio ? { aspectRatio } : {}) };
  const context: RowActionContext = { documentId: "doc", designId: "design", plan, initiator: "user" };
  const [runtime] = deriveStoryboardRowRuntimes({ plan, designId: "design", nodes: [], imageModelOptions: image, videoModelOptions: video });
  // 落卡那一步自己把目录读进来，不靠别处先读过。
  notifyModelOptionsRefresh("all");
  return { nodeId: (await materializeShotRow(context, runtime.shot, runtime.mode)).shotNodeId, option: option! };
}

const capture = installFetchCapture();
afterAll(() => { capture.restore(); leaveWorld(); world.cleanup(); });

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
    // 本机 ComfyUI 不花钱，没有可报价的请求。
    price: ((priced) => priced && quoteFinalRequest(priced, readCatalog()))(priceRequest(node, graph)),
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

  it("CLI 连接夹具让 Codex 与即梦都进入可用模型目录", () => {
    const models = listModelCatalogModels();
    expect(models.some((model) => model.vendorKey === "dreamina" && model.availability.usable)).toBe(true);
    expect(codexBeforeLogin).toMatchObject({ usable: false });
    expect(codexAvailability()).toMatchObject({ usable: true });
  });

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

describe("换了模型的卡和直接用新模型落的一张一样", () => {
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

  const SEEDANCE = { modelKey: "doubao-seedance-2.0", vendorKey: "apimart" };
  const COMFY = { modelKey: "my-comfy-video", vendorKey: "comfyui-local" };
  const MINE = { modelKey: "my-video-v1", vendorKey: "my-relay" };
  type Model = typeof SEEDANCE;
  const SLOTTED = { modelKey: "my-slot-video", vendorKey: "my-relay" };
  const OLD_PICTURE = "https://old-slot.test/first.png";

  /** 他在分镜上点过的画幅；空 = 没点。 */
  let aspectRatio: string | undefined;
  const planWith = (model: Model): StoryboardPlan => ({ title: "换模型", anchors: [], ...(aspectRatio ? { aspectRatio } : {}), shots: [{ index: 1, shotId: "shot-1", shotKind: "video",
    prompt: "雨夜的街口", durationSec: 5, anchorIds: [], modelKey: model.modelKey, modelVendor: model.vendorKey }] });

  /** 分镜这一门：第一次点「生成」落卡；换模型 = 改方案，方案写回节点。 */
  const storyboard = {
    land: async (model: Model) => (await land({ ...model, kind: "video" }, aspectRatio)).nodeId,
    change: async (_nodeId: string, model: Model) => {
      const plan = planWith(model);
      projectStoryboardDesign({ id: "design", plan }, canvas());
      const [runtime] = deriveStoryboardRowRuntimes({ plan, designId: "design", nodes: canvas().nodes,
        imageModelOptions: peekCatalogModelOptions("image", "any-published")!, videoModelOptions: peekCatalogModelOptions("video", "any-published")! });
      await materializeShotRow({ documentId: "doc", designId: "design", plan, initiator: "user" }, runtime.shot, runtime.mode);
    },
  };

  /** 助手这一门：同一份草稿出新版本，走落地线改稿。 */
  const shotInput = (model: Model, revision: number): MaterializeShotInput => {
    const option = peekCatalogModelOptions("video", "any-published")!.find((item) => (item.modelKey ?? item.value) === model.modelKey && item.vendor === model.vendorKey)!;
    // 认不出档案的（自己导的工作流）没有「方式」可点。
    const modeId = resolveArchetypeForOption(option, EVERY_VARIANT)?.defaultModeId ?? "text";
    return { shotId: "shot-1", role: "shot", kind: "video", title: "镜头 1", prompt: "雨夜的街口",
      candidate: { candidateId: "candidate-1", revision, vendor: model.vendorKey, modelKey: model.modelKey, modeId, mode: "text_to_video" } };
  };
  const materialize = (model: Model, revision: number) =>
    materializeShots({ materializationOperationId: "canvas-landing:switch", runId: "run-switch", shots: [shotInput(model, revision)] });
  const agent = {
    land: async (model: Model) => {
      await preloadModelOptions("image", "any-published");
      await preloadModelOptions("video", "any-published");
      await materialize(model, 1);
      return canvas().nodes[0]!.id;
    },
    change: async (_nodeId: string, model: Model) => { await materialize(model, 2); },
  };

  // 改稿戳（第几版、要了什么、哪几格和分镜分叉了）落第一版和改到第二版本来就不同。别的一字不差。
  const HISTORY = ["productionCandidateRevision", "overriddenFields"];
  const facts = (meta: Record<string, unknown>) => Object.fromEntries(Object.entries(meta).filter(([key]) =>
    !key.startsWith("agentIntent") && !HISTORY.includes(key)));

  const pairs = [["本机 ComfyUI → Seedance", COMFY, SEEDANCE], ["自己接的 → Seedance", MINE, SEEDANCE], ["自己接的带图片槽 → Seedance", SLOTTED, SEEDANCE], ["Seedance → 本机 ComfyUI", SEEDANCE, COMFY]] as const;
  const doors = [["分镜改模型", storyboard], ["助手改模型", agent]] as const;

  const cases = doors.flatMap(([door, entry]) => pairs.map(([pair, from, to]) => [door, pair, entry, from, to, undefined as string | undefined] as const));
  // 点过画幅的只有分镜这一门能在方案上表达。
  const withAspect = pairs.map(([pair, from, to]) => ["分镜改模型 · 点过 9:16", pair, storyboard, from, to, "9:16" as string | undefined] as const);

  it.each([...cases, ...withAspect])("%s · %s", async (_door, _pair, entry, from, to, chosen) => {
    aspectRatio = chosen;
    const freshId = await entry.land(to);
    const fresh = structuredClone(nodeOf(freshId).meta!);

    canvas().restoreSnapshot({ nodes: [], edges: [], groups: [] });
    resetClientIdRegistry();
    const nodeId = await entry.land(from);
    await show(nodeId);
    // 旧模型有图片槽的，他在画布上填过一张。
    const slotted = from === COMFY || from === SLOTTED;
    expect(Boolean(nodeOf(nodeId).meta?.parameterReferenceSlots)).toBe(slotted);
    if (slotted) canvas().updateNode(nodeId, { meta: { ...nodeOf(nodeId).meta, input_image: OLD_PICTURE } });

    await entry.change(nodeId, to);
    const switched = structuredClone(nodeOf(nodeId).meta!);
    // 从认画幅的模型换到不认的那一家，他点过的画幅原样留在卡上，换回来还认。
    const kept = chosen && to === COMFY ? { size: chosen, aspect_ratio_user_set: true } : {};
    expect.soft(facts(switched), "记的和直接落一张一样").toEqual({ ...facts(fresh), ...kept });

    const option = peekCatalogModelOptions("video", "any-published")!.find((item) => (item.modelKey ?? item.value) === to.modelKey && item.vendor === to.vendorKey)!;
    const unshown = await seen(nodeId, option, "video");
    // 真拼出了请求、付费的真报得出价，下面那句「没有旧图」才算数。
    expect(unshown.request, String(unshown.sent)).toBeTruthy();
    if (to === SEEDANCE) {
      expect((unshown.sent as { body: Record<string, unknown> }).body.model).toBe("seedance-2.0-fast");
      expect(unshown.price).toBeTruthy();
    }
    expect.soft(JSON.stringify([unshown.request, unshown.sent]), "请求里没有旧槽位的图").not.toContain(OLD_PICTURE);

    await show(nodeId);
    expect.soft(nodeOf(nodeId).meta, "露面后不变").toEqual(switched);
  }, 60_000);

  // 旧模型下架了（或那一家关掉了）：清单里查不到它，问不出它有哪几个参数。
  it.each(doors)("%s · 原来的模型清单里已经查不到 → Seedance：旧参数不跟着发", async (_door, entry) => {
    aspectRatio = undefined;
    const GONE = { modelKey: "my-gone-video", vendorKey: "my-relay" };
    const nodeId = await entry.land(GONE);
    await show(nodeId);
    // 他在画布上给旧模型填过的值。
    canvas().updateNode(nodeId, { meta: { ...nodeOf(nodeId).meta, seed: 424242, resolution: "4k", motion_strength: 77 } });

    const listed = catalogRows.models;
    catalogRows.models = listed.filter((model) => (model as { modelKey?: string }).modelKey !== GONE.modelKey);
    try {
      notifyModelOptionsRefresh("all");
      await preloadModelOptions("image", "any-published");
      const video = await preloadModelOptions("video", "any-published");
      expect(video.some((item) => (item.modelKey ?? item.value) === GONE.modelKey)).toBe(false);

      await entry.change(nodeId, SEEDANCE);
      const option = video.find((item) => (item.modelKey ?? item.value) === SEEDANCE.modelKey && item.vendor === SEEDANCE.vendorKey)!;
      const switched = structuredClone(nodeOf(nodeId).meta!);
      const sent = (await seen(nodeId, option, "video")).sent as { body: Record<string, unknown> };
      expect(sent.body).toMatchObject({ model: "seedance-2.0-fast", resolution: "720p" });
      expect(JSON.stringify(sent), "旧模型的种子、运动幅度没混进请求").not.toMatch(/424242|motion_strength/);
      await show(nodeId);
      expect(nodeOf(nodeId).meta, "露面后不变").toEqual(switched);
    } finally {
      catalogRows.models = listed;
    }
  }, 60_000);
});
