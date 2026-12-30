import { describe, expect, it } from "vitest";
import type { ModelArchetype, ModelParameterControl } from "./types";
import type { VideoModelCandidate } from "./recommendation";
import { MINIMAX_H3_ARCHETYPE } from "./minimaxH3";
import { resolveGenerationPlan } from "./planResolver";

const candidateFor = (archetype: ModelArchetype, modelKey = archetype.id, provider = "kie"): VideoModelCandidate => ({
  provider,
  modelKey,
  label: archetype.label,
  archetype,
});

/** 合成枚举时长档案：duration 只有 5 / 10 两档（模拟单条上限 10s 的常见模型形态）。 */
const ENUM_DURATION: ModelParameterControl = {
  key: "duration",
  label: "时长",
  type: "select",
  options: [
    { value: 5, label: "5 秒" },
    { value: 10, label: "10 秒" },
  ],
  defaultValue: 5,
};
const ENUM_CAP_ARCHETYPE: ModelArchetype = {
  id: "test-enum-cap",
  family: "test",
  label: "Test EnumCap",
  kind: "video",
  defaultModeId: "t2v",
  transportTaskKind: "text_to_video",
  identifierPatterns: ["test-enum-cap"],
  modes: [
    {
      id: "t2v",
      intent: "text",
      vendorTerm: "文生视频",
      hint: "test",
      promptRequired: true,
      slots: [],
      params: [ENUM_DURATION],
    },
  ],
};

const H3 = candidateFor(MINIMAX_H3_ARCHETYPE);

describe("planResolver · 校验与钳值", () => {
  it("H3 时长区间钳值：超上限钳到 15 并记 overflow，低于下限钳到 4 并记 underflow", () => {
    const { shots, issues } = resolveGenerationPlan({
      shots: [
        { id: "a", durationSec: 20, sceneAnchorId: "s1" },
        { id: "b", durationSec: 2, sceneAnchorId: "s1" },
      ],
      candidates: [H3],
    });
    expect(shots[0]!.params.duration).toBe(15);
    expect(shots[1]!.params.duration).toBe(4);
    expect(issues.some((issue) => issue.code === "duration.overflow" && issue.shotId === "a")).toBe(true);
    expect(issues.some((issue) => issue.code === "duration.underflow" && issue.shotId === "b")).toBe(true);
  });

  it("合法时长不误报；枚举时长取最近档", () => {
    const enumCap = candidateFor(ENUM_CAP_ARCHETYPE);
    const { shots, issues } = resolveGenerationPlan({
      shots: [
        { id: "keep", durationSec: 6, sceneAnchorId: "s1" },
        { id: "near", durationSec: 5, sceneAnchorId: "s1" },
      ],
      candidates: [enumCap],
    });
    expect(shots[0]!.params.duration).toBe(5); // 6 最近取 5
    expect(shots[1]!.params.duration).toBe(5);
    expect(issues.some((issue) => issue.code === "duration.clamped" && issue.shotId === "keep")).toBe(true);
    expect(issues.some((issue) => issue.code === "duration.clamped" && issue.shotId === "near")).toBe(false);
  });

  it("未知参数键被丢弃并记 issue；档案真实键保留；非法模式回退默认并记 issue", () => {
    const { shots, issues } = resolveGenerationPlan({
      shots: [
        {
          id: "x",
          durationSec: 6,
          sceneAnchorId: "s1",
          modelKey: "minimax-h3",
          modeId: "omni", // H3 无此模式
          params: { aspect_ratio: "16:9", resolution: "2K", made_up_key: "boom" },
        },
      ],
      candidates: [H3],
    });
    const shot = shots[0]!;
    expect(shot.resolved).toBe(true);
    expect(shot.modeId).toBe("t2v");
    expect(shot.params.aspect_ratio).toBe("16:9");
    expect(shot.params.resolution).toBe("2K");
    expect("made_up_key" in shot.params).toBe(false);
    expect(issues.some((issue) => issue.code === "mode.fallback")).toBe(true);
    expect(issues.some((issue) => issue.code === "param.unknown")).toBe(true);
  });

  it("点名的模型不在清单里：原样交回，不换别的、不记 issue；没点名且无候选才 fail-closed", () => {
    for (const chosen of [{ modelKey: "no-such-model" }, { modelKey: "minimax-h3", modelVendor: "another-vendor" }]) {
      for (const candidates of [[H3], []]) {
        const { shots, issues } = resolveGenerationPlan({
          shots: [{ id: "y", durationSec: 600, ...chosen }], candidates, defaultModelKey: "minimax-h3",
        });
        expect(shots[0]!.candidate).toBeNull();
        expect(shots[0]!.resolved).toBe(false);
        expect(issues).toEqual([]);
      }
    }

    const { shots: emptyShots, issues: emptyIssues } = resolveGenerationPlan({ shots: [{ id: "z", durationSec: 6 }], candidates: [] });
    expect(emptyShots[0]!.resolved).toBe(false);
    expect(emptyIssues.some((issue) => issue.code === "no.candidates")).toBe(true);
  });
});

