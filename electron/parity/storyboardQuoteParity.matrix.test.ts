/**
 * 「分镜表报的价 = 真要发出去的那一份请求的价」：目录里每个模型 × 每个档位 × 每种清晰度 × 每种画幅。
 *
 * 为什么有它：画布节点那条路早有对拍（`draftNodeSendParity`、`landingProjectionParity`、`pricePreviewMatchesSubmittedWire`），
 * 但它们的起点都是**已经在画布上的节点**。分镜表没建节点就要报价，走的是另一条路——草稿另拼了一份请求，参数放进没人读的
 * `meta.params`，于是选 480p 竖屏、按 720p 横屏报价；档位在方案里没有存处，选 Mini、真发 Fast。
 *
 * 比的两边（都走真函数、不花钱）：
 *   报价：真 `storyboardBatchDrafts` + `storyboardBatchPrice`（确认卡问价的唯一入口）给出的那一份请求；
 *   真发：真 `materializeShotRow`（确认之后落画布 + 按行写回）落出来的节点，过真 `buildCatalogTaskRequest`。
 * 真发那边不经过草稿的任何代码，所以两边一起错也骗不过「档位、清晰度、画幅就是方案里写的」那几条断言。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, payload?: unknown) => unknown>();
  const mainFrame = { routingId: 1, url: "file:///app/index.html" };
  const sender = { id: 1, mainFrame, getURL: () => mainFrame.url, isDestroyed: () => false };
  const window = { id: 1, webContents: sender, isDestroyed: () => false };
  const call = async (channel: string, payload?: unknown) => handlers.get(channel)!({ sender, senderFrame: mainFrame }, payload);
  return { handlers, window, call };
});

vi.mock("electron", async (original) => ({
  ...await original<typeof import("electron")>(),
  ipcMain: { handle: (channel: string, handler: (event: unknown, payload?: unknown) => unknown) => ipc.handlers.set(channel, handler) },
  BrowserWindow: { fromWebContents: () => ipc.window },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (value: string) => Buffer.from(value), decryptString: (value: Buffer) => value.toString() },
}));

// 渲染层读目录走桌面桥；这里接到同一份真目录上，往上的清单投影、默认模型、缓存全走真的。
const catalogRows = vi.hoisted(() => ({ models: [] as ReturnType<typeof listModelCatalogModels>, vendors: [] as ReturnType<typeof listModelCatalogVendors> }));
vi.mock("../../src/workbench/api/modelCatalogApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/api/modelCatalogApi")>()),
  listWorkbenchModelCatalogModels: async ({ kind }: { kind?: string } = {}) => catalogRows.models.filter((model) => !kind || model.kind === kind),
  listWorkbenchModelCatalogVendors: async () => catalogRows.vendors,
  getWorkbenchAgentModelSnapshot: async (knownRevision?: number) => {
    const revision = getCatalogStoreGeneration();
    if (knownRevision === revision) return { revision };
    // 常规矩阵走主进程的可用性和模板限制。临时改目录的用例只改了桥上的行，按刷新后的行投影。
    if (catalogRows.models === catalogModels) return { revision, entries: readLaneAvailableModels() };
    const options = await Promise.all([preloadModelOptions("image", "any-published"), preloadModelOptions("video", "any-published")]);
    return { revision, entries: buildAgentModelEntries(options.flat()) };
  },
  getWorkbenchModelCatalogHealth: async () => ({ ok: true, counts: {}, byKind: [], issues: [] }),
}));
vi.mock("../../src/workbench/api/taskApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/api/taskApi")>()),
  canvasOpenRuns: async () => [],
}));
// 整批那条只截在「真的发出去」这一步：前面的确认卡、分波、写回、落画布全走真的。
const dispatch = vi.hoisted(() => ({ runPlan: vi.fn() }));
vi.mock("../../src/workbench/generationCanvas/components/batchPlanPreview", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/generationCanvas/components/batchPlanPreview")>()),
  confirmAndRunPlan: dispatch.runPlan,
}));
vi.mock("../../src/workbench/api/vendorPreferenceApi", () => ({ getVendorPreference: async () => ({ schemaVersion: 1, orderedVendorKeys: ["apimart"] }) }));

import { buildWorld } from "../../tests/world";
import { readLaneAvailableModels } from "../agentLane/laneDesktopAvailableModels";
import { getModelCatalogSnapshot, listModelCatalogMappings, listModelCatalogModels, listModelCatalogVendors, readCatalog, setGenerationRecommendationHealth } from "../catalog/catalogStore";
import { buildGenerationRecommendations } from "../catalog/generationRecommendationPolicy";
import { readGenerationRecommendationInputs } from "../catalog/generationRecommendations";
import { setMainWindow } from "../appWindowRegistry";
import { registerGenerationModelDefaultsIpc } from "../settings/generationModelDefaultsIpc";
import type { GenerationModelDefaults } from "../shared/contracts/generationModelDefaultsContract";
import { selectTaskMapping, type ProfileKind } from "../catalog/types";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import { summarizeDraftedShotsForModel } from "../shared/agentLane/draftCanvasLanding";
import type { VendorPriceQuote, VendorPriceRequest } from "../shared/contracts/vendorPricePreview";
import i18n from "../../src/i18n";
import { sendCostPillText } from "../../src/workbench/generationCanvas/spend/sendCostFormat";
import { agentStoryboardLane } from "../../tests/parity/agentStoryboardLane.testkit";
import { createLiveGenerationRuntime } from "../capabilityCore/liveGenerationRuntime";
import { canvasWriteSemanticInputSchema } from "../shared/agentCapabilities/canvasWrite";
import type { GenerationScopePlan } from "../shared/agentCapabilities/generationShotScope";
import { EVERY_VARIANT, rescopeArchetypeVariant, resolveArchetypeVariant, resolveModelArchetype, type ArchetypeMode, type ModelArchetype } from "../shared/modelArchetypes";
import { aspectRatioControlKey, aspectRatioControlsOf } from "../shared/aspectRatioValue";
import { modeTransportFor } from "../shared/videoCapabilities/modeTransport";
import { variantAllowsMode } from "../shared/videoCapabilities/crossFieldConstraints";
import { getCatalogStoreGeneration, notifyModelOptionsRefresh, preloadModelOptions } from "../../src/config/modelCatalogCache";
import { buildAgentModelEntries } from "../../src/workbench/generationCanvas/agent/availableModels";
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from "../../src/workbench/project/projectSessionTestHarness";
import { applyCanvasToolCall } from "../../src/workbench/generationCanvas/agent/applyCanvasToolCall";
import { resetClientIdRegistry } from "../../src/workbench/generationCanvas/agent/clientIdRegistry";
import type { PlanShot, StoryboardPlan } from "../../src/workbench/generationCanvas/agent/storyboardPlan";
import type { GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { resetGenerationModelDefaultsForTest } from "../../src/workbench/generationCanvas/model/generationModelDefaults";
import { currentArchetypeVariant } from "../../src/workbench/generationCanvas/nodes/controls/archetypeMeta";
import { buildCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { resolveGenerationReferences } from "../../src/workbench/generationCanvas/runner/generationReferenceResolver";
import { priceCandidateOf, type PriceCandidate } from "../../src/workbench/generationCanvas/spend/useNodePricePreview";
import { planQuotes, stillAsShown, type ShownQuotes } from "../../src/workbench/generationCanvas/spend/shownQuote";
import { confirmGenerationSpend, useSpendConfirmStore } from "../../src/workbench/generationCanvas/spend/spendConfirm";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { applyPlanEdit } from "../../src/workbench/generationCanvas/agent/storyboardPlanEdits";
import { createStoryboardActionGuard } from "../../src/workbench/creation/storyboard/exec/storyboardActionGuard";
import { materializeShotRow, runStoryboardBatch, type RowActionContext } from "../../src/workbench/creation/storyboard/exec/storyboardRowActions";
import { storyboardBatchDrafts, storyboardBatchPrice } from "../../src/workbench/creation/storyboard/exec/storyboardRowDrafts";
import { cardPriceKey, shotPriceKey, storyboardRowRequests } from "../../src/workbench/creation/storyboard/exec/storyboardRowPrices";
import { autoReferencedMode, autoReferenceFromCanvas } from "../../src/workbench/creation/storyboard/exec/storyboardAutoReference";
import { projectStoryboardDesign } from "../../src/workbench/creation/storyboard/exec/storyboardProjection";
import { deriveStoryboardRowRuntimes } from "../../src/workbench/creation/storyboard/exec/storyboardRowStatus";
import { useWorkbenchStore } from "../../src/workbench/workbenchStore";

import { composerEntryIndex, storyboardComposerControls, storyboardComposerMeta, storyboardParameterEdit } from "../../src/workbench/creation/storyboard/shotRow/storyboardComposerModel";
import { resolveShotArchetypeMode, shotModelOption } from "../../src/workbench/creation/storyboard/shotRow/shotRowModel";
import { resolveRenderedControls } from "../../src/workbench/generationCanvas/nodes/nodeModelArchetype";
import { applyHumanModeChoice } from "../../src/workbench/generationCanvas/nodes/controls/archetypeMeta";
import { resolveReferencePlacement } from "../../src/workbench/generationCanvas/runner/referenceSlots";
import { referenceListPatch } from "../shared/canvas/canvasReferenceList";
import type { GenerationCanvasEdge } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { installFetchCapture, type FetchCapture } from "./generationParityTestUtils";
import { mismatches, offers, original, parameterCells, pictureAt, pictureCells, pricedAs, receivedBy, shownParams, small, type Picture, type Role, type Shown } from "./shownQuotedSent.testkit";

const VENDOR = "apimart";
const NOW = "2026-12-26T00:00:00.000Z";
const world = buildWorld({ projects: [], encryptedApiKeys: { [VENDOR]: makeApiKeyRecordFromPlain("test-key", VENDOR, true, NOW, NOW) } });
const leaveWorld = world.activate();
const catalogModels = listModelCatalogModels();
const catalogMappings = listModelCatalogMappings({ vendorKey: VENDOR });
catalogRows.models = catalogModels;
catalogRows.vendors = listModelCatalogVendors();

// These quote scenarios represent an existing user who set the two model defaults.
// Keep the setting on the main-process side, where the live recommendation snapshot is issued.
const DEFAULTS: GenerationModelDefaults = { schemaVersion: 2, byKind: {
  image: { vendorKey: VENDOR, modelKey: "gpt-image-2" },
  video: { vendorKey: VENDOR, modelKey: "doubao-seedance-2.0" },
} };
let hostSnapshot = getModelCatalogSnapshot();
function refreshHostSnapshot() {
  hostSnapshot = getModelCatalogSnapshot();
  notifyModelOptionsRefresh();
}
const setDefaults = async (defaults: GenerationModelDefaults = DEFAULTS) => {
  await ipc.call("nomi:settings:generation-model-defaults-set", defaults);
  resetGenerationModelDefaultsForTest();
  refreshHostSnapshot();
};

function catalogSnapshot() {
  if (catalogRows.models === catalogModels) return hostSnapshot;
  // Existing temporary catalog cases change the bridge's projected catalog rows. Feed those same
  // rows to the main recommendation policy so both halves of the snapshot describe one catalog.
  return { ...hostSnapshot, models: catalogRows.models, vendors: catalogRows.vendors, generationRecommendations: buildGenerationRecommendations({
    rows: catalogRows.models.filter(model => model.enabled), mappings: readCatalog().mappings, ...readGenerationRecommendationInputs(),
  }) };
}

function connectDesktop(withPrice = false) {
  vi.stubGlobal("window", { nomiDesktop: {
    modelCatalog: { snapshot: async () => catalogSnapshot() },
    settings: { generationModelDefaults: { get: () => ipc.call("nomi:settings:generation-model-defaults-get") } },
    ...(withPrice ? { onboarding: { vendorPricePreview: async (payload: VendorPriceRequest) => quoteFinalRequest(payload, readCatalog()) } } : {}),
  }, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, addEventListener: () => undefined,
    removeEventListener: () => undefined, dispatchEvent: () => true });
}

type Row = { modelKey: string; kind: "video" | "image"; archetype: ModelArchetype };
const rows: Row[] = catalogModels
  .filter((model) => model.vendorKey === VENDOR && model.published && (model.kind === "video" || model.kind === "image"))
  .flatMap((model): Row[] => {
    const archetype = resolveModelArchetype({ modelKey: model.modelKey, vendorKey: model.vendorKey, meta: model.meta }, { variant: EVERY_VARIANT });
    return archetype ? [{ modelKey: model.modelKey, kind: model.kind as Row["kind"], archetype }] : [];
  });

const EXTENSION = { first_frame: "png", last_frame: "png", image_ref: "png", video_ref: "mp4", source_video: "mp4", audio_ref: "mp3" } as const;
/** 这个方式发得出去最少要带的参考。 */
function requiredBindings(mode: ArchetypeMode): PlanShot["referenceBindings"] {
  return Object.fromEntries(mode.slots.filter((slot) => slot.min > 0).map((slot) => [slot.kind,
    Array.from({ length: slot.min }, (_, index) => ({ url: `https://assets.example.com/quote/${slot.kind}-${index + 1}.${EXTENSION[slot.kind]}` }))]));
}

