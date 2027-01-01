/**
 * 「放进去的图，界面写了发就真的发」：全部视频和图片档案 × 三个入口（画布卡、分镜行、助手工具）× 三种摆法。
 *
 * 为什么有它：放宽一个模型的单图上限时，全档案都测过，但只测了画布的卡；分镜行走另一段代码，一次没量，
 * 结果一镜放了画面、花了钱，拿回一条和图无关的片子。所以量的单位是「入口 × 摆法」，换个入口不许再漏。
 *
 * 分镜行还多一问：画面是谁放上去的（加号、恢复草稿、整片「先出首帧」、助手补首帧、从别的镜复制）。放法不同，结果得是同一份。
 *
 * 每一格比四样东西（全走真函数，只看拼好的请求，不发、不花钱）：
 *   放进去的 = 界面写在用的 ∪ 界面明说这次不发的（一张都不许悄悄没了）；
 *   界面写在用的 = 报价那份请求里的 = 真要发的那份请求里的，方式也同一个。
 * 界面拦住不让生成的（必填没齐）比第一条。正式组包前拒发的旧输入还要核对界面原因、无报价和未提交。
 *
 * 模型从真目录全量取，不写名单：新接一个自动进来；没有目录行的档案补一行占位目录。
 * 每一行目录都量自动和它的每一种方式，不抽样：几百行 × 几种方式，整份几十秒。
 */
import { createElement, type ChangeEvent, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", async () => {
  const nodeFs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { electronStub } = await import("./parityElectronMock");
  return electronStub(nodeFs.mkdtempSync(path.join(os.tmpdir(), "nomi-picture-entrance-")));
});

// 渲染层读目录走桌面桥；这里接到同一份真目录上，往上的清单投影、默认模型、缓存全走真的。
const bridge = vi.hoisted(() => ({ models: [] as Array<{ kind: string; vendorKey: string }>, vendors: [] as unknown[], entries: [] as readonly unknown[], vendorOrder: [] as string[] }));
vi.mock("../../src/workbench/api/modelCatalogApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/api/modelCatalogApi")>()),
  listWorkbenchModelCatalogModels: async ({ kind, vendorKey }: { kind?: string; vendorKey?: string } = {}) =>
    bridge.models.filter((model) => (!kind || model.kind === kind) && (!vendorKey || model.vendorKey === vendorKey)),
  listWorkbenchModelCatalogVendors: async () => bridge.vendors,
  getWorkbenchAgentModelSnapshot: async (knownRevision?: number) => {
    const revision = getCatalogStoreGeneration();
    return knownRevision === revision ? { revision } : { revision, entries: bridge.entries };
  },
  getWorkbenchModelCatalogHealth: async () => ({ ok: true, counts: {}, byKind: [], issues: [] }),
}));
vi.mock("../../src/workbench/api/vendorPreferenceApi", () => ({ getVendorPreference: async () => ({ schemaVersion: 1, orderedVendorKeys: bridge.vendorOrder }) }));
vi.mock("../../src/workbench/project/workbenchProjectSession", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/project/workbenchProjectSession")>()),
  persistActiveWorkbenchProjectNow: async () => null,
}));

