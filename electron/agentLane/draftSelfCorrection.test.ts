// 自纠闭环：Agent 起草被拒之后，**只凭工具结果**能当场改对再交，最后真的出付费卡。
//
// 脚本只读工具的正文和 Next。形状能表达的设置按名字传文字，未知设置应记未使用。
// 走真 lane、真实落库和卡投影，全程不提交供应商。
import { afterEach, describe, expect, it } from "vitest";

import { createExtendedLaneTools } from "./laneExtendedTools";
import { verbToTransportCall } from "./laneVerbTransport";
import { renderLaneToolFailure } from "../shared/agentLane/laneToolContract";
import { createModuleRegistry } from "../capabilityCore/moduleRegistry";
import { buildVideoModelCandidates } from "../shared/videoCapabilities";
import { PROJECT_ID, advanceClock, lease, resetSpendFixture, spendWorld } from "../capabilityCore/agentPanelSpendConfirmTestUtils";

afterEach(resetSpendFixture);

const anyParam = { type: "any" } as const;
const SCHEMA = { duration: { type: "number" }, size: anyParam, resolution: anyParam, generate_audio: anyParam, seed: anyParam } as const;
const registry = createModuleRegistry([{
  moduleId: "generation.single-shot", version: "1.0.0",
  inputKinds: ["text", "image", "video"], outputKinds: ["video"],
  modes: ["text_to_video", "image_to_video"],
  parameterSchema: SCHEMA,
  assetInputSchema: { references: { kind: "asset", max: 30 } },
  providers: [{ providerId: "apimart", models: [{ modelId: "doubao-seedance-2.0", modes: ["text_to_video", "image_to_video"], parameterSchema: SCHEMA,
    capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true, materialize: true } }] }],
}]);
const videoModelCandidates = buildVideoModelCandidates([
  { provider: "apimart", modelKey: "doubao-seedance-2.0", label: "Seedance 2.0" },
  { provider: "apimart", modelKey: "doubao-seedance-2.0-fast", label: "Seedance 2.0 Fast" },
  { provider: "apimart", modelKey: "doubao-seedance-2.0-mini", label: "Seedance 2.0 Mini" },
]);

/** 这条消息带上来的可用模型清单：`add_shots` 的完整名字在这里查。 */
const LANE_MODELS = [{ vendor: "apimart", modelId: "doubao-seedance-2.0", modelAlias: null }];

const goodShot = () => ({ media: "video", model: "doubao-seedance-2.0@apimart", variantId: "fast",
  shots: [{ title: "纸船", prompt: "一只纸船在雨后的水洼里慢慢漂，清晨的光", durationSec: 4 }],
  options: [{ name: "resolution", value: "480p" }, { name: "generate_audio", value: "false" }],
});
type Shot = ReturnType<typeof goodShot>;

/**
 * 脚本化的模型：**只读失败文本**。每一条规则都对应「文本里确实写了怎么改」——没写就返回 undefined（= 模型停下）。
 */
function reviseFromFailureText(text: string, shot: Shot): Shot | undefined {
  // 结果里写着「别重复提交」：真 Agent 就停在这里（2026-10-18 第二次真走查）。
  if (text.includes("Do not repeat")) return undefined;
  const variant = /变体 \S+ 不属于 [^。]+。该模型的变体：([^。]+)。/.exec(text);
  if (variant) return { ...shot, variantId: variant[1]!.split("、")[0]! };
  const numeric = /参数 parameters\.(\w+) 的类型不对：\S+ 要 (?:number|integer)/.exec(text);
  if (!numeric) return;
  const options = shot.options.map(pair => pair.name === numeric[1] ? { ...pair, value: String(Number(pair.value)) } : pair);
  return { ...shot, options };
}

