/**
 * 参数值的内部类型：点了就是发出的（设计卡 docs/plan/2026-11-17-param-value-type.md ★9.2，体验铁律 ⑩「说的 = 摆的」）。
 *
 * 一个参数值不管按哪种写法存进来（档案原文的 `"8"`、门里的 8），节点上显示的、约价算的、发给供应商的都是同一个值，
 * 报文按档案原文声明的写法发。修前这里有两类悄悄换值：
 *   · 存的类型和声明反了（字符串档案上存数字、数字档案上存字符串）→ 发送前被修成默认（行上 8、约价 8、发出 5）；
 *   · 分镜行在字符串时长档案上改时长 → 落进 params、被 durationSec 盖掉（选 12 发出 5）。
 *
 * 期望值不拿门自己的输出比：秒数 = 创作者点的那一档；报文写法 = 从档案源文件读出来、过声明门之前的那份声明
 * （`specializeArchetypeForVendor(getArchetypeById(...))`，测试可以直接读档案表）。每一格都走真函数、不花钱：
 *   显示 = 真 `resolveRenderedControls` + `parameterChipValue` / `composerHeadlineParts`（底栏、⚙ 面板、分镜行读的同一条链）；
 *   约价 = 真 `priceRequest` → 价目主人 `quoteFinalRequest`（发送键约价、批量确认条、付费卡逐镜价同一条）；
 *   发出 = 画布那条 `buildCatalogTaskRequest` → `runTask`；外部助手那条走真宿主的编译口（`videoCompileOptions` 给的参数表）。
 * 出站全部被 installFetchCapture 接走（第一格先证明这一点），不连任何供应商。
 */
import { isDeepStrictEqual } from "node:util";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", async () => {
  const nodeFs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { electronStub } = await import("./parityElectronMock");
  return electronStub(nodeFs.mkdtempSync(path.join(os.tmpdir(), "nomi-param-value-type-")));
});
// 付费确认等的是人：这里替他点头，钱闸本身照旧真跑。
// 即梦 CLI 这类发送会启动本机装的程序、用创作者自己的账号；这个文件里一律启动不了。
vi.mock("../catalog/processOperation", async (original) => ({
  ...await original<typeof import("../catalog/processOperation")>(),
  executeProcessOperation: vi.fn(async () => { throw new Error("对拍不启动本机程序"); }),
}));
vi.mock("../capabilityCore/rendererBridge", () => ({
  requestRendererDecision: async () => ({ confirmed: true }),
  requestRenderer: async (operation: string) => { throw new Error(`no renderer bridge: ${operation}`); },
}));

