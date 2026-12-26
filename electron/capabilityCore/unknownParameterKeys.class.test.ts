// 草稿准入必须在写入时说明哪些键未采用，不能等出卡才静默清掉。合同编译仍拒漏网的未知键。
// 真动词、传输、MCP、持久化与付费卡共用同一份反例。供应商只走本机替身。
import { afterEach, describe, expect, it } from "vitest";

import { createExtendedLaneTools } from "../agentLane/laneExtendedTools";
import { verbToTransportCall } from "../agentLane/laneVerbTransport";
import { GENERATION_METHODS } from "../shared/agentCapabilities/generation";
import type { RuntimeToolDecision } from "../shared/agentCapabilities/transportContracts";
import { writeVerbs } from "../shared/agentCapabilities/verbs/writeVerbs";
import {
  PROJECT_ID, VENDOR, callTool, lease, resetSpendFixture, settleMicrotasks, spendWorld, type SpendWorld,
} from "./agentPanelSpendConfirmTestUtils";
import { ContractCompilationError, compileExecutionContract } from "./executionContract";
import { buildToolErrorOutcome } from "./mcpToolErrorResults";
import { createModuleRegistry } from "./moduleRegistry";

afterEach(resetSpendFixture);

// ── 三类模型的参数表 ────────────────────────────────────────────────────────────
//   vid-model  声明了 aspect_ratio / duration / resolution
//   vid-lite   同一个视频模块里的第二个模型：只有 aspect_ratio / duration（换模型 → resolution 变成「上个模型的残留」）
//   bare-model 一个参数都没声明（用户自己接的中转那种）：判不了，只能原样带过并告警
//   img-model  真实键叫 `size`（模型最常猜成 aspect_ratio 的那一类）
const CAPABILITIES = { submitIdempotency: true, query: true, reconcile: true, cancel: true, materialize: true } as const;
const VIDEO_SCHEMA = {
  duration: { type: "number" },
  aspect_ratio: { type: "string", enum: ["16:9", "9:16", "1:1"] },
  resolution: { type: "string", enum: ["480p", "720p"] },
} as const;
const IMAGE_SCHEMA = { size: { type: "string", enum: ["1024x1024", "1536x1024"] } } as const;
// 模块层的 parameterSchema 故意留空：注册表会把「模块层 + 模型层」并起来当这个模型的表，模块层写了的键
// 同一模块里的每个模型都有——那样「换模型 → 旧参数失效」就造不出来了。
const registry = createModuleRegistry([
  {
    moduleId: "generation.video", version: "1.0.0", inputKinds: ["text", "image"], outputKinds: ["video"], modes: ["text_to_video"],
    parameterSchema: {}, assetInputSchema: { references: { kind: "image", max: 4 } },
    providers: [{ providerId: VENDOR, models: [
      { modelId: "vid-model", modes: ["text_to_video"], parameterSchema: VIDEO_SCHEMA, capabilities: CAPABILITIES },
      { modelId: "vid-lite", modes: ["text_to_video"], parameterSchema: { duration: VIDEO_SCHEMA.duration, aspect_ratio: VIDEO_SCHEMA.aspect_ratio }, capabilities: CAPABILITIES },
      { modelId: "bare-model", modes: ["text_to_video"], parameterSchema: {}, capabilities: CAPABILITIES },
    ] }],
  },
  {
    moduleId: "generation.single-shot", version: "1.0.0", inputKinds: ["text", "image"], outputKinds: ["image"], modes: ["text_to_image"],
    parameterSchema: {}, assetInputSchema: { references: { kind: "image", max: 4 } },
    providers: [{ providerId: VENDOR, models: [{ modelId: "img-model", modes: ["text_to_image"], parameterSchema: IMAGE_SCHEMA, capabilities: CAPABILITIES }] }],
  },
]);

