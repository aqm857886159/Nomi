// `draft_shots` 那条**有损投影**的行为锁：三处形状变化各一条，两处「这条路上没有它的位置」各一条。
//
// 这一族的前身是对照表的尺子测试（合成坏表必须在装配期抛）。表删掉之后那些判据没有消失，只是**换了
// 一层**：「一个字段都不许没人管」成了 `tsc`（解构剩下的落进 `Record<string, never>`）、「落点必须在
// 宿主上真的存在」成了返回类型（取自宿主 schema）。编译期的东西没法在 vitest 里断言，所以这里留下的
// 是**行为**那一半——它证明的是：换真相源之后，发出去的载荷与对照表时代逐字节相同。
import { describe, expect, it } from "vitest";

import { verbToTransportCall } from "../../../agentLane/laneVerbTransport";
import { NOT_YET_DECLARED, PROVENANCE_UNVERIFIABLE, VERB_FIELD_PROVENANCE } from "./verbFieldProvenance";
import { VERB_DECLARATIONS } from "../verbDeclarations";
import { toPublishedJsonSchema } from "../modelVisibleJsonSchema";
import { LaneDomainFailure, renderLaneToolFailure, wrongVerbFailure } from "../../agentLane/laneToolContract";

const MODELS = [
  { vendor: "apimart", modelId: "image-1", modelAlias: null },
  { vendor: "apimart", modelId: "video-1", modelAlias: null },
];
const translate = (args: unknown) => verbToTransportCall({ toolCallId: "call-1", toolName: "draft_shots", args }, MODELS)!.call.args;

describe("draft_shots 的投影与对照表时代逐字节相同", () => {
  it("两处时长或比例矛盾时在投影覆盖前拒绝，等价写法可用", () => {
    expect(() => translate({ shots: [{ prompt: "p", durationSec: 5, parameters: { duration: 4 } }] })).toThrow(/durationSec/);
    expect(() => translate({ shots: [{ prompt: "p", aspectRatio: "16:9", parameters: { aspectRatio: "9:16" } }] })).toThrow(/aspectRatio/);
    expect(translate({ shots: [{ prompt: "p", durationSec: 5, parameters: { duration: "5" } }] }))
      .toMatchObject({ parameters: { duration: 5 } });
  });

  it("① 时长落 parameters.duration 并与已有 parameters 合并，不是一个宿主没有的顶层字段", () => {
    expect(translate({ shots: [{ prompt: "p", durationSec: 3, parameters: { seed: 7 } }] }))
      .toMatchObject({ operation: "create", prompt: "p", parameters: { seed: 7, duration: 3 }, cardHidden: true });
  });

  it("② 一个完整名字拆回宿主的两件身份；不点名就两件都不带（宿主按用户默认补）", () => {
    expect(translate({ shots: [{ prompt: "p", model: "image-1@apimart" }] }))
      .toMatchObject({ providerId: "apimart", modelId: "image-1" });
    const unnamed = translate({ shots: [{ prompt: "p" }] }) as Record<string, unknown>;
    expect(unnamed).not.toHaveProperty("modelId");
    expect(unnamed).not.toHaveProperty("providerId");
  });

  it("③ 参考素材出去的是宿主认的引用外壳，身份留给宿主补", () => {
    expect(translate({ shots: [{ prompt: "p", references: ["asset-1", "asset-2"] }] }))
      .toMatchObject({ references: [{ assetId: "asset-1" }, { assetId: "asset-2" }] });
  });

  it("寻址字段提到信封上：改草稿时一镜的 shotId 落在 plan patch 顶层，候选 patch 里没有它", () => {
    // #813 之前这一条是「有意丢弃」，于是「改第 2 镜」永远改的是顶层候选，用户在画布上什么都看不到。
    const patched = translate({ operationId: "op-1", shots: [{ shotId: "shot-2", prompt: "逆光侧脸" }] }) as Record<string, unknown>
    expect(patched).toMatchObject({ operation: "patch", operationId: "op-1", shotId: "shot-2" })
    expect(patched.patch).toEqual({ prompt: "逆光侧脸" })
    // 不带 shotId = 单镜草稿的顶层候选：信封上就不该冒出一个空的寻址字段。
    const topLevel = translate({ operationId: "op-1", shots: [{ prompt: "换一句" }] }) as Record<string, unknown>
    expect(topLevel).not.toHaveProperty("shotId")
  });

  it("信封字段进多镜（改草稿那条路上它们被拒，见下一条）", () => {
    const multi = translate({ shots: [{ role: "anchor", title: "锚", prompt: "a" }, { role: "shot", prompt: "b" }] }) as { shots: Array<Record<string, unknown>> };
    expect(multi.shots[0]).toMatchObject({ role: "anchor", title: "锚", prompt: "a" });
  });

  it("信封落不进去的两条路上当场拒绝，不静默消失", () => {
    // 改一镜（带 shotId）那条路上没有信封的位置。
    expect(() => translate({ operationId: "op-1", shots: [{ shotId: "shot-1", prompt: "p", title: "标题" }] }))
      .toThrow(/shots\[\]\.title/);
    expect(() => translate({ shots: [{ prompt: "p", shotId: "shot-3" }] }))
      .toThrow(/shots\[\]\.shotId/);
  });

  it("带 operationId 的新镜头（不带 shotId、带标题或不止一镜）补到那份方案后面，信封随行（2026-10-05）", () => {
    expect(translate({ operationId: "op-1", shots: [{ prompt: "p", title: "结尾" }] }))
      .toMatchObject({ operation: "extend", operationId: "op-1", shots: [{ prompt: "p", title: "结尾" }] });
    expect(translate({ operationId: "op-1", shots: [{ prompt: "a" }, { role: "anchor", title: "锚", prompt: "b" }] }))
      .toMatchObject({ operation: "extend", shots: [{ prompt: "a" }, { role: "anchor", title: "锚", prompt: "b" }] });
    // 只写一镜、没 shotId、没信封：照旧是改单镜草稿的顶层候选。
    expect(translate({ operationId: "op-1", shots: [{ prompt: "换一句" }] })).toMatchObject({ operation: "patch" });
  });

  it("用户明确要另起一份：newPlan 随新建走到宿主", () => {
    expect(translate({ newPlan: true, shots: [{ prompt: "p" }] })).toMatchObject({ operation: "create", newPlan: true });
    expect(translate({ newPlan: true, shots: [{ prompt: "a" }, { prompt: "b" }] })).toMatchObject({ operation: "create", newPlan: true });
  });

  it("顶层缺省（只剩 taskKind）折进每一镜，逐镜自己写的优先", () => {
    const multi = translate({
      taskKind: "text_to_video",
      shots: [{ role: "anchor", prompt: "a", taskKind: "text_to_image", model: "image-1@apimart" }, { role: "shot", prompt: "b", model: "video-1@apimart" }],
    }) as { shots: Array<Record<string, unknown>> };
    expect(multi.shots[0]).toMatchObject({ taskKind: "text_to_image", providerId: "apimart", modelId: "image-1" });
    expect(multi.shots[1]).toMatchObject({ taskKind: "text_to_video", providerId: "apimart", modelId: "video-1" });
  });
});

