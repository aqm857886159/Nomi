/**
 * 内置文本行的推理档位表不许和模型能力的主人分叉（P0：模型会不会推理、有哪几档，主人是 pi 的内置目录）。
 *
 * 为什么要这条（12-05 推理档位没生效的类根因）：#1787 给 GPT-6 Astra / 6.1 Sol 只写了 `reasoning: true`，
 * 没抄 pi 的档位表，pi 于是按默认给出「关 / 最小 / 低 / 中 / 高」——「关」按下去模型照样推理、「最小」上游不认、
 * xhigh / max 没有。请求层单测和假上游演练只核「我们发了什么」，量不出这一类，靠这条在合入前拦。
 *
 * 规则（设计卡 docs/plan/2026-12-05-builtin-reasoning-levels.md ★3）：
 *   ① 一行声明了会推理（`meta.reasoning === true`），就必须在下面 `PI_OWNER` 里点名它的主人——出品方自己在 pi 里的那份目录
 *      （同名一个 id 在 pi 里有 3–6 张不同的表，各家中转站各写各的；只有出品方那张说的是模型本身）。没点名 = 红。
 *   ② 档位表逐档等于主人那一行。pi 升级改了档位，这里先红，照新的抄。
 *   ③ 「关」那一格必须写明：`null`（关不掉，菜单里不出现「关」）或一个字符串（真关时发的值）。主人那张表没写这一格
 *      （DeepSeek V4 Pro、MiniMax M3 那样）时，pi 在通用协议上选「关」什么都不发，上游照默认档推理——界面写关、实际没关，
 *      这类行不许声明，等有了能发的「关」再说。
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APIMART_TEXT_MODELS } from "./apimartTexts";
import { readModelDeclaration } from "./modelDeclaration";

type PiRow = { id: string; api?: string; reasoning?: boolean; thinkingLevelMap?: Record<string, string | null> };
/** `id`：pi 里的写法和 APIMart 的不同时才写（APIMart 的 `claude-fable-5.1` 在 Anthropic 目录里是 `claude-fable-5-1`，`minimax-m3` 是 `MiniMax-M3`）。 */
type PiOwner = { file: string; api: string; id?: string };

/**
 * 每个可能声明推理的内置行，档位表的主人：出品方自己在 pi 里的目录 + 那一组协议。只在这里写，测试之外没人读。
 * 没有出品方目录的行（DeepSeek V4.1 Flash、Qwen 3.8 27B / 2.4T、Step 3.7 Flash）不列——它们没有主人，不能声明。
 */
const PI_OWNER: Record<string, PiOwner> = {
  "gpt-6-astra": { file: "openai.json", api: "openai-responses" },
  "gpt-6.1-sol": { file: "openai.json", api: "openai-responses" },
  "gpt-6.1-terra": { file: "openai.json", api: "openai-responses" },
  "gpt-6-luna": { file: "openai.json", api: "openai-responses" },
  "claude-opus-5-5": { file: "anthropic.json", api: "anthropic-messages" },
  "claude-sonnet-5-5": { file: "anthropic.json", api: "anthropic-messages" },
  "claude-haiku-5-5": { file: "anthropic.json", api: "anthropic-messages" },
  "claude-fable-5.1": { file: "anthropic.json", api: "anthropic-messages", id: "claude-fable-5-1" },
  "gemini-4-argon": { file: "google.json", api: "google-generative-ai" },
  "gemini-3.8-flash": { file: "google.json", api: "google-generative-ai" },
  "deepseek-v4-pro": { file: "deepseek.json", api: "openai-completions" },
  "qwen3.8-max": { file: "qwen-token-plan.json", api: "openai-completions" },
  "qwen3.8-flash": { file: "qwen-token-plan.json", api: "openai-completions" },
  "glm-5.3": { file: "zai.json", api: "openai-completions" },
  "glm-5.3-flash": { file: "zai.json", api: "openai-completions" },
  "kimi-k3": { file: "moonshotai.json", api: "openai-completions" },
  "grok-4.7": { file: "xai.json", api: "openai-responses" },
  "minimax-m3": { file: "minimax.json", api: "anthropic-messages", id: "MiniMax-M3" },
};