// 真实档案：注册表里的模块层、模型层参数表都留空，合法键完全由内置档案派生（生产里 95% 的模型就是这个形状）。
const realCatalogRegistry = createModuleRegistry([{
  moduleId: "generation.single-shot", version: "1.0.0", inputKinds: ["text", "image"], outputKinds: ["image"], modes: ["text_to_image"],
  parameterSchema: {}, assetInputSchema: { references: { kind: "image", max: 14 } },
  providers: [
    { providerId: "apimart", models: [{ modelId: "z-image-turbo", modes: ["text_to_image"], parameterSchema: {}, capabilities: CAPABILITIES }] },
    { providerId: "kie", models: [{ modelId: "nano-banana-2", modes: ["text_to_image"], parameterSchema: {}, capabilities: CAPABILITIES }] },
  ],
}]);

const AGENT_ORIGIN = { host: "nomi", actorId: "agent-panel" } as const;
const PROMPT = "一只纸船在雨后的水洼里慢慢漂";
const options = (params: Record<string, unknown>) => Object.entries(params).map(([name, value]) => ({ name, value: String(value) }));
const video = (params: Record<string, unknown>, id = "vid-model", count = 1) => ({
  media: "video", model: `${id}@${VENDOR}`, options: options(params),
  shots: Array.from({ length: count }, (_, index) => ({ title: "镜" + (index + 1), prompt: PROMPT })),
});

/** 这条消息带上来的可用模型清单（`add_shots` 的完整名字在 lane 这一侧按它查）：两份注册表里出现的全部模型。 */
const LANE_MODELS = [
  ...["vid-model", "vid-lite", "bare-model", "img-model"].map((modelId) => ({ vendor: VENDOR, modelId, modelAlias: null })),
  { vendor: "apimart", modelId: "z-image-turbo", modelAlias: null },
  { vendor: "kie", modelId: "nano-banana-2", modelAlias: null },
];

/** 近似键：和真实键 `aspect_ratio` 只差一个字符——准入应当把它指出来。 */
const NEAR_MISS = { aspect_ratios: "16:9" };
/** 远键：`img-model` 的真实键叫 `size`，没有任何合法键足够接近——准入不许编一个。 */
const FAR_MISS = { aspect_ratio: "16:9" };

// ── 两个模型面 ──────────────────────────────────────────────────────────────────
/** 被拒 / 放行，归一成一个形状，各扇门才能逐字段比较。 */
type Seen =
  | Readonly<{ accepted: true; result: unknown }>
  | Readonly<{ accepted: false; code: string | undefined; message: string; details?: Readonly<Record<string, string | number>> }>;

function expectCleared(seen: Seen, key: string, updated?: string) {
  const receipt = { clearedParameters: [key] };
  expect(seen).toMatchObject({ accepted: true, result: updated ? { operationId: updated, ...receipt } : receipt });
}

/** Agent 面：动词自己的容忍 + schema → lane 翻译 → 常驻传输适配器（和真 lane 同一条）。 */
function agentDoor(world: SpendWorld) {
  const adapter = world.transport("request");
  let sequence = 0;
  return async (args: Record<string, unknown>): Promise<Seen> => {
    const toolName = "items" in args ? "update_shots" : "add_shots";
    const admitted = writeVerbs().find(verb => verb.name === toolName)!.schema.parse(args);
    const call = verbToTransportCall({ toolCallId: `call-${++sequence}`, toolName, args: admitted }, LANE_MODELS)!.call;
    const decision = await adapter.tryExecute(call, new AbortController().signal);
    if (!decision) throw new Error("the transport adapter did not route " + toolName);
    return seenFromDecision(decision);
  };
}

function seenFromDecision(decision: RuntimeToolDecision): Seen {
  if (decision.ok) return { accepted: true, result: decision.result };
  return { accepted: false, code: decision.admission, message: decision.message ?? "" };
}

