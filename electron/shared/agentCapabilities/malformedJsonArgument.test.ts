// 「shots: must be array」那 12 次到底是什么——2026-09-21 真实轨迹的回归锁。
//
// 12 段被模型写成 JSON 字符串的 `shots`，**12 段全部解不出来**，而且全部坏在同一个位置：
// `"durationSec": ` 之后跟着 `наш0` / `工商5` / `keyframe = 4` / `补充删除` 这类乱码。
// 容忍层（pi 官方的 `prepareArguments` 钩子，本仓的 `modelArgumentTolerance`）做的是对的：
// 它捏不回来。错的是模型收到的那句话——「shots: must be array」在描述另一个问题，
// 于是模型把同样坏掉的载荷再发一遍（A5 一轮发了三次）。
import { describe, expect, it } from "vitest";

import { MalformedJsonArgumentError, modelArgumentTolerance } from "./modelArgumentTolerance";
import { VERB_DECLARATIONS } from "./verbDeclarations";

const tolerate = modelArgumentTolerance({ arrayFields: ["shots"] });

/** A11 那一次的原文（截短，断点逐字保留）。 */
const A11_BROKEN = '[{\n  "title": "夜归人走近",\n  "prompt": "深夜十一点",\n  "durationSec": наш0,\n  "modelId": "bytedance/seedance"\n}]';

describe("模型把数组写成 JSON 文本", () => {
  it("文本是好的 → 捏回数组，一次往返都不花", () => {
    expect(tolerate({ shots: '[{"prompt":"一只猫"}]' })).toEqual({ shots: [{ prompt: "一只猫" }] });
  });

  it("单个对象 → 一元数组（pi 自己的 edit 工具也这么做）", () => {
    expect(tolerate({ shots: { prompt: "一只猫" } })).toEqual({ shots: [{ prompt: "一只猫" }] });
  });

  it("文本坏了 → 说清坏在哪，而不是「must be array」", () => {
    let thrown: unknown;
    try { tolerate({ shots: A11_BROKEN }) } catch (error) { thrown = error }
    expect(thrown).toBeInstanceOf(MalformedJsonArgumentError);
    const message = (thrown as Error).message;
    expect(message).toContain("not valid JSON");
    // 模型必须看见自己写坏的那几个字，否则它只会把同一段再发一遍。
    // （V8 的 JSON 报错自己就带一段原文摘录；断点在 `"durationSec": ` 之后那串乱码上。）
    expect(message).toContain("наш0");
    expect(message).toContain('Send "shots" as a real JSON value');
  });

  it("阳性对照：不像 JSON 的字符串照旧原样过去，由 schema 去报「期望数组」", () => {
    expect(tolerate({ shots: "请帮我拆五镜" })).toEqual({ shots: "请帮我拆五镜" });
  });
});

describe("新建和修订用各自的结构", () => {
  const create = VERB_DECLARATIONS.find(row => row.name === "add_shots")!;
  const edit = VERB_DECLARATIONS.find(row => row.name === "update_shots")!;
  const good = { media: "image", model: "image-1@apimart", shots: [{ prompt: "镜4" }] };

  it("新镜头必须写提示词，模型身份和参数只能写在这批镜头旁边", () => {
    expect(create.schema.safeParse(good).success).toBe(true);
    expect(create.schema.safeParse({ ...good, shots: [{ title: "镜4" }] }).success).toBe(false);
    const candidate = { providerId: "p", modelId: "b" };
    for (const extra of [{ model: good.model }, { candidate }, { modelId: "b" }, { parameters: { duration: 5 } }, { shotId: "s" }]) {
      expect(create.schema.safeParse({ ...good, shots: [{ prompt: "镜4", ...extra }] }).success).toBe(false);
    }
    expect(create.schema.safeParse({ ...good, candidate }).success).toBe(false);
  });

  it("修订只要求地址。已有镜可以改一项或分多笔改，不接受混写的新镜", () => {
    const item = { shotId: "shot-1", options: [{ name: "resolution", value: "1080p" }] };
    expect(edit.schema.safeParse({ items: [item] }).success).toBe(true);
    expect(edit.schema.safeParse({ items: [item, { shotId: item.shotId, durationSec: 4 }] }).success).toBe(true);
    expect(edit.schema.safeParse({ items: [item, { prompt: "开新镜" }] }).success).toBe(false);
    expect(edit.schema.safeParse({ operationId: "one", ...good }).success).toBe(false);
    expect(create.schema.safeParse({ operationId: "one", ...good }).success).toBe(true);
  });

  it("操作说明明确默认范围与引用来自哪次读", () => {
    expect(create.describe.params).toContain("apply to all");
    expect(edit.describe.params).toContain("look_at_canvas");
    expect(edit.describe.params).toContain("reset");
    expect(create.describe.notWhen).toContain("update_shots");
  });
});
