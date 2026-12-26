/**
 * 一镜换了类型、换了模型，真发出去的还是创作者说的那个画幅：全部图片、视频模型 × 画幅的三种来历。
 *
 * 来历：写在整条片子上；写在每一镜自己身上（老项目，写进比例那一格或模型自己的尺寸键）；片子是横的、这一镜单独改过竖的。
 * 两条路都走生产函数：手动（底栏选模型那一下）、助手（patch_shots）。落成节点的几条路也都走：新建、写回、当首帧图。
 * 判的是报文里读得出宽高的那些值，不读档案的翻译结果，所以落地那层自己错了也骗不过。出站全接在本机，不连供应商。
 */
import { afterAll, expect, it, vi } from "vitest";

// Electron 桩在导入产品模块前就要有目录；同一份根交给测试世界统一回收。
const rootDir = await vi.hoisted(async () => (await import("../../scripts/_test-temp.mjs")).makeTempDir("nomi-shot-aspect-"));
vi.mock("electron", async () => (await import("./parityElectronMock")).electronStub(rootDir));
vi.mock("../catalog/processOperation", async (original) => ({
  ...await original<typeof import("../catalog/processOperation")>(),
  executeProcessOperation: async () => { throw new Error("不启动本机程序"); },
}));
vi.mock("../capabilityCore/rendererBridge", () => ({
  requestRendererDecision: async () => ({ confirmed: true }),
  requestRenderer: async (operation: string) => { throw new Error(`no renderer bridge: ${operation}`); },
}));