/** 对外 MCP 面：直接打规划 handler 的 capability（`nomi_operation_plan` 的 create / plan 落在这里）。 */
function mcpDoor(world: SpendWorld) {
  return async (capability: "create" | "plan", params: Record<string, unknown>): Promise<Seen> => {
    try {
      return { accepted: true, result: await world.handler({ capability, params, lease, origin: { host: "codex" } } as never) };
    } catch (error) {
      if (!(error instanceof ContractCompilationError)) throw error;
      return { accepted: false, code: error.rejection?.code, message: error.message, ...(error.details ? { details: error.details } : {}) };
    }
  };
}

const operationIdOf = (seen: Seen): string => {
  if (!seen.accepted) throw new Error(`expected the draft to be accepted, got: ${seen.message}`);
  const result = seen.result as { operation?: { operationId?: string }; drafted?: { operation?: { operationId?: string } } };
  const id = result.operation?.operationId ?? result.drafted?.operation?.operationId;
  if (!id) throw new Error("accepted result carries no operationId");
  return id;
};

const storedParameters = async (world: SpendWorld, operationId: string) =>
  (await world.operations.read(PROJECT_ID, operationId))!.candidate.parameters;

/** 草稿里每一镜（单镜草稿 = 顶层候选）此刻存着的参数，按镜头顺序。 */
const parametersOfEveryShot = async (world: SpendWorld, operationId: string) => {
  const run = await world.operations.read(PROJECT_ID, operationId);
  return (run!.shots ?? [{ candidate: run!.candidate }]).map((shot) => shot.candidate.parameters);
};

// ── 门表 ────────────────────────────────────────────────────────────────────────
// 创建门：写错的输入进去，什么都不许落（连同一份多镜草稿里写对的那几镜）。
type CreateDoor = Readonly<{ name: string; run: (world: SpendWorld, parameters: Record<string, unknown>, modelId?: string) => Promise<Seen> }>;
const CREATE_DOORS: readonly CreateDoor[] = [
  { name: "add_shots · 单镜", run: (world, parameters, modelId) => agentDoor(world)(video(parameters, modelId)) },
  { name: "add_shots · 多镜共用参数", run: (world, parameters, modelId) => agentDoor(world)(video(parameters, modelId, 2)) },
  {
    name: "MCP create · 一句话",
    run: (world, parameters, modelId = "vid-model") => mcpDoor(world)("create", { prompt: PROMPT, taskKind: "text_to_video", providerId: VENDOR, modelId, parameters }),
  },
  {
    name: "MCP create · 显式 candidate",
    run: (world, parameters, modelId = "vid-model") => mcpDoor(world)("create", {
      candidate: {
        candidateId: "cand-explicit", revision: 1, moduleId: "generation.video", providerId: VENDOR, modelId,
        mode: "text_to_video", prompt: PROMPT, parameters, references: [],
      },
    }),
  },
  {
    name: "MCP create · shots[]",
    run: (world, parameters, modelId = "vid-model") => mcpDoor(world)("create", {
      shots: [undefined, parameters].map(values => ({
        prompt: PROMPT, taskKind: "text_to_video", providerId: VENDOR, modelId, parameters: values ?? {},
      })),
    }),
  },
];

// 改草稿门：已有一份好草稿，写错的 patch 进去，草稿必须一字不动。
type DraftRef = Readonly<{ operationId: string; shotIds: readonly string[] }>;
type PatchDoor = Readonly<{ name: string; multiShot: boolean; run: (world: SpendWorld, draft: DraftRef, parameters: Record<string, unknown>) => Promise<Seen> }>;
const PATCH_DOORS: readonly PatchDoor[] = [
  ...[false, true].map(multiShot => ({
    name: multiShot ? "update_shots · 第 2 镜" : "update_shots · 单镜", multiShot,
    run: (world: SpendWorld, { operationId, shotIds }: DraftRef, parameters: Record<string, unknown>) =>
      agentDoor(world)({ operationId, items: [{ shotId: shotIds.at(-1), options: options(parameters) }] }),
  })),
  { name: "MCP plan · 改草稿", multiShot: false, run: (world, { operationId }, parameters) => mcpDoor(world)("plan", { operationId, patch: { parameters } }) },
  { name: "MCP plan · 改某一镜", multiShot: true, run: (world, { operationId, shotIds }, parameters) => mcpDoor(world)("plan", { operationId, shotId: shotIds[1], patch: { parameters } }) },
];

