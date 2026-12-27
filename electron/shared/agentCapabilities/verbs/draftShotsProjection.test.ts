import { describe, expect, it } from "vitest";
import { verbToTransportCall } from "../../../agentLane/laneVerbTransport";
import { wrongVerbFailure } from "../../agentLane/laneToolContract";
import { NOT_YET_DECLARED, PROVENANCE_UNVERIFIABLE, VERB_FIELD_PROVENANCE } from "./verbFieldProvenance";
import { VERB_DECLARATIONS } from "../verbDeclarations";
import { toPublishedJsonSchema } from "../modelVisibleJsonSchema";
import { SHOT_WRITES } from "../isShotWrite";
import { addAnchorsSchema, addShotsSchema, updateShotsSchema } from "./writeVerbs";

const models = [{ vendor: "apimart", modelId: "image-1", modelAlias: null }, { vendor: "apimart", modelId: "video-1", modelAlias: null }];
const send = (toolName: string, args: unknown) => verbToTransportCall({ toolCallId: "call-1", toolName, args }, models)!.call.args;
const write = (fields = {}, shot = {}) => send("add_shots", { media: "video", ...fields, shots: [{ prompt: "p", ...shot }] });
const setting = (name: string, value: string) => [{ name, value }];

describe("写镜头的三个动作在进入同一份计划前只做词汇转换", () => {
  it("明确写视频却给图片模型，不得靠方式名偷换媒体种类", () => {
    const call = { toolCallId: "wrong", toolName: "add_shots", args: { model: "image-1", media: "video", modeId: "t2i", shots: [{ prompt: "p" }] } };
    expect(() => verbToTransportCall(call, [{ ...models[0]!, kind: "image" }])).toThrow(expect.objectContaining({
      failure: expect.objectContaining({ issues: [expect.objectContaining({ note: expect.stringContaining("write media image") })] }),
    }));
  });
  it("同一比例或时长写两次，冲突拒绝，相同收在专用槽", () => {
    const conflict = (path: string) => expect.objectContaining({ failure: expect.objectContaining({
      code: "tool_arguments_invalid", issues: [expect.objectContaining({ path, note: expect.stringContaining("Next:") })],
      nextAction: expect.stringContaining("call add_shots again"),
    }) });
    expect(() => write({ options: setting("duration", "4") }, { durationSec: 5 })).toThrow(conflict("shots[0].durationSec"));
    expect(() => write({ aspectRatio: "16:9", options: setting("aspectRatio", "9:16") })).toThrow(conflict("aspectRatio"));
    expect(write({ options: setting("duration", "5") }, { durationSec: 5 })).toMatchObject({ shots: [{ parameters: { duration: 5 } }] });
    expect(write({ options: setting("resolution", "2K"), aspectRatio: "16:9" }, { durationSec: 5 }))
      .toMatchObject({ shots: [{ parameters: { duration: 5, aspectRatio: "16:9", resolution: "2K" } }] });
  });
  it("照着一条拆过的片子写：每一镜记上学的是哪几行，新加的记成没有来处；说了行没说哪张表就点明缺什么", () => {
    const note = "多半在讲成分\n问话的她换成了一块秒表";
    const { shots } = send("add_shots", { media: "video", filmTableId: "table-1", filmNote: note, shots: [
      { prompt: "挤一条", filmRowIds: ["fact-3", "fact-4"] }, { prompt: "新加的一镜" },
    ] }) as { shots: Array<{ storyboard?: unknown }> };
    expect(shots[0]!.storyboard).toEqual({ learnedFrom: { tableNodeId: "table-1", rowIds: ["fact-3", "fact-4"], note } });
    expect(shots[1]!.storyboard).toEqual({ learnedFrom: { tableNodeId: "table-1", rowIds: [], note } });
    expect(() => write({}, { filmRowIds: ["fact-3"] })).toThrow(expect.objectContaining({
      failure: expect.objectContaining({ issues: [expect.objectContaining({ path: "shots[0].filmRowIds", note: expect.stringContaining("add filmTableId") })] }),
    }));
  });
  it("照着片子写的秒数是片子里占几秒：原样记下，拍几秒往上取；不照片子写的照旧一字不改", () => {
    const rows = (fields: Record<string, unknown>) => (send("add_shots", { media: "video", ...fields, shots: [{ prompt: "p", durationSec: 2.5 }, { prompt: "p", durationSec: 4 }] }) as {
      shots: Array<{ parameters: unknown; storyboard?: { learnedFrom: { seconds?: number } } }> }).shots;
    expect(rows({ filmTableId: "table-1" }).map(shot => [shot.parameters, shot.storyboard!.learnedFrom.seconds])).toEqual([[{ duration: 3 }, 2.5], [{ duration: 4 }, 4]]);
    expect(rows({}).map(shot => [shot.parameters, shot.storyboard])).toEqual([[{ duration: 2.5 }, undefined], [{ duration: 4 }, undefined]]);
  });
  it("完整名字带供应商，略去名字由宿主补，引用只递 assetId", () => {
    expect(write({ model: "video-1@apimart" }, { references: ["asset-1"] }))
      .toMatchObject({ shots: [{ providerId: "apimart", modelId: "video-1", references: [{ assetId: "asset-1" }] }] });
    const { shots } = write() as { shots: unknown[] };
    expect(shots[0]).not.toHaveProperty("modelId");
    expect(shots[0]).not.toHaveProperty("providerId");
    const written = "doubao-seedream-5-0-pro-unknown-release-with-a-long-model-suffix@volcengine";
    expect(() => write({ model: written })).toThrow(expect.objectContaining({ message: expect.stringContaining(written),
      failure: expect.objectContaining({ issues: [expect.objectContaining({ received: written })] }) }));
  });
  it("同一批带标题、镜号、独立参考与比例更改，地址永远不进候选", () => {
    expect(send("update_shots", { operationId: "op-1", items: [
      { shotId: "shot-1", title: "雨夜", aspectRatio: "1:1", reset: ["resolution"] },
      { shotId: "node-b", aspectRatio: "9:16", references: [] }, { shotId: "shot-3" },
    ] })).toEqual({ operation: "patch", operationId: "op-1", items: [
      { shotId: "shot-1", patch: { title: "雨夜", parameters: { aspectRatio: "1:1", resolution: null } } },
      { shotId: "node-b", patch: { parameters: { aspectRatio: "9:16" }, references: [] } }, { shotId: "shot-3", patch: {} },
    ] });
  });
  it("新开和补写分开；单镜也保留标题，卡片写入作者信息", () => {
    expect(write({ operationId: "new" }, { title: "雨夜" })).toMatchObject({ operation: "create", newPlan: true, shots: [{ title: "雨夜" }] });
    expect(write({ operationId: "op-1" })).toMatchObject({ operation: "extend", operationId: "op-1" });
    expect(send("add_anchors", { anchors: [{ title: "小雨", kind: "character", prompt: "雨衣", carrier: "visual" }] }))
      .toMatchObject({ shots: [{ role: "anchor", prompt: "雨衣", title: "小雨", storyboard: { kind: "character", carrier: "visual" } }] });
    expect(send("add_shots", { operationId: "op-2", media: "video", shots: [{ prompt: "a", title: "甲" }, { prompt: "b", references: ["c"] }] }))
      .toMatchObject({ operation: "extend", operationId: "op-2", shots: [{ title: "甲", taskKind: "text_to_video" }, { taskKind: "image_to_video" }] });
  });
  it("旧词和暴露身份各部分的写法一律拒绝，不自指；新建不能夹带改稿", () => {
    for (const extra of [{ modelId: "image-1" }, { vendor: "apimart" }, { role: "anchor" }, { shotId: "x" },
      { parameters: { aspectRatio: "16:9" } }, { storyboard: {} }, { model: "image-1" }, { taskKind: "text_to_image" }]) {
      expect(addShotsSchema.safeParse({ media: "image", shots: [{ prompt: "p", ...extra }] }).success).toBe(false);
    }
    expect(addShotsSchema.safeParse({ media: "image", aspectRatio: "16:9", shots: [{ prompt: "p" }] }).success).toBe(true);
    expect(addAnchorsSchema.safeParse({ durationSec: 5, anchors: [{ kind: "character", title: "甲", prompt: "p" }] }).success).toBe(false);
    expect(updateShotsSchema.safeParse({ durationSec: 5, items: [{ shotId: "shot-1", prompt: "p" }] }).success).toBe(false);
    expect(updateShotsSchema.safeParse({ items: [{ title: "缺地址" }] }).success).toBe(false);
    expect(() => wrongVerbFailure({ attempted: "add_shots", useInstead: "add_shots", because: "self" })).toThrow(/cannot redirect "add_shots" to itself/);
  });
  it("add_shots 外层 durationSec 被未填写时长的新镜继承，逐镜可覆盖，与 options.duration 冲突拒绝", () => {
    const batched = send("add_shots", {
      media: "video",
      durationSec: 5,
      shots: [{ prompt: "a" }, { prompt: "b", durationSec: 8 }],
    });
    expect(batched).toMatchObject({
      shots: [
        { parameters: { duration: 5 } },
        { parameters: { duration: 8 } },
      ],
    });
    expect(() => send("add_shots", {
      media: "video",
      durationSec: 5,
      options: setting("duration", "4"),
      shots: [{ prompt: "a" }],
    })).toThrow(expect.objectContaining({
      failure: expect.objectContaining({
        code: "tool_arguments_invalid",
        issues: [expect.objectContaining({ path: "shots[0].durationSec", note: expect.stringContaining("Conflicting lengths") })],
      }),
    }));
    expect(send("add_shots", {
      media: "video",
      durationSec: 5,
      options: setting("duration", "5"),
      shots: [{ prompt: "a" }],
    })).toMatchObject({ shots: [{ parameters: { duration: 5 } }] });
  });
  it.each(SHOT_WRITES)("%s 给模型的每一层只有完整模型名，不出现供应商或候选格", name => {
    const schema = toPublishedJsonSchema(VERB_DECLARATIONS.find(verb => verb.name === name)!.schema);
    const json = JSON.stringify(schema);
    expect(json).toContain('"model":');
    if (name !== "add_anchors") expect(json).toContain('"firstFrameModel":');
    expect(json).not.toMatch(/"(modelId|modelKey|vendor|providerId|modelVendor|candidate|provider|taskKind|parameters|storyboard)":/);
  });
});

describe("「模型从哪拿到这个值」那条轴（投影接不住它，所以它留下来了）", () => {
  it("只剩没有运行时 operation 结果 schema 的两个生成动词", () => {
    // 身份棘轮由 check:verb-host-conformance 的仓库基线与变异自检负责。
    expect(Object.keys(PROVENANCE_UNVERIFIABLE).sort())
      .toEqual(["add_shots", "generate"]);
  });

  it("「还没进表」的清单也是棘轮：静默的空白与「想过了」长得一模一样，所以它必须被写出来", () => {
    expect([...NOT_YET_DECLARED].sort()).toEqual([
      "arrange_canvas", "list_models", "look_at_canvas", "look_at_media", "make_artifact",
      "read_script", "read_timeline", "stage_shot", "start_model_setup", "write_script",
    ]);
    // 两份名单不许有交集，加起来也不许漏掉任何一个动词——否则「没进表」就成了静默的第三种状态。
    expect([...Object.keys(VERB_FIELD_PROVENANCE), ...NOT_YET_DECLARED].sort().length).toBe(35);
  });
});