import { BUILTIN_VENDOR_SEEDS } from "../catalog/builtinVendorSeeds";
import { readCatalog } from "../catalog/catalogStore";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { buildWorld } from "../../tests/world";
import { readAspectRatioGeometry } from "../shared/aspectRatioValue";
import { resolveModelArchetype, type ArchetypeMode, type ModelArchetype } from "../shared/modelArchetypes";
import type { PlanShot, StoryboardPlan } from "../shared/storyboard/storyboardPlan";
import { toCatalogModelOptions } from "../../src/config/modelOptionMappers";
import type { ModelOption } from "../../src/config/models";
import { createGenerationNode } from "../../src/workbench/generationCanvas/model/graphOps";
import type { GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { buildCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { resolveGenerationReferences } from "../../src/workbench/generationCanvas/runner/generationReferenceResolver";
import { referenceSlotStorage } from "../../src/workbench/generationCanvas/nodes/controls/archetypeMeta";
import { storyboardShotToCreateNodesArgs } from "../../src/workbench/generationCanvas/agent/storyboardPlan";
import { shotKindPatch } from "../../src/workbench/generationCanvas/agent/storyboardPlanEdits";
import { previewStoryboardPatchShots } from "../../src/workbench/generationCanvas/agent/storyboardPatchShots";
import { buildPlannedNodeMeta } from "../../src/workbench/generationCanvas/agent/plannedNodeMeta";
import { projectShotOntoNodeByPlanMode } from "../../src/workbench/creation/storyboard/exec/storyboardProjection";
import { composerEntryIndex, storyboardModelPick } from "../../src/workbench/creation/storyboard/shotRow/storyboardComposerModel";
import { applyShotRowPatch } from "../../src/workbench/creation/storyboard/shotRow/applyShotRowPatch";
import { driveEngineA, installFetchCapture } from "./generationParityTestUtils";

const capture = installFetchCapture();
const now = "2026-12-27T00:00:00.000Z";
const world = buildWorld({
  rootDir, projects: [],
  catalog: { vendors: ["dreamina", "volcengine_speech"].map((key) => ({ key, enabled: true })) },
  encryptedApiKeys: Object.fromEntries(BUILTIN_VENDOR_SEEDS.map(({ key }) => [key, { ...makeApiKeyRecordFromPlain(`sk-parity-${key}`, key, true, now, now) }])),
});
const restoreWorld = world.activate();
const catalog = readCatalog();
afterAll(() => { capture.restore(); restoreWorld(); world.cleanup(); });
const localPrograms = new Set(catalog.mappings.filter((mapping) => mapping.create?.process).map((mapping) => mapping.vendorKey));
const options: ModelOption[] = toCatalogModelOptions(catalog.models.map((model) => ({
  modelKey: model.modelKey, modelAlias: model.modelAlias, vendorKey: model.vendorKey, kind: model.kind, labelZh: model.labelZh, meta: model.meta,
})) as Parameters<typeof toCatalogModelOptions>[0]);

type Row = { vendor: string; modelKey: string; kind: "video" | "image"; archetype: ModelArchetype; mode: ArchetypeMode; option: ModelOption };
const rows = catalog.models.flatMap((model): Row[] => {
  const archetype = resolveModelArchetype({ modelKey: model.modelKey, modelAlias: model.modelAlias, vendorKey: model.vendorKey, meta: model.meta }, { variant: { variantId: undefined, modelId: model.modelKey } });
  const option = options.find((candidate) => candidate.vendor === model.vendorKey && (candidate.modelKey || candidate.value) === model.modelKey);
  const mode = archetype?.modes.find((candidate) => candidate.id === archetype.defaultModeId);
  return archetype && option && mode && (model.kind === "image" || model.kind === "video") && !localPrograms.has(model.vendorKey)
    ? [{ vendor: model.vendorKey, modelKey: model.modelKey, kind: model.kind, archetype, mode, option }] : [];
});

const shot = (row: Row, index: number, own?: string): PlanShot => ({
  index, shotId: `shot-${index}`, shotKind: row.kind === "image" ? "video" : "image", durationSec: 5, anchorIds: [], prompt: `第 ${index} 镜`,
  ...(own ? { params: { aspect_ratio: own } } : {}),
});
/** 老项目的一镜：画幅写在模型自己的尺寸键上（`size`），没进 `aspect_ratio` 那一格。 */
const oldShot = (row: Row, index: number, size: string): PlanShot => ({
  ...shot(row, index), ...(row.kind === "image" ? { modelKey: "doubao-seedance-2.5", modelVendor: "apimart" } : { modelKey: "z-image", modelVendor: "kie" }), params: { size },
});
/** 画幅的三种来历，老写法另列。换的都是第 1 镜。 */
const ORIGINS: Record<string, (row: Row, said: string, other: string) => StoryboardPlan> = {
  写在片子上: (row, said) => ({ title: "t", anchors: [], aspectRatio: said, shots: [shot(row, 1), shot(row, 2)] }),
  写在每一镜上: (row, said) => ({ title: "t", anchors: [], shots: [shot(row, 1, said), shot(row, 2, said)] }),
  这一镜单独改过: (row, said, other) => ({ title: "t", anchors: [], aspectRatio: other, shots: [shot(row, 1, said), shot(row, 2)] }),
  写在尺寸键上: (row, said) => ({ title: "t", anchors: [], shots: [oldShot(row, 1, said)] }),
  尺寸键上又改过: (row, said, other) => previewStoryboardPatchShots({ title: "t", anchors: [], shots: [oldShot(row, 1, other)] },
    { operation: "patch_shots", select: { kind: "all" }, patch: { aspectRatio: said } }).nextPlan,
};
const SWITCHES: Record<string, (plan: StoryboardPlan, row: Row) => StoryboardPlan> = {
  手动: (plan, row) => applyShotRowPatch(plan, 0, {
    ...shotKindPatch(plan.shots[0]!, row.kind),
    ...storyboardModelPick(plan.shots[0]!, null, { modelKey: row.modelKey, modelVendor: row.vendor }, row.kind),
  }),
  助手: (plan, row) => previewStoryboardPatchShots(plan, {
    operation: "patch_shots", select: { kind: "indexes", indexes: [1] }, patch: { shotKind: row.kind, modelKey: row.modelKey, modelVendor: row.vendor },
  } as Parameters<typeof previewStoryboardPatchShots>[1]).nextPlan,
};

/** 这个方式非给不可的素材：必填的参考槽；H3 再生成要的是一条成片的任务号。 */
function requiredInputs(mode: ArchetypeMode): Record<string, unknown> {
  const sourceTask = mode.params.some(({ key }) => key === "source_task_id") ? { source_task_id: "task-1" } : {};
  return Object.assign(sourceTask, Object.fromEntries(mode.slots.flatMap((slot, at) => {
    const storage = slot.min > 0 ? referenceSlotStorage(slot) : null;
    if (!storage) return [];
    const urls = Array.from({ length: slot.min }, (_, index) => `https://assets.example.com/shot-aspect/${at}-${index}.png`);
    return [[storage.metaKey, storage.isArray ? urls : urls[0]]];
  })));
}
const plannedMeta = (plan: StoryboardPlan, target: PlanShot, row: Row) =>
  buildPlannedNodeMeta(storyboardShotToCreateNodesArgs(plan, target).nodes.find((node) => node.kind === row.kind)!, composerEntryIndex(row.option))!;
/** 一镜落成节点的几条路。图片模型还会当「图片+视频」镜的首帧图，它要和那条视频同一个画幅。 */
const LANDINGS: Record<string, (plan: StoryboardPlan, row: Row) => Record<string, unknown> | null> = {
  新建节点: (plan, row) => plannedMeta(plan, plan.shots[0]!, row),
  写回节点: (plan, row) => projectShotOntoNodeByPlanMode(plan, plan.shots[0]!, {
    ...createGenerationNode({ id: "n", kind: row.kind, prompt: "" }), meta: buildPlannedNodeMeta({ modelKey: row.modelKey, modelVendor: row.vendor }, composerEntryIndex(row.option))!,
  } as GenerationCanvasNode).meta as Record<string, unknown>,
  当首帧图: (plan, row) => row.kind === "video" ? null : plannedMeta(plan, {
    ...plan.shots[0]!, shotKind: "video", modelKey: undefined, modelVendor: undefined, modeId: undefined, variantId: undefined,
    keyframe: { enabled: true, prompt: "雨夜", modelKey: row.modelKey, modelVendor: row.vendor },
  }, row),
};

/** 报文里每个读得出宽高的值（`16:9`、`1024x768`、`landscape_16_9`、一对 width / height）的宽高比。 */
function shapesIn(value: unknown): number[] {
  if (typeof value === "string") { const size = readAspectRatioGeometry(value); return size ? [size.width / size.height] : []; }
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  return [...(typeof record.width === "number" && typeof record.height === "number" ? [record.width / record.height] : []), ...Object.values(record).flatMap(shapesIn)];
}
async function shapesSent(row: Row, meta: Record<string, unknown>): Promise<number[] | string> {
  const node = { ...createGenerationNode({ id: "n", kind: row.kind, prompt: "雨夜" }), meta: { ...meta, ...requiredInputs(row.mode) } } as GenerationCanvasNode;
  const request = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, { nodes: [node], edges: [] }), idempotencyKey: "shot-aspect" }).request;
  const record = await driveEngineA(capture, { vendorKey: row.vendor, kind: request.kind, prompt: request.prompt, extras: { ...(request.extras as Record<string, unknown>), projectId: "p" } });
  return capture.calls.length ? shapesIn(capture.calls[0]!.body) : `没发出去：${"failure" in record ? record.failure?.message : ""}`;
}
const apart = (left: number, right: number) => Math.abs(Math.log(left / right));

