/**
 * 「点头时封好的那一份 + 轮到时填进去的产物 = 今天轮到时真要发的那一份」：目录里每个模型 × 每个方式 × 上一步出来的图的每种形状。
 *
 * 为什么有它：点头以后发出去的是封好的模板，不是轮到时现造的请求。模板是上一步还没出的时候造的，只要有一处和现造的不一样
 * （画幅、参考图张数、提示词里的 @图片N、改图的自动比例、尾帧），发出去的就不是创作者本来会发的——少一张图、横竖反了，钱照扣。
 *
 * 比的两边（都走真函数、不花钱）：
 *   封好的：`approveCanvasRequests` 在「上一步都没出」的画布上造模板，`matchApprovedRequest` + `fillApprovedRequest` 填回去；
 *   真要发的：上一步真的落进画布（走 store，首帧画幅会照落地规则重铺），再过 `catalogTaskOf` → `prepareCatalogTaskRequest`。
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", async (original) => ({
  ...await original<typeof import("electron")>(),
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (value: string) => Buffer.from(value), decryptString: (value: Buffer) => value.toString() },
}));
const catalogRows = vi.hoisted(() => ({ models: [] as Array<{ kind: string }>, vendors: [] as unknown[] }));
vi.mock("../../src/workbench/api/modelCatalogApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/api/modelCatalogApi")>()),
  listWorkbenchModelCatalogModels: async ({ kind }: { kind?: string } = {}) => catalogRows.models.filter((model) => !kind || model.kind === kind),
  listWorkbenchModelCatalogVendors: async () => catalogRows.vendors,
  getWorkbenchModelCatalogHealth: async () => ({ ok: true, counts: {}, byKind: [], issues: [] }),
}));
vi.mock("../../src/workbench/api/vendorPreferenceApi", () => ({ getVendorPreference: async () => ({ schemaVersion: 1, orderedVendorKeys: ["apimart"] }) }));
// 视频的尾帧要主进程抽：轮到时抽出来的就是这一张。
const EXTRACTED_FRAME = "nomi-local://asset/project-approved/extracted-frame.png";
vi.mock("../../src/desktop/bridge", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/desktop/bridge")>();
  return { ...real, getDesktopBridge: () => ({ ...real.getDesktopBridge(), video: { extractFrame: async () => ({ url: EXTRACTED_FRAME }) } }) };
});

import { buildWorld } from "../../tests/world";
import { listModelCatalogModels, listModelCatalogVendors, readCatalog } from "../catalog/catalogStore";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { approvedRequestProblem, fillApprovedRequest, matchApprovedRequest } from "../shared/canvas/approvedRequest";
import { tiptapDocFromPlainText } from "../shared/canvas/textNodeBody";
import { EVERY_VARIANT, resolveModelArchetype, type ArchetypeMode, type ModelArchetype } from "../shared/modelArchetypes";
import { aspectRatioControlKey, aspectRatioControlsOf, isAutoOptionValue } from "../shared/aspectRatioValue";
import { modeTransportFor } from "../shared/videoCapabilities/modeTransport";
import { variantAllowsMode } from "../shared/videoCapabilities/crossFieldConstraints";
import { quoteSpendLine } from "../ai/onboarding/vendorPricePreview";
import { notifyModelOptionsRefresh, preloadModelOptions } from "../../src/config/modelCatalogCache";
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from "../../src/workbench/project/projectSessionTestHarness";
import type { GenerationCanvasEdgeMode, GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { createGenerationNode } from "../../src/workbench/generationCanvas/model/graphOps";
import { approveCanvasRequests, unsendableNow, type BatchOrder } from "../../src/workbench/generationCanvas/runner/approvedCanvasRequest";
import { catalogTaskOf } from "../../src/workbench/generationCanvas/runner/canvasNodeTask";
import { prepareCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { scopeFactsOf } from "../../src/workbench/generationCanvas/runner/generationScopeFacts";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";

const VENDOR = "apimart";
const NOW = "2026-12-26T00:00:00.000Z";
const PROJECT = { projectId: "project-approved", immutableProjectUuid: "3b241101-e2bb-4255-8caf-4136c566a962", projectGeneration: 1 };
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

const canvas = () => useGenerationCanvasStore.getState();
/** 上一步出来的图是什么形状（比例控件上有的、没有的、差一点点的）。 */
const SHAPES = [[1920, 1080], [1080, 1920], [1024, 1024], [1536, 1024], [1000, 2100], [2521, 1080]] as const;
const SOURCE_KIND = { first_frame: "image", last_frame: "image", image_ref: "image", video_ref: "video", source_video: "video", audio_ref: "audio" } as const;
const EDGE_MODE: Partial<Record<keyof typeof SOURCE_KIND, GenerationCanvasEdgeMode>> = { first_frame: "first_frame", last_frame: "last_frame" };
const EXTENSION = { image: "png", video: "mp4", audio: "mp3" } as const;