/** 一份已经存在的好草稿（用 Agent 的门建，和用户真实走的是同一条路）。镜头 id 由宿主发，不由模型写。 */
async function existingDraft(world: SpendWorld, multiShot: boolean): Promise<DraftRef> {
  const created = await agentDoor(world)(video({ aspect_ratio: "9:16", resolution: "480p" }, "vid-model", multiShot ? 2 : 1));
  const operationId = operationIdOf(created);
  const stored = await world.operations.read(PROJECT_ID, operationId);
  return { operationId, shotIds: (stored!.shots ?? []).map((shot) => shot.shotId) };
}

describe("未知键：起草时逐项清掉并回报，直接编合同仍拒", () => {
  async function reference(): Promise<Extract<Seen, { accepted: false }>> {
    try {
      compileExecutionContract({
        candidateId: "cand-reference", revision: 1, moduleId: "generation.video", providerId: VENDOR, modelId: "vid-model",
        mode: "text_to_video", prompt: PROMPT, parameters: NEAR_MISS, references: [],
      }, registry);
    } catch (error) {
      if (!(error instanceof ContractCompilationError)) throw error;
      return { accepted: false, code: error.rejection?.code, message: error.message, ...(error.details ? { details: error.details } : {}) };
    }
    throw new Error("the shared boundary accepted an unknown key");
  }

  it("参照物本身：unknown_parameter，点名写错的那一处、列出合法键、指出最接近的那个", async () => {
    const seen = await reference();
    expect(seen.code).toBe("unknown_parameter");
    expect(seen.details).toEqual({ at: "parameters.aspect_ratios", allowedKeys: "aspect_ratio,duration,resolution", closestKey: "aspect_ratio" });
  });

  for (const door of CREATE_DOORS) {
    it(`创建门 · ${door.name}：当场报未采用的键，存盘无残留，不生成`, async () => {
      const world = spendWorld({ registry });
      const seen = await door.run(world, { ...NEAR_MISS, resolution: "480p" });
      expectCleared(seen, "aspect_ratios");
      const entries = await parametersOfEveryShot(world, operationIdOf(seen));
      expect(entries).toEqual(door.name.includes("多镜") ? [{ resolution: "480p" }, { resolution: "480p" }]
        : door.name.includes("shots[]") ? [{}, { resolution: "480p" }] : [{ resolution: "480p" }]);
      if (door.name.startsWith("MCP")) expect(world.pending()).toBeDefined();
      else expect(world.pending()).toBeUndefined();
      expect(world.vendor.executes, "供应商 0 次").toHaveLength(0);
    });
  }

  for (const door of PATCH_DOORS) {
    it(`改草稿门 · ${door.name}：只改被选中的镜，保留原有比例，下一次读不重复清`, async () => {
      const world = spendWorld({ registry });
      const draft = await existingDraft(world, door.multiShot);
      const { operationId } = draft;
      const seen = await door.run(world, draft, { ...NEAR_MISS, resolution: "720p" });
      expectCleared(seen, "aspect_ratios", door.name.startsWith("update") ? operationId : undefined);
      const edited = { aspect_ratio: "9:16", resolution: "720p" };
      expect(await parametersOfEveryShot(world, operationId)).toEqual(door.multiShot ? [{ ...edited, resolution: "480p" }, edited] : [edited]);
      const parametersBefore = await parametersOfEveryShot(world, operationId);
      const preview = await world.handler({ capability: "preview", params: { operationId }, lease, origin: AGENT_ORIGIN } as never) as { clearedParameters?: string[] };
      expect(preview.clearedParameters).toBeUndefined();
      expect(await parametersOfEveryShot(world, operationId)).toEqual(parametersBefore);
      expect(world.vendor.executes, "供应商 0 次").toHaveLength(0);
    });
  }

  it("远键：真实键叫 size，不要猜一个近似键替用户写入", async () => {
    const world = spendWorld({ registry });
    const seen = await agentDoor(world)({ shots: [{ prompt: PROMPT }], media: "image", model: `img-model@${VENDOR}`, options: options(FAR_MISS) });
    expectCleared(seen, "aspect_ratio");
    const mcp = await mcpDoor(world)("create", { prompt: PROMPT, taskKind: "text_to_image", providerId: VENDOR, modelId: "img-model", parameters: FAR_MISS });
    expectCleared(mcp, "aspect_ratio");
    for (const entry of [seen, mcp]) expect(await storedParameters(world, operationIdOf(entry))).toEqual({});
    expect(world.vendor.executes).toHaveLength(0);
  });

  it("Agent 的文本说明未采用哪一键；直编合同的错误仍给 MCP 结构化提示", async () => {
    const expected = await reference();
    const world = spendWorld({ registry });
    const adapter = world.transport("request");
    const tools = createExtendedLaneTools({ execute: async (call, signal) => adapter.tryExecute(verbToTransportCall(call, LANE_MODELS)!.call, signal) as never });
    const tool = tools.find((candidate) => candidate.name === "add_shots")!;
    const result = await tool.execute(tool.schema.parse(video(NEAR_MISS)), { toolCallId: "turn-1", signal: new AbortController().signal });
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).toContain("Not used: aspect_ratios");
    let thrown: unknown;
    try {
      compileExecutionContract({ candidateId: "cand-reference", revision: 1, moduleId: "generation.video", providerId: VENDOR, modelId: "vid-model",
        mode: "text_to_video", prompt: PROMPT, parameters: NEAR_MISS, references: [] }, registry);
    } catch (error) {
      thrown = error;
    }
    const outcome = buildToolErrorOutcome("nomi_operation_plan", thrown, "en");
    expect(outcome.outcome).toMatchObject({ errorCode: "unknown_parameter", details: expected.details });
  });

  it("真实档案决定键：Z-Image 不收 aspect_ratio，Nano Banana 2 收", async () => {
    const world = spendWorld({ registry: realCatalogRegistry });
    const zImage = { providerId: "apimart", modelId: "z-image-turbo" };
    const image = (model: string) => agentDoor(world)({ shots: [{ prompt: "海边日出" }], media: "image", model, options: options(FAR_MISS) });
    const cleared = await image("z-image-turbo@apimart");
    expectCleared(cleared, "aspect_ratio");
    const viaMcp = await mcpDoor(world)("create", { prompt: "海边日出", taskKind: "text_to_image", ...zImage, parameters: { aspect_ratio: "16:9" } });
    expectCleared(viaMcp, "aspect_ratio");
    for (const entry of [cleared, viaMcp]) expect(await storedParameters(world, operationIdOf(entry))).not.toHaveProperty("aspect_ratio");
    const nano = await image("nano-banana-2@kie");
    expect(nano.accepted).toBe(true);
    expect(await storedParameters(world, operationIdOf(nano))).toEqual({ aspect_ratio: "16:9" });
    expect(world.vendor.executes).toHaveLength(0);
  });
});

