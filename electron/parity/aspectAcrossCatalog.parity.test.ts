/**
 * 画幅在哪都看得见、选得了、发得出去：目录里每个有画幅的模型 × 每个方式。
 *
 * 同一样东西在不同档案里叫 `aspect_ratio` / `aspectRatio` / `ratio` / `size`。谁在界面里自己列一张名单，漏一个
 * 名字就少一批模型，而且不报错。这里不认名字：哪个控件定画面形状只问 `shapeControlKey`，然后真走四步——
 * ① 整片画幅的下拉列得出 ② 卡片底栏那句写得出 ③ 花钱确认卡「拿什么做」写得出 ④ 整片选一个竖的，发给供应商的请求体里是竖的。
 * HTTP 走 fetch 假回执，即梦命令走本地离线夹具。
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rootDir = await vi.hoisted(async () => {
  const { makeTempDir } = await import("../../scripts/_test-temp.mjs");
  return makeTempDir("nomi-aspect-catalog-");
});
vi.mock("electron", async () => {
  const { electronStub } = await import("./parityElectronMock");
  return electronStub(rootDir);
});
vi.mock("../catalog/dreaminaCli", async () => (await import("./parityElectronMock"))
  .dreaminaCliStub(["text2video", "multimodal2video", "text2image", "image2image"]));
vi.mock("../hardenedFetch", async () => (await import("./parityElectronMock")).parityImageFetchStub("https://assets.example.com/aspect/"));
vi.mock("../capabilityCore/rendererBridge", () => ({
  requestRendererDecision: async () => ({ confirmed: true }),
  requestRenderer: async (operation: string) => { throw new Error(`no renderer bridge: ${operation}`); },
}));
const catalogRows = vi.hoisted(() => ({ models: [] as Array<{ kind: string }>, vendors: [] as unknown[] }));
vi.mock("../../src/workbench/api/modelCatalogApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/api/modelCatalogApi")>()),
  listWorkbenchModelCatalogModels: async ({ kind }: { kind?: string } = {}) => catalogRows.models.filter((model) => !kind || model.kind === kind),
  listWorkbenchModelCatalogVendors: async () => catalogRows.vendors,
  getWorkbenchAgentModelSnapshot: async () => ({ revision: 1, entries: readLaneAvailableModels() }),
  getWorkbenchModelCatalogHealth: async () => ({ ok: true, counts: {}, byKind: [], issues: [] }),
}));
vi.mock("../../src/workbench/api/taskApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/api/taskApi")>()),
  canvasOpenRuns: async () => [],
}));

import { buildWorld } from "../../tests/world";
import { readLaneAvailableModels } from "../agentLane/laneDesktopAvailableModels";
import { BUILTIN_VENDOR_SEEDS } from "../catalog/builtinVendorSeeds";
import { listModelCatalogModels, listModelCatalogVendors } from "../catalog/catalogStore";
import { runDreaminaCli } from "../catalog/dreaminaCli";
import { dreaminaStatus } from "../catalog/dreaminaLoginIpc";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { EVERY_VARIANT, rescopeArchetypeVariant, resolveArchetypeVariant, resolveModelArchetype, type ArchetypeMode, type ModelArchetype } from "../shared/modelArchetypes";
import { aspectRatioControlsOf, isAutoOptionValue, placeAspectRatio, readAspectRatioGeometry, shapeControlKey } from "../shared/aspectRatioValue";
import { modeTransportFor } from "../shared/videoCapabilities/modeTransport";
import { variantAllowsMode } from "../shared/videoCapabilities/crossFieldConstraints";
import { driveEngineA, installFetchCapture } from "./generationParityTestUtils";
import { recordFields } from "./outboundRecord";
import i18n from "../../src/i18n";
import type { ModelOption } from "../../src/config/models";
import { findModelOptionByIdentifier } from "../../src/config/modelOptionResolvers";
import { notifyModelOptionsRefresh, preloadModelOptions } from "../../src/config/modelCatalogCache";
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from "../../src/workbench/project/projectSessionTestHarness";
import { resetClientIdRegistry } from "../../src/workbench/generationCanvas/agent/clientIdRegistry";
import type { PlanShot, StoryboardPlan } from "../../src/workbench/generationCanvas/agent/storyboardPlan";
import { setPlanDefaultAspect } from "../../src/workbench/generationCanvas/agent/storyboardShotScope";
import { composerHeadlineSummary, controlDisplayValue } from "../../src/workbench/generationCanvas/nodes/composerHeadlineSummary";
import { resolveRenderedControls } from "../../src/workbench/generationCanvas/nodes/nodeModelArchetype";
import { isParameterControl } from "../../src/workbench/generationCanvas/nodes/controls/parameterControlModel";
import { buildCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { resolveGenerationReferences } from "../../src/workbench/generationCanvas/runner/generationReferenceResolver";
import { nodeMadeWith } from "../../src/workbench/generationCanvas/spend/nodeMadeWith";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { materializeShotRow, type RowActionContext } from "../../src/workbench/creation/storyboard/exec/storyboardRowActions";
import { deriveStoryboardRowRuntimes } from "../../src/workbench/creation/storyboard/exec/storyboardRowStatus";
import { modelDefaultAspect, projectAspectOptions, storyboardBulkAspectOptions } from "../../src/workbench/creation/storyboard/storyboardBulkAspectOptions";

const capture = installFetchCapture();
const NOW = "2026-12-31T00:00:00.000Z";
const world = buildWorld({
  rootDir,
  projects: [],
  catalog: { vendors: ["dreamina", "volcengine_speech"].map((key) => ({ key, enabled: true })) },
  encryptedApiKeys: Object.fromEntries(BUILTIN_VENDOR_SEEDS.map(({ key }) =>
    [key, { ...makeApiKeyRecordFromPlain(`sk-parity-${key}`, key, true, NOW, NOW) }])),
});
const leaveWorld = world.activate();
await dreaminaStatus();
const catalogModels = listModelCatalogModels();
catalogRows.models = catalogModels;
catalogRows.vendors = listModelCatalogVendors();

type Row = { modelKey: string; vendorKey: string; kind: "video" | "image"; archetype: ModelArchetype };
const rows: Row[] = catalogModels
  .filter((model) => model.published && (model.kind === "video" || model.kind === "image"))
  .flatMap((model): Row[] => {
    const archetype = resolveModelArchetype({ modelKey: model.modelKey, vendorKey: model.vendorKey, meta: model.meta }, { variant: EVERY_VARIANT });
    return archetype ? [{ modelKey: model.modelKey, vendorKey: model.vendorKey, kind: model.kind as Row["kind"], archetype }] : [];
  });

type Cell = { row: Row; mode: ArchetypeMode; variantId?: string };
/** 有画幅的格：发得出去、且这个方式里有一个定画面形状的控件。哪个控件只问主人，不认名字。 */
const cells: Cell[] = rows.flatMap((row) => row.archetype.modes.flatMap((declared): Cell[] => {
  if (!modeTransportFor(declared, row.archetype, row.vendorKey)) return [];
  const variant = row.archetype.variants?.find((candidate) => variantAllowsMode(candidate, declared.id));
  const surface = rescopeArchetypeVariant(row.archetype, { variantId: resolveArchetypeVariant(row.archetype, { variantId: variant?.id, modelId: row.modelKey })?.id, modelId: undefined });
  const mode = surface.modes.find((candidate) => candidate.id === declared.id);
  return mode && shapeControlKey(aspectRatioControlsOf(mode.params)) ? [{ row, mode, ...(variant ? { variantId: variant.id } : {}) }] : [];
}));