/** 上一步各用一个不带参考就发得出去的模型。 */
const SOURCE_MODEL = { image: "gpt-image-2", video: "doubao-seedance-2.0", audio: "seed-audio-1.5", text: "gpt-6-luna" } as const;

type Upstream = { id: string; kind: "image" | "video" | "audio" | "text"; edge: GenerationCanvasEdgeMode };

/** 这个方式每种参考各接两张（放得下的话），再接一段文字：该等的全在等。能放首帧的再来一组：首帧接上一段视频的尾帧。 */
function upstreamSetsOf(mode: ArchetypeMode): Upstream[][] {
  const media = mode.slots.flatMap((slot) => Array.from({ length: Math.min(slot.max ?? 2, 2) }, (_, index): Upstream => ({
    id: `${slot.kind}-${index + 1}`, kind: SOURCE_KIND[slot.kind], edge: EDGE_MODE[slot.kind] ?? "reference",
  })));
  const script: Upstream = { id: "script", kind: "text", edge: "reference" };
  const relay = media.map((entry): Upstream => entry.edge === "first_frame" ? { ...entry, id: "clip", kind: "video" } : entry);
  return [[...media, script], ...(relay.some((entry) => entry.id === "clip") ? [[...relay, script]] : [])];
}

type Shot = { row: Row; mode: ArchetypeMode; ratio?: string | number | boolean };

/** 上一步都还没出的画布：节点、连线都走真的 store。 */
async function layOut({ row, mode, ratio }: Shot, upstreams: Upstream[]): Promise<BatchOrder> {
  const variant = row.archetype.variants?.find((candidate) => variantAllowsMode(candidate, mode.id));
  const ratioKey = aspectRatioControlKey(aspectRatioControlsOf(mode.params));
  const target: GenerationCanvasNode = {
    ...createGenerationNode({ id: "shot", kind: row.kind, prompt: `推近 @[asset:nomi-local://asset/project-approved/pinned.png] 的脸` }),
    meta: {
      modelKey: row.modelKey, modelVendor: VENDOR, vendor: VENDOR,
      archetype: { id: row.archetype.id, modeId: mode.id, ...(variant ? { variantId: variant.id } : {}) },
      ...(ratioKey && ratio !== undefined ? { [ratioKey]: ratio } : {}),
    },
  };
  const sources = upstreams.map((entry) => ({ ...createGenerationNode({ id: entry.id, kind: entry.kind, prompt: entry.id }), meta: { modelKey: SOURCE_MODEL[entry.kind], modelVendor: VENDOR, vendor: VENDOR } }));
  canvas().restoreSnapshot({ nodes: [...sources, target], edges: [], groups: [] });
  for (const entry of upstreams) canvas().connectNodes(entry.id, "shot", entry.edge);
  return { waves: [upstreams.map((entry) => entry.id), ["shot"]], edgesUsed: [...scopeFactsOf(canvas()).edges] };
}

/** 上一步一个一个真的落进画布。 */
function land(upstreams: Upstream[], [width, height]: readonly [number, number]) {
  for (const { id, kind } of upstreams) {
    const { nodes, updateNode, writeNodeBody } = canvas();
    if (kind === "text") { writeNodeBody(id, tiptapDocFromPlainText("雨夜，街口只有一盏灯。")); updateNode(id, { status: "success" }); continue; }
    const url = `nomi-local://asset/project-approved/made-${id}.${EXTENSION[kind]}`;
    const meta = nodes.find((node) => node.id === id)?.meta ?? {};
    updateNode(id, {
      status: "success", result: { id: `result-${id}`, type: kind, url, createdAt: 1 },
      ...(kind === "image" ? { meta: { ...meta, imageWidth: width, imageHeight: height, imageAspectRatio: width / height } } : {}),
    });
  }
}

async function requestNow(runRecordId: string) {
  const { nodes, edges } = canvas();
  const node = nodes.find((candidate) => candidate.id === "shot")!;
  const task = catalogTaskOf(node, { projectTarget: PROJECT, nodes, edges, idempotencyKey: runRecordId });
  return (await prepareCatalogTaskRequest(task.node, task.options)).request;
}

