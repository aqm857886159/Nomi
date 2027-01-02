// 付费入口表：一行一个会花钱的入口，从入口自己的函数进去，走真的出价、点头和 runTask，供应商是假的。
// 尺子只有两格：点头那一份里摆了几张（shown），供应商实际收到哪几张（sent，按图的字节认名字）。
// 正当的入口被拒、多发或少发一张，这里红。新增一个会花钱、会带图的入口 = 在 ENTRIES 里加一行。
// 角色图没有单独入口，走素材库（见「别的项目素材库」那行）。
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGenerationNode } from "../../src/workbench/generationCanvas/model/graphOps";
import type { GenerationCanvasEdge, GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { approveCanvasRequests } from "../../src/workbench/generationCanvas/runner/approvedCanvasRequest";
import { catalogTaskOf } from "../../src/workbench/generationCanvas/runner/canvasNodeTask";
import { prepareCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { resolveTaskArchetype } from "../../src/workbench/generationCanvas/runner/catalogTaskResolve";
import { resolveReferencePlacement } from "../../src/workbench/generationCanvas/runner/referenceSlots";
import { freezeRegionEdit, regionEditExecutionNode, type RegionEditRequest } from "../../src/workbench/generationCanvas/regionEdit/regionEdit";
import { encodeMention } from "../../src/workbench/assets/promptMentions";
import { buildWorld, type World } from "../../tests/world";
import { startTextUpstream, reply } from "../../tests/fixtures/textTasks/textUpstream";
import type { ProjectBinding } from "../shared/projectBinding";
import { buildComfyCertificationFixtureParams } from "../shared/comfyCertificationFixtures";
import { spendReferenceKey } from "../shared/contracts/pendingSpendConfirm";
import { approvedSend } from "../tasks/approvedRunTestUtils";
import { copyProjectAsset, writeAsset } from "../assets/projectAssetStore";
import { projectCacheFile } from "../assets/projectCacheFile";
import { runTask, fetchTaskResult } from "../runtime";
import * as runtimeModule from "../runtime";
import { migrateReferenceImageUrlsToEdges } from "../../src/workbench/generationCanvas/model/referenceImageUrlsToEdges";
import { priceCandidateOf } from "../../src/workbench/generationCanvas/spend/useNodePricePreview";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import { tryModel } from "../capabilityCore/modelOnboarding/tryModel";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { removeReferencePicture } from "../../src/workbench/generationCanvas/nodes/referencePicture";
import { generationFailureActions } from "../../src/workbench/observability/generationFailureActions";
import { failedReferenceRef } from "../shared/referenceFailure";
import { claimAppTask } from "../productionRun/appOrder";
import { registerBrowserPromptExtractionIpc } from "../browser/prompt/browserPromptExtractionRun";
import { deconstructVideo } from "../video/deconstructVideo";
import { analyzeComfyWorkflow, buildComfyImportModelMapping, buildImportedWorkflow } from "../catalog/comfyuiWorkflowImport";
import { listModelCatalogModels, listModelCatalogVendors, readCatalog } from "../catalog/catalogStore";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { installFetchCapture, driveEngineB } from "./generationParityTestUtils";

const ipc = vi.hoisted(() => new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>());
const filmFrames = vi.hoisted(() => ({ projectId: "", bytes: new Uint8Array() }));
/** 每一次拿来定指纹的请求：第一份就是他点头的那一份。 */
const approvals = vi.hoisted(() => [] as Array<{ extras?: Record<string, unknown>; params?: Record<string, unknown> }>);
vi.mock("electron", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { electronStub } = await import("./parityElectronMock");
  return { ...electronStub(mkdtempSync(join(tmpdir(), "nomi-paid-entries-"))),
    ipcMain: { handle: (channel: string, handler: (event: unknown, payload: unknown) => Promise<unknown>) => ipc.set(channel, handler), on: () => undefined, removeHandler: () => undefined } };
});
vi.mock("../productionRun/runApprovedAdmission", async (original) => {
  const actual = await original<typeof import("../productionRun/runApprovedAdmission")>();
  return { ...actual, approvedRequestDigest: (payload: Parameters<typeof actual.approvedRequestDigest>[0]) => {
    approvals.push(structuredClone(payload.request) as (typeof approvals)[number]);
    return actual.approvedRequestDigest(payload);
  } };
});
vi.mock("../ipcSenderGuard", async (original) => ({ ...await original<typeof import("../ipcSenderGuard")>(), assertTrustedSender: () => undefined }));
// 付费确认卡：这张表量的是「点了头之后发出去几张」，一律点头。
vi.mock("../capabilityCore/rendererBridge", async (original) => ({
  ...await original<typeof import("../capabilityCore/rendererBridge")>(),
  requestRendererDecision: async () => ({ confirmed: true }),
}));
vi.mock("../appFetch", async (original) => ({ ...await original<typeof import("../appFetch")>(), appFetch: async (input: string, init?: RequestInit) =>
  (await import("../outboundDispatchEvidence")).handOffToNetwork(input, init, () => globalThis.fetch(input, init)) }));
// 拆片子只把切镜、抽帧换成现成的：抽出来的画面照真的那样进项目缓存。
vi.mock("../export/mediaProbe", async (original) => ({ ...await original<typeof import("../export/mediaProbe")>(), probeMediaMetadata: async () => ({ durationSeconds: 2, hasAudio: false }) }));
vi.mock("../video/detectShotCuts", async (original) => ({ ...await original<typeof import("../video/detectShotCuts")>(),
  detectShotCuts: async () => ({ cuts: [], coverage: { detectedCuts: 0, keptCuts: 0, appliedThreshold: 0.1, capped: false, coveredSeconds: 0, durationSeconds: 2 } }) }));
vi.mock("../video/extractVideoFrame", async (original) => ({ ...await original<typeof import("../video/extractVideoFrame")>(),
  resolveVideoLocalPath: async () => ({ filePath: "/unused.mp4", cleanup: () => undefined }),
  extractFilmFrame: async ({ seconds }: { seconds: number }) => projectCacheFile({ projectId: filmFrames.projectId, bucket: "film-frames",
    sourceUrl: "film", recipe: ["frame", String(seconds)], produce: async () => Buffer.from(filmFrames.bytes) }),
}));

const available = vi.hoisted(() => ({
  models: [] as ReturnType<typeof import("../catalog/catalogStore").listModelCatalogModels>,
  vendors: [] as ReturnType<typeof import("../catalog/catalogStore").listModelCatalogVendors>,
}));
vi.mock("../../src/workbench/api/modelCatalogApi", async (original) => ({
  ...(await original<typeof import("../../src/workbench/api/modelCatalogApi")>()),
  listWorkbenchModelCatalogModels: async ({ kind, vendorKey }: { kind?: string; vendorKey?: string } = {}) => available.models.filter(
    model => (!kind || model.kind === kind) && (!vendorKey || model.vendorKey === vendorKey),
  ),
  listWorkbenchModelCatalogVendors: async () => available.vendors,
}));

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
/** 每张图字节不一样，假供应商才认得出发上来的是哪一张。 */
const picture = (name: string): Buffer => Buffer.concat([PNG, Buffer.from(name)]);
const dataUrl = (name: string): string => `data:image/png;base64,${picture(name).toString("base64")}`;
const nameOf = (bytes: Buffer): string => bytes.subarray(PNG.length).toString();

let world: World;
let leaveWorld: () => void;
let upstream: Awaited<ReturnType<typeof startTextUpstream>>;
let projectId = "";
let otherProjectId = "";
const COMFY = { vendorKey: "comfyui-local", modelKey: "entry-selfcheck" };
const uploads = new Map<string, string>();
/** 假供应商收到的每一个发起请求的正文。 */
const received: unknown[] = [];

const COMFY_GRAPH = {
  "1": { class_type: "LoadImage", inputs: { image: "first.png" } },
  "2": { class_type: "LoadImage", inputs: { image: "second.png" } },
  "3": { class_type: "ImageBatch", inputs: { image1: ["1", 0], image2: ["2", 0] } },
  "4": { class_type: "SaveImage", inputs: { images: ["3", 0], filename_prefix: "dual" } },
};
const imported = buildImportedWorkflow(COMFY_GRAPH, analyzeComfyWorkflow(COMFY_GRAPH).suggested);
const workflow = buildComfyImportModelMapping(imported, { modelKey: COMFY.modelKey, labelZh: "selfcheck" });

beforeAll(async () => {
  upstream = await startTextUpstream("openai-compatible", () => reply.text(JSON.stringify({ title: "t", prompt: "p", shotSize: "中景", visual: "v" })));
  const now = new Date().toISOString();
  world = buildWorld({ projects: [{ name: "entries" }, { name: "other" }], encryptedApiKeys: { apimart: makeApiKeyRecordFromPlain("sk-entries", "apimart", true, now, now) },
    catalog: { vendors: [{ key: COMFY.vendorKey, name: "ComfyUI", enabled: true, authType: "none", baseUrlHint: "http://127.0.0.1:8188" }, { key: "reader", name: "Reader", enabled: true, authType: "none", providerKind: "openai-compatible", baseUrlHint: upstream.baseURL }],
      models: [{ vendorKey: "reader", modelKey: "eyes-1", kind: "text", enabled: true, selectable: true }, { ...workflow.model, enabled: true }],
      mappings: [{ ...workflow.mapping, enabled: true }] } });
  leaveWorld = world.activate();
  [projectId, otherProjectId] = (world.projects as Array<{ id: string }>).map(project => project.id);
  available.models = listModelCatalogModels();
  available.vendors = listModelCatalogVendors();
  registerBrowserPromptExtractionIpc(async () => runtimeModule);
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: unknown, init: RequestInit = {}) => {
    const url = String((input as { url?: string })?.url ?? input);
    const json = (payload: unknown) => new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
    if (init.body instanceof FormData) {
      const file = [...init.body.values()].find(value => typeof value !== "string") as Blob;
      const address = url.includes("/upload/image") ? `uploaded-${uploads.size + 1}.png` : `https://up.test/${uploads.size + 1}.png`;
      uploads.set(address, nameOf(Buffer.from(await file.arrayBuffer())));
      return json({ url: address, name: address, data: { url: address } });
    }
    if (typeof init.body === "string" && String(init.method).toUpperCase() === "POST") received.push(JSON.parse(init.body));
    if (url.startsWith(upstream.baseURL)) return realFetch(input as string, init);
    if (url === "https://up.test/result.png") return new Response(new Uint8Array(picture("result")), { status: 200, headers: { "content-type": "image/png" } });
    if (String(init.method ?? "GET").toUpperCase() === "GET") return json({ code: 200, data: { id: "entry-task", status: "completed", result: { images: [{ url: ["https://up.test/result.png"] }], videos: [{ url: ["https://up.test/result.mp4"] }] } } });
    return json({ code: 200, prompt_id: "entry-task", data: [{ task_id: "entry-task", status: "completed" }] });
  });
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await upstream?.close();
  leaveWorld?.();
  world?.cleanup();
});