import { executeProcessOperation } from "../catalog/processOperation";
import { selectTaskMapping } from "../catalog/types";
import { OUTPUT_COUNT_KEYS } from "../shared/contracts/vendorPricePreview";
import { getArchetypeById } from "../shared/modelArchetypes/builtInCatalog";
import { EVERY_VARIANT, resolveModelArchetype, type ArchetypeMode, type ModelArchetype } from "../shared/modelArchetypes";
import { specializeArchetypeForVendor } from "../shared/modelArchetypes/entry";
import type { ModelParameterControl } from "../shared/videoCapabilities/types";
import { admitNumber, admitParamValue } from "../shared/videoCapabilities/paramValue";
import { modeTransportFor } from "../shared/videoCapabilities/modeTransport";
import { recommendVideoGeneration } from "../shared/videoCapabilities/recommendation";
import { deriveShotPrice, type ModelPricing } from "../shared/contracts/shotPricingRule";
import { parseStoryboardPlan } from "../shared/storyboard/storyboardPlanSchema";
import type { PlanShot, StoryboardPlan } from "../shared/storyboard/storyboardPlan";
import { compileExecutionContract, type PlanCandidate } from "../capabilityCore/executionContract";
import { normalizeAuthoredCandidate, videoCompileOptions } from "../capabilityCore/mcpGenerationVideoResolve";
import { toCatalogModelOptions } from "../../src/config/modelOptionMappers";
import type { ModelOption } from "../../src/config/models";
import { createGenerationNode } from "../../src/workbench/generationCanvas/model/graphOps";
import type { GenerationCanvasEdge, GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { resolveCanvasReferenceConnection } from "../../src/workbench/generationCanvas/model/canvasReferenceConnection";
import { buildCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { referenceSlotStorage } from "../../src/workbench/generationCanvas/runner/referencePlacementCore";
import { buildNodeModelChangePatch } from "../../src/workbench/generationCanvas/nodes/buildNodeModelChangePatch";
import { referenceSendTally } from "../../src/workbench/generationCanvas/nodes/controls/referenceRowModel";
import { resolveReferencePlacement } from "../../src/workbench/generationCanvas/runner/referenceSlots";
import { resolveGenerationReferences } from "../../src/workbench/generationCanvas/runner/generationReferenceResolver";
import { resolveRenderedControls } from "../../src/workbench/generationCanvas/nodes/nodeModelArchetype";
import { parameterChipOptions, parameterChipValue } from "../../src/workbench/generationCanvas/nodes/primaryParameterChips";
import { composerHeadlineParts } from "../../src/workbench/generationCanvas/nodes/composerHeadlineSummary";
import { ensureArchetypeNodeMeta } from "../../src/workbench/generationCanvas/nodes/controls/archetypeMeta";
import { readModeChannelBody, vendorMappingsReader } from "../../src/workbench/generationCanvas/nodes/controls/useChannelCreateBody";
import { archetypeModeChoices, archetypeModeSlotReachByKey } from "../../src/workbench/generationCanvas/nodes/controls/channelModeReach";
import { isParameterControl, type DynamicModelControl } from "../../src/workbench/generationCanvas/nodes/controls/parameterControlModel";
import { priceRequest } from "../../src/workbench/generationCanvas/spend/useNodePricePreview";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import { createEmptyStoryboardPlan, storyboardShotToCreateNodesArgs } from "../../src/workbench/generationCanvas/agent/storyboardPlan";
import { planModelSelection, updateShotAt } from "../../src/workbench/generationCanvas/agent/storyboardPlanEdits";
import { buildPlannedNodeMeta } from "../shared/canvas/plannedNodeMeta";
import { projectShotOntoNodeByPlanMode } from "../../src/workbench/creation/storyboard/exec/storyboardProjection";
import {
  composerEntryIndex,
  storyboardComposerChange,
  storyboardComposerControls,
  storyboardComposerMeta,
} from "../../src/workbench/creation/storyboard/shotRow/storyboardComposerModel";
import { driveEngineA, installFetchCapture, requiredCanvasInputs, seedParityCatalog, seedUserRelayConnection, type CapturedCall } from "./generationParityTestUtils";

const PROMPT = "雨夜的街口，一个人撑着伞慢慢走过";
const PROJECT_ID = "proj-param-value-type";

// ── 出站：全部接到本机抓取上；中转视频走多部分表单，摊成 JSON 才看得到字段 ──
const capture = installFetchCapture();
const captured = globalThis.fetch;
(globalThis as { fetch: unknown }).fetch = (input: unknown, init?: RequestInit) => {
  if (init?.body instanceof FormData) {
    const fields: Record<string, unknown> = { __multipart: true };
    for (const [key, value] of init.body.entries()) fields[key] = typeof value === "string" ? value : "[file]";
    init = { ...init, body: JSON.stringify(fields) };
  }
  return (captured as (input: unknown, init?: RequestInit) => Promise<Response>)(input, init);
};
afterAll(() => { capture.restore(); });

// ── 真目录：全部内置供应商 + 一条自建中转 ──
const store = await import("../catalog/catalogStore");
store.ensureBuiltinModelSeeds();
await seedParityCatalog([...new Set(store.readCatalog().models.map((model) => model.vendorKey))]);
const relayVendor = await seedUserRelayConnection([{ modelKey: "sora-2", labelZh: "Sora 2", kind: "video" }]);
const catalog = store.readCatalog();
const options: ModelOption[] = toCatalogModelOptions(catalog.models.map((model) => ({
  modelKey: model.modelKey, modelAlias: model.modelAlias, vendorKey: model.vendorKey, kind: model.kind,
  labelZh: model.labelZh, meta: model.meta,
})) as Parameters<typeof toCatalogModelOptions>[0]);

const { createGenerationProviderBootstrap } = await import("../capabilityCore/generationProviderBootstrap");
const { createCatalogModuleRegistry } = await import("../capabilityCore/moduleCatalogBootstrap");
const { deriveUsableVideoModelCandidates } = await import("../capabilityCore/usableVideoModelCandidates");
const { createGenerationRuntimeAdapter } = await import("../capabilityCore/generationRuntimeAdapter");
const bootstrap = createGenerationProviderBootstrap(catalog, { catalogReader: () => store.readCatalog() });
const registry = createCatalogModuleRegistry(catalog, { readinessByProvider: bootstrap.readinessByProvider });
const videoCandidates = deriveUsableVideoModelCandidates();

type Row = { vendor: string; modelKey: string; kind: "video" | "image" | "audio"; archetype: ModelArchetype; option: ModelOption };
const rows: Row[] = catalog.models.flatMap((model): Row[] => {
  const archetype = resolveModelArchetype({ modelKey: model.modelKey, modelAlias: model.modelAlias, vendorKey: model.vendorKey, meta: model.meta }, { variant: EVERY_VARIANT });
  const option = options.find((candidate) => candidate.vendor === model.vendorKey && (candidate.modelKey || candidate.value) === model.modelKey);
  const kind = model.kind as Row["kind"];
  return archetype && option && ["video", "image", "audio"].includes(kind) ? [{ vendor: model.vendorKey, modelKey: model.modelKey, kind, archetype, option }] : [];
});
const rowOf = (vendor: string, modelKey: string): Row => {
  const row = rows.find((candidate) => candidate.vendor === vendor && candidate.modelKey === modelKey);
  if (!row) throw new Error(`目录里没有 ${vendor}/${modelKey}`);
  return row;
};
const modeOf = (row: Row, modeId: string): ArchetypeMode => {
  const mode = row.archetype.modes.find((candidate) => candidate.id === modeId);
  if (!mode) throw new Error(`${row.modelKey} 没有方式 ${modeId}`);
  return mode;
};

// ── 期望值的独立来源：档案源文件里、过声明门之前的那份声明 ──
function rawDeclaration(row: Row, modeId: string, key: string): ModelParameterControl | undefined {
  const base = getArchetypeById(row.archetype.id);
  return base ? specializeArchetypeForVendor(base, row.vendor).modes.find((mode) => mode.id === modeId)?.params.find((control) => control.key === key) : undefined;
}

/**
 * 供应商出口自己再编一层的（档案声明数字，供应商契约要字符串）：报文是声明值的字符串。只许减——哪天它不编了，下面会红。
 * 键 = `供应商/模型`。
 */
const VENDOR_EXIT_STRINGIFIES: Readonly<Record<string, string>> = {
  "kie/google/gemini-omni-flash-1-1": "electron/catalog/kieGeminiOmni11.ts：KIE 的 Omni 时长收字符串，档案按数字声明",
};


// ── 三条读法：显示、约价、发出 ──

const REFERENCE_URL = (index: number) => `https://assets.example.com/param-value-type/ref-${index}.png`;

const requiredSlotMeta = (mode: ArchetypeMode) => requiredCanvasInputs(mode, referenceSlotStorage, (slot, index) => REFERENCE_URL(slot * 10 + index));

function canvasNode(row: Row, modeId: string, params: Record<string, unknown>): GenerationCanvasNode {
  return {
    ...createGenerationNode({ id: "n", kind: row.kind, prompt: PROMPT }),
    meta: {
      modelKey: row.modelKey, modelVendor: row.vendor, vendor: row.vendor,
      archetype: { id: row.archetype.id, modeId }, ...requiredSlotMeta(modeOf(row, modeId)), ...params,
    },
  } as GenerationCanvasNode;
}

const metaOf = (node: GenerationCanvasNode): Record<string, unknown> => (node.meta ?? {}) as Record<string, unknown>;

/** 节点上这个控件显示的那一档（生成框底栏 / ⚙ 面板同一条 meta → 默认值链）；显示串不是任何一档 → undefined。 */
function shownOnNode(row: Row, node: GenerationCanvasNode, key: string): { value: string; label: string } | undefined {
  const controls = resolveRenderedControls(row.option, metaOf(node), row.kind === "image", row.kind === "video", { node, graph: { nodes: [node], edges: [] } });
  const control = controls.find((candidate) => candidate.key === key);
  if (!control) return undefined;
  const shown = parameterChipValue(control, metaOf(node));
  return parameterChipOptions(control).find((option) => option.value === shown);
}

/** 价目：基价 100，每一档按「键:档」加档位那么多（用户在目录里配的就是这种按规格加价）。 */
function pricingFor(key: string, declared: ModelParameterControl): ModelPricing {
  return {
    cost: 100, enabled: true,
    specCosts: declared.options.map((option) => ({ specKey: `${key}:${String(option.value)}`, cost: Number(option.value), enabled: true })),
  };
}

/**
 * 创作者看到的约价（发送键、批量条、Agent 卡逐镜价同一条）：节点 → `priceRequest` → 价目主人 `quoteFinalRequest`，
 * 这一行在目录里填上 `pricing`（用户填的价优先）。返回整单约价，主人报不出用户填的价 → undefined。
 */
function priceOnNode(row: Row, node: GenerationCanvasNode, pricing: ModelPricing): number | undefined {
  const payload = priceRequest(node, { nodes: [node], edges: [] });
  if (!payload) return undefined;
  const priced = { ...catalog, models: catalog.models.map((model) => model.vendorKey === row.vendor && model.modelKey === row.modelKey ? { ...model, pricing: { ...pricing, specCosts: [...pricing.specCosts] } } : model) };
  const price = quoteFinalRequest(payload, priced);
  return price && price.kind !== "unknown" && price.origin === "catalog" ? price.credits : undefined;
}

type Sent = { body: Record<string, unknown>; failure?: string };

function flatten(prefix: string, value: unknown, sink: Record<string, unknown>): void {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) flatten(`${prefix}.${key}`, child, sink);
  } else {
    sink[prefix] = value;
  }
}
function bodyOf(call: CapturedCall | undefined): Record<string, unknown> {
  const sink: Record<string, unknown> = {};
  if (call) flatten("body", call.body, sink);
  return sink;
}

/** 画布那条：节点 → 请求 → 引擎 A（画布单镜、批量确认、Run 共用的那一处出口）。引擎只看请求：请求一样，报文就一样。 */
const requestOf = (node: GenerationCanvasNode) => buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, { nodes: [node], edges: [] }) }).request;
async function sendNode(node: GenerationCanvasNode, request = requestOf(node), idempotencyKey?: string): Promise<Sent> {
  const sent = await driveEngineA(capture, {
    vendorKey: String(metaOf(node).vendor), kind: request.kind, prompt: request.prompt,
    extras: { ...(request.extras as Record<string, unknown>), projectId: PROJECT_ID, ...(idempotencyKey ? { idempotencyKey } : {}) },
  });
  return sent.failure ? { body: {}, failure: `${sent.failure.code}: ${sent.failure.message.slice(0, 160)}` } : { body: bodyOf(capture.calls[0]) };
}