describe("「模型从哪拿到这个值」那条轴（投影接不住它，所以它留下来了）", () => {
  it("只剩没有运行时 operation 结果 schema 的两个生成动词", () => {
    // 身份棘轮由 check:verb-host-conformance 的仓库基线与变异自检负责。
    expect(Object.keys(PROVENANCE_UNVERIFIABLE).sort())
      .toEqual(["draft_shots", "generate"]);
  });

  it("「还没进表」的清单也是棘轮：静默的空白与「想过了」长得一模一样，所以它必须被写出来", () => {
    expect([...NOT_YET_DECLARED].sort()).toEqual([
      "arrange_canvas", "list_models", "look_at_canvas", "look_at_media", "make_artifact",
      "read_script", "read_timeline", "stage_shot", "start_model_setup", "write_script",
    ]);
    // 两份名单不许有交集，加起来也不许漏掉任何一个动词——否则「没进表」就成了静默的第三种状态。
    expect([...Object.keys(VERB_FIELD_PROVENANCE), ...NOT_YET_DECLARED].sort().length).toBe(23);
  });
});

describe("比例只有一个家（2026-10-05：用户说 16:9，卡上是档案默认）", () => {
  const draftShots = VERB_DECLARATIONS.find((verb) => verb.name === "draft_shots")!;

  it("①' shots[].aspectRatio 下沉到宿主的语义载体键 parameters.aspectRatio，与时长、已有参数合并", () => {
    expect(translate({ shots: [{ prompt: "p", aspectRatio: "16:9", durationSec: 5, parameters: { resolution: "2K" } }] }))
      .toMatchObject({ operation: "create", parameters: { resolution: "2K", duration: 5, aspectRatio: "16:9" } });
    const multi = translate({ shots: [{ prompt: "a", aspectRatio: "1:1" }, { prompt: "b", aspectRatio: "9:16" }] }) as { shots: Array<Record<string, unknown>> };
    expect(multi.shots.map((shot) => shot.parameters)).toEqual([{ aspectRatio: "1:1" }, { aspectRatio: "9:16" }]);
    const patched = translate({ operationId: "op-1", shots: [{ shotId: "shot-2", aspectRatio: "9:16" }] }) as { patch: Record<string, unknown> };
    expect(patched.patch).toEqual({ parameters: { aspectRatio: "9:16" } });
  });

  it("模型面上 parameters.aspectRatio 当场拒，点名 aspectRatio 字段且绝不自指 draft_shots", () => {
    try {
      draftShots.prepareArguments!({ shots: [{ prompt: "p", parameters: { aspectRatio: "16:9" } }] });
      expect.fail("parameters.aspectRatio must be rejected");
    } catch (error) {
      const failure = (error as LaneDomainFailure).failure;
      expect(failure.code).toBe("tool_arguments_invalid");
      expect(failure.useInstead).toBeUndefined();
      expect(failure.issues?.[0]?.path).toBe("shots.0.parameters.aspectRatio");
      const rendered = renderLaneToolFailure(failure);
      expect(rendered).toMatch(/set aspectRatio on the shot/);
      expect(rendered).not.toMatch(/Use draft_shots instead/);
    }
    expect(() => wrongVerbFailure({ attempted: "draft_shots", useInstead: "draft_shots", because: "self" }))
      .toThrow(/cannot redirect "draft_shots" to itself/);
    // 阳性对照：写在自己的位置上不拒。
    expect(() => draftShots.prepareArguments!({ shots: [{ prompt: "p", aspectRatio: "16:9" }] })).not.toThrow();
  });

  it("schema 收它（严格对象，少这一行模型写了也会被 ajv 拒）", () => {
    expect(draftShots.schema.safeParse({ shots: [{ prompt: "p", aspectRatio: "16:9" }] }).success).toBe(true);
  });
});

