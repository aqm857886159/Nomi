/**
 * 哪个参数是画幅、像素档叫几比几，只问 `aspectRatioValue`。这里钉住原来各列各的名单、因此答错的四处：
 * 给模型看的默认模型规格、首帧静帧跟镜头的画幅、任务那行、对外回执。
 */
import { describe, expect, it } from "vitest";
import { formatLaneModelIndex } from "../agentLane/laneModelContext";
import { generationView } from "../capabilityCore/mcpOperationResult";
import { withShotStills, withStillEdits } from "../capabilityCore/shotStills";
import { buildProductionRunDraftSummary } from "../productionRun/productionRunDraftSummary";
import type { ProductionRun } from "../productionRun/productionRunTypes";

const summaryOf = (parameters: Record<string, unknown>) => buildProductionRunDraftSummary({
  generationPlan: { state: "draft", candidate: { candidateId: "c", revision: 1, providerId: "v", modelId: "m", mode: "text_to_video", parameters, prompt: "p" } },
} as unknown as ProductionRun);

describe("画幅和时长名单只剩主人那一份", () => {
  it("默认模型规格：像素档按常用比例叫，默认档带星", () => {
    const entry = { modelId: "video-1", modelAlias: null, vendor: "fixture", label: "V", kind: "video", defaultModeId: "t2v", modes: [{ modeId: "t2v", label: "t2v", params: [
      { key: "ratio", label: "比例", type: "select", defaultValue: "1280:720", options: ["1280:720", "1470:630"].map((value) => ({ value, label: value })) },
    ] }] };
    const text = formatLaneModelIndex({ availableModels: [entry] } as never, { text_to_video: { vendor: "fixture", modelId: "video-1" } });
    expect(text).toContain("比例 16:9*,21:9(像素档)");
  });

  it.each([{ image_size: "portrait_16_9" }, { imageSize: "9:16" }])("首帧静帧跟镜头同一个画幅：%o", (parameters) => {
    const out = withShotStills({ shots: [{ prompt: "雨夜", parameters, storyboard: { keyframe: { prompt: "首帧" } } }] }, [], () => undefined);
    expect((out.shots as Array<{ parameters?: unknown }>)[1]!.parameters).toEqual({ aspectRatio: "9:16" });
  });

  it.each([
    ["同一次换画幅又补首帧，跟新画幅", { aspect_ratio: "16:9" }, { aspectRatio: "9:16" }, "9:16"],
    ["只补首帧，跟镜头原来的画幅", { aspect_ratio: "16:9" }, undefined, "16:9"],
    ["原来是像素档名字，这次改画幅", { image_size: "portrait_16_9" }, { aspectRatio: "16:9" }, "16:9"],
  ])("改稿补首帧：%s", (_name, stored, written, shape) => {
    const plan = [{ shotId: "shot-1", candidate: { references: [], parameters: stored } }];
    const patch = { ...(written && { parameters: written }), storyboard: { keyframe: { prompt: "首帧" } } };
    const { added } = withStillEdits(plan, { shotId: "shot-1", patch }, () => undefined);
    expect(added[0]!.parameters).toEqual({ aspectRatio: shape });
  });

  it("任务那行：清晰度不当画幅写", () => {
    expect(summaryOf({ resolution: "1080p" })).not.toHaveProperty("aspectRatio");
    expect(summaryOf({ resolution: "1080p", size: "9:16" })?.aspectRatio).toBe("9:16");
  });

  it("对外回执：画幅叫 size 也写得出；自动时长不写成 -1s", () => {
    expect(generationView({ candidate: { parameters: { size: "9:16", duration: 5 } } })).toMatchObject({ aspectRatio: "9:16", duration: "5" });
    expect(generationView({ candidate: { parameters: { duration: -1 } } }).duration).toBe("");
  });
});
