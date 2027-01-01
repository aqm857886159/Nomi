// 会花钱的入口，每条用真的写素材函数造出它产出的图，走画布自己的出价和真的 runTask，假供应商接住看发了几张。
// 正当的入口被拒、或多发少发一张，这里红。
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createGenerationNode } from "../../src/workbench/generationCanvas/model/graphOps";
import type { GenerationCanvasEdge, GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { approveCanvasRequests } from "../../src/workbench/generationCanvas/runner/approvedCanvasRequest";
import { catalogTaskOf } from "../../src/workbench/generationCanvas/runner/canvasNodeTask";
import { prepareCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { resolveReferencePlacement } from "../../src/workbench/generationCanvas/runner/referenceSlots";
import { freezeRegionEdit, regionEditExecutionNode, type RegionEditRequest } from "../../src/workbench/generationCanvas/regionEdit/regionEdit";
import { encodeMention } from "../../src/workbench/assets/promptMentions";
import { resolveTaskArchetype } from "../../src/workbench/generationCanvas/runner/catalogTaskResolve";
import type { ProjectBinding } from "../shared/projectBinding";
import { runTask } from "../runtime";
import { approvedSend } from "../tasks/approvedRunTestUtils";
import { copyProjectAsset, writeAsset } from "../assets/projectAssetStore";
import { buildWorld, type World } from "../../tests/world";
import { listModelCatalogModels, listModelCatalogVendors } from "../catalog/catalogStore";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";

vi.mock("electron", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { electronStub } = await import("./parityElectronMock");
  return electronStub(mkdtempSync(join(tmpdir(), "nomi-paid-entries-")));
});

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
const nameOf = (bytes: Buffer): string => bytes.subarray(PNG.length).toString();

let world: World;
let leaveWorld: () => void;
let projectId = "";
let otherProjectId = "";
const uploads = new Map<string, string>();
const posted: Array<Record<string, unknown>> = [];

beforeAll(() => {
  const now = new Date().toISOString();
  world = buildWorld({ projects: [{ name: "entries" }, { name: "other" }], encryptedApiKeys: { apimart: makeApiKeyRecordFromPlain("sk-entries", "apimart", true, now, now) } });
  leaveWorld = world.activate();
  [projectId, otherProjectId] = (world.projects as Array<{ id: string }>).map(project => project.id);
  available.models = listModelCatalogModels();
  available.vendors = listModelCatalogVendors();
  vi.stubGlobal("fetch", async (_input: unknown, init: RequestInit = {}) => {
    const json = (payload: unknown) => new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
    if (init.body instanceof FormData) {
      const file = [...init.body.values()].find(value => typeof value !== "string") as Blob;
      const address = `https://up.test/${uploads.size + 1}.png`;
      uploads.set(address, nameOf(Buffer.from(await file.arrayBuffer())));
      return json({ url: address, data: { url: address } });
    }
    if (typeof init.body === "string" && String(init.method).toUpperCase() === "POST") posted.push(JSON.parse(init.body));
    return json({ code: 200, data: [{ task_id: "entry-task", status: "completed" }] });
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
  leaveWorld?.();
  world?.cleanup();
});

type Saved = { id: string; url: string };

/** 写素材的主人函数（导入、截图、裁切、导演台、白板都落到它）。 */
async function save(name: string, meta: Record<string, unknown> = {}, owner = projectId): Promise<Saved> {
  const record = await writeAsset(owner, picture(name), `${name}.png`, "image/png", { kind: "upload", ...meta }) as { id: string; data: { url: string } };
  return { id: record.id, url: record.data.url };
}

const project = (): ProjectBinding => ({ projectId, immutableProjectUuid: `${projectId}-uuid`, projectGeneration: 1 });

function card(id: string, result: { url: string; assetId?: string; thumbnailUrl?: string; providerUrl?: string }): GenerationCanvasNode {
  const node = createGenerationNode({ id, kind: "image", prompt: "card" });
  const full = { id: `result-${id}`, type: "image" as const, createdAt: 1, ...result };
  return { ...node, status: "success", result: full, history: [full] };
}

function shot(meta: Record<string, unknown>, prompt = "draw it", kind: "image" | "video" = "image"): GenerationCanvasNode {
  const node = createGenerationNode({ id: "shot", kind, prompt });
  node.meta = { modelKey: "seedream-5-5", modelVendor: "apimart", vendor: "apimart", archetype: { id: "seedream-5-5", modeId: "edit" }, ...meta };
  return node;
}

const edges = (sources: GenerationCanvasNode[]): GenerationCanvasEdge[] => sources.map((source, order) => ({
  id: `edge-${source.id}`, source: source.id, target: "shot", mode: "reference", order,
}));

/** 供应商请求体里每一张图换回它的名字；上传过的按上传的字节认。 */
const namesOf = (value: unknown): string[] => (Array.isArray(value) ? value : value === undefined ? [] : [value])
  .map(item => typeof item === "string" ? item : String((item as { url?: string }).url))
  .map(address => uploads.get(address) ?? (address.startsWith("data:") ? nameOf(Buffer.from(address.split(",")[1], "base64")) : address));

async function send(request: Parameters<typeof approvedSend>[0]): Promise<Record<string, unknown>> {
  posted.length = 0;
  uploads.clear();
  await runTask(...approvedSend(request) as Parameters<typeof runTask>);
  expect(posted).toHaveLength(1);
  return posted[0];
}

/** 出价和发出走画布自己那两步：批量出价的那一份，点头后原样交给 runTask。 */
async function quoteAndSend(node: GenerationCanvasNode, sources: GenerationCanvasNode[], links: GenerationCanvasEdge[] = edges(sources)) {
  const graph = { nodes: [node, ...sources], edges: links };
  const seen = resolveReferencePlacement(node, graph.nodes, graph.edges).slots.flatMap(slot => slot.fills).length;
  const batch = await approveCanvasRequests({ plan: { waves: [[node.id]], edgesUsed: [] }, graph, projectTarget: project() });
  expect([...batch.unsendable.values()].map(error => error.message)).toEqual([]);
  const approved = batch.shots[0].approved;
  const body = await send({ vendor: "apimart", request: approved.requests[0] });
  return { seen, body };
}

it("导演台和白板的出图（带画布小图地址）连进来，发两张原图", async () => {
  const director = await save("director");
  const board = await save("board");
  const sources = [director, board].map((item, index) => card(`c${index}`, { url: item.url, assetId: item.id, thumbnailUrl: `${item.url}?canvas-preview` }));
  const { seen, body } = await quoteAndSend(shot({}, `${encodeMention(sources[1].result!.thumbnailUrl!)} then ${encodeMention(director.url)}`), sources);
  expect(seen).toBe(2);
  expect(namesOf(body.image_urls)).toEqual(["director", "board"]);
  expect(body.prompt).toBe("@image2 then @image1");
});

it("网页拖进来的图（本机一份，素材库记着来源网址）发一张", async () => {
  const saved = await save("dragged", { originalUrl: "https://web.example/dragged.png" });
  const source = card("web", { url: saved.url, assetId: saved.id, providerUrl: "https://web.example/dragged.png" });
  const { seen, body } = await quoteAndSend(shot({}), [source]);
  expect(seen).toBe(1);
  expect(body.image_urls).toHaveLength(1);
});

it("落盘失败留在卡上的内联图照样发得出", async () => {
  const inline = `data:image/png;base64,${picture("inline").toString("base64")}`;
  const { seen, body } = await quoteAndSend(shot({}), [card("inline", { url: inline })]);
  expect(seen).toBe(1);
  expect(namesOf(body.image_urls)).toEqual(["inline"]);
});

it("从别的项目素材库拖进来的图（复制进本项目）发一张", async () => {
  const elsewhere = await save("elsewhere", {}, otherProjectId);
  const copied = await copyProjectAsset({ sourceProjectId: otherProjectId, targetProjectId: projectId,
    relativePath: decodeURIComponent(elsewhere.url.split(`${otherProjectId}/`)[1]) }) as { id: string; data: { url: string } };
  expect(copied.data.url).toContain(projectId);
  const { body } = await quoteAndSend(shot({}), [card("library", { url: copied.data.url, assetId: copied.id })]);
  expect(namesOf(body.image_urls)).toEqual(["elsewhere"]);
});

it("老项目里小图和原图并排存盘的卡，发原图一张", async () => {
  const saved = await save("legacy");
  const thumbnail = saved.url.replace(/\.png$/, ".preview.jpg");
  const relative = decodeURIComponent(saved.url.split(`${projectId}/`)[1]);
  const file = path.join(String(fs.readdirSync(world.projectsDir, { recursive: true }).find(entry => String(entry).endsWith(relative)) ?? ""));
  fs.writeFileSync(path.join(world.projectsDir, path.dirname(file), path.basename(file).replace(/\.png$/, ".preview.jpg")), picture("small"));
  const source = card("legacy", { url: saved.url, assetId: saved.id, thumbnailUrl: thumbnail });
  const { seen, body } = await quoteAndSend(shot({ referenceImageUrls: [thumbnail] }, encodeMention(thumbnail)), [source]);
  expect(seen).toBe(1);
  expect(namesOf(body.image_urls)).toEqual(["legacy"]);
});

it.each(["gpt-image-2.5-flare", "gpt-image-2.6-flare"])("圈一处改（%s）：原图加圈图一起发得出", async (modelKey) => {
  const saved = await save(`source-${modelKey}`);
  const meta = { modelKey, modelVendor: "apimart", vendor: "apimart" };
  const spec = resolveTaskArchetype(meta)?.regionEdit;
  expect(spec, modelKey).toBeDefined();
  const node = card("edited", { url: saved.url, assetId: saved.id });
  node.meta = meta;
  const paint = `data:image/png;base64,${picture("paint").toString("base64")}`;
  const edit = freezeRegionEdit({ node, size: { width: 1024, height: 1024 }, rect: { x: 0, y: 0, width: 0.5, height: 0.5 }, text: "make it red", meta, spec: spec! }, () => paint) as RegionEditRequest;
  const task = catalogTaskOf(regionEditExecutionNode(node, edit), { nodes: [node], edges: [], projectTarget: project() });
  const prepared = await prepareCatalogTaskRequest(task.node, { ...task.options, regionEdit: edit });
  const body = await send({ vendor: prepared.vendor, request: prepared.request });
  expect(namesOf(body.image_urls)).toEqual([`source-${modelKey}`]);
  expect(namesOf(body[edit.paint.key])).toEqual(["paint"]);
});

it("接力首帧：从上一段视频抽出来落盘的那一帧发得出", async () => {
  const frame = await save("relay-frame");
  vi.stubGlobal("window", { nomiDesktop: { video: { extractFrame: async () => ({ url: frame.url, assetId: frame.id }) } } });
  try {
    const video = createGenerationNode({ id: "previous", kind: "video", prompt: "previous" });
    video.status = "success";
    video.result = { id: "result-video", type: "video", url: `nomi-local://asset/${projectId}/assets/previous.mp4`, createdAt: 1 };
    const node = createGenerationNode({ id: "shot", kind: "video", prompt: "carry on" });
    node.meta = { modelKey: "doubao-seedance-2.5", modelVendor: "apimart", vendor: "apimart", archetype: { id: "seedance-2.5-apimart", modeId: "firstlast" }, modeChosenBy: "human", duration: 5 };
    const graph = { nodes: [node, video], edges: [{ id: "relay", source: video.id, target: node.id, mode: "first_frame" as const, order: 0 }] };
    const task = catalogTaskOf(node, { ...graph, projectTarget: project() });
    const prepared = await prepareCatalogTaskRequest(task.node, task.options);
    const body = await send({ vendor: prepared.vendor, request: prepared.request });
    expect(namesOf(body.image_with_roles)).toEqual(["relay-frame"]);
  } finally {
    vi.stubGlobal("window", undefined);
  }
});

it("两张卡只有同一个网址：发一张", async () => {
  const address = "https://web.example/same.png";
  const sources = ["one", "two"].map(id => card(id, { url: address, assetId: `asset-${id}` }));
  const { seen, body } = await quoteAndSend(shot({}), sources);
  expect({ seen, sent: body.image_urls }).toEqual({ seen: 1, sent: [address] });
});

it.each([
  { name: "来源卡还在", linked: true },
  { name: "只剩存下来的参考清单", linked: false },
])("原图和它的画布小图地址都在清单里（$name）：发一张原图", async ({ linked }) => {
  const saved = await save(`twice-${linked}`);
  const small = `${saved.url}?canvas-preview`;
  const sources = linked ? [card("twice", { url: saved.url, assetId: saved.id, thumbnailUrl: small })] : [];
  const { seen, body } = await quoteAndSend(shot({ referenceImageUrls: [small, saved.url] }, `${encodeMention(small)} then ${encodeMention(saved.url)}`), sources);
  expect({ seen, sent: namesOf(body.image_urls), prompt: body.prompt }).toEqual({ seen: 1, sent: [`twice-${linked}`], prompt: "@image1 then @image1" });
});