/** 请求正文里每一张图：上传过的按上传的字节认，内联的按自己的字节认，网址和本机地址就是它自己。 */
function picturesIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(picturesIn);
  if (value && typeof value === "object") return Object.values(value).flatMap(picturesIn);
  if (typeof value !== "string") return [];
  const uploaded = uploads.get(value);
  if (uploaded !== undefined) return [uploaded];
  if (value.startsWith("data:image/")) return [nameOf(Buffer.from(value.split(",")[1], "base64"))];
  return /^(https?|nomi-local):\/\/\S+$/.test(value) ? [value] : [];
}

type Got = { sent: string[]; shown?: number; prompt?: string; lines?: number[]; secondOpenChanged?: boolean; quoted?: number; roles?: number };

/** 一次入口调用期间供应商收到的东西：恰好一个发起请求。 */
async function vendorGot(call: () => Promise<unknown>): Promise<{ sent: string[]; body: Record<string, unknown> }> {
  received.length = 0;
  approvals.length = 0;
  uploads.clear();
  await call();
  expect(received, "供应商收到的发起请求数").toHaveLength(1);
  return { sent: picturesIn(received[0]), body: received[0] as Record<string, unknown> };
}

/** 软件自己开单的那几个入口：点头那一份里摆了几张（拆片子那份里是还没抽出来的画面占位，也各算一张）。 */
const nodded = (keys: string[] = ["referenceImages"]): number => keys.flatMap(key => [(approvals[0]?.extras ?? approvals[0]?.params)?.[key] ?? []].flat()).length;