describe("放行的一侧：声明过的键照常过，值原样到达供应商；读盘归一不碰新写的键", () => {
  it("声明过的键：起草 → 改草稿 → 摆卡 → 点生成，供应商收到的就是模型写的那一份", async () => {
    const world = spendWorld({ registry });
    const { operationId, shotIds } = await existingDraft(world, false);
    // 只改被点名的键：比例 9:16 → 16:9，清晰度不动。
    const patched = await agentDoor(world)({ operationId, items: [{ shotId: shotIds[0], options: options({ aspect_ratio: "16:9" }) }] });
    expect(patched.accepted).toBe(true);
    expect(await storedParameters(world, operationId)).toEqual({ aspect_ratio: "16:9", resolution: "480p" });
    expect(await callTool(world.transport("request"), GENERATION_METHODS.plan, { operation: "present", operationId })).toMatchObject({ ok: true });
    expect(world.pending(), "卡出来了").toBeDefined();
    expect(world.vendor.executes, "点之前一个字节都不发").toHaveLength(0);
    expect(await world.generate()).toEqual({ ok: true, code: "handed_over" });
    await world.renderer.drain();
    await settleMicrotasks();
    expect(world.vendor.executes).toHaveLength(1);
    expect(world.vendor.executes[0]!.request.extras).toMatchObject({ aspect_ratio: "16:9", resolution: "480p" });
  });

  it("读盘归一不碰新写的键：写入门放行的每一个键，预览 / 改提示词 / 摆卡这三次读之后还在，也没有被报成「清掉了」", async () => {
    for (const multiShot of [false, true]) {
      const world = spendWorld({ registry });
      const { operationId, shotIds } = await existingDraft(world, multiShot);
      const readBack = () => parametersOfEveryShot(world, operationId);
      const written = await readBack();
      expect(written.every((parameters) => parameters.aspect_ratio === "9:16" && parameters.resolution === "480p")).toBe(true);

      const preview = await world.handler({ capability: "preview", params: { operationId }, lease, origin: AGENT_ORIGIN } as never) as { clearedParameters?: string[] };
      expect(preview.clearedParameters).toBeUndefined();
      expect(await readBack()).toEqual(written);

      // 第一次读不是预览，而是改一句提示词——此前 `changeset` 之外没有任何地方会提到被清掉的键。
      const revised = await world.handler({ capability: "plan", params: { operationId, patch: { prompt: "改一句提示词" }, ...(multiShot ? { shotId: shotIds[0] } : {}) }, lease, origin: AGENT_ORIGIN } as never) as { changeset?: { clearedParameters?: string[] } };
      expect(revised.changeset?.clearedParameters).toBeUndefined();
      expect(await readBack()).toEqual(written);

      await callTool(world.transport("request"), GENERATION_METHODS.plan, { operation: "present", operationId });
      expect(await readBack()).toEqual(written);
    }
  });

  it("空参数表：写入时逐键明报未采用，预览不重复清理，生成不把未知参数带出去", async () => {
    const world = spendWorld({ registry });
    const created = await mcpDoor(world)("create", { prompt: PROMPT, providerId: VENDOR, modelId: "bare-model", taskKind: "text_to_video", parameters: { whatever: 1, label: "x" } });
    expect(created).toMatchObject({ accepted: true, result: { clearedParameters: expect.arrayContaining(["whatever", "label"]) } });
    const operationId = operationIdOf(created);
    const preview = await world.handler({ capability: "preview", params: { operationId }, lease, origin: AGENT_ORIGIN } as never);
    expect(preview).toMatchObject({ contract: { parameters: {} } });
    expect(preview).not.toHaveProperty("clearedParameters");
    expect(await storedParameters(world, operationId)).toEqual({});
    expect(await world.generate()).toEqual({ ok: true, code: "handed_over" });
    await world.renderer.drain();
    expect(world.vendor.executes).toHaveLength(1);
    const extras = world.vendor.executes[0]!.request.extras ?? {};
    for (const key of ["whatever", "label"]) expect(extras).not.toHaveProperty(key);
  });

  it("换模型：旧残留和新写的未知键都须回报", async () => {
    const world = spendWorld({ registry });
    const { operationId, shotIds } = await existingDraft(world, false);
    // 换成没有 resolution 的 vid-lite：上个模型的 resolution 是残留，清掉并如实上报，不拒。
    const switched = await agentDoor(world)({ operationId, items: [{ shotId: shotIds[0], model: `vid-lite@${VENDOR}` }] });
    expect(switched.accepted).toBe(true);
    expectCleared(switched, "resolution", operationId);
    expect(await storedParameters(world, operationId)).toEqual({ aspect_ratio: "9:16" });

    const repeated = await agentDoor(world)({ operationId, items: [{ shotId: shotIds[0], model: `vid-lite@${VENDOR}`, options: options({ resolution: "720p" }) }] });
    expectCleared(repeated, "resolution", operationId);
    expect(await storedParameters(world, operationId)).toEqual({ aspect_ratio: "9:16" });
  });

  it("多镜草稿里只换第 2 镜的模型：只有那一镜的残留被清、被报；第 1 镜原样", async () => {
    const world = spendWorld({ registry });
    const { operationId, shotIds } = await existingDraft(world, true);
    const switched = await agentDoor(world)({ operationId, items: [{ shotId: shotIds[1], model: `vid-lite@${VENDOR}` }] });
    expect(switched.accepted).toBe(true);
    expectCleared(switched, "resolution", operationId);
    expect(await parametersOfEveryShot(world, operationId)).toEqual([{ aspect_ratio: "9:16", resolution: "480p" }, { aspect_ratio: "9:16" }]);
  });

  it("存量旧草稿（升级前落盘、没经过写入准入）：读盘照旧清并如实上报，之后不再有残留；草稿还读得起来", async () => {
    const world = spendWorld({ registry });
    await world.operations.create({
      operationId: "op-legacy", projectId: PROJECT_ID, now: "2026-10-24T00:00:00.000Z", origin: AGENT_ORIGIN,
      candidate: {
        candidateId: "cand-legacy", revision: 1, moduleId: "generation.video", providerId: VENDOR, modelId: "vid-model",
        mode: "text_to_video", prompt: PROMPT, parameters: { aspect_ratio: "9:16", legacy_knob: 9 }, references: [],
      },
    });
    const first = await world.handler({ capability: "preview", params: { operationId: "op-legacy" }, lease, origin: AGENT_ORIGIN } as never) as
      { clearedParameters?: string[]; contract: { parameters: Record<string, unknown> } };
    expect(first.clearedParameters).toEqual(["legacy_knob"]);
    expect(first.contract.parameters).toEqual({ aspect_ratio: "9:16" });
    expect(await storedParameters(world, "op-legacy")).toEqual({ aspect_ratio: "9:16" });
    const second = await world.handler({ capability: "preview", params: { operationId: "op-legacy" }, lease, origin: AGENT_ORIGIN } as never) as { clearedParameters?: string[] };
    expect(second.clearedParameters).toBeUndefined();
  });
});

