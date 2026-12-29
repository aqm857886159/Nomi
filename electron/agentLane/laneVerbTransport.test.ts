// 门岗（R28 第三层）：延迟目录里的每个动词翻出来的传输方法名，必须被它的目标 lane 适配器认。
//
// 根因合同 2026-09-11-agent-generation-second-door §direct_cause：PR #777 把模型面改成 20 个动词后，
// `verbToTransportCall` 翻出的 `nomi_generation_plan` 不在 `generationTransportAdapters` 手写的方法名
// 白名单里，适配器 `return null`，lane 把它写成 `generation_surface_unavailable`——生成组 4 个动词恒 100% 死。
// 第一层（编译器）：方法名是 `GenerationMethodName` 字面量联合；第二层（单一真相源）：白名单从契约
// `method` surface 派生；这一层兜底：真跑一遍翻译表。加规则前先验它会红（R17）：对着手写九元素数组跑，
// add_shots / generate / check_job / cancel_job 四条红。
import { describe, expect, it } from "vitest";

import { GENERATION_METHOD_NAMES } from "../shared/agentCapabilities/generation";
import { DIRECTOR_WRITE_CAPABILITY } from "../shared/agentCapabilities/directorWrite";
import { resolveCapabilityAlias } from "../shared/agentCapabilities/registry";
import { modelFacingToolSpecs } from "../shared/agentCapabilities/modelFacingToolRegistry";
import { objectFieldKeys } from "../shared/agentCapabilities/verbs/verbProjections";
import { LANE_DEFERRED_TOOL_CATALOG } from "./laneToolCatalog";
import { exportJobTransportCall, verbToTransportCall, type VerbTransportCall } from "./laneVerbTransport";

/** 生成那条 lane 认的方法名，就是契约里登记的那几个。 */
const isGenerationMethodName = (method: string): boolean => (GENERATION_METHOD_NAMES as ReadonlySet<string>).has(method);

/** 每个 lane 的「适配器认不认这个方法名」判据——与各适配器的路由谓词同源。 */
const ACCEPTED_BY_LANE: Record<VerbTransportCall["lane"], (method: string) => boolean> = {
  generation: isGenerationMethodName,
  timeline: (method) => resolveCapabilityAlias(method)?.contract.id === "timeline.write",
  canvas: (method) => {
    if (method === DIRECTOR_WRITE_CAPABILITY.id) return true;
    const id = resolveCapabilityAlias(method)?.contract.id;
    return id === "canvas.delete" || id === "canvas.write" || id === "director.write";
  },
  export: (method) => resolveCapabilityAlias(method)?.contract.id === "export.write",
  media: (method) => resolveCapabilityAlias(method)?.contract.id === "asset.read",
  transcript: (method) => resolveCapabilityAlias(method)?.contract.id === "transcript.read",
  librarySearch: (method) => resolveCapabilityAlias(method)?.contract.id === "skill.read",
  skillWrite: (method) => resolveCapabilityAlias(method)?.contract.id === "skill.write",
};

/** 一份能过每个动词 schema 的最小参数：翻译只改形状不改语义，所以这里只要字段齐。 */
const SAMPLE_FIELDS: Record<string, unknown> = {
  media: "image", anchors: [{ kind: "scene", title: "岸", prompt: "湖边" }],
  domain: "generation", shots: [{ prompt: "海上日出" }], operationId: "op-1", jobId: "op-1", name: "ugc-ad", nodeIds: ["node-1"],
  assetId: "asset-1", categoryId: "cat-1",
  changeId: "timeline:v1:undo-1", expectedRevision: "revision-1",
  dirName: "talking-head", skillMarkdown: "---\nname: x\n---\nbody", provider: "DeepSeek", query: "rain",
  clips: [{ sourceId: "node-1" }], beforeClipId: "clip-1", moves: [{ clipId: "clip-1", startFrame: 0 }], clipIds: ["clip-1"],
  splits: [{ clipId: "clip-1", atFrame: 1 }], clipId: "clip-1", sourceId: "node-1", texts: [{ text: "x", startFrame: 0, endFrame: 9, style: "caption" }],
  aspectRatio: "9:16",
  title: "护手霜短片",
};
/** `items` 是几个动词共用的字段名，里面装的各不相同。 */
const SAMPLE_ITEMS: Record<string, unknown> = {
  update_shots: { shotId: "shot-1", title: "晨" },
  add_voiceovers: { sourceId: "asset-1", startFrame: 0 },
  set_clip_properties: { clipId: "clip-1", gainDb: -6 }, set_transitions: { fromClipId: "clip-1", toClipId: "clip-2", type: "cut" }, update_texts: { clipId: "clip-1", text: "x" },
};