/** 外部助手那条：候选 → 真宿主的归一 + 编译口（参数表由 videoCompileOptions 给，和 mcpGenerationTools.contractFor 同一份）→ 供应商。 */
async function sendExternal(row: Row, modeId: string, parameters: Record<string, unknown>): Promise<Sent & { contractParameters?: Record<string, unknown> }> {
  capture.reset();
  const provider = bootstrap.providers.find((candidate) => candidate.providerId === row.vendor);
  if (!provider) return { body: {}, failure: "configured_provider" };
  try {
    const mode = modeOf(row, modeId);
    const { candidate } = normalizeAuthoredCandidate({
      candidateId: "param-value-type", revision: 1, moduleId: "generation.single-shot",
      providerId: row.vendor, modelId: row.modelKey, mode: modeTransportFor(mode, row.archetype, row.vendor) ?? "text_to_video", modeId,
      prompt: PROMPT, parameters, references: [],
    } as unknown as PlanCandidate, registry, videoCandidates);
    const contract = compileExecutionContract(candidate, registry, videoCompileOptions(candidate, videoCandidates));
    const { providerRequest, providerRequestHash } = createGenerationRuntimeAdapter({ providers: [provider] }).prepareAuthorization({ contract, providerIdempotencyKey: "param-value-type" });
    await provider.submit(providerRequest, "param-value-type", providerRequestHash).catch(() => undefined);
    return { body: bodyOf(capture.calls[0]), contractParameters: contract.parameters as Record<string, unknown> };
  } catch (error) {
    const coded = error as { code?: unknown; name?: unknown };
    return { body: {}, failure: typeof coded?.code === "string" ? coded.code : String(coded?.name ?? error) };
  }
}

/** 报文里等于期望值（值和类型都对）的字段。 */
const fieldsCarrying = (sent: Sent, wire: unknown): string[] => Object.entries(sent.body).filter(([, value]) => Object.is(value, wire)).map(([path]) => path);

// ── 目录里所有「数字档」下拉：按声明的形状认（档位全是数字、或全是规范数字串），不按键名——时长、放大倍数、出图张数、采样率…… ──

type NumericControl = { row: Row; mode: ArchetypeMode; control: ModelParameterControl; declared: ModelParameterControl; declaredAs: "string" | "number" };
const numericControls: NumericControl[] = rows.flatMap((row) => row.archetype.modes.flatMap((mode) => mode.params.flatMap((control): NumericControl[] => {
  if (control.type !== "select" || control.options.length === 0) return [];
  const declared = rawDeclaration(row, mode.id, control.key);
  const values = declared?.options.map((option) => option.value) ?? [];
  const declaredAs = values.every((value) => typeof value === "number") ? "number"
    : values.every((value) => typeof value === "string" && admitNumber(value) !== undefined) ? "string" : null;
  return declared && declaredAs ? [{ row, mode, control, declared, declaredAs }] : [];
})));
const wireFor = (entry: NumericControl, raw: string | number): string | number =>
  VENDOR_EXIT_STRINGIFIES[`${entry.row.vendor}/${entry.row.modelKey}`] ? String(raw) : raw;
const durationControls = numericControls.filter((entry) => entry.control.key === "duration" && entry.row.kind === "video");

describe("出站", () => {
  it("全部被本机抓取接走（不连任何供应商）", async () => {
    capture.reset();
    await globalThis.fetch("https://canary.example.com/param-value-type");
    expect(capture.calls.map((call) => call.url)).toEqual(["https://canary.example.com/param-value-type"]);
  });
});

// 原 27 个数字时长下拉里，这三项属于供应商不接的普通参考方式。旧稿必须拒发，仍逐个验证。
const retiredReferenceDurations = ["veo3.1", "veo3.1_fast", "gemini_omni_flash"];