type Saved = { id: string; url: string };

/** 写素材的主人函数（导入、截图、裁切、导演台、白板都落到它）。 */
async function save(name: string, meta: Record<string, unknown> = {}, owner = projectId): Promise<Saved> {
  const record = await writeAsset(owner, picture(name), `${name}.png`, "image/png", { kind: "upload", ...meta }) as { id: string; data: { url: string } };
  return { id: record.id, url: record.data.url };
}

/** 老版本落在原图旁边的小图。 */
function sideThumbnail(saved: Saved): string {
  const relative = decodeURIComponent(saved.url.split(`${projectId}/`)[1]);
  const file = String(fs.readdirSync(world.projectsDir, { recursive: true }).find(entry => String(entry).endsWith(relative)));
  fs.writeFileSync(path.join(world.projectsDir, path.dirname(file), path.basename(file).replace(/\.png$/, ".preview.jpg")), picture("thumbnail"));
  return saved.url.replace(/\.png$/, ".preview.jpg");
}
const viewOf = (saved: Saved): string => `${saved.url}?canvas-preview`;

const project = (): ProjectBinding => ({ projectId, immutableProjectUuid: `${projectId}-uuid`, projectGeneration: 1 });

function card(id: string, result: { url: string; assetId?: string; thumbnailUrl?: string; providerUrl?: string }): GenerationCanvasNode {
  const node = createGenerationNode({ id, kind: "image", prompt: "card" });
  const full = { id: `result-${id}`, type: "image" as const, createdAt: 1, ...result };
  return { ...node, status: "success", result: full, history: [full] };
}