/** 这个方式做得了的第一个竖画幅（创作者的说法）；一个竖的都没有 → undefined。 */
const portraitOf = (mode: ArchetypeMode): string | undefined => ["9:16", "3:4", "2:3"]
  .find((ratio) => placeAspectRatio({ aspect_ratio: ratio }, aspectRatioControlsOf(mode.params)).outcome === "placed");

const EXTENSION = { first_frame: "png", last_frame: "png", image_ref: "png", video_ref: "mp4", source_video: "mp4", audio_ref: "mp3" } as const;
const requiredBindings = (mode: ArchetypeMode): PlanShot["referenceBindings"] => Object.fromEntries(mode.slots.filter((slot) => slot.min > 0).map((slot) => [slot.kind,
  Array.from({ length: slot.min }, (_, index) => ({ url: `https://assets.example.com/aspect/${slot.kind}-${index + 1}.${EXTENSION[slot.kind]}` }))]));

function planFor({ row, mode, variantId }: Cell): StoryboardPlan {
  const shot: PlanShot = {
    index: 1, shotId: "shot-1", shotKind: row.kind, prompt: "雨夜的街口", durationSec: row.kind === "video" ? 5 : 0, anchorIds: [],
    modelKey: row.modelKey, modelVendor: row.vendorKey, modeId: mode.id, ...(variantId ? { variantId } : {}),
    referenceBindings: requiredBindings(mode),
  };
  return { title: "画幅对拍", anchors: [], shots: [shot] };
}