describe("画布生成方式与实际请求", () => {
  const read = vendorMappingsReader(catalog.mappings);
  const channel = (row: Row) => (mode: ArchetypeMode) =>
    readModeChannelBody(row.vendor, row.modelKey, modeTransportFor(mode, row.archetype, row.vendor), mode.id, read);

  it("画布可选的每种生成方式都能组包，桌面命令停在进程入口", async () => {
    let http = 0, local = 0;
    const processBoundary = vi.mocked(executeProcessOperation);
    for (const row of rows) {
      if (row.kind !== "image" && row.kind !== "video") continue;
      const choices = archetypeModeChoices(row.archetype, channel(row));
      // 从档案出发，不先筛掉没有 mapping 的格子。有效方式既要在画布上可达，也要走到发送边界。
      for (const mode of row.archetype.modes) {
        const at = [row.vendor, row.modelKey, mode.id].join("/");
        expect(choices.some(item => item.id === mode.id), at).toBe(true);
        const node = canvasNode(row, mode.id, {});
        // 多模态没有参考图时实际使用文生通道。以画布请求为准。
        const request = requestOf(node);
        const taskKind = request.kind;
        const create = selectTaskMapping(catalog.mappings, row.vendor, taskKind, row.modelKey, mode.id)?.create;
        processBoundary.mockClear();
        const result = await sendNode(node, request, create?.idempotency ? "parity-" + at : undefined);
        if (create?.process) {
          // 真实的宿主已完成方式选择、参数准备和准入。禁止在对拍中运行创作者的本机程序。
          expect(processBoundary, at).toHaveBeenCalledTimes(1);
          const [input] = processBoundary.mock.calls[0]!;
          expect(input.identity, at).toEqual({ vendorKey: row.vendor, modelKey: row.modelKey, taskKind });
          expect(input.process.bin, at).toBeTruthy();
          expect(input.context.request, at).toMatchObject({ prompt: expect.stringMatching(/\S/) });
          expect(capture.calls, at).toHaveLength(0);
          local++;
        } else {
          expect.soft(result.failure, at).toBeUndefined();
          expect.soft(capture.calls, at).toHaveLength(1);
          http++;
        }
      }
    }
    expect(http).toBeGreaterThan(300);
    expect(local).toBeGreaterThan(0);
    console.info(`[全目录] HTTP ${http} 个方式，本机进程 ${local} 个方式`);
  }, 240_000);

  it.each([
    ["runway", "veo3.1", 2],
    ["runway", "veo3.1_fast", 2],
    ["runway", "gemini_omni_flash", 1],
    ["runway", "happyhorse_1_0", 1],
    ["apimart", "kling-3.0-turbo", 1],
  ] as const)("连线后换到 %s %s：卡上用到的图和出站一致，溢出的在卡上说明", async (vendor, modelKey, capacity) => {
    const prior = rowOf("runway", "seedance2");
    const next = rowOf(vendor, modelKey);
    const node = canvasNode(prior, "omni", { referenceImageUrls: [] });
    for (const count of [1, 2]) {
      const images = Array.from({ length: count }, (_, i): GenerationCanvasNode => ({
        ...createGenerationNode({ id: "s" + i, kind: "image" }),
        result: { id: "r" + i, type: "image", url: REFERENCE_URL(i), createdAt: 0 },
      }));
      const edges: GenerationCanvasEdge[] = []
      for (const source of images) {
        const result = resolveCanvasReferenceConnection(source, node, [...images, node], edges)
        if (!result.ok) throw new Error(result.reason)
        expect(result.mode).toBe("reference")
        edges.push({ id: "e" + edges.length, source: source.id, target: node.id, order: edges.length, mode: result.mode })
      }
      const target = { ...node, ...buildNodeModelChangePatch({
        node, nodes: [...images, node], edges, modelOptions: [prior.option, next.option], value: next.option.value, vendor,
      }) };
      const graph = { nodes: [...images, target], edges };
      const card = resolveReferencePlacement(target, graph.nodes, edges);
      const refs = resolveGenerationReferences(target, graph);
      const { request } = buildCatalogTaskRequest(target, { references: refs, referenceContext: graph });
      const tally = referenceSendTally(target, card, refs.connections ?? []);
      const urls = images.map((_, i) => REFERENCE_URL(i));
      const used = urls.slice(0, capacity);
      expect(card.slots.flatMap(slot => slot.fills.map(fill => fill.url))).toEqual(used);
      expect(tally.sent.image).toBe(used.length);
      expect(tally.notSent.image + (tally.heldCards?.length ?? 0)).toBe(count - used.length);
      const sent = await sendNode(target, request);
      expect(sent.failure).toBeUndefined();
      expect(capture.calls).toHaveLength(1);
      const call = capture.calls[0]!;
      if (vendor === "runway") expect(new URL(call.url).pathname).toBe("/v1/image_to_video");
      const wire = JSON.stringify(call.body);
      for (const url of used) expect(wire).toContain(url);
      for (const url of urls.slice(capacity)) expect(wire).not.toContain(url);
      if (used.length === 2) expect(call.body).toMatchObject({ promptImage: [
        { uri: used[0], position: "first" }, { uri: used[1], position: "last" },
      ] });
    }
  });

  it.each(["veo3.1", "gen4.5"] as const)("%s 上传和明确人物图共存，保留上传并指出没用的图", async (modelKey) => {
    const first = REFERENCE_URL(0)
    const role = REFERENCE_URL(1)
    const row = rowOf("runway", modelKey)
    const node = { ...createGenerationNode({ id: "n", kind: "video", prompt: PROMPT }),
      meta: { modelKey, modelVendor: row.vendor, vendor: row.vendor, referenceImageUrls: [first] } }
    const person: GenerationCanvasNode = { ...createGenerationNode({ id: "p", kind: "image" }),
      result: { id: "r", type: "image", url: role, createdAt: 0 } }
    const graph = { nodes: [person, node], edges: [{ id: "e", source: person.id, target: node.id, mode: "character_ref" as const }] }
    const refs = resolveGenerationReferences(node, graph)
    const card = resolveReferencePlacement(node, graph.nodes, graph.edges)
    const tally = referenceSendTally(node, card, refs.connections ?? [], () => "林薇")
    expect(tally.heldCards).toEqual(["林薇"])
    expect(card.unused).toEqual([])
    const { request } = buildCatalogTaskRequest(node, { references: refs, referenceContext: graph })
    const sent = await sendNode(node, request)
    expect(sent.failure).toBeUndefined()
    expect(capture.calls).toHaveLength(1)
    const body = JSON.stringify(capture.calls[0]!.body)
    expect(body).toContain(first)
    expect(body).not.toContain(role)
  })

  it.each(["veo3.1", "veo3.1_fast"])("%s 有首尾帧，不把参考图当首帧", async (key) => {
    const row = rowOf("runway", key);
    const pick = channel(row);
    const frame = modeOf(row, "frame");
    expect(archetypeModeChoices(row.archetype, pick).map((mode) => mode.id)).toEqual(["t2v", "frame"]);
    expect(archetypeModeSlotReachByKey(frame, pick(frame)?.body)).toMatchObject({ firstFrameUrl: "full", lastFrameUrl: "full" });
    for (const lastFrameUrl of [undefined, REFERENCE_URL(10)]) {
      await sendNode(canvasNode(row, "frame", { duration: 8, lastFrameUrl }));
      expect(capture.calls).toHaveLength(1);
      expect(new URL(capture.calls[0]!.url).pathname).toBe("/v1/image_to_video");
      expect(capture.calls[0]!.body).toEqual({
        model: key, promptText: PROMPT, audio: true, ratio: "1280:720", duration: 8,
        promptImage: lastFrameUrl ? [
          { uri: REFERENCE_URL(0), position: "first" },
          { uri: lastFrameUrl, position: "last" },
        ] : REFERENCE_URL(0),
      });
    }
  });

  it("外部输入只有尾帧或同一位给了两张图，发送前拦住", async () => {
    const first = REFERENCE_URL(0), last = REFERENCE_URL(10);
    for (const refs of [{ lastFrameUrl: last }, { image_url: REFERENCE_URL(20), image_urls: [first, last] }]) {
      const sent = await driveEngineA(capture, {
        vendorKey: "runway", kind: "image_to_video", prompt: PROMPT,
        extras: { projectId: PROJECT_ID, modelKey: "veo3.1", archetype: { id: "veo-3.1", modeId: "frame" }, duration: 8, ...refs },
      });
      expect(sent.failure).toBeDefined();
      expect(capture.calls).toHaveLength(0);
    }
  });

  it.each([
    ["seedance2", "firstlast"], ["seedance2_fast", "firstlast"], ["seedance2_mini", "firstlast"],
    ["wan3", "firstlast"], ["hailuo3", "i2v"],
  ])("%s 只有一个关键帧请求，两张图按角色到达", async (model, modeId) => {
    const row = rowOf("runway", model);
    const mode = modeOf(row, modeId);
    expect(archetypeModeChoices(row.archetype, channel(row)).map((item) => item.id)).toContain(modeId);
    expect(archetypeModeSlotReachByKey(mode, channel(row)(mode)?.body)).toMatchObject({ firstFrameUrl: "full", lastFrameUrl: "full" });
    const sent = await sendNode(canvasNode(row, modeId, { lastFrameUrl: REFERENCE_URL(10) }));
    expect(sent.failure).toBeUndefined();
    expect(capture.calls).toHaveLength(1);
    const call = capture.calls[0]!;
    expect(new URL(call.url).pathname).toBe("/v1/image_to_video");
    expect(call.body).toMatchObject({ model, promptImage: [
      { uri: REFERENCE_URL(0), position: "first" },
      { uri: REFERENCE_URL(10), position: "last" },
    ] });
    if (model === "wan3") expect(call.body).toMatchObject({ ratio: "auto_720p" });
    for (const key of ["image_urls", "first_frame_url", "last_frame_url"]) expect(call.body).not.toHaveProperty(key);
  });

  it.each([
    ["t2v", "720:960", "832:1104", "text_to_video"],
    ["t2v", "960:720", "1104:832", "text_to_video"],
    ["t2v", "720:720", "960:960", "text_to_video"],
    ["first", "480:640", "auto_480p", "image_to_video"],
    ["first", "1080:1440", "auto_1080p", "image_to_video"],
  ])("Runway Wan 3 旧卡 %s 的 %s 在卡片和请求中迁移成 %s", async (modeId, stored, expected, taskKind) => {
    const row = rowOf("runway", "wan3");
    // 旧版文生和首帧都把像素档存到节点的 aspect_ratio。
    const node = canvasNode(row, modeId, { aspect_ratio: stored });
    const request = requestOf(node);
    expect.soft(shownOnNode(row, node, "aspect_ratio")?.value).toBe(expected);
    expect.soft(request.extras?.aspect_ratio).toBe(expected);
    expect(request.kind).toBe(taskKind);
    const sent = await sendNode(node, request);
    expect(sent.failure).toBeUndefined();
    expect(capture.calls).toHaveLength(1);
    expect(new URL(capture.calls[0]!.url).pathname).toBe(`/v1/${taskKind}`);
    expect(sent.body["body.ratio"]).toBe(expected);
  });

  it.each([
    ...retiredReferenceDurations.map((key) => [key, "reference"]),
    ["happyhorse_1_0", "ref"], ["happyhorse_1_0", "edit"],
  ])("%s 不把旧的 %s 方式当作单帧发送", async (model, rejected) => {
    const row = rowOf("runway", model);
    expect(row.archetype.modes.map((mode) => mode.id)).not.toContain(rejected);
    const old = await driveEngineA(capture, {
      vendorKey: row.vendor, kind: "image_to_video", prompt: PROMPT,
      extras: { projectId: PROJECT_ID, modelKey: model, archetype: { id: row.archetype.id, modeId: rejected },
        ...(rejected === "edit" ? { referenceVideoUrls: ["https://assets.example.com/source.mp4"] }
          : { referenceImages: [REFERENCE_URL(0), REFERENCE_URL(1)] }) },
    });
    expect(old.failure).toBeDefined();
    expect(capture.calls).toHaveLength(0);
  });

  it("Gemini Omni 只允许首帧，已存的尾帧不能悄悄丢失", async () => {
    const row = rowOf("runway", "gemini_omni_flash");
    const mode = modeOf(row, "firstlast");
    expect(mode.slots.map((slot) => slot.kind)).toEqual(["first_frame"]);
    const sent = await sendNode(canvasNode(row, mode.id, {}));
    expect(sent.failure).toBeUndefined();
    expect(capture.calls[0]?.body).toMatchObject({ promptImage: REFERENCE_URL(0) });
    const old = await driveEngineA(capture, {
      vendorKey: row.vendor, kind: "image_to_video", prompt: PROMPT,
      extras: { projectId: PROJECT_ID, modelKey: row.modelKey, archetype: { id: row.archetype.id, modeId: mode.id },
        firstFrameUrl: REFERENCE_URL(0), lastFrameUrl: REFERENCE_URL(10) },
    });
    expect(old.failure).toBeDefined();
    expect(capture.calls).toHaveLength(0);
  });

  it.each(["gemini_omni_flash", "veo3.1", "happyhorse_1_0", "wan3"])("%s 的副连接沿用原渠道方式、参数和素材上限", (modelKey) => {
    const primary = rowOf("runway", modelKey);
    const secondary = resolveModelArchetype({ modelKey, vendorKey: "runway--studio", modelNameSource: "row" }, { variant: EVERY_VARIANT });
    expect(secondary?.modes).toEqual(primary.archetype.modes);
  });

  it.each([
    ["480:480", "624:624", "auto_480p"],
    ["960:720", "1104:832", "auto_720p"],
    ["1080:1080", "1440:1440", "auto_1080p"],
    ["1080:1440", "1248:1648", "auto_1080p"],
  ])("Wan 旧节点 %s 保留清晰度，首尾帧让素材决定比例", async (aspect_ratio, pixels, auto) => {
    const row = rowOf("runway", "wan3");
    const first = REFERENCE_URL(0), last = REFERENCE_URL(10);
    for (const frames of [false, true]) {
      const sent = await driveEngineA(capture, {
        vendorKey: row.vendor, kind: frames ? "image_to_video" : "text_to_video", prompt: PROMPT,
        extras: { projectId: PROJECT_ID, modelKey: row.modelKey, aspect_ratio,
          archetype: { id: row.archetype.id, modeId: frames ? "firstlast" : "t2v" },
          ...(frames ? { first_frame_url: first, last_frame_url: last } : {}) },
      });
      expect(sent.failure).toBeUndefined();
      expect(capture.calls).toHaveLength(1);
      expect(capture.calls[0]?.body).toMatchObject({ ratio: frames ? auto : pixels,
        ...(frames ? { promptImage: [{ uri: first, position: "first" }, { uri: last, position: "last" }] } : {}) });
    }
  });

  it("同档案的 APIMart Fast 仍可选参考图，并按原语义送出", async () => {
    const row = rowOf("apimart", "veo3.1-fast");
    expect(archetypeModeChoices(row.archetype, channel(row)).map((mode) => mode.id)).toContain("reference");
    await sendNode(canvasNode(row, "reference", { duration: 8 }));
    expect(capture.calls[0]?.body).toMatchObject({ generation_type: "reference", image_urls: [REFERENCE_URL(0)] });
  });
});