function shot(meta: Record<string, unknown> = {}, prompt = "draw it"): GenerationCanvasNode {
  const node = createGenerationNode({ id: "shot", kind: "image", prompt });
  node.meta = { modelKey: "seedream-5-5", modelVendor: "apimart", vendor: "apimart", archetype: { id: "seedream-5-5", modeId: "edit" }, ...meta };
  return node;
}

const edges = (sources: GenerationCanvasNode[]): GenerationCanvasEdge[] => sources.map((source, order) => ({
  id: `edge-${source.id}`, source: source.id, target: "shot", mode: "reference", order,
}));

const send = (request: Parameters<typeof approvedSend>[0]) => vendorGot(() => runTask(...approvedSend(request) as Parameters<typeof runTask>));

/** 画布那条路：参考栏摆几张、批量出价那一份点头后原样交给 runTask。 */
async function canvas(node: GenerationCanvasNode, sources: GenerationCanvasNode[] = [], lines = edges(sources)): Promise<Got> {
  const graph = { nodes: [node, ...sources], edges: lines };
  const shown = resolveReferencePlacement(node, graph.nodes, graph.edges).slots.flatMap(slot => slot.fills).length;
  const batch = await approveCanvasRequests({ plan: { waves: [[node.id]], edgesUsed: [] }, graph, projectTarget: project() });
  expect([...batch.unsendable.values()].map(error => error.message)).toEqual([]);
  const request = batch.shots[0].approved.requests[0];
  const roles = [request.extras?.characterReferenceImages ?? []].flat().length;
  const { sent, body } = await send({ vendor: "apimart", request });
  return { shown, sent, ...(node.prompt?.includes("@") ? { prompt: String(body.prompt) } : {}), ...(roles ? { roles } : {}) };
}

/** 单镜发送那条路（接力、圈一处）。 */
async function single(node: GenerationCanvasNode, graph: { nodes: GenerationCanvasNode[]; edges: GenerationCanvasEdge[] }, regionEdit?: RegionEditRequest): Promise<Got> {
  const task = catalogTaskOf(node, { ...graph, projectTarget: project() });
  const prepared = await prepareCatalogTaskRequest(task.node, { ...task.options, ...(regionEdit ? { regionEdit } : {}) });
  return { sent: (await send({ vendor: prepared.vendor, request: prepared.request })).sent };
}

async function regionEdit(modelKey: string, name: string, oldList: boolean): Promise<Got> {
  const source = await save(name);
  const meta = { modelKey, modelVendor: "apimart", vendor: "apimart", referenceImageUrls: oldList ? [sideThumbnail(source), source.url] : [] };
  const spec = resolveTaskArchetype(meta)?.regionEdit;
  const node = card("edited", { url: source.url, assetId: source.id });
  node.meta = meta;
  const edit = freezeRegionEdit({ node, size: { width: 1024, height: 1024 }, rect: { x: 0, y: 0, width: 0.5, height: 0.5 }, text: "make it red", meta, spec: spec! }, () => dataUrl("paint")) as RegionEditRequest;
  const executed = regionEditExecutionNode(node, edit);
  return single(executed, { nodes: [executed], edges: [] }, edit);
}

async function relay(): Promise<Got> {
  const frame = await save("relay");
  vi.stubGlobal("window", { nomiDesktop: { video: { extractFrame: async () => ({ url: frame.url, assetId: frame.id }) } } });
  try {
    const video = createGenerationNode({ id: "previous", kind: "video", prompt: "previous" });
    video.status = "success";
    video.result = { id: "result-video", type: "video", url: `nomi-local://asset/${projectId}/assets/previous.mp4`, createdAt: 1 };
    const node = createGenerationNode({ id: "shot", kind: "video", prompt: "carry on" });
    node.meta = { modelKey: "doubao-seedance-2.5", modelVendor: "apimart", vendor: "apimart", archetype: { id: "seedance-2.5-apimart", modeId: "firstlast" }, modeChosenBy: "human", duration: 5 };
    return await single(node, { nodes: [node, video], edges: [{ id: "relay", source: video.id, target: node.id, mode: "first_frame", order: 0 }] });
  } finally {
    vi.stubGlobal("window", undefined);
  }
}

async function browser(imageUrl: string): Promise<Got> {
  const { sent } = await vendorGot(() => ipc.get("browser:prompt-extraction:run")!({}, {
    vendor: "reader", modelKey: "eyes-1", prompt: "describe", imageUrl, mode: "replicate", projectId: null, pageUrl: "https://photos.example/page", imageSourceUrl: "",
  }));
  return { shown: nodded(), sent };
}

const film = () => `nomi-local://asset/${projectId}/assets/film.mp4`;