const canvas = () => useGenerationCanvasStore.getState();
/** 同一份请求：只抹掉「这张节点的号」（没落画布时是方案里的镜头号，落下后换成画布的号；供应商不收、不进价）。 */
const asSent = <T extends { extras?: Record<string, unknown> } | null>(request: T): T =>
  request?.extras ? { ...request, extras: { ...request.extras, nodeId: "这张节点" } } : request;
const context = (plan: StoryboardPlan, designId = "design"): RowActionContext => ({ documentId: "doc", designId, plan, initiator: "user" });

async function rowsOf(plan: StoryboardPlan, designId = "design") {
  return deriveStoryboardRowRuntimes({ plan, designId, nodes: canvas().nodes,
    imageModelOptions: await preloadModelOptions("image", "any-published"), videoModelOptions: await preloadModelOptions("video", "any-published") });
}

/** 确认之前：分镜表给这一镜问价用的那几份请求（首帧、镜头各一份）。 */
async function quotedRequests(plan: StoryboardPlan) {
  const [row] = await rowsOf(plan);
  return storyboardBatchPrice(await storyboardBatchDrafts(context(plan), { anchors: [], rows: [row] }))
    .map(({ request }) => request && { ...request, request: asSent(request.request) });
}

/** 画布上这张节点此刻真要发的那一份。提示词不进价（问价前就清掉），这里同样清掉再比。 */
function requestOf(node: GenerationCanvasNode, graph: Pick<ReturnType<typeof canvas>, "nodes" | "edges">) {
  const { vendor, request } = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, graph) });
  return { vendorKey: vendor, request: asSent({ ...request, prompt: "", negativePrompt: undefined }) };
}

/** 确认之后：真落画布，落出来的节点真要发的那几份请求。 */
async function sentRequests(plan: StoryboardPlan) {
  const [row] = await rowsOf(plan);
  const landed = await materializeShotRow(context(plan), row.shot, row.mode);
  const { nodes, edges } = canvas();
  const pick = (id: string | null) => nodes.find((node) => node.id === id);
  const sent = [pick(landed.keyframeNodeId), pick(landed.shotNodeId)].filter((node): node is GenerationCanvasNode => Boolean(node));
  return { shotNode: pick(landed.shotNodeId)!, requests: sent.map((node) => requestOf(node, { nodes, edges })) };
}

function clearCanvas() {
  resetClientIdRegistry();
  canvas().restoreSnapshot({ nodes: [], edges: [], groups: [] });
}

/** 两份请求哪几处不一样（人读得懂的失败说明；判等仍是整份 toEqual）。 */
function differences(quoted: unknown, sent: unknown, at = ""): string[] {
  if (JSON.stringify(quoted) === JSON.stringify(sent)) return [];
  const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object";
  if (!record(quoted) || !record(sent)) return [`${at} 报价按 ${JSON.stringify(quoted)}、真发 ${JSON.stringify(sent)}`];
  return [...new Set([...Object.keys(quoted), ...Object.keys(sent)])].flatMap((key) => differences(quoted[key], sent[key], at ? `${at}.${key}` : key));
}

const optionValues = (mode: ArchetypeMode, key: string | null | undefined): Array<string | number | boolean | undefined> => {
  const values = key ? mode.params.find((control) => control.key === key)?.options.map((option) => option.value) ?? [] : [];
  return values.length ? values : [undefined];
};

type Cell = { label: string; variantId?: string; resolutionKey?: string; resolution?: string | number | boolean; ratioKey?: string; ratio?: string | number | boolean; mode: ArchetypeMode };