const optionsOf = async (kind: "image" | "video") => preloadModelOptions(kind, "any-published");
const bulkOptions = (plan: StoryboardPlan, image: readonly ModelOption[], video: readonly ModelOption[]) => projectAspectOptions(plan, image, video);
const canvas = () => useGenerationCanvasStore.getState();

/** 发给供应商的请求体里有没有竖的画面：比例 / 像素串 / 命名档，或分开写的宽高。 */
function sendsPortrait(record: Awaited<ReturnType<typeof driveEngineA>>): boolean {
  const fields = [...recordFields(record)].filter(([path]) => path.startsWith("body."));
  const named = fields.some(([, value]) => {
    const size = readAspectRatioGeometry(value);
    return (size !== null && size.height > size.width) || (typeof value === "string" && /portrait/i.test(value));
  });
  const width = fields.find(([path]) => /(^|\.)width$/.test(path))?.[1];
  const height = fields.find(([path]) => /(^|\.)height$/.test(path))?.[1];
  return named || (Number(height) > Number(width));
}

/**
 * 整份请求今天就发不出去的方式，和画幅无关（不带画幅也发不出去）：④ 只能看到交给主进程的那一份里画幅是竖的。
 * 值 = 失败原话里认得出的一段；哪天发得出去了这条会红，从这里删掉。
 */
const UNSENDABLE: Record<string, string> = {
  // 命令行接入由离线夹具拦住实际发送。
  "dreamina · dreamina-seedance-2.0 · t2v": "即梦 CLI",
  "dreamina · dreamina-seedance-2.0 · multimodal": "即梦 CLI",
  "dreamina · dreamina-image · t2i": "即梦 CLI",
  "dreamina · dreamina-image · i2i": "即梦 CLI",
  // 档案声明了带参考图的方式，这家接入没有对应的发送通道。
  "runway · seedance2 · firstlast": "没有「图生视频」通道",
  "runway · seedance2_fast · firstlast": "没有「图生视频」通道",
  "runway · seedance2_mini · firstlast": "没有「图生视频」通道",
  "runway · wan3 · firstlast": "没有「图生视频」通道",
  "runway · veo3.1 · reference": "没有「图生视频」通道",
  "runway · veo3.1_fast · reference": "没有「图生视频」通道",
  "runway · gemini_omni_flash · reference": "没有「图生视频」通道",
  "runway · happyhorse_1_0 · ref": "发不出：角色参考图",
};

it("dreamina offline fixture refuses commands outside this matrix", async () => {
  for (const args of [["login", "--headless"], ["query_result"], ["user_credit", "--extra"]]) {
    await expect(runDreaminaCli(args)).rejects.toThrow("Unexpected Dreamina CLI operation in offline tests");
  }
});