describe("planResolver · 合并建议", () => {
  it("相邻同场短拍（各 ≤ 上限一半、合计 ≤ 上限）给出效率合并建议", () => {
    const enumCap = candidateFor(ENUM_CAP_ARCHETYPE);
    const { mergeProposals } = resolveGenerationPlan({
      shots: [
        { id: "shot1", durationSec: 5, sceneAnchorId: "s1" },
        { id: "shot2", durationSec: 5, sceneAnchorId: "s1" },
      ],
      candidates: [enumCap],
    });
    expect(mergeProposals).toHaveLength(1);
    expect(mergeProposals[0]!.shotIds).toEqual(["shot1", "shot2"]);
    expect(mergeProposals[0]!.durationSec).toBe(10);
    expect(mergeProposals[0]!.advisory).toBe(true);
    // 引擎不产句子（R15）：理由所需的每个数字都以结构化字段交出，句子在显示边界成形。
    expect(mergeProposals[0]!.totalSec).toBe(10);
    expect(mergeProposals[0]!.shotDurations).toEqual([5, 5]);
    expect(mergeProposals[0]!.modelLabel).toBe(ENUM_CAP_ARCHETYPE.label);
    expect(mergeProposals[0]!.durationMin).toBe(5);
    expect(mergeProposals[0]!.durationMax).toBe(10);
    expect("reason" in mergeProposals[0]!).toBe(false);
  });

  it("合计超单条上限不合并（H3：8+8 > 15）", () => {
    const { mergeProposals } = resolveGenerationPlan({
      shots: [
        { id: "a", durationSec: 8, sceneAnchorId: "s1" },
        { id: "b", durationSec: 8, sceneAnchorId: "s1" },
      ],
      candidates: [H3],
    });
    expect(mergeProposals).toHaveLength(0);
  });

  it("跨场/缺场景锚不做效率合并；关闭效率合并后仅保留 must-merge", () => {
    const { mergeProposals: crossScene } = resolveGenerationPlan({
      shots: [
        { id: "a", durationSec: 4, sceneAnchorId: "s1" },
        { id: "b", durationSec: 4, sceneAnchorId: "s2" },
      ],
      candidates: [H3],
    });
    expect(crossScene).toHaveLength(0);

    const noAnchor = resolveGenerationPlan({
      shots: [
        { id: "a", durationSec: 4 },
        { id: "b", durationSec: 4 },
      ],
      candidates: [H3],
    });
    expect(noAnchor.mergeProposals).toHaveLength(0);

    const off = resolveGenerationPlan({
      shots: [
        { id: "a", durationSec: 4, sceneAnchorId: "s1" },
        { id: "b", durationSec: 4, sceneAnchorId: "s1" },
      ],
      candidates: [H3],
      goals: { allowAdvisoryMerge: false },
    });
    expect(off.mergeProposals).toHaveLength(0);

    // 低于下限（H3 min=4）的镜头即使关闭效率合并也必须并入邻镜
    const must = resolveGenerationPlan({
      shots: [
        { id: "a", durationSec: 3, sceneAnchorId: "s1" },
        { id: "b", durationSec: 4, sceneAnchorId: "s1" },
      ],
      candidates: [H3],
      goals: { allowAdvisoryMerge: false },
    });
    expect(must.mergeProposals).toHaveLength(1);
    expect(must.mergeProposals[0]!.advisory).toBe(false);
  });
});