async function deconstruct(): Promise<Got> {
  filmFrames.projectId = projectId;
  filmFrames.bytes = new Uint8Array(picture("frame"));
  const { sent } = await vendorGot(async () => {
    const table = await deconstructVideo({ videoUrl: film(), projectId, nodeId: "table-clean", framesPerShot: 1, vision: { vendorKey: "reader", modelKey: "eyes-1" } },
      { origin: { kind: "nomi-ui-click" }, signal: new AbortController().signal });
    expect(table.failedShotIndexes).toEqual([]);
  });
  return { shown: nodded(), sent };
}

/** 认不回原件的那一张：卡上那道和主进程那道点同一个名字；「去掉这张」只拿掉它、不发，之后照发剩下的。 */
async function removeUnresolvable(): Promise<Got> {
  const kept = await save("kept");
  const lost = `nomi-local://asset/${projectId}/assets/imported/lost.preview.jpg`;
  const good = card("src-a", { url: kept.url, assetId: kept.id });
  const broken = { ...card("src-b", { url: "", thumbnailUrl: lost }), title: "林晚" };
  const node = shot({ referenceImageUrls: [kept.url, viewOf(kept)] }, `${encodeMention(lost)} then ${encodeMention(kept.url)}`);
  const graph = { nodes: [node, good, broken], edges: edges([good, broken]) };
  useGenerationCanvasStore.setState({ nodes: graph.nodes, edges: graph.edges });

  const refused = await approveCanvasRequests({ plan: { waves: [[node.id]], edgesUsed: [] }, graph, projectTarget: project() });
  const onCard = [...refused.unsendable.values()].map(error => error.message)[0];
  // 主进程那道：同一张卡的请求里混进这张。
  const alone = await approveCanvasRequests({ plan: { waves: [[node.id]], edgesUsed: [] }, graph: { nodes: [node, good], edges: edges([good]) }, projectTarget: project() });
  const request = structuredClone(alone.shots[0].approved.requests[0]);
  Object.assign(request.extras!, { referenceImages: [kept.url, viewOf(kept), lost], archetypeInput: { image_urls: [kept.url, lost] } });
  received.length = 0;
  const onMain = await send({ vendor: "apimart", request }).then(() => "", (error: Error) => error.message);
  expect([onCard, onMain].map(message => generationFailureActions(message).reason)).toEqual(["找不到「图片2 · 林晚」的原图", "找不到「图片2 · 林晚」的原图"]);

  useGenerationCanvasStore.getState().setNodeStatus(node.id, "error", onCard);
  removeReferencePicture(node.id, failedReferenceRef(onCard)!);
  const now = () => useGenerationCanvasStore.getState();
  const after = now().nodes.find(item => item.id === node.id)!;
  expect(received, "去掉这张不发请求").toHaveLength(0);
  expect(now().edges.map(edge => edge.source)).toEqual(["src-a"]);
  expect(JSON.stringify([after.meta, after.prompt])).not.toContain("lost.preview");
  expect(after.status).not.toBe("error");
  now().undo();
  expect(now().edges.map(edge => edge.source)).toEqual(["src-a", "src-b"]);
  expect(now().nodes.find(item => item.id === node.id)!.prompt).toBe(node.prompt);
  now().redo();
  return canvas(now().nodes.find(item => item.id === node.id)!, [good]);
}

let trials = 0;
/** 一个模型只给试一次（再叫是看上一次的结果），所以每行换一个模型。 */
async function trial(modelKey: string, references: string[], taskKind = "image_edit", key = "referenceImages"): Promise<Got> {
  const { sent } = await vendorGot(async () => {
    const result = await tryModel({ runTask, fetchTaskResult, approvalPolicy: () => ({ mode: "direct" }) } as Parameters<typeof tryModel>[0], {
      vendorKey: "apimart", modelKey, taskKind, prompt: `trial ${++trials}`,
      params: { [key]: key === "image_with_roles" ? references.map(url => ({ url, role: "reference_image" })) : references },
    });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
  });
  return { shown: nodded([key]), sent };
}

/** 连接自检：和自检那一步同样的三件（样图构造、开单、runTask），没走会话界面。 */
async function selfCheck(): Promise<Got> {
  const slots = analyzeComfyWorkflow(COMFY_GRAPH).suggested.images ?? [];
  const fixtures = buildComfyCertificationFixtureParams({ vendorKey: COMFY.vendorKey, modelKey: COMFY.modelKey,
    slots: slots.map(slot => ({ paramKey: slot.paramKey, label: slot.label, mediaKind: "image" as const })) });
  const task = claimAppTask("entry-self-check", { source: { kind: "certification" }, vendor: COMFY.vendorKey, model: COMFY.modelKey,
    kind: imported.taskKind, prompt: "Nomi ComfyUI workflow certification", params: { ...fixtures, modelKey: COMFY.modelKey, modelAlias: COMFY.modelKey } } as Parameters<typeof claimAppTask>[1]);
  const { sent } = await vendorGot(() => task.submit((payload, admission, options) => runTask(payload, admission, options)));
  const made = slots.map(slot => nameOf(Buffer.from(String(fixtures[slot.paramKey]).split(",")[1], "base64")));
  expect(sent).toEqual(made);
  return { shown: nodded(slots.map(slot => slot.paramKey)), sent: sent.map((_, index) => `fixture-${index + 1}`) };
}

