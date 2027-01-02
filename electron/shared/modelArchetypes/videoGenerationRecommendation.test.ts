import { describe, expect, it } from "vitest";
import { recommendVideoGeneration } from "../videoCapabilities";
import { validateModeConstraints } from "../videoCapabilities/crossFieldConstraints";
import { MUSE_VIDEO_EXT_ARCHETYPE } from "../videoCapabilities/museFluxVideo";
import { HAILUO_2_3_ARCHETYPE } from "../videoCapabilities/hailuo23";
import { MINIMAX_H3_APIMART_ARCHETYPE } from "../videoCapabilities/minimaxH3Apimart";
import { SEEDANCE_2_APIMART_ARCHETYPE } from "../videoCapabilities/seedanceApimart";
import { SEEDANCE_2_5_APIMART_ARCHETYPE } from "../videoCapabilities/seedance25Apimart";
import type { VideoModelCandidate } from "../videoCapabilities/recommendation";
import type { ArchetypeExpressionChannel } from "../videoCapabilities/types";
import type { ModelArchetype } from "./types";

const seedance20: VideoModelCandidate = {
  provider: "apimart",
  modelKey: "doubao-seedance-2.0",
  label: "Seedance 2.0",
  archetype: SEEDANCE_2_APIMART_ARCHETYPE,
  variantId: "standard",
};

const seedance25: VideoModelCandidate = {
  provider: "apimart",
  modelKey: "doubao-seedance-2.5",
  label: "Seedance 2.5",
  archetype: SEEDANCE_2_5_APIMART_ARCHETYPE,
};

const withModeExpressionChannels = (
  candidate: VideoModelCandidate,
  modeId: string,
  expressionChannels: ArchetypeExpressionChannel[],
): VideoModelCandidate => ({
  ...candidate,
  archetype: {
    ...candidate.archetype,
    modes: candidate.archetype.modes.map((mode) => mode.id === modeId ? { ...mode, expressionChannels } : mode),
  } satisfies ModelArchetype,
});

const withAudioSlotDependency = (
  candidate: VideoModelCandidate,
  requiresAnyOf: NonNullable<NonNullable<ModelArchetype["modes"][number]["slots"][number]["requiresAnyOf"]>> | undefined,
): VideoModelCandidate => ({
  ...candidate,
  archetype: {
    ...candidate.archetype,
    modes: candidate.archetype.modes.map((mode) => mode.id === "omni"
      ? {
          ...mode,
          slots: mode.slots.map((slot) => slot.kind === "audio_ref" ? { ...slot, requiresAnyOf } : slot),
        }
      : mode),
  } satisfies ModelArchetype,
});

