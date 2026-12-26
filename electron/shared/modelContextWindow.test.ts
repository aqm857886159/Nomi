// 上下文窗口事实全由 scripts/gen-model-facts.mjs 生成进 modelFacts.generated.ts，无手抄目录表。
import { describe, expect, it } from "vitest";
import { UPSTREAM_CONTEXT_WINDOWS, UPSTREAM_TEXT_MODEL_FACTS } from "./modelFacts.generated";
import { modelContextWindow, officialModelContextWindow } from "./modelContextWindow";

describe("模型上下文窗口 · 生成真源（modelFacts.generated.ts）", () => {
  it("UPSTREAM_CONTEXT_WINDOWS 每一条都带出处和查证日期——包括 unknown 那几条", () => {
    for (const [modelKey, fact] of Object.entries(UPSTREAM_CONTEXT_WINDOWS)) {
      expect(fact.source, modelKey).toMatch(/^https?:\/\//);
      expect(fact.checkedAt, modelKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("有数的条目必须是正整数，并说清这个数是什么", () => {
    for (const [modelKey, fact] of Object.entries(UPSTREAM_CONTEXT_WINDOWS)) {
      if (fact.contextWindow === null) continue;
      expect(Number.isInteger(fact.contextWindow), modelKey).toBe(true);
      expect(fact.contextWindow, modelKey).toBeGreaterThan(0);
      expect(fact.measures, modelKey).toBeTruthy();
    }
  });

  it("换算来的数必须写清原文是什么；unknown 的条目必须写清为什么", () => {
    for (const [modelKey, fact] of Object.entries(UPSTREAM_CONTEXT_WINDOWS)) {
      if (fact.derived || fact.contextWindow === null) {
        expect(fact.note, modelKey).toBeTruthy();
      }
    }
  });

  it("UPSTREAM_TEXT_MODEL_FACTS 与 UPSTREAM_CONTEXT_WINDOWS 不存在大小写冲突", () => {
    const seen = new Set<string>();
    for (const key of Object.keys(UPSTREAM_TEXT_MODEL_FACTS)) {
      const lower = key.toLowerCase();
      expect(seen.has(lower), key).toBe(false);
      seen.add(lower);
    }
    for (const key of Object.keys(UPSTREAM_CONTEXT_WINDOWS)) {
      const lower = key.toLowerCase();
      expect(seen.has(lower), key).toBe(false);
      seen.add(lower);
    }
  });

  it("一手来源自相矛盾或非对话模型时留 undefined，不编造数字", () => {
    expect(officialModelContextWindow("agnes-2.0-flash")).toBeUndefined();
    expect(officialModelContextWindow("MiniMax-H3-Context-IR")).toBeUndefined();
    expect(officialModelContextWindow("minimax-h3-context-ir")).toBeUndefined();
  });

  it("表外的模型键返回 undefined，不借同族的数", () => {
    expect(officialModelContextWindow("deepseek-v9-imaginary")).toBeUndefined();
    expect(officialModelContextWindow("")).toBeUndefined();
    expect(officialModelContextWindow(undefined)).toBeUndefined();
  });
});

describe("modelContextWindow：供应商报的数永远赢，生成表覆盖内置/历史/大小写与 ModelScope/Agnes", () => {
  it("meta 里有就用 meta 的——供应商知道自己那条链路的真实上限", () => {
    expect(modelContextWindow({ contextWindow: 65_536 }, "MiniMax-M3")).toBe(65_536);
    expect(modelContextWindow({ contextWindow: 65_536 }, "minimax-m3")).toBe(65_536);
  });

  it("覆盖 gemini-4-argon 与 minimax-m3 / MiniMax-M3 大小写及 piModelId 别名", () => {
    expect(modelContextWindow(undefined, "gemini-4-argon")).toBe(1_048_576);
    expect(modelContextWindow(undefined, "Gemini-4-Argon")).toBe(1_048_576);
    expect(modelContextWindow(undefined, "minimax-m3")).toBe(1_000_000);
    expect(modelContextWindow(undefined, "MiniMax-M3")).toBe(1_000_000);
    expect(modelContextWindow(undefined, " MINIMAX-M3 ")).toBe(1_000_000);
    expect(modelContextWindow(undefined, "claude-fable-5.1")).toBe(1_000_000);
    expect(modelContextWindow(undefined, "claude-fable-5-1")).toBe(1_000_000);
    expect(modelContextWindow(undefined, "deepseek-v4-pro")).toBe(1_000_000);
  });

  it("保留 ModelScope / Agnes / 历史下架模型键的窗口事实", () => {
    expect(modelContextWindow({}, "Qwen/Qwen3-8B")).toBe(32_768);
    expect(modelContextWindow({}, "qwen/qwen3-8b")).toBe(32_768);
    expect(modelContextWindow({}, "Qwen/Qwen3-30B-A3B")).toBe(32_768);
    expect(modelContextWindow({}, "Qwen/Qwen3-Next-80B-A3B-Instruct")).toBe(262_144);
    expect(modelContextWindow({}, "agnes-2.5-flash")).toBe(524_288);
    expect(modelContextWindow({}, "agnes-2.5-pro")).toBe(1_000_000);
    expect(modelContextWindow({}, "agnes-2.5-pro-alpha")).toBe(1_048_576);
    expect(modelContextWindow({}, "agnes-2.5-pro-beta")).toBe(1_000_000);
    expect(modelContextWindow({}, "deepseek-v3.2")).toBe(131_072);
    expect(modelContextWindow({}, "deepseek-v3.2-think")).toBe(131_072);
    expect(modelContextWindow({}, "deepseek-v3.1-terminus")).toBe(131_072);
    expect(modelContextWindow({}, "deepseek-v4-flash")).toBe(1_048_576);
    expect(modelContextWindow({}, "moonshot-v1-128k-vision-preview")).toBe(131_072);
    expect(modelContextWindow({}, "gemini-3.5-flash")).toBe(1_048_576);
    expect(modelContextWindow({}, "claude-fable-5")).toBe(1_000_000);
    expect(modelContextWindow({}, "gpt-5.5")).toBe(1_050_000);
  });

  it("未知或无效值返回 undefined——环因此画不出来，那是诚实不是缺陷", () => {
    expect(modelContextWindow(undefined, "agnes-2.0-flash")).toBeUndefined();
    expect(modelContextWindow(undefined, "MiniMax-H3-Context-IR")).toBeUndefined();
    expect(modelContextWindow(undefined, "some-self-hosted-model")).toBeUndefined();
    expect(modelContextWindow({ contextWindow: 0 }, "some-self-hosted-model")).toBeUndefined();
    expect(modelContextWindow({ contextWindow: -1 }, "some-self-hosted-model")).toBeUndefined();
  });
});