it("画幅跟着镜头走，换到哪个模型都不翻方向", async () => {
  const wrong: string[] = [];
  let checked = 0;
  for (const row of rows) for (const [said, other] of [["16:9", "9:16"], ["9:16", "16:9"], ["21:9", "9:16"]] as const) {
    const wanted = shapesIn(said)[0]!;
    // 这个模型同方向里最接近的那一档；一档画幅都没有的（跟着输入图或它自己的尺寸走）只要求别发出反方向。
    const nearest = row.mode.params.flatMap((control) => control.options.flatMap((option) => shapesIn(option.value)))
      .filter((shape) => Math.sign(shape - 1) === Math.sign(wanted - 1)).sort((left, right) => apart(left, wanted) - apart(right, wanted))[0];
    // 同一份节点参数只发一次：三种来历、两条路、几种落法本来就该殊途同归。
    const cases = new Map<string, { meta: Record<string, unknown>; from: string[] }>();
    for (const [origin, planOf] of Object.entries(ORIGINS)) for (const [by, switchTo] of Object.entries(SWITCHES)) {
      const plan = switchTo(planOf(row, said, other), row);
      for (const [path, land] of Object.entries(LANDINGS)) {
        const meta = land(plan, row);
        if (!meta) continue;
        const same = JSON.stringify(Object.entries(meta).sort());
        cases.set(same, { meta, from: [...cases.get(same)?.from ?? [], `${origin} ${by} ${path}`] });
      }
    }
    for (const { meta, from } of cases.values()) {
      const shapes = await shapesSent(row, meta);
      const name = `${row.vendor}/${row.modelKey} ${said}`;
      const ok = typeof shapes !== "string" && shapes.every((shape) => Math.sign(shape - 1) === Math.sign(wanted - 1))
        && (nearest === undefined || shapes.some((shape) => apart(shape, wanted) < apart(nearest, wanted) + 0.03));
      checked += from.length;
      if (!ok) wrong.push(`${name} → ${typeof shapes === "string" ? shapes : shapes.map((shape) => shape.toFixed(2)).join("、") || "没发画幅"}（${from.join("；")}）`);
    }
  }
  expect(checked).toBeGreaterThan(rows.length * 3 * 12 - 1);
  expect(wrong).toEqual([]);
}, 600_000);