/** 一个模型的一个方式下的所有格：档位 × 清晰度 × 画幅，全部从档案声明里枚举，不手抄。 */
function cellsOf(row: Row, modeId: string): Cell[] {
  const variants = (row.archetype.variants ?? []).filter((variant) => variantAllowsMode(variant, modeId));
  return (variants.length ? variants.map((variant) => variant.id) : [undefined]).flatMap((variantId) => {
    const surface = rescopeArchetypeVariant(row.archetype, { variantId: resolveArchetypeVariant(row.archetype, { variantId, modelId: row.modelKey })?.id, modelId: undefined });
    const mode = surface.modes.find((candidate) => candidate.id === modeId);
    if (!mode) return [];
    const ratioKey = aspectRatioControlKey(aspectRatioControlsOf(mode.params)) ?? undefined;
    const resolutionKey = ["resolution", "size", "quality"].find((key) => key !== ratioKey && mode.params.some((control) => control.key === key && control.options.length));
    return optionValues(mode, resolutionKey).flatMap((resolution) => optionValues(mode, ratioKey).map((ratio) => ({
      label: [variantId ?? "无档位", resolution ?? "默认清晰度", ratio ?? "默认画幅"].join(" · "),
      ...(variantId ? { variantId } : {}), resolutionKey, resolution, ratioKey, ratio, mode,
    })));
  });
}

function planFor(row: Row, cell: Cell, extra: Partial<PlanShot> = {}): StoryboardPlan {
  const params = {
    ...(cell.resolutionKey && cell.resolution !== undefined ? { [cell.resolutionKey]: cell.resolution } : {}),
    ...(cell.ratio !== undefined ? { aspect_ratio: cell.ratio } : {}),
  };
  const shot: PlanShot = {
    index: 1, shotId: "shot-1", shotKind: row.kind, prompt: "雨夜的街口", durationSec: row.kind === "video" ? 5 : 0, anchorIds: [],
    modelKey: row.modelKey, modelVendor: VENDOR, modeId: cell.mode.id, ...(cell.variantId ? { variantId: cell.variantId } : {}),
    params, referenceBindings: requiredBindings(cell.mode), ...extra,
  };
  return { title: "报价对拍", anchors: [], shots: [shot] };
}

// ── 整批：点「生成剩余」→ 卡上报的那几份 → 确认 → 一波一波真发 ──