import { buildWorld } from "../../tests/world";
import i18n from "../../src/i18n";
import { readLaneAvailableModels } from "../agentLane/laneDesktopAvailableModels";
import { verbToTransportCall } from "../agentLane/laneVerbTransport";
import { admitPlanCandidate, type PlanCandidate } from "../capabilityCore/executionContract";
import { withFixedCatalog } from "../capabilityCore/generationFixedCatalog.testkit";
import { createPiGenerationTransportAdapterForTest } from "../capabilityCore/generationPlanning.testkit";
import { createGenerationProviderBootstrap } from "../capabilityCore/generationProviderBootstrap";
import { createInMemoryGenerationOperationStore } from "../capabilityCore/mcpGenerationOperationMemoryStore";
import { createGenerationPlanningHandler } from "../capabilityCore/mcpGenerationTools";
import { normalizeAuthoredCandidate, videoCompileOptions } from "../capabilityCore/mcpGenerationVideoResolve";
import { createCatalogModuleRegistry } from "../capabilityCore/moduleCatalogBootstrap";
import { catalogRowSnapshot, setCatalogRowLookup } from "../capabilityCore/modelAdmissionSchema";
import { installCatalogRowLookup } from "../capabilityCore/modelSpecRead";
import type { ProjectLeaseV2 } from "../capabilityCore/projectLease";
import { admitShotIdentity, semanticCandidateFromParams } from "../capabilityCore/semanticGenerationCandidate";
import { deriveUsableVideoModelCandidates } from "../capabilityCore/usableVideoModelCandidates";
import { listModelCatalogModels, listModelCatalogVendors, readCatalog } from "../catalog/catalogStore";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { buildMaterializeShotsPayload } from "../productionRun/multiShotCanvasLanding";
import type { ProductionGenerationShot, ProductionRun } from "../productionRun/productionRunTypes";
import { explainedRefusalOf } from "../shared/generationDefiniteSendRefusal";
import { PARKED_KEY } from "../shared/canvas/canvasReferenceList";
import type { GenerationInvocationContext } from "../shared/agentCapabilities/generationInvocationContext";
import { generationCandidateSchema } from "../shared/agentCapabilities/generationPlanSchemas";
import { writeVerbs } from "../shared/agentCapabilities/verbs/writeVerbs";
import { EVERY_VARIANT, everyBuiltInArchetype, resolveModelArchetype, type ArchetypeMode, type ModelArchetype } from "../shared/modelArchetypes";
import { modeTransportFor } from "../shared/videoCapabilities/modeTransport";
import { resolveTemporalFrameCapability } from "../shared/storyboard/shotFrameResolver";
import { removeShotFrameById, setOpeningGeneratedFrameEnabled, type ShotFrame } from "../shared/storyboard/shotFrames";
import { getCatalogStoreGeneration, notifyModelOptionsRefresh, preloadModelOptions } from "../../src/config/modelCatalogCache";
import { handleCapabilityApply } from "../../src/workbench/capability/capabilityApplyHandler";
import StoryboardFilmFirstFrameSwitch from "../../src/workbench/creation/storyboard/StoryboardFilmFirstFrameSwitch";
import { resolveShotArchetypeMode, shotModelOption } from "../../src/workbench/creation/storyboard/shotRow/shotRowModel";
import { useShotFrameEditing } from "../../src/workbench/creation/storyboard/shotRow/useShotFrameEditing";
import { rowsNeedingOpeningFrame } from "../../src/workbench/creation/storyboard/exec/storyboardFrameActions";
import { materializeShotRow } from "../../src/workbench/creation/storyboard/exec/storyboardRowActions";
import { shotPriceKey, storyboardRowRequests } from "../../src/workbench/creation/storyboard/exec/storyboardRowPrices";
import { deriveStoryboardRowRuntimes } from "../../src/workbench/creation/storyboard/exec/storyboardRowStatus";
import { autoReferencePlan } from "../../src/workbench/creation/storyboard/exec/storyboardAutoReference";
import { loadStoryboardDefaultModels } from "../../src/workbench/creation/storyboard/shotRow/useStoryboardDefaultModel";
import { resetClientIdRegistry } from "../../src/workbench/generationCanvas/agent/clientIdRegistry";
import { shotFrameClientId, type PlanShot, type StoryboardPlan } from "../../src/workbench/generationCanvas/agent/storyboardPlan";
import { duplicateShotAt, editShot, type EditStoryboardPlan } from "../../src/workbench/generationCanvas/agent/storyboardPlanEdits";
import type { GenerationCanvasEdge, GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { applyHumanModeChoice, effectiveArchetypeMode } from "../../src/workbench/generationCanvas/nodes/controls/archetypeMeta";
import { addAssetUrlToNode } from "../../src/workbench/generationCanvas/nodes/nodeAssetWrite";
import { buildCatalogTaskRequest, runCatalogGenerationTask } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { catalogTaskOf } from "../../src/workbench/generationCanvas/runner/canvasNodeTask";
import { resolveReferencePlacement } from "../../src/workbench/generationCanvas/runner/referenceSlots";
import { priceCandidateOf } from "../../src/workbench/generationCanvas/spend/useNodePricePreview";
import { resetGenerationModelDefaultsForTest } from "../../src/workbench/generationCanvas/model/generationModelDefaults";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { classifyGenerationError } from "../../src/workbench/observability/classifyError";
import { normalizePayload } from "../../src/workbench/project/projectNormalize";
import { createDefaultWorkbenchProjectPayload } from "../../src/workbench/project/projectRecordSchema";
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from "../../src/workbench/project/projectSessionTestHarness";
import { useWorkbenchStore } from "../../src/workbench/workbenchStore";

const NOW = "2026-12-31T00:00:00.000Z";
const PROJECT_ID = "proj-picture-entrance";
const FIXTURE_VENDOR = "picture-parity";
type Kind = "video" | "image";

// ── 目录：真目录 + 给没有目录行的档案补一行 ──

const ARCHETYPES = everyBuiltInArchetype().filter((archetype): archetype is ModelArchetype & { kind: Kind } => archetype.kind === "video" || archetype.kind === "image");
type CatalogRow = ReturnType<typeof listModelCatalogModels>[number];
const archetypeOfRow = (row: CatalogRow) => resolveModelArchetype({ modelKey: row.modelKey, vendorKey: row.vendorKey, meta: row.meta }, { variant: EVERY_VARIANT });

const builtIn = buildWorld({ projects: [] });
const leaveBuiltIn = builtIn.activate();
/** 要本机装好命令行工具才许打开的那家，测试里开不了：它的档案走下面的补位行。 */
const vendorKeys = listModelCatalogVendors().map((vendor) => vendor.key).filter((key) => key !== "antigravity-cli");
const covered = new Set(listModelCatalogModels().filter((row) => vendorKeys.includes(row.vendorKey)).map((row) => archetypeOfRow(row)?.id));
leaveBuiltIn();
builtIn.cleanup();

const world = buildWorld({
  projects: [],
  encryptedApiKeys: Object.fromEntries([...vendorKeys, FIXTURE_VENDOR].map((key) => [key, makeApiKeyRecordFromPlain("test-key", key, true, NOW, NOW)])),
  catalog: {
    vendors: [{ key: FIXTURE_VENDOR, name: "补位", enabled: true, baseUrlHint: "http://127.0.0.1:9", authType: "bearer" }, ...vendorKeys.map((key) => ({ key, enabled: true }))],
    models: ARCHETYPES.filter((archetype) => !covered.has(archetype.id)).map((archetype) => ({
      modelKey: archetype.identifierPatterns[0], vendorKey: FIXTURE_VENDOR, labelZh: archetype.label, kind: archetype.kind, enabled: true, selectable: true,
      meta: { archetypeId: archetype.id, adapter: { publicationModes: [...new Set(archetype.modes.map((mode) => modeTransportFor(mode, archetype, FIXTURE_VENDOR)))] } },
    })),
  },
});
const leaveWorld = world.activate();
installCatalogRowLookup(); // 生产里装配期装一次（appIntegration）：只靠目录行认档案的模型要它。
const rowLookup = catalogRowSnapshot(); // 目录全程不变：拿它装好的那一份反复用，不为每一格重拷一遍整本目录。
setCatalogRowLookup(() => rowLookup);
bridge.models = listModelCatalogModels();
bridge.vendors = listModelCatalogVendors();
bridge.entries = readLaneAvailableModels();
const bootstrap = createGenerationProviderBootstrap(readCatalog(), { catalogReader: () => readCatalog() });
const registry = createCatalogModuleRegistry(readCatalog(), { readinessByProvider: bootstrap.readinessByProvider });
const videoCandidates = deriveUsableVideoModelCandidates();
afterAll(() => { leaveWorld(); world.cleanup(); });

type Subject = { label: string; kind: Kind; modelKey: string; vendorKey: string; archetype: ModelArchetype };
const subjects: Subject[] = (bridge.models as unknown as CatalogRow[]).flatMap((row): Subject[] => {
  const archetype = (row.kind === "video" || row.kind === "image") && row.published ? archetypeOfRow(row) : null;
  if (!archetype || archetype.kind !== row.kind) return [];
  return [{ label: `${row.vendorKey}/${row.modelKey}`, kind: row.kind as Kind, modelKey: row.modelKey, vendorKey: row.vendorKey, archetype }];
});

// ── 摆法 ──

type Placement = "只放画面" | "画面加参考" | "只有尾帧";
type Role = "first_frame" | "last_frame" | "reference";
/** `pending`：画面还没出图（`mixed` = 素材和还没出的隔着放）；`unchosen`：镜头没选模型，走设置里保存的默认模型；`repeated`：每张画面都是同一张图。 */
type Given = { placement: Placement; pictures: number; references: number; pending?: boolean | "mixed"; unchosen?: boolean; repeated?: boolean };

const IMAGE_SLOTS: ReadonlySet<string> = new Set(["first_frame", "last_frame", "image_ref"]);
/** 张数取 1、3，和比这个模型写明的最大图片上限多一张（没写上限就放 20 张）。 */
function picturesOver(archetype: ModelArchetype): number {
  const limits = archetype.modes.map((mode) => mode.slots.filter((slot) => IMAGE_SLOTS.has(slot.kind)).reduce((sum, slot) => sum + (slot.max ?? (slot.kind === "image_ref" ? Infinity : 1)), 0));
  const widest = Math.max(0, ...limits.map((limit, index) => Math.min(limit, archetype.modes[index]!.attachmentLimits?.maxImages ?? Infinity, archetype.modes[index]!.maxTotalReferences ?? Infinity)));
  return Number.isFinite(widest) ? widest + 1 : 20;
}
/** 光放一张图就能跑的方式：有收图的格，图片加起来最少要的不超过一张，别的格都可以空着。 */
const takesOnePicture = (mode: ArchetypeMode) => mode.slots.some((slot) => IMAGE_SLOTS.has(slot.kind)) && mode.slots.every((slot) => slot.min === 0 || IMAGE_SLOTS.has(slot.kind))
  && mode.slots.reduce((sum, slot) => sum + slot.min, 0) <= 1;

const assetUrl = (name: string) => `nomi-local://asset/p/${name}.png`;
/** 续写、编辑类方式要的那条源视频。 */
const SOURCE = "source";
const names = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => `${prefix}-${index + 1}`);

// ── 量出来的四样 ──

type Request = { kind: string; extras?: Record<string, unknown> } | null | undefined;
/** `lists`：请求里每个数组各装了哪几张（先后要紧）；`asFrame`：当首帧 / 尾帧发的。 */
type Sent = { mode: string | undefined; media: string[]; lists: string[][]; asFrame: string[] };
type SendAttempt = { sent: Sent | null; error?: Error; run?: (submit: NonNullable<Parameters<typeof runCatalogGenerationTask>[1]["runTask"]>) => ReturnType<typeof runCatalogGenerationTask> };
/**
 * `frames`：只有这几张许当首帧 / 尾帧发（分镜行：参考图是给模型看的样子，不是片子的头尾）。
 * `toDraw`：行上写发、又还没出图的画面有几张；`drawn`：每一处真要替他先出几张（出一张花一张的钱）。
 */
type Measured = { frames?: string[]; toDraw?: number; drawn?: Record<string, number>; given: string[]; using: string[]; notSent: string[]; mode: string | undefined; blocked: boolean; requests: Record<string, Sent | null>; attempts?: Record<string, SendAttempt> };