describe("钉死四例：发出值 = 行上显示 = 约价（协调 2026-11-17 第 2 问）", () => {
  // 今天 = 修前主分支在同一条路上真发出去的（动代码前录的报文快照）；修后 = 创作者选的那一档，按档案声明的写法。
  const PINNED = [
    { vendor: "runninghub", modelKey: "bytedance/seedance-2.0-global", modeId: "text", stored: 8, today: "5", wire: "8" },
    { vendor: "apimart", modelKey: "MiniMax-Hailuo-2.3", modeId: "t2v", stored: "10", today: 6, wire: 10 },
    { vendor: "apimart", modelKey: "veo3.1-fast-official", modeId: "t2v", stored: "4", today: 8, wire: 4 },
  ] as const;

  it.each(PINNED)("$vendor $modelKey 存 $stored：今天发 $today，修后发 $wire，行上和约价都是这一档", async ({ vendor, modelKey, modeId, stored, wire }) => {
    const row = rowOf(vendor, modelKey);
    const node = canvasNode(row, modeId, { duration: stored });
    const sent = await sendNode(node);
    expect(sent.failure).toBeUndefined();
    expect(sent.body["body.duration"]).toBe(wire);
    expect(shownOnNode(row, node, "duration")?.value).toBe(String(wire));
    expect(priceOnNode(row, node, pricingFor("duration", rawDeclaration(row, modeId, "duration")!))).toBe(100 + Number(wire));
  });

  it("外部助手给 Agnes 2.5 送数字 10：今天准入拒（parameter_type_mismatch），修后过准入、卡上是 10、约价按 10、发 \"10\"", async () => {
    const row = rowOf("agnes", "agnes-video-2.5");
    const sent = await sendExternal(row, "text", { duration: 10 });
    expect(sent.failure).toBeUndefined();
    expect(sent.contractParameters?.duration).toBe(10);
    expect(sent.body["body.seconds"]).toBe("10");
    // 落到画布上的那个节点（同一份合同参数）显示的也是 10。
    expect(shownOnNode(row, canvasNode(row, "text", sent.contractParameters!), "duration")?.value).toBe("10");
    const pricing = pricingFor("duration", rawDeclaration(row, "text", "duration")!);
    const price = deriveShotPrice({ candidate: { providerId: "agnes", modelId: row.modelKey, parameters: sent.contractParameters! }, resolvePricing: () => pricing });
    expect(price).toEqual({ known: true, amount: 110 });
  });
});

describe("全目录对拍：每个数字档下拉 × 每一档 × 存成数字或字符串", () => {
  it("覆盖设计卡点名的范围（字符串时长档 ≥ 20、数字时长档与旧稿拒发共 ≥ 27、放大倍数）", () => {
    const count = (as: "string" | "number") => durationControls.filter((entry) => entry.declaredAs === as).length;
    expect(count("string")).toBeGreaterThanOrEqual(20);
    expect(count("number") + retiredReferenceDurations.length).toBeGreaterThanOrEqual(27);
    for (const key of retiredReferenceDurations) {
      const active = durationControls.filter((d) => d.row === rowOf("runway", key) && d.declaredAs === "number");
      expect(active.map((d) => d.mode.id)).toEqual(expect.arrayContaining(["t2v", key === "gemini_omni_flash" ? "firstlast" : "frame"]));
    }
    expect(numericControls.some((entry) => entry.control.key === "upscale_factor")).toBe(true);
  });

  it("两种写法发出同一份报文，报文里是档案原文声明的那个值；节点显示这一档；约价按这一档", async () => {
    const mismatches: unknown[] = [];
    for (const entry of numericControls) {
      const pricing = pricingFor(entry.control.key, entry.declared);
      const wires = new Set<string>();
      for (const declaredOption of entry.declared.options) {
        const raw = declaredOption.value as string | number;
        const value = admitNumber(raw)!;
        const outputs = entry.row.kind === "image" && (OUTPUT_COUNT_KEYS as readonly string[]).includes(entry.control.key) ? value : 1;
        const expectedPrice = (pricing.cost + value) * outputs;
        const wire = wireFor(entry, raw);
        const sends: Sent[] = [];
        for (const stored of [value, String(value)]) {
          const node = canvasNode(entry.row, entry.mode.id, { [entry.control.key]: stored });
          const sent = await sendNode(node);
          sends.push(sent);
          const where = { vendor: entry.row.vendor, model: entry.row.modelKey, mode: entry.mode.id, key: entry.control.key, stored };
          if (sent.failure) { mismatches.push({ ...where, failure: sent.failure }); continue; }
          if (fieldsCarrying(sent, wire).length === 0) mismatches.push({ ...where, wanted: wire, body: sent.body });
          const shown = shownOnNode(entry.row, node, entry.control.key);
          if (shown?.value !== String(value)) mismatches.push({ ...where, shown: shown ?? null });
          const priced = priceOnNode(entry.row, node, pricing);
          if (priced !== expectedPrice) mismatches.push({ ...where, expectedPrice, priced: priced ?? null });
        }
        if (JSON.stringify(sends[0]) !== JSON.stringify(sends[1])) {
          mismatches.push({ vendor: entry.row.vendor, model: entry.row.modelKey, mode: entry.mode.id, raw, numberForm: sends[0], stringForm: sends[1] });
        }
        wires.add(JSON.stringify(sends[0]?.body));
      }
      // 每一档都真的到了线上：换一档，报文就跟着变。
      if (wires.size !== entry.declared.options.length) mismatches.push({ vendor: entry.row.vendor, model: entry.row.modelKey, mode: entry.mode.id, distinctWires: wires.size });
    }
    expect(mismatches).toEqual([]);
  }, 600_000);

  it("供应商出口自己编字符串的名单是实的（不再编的那天删掉这一行）", async () => {
    for (const listed of Object.keys(VENDOR_EXIT_STRINGIFIES)) {
      const entry = durationControls.find((candidate) => `${candidate.row.vendor}/${candidate.row.modelKey}` === listed);
      expect(entry, listed).toBeDefined();
      const raw = entry!.declared.options[0]!.value as number;
      const sent = await sendNode(canvasNode(entry!.row, entry!.mode.id, { duration: raw }));
      expect(fieldsCarrying(sent, raw)).toEqual([]);
      expect(fieldsCarrying(sent, String(raw)).length).toBeGreaterThan(0);
    }
  });

  it("外部助手（真宿主编译口）：每个时长档送数字、送规范数字串都过准入，报文是声明写法", async () => {
    const mismatches: unknown[] = [];
    const covered = new Set<string>();
    for (const entry of durationControls) {
      if (entry.mode.slots.length > 0) continue; // 带素材的方式在外部助手那条要素材库，这里只核纯文字方式的参数
      if (!bootstrap.providers.some((provider) => provider.providerId === entry.row.vendor)) continue;
      covered.add(`${entry.declaredAs}:${entry.row.vendor}/${entry.row.modelKey}`);
      const raw = (entry.declared.options.find((option) => option.value !== entry.declared.defaultValue) ?? entry.declared.options[0])!.value as string | number;
      const seconds = admitNumber(raw)!;
      for (const sentAs of [seconds, String(seconds)]) {
        const sent = await sendExternal(entry.row, entry.mode.id, { duration: sentAs });
        const where = { vendor: entry.row.vendor, model: entry.row.modelKey, mode: entry.mode.id, sentAs };
        if (sent.failure) mismatches.push({ ...where, failure: sent.failure });
        else if (sent.contractParameters?.duration !== seconds) mismatches.push({ ...where, contract: sent.contractParameters });
        else if (fieldsCarrying(sent, wireFor(entry, raw)).length === 0) mismatches.push({ ...where, wanted: wireFor(entry, raw), body: sent.body });
      }
    }
    expect(mismatches).toEqual([]);
    // 两种声明写法都真的走到了（字符串档 = 修前外部助手送数字被拒的那一类）。
    expect([...covered].filter((key) => key.startsWith("string:")).length).toBeGreaterThan(0);
    expect([...covered].filter((key) => key.startsWith("number:")).length).toBeGreaterThan(0);
  }, 300_000);
});