const LOCAL_IMAGE = /nomi-local:\/\/asset\/[^"]+/g;
/** 上游那张图报价时还没出、用占位地址；真发时换成出好的那张。每份请求里都按「第几张不同的图」记，张数、槽位、先后仍逐字段比。 */
function withOrdinalImages<T>(request: T): T {
  const seen: string[] = [];
  return JSON.parse(JSON.stringify(request).replace(LOCAL_IMAGE, (url) => {
    if (!seen.includes(url)) seen.push(url);
    return `上一步出的图-${seen.indexOf(url) + 1}`;
  })) as T;
}

/** 点了确认、第一波出图的工夫里别处改了东西：`edit` 改方案或画布；`uncheck` 是卡上去掉勾的那几行。 */
type Meanwhile = { edit?: (plan: StoryboardPlan) => StoryboardPlan; uncheck?: string[] };

/**
 * 真跑整批：确认卡拿到的价目（报价）、卡上每行底下写的那句（拿什么做，或为什么发不出去）、之后每一波真要发的请求（真发）。供应商用假的：一发就出图。
 * `asked` = 每一波要不要再弹一张卡（现在要发的有没有哪一份不是卡上那一份）。
 */
async function runBatch(plan: StoryboardPlan, designId?: string, meanwhile: Meanwhile = {}) {
  let card: Array<string | undefined> = [];
  let quoted: readonly PriceCandidate[] = [];
  let current = plan;
  const sent: Array<ReturnType<typeof requestOf>> = [];
  const asked: boolean[] = [];
  useSpendConfirmStore.setState({ requestConfirm: async (request) => {
    quoted = request.price ?? []; card = (request.planRows ?? []).map((row) => row.disabled ? `发不出去：${row.detail}` : row.detail);
    for (const row of request.planRows ?? []) if (meanwhile.uncheck?.includes(row.id ?? "")) request.onPlanToggle?.(row, false);
    return true;
  } });
  dispatch.runPlan.mockReset().mockImplementation(async (scope: GenerationScopePlan, { shown }: { shown: ShownQuotes }) => {
    asked.push(planQuotes(scope, canvas()).some((now) => !stillAsShown(shown.get(now.rowId), now)));
    for (const id of scope.waves.flat()) {
      const { nodes, edges, updateNode } = canvas();
      const node = nodes.find((candidate) => candidate.id === id)!;
      sent.push(requestOf(node, { nodes, edges }));
      updateNode(id, { status: "success", result: { id: `result-${id}`, type: node.kind === "video" ? "video" : "image", url: `nomi-local://asset/made-${id}.png`, createdAt: 1 } });
    }
    if (asked.length === 1 && meanwhile.edit) current = meanwhile.edit(current);
    return "started";
  });
  const base = context(plan, designId);
  const actionGuard = createStoryboardActionGuard({ plan, designId: base.designId, shotIds: plan.shots.map((shot) => shot.shotId!), readPlan: async () => current, editPlan: (edit) => {
    current = applyPlanEdit(current, edit);
    projectStoryboardDesign({ id: base.designId, plan: current }, canvas()); // 和软件里一样：方案一改，画布上那几张跟着改
    return current;
  } });
  await runStoryboardBatch(meanwhile.edit ? { ...base, actionGuard } : base, await rowsOf(plan, designId));
  return {
    card, asked,
    quoted: quoted.map((candidate) => withOrdinalImages(candidate.request && { ...candidate.request, request: asSent(candidate.request.request) })),
    sent: sent.map(withOrdinalImages),
  };
}

/** 一份请求里创作者看得见的那几样：模型、档位、方式、清晰度、画幅、秒数、带几张图。 */
function summary(request: object): string {
  const { extras = {} } = request as { extras?: Record<string, unknown> };
  const { modeId, variantId } = (extras.archetype ?? {}) as { modeId?: string; variantId?: string };
  const images = new Set(JSON.stringify(request).match(/上一步出的图-\d+|https:\/\/assets\.example\.com\/[^"]+/g) ?? []).size;
  return [extras.modelKey, variantId, modeId, extras.resolution, extras.size ?? extras.aspect_ratio, extras.duration && `${extras.duration} 秒`, images ? `${images} 张图` : undefined]
    .filter((part) => part !== undefined).join(" · ");
}

const SEEDANCE = "doubao-seedance-2.0";
const seedanceShot = (extra: Partial<PlanShot> = {}): PlanShot => ({
  index: 1, shotId: "shot-1", shotKind: "video", prompt: "雨夜的街口", durationSec: 5, anchorIds: [],
  modelKey: SEEDANCE, modelVendor: VENDOR, modeId: "t2v", variantId: "mini", params: { resolution: "480p", aspect_ratio: "9:16" }, ...extra,
});
const planOf = (shots: PlanShot[], extra: Partial<StoryboardPlan> = {}): StoryboardPlan => ({ title: "报价对拍", anchors: [], shots, ...extra });
const HERO = { id: "hero", kind: "character" as const, carrier: "visual" as const, name: "阿泽", description: "短发、黑色风衣",
  modelKey: "gpt-image-2", modelVendor: VENDOR };
/** 这一镜没单独选模型：发的时候用默认的那个。 */
const UNPICKED: Partial<PlanShot> = { modelKey: undefined, modelVendor: undefined, modeId: undefined, variantId: undefined, params: { aspect_ratio: "9:16" } };
const KEYFRAME_DRAFT = { prompt: "街口全景", modelKey: "gpt-image-2", modelVendor: VENDOR };
const KEYFRAME_FRAMES: NonNullable<PlanShot["frames"]> = [{ id: "frame-1", source: { kind: "generate", ...KEYFRAME_DRAFT } }];
/** 先按这份方案落好画布（只摆不生成），再把方案改掉去跑——「先前落过、后来在分镜表里改了」。 */
const landedAs = (plan: StoryboardPlan) => async () => { for (const row of await rowsOf(plan)) await materializeShotRow(context(plan), row.shot, row.mode); };
const nodeWhere = (test: (meta: Record<string, unknown>) => boolean) => canvas().nodes.find((node) => test((node.meta ?? {}) as Record<string, unknown>))!;

/** card = 确认卡每行名字底下写的；sends = 真发的每一份（首帧自己一份，卡上和镜头同一行）。 */
type Scenario = { name: string; before?: () => Promise<void>; plan: StoryboardPlan; card: string[]; sends: string[] };
const SCENARIOS: Scenario[] = [
  { name: "六段 Mini、480p、竖屏（2026-12-26 真事）",
    plan: planOf([1, 2, 3, 4, 5, 6].map((index) => seedanceShot({ index, shotId: `shot-${index}` }))),
    card: Array(6).fill("Seedance 2.0 Mini · 9:16 · 480p · 5s"),
    sends: Array(6).fill("doubao-seedance-2.0 · mini · t2v · 480p · 9:16 · 5 秒") },
  { name: "行上没写档位、画布上那张选过 Mini：发 Mini，也按 Mini 报",
    before: landedAs(planOf([seedanceShot()])),
    plan: planOf([seedanceShot({ variantId: undefined, params: { resolution: "480p", aspect_ratio: "1:1" } })]),
    card: ["Seedance 2.0 Mini · 1:1 · 480p · 5s"],
    sends: ["doubao-seedance-2.0 · mini · t2v · 480p · 1:1 · 5 秒"] },
  { name: "落过标准档横屏，分镜表里改成 Mini 竖屏",
    before: landedAs(planOf([seedanceShot({ variantId: "standard", params: { resolution: "1080p", aspect_ratio: "16:9" } })])),
    plan: planOf([seedanceShot()]),
    card: ["Seedance 2.0 Mini · 9:16 · 480p · 5s"],
    sends: ["doubao-seedance-2.0 · mini · t2v · 480p · 9:16 · 5 秒"] },
  { name: "跟着默认模型的一镜",
    plan: planOf([seedanceShot(UNPICKED)]),
    card: ["Seedance 2.0 Fast · 9:16 · 720p · 5s"],
    sends: ["doubao-seedance-2.0 · t2v · 720p · 9:16 · 5 秒"] },
  { name: "首帧还没出图：先发首帧，镜头按带一张首帧报",
    plan: planOf([seedanceShot({ modeId: "firstlast", frames: KEYFRAME_FRAMES })]),
    card: ["本镜首帧 · GPT Image 2 · 9:16 · 1K\nSeedance 2.0 Mini · 9:16 · 480p · 5s"],
    sends: ["gpt-image-2 · t2i · 1K · 9:16", "doubao-seedance-2.0 · mini · firstlast · 480p · 9:16 · 5 秒 · 1 张图"] },
  { name: "首帧还没出图、画幅跟整片默认",
    plan: planOf([seedanceShot({ modeId: "firstlast", params: { resolution: "480p" }, frames: KEYFRAME_FRAMES })]),
    card: ["本镜首帧 · GPT Image 2 · 自动 · 1K\nSeedance 2.0 Mini · 自动 · 480p · 5s"],
    sends: ["gpt-image-2 · t2i · 1K · auto", "doubao-seedance-2.0 · mini · firstlast · 480p · adaptive · 5 秒 · 1 张图"] },
  { name: "首帧已经出好、镜头还没落",
    before: async () => {
      await landedAs(planOf([seedanceShot({ modeId: "firstlast", frames: KEYFRAME_FRAMES })]))();
      canvas().deleteNode(nodeWhere((meta) => meta.storyboardKeyframe !== true).id);
      canvas().updateNode(nodeWhere((meta) => meta.storyboardKeyframe === true).id, { status: "success", result: { id: "kf", type: "image", url: "nomi-local://asset/keyframe.png", createdAt: 1 } });
    },
    plan: planOf([seedanceShot({ modeId: "firstlast", frames: KEYFRAME_FRAMES })]),
    card: ["Seedance 2.0 Mini · 9:16 · 480p · 5s"],
    sends: ["doubao-seedance-2.0 · mini · firstlast · 480p · 9:16 · 5 秒 · 1 张图"] },
  { name: "首帧关掉了、画布上还留着没出图的那张：只发镜头",
    before: landedAs(planOf([seedanceShot({ modeId: "omni", frames: KEYFRAME_FRAMES })])),
    plan: planOf([seedanceShot({ modeId: "omni", inactiveFirstFrameDraft: KEYFRAME_DRAFT })]),
    card: ["Seedance 2.0 Mini · 9:16 · 480p · 5s"],
    sends: ["doubao-seedance-2.0 · mini · t2v · 480p · 9:16 · 5 秒"] },
  { name: "提到一张还没出图的参考卡：先出卡，镜头按带一张参考报；没人提到的卡不出",
    plan: planOf([seedanceShot({ prompt: "阿泽走进街口", modeId: "omni", anchorIds: ["hero", "castle"] })],
      { anchors: [HERO, { ...HERO, id: "castle", kind: "scene", name: "城堡" }] }),
    card: ["GPT Image 2 · 自动 · 1K", "Seedance 2.0 Mini · 9:16 · 480p · 5s"],
    sends: ["gpt-image-2 · t2i · 1K · auto", "doubao-seedance-2.0 · mini · omni · 480p · 9:16 · 5 秒 · 1 张图"] },
  { name: "提到参考卡、方式是文生：放开回自动，按能收参考的方式报价和发",
    plan: planOf([seedanceShot({ prompt: "阿泽走进街口" })], { anchors: [HERO] }),
    card: ["GPT Image 2 · 自动 · 1K", "Seedance 2.0 Mini · 9:16 · 480p · 5s"],
    sends: ["gpt-image-2 · t2i · 1K · auto", "doubao-seedance-2.0 · mini · omni · 480p · 9:16 · 5 秒 · 1 张图"] },
  { name: "没选模型的一镜提到还没出图的参考卡：照默认模型带着它报、带着它发",
    plan: planOf([seedanceShot({ prompt: "阿泽走进街口", ...UNPICKED })], { anchors: [HERO] }),
    card: ["GPT Image 2 · 自动 · 1K", "Seedance 2.0 Fast · 9:16 · 720p · 5s"],
    sends: ["gpt-image-2 · t2i · 1K · auto", "doubao-seedance-2.0 · omni · 720p · 9:16 · 5 秒 · 1 张图"] },
  { name: "默认模型只收文字：提到的参考卡不列、不出，一分钱不白花",
    before: () => setDefaults({ ...DEFAULTS, byKind: { ...DEFAULTS.byKind, image: { vendorKey: VENDOR, modelKey: "z-image-turbo" } } }),
    plan: planOf([seedanceShot({ shotKind: "image", durationSec: 0, prompt: "阿泽走进街口", ...UNPICKED })], { anchors: [HERO] }),
    card: ["Z-Image Turbo · 9:16 · 1K"],
    sends: ["z-image-turbo · t2i · 1K · 9:16"] },
  { name: "参考卡落过、后来在卡上改了清晰度",
    before: async () => { await runStoryboardBatch(context(planOf([], { anchors: [HERO] })), [], { groupTitle: "参考", placementOnly: true }); },
    plan: planOf([seedanceShot({ prompt: "阿泽走进街口", modeId: "omni" })], { anchors: [{ ...HERO, params: { resolution: "4K" } }] }),
    card: ["GPT Image 2 · 自动 · 4K", "Seedance 2.0 Mini · 9:16 · 480p · 5s"],
    sends: ["gpt-image-2 · t2i · 4K · auto", "doubao-seedance-2.0 · mini · omni · 480p · 9:16 · 5 秒 · 1 张图"] },
  { name: "Seedance 写着 5 秒、换成只有 4 / 6 / 8 秒的 Veo 3.1：按最近的 4 秒报、按 4 秒发",
    before: landedAs(planOf([seedanceShot()])),
    plan: planOf([seedanceShot({ modelKey: "veo3.1-fast-official", variantId: undefined, modeId: undefined, durationSec: 4, params: { aspect_ratio: "9:16" } })]),
    card: ["Veo 3.1 Fast 官方 · 9:16 · 720p · 4s"],
    sends: ["veo3.1-fast-official · t2v · 720p · 9:16 · 4 秒"] },
];

// ── 界面上看见的、报的价、供应商收到的：同一格在分镜行和画布卡各走一遍（判据见 shownQuotedSent.testkit） ──

type TripleCell = { variantId?: string; params: Record<string, string | number | boolean>; pictures: Picture[] };
type Triple = { shown: Shown; quoted: VendorPriceRequest | null | undefined; sent: VendorPriceRequest };
const SLOT_ROLE: Record<string, Role> = { first_frame: "首帧", last_frame: "尾帧", image_ref: "参考" };
const modelOptionOf = async (row: Row) => (await preloadModelOptions(row.kind, "any-published")).find((option) => option.vendor === VENDOR && (option.modelKey ?? option.value) === row.modelKey)!;
/** 这个方式少了就发不出去的视频、声音。图由每一格自己放。 */
const requiredClips = (mode: ArchetypeMode) => Object.fromEntries(Object.entries(requiredBindings(mode) ?? {}).filter(([kind]) => !(kind in SLOT_ROLE)));

/** 分镜行：底栏亮着的参数，加上画面格和参考格里标着会发的那几张。 */
async function onStoryboardRow(row: Row, mode: ArchetypeMode, { variantId, params: { duration, ...params }, pictures }: TripleCell): Promise<Triple> {
  const frames = pictures.filter(({ role }) => role !== "参考");
  const refs = pictures.filter(({ role }) => role === "参考");
  const shot: PlanShot = {
    index: 1, shotId: "shot-1", shotKind: row.kind, prompt: "雨夜的街口", durationSec: row.kind === "video" ? Number(duration ?? 5) : 0, anchorIds: [],
    modelKey: row.modelKey, modelVendor: VENDOR, modeId: mode.id, ...(variantId ? { variantId } : {}), params,
    ...(frames.length ? { frames: frames.map(({ name, role }) => ({ id: name, role: role === "尾帧" ? "last" as const : "first" as const, source: { kind: "asset" as const, binding: { url: original(name) } } })) } : {}),
    referenceBindings: { ...requiredClips(mode), ...(refs.length ? { image_ref: refs.map(({ name }) => ({ url: original(name) })) } : {}) },
  };
  const plan = planOf([shot]);
  const [runtime] = await rowsOf(plan);
  const option = shotModelOption(await preloadModelOptions(row.kind, "any-published"), runtime.shot, null, null);
  const meta = storyboardComposerMeta({ modelKey: shot.modelKey, modelVendor: VENDOR, modeId: runtime.mode?.id, variantId,
    params: { ...params, ...(row.kind === "video" ? { duration: shot.durationSec } : {}) } }, composerEntryIndex(option));
  const ignored = new Set(runtime.exec.ignoredAnchors.map((anchor) => anchor.anchorId));
  const shown: Shown = {
    ...shownParams(storyboardComposerControls(option, meta, row.kind, undefined, runtime.shot), meta),
    pictures: [
      ...resolveShotArchetypeMode(option, runtime.shot)!.frameDisplay.items.filter((item) => item.included)
        .map((item) => pictureAt(original(item.frame.id), item.badge === "last" ? "尾帧" : item.badge === "first" ? "首帧" : "参考")),
      ...refs.filter(({ name }) => !ignored.has(original(name))),
    ],
  };
  const quoted = (await quotedRequests(plan)).at(-1) as VendorPriceRequest | null;
  return { shown, quoted, sent: (await sentRequests(plan)).requests.at(-1) as VendorPriceRequest };
}

/** 画布卡：图从画布上别的卡连过来，那些卡都带着自己的压小图。`saved` 是老项目里卡上另外存着的参考列表，`unlinked` 是复制出来、没带连线的那张。 */
async function onCanvasCard(row: Row, mode: ArchetypeMode, { variantId, params, pictures }: TripleCell, old: { saved?: string[]; unlinked?: boolean } = {}): Promise<Triple> {
  const base = { modelKey: row.modelKey, modelVendor: VENDOR, vendor: VENDOR, archetype: { id: row.archetype.id, ...(variantId ? { variantId } : {}) } };
  const clips = Object.entries(requiredClips(mode)).flatMap(([slot, bindings]) => bindings!.map(({ url }, index) => ({ id: `${slot}-${index}`, kind: slot === "audio_ref" ? "audio" : "video", url })));
  const node = { id: "card", kind: row.kind, title: "", prompt: "雨夜的街口", position: { x: 0, y: 0 },
    meta: { ...applyHumanModeChoice(base, row.archetype, mode.id), ...params, ...(old.saved ? referenceListPatch(old.saved) : {}) } } as GenerationCanvasNode;
  const placed = [...clips, ...pictures.map(({ name, role }) => ({ id: name, kind: "image", url: original(name), thumbnailUrl: small(name), role }))];
  const sources = placed.map(({ id, kind, role: _role, ...file }: (typeof placed)[number] & { role?: Role }) => ({ id, kind, title: "", position: { x: 0, y: 0 }, status: "success", meta: {},
    result: { id: `r-${id}`, type: kind, createdAt: 1, ...file } }) as unknown as GenerationCanvasNode);
  const edges = (old.unlinked ? [] : placed).map(({ id, role }: { id: string; role?: Role }, order) => ({ id: `e-${id}`, source: id, target: "card", order,
    mode: role === "首帧" ? "first_frame" : role === "尾帧" ? "last_frame" : "reference" }) as GenerationCanvasEdge);
  const graph = { nodes: [node, ...sources], edges };
  const shown: Shown = {
    ...shownParams(resolveRenderedControls(await modelOptionOf(row), node.meta!, row.kind === "image", row.kind === "video", { node, graph }), node.meta!),
    pictures: resolveReferencePlacement(node, graph.nodes, edges).slots.flatMap((slot) => slot.slotKind in SLOT_ROLE ? slot.fills.flatMap(({ url }) => url ? [pictureAt(url, SLOT_ROLE[slot.slotKind]!)] : []) : []),
  };
  return { shown, quoted: priceCandidateOf(node, graph).request, sent: requestOf(node, graph) as VendorPriceRequest };
}

/** 目录临时换一份（停用一个、多接一家），用完换回来。 */
async function withCatalog(patch: { models?: typeof catalogRows.models; vendors?: unknown[] }, work: () => Promise<void>) {
  const before = { ...catalogRows };
  Object.assign(catalogRows, patch);
  notifyModelOptionsRefresh();
  try { await work(); } finally { Object.assign(catalogRows, before); notifyModelOptionsRefresh(); }
}

describe("分镜表报价 = 真要发的那一份", () => {
  let session: ProjectSessionTestHarness;
  let capture: FetchCapture;
  beforeAll(async () => {
    capture = installFetchCapture();
    setMainWindow(ipc.window as unknown as Electron.BrowserWindow);
    registerGenerationModelDefaultsIpc();
    await setDefaults();
  });
  beforeEach(async () => {
    connectDesktop();
    notifyModelOptionsRefresh();
    session = createProjectSessionTestHarness();
    await session.open("project-quote");
    const store = useWorkbenchStore.getState();
    store.hydrateWorkbenchDocuments([{ id: "doc", version: 1, title: "雨夜", updatedAt: 1, contentJson: { type: "doc", content: [] } }], "doc");
    store.hydrateStoryboardDesigns({});
    clearCanvas();
  });
  afterEach(async () => {
    vi.unstubAllGlobals(); session.dispose(); resetGenerationModelDefaultsForTest();
    const stored = await ipc.call("nomi:settings:generation-model-defaults-get") as GenerationModelDefaults;
    if (stored.byKind.image?.modelKey !== DEFAULTS.byKind.image?.modelKey || stored.byKind.video?.modelKey !== DEFAULTS.byKind.video?.modelKey) await setDefaults();
  });
  afterAll(() => { capture.restore(); setMainWindow(null); leaveWorld(); world.cleanup(); });

  it("目录里有带档位的模型，矩阵不是空转", () => {
    const seedance = rows.find((row) => row.modelKey === "doubao-seedance-2.0");
    expect(seedance?.archetype.variants?.map((variant) => variant.id)).toEqual(expect.arrayContaining(["standard", "fast", "mini"]));
    expect(rows.length).toBeGreaterThan(20);
  });

  for (const row of rows) {
    for (const mode of row.archetype.modes) {
      const transport = modeTransportFor(mode, row.archetype, VENDOR);
      if (!transport) continue;
      // 与 draftNodeSendParity.test.ts 同口径：用生产 selectTaskMapping 核对目录是否给该模型启用了该方式（如 grok-imagine-2.0-ext 无 image_edit 映射）。
      if (!selectTaskMapping([...catalogMappings], VENDOR, transport as ProfileKind, row.modelKey, mode.id)) continue;
      const cells = cellsOf(row, mode.id);
      it(`${row.modelKey} · ${mode.id}（${cells.length} 格）`, async () => {
        const wrong: string[] = [];
        for (const cell of cells) {
          clearCanvas();
          const plan = planFor(row, cell);
          const quoted = await quotedRequests(plan);
          const { shotNode, requests } = await sentRequests(plan);
          try {
            // 真发那边先对得上方案：选的档位、清晰度、画幅一个不差（否则两边一起错也会「相等」）。
            if (cell.variantId) expect(currentArchetypeVariant(row.archetype, (shotNode.meta ?? {}) as Record<string, unknown>)?.id).toBe(cell.variantId);
            if (cell.resolutionKey && cell.resolution !== undefined) expect(shotNode.meta?.[cell.resolutionKey]).toEqual(cell.resolution);
            if (cell.ratioKey && cell.ratio !== undefined) expect(shotNode.meta?.[cell.ratioKey]).toEqual(cell.ratio);
            expect(quoted, differences(quoted, requests).join("；")).toEqual(requests);
          } catch (error) {
            wrong.push(`${cell.label}: ${String((error as Error).message).split("\n")[0]}`);
          }
        }
        expect(wrong, `${wrong.length}/${cells.length} 格对不上`).toEqual([]);
      }, 120_000);

      it(`${row.modelKey} · ${mode.id}：看见的、报的价、供应商收到的逐项相同`, async () => {
        const wrong: string[] = [];
        for (const variantId of new Set(cells.map((cell) => cell.variantId))) {
          const surface = cells.find((cell) => cell.variantId === variantId)!.mode;
          const [fewest = [], ...more] = pictureCells(surface);
          const triples: Array<{ label: string; cell: TripleCell }> = [
            ...parameterCells(surface).map(({ label, params }) => ({ label, cell: { variantId, params, pictures: fewest } })),
            ...more.map((pictures) => ({ label: `${pictures.length} 张图`, cell: { variantId, params: {}, pictures } })),
          ];
          for (const { label, cell } of triples) for (const [entrance, read] of [["分镜行", onStoryboardRow], ["画布卡", onCanvasCard]] as const) {
            clearCanvas();
            const said = `${entrance} · ${variantId ?? "无档位"} · ${label}`;
            try {
              const { shown, quoted, sent } = await read(row, surface, cell);
              if (!offers(shown, surface, cell.params)) continue;
              const problems = quoted ? mismatches(shown, pricedAs(quoted, readCatalog()), await receivedBy(capture, sent), cell.pictures) : ["没有问价"];
              wrong.push(...problems.map((problem) => `${said}：${problem}`));
            } catch (error) { wrong.push(`${said}：${(error as Error).message.split("\n")[0]}`); }
          }
        }
        expect(wrong, wrong.join("\n")).toEqual([]);
      }, 120_000);
    }
  }

  it.each([
    ["连着原图，卡上又存着它的压小图", { saved: ["ref-1", "ref-2"].map(small) }],
    ["复制出来没带连线，卡上只存着压小图", { saved: ["ref-1", "ref-2"].map(small), unlinked: true }],
  ])("老项目的卡%s：看见两张、按两张报、供应商收到两张原图", async (_name, old) => {
    const row = rows.find((candidate) => candidate.modelKey === SEEDANCE)!;
    const mode = row.archetype.modes.find((candidate) => candidate.id === "omni")!;
    const pictures: Picture[] = ["ref-1", "ref-2"].map((name) => ({ name, role: "参考" }));
    const { shown, quoted, sent } = await onCanvasCard(row, mode, { params: {}, pictures }, old);
    const wrong = mismatches(shown, pricedAs(quoted!, readCatalog()), await receivedBy(capture, sent), pictures);
    expect(wrong, wrong.join("\n")).toEqual([]);
  });

  it("Veo 旧分镜 5 秒不能直接发，只有行内换模型才按等距较小的 4 秒存入并按 4 秒报发", async () => {
    const raw = seedanceShot({ modelKey: "veo3.1-fast-official", variantId: undefined, modeId: undefined, params: { aspect_ratio: "9:16" } });
    await landedAs(planOf([seedanceShot()]))();
    const blocked = await runBatch(planOf([raw]));
    expect(blocked.card[0]).toMatch(/发不出去.*5.*4/);
    expect(blocked.sent).toHaveLength(0);
    expect(raw.durationSec).toBe(5);
    const option = (await preloadModelOptions("video", "any-published")).find(item => item.modelKey === raw.modelKey && item.vendor === VENDOR)!;
    const chosen = { ...raw, ...storyboardParameterEdit(raw, option, raw.params) };
    expect(chosen.durationSec).toBe(4);
    const { card, quoted, sent } = await runBatch(planOf([chosen]));
    expect(card).toEqual(["Veo 3.1 Fast 官方 · 9:16 · 720p · 4s"]);
    expect(sent.map(item => summary(item.request))).toEqual(["veo3.1-fast-official · t2v · 720p · 9:16 · 4 秒"]);
    expect(quoted).toEqual(sent);
  });

  for (const scenario of SCENARIOS) {
    it(`整批走一遍：${scenario.name}`, async () => {
      await scenario.before?.();
      const { card, quoted, sent, asked } = await runBatch(scenario.plan);
      expect(quoted, differences(quoted, sent).join("；")).toEqual(sent);
      expect(sent.map((candidate) => summary(candidate.request))).toEqual(scenario.sends);
      expect(card).toEqual(scenario.card);
      expect(asked, "没人改过东西，后面几波还是卡上那几份：不许再弹一张").not.toContain(true);
    }, 60_000);
  }

  it("参考一出好，方案写回画布时把没存名字的卡写成型号：要发的还是那一份，不许再弹一张", async () => {
    const image = (index: number, prompt: string): PlanShot => ({ index, shotId: `shot-${index}`, shotKind: "image", durationSec: 3, anchorIds: [], prompt });
    const card = (id: string, prompt: string, meta: object) => ({ id, kind: "image" as const, title: prompt, prompt, position: { x: 0, y: 0 }, references: [], runs: [], status: "idle" as const,
      meta: { modelKey: "gpt-image-2", modelVendor: VENDOR, storyboardDesignId: "design", ...meta } });
    canvas().restoreSnapshot({ nodes: [card("one", "合上电脑", { shotId: "shot-1" }), card("two", "阿泽走进街口", { shotId: "shot-2" }), card("hero-card", "短发", { anchorId: "hero", referenceSheet: true })], edges: [], groups: [], selectedNodeIds: [] });
    const { quoted, sent, asked } = await runBatch(planOf([image(1, "合上电脑"), image(2, "阿泽走进街口")], { anchors: [HERO] }), undefined, { edit: (now) => now });
    expect(sent.map((candidate) => summary(candidate.request))).toEqual(["gpt-image-2 · t2i · 1K · auto", "gpt-image-2 · t2i · 1K · auto", "gpt-image-2 · i2i · 1K · auto · 1 张图"]);
    expect(canvas().nodes.find((node) => node.id === "one")?.meta?.modelLabel, "名字确实被写成了型号").toBe("gpt-image-2");
    expect(quoted).toHaveLength(3);
    expect(asked).toEqual([false, false]);
  }, 60_000);

  const VEO = "veo3.1-fast-official";
  it("一镜用的模型在设置里停用了：卡上灰着、写明停用了哪个，不算钱、点了确认也不发；另一镜照常", async () => {
    await withCatalog({ models: catalogModels.map((model) => model.modelKey === VEO ? { ...model, enabled: false } : model) }, async () => {
      const { card, quoted, sent } = await runBatch(planOf([seedanceShot(), seedanceShot({ index: 2, shotId: "shot-2", modelKey: VEO, variantId: undefined, modeId: undefined, params: {} })]));
      expect(card).toEqual(["Seedance 2.0 Mini · 9:16 · 480p · 5s", expect.stringMatching(/^发不出去：.*Veo 3\.1 Fast 官方.*停用/)]);
      expect(quoted).toHaveLength(1);
      expect(sent.map((candidate) => summary(candidate.request))).toEqual(["doubao-seedance-2.0 · mini · t2v · 480p · 9:16 · 5 秒"]);
    });
  }, 60_000);

  it("同一个模型接了两家：卡上写明这次走哪一家", async () => {
    const twice = catalogModels.filter((model) => model.modelKey === SEEDANCE && model.vendorKey === VENDOR).map((model) => ({ ...model, vendorKey: "second" }));
    const second = listModelCatalogVendors().filter((vendor) => vendor.key === VENDOR).map((vendor) => ({ ...vendor, key: "second", name: "Second Relay" }));
    await withCatalog({ models: [...catalogModels, ...twice], vendors: [...listModelCatalogVendors(), ...second] }, async () => {
      const { card } = await runBatch(planOf([seedanceShot(), seedanceShot({ index: 2, shotId: "shot-2", modelVendor: "second" })]));
      expect(card).toEqual(["Seedance 2.0 Mini（APIMart） · 9:16 · 480p · 5s", "Seedance 2.0 Mini（Second Relay） · 9:16 · 480p · 5s"]);
    });
  }, 60_000);

  it("没有勾选清单的卡（一镜先出首帧再出视频）：一张图、一条视频各写一行拿什么做", async () => {
    let details: unknown;
    useSpendConfirmStore.setState({ requestConfirm: async (request) => { details = request.details; return true; } });
    const plan = planOf([seedanceShot({ modeId: "firstlast", frames: KEYFRAME_FRAMES })]);
    const [drafts] = [...(await storyboardBatchDrafts(context(plan), { anchors: [], rows: await rowsOf(plan) })).values()];
    await confirmGenerationSpend(drafts.map(({ node }) => node), { project: null, title: "生成", message: "", initiator: "user", price: [], graph: drafts.at(-1)!.graph });
    expect(details).toEqual([{ label: "GPT Image 2", value: "9:16 · 1K" }, { label: "Seedance 2.0 Mini", value: "9:16 · 480p · 5s" }]);
  }, 60_000);

  // 卡上点过头，参考卡先出图，这几十秒里别处改了东西：轮到镜头时，换了就照现在的价再问，没换就不问。
  const THREE = planOf([1, 2, 3].map((index) => seedanceShot({ index, shotId: `shot-${index}`, prompt: "阿泽走进街口", modeId: "omni" })), { anchors: [HERO] });
  const change = (shotId: string, patch: Partial<PlanShot>) => (plan: StoryboardPlan) => ({ ...plan, shots: plan.shots.map((shot) => shot.shotId === shotId ? { ...shot, ...patch } : shot) });
  const bookstore = planOf([{
    index: 1, shotId: "shot-1", shotKind: "image", prompt: "林薇走到旧书店窗边", durationSec: 0, anchorIds: ["hero", "store"],
    modelKey: HERO.modelKey, modelVendor: VENDOR, modeId: "t2i", params: { resolution: "1K", aspect_ratio: "16:9" },
  }], { anchors: [{ ...HERO, name: "林薇" }, { ...HERO, id: "store", kind: "scene", name: "旧书店" }] });
  // 报价同时看到两张占位。编辑器先按第一张落图补引用，阶段边界再按真画布补齐。
  const arrivedFirst = (id: string): Meanwhile => ({ edit: plan => {
    const first = autoReferenceFromCanvas(plan, "design", [nodeWhere(meta => meta.anchorId === id)], []);
    expect(first.shots[0].referenceBindings?.image_ref?.map(ref => ref.anchorId)).toEqual([id]);
    return first;
  } });
  it("先放到画布，参考出图切到图生图，原报价仍与实际请求一致", async () => {
    await runStoryboardBatch(context(bookstore), await rowsOf(bookstore), { groupTitle: bookstore.title, placementOnly: true });
    const shot = () => nodeWhere(meta => meta.shotId === "shot-1");
    const label = shot().meta?.modelLabel;
    expect(label).toBe("GPT Image 2");
    const { asked, quoted, sent } = await runBatch(bookstore, "design", { edit: plan => {
      const ready = autoReferenceFromCanvas(plan, "design", canvas().nodes, []);
      expect(autoReferencedMode(ready.shots[0])?.id).toBe("i2i");
      projectStoryboardDesign({ id: "design", plan: ready }, canvas());
      return ready;
    } });
    expect(shot().meta?.modelLabel).toBe(label);
    expect(sent).toHaveLength(3);
    expect(quoted, differences(quoted, sent).join("；")).toEqual(sent);
    expect(asked).toEqual([false, false]);
  });
  const WHILE_DRAWING: Array<[string, boolean, StoryboardPlan, Meanwhile, (() => Promise<void>)?]> = [
    ["短名参考先出图", false, bookstore, arrivedFirst("hero")],
    ["长名参考先出图", false, bookstore, arrivedFirst("store")],
    ["什么都没改", false, THREE, { edit: (plan) => plan }],
    ["只改了提示词", false, THREE, { edit: change("shot-2", { prompt: "阿泽走出街口" }) }],
    ["没勾的那一镜换了清晰度", false, THREE, { uncheck: ["shot:shot-3"], edit: change("shot-3", { params: { resolution: "720p", aspect_ratio: "9:16" } }) }],
    ["勾着的一镜换了清晰度", true, THREE, { edit: change("shot-2", { params: { resolution: "720p", aspect_ratio: "9:16" } }) }],
    ["勾着的一镜换了模型", true, THREE, { edit: change("shot-2", { modelKey: "viduq3", variantId: undefined, modeId: undefined }) }],
    ["勾着的一镜换了秒数", true, THREE, { edit: change("shot-2", { durationSec: 8 }) }],
    ["勾着的一镜换成 Fast", true, THREE, { edit: change("shot-2", { variantId: "fast" }) }],
    ["勾着的一镜多放了一张参考", true, THREE, { edit: change("shot-2", { referenceBindings: { image_ref: [{ url: "https://assets.example.com/quote/extra.png" }] } }) }],
    ["行上没写档位，画布上那张从 Mini 换成 Fast", true, planOf([seedanceShot({ prompt: "阿泽走进街口", modeId: "omni", variantId: undefined })], { anchors: [HERO] }), { edit: (plan) => {
      const shot = nodeWhere((meta) => meta.shotId === "shot-1");
      canvas().updateNode(shot.id, { meta: { ...shot.meta, archetype: { ...(shot.meta?.archetype as object), variantId: "fast" } } });
      return plan;
    } }, landedAs(planOf([seedanceShot({ prompt: "阿泽走进街口", modeId: "omni" })]))],
    ["跟着默认模型的一镜，默认模型换了", true, planOf([seedanceShot({ prompt: "阿泽走进街口", modelKey: undefined, modelVendor: undefined, modeId: undefined, variantId: undefined, params: {} })], { anchors: [HERO] }), { edit: (plan) => {
      catalogRows.models = catalogModels.filter((model) => model.modelKey !== SEEDANCE);
      notifyModelOptionsRefresh();
      return plan;
    } }],
  ];
  it.each(WHILE_DRAWING)("参考卡出图的工夫里：%s → 再问一次 %s", async (_name, asksAgain, plan, meanwhile, before) => {
    try {
      await before?.();
      const { asked, sent } = await runBatch(plan, undefined, meanwhile);
      expect(sent.length).toBeGreaterThan(1);
      expect(asked).toEqual([false, asksAgain]);
    } finally { catalogRows.models = catalogModels; }
  }, 60_000);

  it("没保存视频默认、没点名的一镜：主进程推荐变了，原来那张卡不能替新模型点头", async () => {
    await setDefaults({ schemaVersion: 2, byKind: { image: DEFAULTS.byKind.image } });
    const before = getModelCatalogSnapshot().generationRecommendations;
    expect(before.text_to_video.saved).toBeNull();
    expect(before.image_to_video.saved).toBeNull();
    const plan = planOf([seedanceShot({ ...UNPICKED, prompt: "阿泽走进街口" })], { anchors: [HERO] });
    try {
      const { quoted, sent, asked } = await runBatch(plan, undefined, { edit: current => {
        setGenerationRecommendationHealth([before.text_to_video.short[0], before.image_to_video.short[0]].map(choice => ({
          vendorKey: choice.vendorKey, modelKey: choice.modelKey, until: Date.now() + 60_000,
        })));
        refreshHostSnapshot();
        return current;
      } });
      expect(quoted).toHaveLength(2);
      expect(sent).toHaveLength(2);
      const firstQuote = quoted[1]!;
      const nextSend = sent[1];
      const initialChoice = firstQuote.request.kind === 'image_to_video' ? before.image_to_video.short[0] : before.text_to_video.short[0];
      expect({ vendorKey: firstQuote.vendorKey, modelKey: firstQuote.request.extras?.modelKey }).toEqual({ vendorKey: initialChoice.vendorKey, modelKey: initialChoice.modelKey });
      expect(nextSend.request.extras?.modelKey).not.toBe(firstQuote.request.extras?.modelKey);
      expect(asked).toEqual([false, true]);
    } finally { setGenerationRecommendationHealth([]); refreshHostSnapshot(); }
  }, 60_000);

  it("跟默认模型的一镜：自动按参考选方式，手选方式仍是那一份", async () => {
    const referenceBindings = { image_ref: [{ url: "https://assets.example.com/quote/character.png" }] };
    const shot = seedanceShot({ ...UNPICKED, referenceBindings });
    const automatic = await runBatch(planOf([shot]));
    expect(automatic.quoted).toEqual(automatic.sent);
    expect(automatic.sent.map(candidate => summary(candidate.request))).toEqual(["doubao-seedance-2.0 · omni · 720p · 9:16 · 5 秒 · 1 张图"]);
    clearCanvas();
    const manual = await runBatch(planOf([{ ...shot, modeId: "i2v" }]));
    expect(manual.quoted).toEqual(manual.sent);
    expect(manual.sent.map(candidate => summary(candidate.request))).toEqual(["doubao-seedance-2.0 · i2v · 720p · 9:16 · 5 秒 · 1 张图"]);
  });

  // 2026-12-26 真事：创作者说「用 Mini、480p、竖屏」，助手填了，方案里没留住，卡上报的又是第三个数。
  // 从助手填的那一格一路跑到真要发的请求，目录是真的；四条路都要落到同一份。
  const SHOTS = [1, 2].map((index) => ({ prompt: `第 ${index} 段：雨夜的街口`, durationSec: 5 }));
  const MODEL = `${SEEDANCE}@${VENDOR}`;
  const PICK = { media: "video", aspectRatio: "9:16", options: [{ name: "resolution", value: "480p" }] };
  const inApp = () => agentStoryboardLane({
    projectId: "project-quote", documentId: "doc",
    models: catalogModels.map((model) => ({ vendor: model.vendorKey, modelId: model.modelKey })),
    dependencies: (shared) => ({ catalog: createLiveGenerationRuntime(), ...shared }),
  });
  const savedDesigns = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc ?? [];
  const WAYS: Array<[string, () => Promise<unknown>]> = [
    ["软件里的助手，起草时点了 Mini", () => inApp()("draft")({ ...PICK, model: MODEL, variantId: "mini", shots: SHOTS })],
    ["软件里的助手，起草时把 Mini 写进模型名", () => inApp()("draft")({ ...PICK, model: `${SEEDANCE}-mini@${VENDOR}`, shots: SHOTS })],
    ["软件里的助手，先按标准档横屏起了草，再改成 Mini 竖屏", async () => {
      const send = inApp();
      const drafted = await send("draft")({ media: "video", model: MODEL, variantId: "standard", aspectRatio: "16:9", options: [{ name: "resolution", value: "1080p" }], shots: SHOTS });
      expect(drafted).toMatchObject({ ok: true });
      return send("edit")({ operationId: savedDesigns()[0].id, items: [1, 2].map((index) => ({ shotId: `shot-${index}`, variantId: "mini", aspectRatio: "9:16", options: PICK.options })) });
    }],
    ["外部助手，整份方案交过来", async () => {
      const shots = SHOTS.map((shot, index) => ({ index: index + 1, shotKind: "video", anchorIds: [], ...shot, modelKey: SEEDANCE, variantId: "mini", params: { resolution: "480p", aspect_ratio: "9:16" } }));
      await applyCanvasToolCall("propose_storyboard_plan", canvasWriteSemanticInputSchema.parse({ operation: "propose_storyboard_plan", title: "雨夜", anchors: [], shots }));
      return { ok: true };
    }],
  ];
  it.each(WAYS)("助手说「用 Mini、480p、竖屏」（%s）：报的价、卡上写的、真发的都是 Mini 480p", async (_name, write) => {
    expect(await write()).toMatchObject({ ok: true });
    const [design] = savedDesigns();
    const { card, quoted, sent } = await runBatch(design.plan, design.id);
    expect(quoted, differences(quoted, sent).join("；")).toEqual(sent);
    expect(quoted.map((candidate) => summary(candidate!.request))).toEqual(Array(2).fill("doubao-seedance-2.0 · mini · t2v · 480p · 9:16 · 5 秒"));
    expect(card).toEqual(Array(2).fill("Seedance 2.0 Mini · 9:16 · 480p · 5s"));
  }, 60_000);

  // 每一行「生成」上印的价：问的就是按下那一颗要发的那几份（首帧先、镜头后），不是整批那张卡的。
  for (const scenario of SCENARIOS) {
    it(`单按一行：${scenario.name}`, async () => {
      await scenario.before?.();
      const shots = await rowsOf(scenario.plan);
      const asked = await storyboardRowRequests(context(scenario.plan), { shots, cards: scenario.plan.anchors });
      const tidy = (request: ReturnType<typeof requestOf> | null) => withOrdinalImages(request && { ...request, request: asSent(request.request) });
      expect(asked.size).toBe(shots.length + scenario.plan.anchors.length);
      for (const { shot, mode } of shots) {
        const landed = await materializeShotRow(context(scenario.plan), shot, mode);
        const node = (id: string) => canvas().nodes.find((candidate) => candidate.id === id)!;
        const sent: Array<ReturnType<typeof requestOf>> = [];
        if (landed.keyframeNodeId && node(landed.keyframeNodeId).status !== "success") {
          sent.push(requestOf(node(landed.keyframeNodeId), canvas()));
          canvas().updateNode(landed.keyframeNodeId, { status: "success", result: { id: "kf", type: "image", url: "nomi-local://asset/keyframe.png", createdAt: 1 } });
        }
        sent.push(requestOf(node(landed.shotNodeId), canvas()));
        const quoted = asked.get(shotPriceKey(shot))!.map((request) => tidy(request as ReturnType<typeof requestOf> | null));
        expect(quoted, differences(quoted, sent.map(tidy)).join("；")).toEqual(sent.map(tidy));
      }
      for (const anchor of scenario.plan.anchors) expect(asked.get(cardPriceKey(anchor))).toEqual([expect.objectContaining({ vendorKey: VENDOR })]);
    }, 60_000);
  }

  it("写完、改完读到的回执：每一镜都带约价，和真发的那一份在发送键上印的是同一个数；换了档位数跟着变", async () => {
    connectDesktop(true);
    const send = inApp();
    const costs = (reply: { result?: Record<string, unknown> }) => [...(summarizeDraftedShotsForModel(reply.result) ?? "").matchAll(/shotId=(shot-\d)\).*?cost=([^,]+),/g)].map(([, shotId, cost]) => [shotId, cost]);
    const printed = async (index: number) => {
      const [design] = savedDesigns();
      const row = (await rowsOf(design.plan, design.id))[index];
      const landed = await materializeShotRow(context(design.plan, design.id), row.shot, row.mode);
      const sent = requestOf(canvas().nodes.find((node) => node.id === landed.shotNodeId)!, canvas());
      return sendCostPillText(quoteFinalRequest(sent as VendorPriceRequest, readCatalog()) as VendorPriceQuote, "zh-CN", "credits", i18n.t.bind(i18n));
    };
    const drafted = costs(await send("draft")({ ...PICK, model: MODEL, variantId: "standard", shots: SHOTS }));
    expect(drafted).toEqual([["shot-1", await printed(0)], ["shot-2", await printed(1)]]);
    expect(drafted[0][1]).toMatch(/^约 \d.* 积分$/);
    const edited = costs(await send("edit")({ operationId: savedDesigns()[0].id, items: [{ shotId: "shot-2", variantId: "mini" }] }));
    expect(edited).toEqual([["shot-2", await printed(1)]]);
    expect(edited[0][1]).not.toBe(drafted[1][1]);
  }, 60_000);

  /** 外部助手交一份只有一镜的方案。 */
  const propose = async (shot: Record<string, unknown>) => applyCanvasToolCall("propose_storyboard_plan", canvasWriteSemanticInputSchema.parse({
    operation: "propose_storyboard_plan", title: "雨夜", anchors: [], shots: [{ index: 1, shotKind: "video", anchorIds: [], ...SHOTS[0], modelKey: SEEDANCE, ...shot }] }));
  it.each([
    ["没有的档位", { variantId: "turbo" }, /shots\.0\.variantId: .*Use one of: standard, fast, mini/],
    ["台词", { dialogue: "林薇：走吧" }, /dialogue/],
    ["字幕", { subtitle: "走吧" }, /subtitle/],
    ["转场", { transition: { type: "fade" } }, /transition/],
  ])("外部助手填了%s，方案里放不下：当场拒绝并说是哪一格，不收下再丢", async (_name, extra, named) => {
    const refused = await propose(extra).then(() => null, (error: { message?: string; fields?: string }) => error);
    expect(`${refused?.message} ${refused?.fields}`).toMatch(named);
    expect(savedDesigns()).toEqual([]);
  });
});