/**
 * 只把**这个动词自己声明过的**字段喂给它。
 *
 * 过去这里是一份大杂烩：20 个动词的字段全塞进同一个对象，每个动词都收到一堆它没声明过的键。
 * 对照表时代看不出问题（`projectByFieldMap` 只挑表里列过的键），投影之后模型面是 `.strict()` 的，
 * 一个外来键就该当场被拒——而那正是生产行为，所以要拒的是这份夹具，不是投影。
 */
/** 少数动词字段名与通用夹具同名但内部形状不同（如导演台三动词的 `shots` / `scene` / `actors`）。 */
const SAMPLE_OVERRIDES: Record<string, Record<string, unknown>> = {
  stage_scene: {
    scene: { environment: "day", template: "room", tags: ["书房"] },
    actors: [{ id: "hero", kind: "person", desc: "主角", placement: { relation: "at", ref: "s1-room-floor" } }],
    shots: [{ id: "wide", window: [0, 3], transitionIn: "cut", subject: "hero", size: "全景", angle: "front", height: "eye", move: { kind: "static" } }],
  },
  stage_cast: {
    directorNodeId: "director-1",
    baseRevision: "revision-1",
    actors: [{ id: "hero", desc: "新描述" }],
  },
  stage_camera: {
    directorNodeId: "director-1",
    baseRevision: "revision-1",
    shots: [{ id: "wide", move: { speed: "medium" } }],
  },
};

function sampleArgsFor(verb: string): Record<string, unknown> {
  if (verb in SAMPLE_OVERRIDES) return SAMPLE_OVERRIDES[verb]!;
  const spec = modelFacingToolSpecs("internal").find((item) => item.name === verb);
  const keys = spec ? objectFieldKeys(spec.schema, `verb ${verb}`) : [];
  return Object.fromEntries(Object.entries({ ...SAMPLE_FIELDS, items: [SAMPLE_ITEMS[verb]] }).filter(([key]) => keys.includes(key)));
}

/**
 * 延迟目录里经领域端口执行的动词 + `check_job`（它是读动词，同样走 `executeRead` 的生成→导出两跳）。
 */
/** 这条消息带上来的可用模型清单（`add_shots` 的完整名字在它里面查）。`video-1` 两家都有：只写 id 要拒。 */
const MODELS = [
  { vendor: "apimart", modelId: "image-1", modelAlias: null },
  { vendor: "apimart", modelId: "video-1", modelAlias: null },
  { vendor: "kie", modelId: "video-1", modelAlias: null },
  { vendor: "kie", modelId: "bytedance/seedance-2", modelAlias: null },
];
const translate = (call: Parameters<typeof verbToTransportCall>[0]) => verbToTransportCall(call, MODELS);

function transportedVerbs(): string[] {
  const deferred = LANE_DEFERRED_TOOL_CATALOG
    .filter((spec) => spec.contractId !== "timeline.read")
    .map((spec) => spec.name);
  const checkJob = modelFacingToolSpecs("internal").find((spec) => spec.name === "check_job");
  return checkJob && !deferred.includes(checkJob.name) ? [...deferred, checkJob.name] : deferred;
}

