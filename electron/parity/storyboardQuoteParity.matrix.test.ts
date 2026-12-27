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
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", async (original) => ({
  ...await original<typeof import("electron")>(),
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (value: string) => Buffer.from(value), decryptString: (value: Buffer) => value.toString() },
}));

// 渲染层读目录走桌面桥；这里接到同一份真目录上，往上的清单投影、默认模型、缓存全走真的。
const catalogRows = vi.hoisted(() => ({ models: [] as Array<{ kind: string }>, vendors: [] as unknown[] }));
vi.mock("../../src/workbench/api/modelCatalogApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/api/modelCatalogApi")>()),
  listWorkbenchModelCatalogModels: async ({ kind }: { kind?: string } = {}) => catalogRows.models.filter((model) => !kind || model.kind === kind),
  listWorkbenchModelCatalogVendors: async () => catalogRows.vendors,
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
import { listModelCatalogModels, listModelCatalogVendors, readCatalog } from "../catalog/catalogStore";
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
import { notifyModelOptionsRefresh, preloadModelOptions } from "../../src/config/modelCatalogCache";
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from "../../src/workbench/project/projectSessionTestHarness";
import { applyCanvasToolCall } from "../../src/workbench/generationCanvas/agent/applyCanvasToolCall";
import { resetClientIdRegistry } from "../../src/workbench/generationCanvas/agent/clientIdRegistry";
import type { PlanShot, StoryboardPlan } from "../../src/workbench/generationCanvas/agent/storyboardPlan";
import type { GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { currentArchetypeVariant } from "../../src/workbench/generationCanvas/nodes/controls/archetypeMeta";
import { buildCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { resolveGenerationReferences } from "../../src/workbench/generationCanvas/runner/generationReferenceResolver";
import type { PriceCandidate } from "../../src/workbench/generationCanvas/spend/useNodePricePreview";
import { useSpendConfirmStore } from "../../src/workbench/generationCanvas/spend/spendConfirm";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { materializeShotRow, runStoryboardBatch, type RowActionContext } from "../../src/workbench/creation/storyboard/exec/storyboardRowActions";
import { storyboardBatchDrafts, storyboardBatchPrice } from "../../src/workbench/creation/storyboard/exec/storyboardRowDrafts";
import { cardPriceKey, shotPriceKey, storyboardRowRequests } from "../../src/workbench/creation/storyboard/exec/storyboardRowPrices";
import { deriveStoryboardRowRuntimes } from "../../src/workbench/creation/storyboard/exec/storyboardRowStatus";
import { useWorkbenchStore } from "../../src/workbench/workbenchStore";

const VENDOR = "apimart";
const NOW = "2026-12-26T00:00:00.000Z";
const world = buildWorld({ projects: [], encryptedApiKeys: { [VENDOR]: makeApiKeyRecordFromPlain("test-key", VENDOR, true, NOW, NOW) } });
const leaveWorld = world.activate();
const catalogModels = listModelCatalogModels();
catalogRows.models = [...catalogModels];
catalogRows.vendors = listModelCatalogVendors();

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

/** 真跑整批：确认卡拿到的价目（报价）、卡上每行写的模型、之后每一波真要发的请求（真发）。供应商用假的：一发就出图。 */
async function runBatch(plan: StoryboardPlan, designId?: string) {
  let card: Array<string | undefined> = [];
  let quoted: readonly PriceCandidate[] = [];
  const sent: Array<ReturnType<typeof requestOf>> = [];
  useSpendConfirmStore.setState({ requestConfirm: async (request) => { quoted = request.price ?? []; card = (request.planRows ?? []).map((row) => row.aside); return true; } });
  dispatch.runPlan.mockReset().mockImplementation(async (scope: GenerationScopePlan) => {
    for (const id of scope.waves.flat()) {
      const { nodes, edges, updateNode } = canvas();
      const node = nodes.find((candidate) => candidate.id === id)!;
      sent.push(requestOf(node, { nodes, edges }));
      updateNode(id, { status: "success", result: { id: `result-${id}`, type: node.kind === "video" ? "video" : "image", url: `nomi-local://asset/made-${id}.png`, createdAt: 1 } });
    }
    return "started";
  });
  await runStoryboardBatch(context(plan, designId), await rowsOf(plan, designId));
  return {
    card,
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
const KEYFRAME = { enabled: true, prompt: "街口全景", modelKey: "gpt-image-2", modelVendor: VENDOR };
/** 先按这份方案落好画布（只摆不生成），再把方案改掉去跑——「先前落过、后来在分镜表里改了」。 */
const landedAs = (plan: StoryboardPlan) => async () => { for (const row of await rowsOf(plan)) await materializeShotRow(context(plan), row.shot, row.mode); };
const nodeWhere = (test: (meta: Record<string, unknown>) => boolean) => canvas().nodes.find((node) => test((node.meta ?? {}) as Record<string, unknown>))!;

/** card = 确认卡每行行尾写的；sends = 真发的每一份（首帧自己一份，卡上和镜头同一行）。 */
type Scenario = { name: string; before?: () => Promise<void>; plan: StoryboardPlan; card: string[]; sends: string[] };
const SCENARIOS: Scenario[] = [
  { name: "六段 Mini、480p、竖屏（2026-12-26 真事）",
    plan: planOf([1, 2, 3, 4, 5, 6].map((index) => seedanceShot({ index, shotId: `shot-${index}` }))),
    card: Array(6).fill("Seedance 2.0 Mini · 480p"),
    sends: Array(6).fill("doubao-seedance-2.0 · mini · t2v · 480p · 9:16 · 5 秒") },
  { name: "行上没写档位、画布上那张选过 Mini：发 Mini，也按 Mini 报",
    before: landedAs(planOf([seedanceShot()])),
    plan: planOf([seedanceShot({ variantId: undefined, params: { resolution: "480p", aspect_ratio: "1:1" } })]),
    card: ["Seedance 2.0 Mini · 480p"],
    sends: ["doubao-seedance-2.0 · mini · t2v · 480p · 1:1 · 5 秒"] },
  { name: "落过标准档横屏，分镜表里改成 Mini 竖屏",
    before: landedAs(planOf([seedanceShot({ variantId: "standard", params: { resolution: "1080p", aspect_ratio: "16:9" } })])),
    plan: planOf([seedanceShot()]),
    card: ["Seedance 2.0 Mini · 480p"],
    sends: ["doubao-seedance-2.0 · mini · t2v · 480p · 9:16 · 5 秒"] },
  { name: "跟着默认模型的一镜",
    plan: planOf([seedanceShot({ modelKey: undefined, modelVendor: undefined, modeId: undefined, variantId: undefined, params: { aspect_ratio: "9:16" } })]),
    card: ["Seedance 2.0 Fast · 720p"],
    sends: ["doubao-seedance-2.0 · t2v · 720p · 9:16 · 5 秒"] },
  { name: "首帧还没出图：先发首帧，镜头按带一张首帧报",
    plan: planOf([seedanceShot({ modeId: "firstlast", keyframe: KEYFRAME })]),
    card: ["Seedance 2.0 Mini · 480p"],
    sends: ["gpt-image-2 · t2i · 1K · auto", "doubao-seedance-2.0 · mini · firstlast · 480p · 9:16 · 5 秒 · 1 张图"] },
  { name: "首帧还没出图、画幅跟整片默认",
    plan: planOf([seedanceShot({ modeId: "firstlast", params: { resolution: "480p" }, keyframe: KEYFRAME })]),
    card: ["Seedance 2.0 Mini · 480p"],
    sends: ["gpt-image-2 · t2i · 1K · auto", "doubao-seedance-2.0 · mini · firstlast · 480p · adaptive · 5 秒 · 1 张图"] },
  { name: "首帧已经出好、镜头还没落",
    before: async () => {
      await landedAs(planOf([seedanceShot({ modeId: "firstlast", keyframe: KEYFRAME })]))();
      canvas().deleteNode(nodeWhere((meta) => meta.storyboardKeyframe !== true).id);
      canvas().updateNode(nodeWhere((meta) => meta.storyboardKeyframe === true).id, { status: "success", result: { id: "kf", type: "image", url: "nomi-local://asset/keyframe.png", createdAt: 1 } });
    },
    plan: planOf([seedanceShot({ modeId: "firstlast", keyframe: KEYFRAME })]),
    card: ["Seedance 2.0 Mini · 480p"],
    sends: ["doubao-seedance-2.0 · mini · firstlast · 480p · 9:16 · 5 秒 · 1 张图"] },
  { name: "首帧关掉了、画布上还留着没出图的那张：只发镜头",
    before: landedAs(planOf([seedanceShot({ modeId: "omni", keyframe: KEYFRAME })])),
    plan: planOf([seedanceShot({ modeId: "omni", keyframe: { ...KEYFRAME, enabled: false } })]),
    card: ["Seedance 2.0 Mini · 480p"],
    sends: ["doubao-seedance-2.0 · mini · t2v · 480p · 9:16 · 5 秒"] },
  { name: "提到一张还没出图的参考卡：先出卡，镜头按带一张参考报；没人提到的卡不出",
    plan: planOf([seedanceShot({ prompt: "阿泽走进街口", modeId: "omni", anchorIds: ["hero", "castle"] })],
      { anchors: [HERO, { ...HERO, id: "castle", kind: "scene", name: "城堡" }] }),
    card: ["GPT Image 2 · 1K", "Seedance 2.0 Mini · 480p"],
    sends: ["gpt-image-2 · t2i · 1K · auto", "doubao-seedance-2.0 · mini · omni · 480p · 9:16 · 5 秒 · 1 张图"] },
  { name: "提到参考卡、方式是文生：切到能收参考的方式，报价按切过之后的",
    plan: planOf([seedanceShot({ prompt: "阿泽走进街口" })], { anchors: [HERO] }),
    card: ["GPT Image 2 · 1K", "Seedance 2.0 Mini · 480p"],
    sends: ["gpt-image-2 · t2i · 1K · auto", "doubao-seedance-2.0 · mini · i2v · 480p · 9:16 · 5 秒 · 1 张图"] },
  { name: "参考卡落过、后来在卡上改了清晰度",
    before: async () => { await runStoryboardBatch(context(planOf([], { anchors: [HERO] })), [], { groupTitle: "参考", placementOnly: true }); },
    plan: planOf([seedanceShot({ prompt: "阿泽走进街口", modeId: "omni" })], { anchors: [{ ...HERO, params: { resolution: "4K" } }] }),
    card: ["GPT Image 2 · 4K", "Seedance 2.0 Mini · 480p"],
    sends: ["gpt-image-2 · t2i · 4K · auto", "doubao-seedance-2.0 · mini · omni · 480p · 9:16 · 5 秒 · 1 张图"] },
  { name: "Seedance 写着 5 秒、换成只有 4 / 6 / 8 秒的 Veo 3.1：按最近的 4 秒报、按 4 秒发",
    before: landedAs(planOf([seedanceShot()])),
    plan: planOf([seedanceShot({ modelKey: "veo3.1-fast-official", variantId: undefined, modeId: undefined, params: { aspect_ratio: "9:16" } })]),
    card: ["Veo 3.1 Fast 官方 · 720p"],
    sends: ["veo3.1-fast-official · t2v · 720p · 9:16 · 4 秒"] },
];

describe("分镜表报价 = 真要发的那一份", () => {
  let session: ProjectSessionTestHarness;
  beforeEach(async () => {
    notifyModelOptionsRefresh();
    session = createProjectSessionTestHarness();
    await session.open("project-quote");
    const store = useWorkbenchStore.getState();
    store.hydrateWorkbenchDocuments([{ id: "doc", version: 1, title: "雨夜", updatedAt: 1, contentJson: { type: "doc", content: [] } }], "doc");
    store.hydrateStoryboardDesigns({});
    clearCanvas();
  });
  afterEach(() => { vi.unstubAllGlobals(); session.dispose(); });
  afterAll(() => { leaveWorld(); world.cleanup(); });

  it("目录里有带档位的模型，矩阵不是空转", () => {
    const seedance = rows.find((row) => row.modelKey === "doubao-seedance-2.0");
    expect(seedance?.archetype.variants?.map((variant) => variant.id)).toEqual(expect.arrayContaining(["standard", "fast", "mini"]));
    expect(rows.length).toBeGreaterThan(20);
  });

  for (const row of rows) {
    for (const mode of row.archetype.modes) {
      if (!modeTransportFor(mode, row.archetype, VENDOR)) continue;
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
    }
  }

  for (const scenario of SCENARIOS) {
    it(`整批走一遍：${scenario.name}`, async () => {
      await scenario.before?.();
      const { card, quoted, sent } = await runBatch(scenario.plan);
      expect(quoted, differences(quoted, sent).join("；")).toEqual(sent);
      expect(sent.map((candidate) => summary(candidate.request))).toEqual(scenario.sends);
      expect(card).toEqual(scenario.card);
    }, 60_000);
  }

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
    expect(card).toEqual(Array(2).fill("Seedance 2.0 Mini · 480p"));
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
    vi.stubGlobal("window", { nomiDesktop: { onboarding: { vendorPricePreview: async (payload: VendorPriceRequest) => quoteFinalRequest(payload, readCatalog()) } } });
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
    expect(drafted[0][1]).toMatch(/\d/);
    const edited = costs(await send("edit")({ operationId: savedDesigns()[0].id, items: [{ shotId: "shot-2", variantId: "mini" }] }));
    expect(edited).toEqual([["shot-2", await printed(1)]]);
    expect(edited[0][1]).not.toBe(drafted[1][1]);
  }, 60_000);

  /** 外部助手交一份只有一镜的方案。 */
  const propose = async (shot: Record<string, unknown>) => applyCanvasToolCall("propose_storyboard_plan", canvasWriteSemanticInputSchema.parse({
    operation: "propose_storyboard_plan", title: "雨夜", anchors: [], shots: [{ index: 1, shotKind: "video", anchorIds: [], ...SHOTS[0], modelKey: SEEDANCE, ...shot }] }));
  it.each([
    ["没有的档位", { variantId: "turbo" }, /shots\.0\.variantId: use one of: standard, fast, mini/],
    ["台词", { dialogue: "林薇：走吧" }, /dialogue/],
    ["字幕", { subtitle: "走吧" }, /subtitle/],
    ["转场", { transition: { type: "fade" } }, /transition/],
  ])("外部助手填了%s，方案里放不下：当场拒绝并说是哪一格，不收下再丢", async (_name, extra, named) => {
    const refused = await propose(extra).then(() => null, (error: { message?: string; fields?: string }) => error);
    expect(`${refused?.message} ${refused?.fields}`).toMatch(named);
    expect(savedDesigns()).toEqual([]);
  });
});