// ── 分镜行 ──

const entriesFor = (row: Row) => composerEntryIndex(row.option);
function rowShot(row: Row, modeId: string, durationSec: number, params: Record<string, unknown> = {}): PlanShot {
  return {
    index: 1, shotId: "shot-1", shotKind: "video", durationSec, anchorIds: [], prompt: PROMPT,
    modelKey: row.modelKey, modelVendor: row.vendor, modeId, params,
  } as PlanShot;
}
const planWith = (shot: PlanShot): StoryboardPlan => ({ ...createEmptyStoryboardPlan(), shots: [shot] }) as StoryboardPlan;

/** 分镜行底栏：和画布节点同一套控件，时长来自 durationSec，和别的参数一起交给落画布那个构造器（ShotComposerBar 的 target）。 */
function rowSurface(row: Row, shot: PlanShot): { controls: DynamicModelControl[]; meta: Record<string, unknown> } {
  const meta = storyboardComposerMeta({ modelKey: shot.modelKey, modelVendor: shot.modelVendor, modeId: shot.modeId, params: { ...(shot.params ?? {}), duration: shot.durationSec } }, entriesFor(row));
  return { controls: storyboardComposerControls(row.option, meta, "video"), meta };
}
function rowHeadlineSeconds(row: Row, shot: PlanShot): string | undefined {
  const { controls, meta } = rowSurface(row, shot);
  return composerHeadlineParts({ isImageLike: false, isVideoLike: true, controls, meta, formatSeconds: (value) => `${value}s`, autoLabel: "auto", autoDurationLabel: "auto duration" })
    .find((part) => part.key === "duration")?.text;
}

/** 新建节点那条：create_canvas_nodes 参数 → 落画布同一个构造器 buildPlannedNodeMeta（再补必填槽，分镜参考不在本格）。 */
function createdNode(row: Row, plan: StoryboardPlan, shot: PlanShot): GenerationCanvasNode {
  const args = storyboardShotToCreateNodesArgs(plan, shot);
  const planned = (args.nodes as Array<{ kind: string; params?: Record<string, unknown> }>).find((node) => node.kind === "video")!;
  const meta = buildPlannedNodeMeta({ modelKey: row.modelKey, modelVendor: row.vendor, modeId: shot.modeId, params: planned.params ?? {} }, entriesFor(row)) ?? {};
  return { ...createGenerationNode({ id: "n", kind: "video", prompt: PROMPT }), meta: { ...meta, vendor: row.vendor, ...requiredSlotMeta(modeOf(row, shot.modeId!)) } } as GenerationCanvasNode;
}
/**
 * 写回已有节点那条：projectShotOntoNodeByPlanMode。参考图归这一镜的锚点管，投影会按锚点重写参考槽（这里锚点为空就清空），
 * 所以必填槽在投影之后再放上——相当于这一镜挂了锚点。
 */
function writtenBackNode(row: Row, plan: StoryboardPlan, shot: PlanShot): GenerationCanvasNode {
  const node = canvasNode(row, shot.modeId!, { modelLabel: row.option.label });
  const projected = projectShotOntoNodeByPlanMode(plan, shot, node, []);
  return { ...node, ...projected, meta: { ...(projected.meta ?? metaOf(node)), ...requiredSlotMeta(modeOf(row, shot.modeId!)) } } as GenerationCanvasNode;
}

describe("分镜行改时长 → 行上显示 → 新建节点 / 写回节点 → 发出（预测一）", () => {
  it("每个视频时长档：点一个非默认档，行上就是它，两条路发出去都是它（声明写法）", async () => {
    const mismatches: unknown[] = [];
    for (const entry of durationControls) {
      const raw = (entry.declared.options.find((option) => option.value !== entry.declared.defaultValue) ?? entry.declared.options[0])!.value as string | number;
      const seconds = admitNumber(raw)!;
      const where = { vendor: entry.row.vendor, model: entry.row.modelKey, mode: entry.mode.id, declaredAs: entry.declaredAs, picked: raw };
      const before = rowShot(entry.row, entry.mode.id, admitNumber(entry.declared.defaultValue) ?? 5);
      const { controls } = rowSurface(entry.row, before);
      const control = controls.find((candidate) => candidate.key === "duration");
      if (!control || !isParameterControl(control)) { mismatches.push({ ...where, control: "missing" }); continue; }
      const chip = parameterChipOptions(control).find((option) => option.value === String(seconds));
      if (!chip) { mismatches.push({ ...where, chips: parameterChipOptions(control) }); continue; }
      const change = storyboardComposerChange(control, chip.value, controls);
      if (change.kind !== "duration" || change.value !== seconds) { mismatches.push({ ...where, change }); continue; }
      const shot = rowShot(entry.row, entry.mode.id, change.value);
      const headline = rowHeadlineSeconds(entry.row, shot);
      if (!headline || !new RegExp(`^${seconds}(\\D|$)`).test(headline)) mismatches.push({ ...where, headline });
      const plan = planWith(shot);
      for (const [path, node] of [["新建节点", createdNode(entry.row, plan, shot)], ["写回节点", writtenBackNode(entry.row, plan, shot)]] as const) {
        const sent = await sendNode(node);
        if (sent.failure || fieldsCarrying(sent, wireFor(entry, raw)).length === 0) mismatches.push({ ...where, path, failure: sent.failure, body: sent.body });
      }
    }
    expect(mismatches).toEqual([]);
  }, 300_000);
});