describe("已知缺口（设计卡 §1.3 G2 / §3-1）：留可执行的复现，修它的那一刀翻成 it", () => {
  // 意图键（`GENERATION_PLANNING_HINTS`：cameraIntent / preferredFamily / preserveCharacter …）是 Nomi 的推荐器读的，
  // 永不上 wire。写入门（`compileParameters`）认它们、放行、落盘；读盘归一用的是另一个判据（`stripParametersNotAccepted`
  // 只看「在不在这个模型的参数表里」），意图键永远不在表里——于是写入放行的键，第一次读就被悄悄清掉
  // （只有预览会把它报成 clearedParameters，改提示词 / 摆卡 / 封印前的读一个字都不说）。
  //
  // 断言写成与方向无关的不变量：**写入门落了盘的，第一次读之后还是那一份**。设计卡 §3-1 给了两条出路
  // （读盘认意图键 / 写入时就不存意图键），任何一条修好，这条都会转绿，`it.fails` 随之变红，提醒翻回 `it`。
  it.fails("意图键：写入放行并落盘的键，第一次读（改一句提示词）之后还是那一份", async () => {
    const world = spendWorld({ registry });
    const created = await mcpDoor(world)("create", { prompt: PROMPT, providerId: VENDOR, modelId: "vid-model", taskKind: "text_to_video", parameters: { resolution: "480p", cameraIntent: "pan", preserveCharacter: true } });
    const operationId = operationIdOf(created);
    const written = await storedParameters(world, operationId);
    await world.handler({ capability: "plan", params: { operationId, patch: { prompt: "改一句提示词" } }, lease, origin: AGENT_ORIGIN } as never);
    expect(await storedParameters(world, operationId)).toEqual(written);
  });
});
