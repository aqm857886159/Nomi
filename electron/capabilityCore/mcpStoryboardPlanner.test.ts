import { describe, expect, it } from "vitest";

import { MAX_SHOTS, planStoryboardFromScript } from "./mcpStoryboardPlanner";

describe("desktop storyboard planner", () => {
  it("turns natural script prose into ordered video shots without provider fields", () => {
    const result = planStoryboardFromScript({
      projectId: "project-1",
      scriptText: "清晨，猫跳上窗台。\n镜头跟随它走进花园！",
    });
    expect(result.shots).toHaveLength(2);
    expect(result.shots.map((shot) => shot.shotId)).toEqual(["shot-1", "shot-2"]);
    expect(result.shots.every((shot) => shot.role === "shot" && shot.included === true)).toBe(true);
    expect(result.shots[0]).not.toHaveProperty("modelId");
  });

  it("keeps a minute-scale one-sentence goal multi-shot when the semantic caller requests it", () => {
    const result = planStoryboardFromScript({
      projectId: "project-1",
      scriptText: "帮我做一个5分钟品牌视频",
      minimumShots: 2,
      targetDurationSeconds: 300,
    });
    expect(result.shots).toHaveLength(20);
    expect(new Set(result.shots.map(shot => shot.prompt)).size).toBe(20);
    expect(result.shots.every((shot) => shot.role === "shot" && shot.included === true)).toBe(true);
    expect(result.shots.reduce((sum, shot) => sum + (shot.durationSeconds ?? 0), 0)).toBe(300);
    expect(result.shots.every((shot) => shot.durationSeconds === 15)).toBe(true);
    expect(result.targetDurationSeconds).toBe(300);
  });

  it.each([
    { tiers: [6, 10], target: 18, expected: [6, 6, 6] },
    { tiers: [6, 10], target: 19, expected: [10, 10] },
    { tiers: [3, 5, 10], target: 13, expected: [10, 3] },
    { tiers: [4, 6, 8], target: 12, expected: [6, 6] },
  ])("finds the shortest supported total covering $target seconds on $tiers", ({ tiers, target, expected }) => {
    const result = planStoryboardFromScript({
      projectId: "project-1", scriptText: "Sunrise", targetDurationSeconds: target,
      durationRangeFor: () => ({ min: Math.min(...tiers), max: Math.max(...tiers), enum: tiers }),
    });
    expect(result.shots.map(shot => shot.durationSeconds)).toEqual(expected);
    expect(result.scriptBatch.durationSeconds).toBe(expected.reduce((sum, value) => sum + value, 0));
  });

  it("keeps each source with its extensions when a single batch needs additional phases", () => {
    const result = planStoryboardFromScript({
      projectId: "project-1", scriptText: "日出。日落。", targetDurationSeconds: 60,
    });
    expect(result.shots.map(shot => shot.prompt)).toEqual(["日出。", "发展：日出。", "日落。", "收束：日落。"]);
    expect(result.scriptBatch).toMatchObject({ startSegment: 1, endSegment: 2, totalSegments: 2, hasMore: false });
  });

  it("attributes all 60 shots to their assigned sources across a 49-segment script", () => {
    const segments = Array.from({ length: 49 }, (_, i) => `Scene ${i + 1}.`);
    const request = { projectId: "project-1", scriptText: segments.join("\n"), targetDurationSeconds: 900 };
    const first = planStoryboardFromScript(request);
    expect(first.scriptBatch.nextStartSegment).toBe(41);
    const last = planStoryboardFromScript({ ...request, startSegment: 41 });
    expect(last.scriptBatch.hasMore).toBe(false);
    const prompts = [...first.shots, ...last.shots].map(shot => shot.prompt);
    expect(prompts).toHaveLength(60);
    expect(new Set(prompts).size).toBe(60);
    expect(prompts.filter(prompt => prompt.includes("：")).map(prompt => prompt.split("：")[1]))
      .toEqual([5, 9, 14, 18, 23, 27, 32, 36, 41, 45, 49].map(i => segments[i - 1]));
  });

  it("reports a genuinely infeasible duration using the entire script", () => {
    expect(() => planStoryboardFromScript({
      projectId: "project-1",
      scriptText: "x".repeat(20_000),
      targetDurationSeconds: 60,
    })).toThrow(/不足以容纳 100 个镜头/);
  });

  it.each([
    { count: MAX_SHOTS, separator: "\n" },
    { count: MAX_SHOTS + 1, separator: "\r\n" },
    { count: 100, separator: "\n" },
    { count: 50, separator: "。" },
    { count: 100, separator: "" },
  ])("covers $count segments split by '$separator' exactly once", ({ count, separator }) => {
    const segments = Array.from({ length: count }, (_, i) => {
      if (!separator) return String(i + 1).padStart(199, "字") + "🎬";
      return `第${i + 1}段${separator === "。" ? "。" : ""}`;
    });
    const scriptText = segments.join(separator === "。" ? "" : separator);
    const prompts: string[] = [];
    let startSegment: number | undefined;
    for (let offset = 0; offset < count; offset += MAX_SHOTS) {
      const { shots, scriptBatch } = planStoryboardFromScript({ projectId: "project-1", scriptText, startSegment });
      const endSegment = Math.min(offset + MAX_SHOTS, count);
      expect(scriptBatch).toEqual({
        startSegment: offset + 1, endSegment, totalSegments: count, hasMore: endSegment < count,
        nextStartSegment: endSegment < count ? endSegment + 1 : null,
      });
      expect(shots).toHaveLength(endSegment - offset);
      expect(shots.map(shot => shot.shotId)).toEqual(shots.map((_, i) => `shot-${offset + i + 1}`));
      prompts.push(...shots.map(shot => shot.prompt));
      startSegment = scriptBatch.nextStartSegment ?? undefined;
    }
    expect(prompts).toEqual(segments);
  });

  it("counts source segments independently of the phases added for duration", () => {
    const request = { projectId: "project-1", scriptText: "日出。日落。", targetDurationSeconds: 900 };
    const first = planStoryboardFromScript(request);
    expect(first.scriptBatch).toEqual({
      startSegment: 1, endSegment: 1, totalSegments: 2, hasMore: true, nextStartSegment: 2, durationSeconds: 450,
    });
    const last = planStoryboardFromScript({ ...request, startSegment: 2 });
    expect(last.scriptBatch).toEqual({
      startSegment: 2, endSegment: 2, totalSegments: 2, hasMore: false, nextStartSegment: null, durationSeconds: 450,
    });
    expect(last.shots[0]).toMatchObject({ shotId: "shot-31", prompt: "日落。" });
    expect([...first.shots, ...last.shots].reduce((n, shot) => n + shot.durationSeconds!, 0)).toBe(request.targetDurationSeconds);
  });

  it.each([0, -1, 1.5, 3])("rejects invalid startSegment %s instead of restarting", (startSegment) => {
    expect(() => planStoryboardFromScript({ projectId: "project-1", scriptText: "甲。乙。", startSegment }))
      .toThrow(/startSegment/);
  });
});