/** 外部助手只给素材号：走 Run 那台发动机。这条路没有单独的点头步骤可观察，只量发出的张数。 */
async function byAssetId(times: number): Promise<Got> {
  const reference = { assetId: "asset-external", contentHash: "a".repeat(64), version: 1, kind: "image" as const, role: "reference" as const };
  const capture = installFetchCapture();
  try {
    const record = await driveEngineB(capture, { vendorKey: "apimart", modelId: "seedream-5-5", mode: "image_edit", modeId: "edit", prompt: "draw it", parameters: {},
      references: Array.from({ length: times }, () => reference), referenceUrls: { [spendReferenceKey(reference)]: "https://assets.example.com/external.png" } });
    expect(record.failure).toBeUndefined();
    expect(capture.calls).toHaveLength(1);
    return { sent: picturesIn(record.request?.body) };
  } finally {
    capture.restore();
  }
}

/** 同一个窗口里连好两张参考、复制这张卡、保存：盘上原卡带两根线，副本同样的清单、一根线都没有。然后重开。 */
const copied = (order: "forward" | "reverse", opens: 1 | 2) => async (): Promise<Got> => {
  const urls = [(await save(`${order}-${opens}-red`)).url, (await save(`${order}-${opens}-green`)).url];
  const sources = urls.map((url, index) => card(`src-${index}`, { url }));
  const connected = order === "forward" ? [0, 1] : [1, 0];
  const meta = { referenceImageUrls: connected.map(index => urls[index]) };
  const prompt = `${encodeMention(urls[1])} then ${encodeMention(urls[0])}`;
  const original = shot(meta, prompt);
  const nodes = [original, { ...shot(meta, prompt), id: "copy" }, ...sources];
  const stored = connected.map((index, order): GenerationCanvasEdge => ({ id: `edge-${index}`, source: `src-${index}`, target: "shot", mode: "reference", order }));
  let opened = migrateReferenceImageUrlsToEdges(nodes, stored);
  let secondOpenChanged = false;
  if (opens === 2) {
    const again = migrateReferenceImageUrlsToEdges(opened.nodes, opened.edges);
    secondOpenChanged = again.nodes !== opened.nodes || again.edges !== opened.edges;
    opened = again;
  }
  const got: Got[] = [];
  for (const id of ["shot", "copy"]) {
    const node = opened.nodes.find(candidate => candidate.id === id)!;
    const graph = { nodes: opened.nodes, edges: opened.edges };
    const shown = resolveReferencePlacement(node, graph.nodes, graph.edges).slots.flatMap(slot => slot.fills).length;
    const batch = await approveCanvasRequests({ plan: { waves: [[id]], edgesUsed: [] }, graph, projectTarget: project() });
    expect([...batch.unsendable.values()].map(error => error.message)).toEqual([]);
    const { sent, body } = await send({ vendor: "apimart", request: batch.shots[0].approved.requests[0] });
    // 每轮存的图名字不同，断言只看颜色。
    got.push({ shown, sent: sent.map(name => name.replace(/^.*-/, "")), prompt: String(body.prompt) });
  }
  expect(got[1], "副本和原卡看见的、发出的、词序一样").toEqual(got[0]);
  const lines = ["shot", "copy"].map(id => opened.edges.filter(edge => edge.target === id).length);
  return { ...got[0], lines, ...(opens === 2 ? { secondOpenChanged } : {}) };
};

const written = (linked: boolean) => async (): Promise<Got> => {
  const name = linked ? "written" : "listed";
  const saved = await save(name);
  return canvas(shot({ referenceImageUrls: [viewOf(saved), saved.url] }, `${encodeMention(viewOf(saved))} then ${encodeMention(saved.url)}`),
    linked ? [card(name, { url: saved.url, assetId: saved.id, thumbnailUrl: viewOf(saved) })] : []);
};