const nameIn = (url: string) => url.split("/").at(-1)!.replace(/\.[a-z0-9]+$/, "");
const FRAME_KEY = /first|last|^end_/i;
const roleOf = (value: unknown) => String((value as { role?: unknown } | null)?.role ?? "");
/** 请求里真带着的图，按名字。还没出的画面在请求里是占位，`nameOf` 把它换回那张画面的名字。 */
function sentIn(request: Request, nameOf: (name: string) => string = (name) => name): Sent | null {
  if (!request) return null;
  const media = new Set<string>();
  const asFrame = new Set<string>();
  const lists: string[][] = [];
  const walk = (value: unknown, frame = false): string[] => {
    if (typeof value === "string") {
      if (!value.startsWith("nomi-local://")) return [];
      const name = nameOf(nameIn(value));
      media.add(name);
      if (frame) asFrame.add(name);
      return [name];
    }
    if (Array.isArray(value)) {
      // 每一项都写明用途（首帧 / 尾帧 / 参考）的数组，先后只在同一种用途里算数。
      const byRole = new Map<string, string[]>();
      for (const item of value) byRole.set(roleOf(item), [...(byRole.get(roleOf(item)) ?? []), ...walk(item, frame)]);
      lists.push(...byRole.values());
      return [...byRole.values()].flat();
    }
    if (!value || typeof value !== "object") return [];
    return Object.entries(value).flatMap(([key, item]) => walk(item, frame || FRAME_KEY.test(key) || FRAME_KEY.test(roleOf(value))));
  };
  walk(request.extras?.archetypeInput);
  return { mode: (request.extras?.archetype as { modeId?: string } | undefined)?.modeId, media: [...media].sort(), lists, asFrame: [...asFrame].sort() };
}
const canvas = () => useGenerationCanvasStore.getState();
function clearCanvas() {
  resetClientIdRegistry();
  canvas().restoreSnapshot({ nodes: [], edges: [], groups: [] });
}
type Graph = { nodes: GenerationCanvasNode[]; edges: GenerationCanvasEdge[] };
/** 画布节点真要发的那一份（执行器和批量点头都从 `catalogTaskOf` 拿）。把拒绝原因带回对拍。 */
function requestOf(node: GenerationCanvasNode, graph: Graph): SendAttempt {
  const task = catalogTaskOf(node, { ...graph, projectTarget: BINDING });
  try {
    return { sent: sentIn(buildCatalogTaskRequest(task.node, task.options).request) };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return { sent: null, error, run: (runTask) => runCatalogGenerationTask(task.node, { ...task.options, runTask }) };
  }
}
/** 画布上一张卡：参考行写在用的、淡显「不会发」的，和它的报价、请求。 */
function measureCard(subject: Subject, node: GenerationCanvasNode, graph: Graph, given: string[]): Measured {
  const shown = resolveReferencePlacement(node, graph.nodes, graph.edges);
  const mode = effectiveArchetypeMode(subject.archetype, node, graph);
  const linked = graph.edges.filter((edge) => edge.target === node.id).flatMap((edge) => graph.nodes.find((source) => source.id === edge.source)?.result?.url ?? []);
  const inUse = new Set(shown.slots.flatMap((slot) => slot.fills.map((fill) => fill.url)));
  const send = requestOf(node, graph);
  return {
    given, mode: mode.mode.id, blocked: mode.status === "needsInput",
    using: shown.slots.flatMap((slot) => slot.fills.flatMap((fill) => (fill.url ? [nameIn(fill.url)] : []))),
    // 参考行把连着、但没落进格的图也淡显「不会发」（referenceRowModel.unusedUrls），这里同一口径。
    notSent: [...shown.unused, ...linked.filter((url) => !inUse.has(url))].map(nameIn),
    requests: { 报价: sentIn(priceCandidateOf(node, graph).request?.request as Request), 真发: send.sent },
    attempts: { 真发: send },
  };
}

// ── 入口一：画布卡（把图一张张放上去；首尾帧从画布上的图连线进来） ──

function onCanvasCard(subject: Subject, modeId: string | undefined, { placement, pictures, references }: Given): Measured {
  const base = { modelKey: subject.modelKey, modelVendor: subject.vendorKey, vendor: subject.vendorKey, archetype: { id: subject.archetype.id } };
  let node = { id: "card", kind: subject.kind, title: "", prompt: "推门", position: { x: 0, y: 0 },
    meta: modeId ? applyHumanModeChoice(base, subject.archetype, modeId) : base } as GenerationCanvasNode;
  const role: Role | undefined = placement === "只有尾帧" ? "last_frame" : placement === "画面加参考" ? (subject.kind === "video" ? "first_frame" : "reference") : undefined;
  const linked = role ? names("frame", pictures) : [];
  const graph = (): Graph => ({
    nodes: [node, ...linked.map((name) => ({ id: name, kind: "image", title: "", position: { x: 0, y: 0 }, status: "success", meta: {}, result: { id: `r-${name}`, type: "image", url: assetUrl(name), createdAt: 1 } }) as unknown as GenerationCanvasNode)],
    edges: linked.map((name, order) => ({ id: `e-${name}`, source: name, target: "card", mode: role, order }) as GenerationCanvasEdge),
  });
  const refused: string[] = [];
  const uploads = role ? names("ref", references) : names("frame", pictures);
  for (const name of uploads) {
    const outcome = addAssetUrlToNode("card", "image", assetUrl(name), { latestNode: () => node, updateNode: (_id, patch) => { node = { ...node, ...patch } as GenerationCanvasNode; } }, graph());
    if (outcome.status !== "added") refused.push(name); // 当场告诉他放不下，图没上卡。
  }
  const measured = measureCard(subject, node, graph(), [...linked, ...uploads]);
  return { ...measured, notSent: [...measured.notSent, ...refused] };
}

// ── 入口二：分镜行（行上写的、整批问价、这一行落画布后真要发的；整份方案落画布是同一镜的另一条路） ──

async function onStoryboardRow(subject: Subject, modeId: string | undefined, { placement, pictures, references, pending, unchosen, repeated }: Given): Promise<Measured> {
  const frameNames = subject.kind === "video" ? names("frame", pictures) : [];
  const refNames = subject.kind === "video" ? names("ref", references) : names("ref", pictures + references);
  const frames = frameNames.map((id, index): ShotFrame => ({ id, ...(placement === "只有尾帧" ? { role: "last" as const } : {}),
    source: pending === true || (pending === "mixed" && index % 2 === 0) ? { kind: "generate", prompt: "推门", modelKey: "gpt-image-2", modelVendor: "apimart" } : { kind: "asset", binding: { url: assetUrl(repeated ? "frame-1" : id) } } }));
  const shot: PlanShot = {
    index: 1, shotId: "shot-1", shotKind: subject.kind, prompt: "推门", durationSec: subject.kind === "video" ? 5 : 0, anchorIds: [],
    ...(unchosen ? {} : { modelKey: subject.modelKey, modelVendor: subject.vendorKey }), ...(modeId ? { modeId } : {}), ...(frames.length ? { frames } : {}),
    ...(refNames.length ? { referenceBindings: { image_ref: refNames.map((name) => ({ url: assetUrl(name) })) } } : {}),
  };
  return measureStoryboardShot(subject, { title: "放图对拍", anchors: [], shots: [shot] }, refNames, { unchosen, repeated });
}