describe("APIMart video recommendation", () => {
  it.each([[10.5, 10], [10.51, 11], [10.49, 10]])("整秒范围仍推荐最接近 %s 秒的合法档并说明调整", (durationSeconds, expected) => {
    const result = recommendVideoGeneration(
      { prompt: "海边", goals: { durationSeconds } },
      [{ provider: "apimart", modelKey: "muse-video-ext", label: "Muse", archetype: MUSE_VIDEO_EXT_ARCHETYPE }],
    );
    const top = result.recommendations[0];
    expect(top?.params.duration).toBe(expected);
    expect(top?.limitations.join(" ")).toContain(String(durationSeconds));
  });

  it("prefers a character/reference mode over text-to-video when the user supplies a character image", () => {
    const result = recommendVideoGeneration(
      {
        prompt: "让角色走向镜头",
        references: [{ kind: "image", role: "character" }],
        goals: { preserveCharacter: true },
      },
      [seedance20],
    );

    expect(result.recommendations[0]).toMatchObject({ modelKey: "doubao-seedance-2.0", modeId: "omni" });
    expect(result.recommendations[0]?.reasons.join(" ")).toContain("角色参考图");
    expect(result.recommendations[0]?.params).toMatchObject({ resolution: "720p", duration: 5, generate_audio: true });
  });

  it("chooses first/last mode when both endpoints are supplied", () => {
    const result = recommendVideoGeneration(
      {
        prompt: "从白天过渡到夜晚",
        references: [
          { kind: "image", role: "first_frame" },
          { kind: "image", role: "last_frame" },
        ],
        goals: { preserveTransition: true, durationSeconds: 8 },
      },
      [seedance20],
    );

    expect(result.recommendations[0]).toMatchObject({ modeId: "firstlast" });
    expect(result.recommendations[0]?.params.duration).toBe(8);
    expect(result.recommendations[0]?.params.image_with_roles).toBeUndefined();
  });

  it("uses text-to-video only when no reference assets are provided", () => {
    const result = recommendVideoGeneration({ prompt: "一只猫在窗边打哈欠" }, [seedance20]);

    expect(result.recommendations[0]).toMatchObject({ modeId: "t2v" });
  });

  it("does not invent a trajectory-control mode for camera intent", () => {
    const result = recommendVideoGeneration(
      {
        prompt: "镜头环绕角色一周",
        cameraIntent: "orbit",
      },
      [seedance20],
    );

    expect(result.recommendations[0]?.modeId).toBe("t2v");
    expect(result.recommendations[0]?.limitations.join(" ")).toContain("通过提示词");
    expect(result.recommendations[0]?.limitations.join(" ")).not.toContain("trajectory");
  });

  it("keeps Seedance 2.5 first/last size fixed to the provider-required adaptive value", () => {
    const result = recommendVideoGeneration(
      {
        prompt: "从白天过渡到夜晚",
        references: [
          { kind: "image", role: "first_frame" },
          { kind: "image", role: "last_frame" },
        ],
        goals: { preserveTransition: true, aspectRatio: "16:9" },
      },
      [seedance25],
    );

    expect(result.recommendations[0]).toMatchObject({ modelKey: "doubao-seedance-2.5", modeId: "firstlast" });
    expect(result.recommendations[0]?.params.size).toBe("adaptive");
    expect(result.recommendations[0]?.editableParams).not.toContain("size");
    expect(result.recommendations[0]?.limitations.join(" ")).toContain("adaptive");
  });

  it("prefers the Seedance model whose real duration range contains the user's target", () => {
    const result = recommendVideoGeneration(
      { prompt: "一个持续 20 秒的长镜头", goals: { durationSeconds: 20 } },
      [seedance20, seedance25],
    );

    expect(result.recommendations[0]).toMatchObject({ modelKey: "doubao-seedance-2.5", modeId: "t2v", params: { duration: 20 } });
    expect(result.recommendations.find((item) => item.modelKey === "doubao-seedance-2.0")?.limitations.join(" ")).toContain("超出");
  });

  it("does not recommend an audio-only Seedance 2.0 request when the provider requires an image or video reference", () => {
    const result = recommendVideoGeneration(
      {
        prompt: "让音乐驱动画面节奏",
        references: [{ kind: "audio", role: "audio" }],
        goals: { useReferenceAudio: true },
      },
      [seedance20],
    );

    expect(result.recommendations).toHaveLength(0);
    expect(result.nextAction).toContain("参考图或参考视频");
  });

  it("does not claim structured trajectory is available when only prompt camera expression is documented", () => {
    const promptCamera = withModeExpressionChannels(seedance20, "t2v", [
      { signal: "camera_motion", via: "prompt", status: "documented" },
    ]);
    const result = recommendVideoGeneration({ prompt: "环绕镜头", cameraIntent: "orbit" }, [promptCamera]);

    expect(result.recommendations[0]?.limitations.join(" ")).not.toContain("没有独立的轨迹控制");
    expect(result.recommendations[0]?.limitations.join(" ")).toContain("提示词");
  });

  it("mentions structured trajectory only for the exact documented parameter channel", () => {
    const trajectory = withModeExpressionChannels(seedance20, "t2v", [
      {
        signal: "trajectory",
        via: "structured_parameter",
        status: "documented",
        parameterPath: "video.edit.controls.trajectory",
      },
    ]);
    const result = recommendVideoGeneration({ prompt: "沿路径移动", cameraIntent: "path" }, [trajectory]);

    expect(result.recommendations[0]?.limitations.join(" ")).toContain("结构化");
    expect(result.recommendations[0]?.limitations.join(" ")).toContain("不等同于统一的相机轨迹控件");
  });

  it("keeps an unverified model honest instead of turning missing evidence into unsupported", () => {
    const result = recommendVideoGeneration({ prompt: "镜头推进", cameraIntent: "dolly" }, [seedance25]);

    expect(result.recommendations[0]?.limitations.join(" ")).toContain("尚未完成对账");
    expect(result.recommendations[0]?.limitations.join(" ")).not.toContain("明确不支持");
  });

  it("keeps a documented prompt channel usable when another channel is explicitly restricted", () => {
    const mixed = withModeExpressionChannels(seedance20, "t2v", [
      { signal: "camera_motion", via: "prompt", status: "documented" },
      { signal: "trajectory", via: "structured_parameter", status: "unsupported" },
    ]);
    const result = recommendVideoGeneration({ prompt: "镜头推进", cameraIntent: "dolly" }, [mixed]);

    expect(result.recommendations[0]?.limitations.join(" ")).toContain("提示词");
    expect(result.recommendations[0]?.limitations.join(" ")).toContain("另一种运镜通道");
  });

  it("derives audio-only support from reference-slot dependencies, not the provider name", () => {
    const audioOnly = withAudioSlotDependency(seedance20, undefined);
    const result = recommendVideoGeneration({ references: [{ kind: "audio", role: "audio" }] }, [audioOnly]);

    expect(result.recommendations).not.toHaveLength(0);
  });

  it("allows a newer model profile to accept audio-only references when its facts allow it", () => {
    const result = recommendVideoGeneration(
      {
        prompt: "让音乐驱动画面节奏",
        references: [{ kind: "audio", role: "audio" }],
        goals: { useReferenceAudio: true },
      },
      [seedance25],
    );

    expect(result.recommendations).not.toHaveLength(0);
    expect(result.recommendations[0]?.modelKey).toBe("doubao-seedance-2.5");
  });

  it("re-evaluates the same input against a switched provider/model profile", () => {
    const switchedProvider: VideoModelCandidate = {
      provider: "other-provider",
      modelKey: "other-video-model",
      label: "Other video model",
      archetype: SEEDANCE_2_5_APIMART_ARCHETYPE,
    };
    const result = recommendVideoGeneration(
      { prompt: "持续 20 秒的长镜头", goals: { durationSeconds: 20 } },
      [seedance20, switchedProvider],
    );

    expect(result.recommendations[0]?.provider).toBe("other-provider");
    expect(result.recommendations[0]?.modelKey).toBe("other-video-model");
  });

  it("returns a generic unsupported-input action when all candidates reject the reference combination", () => {
    const result = recommendVideoGeneration({ references: [{ kind: "audio", role: "audio" }] }, [seedance20]);

    expect(result.nextAction).toContain("参考图或参考视频");
    expect(result.nextAction).not.toContain("APIMart Seedance");
  });

  it("rejects MiniMax H3 firstlast when only first_frame is supplied and chooses first instead", () => {
    const h3: VideoModelCandidate = {
      provider: "apimart",
      modelKey: "MiniMax-H3",
      label: "MiniMax H3",
      archetype: MINIMAX_H3_APIMART_ARCHETYPE,
    };
    const result = recommendVideoGeneration(
      { prompt: "镜头缓慢推进", references: [{ kind: "image", role: "first_frame" }] },
      [h3],
    );

    expect(result.recommendations.map((item) => item.modeId)).toEqual(["first"]);
  });

  it("rejects MiniMax H3 ref when aggregate references exceed maxTotalReferences (12)", () => {
    const h3: VideoModelCandidate = {
      provider: "apimart",
      modelKey: "MiniMax-H3",
      label: "MiniMax H3",
      archetype: MINIMAX_H3_APIMART_ARCHETYPE,
    };
    const result = recommendVideoGeneration(
      {
        prompt: "多模态参考超出总数上限",
        references: [
          ...Array.from({ length: 9 }, () => ({ kind: "image" as const, role: "reference" as const })),
          ...Array.from({ length: 3 }, () => ({ kind: "video" as const, role: "reference" as const })),
          { kind: "audio" as const, role: "audio" as const },
        ],
      },
      [h3],
    );

    expect(result.recommendations).toHaveLength(0);
  });

  it("respects Hailuo 2.3 cross-field resolution/duration constraint when quality=final and durationSeconds=10", () => {
    const hailuo: VideoModelCandidate = {
      provider: "apimart",
      modelKey: "MiniMax-Hailuo-2.3",
      label: "Hailuo 2.3",
      archetype: HAILUO_2_3_ARCHETYPE,
    };
    const result = recommendVideoGeneration(
      { prompt: "高清晰度长镜头", goals: { quality: "final", durationSeconds: 10 } },
      [hailuo],
    );

    expect(result.recommendations[0]).toMatchObject({
      modeId: "t2v",
      params: { resolution: "1080p", duration: 6 },
    });
    expect(result.recommendations[0]?.limitations.join(" ")).toContain("超出");
    const t2vMode = HAILUO_2_3_ARCHETYPE.modes.find((mode) => mode.id === "t2v")!;
    expect(validateModeConstraints(t2vMode, result.recommendations[0]!.params, {})).toBeNull();
  });
});
