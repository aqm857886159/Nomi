/**
 * 内置文本行的推理档位表不许和模型能力的主人分叉（P0：模型会不会推理、有哪几档，主人是 pi 的内置目录）。
 *
 * 为什么要这条（12-05 推理档位没生效的类根因）：#1787 给 GPT-6 Astra / 6.1 Sol 只写了 `reasoning: true`，
 * 没抄 pi 的档位表，pi 于是按默认给出「关 / 最小 / 低 / 中 / 高」——「关」按下去模型照样推理、「最小」上游不认、
 * xhigh / max 没有。请求层单测和假上游演练只核「我们发了什么」，量不出这一类，靠这条在合入前拦。
 *
 * 规则：一行声明了会推理（`meta.reasoning === true`），而 pi 的 OpenAI 目录里有同名模型 → 档位表必须逐档相等。
 * pi 升级改了档位，这里先红，照新的抄。
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APIMART_TEXT_MODELS } from "./apimartTexts";
import { readModelDeclaration } from "./modelDeclaration";

type PiRow = { id: string; api?: string; reasoning?: boolean; thinkingLevelMap?: Record<string, string | null> };

/** pi 的 OpenAI 目录按协议分组（`{ "openai-responses": { "<id>": {...} }, ... }`）；只取 Responses 那组，和这两行的协议同一条。 */
function piOpenAiRows(): PiRow[] {
  const root = fs.realpathSync(path.resolve(__dirname, "../../node_modules/@earendil-works/pi-ai"));
  const file = path.join(root, "dist/providers/data/openai.json");
  const data = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Record<string, PiRow>>;
  return Object.values(data["openai-responses"] ?? {}).filter((row) => row && typeof row.id === "string" && row.api === "openai-responses");
}

/** 声明会推理、且 pi 认识的那些行：（行，pi 那一行）。 */
export function reasoningRowsPiKnows(models: { modelKey: string; meta?: Record<string, unknown> }[], piRows: PiRow[]) {
  return models
    .filter((model) => readModelDeclaration(model.meta).reasoning === true)
    .flatMap((model) => {
      const pi = piRows.find((row) => row.id === model.modelKey);
      return pi ? [{ model, pi }] : [];
    });
}

describe("内置行的推理档位表 = pi 内置目录", () => {
  const piRows = piOpenAiRows();

  it("pi 的 OpenAI 目录读得到，而且认识 GPT-6 Astra / 6.1 Sol（读不到这条就是空过）", () => {
    expect(piRows.map((row) => row.id)).toEqual(expect.arrayContaining(["gpt-6-astra", "gpt-6.1-sol"]));
  });

  it("每一行声明会推理、pi 也认识的 APIMart 文本行：档位表逐档等于 pi 的", () => {
    const pairs = reasoningRowsPiKnows(APIMART_TEXT_MODELS, piRows);
    expect(pairs.map(({ model }) => model.modelKey).sort()).toEqual(["gpt-6-astra", "gpt-6.1-sol"]);
    for (const { model, pi } of pairs) {
      expect(pi.reasoning, `${model.modelKey}: pi 说它会推理`).toBe(true);
      expect(readModelDeclaration(model.meta).thinkingLevelMap, `${model.modelKey}: 档位表照 pi`).toEqual(pi.thinkingLevelMap);
    }
  });

  it("旧案：只写 reasoning: true、不写档位表（#1787 的样子）会被拦", () => {
    const old = [{ modelKey: "gpt-6.1-sol", meta: { textProtocol: "openai-responses", reasoning: true } }];
    const [pair] = reasoningRowsPiKnows(old, piRows);
    expect(readModelDeclaration(pair!.model.meta).thinkingLevelMap).not.toEqual(pair!.pi.thinkingLevelMap);
  });

  it("正例：没声明推理的行、pi 不认识的行都不被要求（不误伤）", () => {
    const rows = [
      { modelKey: "gpt-6.1-terra", meta: {} },
      { modelKey: "deepseek-v4-pro", meta: { reasoning: true } },
    ];
    expect(reasoningRowsPiKnows(rows, piRows)).toEqual([]);
  });
});