/** 分镜表里的一行：它写着什么、报价按什么算、单行发和整份方案落画布各拼出什么。 */
async function measureStoryboardShot(subject: Subject, plan: StoryboardPlan, refNames: string[], { unchosen, repeated }: Pick<Given, "unchosen" | "repeated"> = {}): Promise<Measured> {
  const shot = plan.shots[0]!;
  const frameNames = (shot.frames ?? []).map((frame) => frame.id);
  const context = { documentId: "doc", designId: "design", plan, initiator: "user" as const };
  const nameOf = (name: string) => frameNames.find((id) => shotFrameClientId(shot, id) === name) ?? name;
  clearCanvas();
  const [imageModelOptions, videoModelOptions] = await Promise.all([preloadModelOptions("image", "any-published"), preloadModelOptions("video", "any-published")]);
  resetGenerationModelDefaultsForTest({ loaded: true, defaults: unchosen ? { [subject.kind]: { vendorKey: subject.vendorKey, modelKey: subject.modelKey } } : {} });
  const defaultModels = unchosen ? await loadStoryboardDefaultModels(imageModelOptions, videoModelOptions) : {};
  const row = deriveStoryboardRowRuntimes({ plan, designId: "design", nodes: [], imageModelOptions, videoModelOptions, defaultModels })[0]!;
  const option = shotModelOption(subject.kind === "video" ? videoModelOptions : imageModelOptions, shot, null, defaultModels[subject.kind]);
  const display = resolveShotArchetypeMode(option, shot)!.frameDisplay;
  const ignored = new Set(row.exec.ignoredAnchors.map((anchor) => nameIn(anchor.anchorId)));
  const pictureOf = (id: string) => (repeated ? frameNames[0]! : id);
  const measured: Measured = {
    frames: frameNames, given: [...frameNames.map(pictureOf), ...refNames], mode: row.mode?.id, blocked: row.exec.status === "missing-required",
    using: [...display.items.filter((item) => item.included).map((item) => pictureOf(item.frame.id)), ...refNames.filter((name) => !ignored.has(name))],
    notSent: [...display.items.filter((item) => !item.included).map((item) => pictureOf(item.frame.id)), ...refNames.filter((name) => ignored.has(name))],
    requests: {}, attempts: {}, toDraw: display.items.filter((item) => item.included && item.frame.source.kind === "generate").length, drawn: {},
  };
  if (measured.blocked) return measured;
  const quoted = (await storyboardRowRequests(context, { shots: [{ shot, mode: row.mode }], cards: [] })).get(shotPriceKey(shot)) ?? [];
  measured.requests.报价 = sentIn(quoted.at(-1)?.request as Request, nameOf);
  const stills = () => canvas().nodes.filter((node) => typeof node.meta?.storyboardFrameId === "string" && !node.result).length;
  measured.drawn!.报价 = quoted.length - 1;
  if (!measured.toDraw) measured.drawn!["整片「先出首帧」"] = rowsNeedingOpeningFrame({ designId: "design" }, [row]).length;

  // 待生成的画面都出好以后，视频卡自己会拼出什么。
  const landed = (where: string, videoNode: (nodes: readonly GenerationCanvasNode[]) => GenerationCanvasNode | undefined) => {
    const { edges } = canvas();
    const nodes = canvas().nodes.map((node): GenerationCanvasNode => typeof node.meta?.storyboardFrameId === "string"
      ? { ...node, status: "success", result: { id: `r-${node.id}`, type: "image", url: assetUrl(node.meta.storyboardFrameId), createdAt: 1 } } : node);
    const node = videoNode(nodes);
    const attempt = node ? requestOf(node, { nodes, edges }) : { sent: null };
    measured.attempts![where] = attempt;
    measured.requests[where] = attempt.sent;
  };
  const { shotNodeId } = await materializeShotRow(context, shot, row.mode);
  landed("真发", (nodes) => nodes.find((node) => node.id === shotNodeId));
  measured.drawn!.真发 = stills();
  clearCanvas();
  await handleCapabilityApply("production.materialize-storyboard", { projectId: PROJECT_ID, plan });
  landed("整份方案落画布", (nodes) => nodes.find((node) => node.meta?.shotId === shot.shotId && typeof node.meta?.storyboardFrameId !== "string"));
  measured.drawn!.整份方案落画布 = stills();
  return measured;
}

// ── 入口三：助手工具（起草 → 落库前准入 → 主进程落地报文 → 渲染层落地 → 节点） ──

const runWith = (candidate: PlanCandidate, shots: ProductionGenerationShot[] = [{ shotId: "shot-1", candidate, updatedAt: NOW }]): ProductionRun => {
  return {
    schemaVersion: 1, runId: "run-picture", projectId: PROJECT_ID, revision: 1, status: "running", stageId: "generate",
    playbook: { name: "generation.single-shot", version: "1.0.0" }, origin: { host: "nomi" },
    policy: { trustedHosts: [], allowedProviders: [], allowedModels: [], maxSpend: null, maxAttemptsPerJob: 1, minimizeUploads: true },
    budget: { currency: "CNY", authorized: 0, reserved: 0, actual: 0, unsettled: 0, unknownInFlight: 0 }, planVersion: 1, snapshotCursor: 0,
    stages: [], gates: [], jobs: [], artifacts: [],
    generationPlan: { operationId: "run-picture", state: "submitted", candidate, shots, updatedAt: NOW },
    createdAt: NOW, updatedAt: NOW, brief: { goal: "picture entrance parity" },
  } as ProductionRun;
};

async function viaAssistant(subject: Subject, modeId: string | undefined, { placement, pictures, references }: Given): Promise<Measured | { refused: string }> {
  const role: Role | undefined = placement === "只有尾帧" ? "last_frame" : placement === "画面加参考" && subject.kind === "video" ? "first_frame" : undefined;
  const drafted = [...names("frame", pictures).map((assetId) => ({ assetId, ...(role ? { role } : {}) })), ...names("ref", references).map((assetId) => ({ assetId }))];
  const mode = subject.archetype.modes.find((candidate) => candidate.id === modeId);
  let candidate: PlanCandidate;
  try {
    const semantic = semanticCandidateFromParams({
      operationId: "picture",
      params: { prompt: "推门", providerId: subject.vendorKey, modelId: subject.modelKey, kind: subject.kind, references: drafted,
        ...(mode ? { modeId, taskKind: modeTransportFor(mode, subject.archetype, subject.vendorKey) } : {}) },
      candidateFrom: (value) => generationCandidateSchema.parse(value) as PlanCandidate,
      registry,
      resolveAssetReferenceIdentity: (assetId) => ({ contentHash: `hash-${assetId}`, version: 1, kind: "image" as const }),
    });
    candidate = normalizeAuthoredCandidate(semantic, registry, videoCandidates).candidate;
    admitShotIdentity(candidate, registry);
    admitPlanCandidate(candidate, registry, videoCompileOptions(candidate, videoCandidates));
  } catch (error) {
    return { refused: String((error as { code?: unknown }).code ?? (error as Error).message) }; // 没落卡：助手当场收到理由。
  }
  clearCanvas();
  const payload = buildMaterializeShotsPayload(runWith(candidate), { projectRoot: null, resolveReferenceUrl: (_projectId, reference) => assetUrl(reference.assetId) })!;
  await handleCapabilityApply("production.materialize-shots", { ...payload, shots: payload.shots.map((shot) => ({ ...shot, kind: subject.kind })) });
  const node = canvas().nodes.find((candidateNode) => candidateNode.meta?.productionShotId === "shot-1")!;
  return measureCard(subject, node, canvas(), drafted.map((reference) => reference.assetId));
}

// ── 入口四：助手写进分镜表的一行（真动词 → 真准入 → 文稿里的那一行，再按分镜行量） ──

const DOCUMENT = { documentId: "doc", revision: 1, contentHash: "hash" };
const BINDING = { projectId: PROJECT_ID, immutableProjectUuid: "11111111-1111-4111-8111-111111111111", projectGeneration: 1 };
const LEASE = { ...BINDING, version: 2, keyId: "k", algorithm: "HMAC-SHA256", issuer: "nomi-main", canonicalRootDigest: "r", leasePrincipal: "mcp:codex", sessionId: "s",
  connectionNonce: "n", manifestDigest: "m", audience: "nomi-mcp", issuedAt: NOW, expiresAt: "2099-01-01T00:00:00.000Z", nonce: "x", scopeSet: ["generation:create", "generation:plan"],
  scopeHash: "h", revocationEpoch: 0, mac: "mac" } as ProjectLeaseV2;
const operations = createInMemoryGenerationOperationStore();
const lane = createPiGenerationTransportAdapterForTest(BINDING, { leaseFor: () => LEASE, planning: createGenerationPlanningHandler(withFixedCatalog({
  registry, operations, videoModelCandidates: videoCandidates, now: () => NOW,
  requestRenderer: (op, payload) => handleCapabilityApply(op, payload as Record<string, unknown>),
  resolveAssetReferenceIdentity: (_projectId, assetId) => ({ contentHash: `hash-${assetId}`, version: 1, kind: assetId === SOURCE ? "video" as const : "image" as const }),
  resolveStoryboardReferenceUrl: (_projectId, reference) => assetUrl(reference.assetId),
})) });
let turns = 0;
type Reply = { ok: boolean; code?: string; message?: string; result?: Record<string, unknown> };
async function assistantTurn(requestId: string, toolName: "add_shots" | "update_shots", args: Record<string, unknown>, written = true): Promise<Reply> {
  const verb = writeVerbs().find((entry) => entry.name === toolName)!;
  const admitted = verb.schema.parse(verb.prepareArguments ? verb.prepareArguments(args) : args);
  const { call } = verbToTransportCall({ toolCallId: `call-${turns += 1}`, toolName, args: admitted }, bridge.entries as Parameters<typeof verbToTransportCall>[1])!;
  if (!written) return lane.tryExecute(call, new AbortController().signal, {}) as Promise<Reply>;
  const plans = designs().map(({ id, title }) => ({ id, title }));
  return lane.tryExecute(call, new AbortController().signal, { sourceDocument: DOCUMENT, storyboardTarget: { projectId: PROJECT_ID, sourceDocumentId: DOCUMENT.documentId,
    sourceDocumentRevision: 1, sourceDocumentContentHash: "hash", targetKind: "storyboard", requestId, plans } } as GenerationInvocationContext) as Promise<Reply>;
}
const designs = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId[DOCUMENT.documentId] ?? [];

