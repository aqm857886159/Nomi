import { describe, expect, it } from "vitest";
import type { ArchetypeMode, ModelParameterControl } from "./types";
import { MINIMAX_H3_ARCHETYPE } from "./minimaxH3";
import {
  autoTierCeiling,
  clampToRange,
  isParamValueAllowed,
  modeDurationRange,
  nearestNumber,
  nearestParameterValue,
  numericRangeOf,
} from "./paramConstraints";
import { admitParamValue, declaredNumericOptions, durationInSeconds } from "./paramValue";
import { EVERY_VARIANT, resolveModelArchetype } from "../modelArchetypes/entry";

it("相邻秒数改成范围时，等距仍取短档，手动、老项目和计划一致", () => {
  const range = durationInSeconds(4, 30, 10, "auto");
  for (const [value, expected] of [[10.5, 10], [10.51, 11], [10.49, 10], [29.5, 29]] as const) {
    expect(nearestParameterValue(range, value)).toBe(expected);
    expect(clampToRange(value, { min: 4, max: 30 }).value).toBe(expected);
  }
});

const select = (options: (string | number)[], defaultValue?: string | number): ModelParameterControl => ({
  key: "duration",
  label: "时长",
  type: "select",
  options: options.map((value) => ({ value, label: String(value) })),
  ...(defaultValue === undefined ? {} : { defaultValue }),
});

const numberControl = (min: number, max: number): ModelParameterControl => ({
  key: "duration",
  label: "时长",
  type: "number",
  options: [],
  min,
  max,
});

describe("paramConstraints · 范围读取与钳值", () => {
  it("枚举控件读出档位与上下限；数值控件读出区间；两者都读不到 → null", () => {
    expect(numericRangeOf(select([5, 10]))).toEqual({ min: 5, max: 10, enum: [5, 10] });
    expect(numericRangeOf(numberControl(4, 15))).toEqual({ min: 4, max: 15 });
    expect(numericRangeOf({ key: "x", label: "x", type: "text", options: [] })).toBeNull();
    expect(numericRangeOf(undefined)).toBeNull();
  });

  it("枚举取最近档、区间取 clamp，并如实报告有没有被改动", () => {
    expect(clampToRange(6, { min: 5, max: 10, enum: [5, 10] })).toEqual({ value: 5, changed: true });
    expect(clampToRange(5, { min: 5, max: 10, enum: [5, 10] })).toEqual({ value: 5, changed: false });
    expect(clampToRange(20, { min: 4, max: 15 })).toEqual({ value: 15, changed: true });
    expect(clampToRange(2, { min: 4, max: 15 })).toEqual({ value: 4, changed: true });
    expect(nearestNumber(7, [5, 10])).toBe(5);
    expect(declaredNumericOptions(select([5, "auto", 10]))).toEqual([5, 10]);
  });

  it("模式的 duration 范围直接读档案数值（H3 = 4–15s），不在别处再抄一份", () => {
    const mode = MINIMAX_H3_ARCHETYPE.modes[0] as ArchetypeMode;
    expect(modeDurationRange(mode)).toEqual({ min: 4, max: 15 });
  });

  it("时长声明成数字串的档案（RunningHub Seedance 2.0 的 \"5\"/\"12\"）经档案入口的声明门，范围照样是数字档", () => {
    // 修前这里是 null：档位只认数字，字符串档案没有范围，估时、推荐、取最近都拿不到（复盘预测二）。
    const archetype = resolveModelArchetype({ modelKey: "bytedance/seedance-2.0-global", vendorKey: "runninghub" }, { variant: EVERY_VARIANT });
    const range = archetype ? modeDurationRange(archetype.modes.find((mode) => mode.id === "text") as ArchetypeMode) : null;
    expect(range?.enum).toEqual(expect.arrayContaining([5, 12]));
  });
});

describe("paramConstraints · 合法性判定是唯一 owner", () => {
  it("值先过门再判：JSON/IPC 送来的 \"5\" 经值门成 5，与档位 5 是同一个合法值；门里按值严格比", () => {
    // 这条正是两份实现分叉的地方：planResolver 曾用严格 ===（判非法），plannedNodeMeta 用 String() 比较（判合法）。
    // 现在「"5" 和 5 是不是同一档」只由值门（paramValue.ts）答一次，这里不再自己字符串化比较。
    expect(isParamValueAllowed(select([5, 10]), admitParamValue(select([5, 10]), "5") as number)).toBe(true);
    expect(isParamValueAllowed(select([5, 10]), 5)).toBe(true);
    expect(isParamValueAllowed(select([5, 10]), 7)).toBe(false);
    expect(isParamValueAllowed(select([5, 10]), "5")).toBe(false);
  });

  it("数值控件按 min-max 判；boolean 按类型判；无约束的文本一律放行", () => {
    expect(isParamValueAllowed(numberControl(4, 15), 4)).toBe(true);
    expect(isParamValueAllowed(numberControl(4, 15), 3)).toBe(false);
    expect(isParamValueAllowed(numberControl(4, 15), Number.NaN)).toBe(false);
    expect(isParamValueAllowed({ key: "audio", label: "音频", type: "boolean", options: [] }, true)).toBe(true);
    expect(isParamValueAllowed({ key: "audio", label: "音频", type: "boolean", options: [] }, "yes")).toBe(false);
    expect(isParamValueAllowed({ key: "note", label: "备注", type: "text", options: [] }, "任意")).toBe(true);
  });
});

// D-1220-duration-auto：时长控件的「自动」档（autoValue -1）是控件里的一档——判合法、按最长秒数给估价上限。
describe("paramConstraints · 「自动」档", () => {
  const duration: ModelParameterControl = { key: "duration", label: "时长(秒)", type: "number", options: [], min: 4, max: 30, defaultValue: 5, autoValue: -1 };
  const { autoValue: _auto, ...plain } = duration;
  it("accepts the declared auto value outside min–max, and nothing else outside it", () => {
    expect(isParamValueAllowed(duration, -1)).toBe(true);
    expect(isParamValueAllowed(duration, -2)).toBe(false);
    expect(isParamValueAllowed(duration, 31)).toBe(false);
    // 反例：没声明「自动」档的控件，-1 仍是越界。
    expect(isParamValueAllowed(plain, -1)).toBe(false);
  });
  it("prices the auto tier at the longest declared seconds; no auto tier means no ceiling", () => {
    expect(autoTierCeiling([{ params: [duration] }, { params: [{ ...duration, max: 15 }] }], "duration", -1)).toBe(30);
    expect(autoTierCeiling([{ params: [duration] }], "duration", "-1")).toBe(30);
    expect(autoTierCeiling([{ params: [durationInSeconds(4, 30, 10, "auto")] }], "duration", "auto")).toBe(30);
    expect(autoTierCeiling([{ params: [duration] }], "duration", 5)).toBeUndefined();
    expect(autoTierCeiling([{ params: [plain] }], "duration", -1)).toBeUndefined();
  });
});