/** 同一张来源卡到同一张卡有两条线（老版本盘上真有「角色参考」加「参考」）：两条都留着，摆、报、发都还是一张。 */
const twoLines = (name: string, modes: readonly NonNullable<GenerationCanvasEdge["mode"]>[], make: (prompt: string) => GenerationCanvasNode) => async (): Promise<Got> => {
  const saved = await save(name);
  const source = card(`card-${name}`, { url: saved.url, assetId: saved.id, thumbnailUrl: viewOf(saved) });
  const node = make(encodeMention(viewOf(saved)));
  const lines = (wanted: typeof modes) => wanted.map((mode, order): GenerationCanvasEdge => ({ id: `edge-${order}`, source: source.id, target: node.id, mode, order }));
  const stored = lines(modes);
  const opened = migrateReferenceImageUrlsToEdges([node, source], stored);
  expect(opened.edges, "打开项目不动他的线").toBe(stored);
  const price = (wanted: GenerationCanvasEdge[]) => {
    const asked = priceCandidateOf(node, { nodes: [node, source], edges: wanted }).request!;
    return { pictures: [asked.request.extras?.referenceImages ?? []].flat().length, quote: quoteFinalRequest(asked, readCatalog()) };
  };
  expect(price(stored), "和只有一条线时同一个价").toEqual(price(lines(["character_ref"])));
  return { ...await canvas(node, [source], stored), quoted: price(stored).pictures, lines: [opened.edges.length] };
};
const stillShot = (prompt: string) => shot({}, prompt);
/** 参考格是「角色参考」（按角色编号）的视频型号。 */
const characterShot = (prompt: string): GenerationCanvasNode => {
  const node = createGenerationNode({ id: "shot", kind: "video", prompt });
  node.meta = { modelKey: "doubao-seedance-2.0", modelVendor: "apimart", vendor: "apimart", archetype: { id: "seedance-2-apimart", modeId: "omni" }, modeChosenBy: "human", duration: 5 };
  return node;
};