type Written = { firstFrame: boolean; references: number; /** 先写好这一镜，下一句话才放画面。 */ pictureLater?: boolean; /** 写完以后，提示词里点到名字的参考卡出了图，自动补进来。 */ card?: boolean; /** 给的参考是一条源视频。 */ source?: boolean };
/** `told`：回执里说到了首帧图存下但不发。 */
type WrittenRow = Measured & { savedModeId: string | undefined; checkedModeId: string | undefined; carded: boolean; told: boolean };
async function assistantWritesRow(subject: Subject, modeId: string | undefined, { firstFrame, references, pictureLater, card, source }: Written): Promise<WrittenRow | { refused: string }> {
  const store = useWorkbenchStore.getState();
  store.hydrateWorkbenchDocuments([{ id: DOCUMENT.documentId, version: 1, title: "Doc", updatedAt: 1, contentJson: { type: "doc", content: [] } }], DOCUMENT.documentId);
  store.hydrateStoryboardDesigns({});
  const requestId = `request-${turns}`;
  const refNames = source ? [SOURCE] : names("ref", references);
  const picture = { firstFramePrompt: "门前" };
  const drafted = await assistantTurn(requestId, "add_shots", { media: "video", model: `${subject.modelKey}@${subject.vendorKey}`, ...(modeId ? { modeId } : {}),
    shots: [{ title: "推门", prompt: "林薇推门", ...(references ? { references: refNames } : {}), ...(firstFrame && !pictureLater ? picture : {}) }] });
  if (!drafted.ok) return { refused: drafted.message ?? drafted.code ?? "" };
  const designId = designs()[0]!.id;
  if (pictureLater) {
    const revised = await assistantTurn(requestId, "update_shots", { operationId: designId, items: [{ shotId: "shot-1", ...picture }] });
    if (!revised.ok) return { refused: revised.message ?? revised.code ?? "" };
  }
  const saved = designs()[0]!.plan as StoryboardPlan;
  const plan = card ? autoReferencePlan(saved, [{ anchorId: "ref-1", name: "林薇", url: assetUrl("ref-1") }]) : saved;
  const carded = Boolean(card && plan.shots[0]!.referenceBindings?.image_ref?.length);
  if (carded) refNames.push("ref-1");
  const checked = (await operations.read(PROJECT_ID, designId))!.shots?.[0]?.candidate.modeId;
  const measured = await measureStoryboardShot(subject, plan, refNames);
  // 没有画面时，没写用途的图落进首帧那一格就是首帧，不算把参考当了头尾帧。
  return { ...measured, ...(firstFrame ? {} : { frames: undefined }), savedModeId: plan.shots[0]!.modeId, checkedModeId: checked, carded,
    told: JSON.stringify(drafted.result).includes('"field":"firstFramePrompt"') };
}

// ── 判 ──

/**
 * 张数、是哪几张、先后，一次比完：同一个数组里的先后就是片子的先后，换了位置也是发错。
 * 方式：报价和真发永远同一个。界面上的方式只在真有图要发时比——手选了「全能参考」却一张都发不出去时，
 * 行上写着他选的方式、每张都标「这次不发」，请求按文生走；没有图在里面丢，也没有哪一份另算。
 */
function problemsOf({ frames, given, using, notSent, mode, blocked, requests, attempts, toDraw = 0, drawn = {} }: Measured, refused = false): string[] {
  const lost = given.filter((name) => !using.includes(name) && !notSent.includes(name));
  const entries = Object.entries(requests);
  const quoted = entries[0]?.[1];
  return [
    ...(lost.length ? [`悄悄没了 ${lost.join("、")}`] : []),
    ...Object.entries(drawn).filter(([, count]) => count !== toDraw).map(([where, count]) => `行上写要先出 ${toDraw} 张画面，${where}要出 ${count} 张`),
    ...(blocked || refused ? [] : entries.flatMap(([where, sent]) => {
      if (!sent) return [`${where}拼不出请求${attempts?.[where]?.error ? `：${attempts[where].error.message}` : ""}`];
      const shown = [...using].sort();
      const swapped = sent.lists.filter((list) => list.some((name, index) => index > 0 && using.indexOf(list[index - 1]!) > using.indexOf(name)));
      return [
        ...(JSON.stringify(shown) === JSON.stringify(sent.media) ? [] : [`界面写发 [${shown.join("、")}]，${where} [${sent.media.join("、")}]`]),
        ...swapped.map((list) => `界面先后 ${using.join("、")}，${where} ${list.join("、")}`),
        ...sent.asFrame.filter((name) => frames && !frames.includes(name)).map((name) => `${where}把参考 ${name} 当首尾帧发`),
        ...(shown.length === 0 || mode === sent.mode ? [] : [`界面按 ${mode}，${where}按 ${sent.mode}`]),
        ...(quoted && quoted.mode !== sent.mode ? [`报价按 ${quoted.mode}，${where}按 ${sent.mode}`] : []),
      ];
    })),
  ];
}

const ENTRANCES = {
  画布卡: async (...args: [Subject, string | undefined, Given]) => onCanvasCard(...args),
  分镜行: onStoryboardRow,
  助手工具: viaAssistant,
} as const;

type ExpectedRefusal = { refusalCode: "reference-unsendable" | "reference-limit-exceeded"; refusalParams: Record<string, string>; hint: string };

function expectedRefusal(entrance: keyof typeof ENTRANCES, subject: Subject, modeId: string | undefined, given: Given): ExpectedRefusal | undefined {
  // 画布旧连线保留了明确的尾帧用途。这个接入只收首帧，换成文生也不能吞掉旧连线。
  if (entrance === "画布卡" && subject.label === "runway/gemini_omni_flash" && given.placement === "只有尾帧") {
    const refusalParams = { subject: i18n.t("generationCommon.parameters.lastFrame") };
    return { refusalCode: "reference-unsendable", refusalParams, hint: i18n.t("generationCommon.observability.error.referenceUnsendable.hint", refusalParams) };
  }
  // 助手的落地输入会保留全部活跃参考。画布上传会当场拦住加不进去的图，分镜投影也只带该行明写在用的那张。
  const count = given.pictures + given.references;
  const single = subject.archetype.modes.find((mode) => mode.id === "i2v");
  if (entrance === "助手工具" && subject.label === "runway/grok_imagine_1_5" && (!modeId || modeId === "i2v") && single?.maxTotalReferences === 1 && count > 1) {
    const refusalParams = { context: "image", max: "1", count: String(count) };
    return { refusalCode: "reference-limit-exceeded", refusalParams, hint: i18n.t("generationCommon.observability.error.referenceLimitExceeded.hint", { max: refusalParams.max, count }) };
  }
}

async function checkRefusal(measured: Measured, expected: ExpectedRefusal, label: string) {
  const send = measured.attempts?.真发;
  expect(measured.requests, label).toEqual({ 报价: null, 真发: null });
  expect(explainedRefusalOf(send?.error), label).toMatchObject({ refusalCode: expected.refusalCode, refusalParams: expected.refusalParams });
  expect(classifyGenerationError(send!.error!.message), label).toMatchObject({ kind: expected.refusalCode, hint: expected.hint, vendorSide: false });
  const submit = vi.fn(async () => { throw new Error("拒发的生成不应提交"); });
  await expect(send!.run!(submit), label).rejects.toMatchObject({ refusalCode: expected.refusalCode, refusalParams: expected.refusalParams });
  expect(submit, label).not.toHaveBeenCalled();
}

