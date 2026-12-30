/**
 * 内置文本行的推理档位表不许和模型能力的主人分叉（P0：模型会不会推理、有哪几档，主人是 pi 的内置目录）。
 *
 * Arch Wave W0-B（Proposal #7）：原先 `PI_OWNER` 藏在测试文件里、`apimartTexts.ts` 手抄 `thinkingLevelMap`。
 * 现在唯一声明源升格为 `electron/catalog/piOwnerMap.json`，由 `scripts/gen-model-facts.mjs` 生成
 * `electron/shared/modelFacts.generated.ts`，运行时直接消费生成事实，本测试同时核对：
 *   ① `piOwnerMap.json` 每条都能在 `@earendil-works/pi-ai` 读到，且 `UPSTREAM_TEXT_MODEL_FACTS` 与其一致；
 *   ② 声明会推理的 APIMart 文本行点名了主人、档位表逐档等于生成真源、「关」写明了（null 或真关字面量）；
 *   ③ 历史反例（#1787 只写 reasoning、DeepSeek V4 Pro 缺 off、Step 3.7 Flash 无主人）必拦，正例（Terra）通过。
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APIMART_TEXT_MODELS } from "./apimartTexts";
import { readModelDeclaration } from "./modelDeclaration";
import { UPSTREAM_TEXT_MODEL_FACTS, type ThinkingLevelMap } from "../shared/modelFacts.generated";
import ownerMapJson from "./piOwnerMap.json";

type PiRow = { id: string; api?: string; reasoning?: boolean; thinkingLevelMap?: Record<string, string | null> };
type PiOwner = {
  file: string;
  api: string;
  id?: string;
  declareReasoning?: boolean;
  relayOverrides?: {
    offToken?: string | null;
    thinkingLevelMap?: Record<string, string | null>;
  };
};

function expectedThinkingLevelMapOf(owner: PiOwner, pi: PiRow): Record<string, string | null> | undefined {
  const base = pi.thinkingLevelMap ? { ...pi.thinkingLevelMap } : undefined;
  const merged = owner.relayOverrides?.thinkingLevelMap ? { ...(base ?? {}), ...owner.relayOverrides.thinkingLevelMap } : base;
  if (owner.relayOverrides && Object.prototype.hasOwnProperty.call(owner.relayOverrides, "offToken")) {
    return { ...(merged ?? {}), off: owner.relayOverrides.offToken ?? null };
  }
  return merged;
}

const PI_OWNER: Record<string, PiOwner> = ownerMapJson.models as Record<string, PiOwner>;

const piRoot = () => fs.realpathSync(path.resolve(__dirname, "../../node_modules/@earendil-works/pi-ai"));

/** pi 的一份目录按协议分组（`{ "<api>": { "<id>": {...} } }`）；只取主人那一组。 */
function piRowOf(owner: PiOwner, modelKey: string): PiRow | undefined {
  const file = path.join(piRoot(), "dist/providers/data", owner.file);
  const data = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Record<string, PiRow>>;
  const id = owner.id ?? modelKey;
  return Object.values(data[owner.api] ?? {}).find((row) => row?.id === id && row.api === owner.api);
}

type Row = { modelKey: string; meta?: Record<string, unknown> };

/** 一行声明了推理时，按三条规则挑出来的毛病（空 = 合规）。 */
export function reasoningDeclarationProblems(model: Row, owners: Record<string, PiOwner> = PI_OWNER): string[] {
  const declared = readModelDeclaration(model.meta);
  if (declared.reasoning !== true) return [];
  const owner = owners[model.modelKey];
  if (!owner) return [`${model.modelKey}: 声明了推理，但没点名档位表的主人（piOwnerMap.json）`];
  const pi = piRowOf(owner, model.modelKey);
  if (!pi) return [`${model.modelKey}: 主人 ${owner.file}#${owner.api} 里没有这一行`];
  const problems: string[] = [];
  if (pi.reasoning !== true) problems.push(`${model.modelKey}: 主人说它不会推理`);
  const expectedMap = expectedThinkingLevelMapOf(owner, pi);
  if (JSON.stringify(sortKeys(declared.thinkingLevelMap)) !== JSON.stringify(sortKeys(expectedMap))) {
    problems.push(`${model.modelKey}: 档位表 ${JSON.stringify(declared.thinkingLevelMap)} ≠ 主人的 ${JSON.stringify(expectedMap)}`);
  }
  if (declared.thinkingLevelMap?.off === undefined) problems.push(`${model.modelKey}: 「关」那一格没写（null 或真关时发的值）`);
  return problems;
}