// 换了模型，旧模型留下的秒数新模型收不下：行上一处写 5，新建的节点按默认 8 发，写回的节点存着 5、照样发 8。
describe("行上的秒数新模型收不下：行上写的 = 节点存的 = 约价算的 = 发出去的", () => {
  /** 创作者写 seconds 秒，应该落在哪一档：收得下就是它，收不下取最近的，一样近取短的。只从档案原文算，不问产品代码。 */
  function expectedSeconds(control: ModelParameterControl, seconds: number): number {
    const values = control.type === "select" ? control.options.flatMap((option) => admitNumber(option.value) ?? []) : [];
    const { min = -Infinity, max = Infinity, step } = control;
    if (values.length === 0) {
      const inside = Math.min(max, Math.max(min, seconds));
      if (!step || !Number.isFinite(min)) return inside;
      return min + Math.round((inside - min) / step) * step;
    }
    return [...values].sort((a, b) => Math.abs(a - seconds) - Math.abs(b - seconds) || a - b)[0]!;
  }

  /** 比请求用：值是 undefined 的键等于没写。 */
  const plainRequestOf = (node: GenerationCanvasNode) => JSON.parse(JSON.stringify(requestOf(node))) as ReturnType<typeof requestOf>;
  /** 同一镜新建出来的节点和请求只造一次：20 个秒数里很多落到同一档。 */
  const madeOnce = new Map<string, { node: GenerationCanvasNode; request: ReturnType<typeof requestOf> }>();
  function created(row: Row, shot: PlanShot) {
    const key = `${row.vendor} ${JSON.stringify(shot)}`;
    const made = madeOnce.get(key);
    if (made) return made;
    const node = createdNode(row, planWith(shot), shot);
    const fresh = { node, request: plainRequestOf(node) };
    madeOnce.set(key, fresh);
    return fresh;
  }

  /**
   * 发出去的那一处比请求：引擎只看请求，和「行上直接写着 seconds 秒」那个节点的请求一字不差，报文就一样；请求里带的就是 seconds。
   * 每格都真发要两百多秒，请求一样时一个字也多验不出来，所以只有 `send`（下面点名的几例）真发出去比报文。
   */
  async function expectSameSeconds(row: Row, shot: PlanShot, seconds: number, send = false): Promise<string[]> {
    const wrong: string[] = [];
    const where = `${row.vendor}/${row.modelKey}/${shot.modeId} 写着 ${shot.durationSec} 秒，该是 ${seconds} 秒`;
    const declared = rawDeclaration(row, shot.modeId!, "duration")!;
    const headline = rowHeadlineSeconds(row, shot);
    if (!headline || !new RegExp(`^${seconds}(\\D|$)`).test(headline)) wrong.push(`${where}：行上写 ${headline}`);
    const exact = created(row, { ...shot, durationSec: seconds });
    const back = writtenBackNode(row, planWith(shot), shot);
    for (const [path, { node, request }] of [["新建节点", created(row, shot)], ["写回节点", { node: back, request: plainRequestOf(back) }]] as const) {
      const stored = admitNumber(metaOf(node).duration);
      if (stored !== seconds) wrong.push(`${where}：${path}存 ${stored}`);
      if (declared.type === "select") {
        const price = priceOnNode(row, node, pricingFor("duration", declared));
        if (price !== 100 + seconds) wrong.push(`${where}：${path}约价按 ${price === undefined ? "报不出" : price - 100} 秒`);
      }
      const asked = admitNumber((request.extras as Record<string, unknown>).duration);
      if (asked !== seconds) wrong.push(`${where}：${path}的请求里是 ${asked} 秒`);
      if (!isDeepStrictEqual(request, exact.request)) wrong.push(`${where}：${path}的请求不一样 ${JSON.stringify(request)}，该是 ${JSON.stringify(exact.request)}`);
      if (!send) continue;
      const sent = await sendNode(node);
      if (sent.failure || !isDeepStrictEqual(sent, await sendNode(exact.node))) wrong.push(`${where}：${path}发 ${sent.failure ?? JSON.stringify(sent.body)}`);
    }
    return wrong;
  }

  const SWITCHED = [["apimart", "veo3.1-fast-official"], ["apimart", "veo3.1-quality-official"], ["runway", "veo3.1"], ["runway", "veo3.1_fast"]] as const;
  it.each(SWITCHED.flatMap(([vendor, modelKey]) => [4, 5].map((seconds) => ({ vendor, modelKey, seconds }))))(
    "Seedance 选 $seconds 秒，换成 $vendor $modelKey：行上、节点、约价、发出都是 4 秒", async ({ vendor, modelKey, seconds }) => {
      const seedance = rowShot(rowOf("runninghub", "bytedance/seedance-2.0-global"), "text", seconds);
      const row = rowOf(vendor, modelKey);
      const switched = updateShotAt(planWith(seedance), 0, planModelSelection(modelKey, vendor)).shots[0]!;
      // 创作者写的秒数不改写：换回 Seedance 还是他选的那个。
      expect(switched).toMatchObject({ modelKey, modelVendor: vendor, durationSec: seconds });
      expect(await expectSameSeconds(row, { ...switched, modeId: row.archetype.defaultModeId }, 4, true)).toEqual([]);
    });

  it("目录里每个有时长的视频方式 × 1 到 20 秒：四处是同一个数", async () => {
    const wrong: string[] = [];
    let cells = 0;
    for (const row of rows.filter((candidate) => candidate.kind === "video")) {
      for (const mode of row.archetype.modes) {
        const declared = rawDeclaration(row, mode.id, "duration");
        if (!declared || !modeTransportFor(mode, row.archetype, row.vendor)) continue;
        for (let seconds = 1; seconds <= 20; seconds += 1) {
          cells += 1;
          wrong.push(...await expectSameSeconds(row, rowShot(row, mode.id, seconds), expectedSeconds(declared, seconds)));
        }
      }
    }
    expect(cells).toBeGreaterThan(3000);
    expect(wrong.slice(0, 40), `${wrong.length} 处对不上`).toEqual([]);
  });
});

describe("旧目录配置（时长键叫 durationSeconds）的模型在分镜行改时长（设计卡 ★9.12：先复现）", () => {
  // 只有没档案的模型才走旧目录配置（有档案的一律是档案的 duration 控件）。
  const legacy: ModelOption = {
    value: "legacy-video-model", modelKey: "legacy-video-model", label: "Legacy Video", vendor: "legacy-vendor", kind: "video",
    meta: { durs: [{ key: 5, label: "5s" }, { key: 10, label: "10s" }] },
  } as ModelOption;

  // 没有档案的模型：身份照记（选了哪家就是哪家），没有档案就不带任何参数。行上的时长档由分镜行写回那一步按原键写进节点。
  it("没档案的模型：分镜行有旧目录的时长档；行级 meta 和落画布的 meta 记着选的那家，不带参数", () => {
    expect(resolveModelArchetype({ modelKey: "legacy-video-model", vendorKey: "legacy-vendor", meta: legacy.meta }, { variant: EVERY_VARIANT })).toBeNull();
    const controls = storyboardComposerControls(legacy, {}, "video");
    const control = controls.find((candidate) => candidate.key === "durationSeconds");
    expect(control).toBeDefined();
    const chosen = { modelKey: "legacy-video-model", modelVendor: "legacy-vendor", vendor: "legacy-vendor" };
    expect(storyboardComposerMeta({ modelKey: "legacy-video-model", modelVendor: "legacy-vendor", params: { durationSeconds: 10 } }, composerEntryIndex(legacy))).toMatchObject(chosen);
    const planned = buildPlannedNodeMeta({ modelKey: "legacy-video-model", modelVendor: "legacy-vendor", params: { duration: 5, durationSeconds: 10 } }, composerEntryIndex(legacy));
    expect(planned).toMatchObject(chosen);
    expect(planned).not.toHaveProperty("durationSeconds");
  });
});