function placementsFor(subject: Subject, modeId: string | undefined, entrance: keyof typeof ENTRANCES): Given[] {
  const over = picturesOver(subject.archetype);
  const only = [...new Set([1, 3, over])].map((pictures): Given => ({ placement: "只放画面", pictures, references: 0 }));
  const unchosen: Given[] = entrance === "分镜行" && !modeId ? [1, 3].map((pictures) => ({ placement: "只放画面", pictures, references: 0, unchosen: true })) : [];
  if (subject.kind === "image") return [...only, { placement: "画面加参考", pictures: 1, references: 1 }, ...unchosen];
  const pending: Given[] = entrance === "分镜行" ? [
    ...unchosen, ...(modeId ? [] : [{ placement: "只放画面", pictures: 1, references: 0, pending: true, unchosen: true } as const]),
    { placement: "只放画面", pictures: 2, references: 0, pending: "mixed" }, { placement: "只放画面", pictures: 3, references: 1, pending: "mixed" },
    { placement: "只放画面", pictures: 1, references: 0, pending: true }, { placement: "只放画面", pictures: 3, references: 0, pending: true },
    { placement: "画面加参考", pictures: 1, references: 1, pending: true }, { placement: "画面加参考", pictures: 3, references: 1 },
    { placement: "只有尾帧", pictures: 1, references: 0, pending: true }, { placement: "只放画面", pictures: 2, references: 0, repeated: true },
  ] : [];
  return [...only, { placement: "画面加参考", pictures: 1, references: 1 }, { placement: "只有尾帧", pictures: 1, references: 0 }, ...pending];
}

let session: ProjectSessionTestHarness;
beforeEach(async () => {
  session = createProjectSessionTestHarness();
  await session.open(PROJECT_ID);
  notifyModelOptionsRefresh();
});
afterEach(() => session.dispose());

it("格子没有空转：每个视频、图片档案都在里面", () => {
  expect([...new Set(ARCHETYPES.map((archetype) => archetype.id))].filter((id) => !subjects.some((subject) => subject.archetype.id === id))).toEqual([]);
});

describe.each(Object.keys(ENTRANCES) as Array<keyof typeof ENTRANCES>)("%s：界面写发的几张 = 报价里的 = 请求里的", (entrance) => {
  it.each(["video", "image"] as const)("%s", async (kind) => {
    const problems: string[] = [];
    const refusals: string[] = [];
    let cells = 0;
    for (const subject of subjects.filter((candidate) => candidate.kind === kind)) {
      for (const modeId of [undefined, ...subject.archetype.modes.map((mode) => mode.id)]) {
        for (const given of placementsFor(subject, modeId, entrance)) {
          cells += 1;
          const label = `${subject.label} ${modeId ? `手动 ${modeId}` : "自动"} · ${given.placement} ${given.pictures}${given.references ? `+${given.references}` : ""}${given.pending ? `（${given.pending === "mixed" ? "素材和待生成混着" : "待生成"}）` : ""}${given.unchosen ? "（没选模型）" : ""}${given.repeated ? "（同一张图）" : ""}`;
          const measured = await ENTRANCES[entrance](subject, modeId, given);
          const refusal = expectedRefusal(entrance, subject, modeId, given);
          // 光放一张图就能跑：没选方式、或手选了这样的方式，这一张都必须发出去。拦下、退回、标「这次不发」都不算。
          const legalGrokPicture = subject.label === "runway/grok_imagine_1_5" && (!modeId || modeId === "i2v") && given.placement !== "只有尾帧" && !refusal;
          const mustSend = legalGrokPicture || (given.placement === "只放画面" && given.pictures === 1 && subject.archetype.modes.some((mode) => (!modeId || mode.id === modeId) && takesOnePicture(mode)));
          if ("refused" in measured) {
            refusals.push(`${label}：${measured.refused}`);
            if (mustSend || refusal) problems.push(`${label}：未走到报价和组包 ${measured.refused}`);
            continue;
          }
          if (refusal) {
            await checkRefusal(measured, refusal, label);
            if (refusal.refusalCode === "reference-unsendable") expect(measured, label).toMatchObject({ using: [], notSent: ["frame-1"] });
          }
          problems.push(...problemsOf(measured, Boolean(refusal)).map((problem) => `${label}：${problem}`));
          if (mustSend && (measured.blocked || measured.using.length !== 1)) problems.push(`${label}：收得了图却${measured.blocked ? "被拦下" : "一张没发"}`);
        }
      }
    }
    expect(cells).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  }, 120_000);
});

it("Runway Grok 旧卡把多余图先放一边后，只报价和发首帧，多余图仍标为这次不发", () => {
  const subject = subjects.find(({ label }) => label === "runway/grok_imagine_1_5")!;
  const node: GenerationCanvasNode = {
    id: "card", kind: "video", title: "", prompt: "推门", position: { x: 0, y: 0 },
    meta: { modelKey: subject.modelKey, modelVendor: subject.vendorKey, referenceImageUrls: [assetUrl("frame-1"), assetUrl("frame-2")],
      [PARKED_KEY]: [assetUrl("frame-2")], archetype: { id: subject.archetype.id, modeId: "i2v", modeChosenBy: "human" } },
  };
  const measured = measureCard(subject, node, { nodes: [node], edges: [] }, ["frame-1", "frame-2"]);
  expect(measured).toMatchObject({ blocked: false, using: ["frame-1"], notSent: ["frame-2"], requests: { 报价: { media: ["frame-1"] }, 真发: { media: ["frame-1"] } } });
  expect(problemsOf(measured)).toEqual([]);
});

/** 实测漏过图、或被误拦的八个：点出名字，分镜行放一张画面、什么方式都不选。 */
it.each([
  "apimart/grok-imagine-video-1.5", "apimart/grok-imagine-1.5-video-apimart", "apimart/Omni-Flash-Ext", "runway/grok_imagine_1_5",
  "apimart/pixverse-v6", "apimart/viduq3", "higgsfield/higgsfield-ai/dop/standard", "higgsfield/higgsfield-ai/dop/turbo",
])("%s：一镜放一张画面，落完节点后的请求里就有这一张", async (label) => {
  const subject = subjects.find((candidate) => candidate.label === label)!;
  for (const given of [{ placement: "只放画面", pictures: 1, references: 0 }, { placement: "只放画面", pictures: 1, references: 0, pending: true }] as Given[]) {
    const measured = await onStoryboardRow(subject, undefined, given);
    expect(measured).toMatchObject({ blocked: false, using: ["frame-1"], requests: { 报价: { media: ["frame-1"] }, 真发: { media: ["frame-1"] }, 整份方案落画布: { media: ["frame-1"] } } });
    expect(problemsOf(measured)).toEqual([]);
  }
});

/**
 * 助手写镜头：没点名方式，行里就不存方式，照放着的画面现算；点名的方式一张画面都收不了、这个模型又有收得了的，也按自动。
 * 起草时核参数用的方式，必须就是行上算出来的那一种——两边各算一份，参数就会按一种核、按另一种发。
 */