describe("画幅：目录里每个有画幅的模型都列得出、写得出、发得出", () => {
  let session: ProjectSessionTestHarness;
  beforeEach(async () => {
    notifyModelOptionsRefresh();
    resetClientIdRegistry();
    canvas().restoreSnapshot({ nodes: [], edges: [], groups: [] });
    session = createProjectSessionTestHarness();
    await session.open("project-aspect");
  });
  afterEach(() => session.dispose());
  afterAll(() => {
    capture.restore(); leaveWorld(); world.cleanup();
  });

  it.each(cells)("$row.vendorKey · $row.modelKey · $mode.id", async (cell) => {
    const image = await optionsOf("image");
    const video = await optionsOf("video");
    const option = findModelOptionByIdentifier(cell.row.kind === "image" ? image : video, cell.row.modelKey, cell.row.vendorKey)!;
    expect(option, "目录里找得到这一行").toBeTruthy();
    const portrait = portraitOf(cell.mode);
    const base = planFor(cell);
    const listed = bulkOptions(base, image, video) ?? [];
    const plan = portrait ? setPlanDefaultAspect(base, portrait) : base;
    const context: RowActionContext = { documentId: "doc", designId: "design", plan, initiator: "user" };
    const [runtime] = deriveStoryboardRowRuntimes({ plan, designId: "design", nodes: [], imageModelOptions: image, videoModelOptions: video });
    const landed = await materializeShotRow(context, runtime.shot, runtime.mode);
    const { nodes, edges } = canvas();
    const node = nodes.find((candidate) => candidate.id === landed.shotNodeId)!;
    const graph = { nodes, edges };
    const isImageLike = cell.row.kind === "image";
    const controls = resolveRenderedControls(option, node.meta ?? {}, isImageLike, !isImageLike, { node, graph });
    const shapeKey = shapeControlKey(aspectRatioControlsOf(controls.filter(isParameterControl)));
    const shape = controls.find((control) => control.key === shapeKey);
    const written = shape ? controlDisplayValue(shape, node.meta ?? {}, i18n.t("generationCommon.parameters.auto")) : "";
    const format = { formatSeconds: (value: string) => `${value}s`, autoLabel: i18n.t("generationCommon.parameters.auto"), autoDurationLabel: "auto duration" };
    const headline = composerHeadlineSummary({ isImageLike, isVideoLike: !isImageLike, controls, meta: node.meta ?? {}, ...format }) ?? "";
    const card = (await nodeMadeWith(node, graph))?.params ?? "";

    const wrong: string[] = [];
    if (!listed.length) wrong.push("① 整片画幅一个都列不出");
    else if (portrait && !listed.includes(portrait)) wrong.push(`① 整片画幅没列出 ${portrait}：${listed.join(" ")}`);
    const unplaceable = listed.filter((value) => placeAspectRatio({ aspect_ratio: value }, aspectRatioControlsOf(cell.mode.params)).outcome !== "placed");
    if (unplaceable.length) wrong.push(`① 列了做不了的：${unplaceable.join(" ")}`);
    for (const lng of ["zh-CN", "en"] as const) {
      const autoLabel = i18n.t("generationCommon.parameters.auto", { lng });
      const raw = storyboardBulkAspectOptions(listed, "", autoLabel).map((option) => option.label).filter((label) => label !== autoLabel && /^(auto|adaptive)/i.test(label));
      if (raw.length) wrong.push(`⑤ ${lng} 下拉露出原值：${raw.join(" ")}`);
    }
    if (shape) {
      if (!written || !headline.split(" · ").includes(written)) wrong.push(`② 底栏没写画幅 ${written}：「${headline}」`);
      if (!written || !card.split(" · ").includes(written)) wrong.push(`③ 确认卡没写画幅 ${written}：「${card}」`);
    }
    if (portrait) {
      const { vendor, request } = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, graph) });
      const asked = (request.extras as Record<string, unknown>)[shapeKey!];
      const askedSize = readAspectRatioGeometry(asked);
      if (!askedSize || askedSize.height <= askedSize.width) wrong.push(`④ 选了 ${portrait}，交给主进程的 ${shapeKey} 是 ${String(asked)}`);
      const sent = await driveEngineA(capture, { vendorKey: vendor, kind: request.kind, prompt: request.prompt,
        extras: { ...(request.extras as Record<string, unknown>), projectId: "project-aspect", idempotencyKey: randomUUID() } });
      const known = UNSENDABLE[`${cell.row.vendorKey} · ${cell.row.modelKey} · ${cell.mode.id}`];
      if (known) expect(sent.failure?.message).toContain(known);
      else if (!sent.request) wrong.push(`④ 发不出去：${sent.failure?.message}`);
      else if (!sendsPortrait(sent)) wrong.push(`④ 选了 ${portrait}，请求体里没有竖的：${JSON.stringify(sent.request.body).slice(0, 400)}`);
    }
    expect(wrong, wrong.join("\n")).toEqual([]);
  }, 60_000);

  it("几个模型混用只列大家都做得了的；没有画幅可选的跳过", async () => {
    const image = await optionsOf("image");
    const shot = (index: number, modelKey: string, modelVendor: string): PlanShot => ({ index, shotId: `shot-${index}`, shotKind: "image", prompt: "街口", durationSec: 0, anchorIds: [], modelKey, modelVendor });
    const listed = (...shots: PlanShot[]) => projectAspectOptions({ title: "混用", anchors: [], shots }, image, []);
    const nano = shot(1, "nano-banana-2", "kie");
    const zImage = shot(2, "z-image-turbo", "apimart");
    const comfy = shot(3, "comfyui-txt2img", "comfyui-local");
    expect(listed(nano)).toContain("1:8");
    // 一个叫 aspect_ratio、一个叫 size：交集按比例比，Z-Image 做不了的 1:8 不列。
    expect(listed(nano, zImage)).toEqual(["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"]);
    // 像素写法（`1024x1024`）和比例写法混用，交集不为空。
    expect(listed(zImage, shot(4, "Tongyi-MAI/Z-Image", "modelscope"))).toEqual(["1:1", "4:3", "3:4", "16:9", "9:16"]);
    expect(listed(zImage, comfy)).toEqual(listed(zImage));
    expect(listed(comfy)).toBeNull();
  });

  it.each(cells)("按模型默认（几比几）说的就是发出去的：$row.vendorKey · $row.modelKey · $mode.id", async (cell) => {
    const image = await optionsOf("image");
    const video = await optionsOf("video");
    const plan = planFor(cell);
    const takesPictures = cell.row.kind === "video" && cell.mode.slots.some((slot) => slot.kind !== "audio_ref");
    const rowsOf = (of: StoryboardPlan) => deriveStoryboardRowRuntimes({ plan: of, designId: "design", nodes: [], imageModelOptions: image, videoModelOptions: video });
    const said = modelDefaultAspect(plan, rowsOf(plan), image, video);
    // 带图的视频方式画幅跟着图走，不写数。
    if (takesPictures) return expect(said).toBeNull();
    const controls = aspectRatioControlsOf(cell.mode.params);
    const key = shapeControlKey(controls)!;
    if (controls.find((control) => control.key === key)!.defaultValue === undefined) return expect(said).toBeNull();
    const unset = setPlanDefaultAspect(plan, "");
    const context: RowActionContext = { documentId: "doc", designId: "design", plan: unset, initiator: "user" };
    const [runtime] = deriveStoryboardRowRuntimes({ plan: unset, designId: "design", nodes: [], imageModelOptions: image, videoModelOptions: video });
    const landed = await materializeShotRow(context, runtime.shot, runtime.mode);
    const { nodes, edges } = canvas();
    const node = nodes.find((candidate) => candidate.id === landed.shotNodeId)!;
    const asked = (buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, { nodes, edges }) }).request.extras as Record<string, unknown>)[key];
    expect(said, `发出去的是 ${String(asked)}`).not.toBeNull();
    if (said === "auto") expect(isAutoOptionValue(String(asked))).toBe(true);
    else expect(placeAspectRatio({ aspect_ratio: said! }, controls).parameters[key]).toBe(asked);
  }, 60_000);

  it("按模型默认：各镜不一样、没有画幅可选就不写数；有自己画幅的镜头不算", async () => {
    const image = await optionsOf("image");
    const shot = (index: number, modelKey: string, modelVendor: string, extra: Partial<PlanShot> = {}): PlanShot => ({ index, shotId: `shot-${index}`, shotKind: "image", prompt: "街口", durationSec: 0, anchorIds: [], modelKey, modelVendor, ...extra });
    const unpicked = { image: findModelOptionByIdentifier(image, "z-image-turbo", "apimart") };
    const said = (...shots: PlanShot[]) => {
      const plan = { title: "混用", anchors: [], shots, aspectRatio: "16:9" };
      return modelDefaultAspect(plan, deriveStoryboardRowRuntimes({ plan, designId: "design", nodes: [], imageModelOptions: image, videoModelOptions: [], defaultModels: unpicked }), image, [], unpicked);
    };
    const nano = shot(1, "nano-banana-2", "kie");
    const zImage = shot(2, "z-image-turbo", "apimart");
    const own = said(zImage)!;
    expect(own).toBeTruthy();
    expect(said(nano)).not.toBe(own);
    expect(said(nano, zImage)).toBeNull();
    // 没点模型的镜头照默认模型算（和行上、落画布同一份）。
    expect(said(shot(3, "", ""))).toBe(own);
    expect(said(nano, shot(3, "", ""))).toBeNull();
    expect(said(zImage, shot(3, "comfyui-txt2img", "comfyui-local"))).toBeNull();
    expect(said(zImage, shot(3, "nano-banana-2", "kie", { params: { aspect_ratio: "9:16" } }))).toBe(own);
  });

  it("矩阵不是空转", () => {
    expect(cells.length).toBeGreaterThan(200);
    expect(cells.filter((cell) => portraitOf(cell.mode)).length).toBeGreaterThan(200);
  });
});
