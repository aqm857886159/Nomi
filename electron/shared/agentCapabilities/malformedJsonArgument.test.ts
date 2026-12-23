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
import { renderLaneToolFailure } from "../agentLane/laneToolContract";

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

// 时长有两个家，正是那 12 段 JSON 断掉的地方。判据与「一镜两个模型身份」同一个函数。
describe("一镜把同一件事写了两遍", () => {
  const prepare = (args: unknown) => {
    const spec = VERB_DECLARATIONS.find((declaration) => declaration.name === "draft_shots")!;
    return spec.prepareArguments!(args);
  };

  it("durationSec 与 parameters.duration 打架 → 当场点名字段路径与两个数，绝不自指 draft_shots", () => {
    try {
      prepare({ shots: [{ prompt: "镜4", durationSec: 43.7, parameters: { duration: 5 } }] });
      expect.fail("conflicting duration must be rejected");
    } catch (error) {
      const failure = (error as { failure: { code: string; useInstead?: string; issues?: Array<{ path: string; received?: string }> } }).failure;
      expect(failure.code).toBe("tool_arguments_invalid");
      expect(failure.useInstead).toBeUndefined();
      expect(failure.issues?.[0]?.path).toBe("shots.0.parameters.duration");
      expect(failure.issues?.[0]?.received).toBe("5");
      const rendered = renderLaneToolFailure(failure);
      expect(rendered).toMatch(/received 5/);
      expect(rendered).toMatch(/Conflicts with durationSec=43\.7/);
      expect(rendered).not.toMatch(/Use draft_shots instead/);
    }
  });

  it("两处写的是同一个数 → 放行（那不是歧义）", () => {
    expect(() => prepare({ shots: [{ prompt: "镜4", durationSec: 5, parameters: { duration: 5 } }] })).not.toThrow();
  });

  it("模型身份只有一个家（2026-11-15）：旧的 modelId / candidate 在形状上就写不进来，「两处打架」无从发生", () => {
    const spec = VERB_DECLARATIONS.find((declaration) => declaration.name === "draft_shots")!;
    expect(spec.schema.safeParse({ shots: [{ prompt: "镜4", model: "image-1@apimart" }] }).success).toBe(true);
    expect(spec.schema.safeParse({ shots: [{ prompt: "镜4", modelId: "a" }] }).success).toBe(false);
    expect(spec.schema.safeParse({ shots: [{ prompt: "镜4", candidate: { providerId: "p", modelId: "b" } }] }).success).toBe(false);
    expect(spec.schema.safeParse({ candidate: { providerId: "p", modelId: "b" }, shots: [{ prompt: "镜4" }] }).success).toBe(false);
  });

  it("说明书自己也只承认一个家——否则模型读到的和宿主执行的不是一回事", () => {
    const spec = VERB_DECLARATIONS.find((declaration) => declaration.name === "draft_shots")!;
    const printed = JSON.stringify(spec.schema);
    expect(printed).toContain("The only place for length, never parameters");
    // parameters 的说明只承认时长与比例各有自己的家（2026-10-05 为压回 schema 预算，两件并成一句）。
    expect(printed).toContain("but length/ratio; revisions change named keys only, null deletes.");
    expect(printed).toContain("e.g. 16:9 or auto.");
  });
});

// 「新建」与「修订」是两种形状，而 schema 只有一份。2026-09-21 实测里这条是自相矛盾的：
// prompt 在 schema 上必填，同一份说明书却告诉模型「改草稿改的是提示词/模型/参数/参考」。
describe("draft_shots 的两种形状", () => {
  const parse = (args: unknown) => {
    const spec = VERB_DECLARATIONS.find((declaration) => declaration.name === "draft_shots")!;
    return spec.schema.safeParse(args);
  };
  const issues = (args: unknown) => {
    const result = parse(args);
    return result.success ? [] : result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  };

  it("只改一个参数的修订，不必把整段提示词再抄一遍", () => {
    expect(parse({ operationId: "op-1", shots: [{ shotId: "shot-1", parameters: { resolution: "1080p" } }] }).success).toBe(true);
  });

  it("新建一镜仍然必须给 prompt——宽容不等于没有形状", () => {
    expect(issues({ shots: [{ title: "镜 1" }] }).join("\n")).toMatch(/a new shot needs a prompt/);
  });

  it("修订却一个字段都没改 = 一次没有意义的往返，当场说清", () => {
    expect(issues({ operationId: "op-1", shots: [{ shotId: "shot-1" }] }).join("\n")).toMatch(/changes nothing/);
  });

  it("说明书自己承认这三种形状——schema 与描述不许各说各的", () => {
    // 新建 / 补新镜头 / 批量改已有镜头（2026-11-28 起解除单镜死锁，支持一次调用批量改多镜）。
    const spec = VERB_DECLARATIONS.find((declaration) => declaration.name === "draft_shots")!;
    expect(spec.describe.params).toMatch(/No operationId: new plan/);
    expect(spec.describe.params).toMatch(/operationId \+ shots without shotId: append/);
    expect(spec.describe.params).toMatch(/operationId \+ shots with shotId: revise one or more/);
    expect(JSON.stringify(spec.schema)).toContain("required for a new shot");
  });

  it("带 operationId 的形状不许含糊：支持一次批量改多镜，但禁同批混写补镜与改镜、禁重复 shotId，补新镜头要有 prompt", () => {
    expect(issues({ operationId: "op-1", shots: [{ shotId: "shot-1", prompt: "a" }, { shotId: "shot-2", prompt: "b" }] })).toEqual([]);
    expect(issues({ operationId: "op-1", shots: [{ shotId: "shot-1", prompt: "a" }, { prompt: "b" }] }).join(" | "))
      .toMatch(/cannot mix revising existing shots/);
    expect(issues({ operationId: "op-1", shots: [{ shotId: "shot-1", prompt: "a" }, { shotId: "shot-1", prompt: "b" }] }).join(" | "))
      .toMatch(/duplicate shotId/);
    expect(issues({ operationId: "op-1", shots: [{ title: "结尾" }] }).join(" | ")).toMatch(/a new shot needs a prompt/);
    expect(issues({ operationId: "op-1", newPlan: true, shots: [{ prompt: "a" }] }).join(" | ")).toMatch(/omit operationId/);
    expect(issues({ operationId: "op-1", shots: [{ title: "结尾", prompt: "a" }] })).toEqual([]);
  });
});