describe("verbToTransportCall · every transported verb lands on a method its lane adapter accepts", () => {
  for (const verb of transportedVerbs()) {
    it(`${verb} translates to a routable method`, () => {
      const translated = translate({ toolCallId: "call-1", toolName: verb, args: sampleArgsFor(verb) });
      expect(translated, `${verb} has no transport mapping (lane would answer capability_unsupported)`).toBeDefined();
      const { lane, call } = translated!;
      expect(ACCEPTED_BY_LANE[lane](call.toolName),
        `${verb} → ${lane} lane → ${call.toolName}: the ${lane} adapter does not accept this method name`).toBe(true);
    });
  }

  it("check_job / cancel_job route explicit export domain to methods the export adapter accepts", () => {
    for (const verb of ["check_job", "cancel_job"]) {
      const exportCall = exportJobTransportCall({ toolCallId: "call-1", toolName: verb, args: { domain: "export", jobId: "export-1" } });
      expect(resolveCapabilityAlias(exportCall.toolName)?.contract.id, `${verb} explicit export route`).toMatch(/^export\./);
    }
  });

  // ── 2026-09-18 扫描的回归：翻译层**静默丢字段**那一类（`docs/fixes/2026-09-18-verb-host-input-conformance`）──
  //
  // 这一族比「被拒收」更险：模型点名「用 apimart 的 image-1」，翻译层把点名整只丢掉，宿主照用户的
  // 默认模型去**花钱**，而没有任何一层报错。所以这里断的是「值有没有到达宿主」，不是「有没有报错」。
  const create = (model?: string) => {
    const translated = translate({ toolCallId: "one", toolName: "add_shots", args: { media: "image", model, shots: [{ prompt: "海上日出" }] } });
    if (!translated || translated.lane !== "generation") throw new Error("Expected generation transport call");
    return translated;
  };
  it("完整名字拆回两件身份，唯一的一家可补全，补全才写入回执", () => {
    const full = create("image-1@apimart");
    const short = create("image-1");
    expect(full.call.args).toMatchObject({ operation: "create", shots: [{ providerId: "apimart", modelId: "image-1" }] });
    expect(full).not.toHaveProperty("resolvedModels");
    expect(short.call.args).toEqual(full.call.args);
    expect(short.resolvedModels).toEqual([{ written: "image-1", model: "image-1@apimart" }]);
  });
  it("参考卡恒为图片，镜头按整批选模型，每一镜按有没有参考定种类", () => {
    const card = translate({ toolCallId: "a", toolName: "add_anchors", args: {
      model: "image-1@apimart", anchors: [{ kind: "character", title: "小雨", prompt: "短发" }],
    } });
    expect(card?.call.args).toMatchObject({ shots: [{ role: "anchor", taskKind: "text_to_image", providerId: "apimart", modelId: "image-1" }] });
    const batch = translate({ toolCallId: "b", toolName: "add_shots", args: {
      media: "video", model: "video-1@kie", firstFrameModel: "image-1@apimart",
      shots: [{ prompt: "第一镜", firstFramePrompt: "关键帧", durationSec: 3 }, { prompt: "第二镜", references: ["asset-1"] }],
    } });
    expect(batch?.call.args).toMatchObject({ shots: [
      { taskKind: "text_to_video", providerId: "kie", modelId: "video-1", parameters: { duration: 3 },
        storyboard: { keyframe: { enabled: true, prompt: "关键帧", modelKey: "image-1", modelVendor: "apimart" } } },
      { taskKind: "image_to_video", providerId: "kie", modelId: "video-1", references: [{ assetId: "asset-1" }] },
    ] });
  });
  it("同名多家、未知模型都指向 model，列出可抄回的完整名字", () => {
    expect(() => create("video-1")).toThrow(expect.objectContaining({ failure: expect.objectContaining({
      code: "tool_arguments_invalid", issues: [expect.objectContaining({ path: "model", allowed: ["video-1@apimart", "video-1@kie"] })],
    }) }));
    expect(() => create("image-1@kie")).toThrow(expect.objectContaining({ failure: expect.objectContaining({
      code: "generation_input_invalid", problem: expect.objectContaining({ code: "unknown_model", field: "model", nearest: "image-1@apimart", next: "use_nearest_model" }),
      message: expect.stringContaining("model image-1@kie is not in the model list"), nextAction: expect.stringContaining("list_models"),
      issues: [expect.objectContaining({ allowed: expect.arrayContaining(["image-1@apimart"]) })],
    }) }));
  });
  it("有方案号时补一镜仍是追加，改稿只用稳定编号，不按镜数或有无标题猜动作", () => {
    const args = { operationId: "op-1" };
    expect(translate({ toolCallId: "a", toolName: "add_shots", args: { ...args, media: "image", shots: [{ prompt: "换一句" }] } })?.call.args)
      .toMatchObject({ ...args, operation: "extend", shots: [{ prompt: "换一句" }] });
    expect(translate({ toolCallId: "b", toolName: "update_shots", args: { ...args, items: [{ shotId: "shot-2", prompt: "逆光侧脸" }] } })?.call.args)
      .toEqual({ ...args, operation: "patch", items: [{ shotId: "shot-2", patch: { prompt: "逆光侧脸" } }] });
  });

  it("start_model_setup 不经延迟组翻译（它是常驻动词；那条 modelSetup 分支是死的，已删）", () => {
    // 阳性对照：同一把尺子对真正走延迟组的动词返回的是一次翻译，所以 undefined 不是「恒 undefined」。
    expect(translate({ toolCallId: "call-1", toolName: "start_model_setup", args: { provider: "DeepSeek" } })).toBeUndefined();
    expect(translate({ toolCallId: "call-1", toolName: "search_library", args: { query: "turntable" } })).toBeDefined();
  });

  it("tidy_canvas routes through canvas lane as nomi_canvas_edit with tidy_canvas semantic input", () => {
    expect(translate({ toolCallId: "t-1", toolName: "tidy_canvas", args: {} })).toEqual({
      lane: "canvas",
      call: { toolCallId: "t-1", toolName: "nomi_canvas_edit", args: { operation: "tidy_canvas" } },
    });
    expect(translate({ toolCallId: "t-2", toolName: "tidy_canvas", args: { categoryId: "shots" } })).toEqual({
      lane: "canvas",
      call: { toolCallId: "t-2", toolName: "nomi_canvas_edit", args: { operation: "tidy_canvas", categoryId: "shots" } },
    });
  });

  it("search_media and inspect_media translate to their distinct asset.read methods", () => {
    expect(translate({ toolCallId: "m-1", toolName: "search_media", args: { query: "rain", kinds: ["video"], limit: 5 } })).toEqual({
      lane: "media",
      call: { toolCallId: "m-1", toolName: "search_media", args: { query: "rain", kinds: ["video"], limit: 5 } },
    });
    expect(translate({ toolCallId: "m-2", toolName: "inspect_media", args: { assetId: "asset-1" } })).toEqual({
      lane: "media",
      call: { toolCallId: "m-2", toolName: "inspect_media", args: { assetId: "asset-1" } },
    });
    expect(translate({ toolCallId: "m-3", toolName: "inspect_media", args: { assetId: "asset-1", startFrame: 0, endFrame: 90 } })).toEqual({
      lane: "media",
      call: { toolCallId: "m-3", toolName: "inspect_source_range", args: { assetId: "asset-1", startFrame: 0, endFrame: 90 } },
    });
  });

  it("a name that is not a generation method is rejected by the generation adapter", () => {
    // 阳性对照：谓词不是恒真。
    expect(isGenerationMethodName("add_shots")).toBe(false);
    expect(isGenerationMethodName("nomi_generation_plan_v9")).toBe(false);
  });
});