it("助手写进分镜表的一行：没人选过的方式不存下来，放的图照样发出去", async () => {
  const problems: string[] = [];
  let cells = 0;
  const written: Record<string, Written> = {
    首帧图: { firstFrame: true, references: 0 }, 一张没写用途的图: { firstFrame: false, references: 1 }, 首帧图加参考: { firstFrame: true, references: 1 },
    先写镜头再补首帧图: { firstFrame: true, references: 0, pictureLater: true }, 带参考的镜头再补首帧图: { firstFrame: true, references: 1, pictureLater: true },
    首帧图加后出图的参考卡: { firstFrame: true, references: 0, card: true },
  };
  for (const subject of subjects.filter((candidate) => candidate.kind === "video")) {
    const { modes } = subject.archetype;
    const pictured = modes.filter((mode) => resolveTemporalFrameCapability(subject.archetype, mode).maxFrames !== 0);
    for (const modeId of [undefined, ...modes.map((mode) => mode.id)]) {
      for (const [name, given] of Object.entries(written)) {
        cells += 1;
        const label = `${subject.label} ${modeId ? `点名 ${modeId}` : "没点名"} · ${name}`;
        // 点名的方式收不了画面、这一镜又放了画面：不采用，按自动。
        const adopted = given.firstFrame && pictured.length && !pictured.some((mode) => mode.id === modeId) ? undefined : modeId;
        const measured = await assistantWritesRow(subject, modeId, given);
        // 参考卡后来补了进来，留着的方式收不了参考：放开回自动，画面也跟着现算。
        const kept = !("refused" in measured) && measured.carded && !modes.find((mode) => mode.id === adopted)?.slots.some((slot) => slot.kind === "image_ref") ? undefined : adopted;
        const mustSend = (given.firstFrame ? 1 : 0) + given.references === 1 && modes.some((mode) => (!kept || mode.id === kept) && takesOnePicture(mode));
        if ("refused" in measured) {
          // 点名的方式非要图不可、第一句话里还没给：照旧当场退回，不算漏图。
          const awaitsPicture = given.pictureLater && modes.some((mode) => mode.id === modeId && mode.slots.some((slot) => slot.min > 0));
          // 一张图都收不了的模型：首帧图照存，行上写用不上，不为它退回整句话。
          const uselessPicture = !pictured.length && !given.references && !modes.some((mode) => mode.id === modeId && mode.slots.some((slot) => slot.min > 0));
          if ((mustSend || uselessPicture) && !awaitsPicture) problems.push(`${label}：收得了图却被退回 ${measured.refused}`);
          continue;
        }
        problems.push(...problemsOf(measured).map((problem) => `${label}：${problem}`));
        if (measured.savedModeId !== kept) problems.push(`${label}：行里存着 ${measured.savedModeId}，应是 ${kept}`);
        if (!given.pictureLater && !measured.carded && measured.checkedModeId !== measured.mode) problems.push(`${label}：参数按 ${measured.checkedModeId} 核，行上按 ${measured.mode} 发`);
        if (mustSend && (measured.blocked || !measured.using.includes(given.firstFrame ? "frame-1" : "ref-1"))) problems.push(`${label}：收得了图却${measured.blocked ? "被拦下" : "一张没发"}`);
      }
    }
  }
  expect(cells).toBeGreaterThan(0);
  expect(problems).toEqual([]);
}, 120_000);

it("没有文稿、助手直接在画布上起草：写了首帧图，它就连着视频、报价和请求里都有它", async () => {
  const problems: string[] = [];
  const videos = subjects.filter(({ kind, archetype }) => kind === "video" && archetype.modes.some(takesOnePicture));
  for (const subject of videos) {
    const drafted = await assistantTurn("canvas", "add_shots", { media: "video", model: `${subject.modelKey}@${subject.vendorKey}`, firstFrameModel: "gpt-image-2@apimart",
      shots: [{ title: "推门", prompt: "推门", firstFramePrompt: "门前" }] }, false);
    const operation = drafted.ok ? await operations.read(PROJECT_ID, (drafted.result?.operation as { operationId: string }).operationId) : null;
    if (!operation?.shots) { problems.push(`${subject.label}：没起草成（${drafted.message ?? drafted.code}）`); continue; }
    clearCanvas();
    const shots = operation.shots.map((shot) => ({ ...shot, updatedAt: NOW }) as ProductionGenerationShot);
    await handleCapabilityApply("production.materialize-shots", buildMaterializeShotsPayload(runWith(shots[0]!.candidate, shots), { projectRoot: null })!);
    const nodes = canvas().nodes.map((node): GenerationCanvasNode => node.kind === "image"
      ? { ...node, status: "success", result: { id: "r-still", type: "image", url: assetUrl("frame-1"), createdAt: 1 } } : node);
    const measured = measureCard(subject, nodes.find((node) => node.kind === "video")!, { nodes, edges: canvas().edges }, ["frame-1"]);
    if (measured.using.join() !== "frame-1") problems.push(`${subject.label}：卡上按 ${measured.mode}，发 [${measured.using.join("、")}]`);
    problems.push(...problemsOf(measured).map((problem) => `${subject.label}：${problem}`));
  }
  expect(problems).toEqual([]);
}, 60_000);

// ── 存盘里的方案（真读口 `normalizePayload`，读盘、存盘都过它） ──

const DESIGN = { documentId: DOCUMENT.documentId, designId: "design" };
const reopened = (shots: readonly unknown[]): StoryboardPlan => {
  const design = { id: "design", documentId: DOCUMENT.documentId, title: "Doc", plan: { title: "Doc", anchors: [], shots }, committed: false, status: "draft",
    sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 };
  const payload = JSON.parse(JSON.stringify({ ...createDefaultWorkbenchProjectPayload(), storyboardDesignsByDocumentId: { [DOCUMENT.documentId]: [design] } })) as unknown;
  const saved = normalizePayload(payload).storyboardDesignsByDocumentId!;
  const store = useWorkbenchStore.getState();
  store.hydrateWorkbenchDocuments([{ id: DOCUMENT.documentId, version: 1, title: "Doc", updatedAt: 1, contentJson: { type: "doc", content: [] } }], DOCUMENT.documentId);
  store.hydrateStoryboardDesigns(saved);
  return saved[DOCUMENT.documentId]![0]!.plan as StoryboardPlan;
};
/** 有「只写文字」的方式、放一张图也能跑的视频模型，和它那个文字方式。 */
const withTextMode = subjects.flatMap((subject) => {
  const text = subject.archetype.modes.find((mode) => mode.slots.length === 0);
  return subject.kind === "video" && text && subject.archetype.modes.some(takesOnePicture) ? [{ subject, text }] : [];
});

it("0.25.2 存下的方案打开：宿主替他存的「文生」不算他选的，首帧图照样在行上、报价和请求里", async () => {
  const problems: string[] = [];
  for (const { subject, text } of withTextMode) {
    // 0.25.2 的助手写一镜、没点名方式，存下来就是这个样子（在那一版代码上跑出来抄的）。
    const plan = reopened([{ index: 1, shotId: "shot-1", shotKind: "video", durationSec: 0, anchorIds: [], prompt: "推门",
      modelKey: subject.modelKey, modelVendor: subject.vendorKey, modeId: text.id, keyframe: { enabled: true, prompt: "门前" } }]);
    const measured = await measureStoryboardShot(subject, plan, []);
    if (measured.blocked || measured.using.length !== 1) problems.push(`${subject.label}：行上按 ${measured.mode}，发 [${measured.using.join("、")}]`);
    problems.push(...problemsOf(measured).map((problem) => `${subject.label}：${problem}`));
  }
  expect(withTextMode.length).toBeGreaterThan(0);
  expect(problems).toEqual([]);
}, 60_000);

it("在这一版里他自己点了文生：再改别的、删掉画面又撤销、存盘重开，都还是文生，行上写这次不发，请求里一张都没有", async () => {
  const problems: string[] = [];
  for (const { subject, text } of withTextMode) {
    reopened([{ index: 1, shotId: "shot-1", shotKind: "video", durationSec: 5, anchorIds: [], prompt: "推门",
      modelKey: subject.modelKey, modelVendor: subject.vendorKey, frames: [{ id: "frame-1", source: { kind: "generate", prompt: "门前" } }] }]);
    editPlan((latest) => editShot(latest, "shot-1", () => ({ modeId: text.id })));
    editPlan((latest) => editShot(latest, "shot-1", () => ({ prompt: "推门进来" })));
    editPlan((latest) => editShot(latest, "shot-1", (shot) => removeShotFrameById(shot, "frame-1").patch));
    if (savedPlan().shots[0]!.frames?.length || !useWorkbenchStore.getState().undoStoryboardPlan(DESIGN.documentId, DESIGN.designId)) problems.push(`${subject.label}：没删掉、或没撤销成`);
    const plan = reopened(savedPlan().shots);
    const measured = await measureStoryboardShot(subject, plan, []);
    if (plan.shots[0]!.modeId !== text.id || measured.using.length || measured.notSent.join() !== "frame-1") {
      problems.push(`${subject.label}：存着 ${plan.shots[0]!.modeId}，发 [${measured.using.join("、")}]，写不发 [${measured.notSent.join("、")}]`);
    }
    problems.push(...problemsOf(measured).map((problem) => `${subject.label}：${problem}`));
  }
  expect(problems).toEqual([]);
}, 60_000);