describe("两个时长字段打架的镜头（用户 / 协调 2026-11-17 定）", () => {
  const row = () => rowOf("runninghub", "bytedance/seedance-2.0-global");
  const read = (durationSec: number, duration: unknown): PlanShot => parseStoryboardPlan({
    ...createEmptyStoryboardPlan(), shots: [rowShot(row(), "text", durationSec, { duration })],
  }).shots[0]!;

  it("durationSec 5 + params.duration \"12\"：读入是 5、params 里没有 duration，行上 5s，两条路都发 \"5\"", async () => {
    const shot = read(5, "12");
    expect(shot.durationSec).toBe(5);
    expect(shot.params).not.toHaveProperty("duration");
    expect(rowHeadlineSeconds(row(), shot)).toMatch(/^5(\D|$)/);
    for (const node of [createdNode(row(), planWith(shot), shot), writtenBackNode(row(), planWith(shot), shot)]) {
      expect((await sendNode(node)).body["body.duration"]).toBe("5");
    }
  });

  it("durationSec 0 + params.duration \"12\"：读入收成 12；新建节点付钱前显示 12、约价按 12；两条路都发 \"12\"", async () => {
    const shot = read(0, "12");
    expect(shot.durationSec).toBe(12);
    expect(shot.params).not.toHaveProperty("duration");
    expect(rowHeadlineSeconds(row(), shot)).toMatch(/^12(\D|$)/);
    const created = createdNode(row(), planWith(shot), shot);
    expect(shownOnNode(row(), created, "duration")?.value).toBe("12");
    expect(priceOnNode(row(), created, pricingFor("duration", rawDeclaration(row(), "text", "duration")!))).toBe(112);
    for (const node of [created, writtenBackNode(row(), planWith(shot), shot)]) {
      expect((await sendNode(node)).body["body.duration"]).toBe("12");
    }
  });

  it("读不出秒数的 params.duration 原样留着，不当 0、不当默认", () => {
    expect(read(0, "12s")).toMatchObject({ durationSec: 0, params: { duration: "12s" } });
  });
});

describe("旧节点、中转草稿、不设时长、推荐器", () => {
  it("画布上存字符串 \"12\" 的 RunningHub Seedance 节点：打开不改写 meta，发 \"12\"", async () => {
    const row = rowOf("runninghub", "bytedance/seedance-2.0-global");
    const node = canvasNode(row, "text", { duration: "12" });
    expect(ensureArchetypeNodeMeta(metaOf(node), row.archetype)).toBeNull();
    expect((await sendNode(node)).body["body.duration"]).toBe("12");
  });

  it("中转草稿：存 \"8\"、存 8 都发 \"8\"，不设发 \"4\"，表单类型不变", async () => {
    const row = rows.find((candidate) => candidate.vendor === relayVendor)!;
    const seconds = async (meta: Record<string, unknown>) => (await sendNode(canvasNode(row, row.archetype.defaultModeId, meta))).body;
    for (const stored of ["8", 8]) expect(await seconds({ duration: stored })).toMatchObject({ "body.__multipart": true, "body.seconds": "8" });
    expect(await seconds({})).toMatchObject({ "body.__multipart": true, "body.seconds": "4" });
  });

  it("Agnes 2.5 / 2.5 Flash 不设时长发 \"5\"；Agnes V2.0 不设时长发 121 帧、24 帧率（编码在补默认之前，补进来的一个字节不动）", async () => {
    for (const modelKey of ["agnes-video-2.5", "agnes-video-2.5-flash"]) {
      expect((await sendNode(canvasNode(rowOf("agnes", modelKey), "text", {}))).body["body.seconds"]).toBe("5");
    }
    const v2 = rows.find((candidate) => candidate.vendor === "agnes" && candidate.kind === "video" && !candidate.modelKey.startsWith("agnes-video-2.5"))!;
    expect((await sendNode(canvasNode(v2, v2.archetype.defaultModeId, {}))).body).toMatchObject({ "body.num_frames": 121, "body.frame_rate": 24 });
  });

  it("放大倍数：门里是 2，报文是 \"2\"", async () => {
    const row = rowOf("kie", "topaz/image-upscale");
    expect(row.archetype.modes[0]!.params.find((control) => control.key === "upscale_factor")?.defaultValue).toBe(2);
    expect((await sendNode(canvasNode(row, "upscale", { upscale_factor: 2 }))).body["body.input.upscale_factor"]).toBe("2");
  });

  it("推荐器：RunningHub Kling 3.0 要 7 秒 → 推荐档位里最近的一档（6 或 8），发出去是那一档的字符串", async () => {
    const candidates = videoCandidates.filter((candidate) => candidate.provider === "runninghub" && candidate.archetype.id === "rh-kling-3.0");
    expect(candidates.length).toBeGreaterThan(0);
    const [top] = recommendVideoGeneration({ prompt: PROMPT, goals: { durationSeconds: 7 } }, candidates).recommendations;
    expect([6, 8]).toContain(top!.params.duration);
    const sent = await sendNode(canvasNode(rowOf("runninghub", top!.modelKey), top!.modeId, { ...top!.params }));
    expect(sent.body["body.duration"]).toBe(String(top!.params.duration));
  });

  it("不误伤：Eleven 的 0–1 数字 style，门里门外原样（Suno v6 基础模式无 style）", () => {
    const styleOf = (prefix: string): [Row, ArchetypeMode, ModelParameterControl] => {
      for (const row of rows.filter((candidate) => candidate.archetype.id.startsWith(prefix))) {
        for (const mode of row.archetype.modes) {
          const control = mode.params.find((candidate) => candidate.key === "style");
          if (control) return [row, mode, control];
        }
      }
      throw new Error(`${prefix} 没有 style`);
    };
    const [eleven, elevenMode, elevenStyle] = styleOf("eleven");
    expect(elevenStyle).toEqual(rawDeclaration(eleven, elevenMode.id, "style"));
    expect(admitParamValue(elevenStyle, 0.35)).toBe(0.35);
    expect(rows.filter((candidate) => candidate.archetype.id.startsWith("suno-v6")).flatMap((row) => row.archetype.modes.flatMap((mode) => mode.params)).some((control) => control.key === "style")).toBe(false);
  });

  it("不误伤：每个能发的文字参数填像数字的值，发出去还是那串字", async () => {
    const mismatches: unknown[] = [];
    let covered = 0;
    for (const row of rows) {
      for (const mode of row.archetype.modes.filter((candidate) => candidate.slots.every((slot) => slot.min === 0))) {
        for (const text of mode.params.filter((control) => control.type === "text" && rawDeclaration(row, mode.id, control.key)?.type === "text")) {
          const sent = await sendNode(canvasNode(row, mode.id, { [text.key]: "4217" }));
          if (sent.failure) continue; // 默认参数在夹具里就发不出的方式（如 Suno 音乐）不归这一格
          covered += 1;
          // 有的文字参数进的是地址（ElevenLabs 的 voice_id 在路径里），一样算发出去了。
          const inUrl = capture.calls[0]?.url.includes("/4217") ?? false;
          if ((fieldsCarrying(sent, "4217").length === 0 && !inUrl) || fieldsCarrying(sent, 4217).length > 0) {
            mismatches.push({ vendor: row.vendor, model: row.modelKey, mode: mode.id, key: text.key, body: sent.body });
          }
        }
      }
    }
    expect(mismatches).toEqual([]);
    expect(covered).toBeGreaterThan(0);
  }, 300_000);

  it("约价：价目「duration:12」对数字 12 和字符串 \"12\" 都命中", () => {
    const pricing: ModelPricing = { cost: 1, enabled: true, specCosts: [{ specKey: "duration:12", cost: 9, enabled: true }] };
    for (const duration of [12, "12"]) {
      expect(deriveShotPrice({ candidate: { providerId: "v", modelId: "m", parameters: { duration } }, resolvePricing: () => pricing })).toEqual({ known: true, amount: 10 });
    }
  });
});