describe("planResolver · 拆条建议", () => {
  it("H3：40s 拆成 3 段（15+15+10），段落在 [4,15] 内，给首尾帧承接提示", () => {
    const { splitProposals } = resolveGenerationPlan({
      shots: [{ id: "long", durationSec: 40, sceneAnchorId: "s1" }],
      candidates: [H3],
    });
    expect(splitProposals).toHaveLength(1);
    const pieces = splitProposals[0]!.pieces.map((piece) => piece.durationSec);
    expect(pieces).toEqual([15, 15, 10]);
    expect(pieces.reduce((sum, value) => sum + value, 0)).toBe(40);
    expect(splitProposals[0]!.suggestFirstLast).toBe(true);
    expect(splitProposals[0]!.durationMax).toBe(15);
    expect(splitProposals[0]!.modelLabel).toBe(MINIMAX_H3_ARCHETYPE.label);
    expect("reason" in splitProposals[0]!).toBe(false);
  });

  it.each([
    { tiers: [5, 10], target: 24, expected: [10, 10, 5] },
    { tiers: [5, 10], target: 18, expected: [10, 10] },
    { tiers: [6, 10], target: 18, expected: [6, 6, 6] },
    { tiers: [6, 10], target: 24, expected: [6, 6, 6, 6] },
  ])("allocates $target seconds using only $tiers", ({ tiers, target, expected }) => {
    const candidate = candidateFor({
      ...ENUM_CAP_ARCHETYPE,
      modes: ENUM_CAP_ARCHETYPE.modes.map(mode => ({
        ...mode,
        params: [{
          ...ENUM_DURATION,
          defaultValue: tiers[0]!,
          options: tiers.map(value => ({ value, label: String(value) })),
        }],
      })),
    });
    const { splitProposals, issues } = resolveGenerationPlan({
      shots: [{ id: "long", durationSec: target }],
      candidates: [candidate],
    });
    const pieces = splitProposals[0]!.pieces.map(piece => piece.durationSec);
    expect(pieces).toEqual(expected);
    expect(pieces.every(value => tiers.includes(value))).toBe(true);
    expect(pieces.reduce((sum, value) => sum + value, 0)).toBeGreaterThanOrEqual(target);
    expect(issues.find(issue => issue.code === "duration.overflow")?.params.pieces)
      .toBe(pieces.length);
  });

  it("keeps the narrative sum and allocates a supported merge duration", () => {
    const { mergeProposals } = resolveGenerationPlan({
      shots: [
        { id: "a", durationSec: 3, sceneAnchorId: "s" },
        { id: "b", durationSec: 4, sceneAnchorId: "s" },
      ],
      candidates: [candidateFor(ENUM_CAP_ARCHETYPE)],
    });
    expect(mergeProposals).toHaveLength(1);
    expect(mergeProposals[0]).toMatchObject({
      shotDurations: [3, 4],
      totalSec: 7,
      durationSec: 10,
      advisory: false,
    });
  });

  it("多条 0s 超短镜合并仍给出合法最低档位，不再丢掉合并建议或给出 0s", () => {
    const { mergeProposals } = resolveGenerationPlan({
      shots: [
        { id: "z1", durationSec: 0, sceneAnchorId: "s1" },
        { id: "z2", durationSec: 0, sceneAnchorId: "s1" },
        { id: "z3", durationSec: 0, sceneAnchorId: "s1" },
      ],
      candidates: [H3],
    });
    expect(mergeProposals).toHaveLength(1);
    expect(mergeProposals[0]).toMatchObject({
      shotDurations: [0, 0, 0],
      totalSec: 0,
      durationSec: 4,
      advisory: false,
    });
  });
});

describe("planResolver · 引擎不产文案（R15）", () => {
  it("每条 issue 只有 code + 结构化 params，没有任何 message 字面量", () => {
    const { issues } = resolveGenerationPlan({
      shots: [
        { id: "a", durationSec: 999, modelKey: H3.modelKey, modeId: "no-such-mode", params: { made_up: 1 }, sceneAnchorId: "s1" },
      ],
      candidates: [H3],
    });
    expect(issues.length).toBeGreaterThan(0);
    for (const issue of issues) {
      expect("message" in issue).toBe(false);
      expect(typeof issue.code).toBe("string");
      expect(issue.params).toBeTypeOf("object");
    }
    // overflow 的模板需要这四个数值，缺一句子就拼不出来
    const overflow = issues.find((issue) => issue.code === "duration.overflow")!;
    expect(Object.keys(overflow.params).sort()).toEqual(["max", "modeLabel", "modelLabel", "pieces", "wanted"]);
  });

  it("参数合法性只有一份判据：字符串形的合法枚举值不再被误判成非法", () => {
    // 上一版 planResolver 用严格 ===，plannedNodeMeta 用 String() 比较 —— 同一个 "16:9"
    // 在两条路径上一个合法一个非法。现在两边都问 paramConstraints.isParamValueAllowed。
    const { shots, issues } = resolveGenerationPlan({
      shots: [{ id: "a", durationSec: 6, sceneAnchorId: "s1", params: { aspect_ratio: "16:9" } }],
      candidates: [H3],
    });
    expect(shots[0]!.params.aspect_ratio).toBe("16:9");
    expect(issues.some((issue) => issue.code === "param.value")).toBe(false);
  });
});