const onWire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const priceOf = (row: Row, request: Parameters<typeof quoteSpendLine>[0]["request"]) => quoteSpendLine({ vendorKey: VENDOR, modelKey: row.modelKey, request }, readCatalog()).price;

describe("点头封好的那一份，填上产物以后 = 真要发的那一份", () => {
  let session: ProjectSessionTestHarness;
  beforeEach(async () => {
    notifyModelOptionsRefresh();
    session = createProjectSessionTestHarness();
    await session.open(PROJECT.projectId);
    await Promise.all([preloadModelOptions("image", "any-published"), preloadModelOptions("video", "any-published")]);
  });
  afterEach(() => session.dispose());
  afterAll(() => { leaveWorld(); world.cleanup(); });

  let waited = 0;
  let relayed = 0;
  for (const row of rows) {
    for (const mode of row.archetype.modes) {
      if (!modeTransportFor(mode, row.archetype, VENDOR)) continue;
      const ratioKey = aspectRatioControlKey(aspectRatioControlsOf(mode.params));
      const ratios = mode.params.find((control) => control.key === ratioKey)?.options.map((option) => option.value) ?? [];
      // 比例没动过 / 停在自动 / 自己选过一种。
      const picks = [...new Set([undefined, ratios.find((value) => isAutoOptionValue(value)), ratios.find((value) => !isAutoOptionValue(value))])];
      it(`${row.modelKey} · ${mode.id}`, async () => {
        const wrong: string[] = [];
        for (const [ratio, upstreams] of picks.flatMap((pick) => upstreamSetsOf(mode).map((set) => [pick, set] as const))) {
          const plan = await layOut({ row, mode, ratio }, upstreams);
          const { nodes, edges, groups } = canvas();
          const { shots, unsendable } = await approveCanvasRequests({ plan, graph: { nodes, edges }, projectTarget: PROJECT });
          const look = await unsendableNow({ plan, graph: { nodes, edges }, projectTarget: PROJECT });
          if (look.size !== unsendable.size) wrong.push(`${ratio ?? "没选比例"}: 出卡前看一眼说 ${look.size} 个发不出去，点头时是 ${unsendable.size} 个`);
          const shot = shots.find((candidate) => candidate.nodeId === "shot");
          const where = `${ratio ?? "没选比例"} · 接着 ${upstreams.map((entry) => entry.id).join("、")}`;
          const problem = shot ? approvedRequestProblem(shot.approved) : `点头时造不出来：${unsendable.get("shot")?.message}`;
          if (!shot || problem) { wrong.push(`${where}: ${problem}`); continue; }
          waited += shot.approved.awaits.length;
          for (const shape of SHAPES) {
            const label = `${where} · 上一步 ${shape.join("×")}`;
            canvas().restoreSnapshot({ nodes, edges, groups });
            land(upstreams, shape);
            const actual = onWire(await requestNow(shot.runRecordId));
            const fill = matchApprovedRequest(shot.approved, actual);
            if (!fill) { wrong.push(`${label}: 轮到时对不上封好的任何一份（${shot.approved.requests.length} 份）`); continue; }
            const sent = fillApprovedRequest(shot.approved, fill, () => true);
            try {
              expect(sent).toEqual(actual);
              // 首帧接上一镜：发出去的是它的最后一帧；自己放的尾帧还在，没有顶到首帧上去。
              if (upstreams.some((entry) => entry.id === "clip")) {
                relayed += 1;
                const wanted = [EXTRACTED_FRAME, ...upstreams.filter((entry) => entry.edge === "last_frame").map((entry) => `nomi-local://asset/project-approved/made-${entry.id}.png`)];
                expect(wanted.filter((url) => !JSON.stringify(sent.extras?.archetypeInput).includes(url))).toEqual([]);
              }
              // 填进去的产物不改价：点头时按哪一份报，发的时候还是那个数。
              expect(priceOf(row, sent as never)).toEqual(priceOf(row, shot.approved.requests[fill.request] as never));
            } catch (error) {
              wrong.push(`${label}: ${String((error as Error).message).slice(0, 600)}`);
            }
          }
        }
        expect(wrong, wrong.slice(0, 4).join("\n")).toEqual([]);
      }, 120_000);
    }
  }

  it("矩阵不是空转：每一格都真的在等上一步", () => {
    expect(rows.length).toBeGreaterThan(20);
    expect(waited).toBeGreaterThan(rows.length * SHAPES.length);
    expect(relayed).toBeGreaterThan(rows.length);
  });
});