const piRoot = () => fs.realpathSync(path.resolve(__dirname, "../../node_modules/@earendil-works/pi-ai"));

/** pi 的一份目录按协议分组（`{ "<api>": { "<id>": {...} } }`）；只取主人那一组。 */
function piRowOf(owner: PiOwner, modelKey: string): PiRow | undefined {
  const file = path.join(piRoot(), "dist/providers/data", owner.file);
  const data = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Record<string, PiRow>>;
  const id = owner.id ?? modelKey;
  return Object.values(data[owner.api] ?? {}).find((row) => row?.id === id && row.api === owner.api);
}

type Row = { modelKey: string; meta?: Record<string, unknown> };

/** 一行声明了推理时，按上面三条规则挑出来的毛病（空 = 合规）。 */
export function reasoningDeclarationProblems(model: Row, owners: Record<string, PiOwner> = PI_OWNER): string[] {
  const declared = readModelDeclaration(model.meta);
  if (declared.reasoning !== true) return [];
  const owner = owners[model.modelKey];
  if (!owner) return [`${model.modelKey}: 声明了推理，但没点名档位表的主人（PI_OWNER）`];
  const pi = piRowOf(owner, model.modelKey);
  if (!pi) return [`${model.modelKey}: 主人 ${owner.file}#${owner.api} 里没有这一行`];
  const problems: string[] = [];
  if (pi.reasoning !== true) problems.push(`${model.modelKey}: 主人说它不会推理`);
  if (JSON.stringify(sortKeys(declared.thinkingLevelMap)) !== JSON.stringify(sortKeys(pi.thinkingLevelMap))) {
    problems.push(`${model.modelKey}: 档位表 ${JSON.stringify(declared.thinkingLevelMap)} ≠ 主人的 ${JSON.stringify(pi.thinkingLevelMap)}`);
  }
  if (declared.thinkingLevelMap?.off === undefined) problems.push(`${model.modelKey}: 「关」那一格没写（null 或真关时发的值）`);
  return problems;
}

function sortKeys(map: Record<string, unknown> | undefined) {
  return map ? Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b))) : map;
}

describe("内置行的推理档位表 = 出品方在 pi 里的那一张", () => {
  it("主人表里每一项在 pi 里都读得到（读不到这条就是空过）", () => {
    for (const [modelKey, owner] of Object.entries(PI_OWNER)) {
      expect(piRowOf(owner, modelKey), `${modelKey} @ ${owner.file}#${owner.api}`).toBeDefined();
    }
  });

  it("每一行声明会推理的 APIMart 文本行：点名了主人、档位表逐档等于主人的、「关」写明了", () => {
    const declared = APIMART_TEXT_MODELS.filter((model) => readModelDeclaration(model.meta).reasoning === true);
    expect(declared.map((model) => model.modelKey)).toEqual(expect.arrayContaining(["gpt-6-astra", "gpt-6.1-sol"]));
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
      .toEqual(["step-3.7-flash: 声明了推理，但没点名档位表的主人（PI_OWNER）"]);
  });

  it("正例：没声明推理的行不被要求；照主人原样抄、「关」写明的行（GPT-6.1 Terra）通过", () => {
    expect(reasoningDeclarationProblems({ modelKey: "deepseek-v4-pro", meta: {} })).toEqual([]);
    const terra = piRowOf(PI_OWNER["gpt-6.1-terra"]!, "gpt-6.1-terra");
    expect(terra?.thinkingLevelMap?.off).toBe("none");
    expect(reasoningDeclarationProblems({ modelKey: "gpt-6.1-terra", meta: { reasoning: true, thinkingLevelMap: terra!.thinkingLevelMap } })).toEqual([]);
  });
});