const ENTRIES: ReadonlyArray<{ entry: string; run: () => Promise<Got>; got: Got }> = [
  { entry: "导演台和白板的出图（带画布缩小视图地址）连进来", got: { shown: 2, sent: ["director", "board"], prompt: "@image2 then @image1" },
    run: async () => {
      const director = await save("director"), board = await save("board");
      const sources = [director, board].map((item, index) => card(`c${index}`, { url: item.url, assetId: item.id, thumbnailUrl: viewOf(item) }));
      return canvas(shot({}, `${encodeMention(viewOf(board))} then ${encodeMention(director.url)}`), sources);
    } },
  { entry: "网页拖进来的图（本机一份，素材库和卡上都记着来源网址）", got: { shown: 1, sent: ["https://web.example/dragged.png"] },
    run: async () => {
      const saved = await save("dragged", { originalUrl: "https://web.example/dragged.png" });
      return canvas(shot(), [card("web", { url: saved.url, assetId: saved.id, providerUrl: "https://web.example/dragged.png" })]);
    } },
  { entry: "落盘失败留在卡上的内联图", got: { shown: 1, sent: ["inline"] },
    run: async () => canvas(shot(), [card("inline", { url: dataUrl("inline") })]) },
  { entry: "别的项目素材库拖进来的图（复制进本项目）", got: { shown: 1, sent: ["elsewhere"] },
    run: async () => {
      const elsewhere = await save("elsewhere", {}, otherProjectId);
      const copied = await copyProjectAsset({ sourceProjectId: otherProjectId, targetProjectId: projectId,
        relativePath: decodeURIComponent(elsewhere.url.split(`${otherProjectId}/`)[1]) }) as { id: string; data: { url: string } };
      return canvas(shot(), [card("library", { url: copied.data.url, assetId: copied.id })]);
    } },
  { entry: "老项目：卡上并排存着原图和旁边的小图", got: { shown: 1, sent: ["legacy"], prompt: "@image1" },
    run: async () => {
      const saved = await save("legacy");
      const small = sideThumbnail(saved);
      return canvas(shot({ referenceImageUrls: [small] }, encodeMention(small)), [card("legacy", { url: saved.url, assetId: saved.id, thumbnailUrl: small })]);
    } },
  { entry: "两张卡只有同一个网址", got: { shown: 1, sent: ["https://web.example/same.png"] },
    run: async () => canvas(shot(), ["one", "two"].map(id => card(id, { url: "https://web.example/same.png", assetId: `asset-${id}` }))) },
  { entry: "外部助手写进画布（带参考选择）：清单里原图和缩小视图，来源卡在", got: { shown: 1, sent: ["written"], prompt: "@image1 then @image1" }, run: written(true) },
  { entry: "外部助手写进画布（带参考选择）：清单里原图和缩小视图，没有来源卡", got: { shown: 1, sent: ["listed"], prompt: "@image1 then @image1" }, run: written(false) },
  { entry: "外部助手只给素材号", got: { sent: ["https://assets.example.com/external.png"] }, run: () => byAssetId(1) },
  { entry: "外部助手只给素材号：同一个素材号写了两遍", got: { sent: ["https://assets.example.com/external.png"] }, run: () => byAssetId(2) },
  ...["gpt-image-2.5-flare", "gpt-image-2.6-flare"].flatMap((model) => [
    { entry: `圈一处改（${model}）`, got: { sent: [`plain-${model}`, "paint"] }, run: () => regionEdit(model, `plain-${model}`, false) },
    { entry: `圈一处改（${model}）：卡上老清单里并排存着原图和小图`, got: { sent: [`old-${model}`, "paint"] }, run: () => regionEdit(model, `old-${model}`, true) },
  ]),
  { entry: "接力首帧（从上一段视频抽帧落盘）", got: { sent: ["relay"] }, run: relay },
  { entry: "浏览器反推提示词（没有项目；单图入口，没有清单可喂）", got: { shown: 1, sent: ["page"] }, run: () => browser(dataUrl("page")) },
  { entry: "拆片子（抽帧进项目缓存）", got: { shown: 1, sent: ["frame"] }, run: deconstruct },
  { entry: "连两张、复制这张卡、重开（先红后绿）", got: { shown: 2, sent: ["red", "green"], prompt: "@image2 then @image1", lines: [2, 2] }, run: copied("forward", 1) },
  { entry: "连两张、复制这张卡、重开（先绿后红）", got: { shown: 2, sent: ["green", "red"], prompt: "@image1 then @image2", lines: [2, 2] }, run: copied("reverse", 1) },
  { entry: "上面那一步再重开一次：什么都不再变（盘也就不写）", got: { shown: 2, sent: ["red", "green"], prompt: "@image2 then @image1", lines: [2, 2], secondOpenChanged: false }, run: copied("forward", 2) },
  { entry: "同一张来源卡两条线（角色参考在前）", got: { shown: 1, quoted: 1, roles: 1, sent: ["two-a"], prompt: "@image1", lines: [2] }, run: twoLines("two-a", ["character_ref", "reference"], stillShot) },
  { entry: "同一张来源卡两条线（参考在前）", got: { shown: 1, quoted: 1, roles: 1, sent: ["two-b"], prompt: "@image1", lines: [2] }, run: twoLines("two-b", ["reference", "character_ref"], stillShot) },
  { entry: "同一张来源卡两条线，型号的参考格按角色编号：角色那一格不送空", got: { shown: 1, quoted: 1, roles: 1, sent: ["two-c"], prompt: "@image1", lines: [2] }, run: twoLines("two-c", ["reference", "character_ref"], characterShot) },
  { entry: "试模型", got: { shown: 1, sent: ["tried"] }, run: () => trial("seedream-5-5", [dataUrl("tried")]) },
  { entry: "试模型：原图和缩小视图并排", got: { shown: 1, sent: ["again"] },
    run: async () => { const saved = await save("again"); return trial("gemini-3-pro-image-preview", [saved.url, viewOf(saved)]); } },
  { entry: "试模型：原图和旁边的小图并排", got: { shown: 1, sent: ["beside"] },
    run: async () => { const saved = await save("beside"); return trial("doubao-seedream-4.5", [sideThumbnail(saved), saved.url]); } },
  { entry: "试模型：角色清单里同一张图写了两种地址", got: { shown: 1, sent: ["roles"] },
    run: async () => { const saved = await save("roles"); return trial("doubao-seedance-2.0", [saved.url, viewOf(saved)], "image_to_video", "image_with_roles"); } },
  { entry: "连接自检（样图是内联字节，没有清单可喂）", got: { shown: 2, sent: ["fixture-1", "fixture-2"] }, run: selfCheck },
  { entry: "画布点发送：清单里原图和缩小视图并排，原图那张卡又连着线", got: { shown: 1, sent: ["wired"] },
    run: async () => {
      const wired = await save("wired");
      return canvas(shot({ referenceImageUrls: [wired.url, viewOf(wired)] }), [card("src-wired", { url: wired.url, assetId: wired.id })]);
    } },
  { entry: "网址只差参数的是两张图（不按名字猜）：卡上连着一张，清单里两张", got: { shown: 2, sent: ["https://cdn.example/pic.png?id=1", "https://cdn.example/pic.png?id=2"] },
    run: async () => {
      const urls = ["https://cdn.example/pic.png?id=1", "https://cdn.example/pic.png?id=2"];
      return canvas(shot({ referenceImageUrls: urls }), [card("src-web-one", { url: urls[0] })]);
    } },
  { entry: "认不回原件的那一张：两道点同一个名，去掉这张后照发其余的", got: { shown: 1, sent: ["kept"], prompt: "then @image1" }, run: removeUnresolvable },
];

describe("付费入口：供应商收到的就是他点头的那几张", () => {
  it.each(ENTRIES)("$entry", async ({ run, got }) => {
    expect(await run()).toEqual(got);
  });
});