// ── 画面是谁放上去的（从界面、助手自己的那个口进去，量 store 里落下的那一行） ──

/** 分镜编辑器的写口（`StoryboardPlanEditor.editPlan` 就是这一句）。 */
const editPlan: EditStoryboardPlan = (edit) => useWorkbenchStore.getState().editStoryboardPlan(DESIGN, edit)?.plan ?? null;
const savedPlan = () => designs()[0]!.plan as StoryboardPlan;
/** 挂上分镜行自己的编辑口，按一下它的按钮。 */
async function pressOnRow(button: "addFrame" | "restoreDraft") {
  const shot = savedPlan().shots[0]!;
  const modelOption = shotModelOption(await preloadModelOptions("video", "any-published"), shot, null, null);
  const { archetype, mode, frameDisplay } = resolveShotArchetypeMode(modelOption, shot)!;
  let pressed = false;
  renderToStaticMarkup(createElement(function Row() {
    const editing = useShotFrameEditing({ shot, isImageShot: false, archetype, mode, frameDisplay, modelOption,
      onUpdate: (edit) => editPlan((latest) => editShot(latest, "shot-1", edit))?.shots[0] ?? null });
    if (!pressed) { pressed = true; editing[button](); }
    return null;
  }));
}
/** 挂上整片「先出首帧」，拿它自己接在开关上的那个处理打开。 */
function turnOnFilmFirstFrames() {
  let turnOn = () => {};
  renderToStaticMarkup(createElement(function Bar() {
    const bar = StoryboardFilmFirstFrameSwitch({ plan: savedPlan(), onChange: editPlan }) as ReactElement<{ children: ReactElement<{ onChange: (event: ChangeEvent<HTMLInputElement>) => void }> }>;
    turnOn = () => bar.props.children.props.onChange({ currentTarget: { checked: true } } as ChangeEvent<HTMLInputElement>);
    return null;
  }));
  turnOn();
}
/** 界面上放画面的几下；`fields` = 这一下之前行上还得有什么。 */
const PLACED_BY: Record<string, { fields?: Partial<PlanShot>; place: () => unknown }> = {
  加号: { place: () => pressOnRow("addFrame") },
  恢复草稿: { fields: { inactiveFirstFrameDraft: { prompt: "门前" } }, place: () => pressOnRow("restoreDraft") },
  "整片「先出首帧」": { place: turnOnFilmFirstFrames },
  助手补首帧: { place: () => assistantTurn("placed", "update_shots", { operationId: DESIGN.designId, items: [{ shotId: "shot-1", firstFramePrompt: "门前" }] }) },
  整份方案写回: { place: () => useWorkbenchStore.getState().setStoryboardPlan(
    { ...savedPlan(), shots: savedPlan().shots.map((shot) => ({ ...shot, ...setOpeningGeneratedFrameEnabled(shot, true) })) }, DESIGN.documentId, DESIGN.designId) },
  "整片「先出首帧」以后复制这一镜": { place: () => { turnOnFilmFirstFrames(); editPlan((latest) => ({ ...duplicateShotAt(latest, 0), shots: duplicateShotAt(latest, 0).shots.slice(1) })); } },
};
const rowBefore = (subject: Subject, modeId: string, fields: Partial<PlanShot> = {}) => ({ index: 1, shotId: "shot-1", shotKind: "video", durationSec: 5, anchorIds: [], prompt: "推门",
  modelKey: subject.modelKey, modelVendor: subject.vendorKey, modeId, ...fields });

it("行上存着文生、还没有画面：不管画面是谁放上去的，它都发得出去；撤销退回文生，重做又是放上去的那份", async () => {
  const problems: string[] = [];
  for (const { subject, text } of withTextMode) {
    for (const [way, { fields, place }] of Object.entries(PLACED_BY)) {
      const [before] = reopened([rowBefore(subject, text.id, fields)]).shots;
      await place();
      const plan = savedPlan();
      const measured = await measureStoryboardShot(subject, plan, []);
      const label = `${subject.label} · ${way}`;
      if (measured.blocked || measured.using.length !== 1) problems.push(`${label}：行上按 ${measured.mode}，发 [${measured.using.join("、")}]，写不发 [${measured.notSent.join("、")}]`);
      problems.push(...problemsOf(measured).map((problem) => `${label}：${problem}`));
      const store = useWorkbenchStore.getState();
      while (store.undoStoryboardPlan(DESIGN.documentId, DESIGN.designId));
      if (JSON.stringify(savedPlan().shots[0]) !== JSON.stringify(before)) problems.push(`${label}：撤销没有原样退回，存着 ${savedPlan().shots[0]!.modeId}`);
      while (store.redoStoryboardPlan(DESIGN.documentId, DESIGN.designId));
      if (JSON.stringify(savedPlan().shots) !== JSON.stringify(plan.shots)) problems.push(`${label}：重做不是放上去的那份，存着 ${savedPlan().shots[0]!.modeId}`);
    }
  }
  expect(problems).toEqual([]);
}, 60_000);

/** 不收画面、又非要别的素材不可的方式（续写、编辑一条源视频），而同一个模型有收画面的方式。 */
const withSourceMode = subjects.flatMap((subject) => (subject.kind === "video" && subject.archetype.modes.some(takesOnePicture)
  ? subject.archetype.modes.filter((mode) => mode.slots.length && resolveTemporalFrameCapability(subject.archetype, mode).maxFrames === 0).map((mode) => ({ subject, mode })) : []));

it("续写、编辑类方式：源视频放着就照它发，首帧写这次不发、也不替他出图；还没放，就按图生把首帧发出去", async () => {
  const problems: string[] = [];
  const settle = (label: string, measured: Measured, savedModeId: string | undefined, expected: { using: string[]; modeId: string | undefined }) => {
    if (measured.blocked || measured.using.join() !== expected.using.join() || savedModeId !== expected.modeId) {
      problems.push(`${label}：存着 ${savedModeId}，行上按 ${measured.mode}${measured.blocked ? "（被拦下）" : ""}，发 [${measured.using.join("、")}]，写不发 [${measured.notSent.join("、")}]`);
    }
    problems.push(...problemsOf(measured).map((problem) => `${label}：${problem}`));
  };
  for (const { subject, mode } of withSourceMode) {
    const slot = mode.slots.find(({ min }) => min > 0)!;
    for (const placed of [true, false]) {
      const bindings = placed ? { referenceBindings: { [slot.kind]: [{ url: `nomi-local://asset/p/${SOURCE}.mp4` }] } } : {};
      for (const [way, { fields, place }] of Object.entries(PLACED_BY)) {
        reopened([rowBefore(subject, mode.id, { ...fields, ...bindings })]);
        await place();
        const plan = savedPlan();
        const measured = await measureStoryboardShot(subject, plan, placed ? [SOURCE] : []);
        settle(`${subject.label} ${mode.id} · 源视频${placed ? "已放" : "没放"} · ${way}`, measured, plan.shots[0]!.modeId,
          placed ? { using: [SOURCE], modeId: mode.id } : { using: [plan.shots[0]!.frames?.[0]?.id ?? "没放上"], modeId: undefined });
      }
    }
    const written = await assistantWritesRow(subject, mode.id, { firstFrame: true, references: 1, source: true });
    if ("refused" in written) problems.push(`${subject.label} ${mode.id} · 助手一句话写全：被退回 ${written.refused}`);
    else {
      settle(`${subject.label} ${mode.id} · 助手一句话写全`, written, written.savedModeId, { using: [SOURCE], modeId: mode.id });
      if (!written.told) problems.push(`${subject.label} ${mode.id} · 助手一句话写全：回执没说首帧图不发`);
    }
  }
  expect(withSourceMode.length).toBeGreaterThan(0);
  expect(problems).toEqual([]);
}, 60_000);