describe("模型身份只有一个家（2026-11-15：完整名字 model）", () => {
  it("长完整名字被拒时仍完整回显，不截成无法抄回的 32 字", () => {
    const written = "doubao-seedream-5-0-pro-unknown-release-with-a-long-model-suffix@volcengine";
    try {
      translate({ shots: [{ prompt: "p", model: written }] });
      expect.fail("unknown model must be refused");
    } catch (error) {
      expect((error as { failure: { issues?: Array<{ received?: string }> } }).failure.issues?.[0]?.received).toBe(written);
      expect((error as Error).message).toContain(written);
    }
  });
  const draftShots = VERB_DECLARATIONS.find((verb) => verb.name === "draft_shots")!;
  const IDENTITY_PIECES = ["modelId", "modelKey", "vendor", "providerId", "modelVendor", "candidate", "provider"];
  const keysOf = (schema: unknown): string[] => Object.keys((schema as { properties?: Record<string, unknown> }).properties ?? {});

  it("模型看到的顶层、每镜、关键帧里，点名模型的只有 model 一个字段——两半的身份字段一个都没有", () => {
    const published = toPublishedJsonSchema(draftShots.schema) as { properties: Record<string, { items?: { properties?: Record<string, unknown> } }> };
    const shot = published.properties.shots!.items!;
    const keyframe = (shot.properties!.storyboard as { properties: Record<string, unknown> }).properties.keyframe;
    for (const [where, schema] of [["顶层", published], ["每镜", shot], ["关键帧", keyframe]] as const) {
      const keys = keysOf(schema);
      expect(keys.length, `${where}一个字段都没读到，断言是空的`).toBeGreaterThan(0);
      expect(keys.filter((key) => IDENTITY_PIECES.includes(key)), `${where}又长出了半个身份`).toEqual([]);
      if (where !== "顶层") expect(keys, where).toContain("model");
    }
    // 严格对象：模型写了两半的身份字段，当场拒，不会被静默吃掉。
    expect(draftShots.schema.safeParse({ shots: [{ prompt: "p", modelId: "image-1" }] }).success).toBe(false);
    expect(draftShots.schema.safeParse({ shots: [{ prompt: "p", vendor: "apimart" }] }).success).toBe(false);
  });
});
