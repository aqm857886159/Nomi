import { describe, expect, it } from "vitest";
import { buildVideoModelCandidates } from "../shared/videoCapabilities";
import { referenceDemandForRole } from "../shared/canvas/edgeAdmission";
import { effectiveVideoModes } from "../shared/videoCapabilities/recommendation";
import { modeTransportFor } from "../shared/videoCapabilities/modeTransport";
import { normalizeVideoCandidate } from "./mcpGenerationVideoResolve";
import type { PlanCandidate } from "./executionContract";

// 历史拒收逐条锁住形状；原报告未给完整请求，模型使用声明相同模式的现役档案。
const replays = [
  ["P07[7]", "apimart", "doubao-seedance-2.0", "firstlast", "text_to_video"],
  ["P16[7]", "volcengine", "doubao-seedance-2-5-260628", "omni", "text_to_video"],
  ["P20[4]", "kie", "minimax-h3", "ref", "image_to_video"],
  ["P21[7]", "apimart", "doubao-seedance-2.0", "firstlast", "text_to_video"],
  ["P22[7]", "kie", "happyhorse", "edit", "image_to_video"],
  ["P24[6]", "volcengine", "doubao-seedance-2-5-260628", "omni", "text_to_video"],
  ["P25[4]", "volcengine", "doubao-seedance-2-5-260628", "omni", "text_to_video"],
  ["P29[8]", "volcengine", "doubao-seedance-2-5-260628", "omni", "text_to_video"],
  ["P32[2]", "volcengine", "doubao-seedance-2-5-260628", "omni", "text_to_video"],
  ["P35[4]", "volcengine", "doubao-seedance-2-5-260628", "first", "text_to_video"],
] as const;
const plan = (providerId: string, modelId: string, mode: string, modeId?: string): PlanCandidate => ({
  candidateId: "c", revision: 1, moduleId: "generation.single-shot", providerId, modelId,
  mode, ...(modeId ? { modeId } : {}), prompt: "一镜", parameters: {}, references: [],
});

describe("模式决定种类", () => {
  it("resolves an explicit Muse auto prompt before pricing without turning an old image placeholder into consent", () => {
    const modelKey = "muse-video-ext";
    const candidates = buildVideoModelCandidates([{ provider: "apimart", modelKey, label: modelKey }]);
    const empty = plan("apimart", modelKey, "image_to_video");
    const auto = { ...empty, modeId: "auto" };
    const normalized = normalizeVideoCandidate(empty, candidates);
    expect(normalized).toMatchObject({ mode: empty.mode, modeId: "i2v" });
    expect(normalizeVideoCandidate(normalized, candidates)).toEqual(normalized);
    expect(normalizeVideoCandidate(auto, candidates)).toMatchObject({ mode: "text_to_video", modeId: "t2v" });
    expect(normalizeVideoCandidate(auto, candidates, [referenceDemandForRole(undefined, "image")])).toMatchObject(auto);
    expect(normalizeVideoCandidate({ ...auto, sealedContractHash: "sealed" }, candidates)).toMatchObject(auto);
    for (const parameters of [{ first_frame_image: "" }, { document_urls: ["bad"] }, { extend_from_task_id: "task_1" }]) {
      expect(normalizeVideoCandidate({ ...auto, parameters }, candidates)).toMatchObject({ ...auto, parameters });
    }
  });

  it.each(replays)("%s：modeId 决定传输，不拿 taskKind 拒收", (_id, provider, modelKey, modeId, taskKind) => {
    const candidates = buildVideoModelCandidates([{ provider, modelKey, label: modelKey }]);
    expect(candidates).toHaveLength(1);
    const candidate = plan(provider, modelKey, taskKind, modeId);
    const selected = effectiveVideoModes(candidates[0]!).find((item) => item.id === modeId)!;
    expect(selected.id).toBe(modeId);
    expect(normalizeVideoCandidate(candidate, candidates)).toMatchObject({ modeId,
      mode: modeTransportFor(selected, candidates[0]!.archetype, provider) });
  });

  it("没有 modeId 的旧草稿仍按 taskKind 选模式，未知模式仍拒", () => {
    const candidates = buildVideoModelCandidates([{ provider: "apimart", modelKey: "doubao-seedance-2.0", label: "Seedance" }]);
    expect(normalizeVideoCandidate(plan("apimart", "doubao-seedance-2.0", "text_to_video"), candidates))
      .toMatchObject({ mode: "text_to_video", modeId: "t2v" });
    expect(() => normalizeVideoCandidate(plan("apimart", "doubao-seedance-2.0", "text_to_video", "missing"), candidates)).toThrow();
  });
});
