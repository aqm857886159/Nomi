import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  MAX_CUTS,
  SHOT_CUT_DEFAULT_THRESHOLD,
  SHOT_SHEET_COLUMNS,
  buildSheetFilter,
  capShotCutsByScore,
  shotSheetRowsFor,
  pickEvenlyByTime,
  type RawShotCut,
} from "./detectShotCuts";

// 2026-09-22 的回归：一条快剪长片在超上限（>120 刀）时，旧做法 `all.slice(0, MAX_CUTS)` 按时间顺序取前 120 刀，
// 把后半条片子整个吞成一个巨镜。现在按分数压上限，保证全片覆盖不塌。

/** 铺满全片的长尾分布：分数按 index 伪随机，保证高分刀散布在整条时间轴上。 */
function spreadCuts(count: number, duration: number): RawShotCut[] {
  return Array.from({ length: count }, (_, i) => ({
    seconds: Number((((i + 1) * duration) / (count + 1)).toFixed(3)),
    frame: (i + 1) * 30,
    score: Number((0.3 + ((i * 0.6180339887) % 1) * 0.65).toFixed(6)),
  }));
}

describe("capShotCutsByScore —— 超上限时压的是「给多少」，不是「看多长」", () => {
  const duration = 361.081;

  it("没超上限就一刀不动，阈值就是默认检测基准", () => {
    const cuts = spreadCuts(50, duration);
    const result = capShotCutsByScore(cuts, MAX_CUTS, SHOT_CUT_DEFAULT_THRESHOLD);
    expect(result.capped).toBe(false);
    expect(result.kept).toHaveLength(50);
    expect(result.appliedThreshold).toBe(SHOT_CUT_DEFAULT_THRESHOLD);
  });

  it("超上限：条数压下来，但**全片覆盖不塌**（这就是那条回归）", () => {
    const cuts = spreadCuts(447, duration);
    const { kept, capped, appliedThreshold } = capShotCutsByScore(cuts, MAX_CUTS, SHOT_CUT_DEFAULT_THRESHOLD);

    expect(capped).toBe(true);
    expect(appliedThreshold).toBeGreaterThan(SHOT_CUT_DEFAULT_THRESHOLD);
    expect(kept).toHaveLength(MAX_CUTS);

    const covered = kept[kept.length - 1].seconds;
    expect(covered / duration).toBeGreaterThan(0.9);

    const marks = [0, ...kept.map((c) => c.seconds), duration];
    const longest = Math.max(...marks.slice(1).map((m, i) => m - marks[i]));
    expect(longest).toBeLessThan(duration * 0.2);
  });

  it("分数互异时，留下的那批恰好等于 `score > appliedThreshold`", () => {
    const cuts = spreadCuts(447, duration);
    const { kept, appliedThreshold } = capShotCutsByScore(cuts, MAX_CUTS, SHOT_CUT_DEFAULT_THRESHOLD);
    expect(kept).toEqual(cuts.filter((cut) => cut.score > appliedThreshold));
  });

  it("留下的那批恒按时间与帧号有序 —— 联系表是按这个顺序铺格的", () => {
    const cuts = spreadCuts(447, duration);
    const { kept } = capShotCutsByScore(cuts, MAX_CUTS, SHOT_CUT_DEFAULT_THRESHOLD);
    expect(kept.map((c) => c.seconds)).toEqual([...kept.map((c) => c.seconds)].sort((a, b) => a - b));
    expect(kept.map((c) => c.frame)).toEqual([...kept.map((c) => c.frame)].sort((a, b) => a - b));
  });
});

describe("联系表选帧 —— 第 i 格 = 第 i 刀必须由构造保证（2026-09-22 阻断 A）", () => {
  const duration = 361.081;

  it("联系表的 select 按整数帧号逐条点名，顺序与条数与切点清单**完全一致**", () => {
    const cuts = spreadCuts(447, duration);
    const { kept } = capShotCutsByScore(cuts, MAX_CUTS, SHOT_CUT_DEFAULT_THRESHOLD);
    const filter = buildSheetFilter(kept.map((cut) => cut.frame), SHOT_SHEET_COLUMNS, 15, 90);
    const picked = [...filter.matchAll(/eq\(n\\,(\d+)\)/g)].map((m) => Number(m[1]));
    expect(picked).toEqual(kept.map((cut) => cut.frame));
    expect(picked).toHaveLength(MAX_CUTS);
  });
});

describe("并列分数的下限 —— 不许塌回「一镜到底」（2026-09-22 建议项 C）", () => {
  it("全片分数完全相同时仍然给满名额，而不是一刀不给", () => {
    const flat: RawShotCut[] = Array.from({ length: 200 }, (_, i) => ({
      seconds: i + 1, frame: (i + 1) * 30, score: 0.5,
    }));
    const { kept, capped } = capShotCutsByScore(flat, MAX_CUTS, SHOT_CUT_DEFAULT_THRESHOLD);
    expect(capped).toBe(true);
    expect(kept).toHaveLength(MAX_CUTS);
    expect(kept[kept.length - 1].seconds).toBeGreaterThan(190);
    expect(kept.map((c) => c.seconds)).toEqual([...kept.map((c) => c.seconds)].sort((a, b) => a - b));
  });

  it("高分不够、并列补齐：名额一样要用满", () => {
    const mixed: RawShotCut[] = [
      ...Array.from({ length: 30 }, (_, i) => ({ seconds: i + 1, frame: (i + 1) * 30, score: 0.9 - i * 0.001 })),
      ...Array.from({ length: 100 }, (_, i) => ({ seconds: 100 + i, frame: (100 + i) * 30, score: 0.5 })),
    ];
    const { kept } = capShotCutsByScore(mixed, MAX_CUTS, SHOT_CUT_DEFAULT_THRESHOLD);
    expect(kept).toHaveLength(MAX_CUTS);
  });

  it("pickEvenlyByTime 按时间均匀取，不是取前 N", () => {
    const pool: RawShotCut[] = Array.from({ length: 100 }, (_, i) => ({ seconds: i, frame: i * 30, score: 0.5 }));
    const picked = pickEvenlyByTime(pool, 10);
    expect(picked).toHaveLength(10);
    expect(picked.map((c) => c.seconds)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
  });
});

describe("联系表行数只有一个 owner（2026-09-22 阻断 B）", () => {
  it("行数由 shotSheetRowsFor 一处算出，喂 tile 与下发给渲染层是同一个数", () => {
    expect(shotSheetRowsFor(120, 8)).toBe(15);
    expect(shotSheetRowsFor(121, 8)).toBe(16);
    expect(shotSheetRowsFor(1, 8)).toBe(1);
    expect(shotSheetRowsFor(0, 8)).toBe(1);
  });

  it("廉价回归提醒：扫描已知行数/格子数写法，换写法可绕过", () => {
    const root = path.resolve(__dirname, "../../src/workbench/generationCanvas/nodes");
    for (const file of ["shotCutSelection.ts", "NodeShotCutPanel.tsx"]) {
      const source = fs.readFileSync(path.join(root, file), "utf8");
      const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      expect(code).not.toMatch(/shotSheetRows|shotSheetTileCount|sheetIndex/);
      expect(code).not.toMatch(/Math\.ceil\([^)]*(?:cols|columns|sheetColumns)/i);
    }
  });
});
