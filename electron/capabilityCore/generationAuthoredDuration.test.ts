// 「Agent 说的时长」起草时就核（铁律 ⑩ 首跑 LAW10-OUT-OF-RANGE-SPLIT / LAW10-SILENT-DROP）。
// 类测试：不点名哪家模型，只看参数表的三种形状——没有时长、有档位、有范围。
import { describe, expect, it } from "vitest";

import { admitAuthoredDurationWithAdjustment, authorInputs } from "./generationAuthoredSettings";
import { parameterFieldForControl } from "./modelAdmissionSchema";
import { landedModeParams } from "../shared/canvas/plannedNodeMeta";
import { durationInSeconds, paramSeconds } from "../shared/videoCapabilities/paramValue";
import { ContractCompilationError, type PlanCandidate } from "./executionContract";

const candidate = (parameters: Record<string, unknown>): PlanCandidate => ({
  candidateId: "cand-1", revision: 1, moduleId: "generation.single-shot", providerId: "apimart", modelId: "model-x",
  mode: "text_to_video", prompt: "海边", parameters, references: [],
} as PlanCandidate);

function refusalOf(run: () => unknown): ContractCompilationError {
  try { run() } catch (error) { if (error instanceof ContractCompilationError) return error; throw error }
  throw new Error("应当拒绝，却放行了");
}