function sortKeys(map: ThinkingLevelMap | Record<string, unknown> | undefined) {
  return map ? Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b))) : map;
}

describe("内置行的推理档位表 = 生成真源 modelFacts.generated.ts（上游 pi 出品方表）", () => {
  it("piOwnerMap.json 每项在 pi 与 UPSTREAM_TEXT_MODEL_FACTS 里都读得到且一致", () => {
    for (const [modelKey, owner] of Object.entries(PI_OWNER)) {
      const pi = piRowOf(owner, modelKey);
      expect(pi, `${modelKey} @ ${owner.file}#${owner.api}`).toBeDefined();
      const generated = UPSTREAM_TEXT_MODEL_FACTS[modelKey as keyof typeof UPSTREAM_TEXT_MODEL_FACTS];
      expect(generated, `missing generated fact for ${modelKey}`).toBeDefined();
      expect(generated.reasoning).toBe(Boolean(pi!.reasoning));
      expect(sortKeys(generated.thinkingLevelMap ?? undefined)).toEqual(sortKeys(expectedThinkingLevelMapOf(owner, pi!)));
    }
  });

  it("每一份生成协议都落入同名种子，协议与推理开关独立", () => {
    for (const [key, fact] of Object.entries(UPSTREAM_TEXT_MODEL_FACTS)) {
      const row = APIMART_TEXT_MODELS.find((model) => model.modelKey === key);
      expect(row, key).toBeDefined();
      const declaration = readModelDeclaration(row!.meta);
      expect(declaration.textProtocol ?? null, key).toBe(fact.textProtocol);
      expect(declaration.reasoning === true, key).toBe(fact.declareReasoning);
      expect(declaration.thinkingLevelMap, key).toEqual(fact.declareReasoning ? fact.thinkingLevelMap : undefined);
    }
  });

  it("每一行声明会推理的 APIMart 文本行：点名了主人、档位表逐档等于主人的、「关」写明了", () => {
    const declared = APIMART_TEXT_MODELS.filter((model) => readModelDeclaration(model.meta).reasoning === true);
    const expectedDeclared = Object.entries(UPSTREAM_TEXT_MODEL_FACTS)
      .filter(([, fact]) => fact.declareReasoning)
      .map(([key]) => key)
      .sort();
    expect(declared.map((model) => model.modelKey).sort()).toEqual(expectedDeclared);
    expect(declared.length).toBe(16);
    expect(declared.flatMap((model) => reasoningDeclarationProblems(model))).toEqual([]);
  });

  it("旧案：只写 reasoning: true、不写档位表（#1787 的样子）会被拦", () => {
    const problems = reasoningDeclarationProblems({ modelKey: "gpt-6.1-sol", meta: { textProtocol: "openai-responses", reasoning: true } });
    expect(problems.join("\n")).toMatch(/档位表/);
    expect(problems.join("\n")).toMatch(/「关」那一格没写/);
  });

  it("旧案：主人那张表不写「关」（DeepSeek V4 Pro）——照抄也拦，因为界面写关、上游照默认档推理", () => {
    const pi = piRowOf(PI_OWNER["deepseek-v4-pro"]!, "deepseek-v4-pro");
    const problems = reasoningDeclarationProblems({ modelKey: "deepseek-v4-pro", meta: { reasoning: true, thinkingLevelMap: pi!.thinkingLevelMap } });
    expect(problems).toEqual(["deepseek-v4-pro: 「关」那一格没写（null 或真关时发的值）"]);
  });

  it("旧案：声明了推理、却没有主人的行（各家中转表互相打架的 Step 3.7 Flash）会被拦", () => {
    expect(reasoningDeclarationProblems({ modelKey: "step-3.7-flash", meta: { reasoning: true, thinkingLevelMap: { off: null } } }))
      .toEqual(["step-3.7-flash: 声明了推理，但没点名档位表的主人（piOwnerMap.json）"]);
  });

  it("正例：没声明推理的行不被要求；照主人原样抄、「关」写明的行（GPT-6.1 Terra）通过", () => {
    expect(reasoningDeclarationProblems({ modelKey: "deepseek-v4-pro", meta: {} })).toEqual([]);
    const terra = UPSTREAM_TEXT_MODEL_FACTS["gpt-6.1-terra"];
    expect(terra.offToken).toBe("none");
    expect(terra.canTurnOffThinking).toBe(true);
    expect(reasoningDeclarationProblems({ modelKey: "gpt-6.1-terra", meta: { reasoning: true, thinkingLevelMap: terra.thinkingLevelMap } })).toEqual([]);
  });
});