async function runAgentTurns(first: Shot, expectOutcome: "card" | "stopped") {
  const world = spendWorld({ registry, videoModelCandidates });
  const adapter = world.transport("request");
  const tools = createExtendedLaneTools({
    execute: async (call, signal) => adapter.tryExecute(verbToTransportCall(call, LANE_MODELS)!.call, signal) as never,
  });
  const draftTool = tools.find((tool) => tool.name === "add_shots")!;
  const signal = new AbortController().signal;
  const rejections: string[] = [];
  let shot = first;
  let operationId: string | undefined, receipt = "";
  for (let turn = 1; turn <= 4; turn += 1) {
    const result = await draftTool.execute(draftTool.schema.parse(shot), { toolCallId: `turn-${turn}`, signal }) as
      { ok: boolean; text?: string; failure?: Parameters<typeof renderLaneToolFailure>[0] };
    if (result.ok) { receipt = result.text ?? ""; operationId = /operationId=([^\s]+)/.exec(receipt)?.[1]; break; }
    const seen = renderLaneToolFailure(result.failure!);
    rejections.push(seen);
    const revised = reviseFromFailureText(seen, shot);
    if (!revised) break;
    shot = revised;
  }
  if (expectOutcome === "stopped") return { rejections, card: false, operationId, receipt };
  expect(operationId, `草稿没交成。看到的拒绝：\n${rejections.join("\n---\n")}`).toBeTruthy();
  // 最后一步：把草稿摆到用户面前 → 出付费卡。
  await world.handler({ capability: "present", params: { operationId }, lease });
  advanceClock(1000);
  return { rejections, card: world.card.listPendingSpend(PROJECT_ID).length === 1, operationId, receipt };
}

describe("起草被拒 → Agent 只凭工具结果当场改对再交 → 出付费卡", () => {
  const faults: Array<[string, (shot: Shot) => Shot, RegExp]> = [
    ["数字写成非规范的字符串", (shot) => ({ ...shot, options: [...shot.options, { name: "seed", value: "42.0" }] }), /类型不对/],
    ["variantId 写错", (shot) => ({ ...shot, variantId: "turbo" }), /变体 turbo 不属于/],
  ];

  for (const [name, break_, expected] of faults) {
    it(`毛病：${name}`, async () => {
      const { rejections, card } = await runAgentTurns(break_(goodShot()), "card");
      expect(rejections.length).toBeGreaterThanOrEqual(1);
      expect(rejections[0]).toMatch(expected);
      // 参数类拒绝发生在什么都没提交的时候：工具结果里绝不能有「别重复提交」那句（那句让 Agent 停在报错卡上）。
      for (const seen of rejections) {
        expect(seen).not.toContain("Do not repeat");
        expect(seen).toContain("Nothing was submitted and nothing was charged");
        expect(seen).toContain("call the same tool again");
      }
      expect(card, "最后要出付费卡").toBe(true);
    });
  }

  for (const name of ["motion_strength", "variant"]) {
    it(`未声明的 ${name} 不阻止出卡，回执告诉 Agent 未使用`, async () => {
      const shot = goodShot();
      const result = await runAgentTurns({ ...shot, options: [...shot.options, { name, value: "fast" }] }, "card");
      expect(result.rejections).toEqual([]);
      expect(result.card).toBe(true);
      expect(result.receipt).toContain("Not used: " + name);
      expect(result.receipt).toContain("Tell the user");
    });
  }
  it("规范数字 42 直接收下并出卡", async () => {
    const shot = goodShot();
    const result = await runAgentTurns({ ...shot, options: [{ name: "seed", value: "42" }] }, "card");
    expect(result.rejections).toEqual([]);
    expect(result.card).toBe(true);
  });
  it("没有改法时停下，不能在卡上声称成功", async () => {
    const { card, operationId } = await runAgentTurns({ ...goodShot(), shots: [{ title: "甲", prompt: "推近", durationSec: -2 }] }, "stopped");
    expect(operationId).toBeUndefined();
    expect(card).toBe(false);
  });
});