describe("admitAuthoredDuration", () => {
  it("没写时长：原样返回同一个对象", () => {
    const input = candidate({ resolution: "720p" });
    expect(admitAuthoredDurationWithAdjustment(input, { duration: { type: "number", enum: [6, 10] } }).candidate).toBe(input);
  });

  it("档位里有：落到参数表那个键上，类型跟档位一致（字符串档就写字符串）", () => {
    expect(admitAuthoredDurationWithAdjustment(candidate({ duration: 6 }), { duration: { type: "number", enum: [6, 10] } }).candidate.parameters).toEqual({ duration: 6 });
    expect(admitAuthoredDurationWithAdjustment(candidate({ duration: 5 }), { duration: { type: "enum", enum: ["5", "10"] } }).candidate.parameters).toEqual({ duration: "5" });
    expect(admitAuthoredDurationWithAdjustment(candidate({ durationSeconds: 8 }), { durationSeconds: { type: "number", min: 4, max: 15 } }).candidate.parameters).toEqual({ durationSeconds: 8 });
  });

  it("不在档里：确定性吸附到最近合法档（等距取更短省钱档），并产出结构化 adjustment 供 Agent 诚实告知用户", () => {
    const down = admitAuthoredDurationWithAdjustment(candidate({ duration: 8 }), { duration: { type: "number", enum: [6, 10] } });
    expect(down.candidate.parameters).toEqual({ duration: 6 });
    expect(down.adjustment).toMatchObject({ field: "durationSec", requested: 8, applied: 6 });

    const up = admitAuthoredDurationWithAdjustment(candidate({ duration: 9 }), { duration: { type: "enum", enum: ["6", "10"] } });
    expect(up.candidate.parameters).toEqual({ duration: "10" });
    expect(up.adjustment).toMatchObject({ field: "durationSec", requested: 9, applied: 10 });
  });

  it("出了范围：确定性吸附到合法边界档，并产出结构化 adjustment（不盲抛错让模型猜重试）", () => {
    const low = admitAuthoredDurationWithAdjustment(candidate({ duration: 3 }), { duration: { type: "number", min: 4, max: 15 } });
    expect(low.candidate.parameters).toEqual({ duration: 4 });
    expect(low.adjustment).toMatchObject({ field: "durationSec", requested: 3, applied: 4 });

    const high = admitAuthoredDurationWithAdjustment(candidate({ duration: 30 }), { duration: { type: "number", min: 4, max: 15 } });
    expect(high.candidate.parameters).toEqual({ duration: 15 });
    expect(high.adjustment).toMatchObject({ field: "durationSec", requested: 30, applied: 15 });
  });

  it("成片级超长秒数（超过单镜上限 2 倍，如 99 秒塞进单镜）：仍以 duration_not_in_mode 拒收，防止把整片时长静默截成单镜", () => {
    const rangeErr = refusalOf(() => admitAuthoredDurationWithAdjustment(candidate({ duration: 99 }), { duration: { type: "number", min: 4, max: 15 } }));
    expect(rangeErr.rejection).toMatchObject({ code: "parameter_out_of_range", path: "durationSec", min: 4, max: 15 });
    expect(rangeErr.problem).toMatchObject({ code: "duration_not_in_mode", field: "durationSec", min: 4, max: 15 });

    const enumErr = refusalOf(() => admitAuthoredDurationWithAdjustment(candidate({ duration: 99 }), { duration: { type: "number", enum: [6, 10] } }));
    expect(enumErr.rejection).toMatchObject({ code: "parameter_not_in_enum", path: "durationSec" });
    expect(enumErr.problem).toMatchObject({ code: "duration_not_in_mode", field: "durationSec", allowed: ["6", "10"] });
  });

  it("已知模式没有时长选项时，清掉该项并返回名字", () => {
    expect(admitAuthoredDurationWithAdjustment(candidate({ duration: 8 }), { aspect_ratio: { type: "enum", enum: ["16:9"] } }))
      .toMatchObject({ candidate: { parameters: {} }, cleared: "durationSec" });
    expect(admitAuthoredDurationWithAdjustment(candidate({ duration: 8 }), {}).candidate.parameters).toEqual({});
  });

  it("明列的自动时长按原值落地，不折成数值档或默认秒数", () => {
    const control = {
      key: "duration", type: "select" as const, label: "时长", defaultValue: 10,
      options: ["auto", 4, 10, 30].map(value => ({ value, label: String(value) })),
    };
    const duration = parameterFieldForControl(control);
    const input = candidate({ duration: "auto" });
    const result = admitAuthoredDurationWithAdjustment(input, { duration });
    expect(result).toEqual({ candidate: input });
    expect(result.candidate.parameters).toEqual({ duration: "auto" });
    const landed = landedModeParams([control], result.candidate.parameters);
    expect(landed.params.duration).toBe("auto");
    expect(paramSeconds(landed.params)).toBeUndefined();
    expect(admitAuthoredDurationWithAdjustment(candidate({ duration: "4" }), { duration }).candidate.parameters).toEqual({ duration: 4 });
  });

  it.each(["auto", -1] as const)("范围上的自动时长 %s 从起草到落卡保持原类型，只认本字段的自动档", (auto) => {
    const control = durationInSeconds(4, 30, 10, auto);
    const duration = parameterFieldForControl(control);
    const input = candidate({ duration: auto });
    const result = admitAuthoredDurationWithAdjustment(input, { duration });
    expect(result).toEqual({ candidate: input });
    expect(landedModeParams([control], result.candidate.parameters).params.duration).toBe(auto);
    const unadvertised = auto === -1 ? "auto" : -1;
    for (const params of [{ duration: unadvertised }, { durationSeconds: auto }, { duration: auto, durationSeconds: 6 }]) {
      expect(() => admitAuthoredDurationWithAdjustment(candidate(params), { duration })).toThrow(ContractCompilationError);
    }
  });

  it("自动时长不能借其他键或未知档位，也不能与旧时长键、分镜秒数并存", () => {
    const duration = { type: "enum" as const, enum: ["auto", 4, 30] };
    for (const params of [
      { durationSeconds: "auto" }, { duration: "AUTO" }, { duration: " auto " }, { duration: "other" },
      { duration: "auto", durationSeconds: 4 }, { duration: 4, durationSeconds: "auto" },
      { duration: "auto", durationSeconds: "auto" },
    ]) expect(() => admitAuthoredDurationWithAdjustment(candidate(params), { duration })).toThrow(ContractCompilationError);
    const input = candidate({ duration: "auto" });
    expect(() => admitAuthoredDurationWithAdjustment(input, {})).toThrow(ContractCompilationError);
    expect(() => admitAuthoredDurationWithAdjustment(input, { duration: { type: "string" } })).toThrow(ContractCompilationError);
    expect(() => admitAuthoredDurationWithAdjustment(input, { duration: { type: "enum", enum: ["4", "30"] } })).toThrow(ContractCompilationError);
    expect(() => authorInputs(input, { storyboard: { durationSec: 4 } })).toThrow(ContractCompilationError);
  });

  it("不是正的秒数：拒", () => {
    expect(refusalOf(() => admitAuthoredDurationWithAdjustment(candidate({ duration: "abc" }), { duration: { type: "number" } })).rejection)
      .toMatchObject({ code: "parameter_type_mismatch" });
  });
});
