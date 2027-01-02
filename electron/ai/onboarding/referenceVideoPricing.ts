import type {
  InputVideoBillingFormula,
  InputVideoBillingRule,
  InputVideoDurationRounding,
  SnapshotUnitRow,
} from "../../catalog/priceSnapshotShape";
import type {
  PriceQuoteKindFields,
  PriceUnknownReason,
  VendorPriceQuery,
} from "../../shared/contracts/vendorPricePreview";

/**
 * 参考视频计费唯一入口：读取价目行上的 `inputVideoUnitRates` 与 `inputVideoBilling`，
 * 按各家官方计费公式、取整方式、上限及编辑/续写规则产出最终每秒单价与计费秒数。
 * 无 `inputVideoBilling` 时强制粗估（「约」），绝不报准价也不报「最多」。
 */
export type ReferenceVideoPricing =
  | {
      readonly unitRate: number;
      readonly totalSeconds: number;
      readonly videoCost: number;
      readonly quoteKind: PriceQuoteKindFields;
      readonly assumedMedia?: true;
      readonly forceRough?: true;
      readonly resolvedDuration?: true;
    }
  | { readonly abort: PriceUnknownReason };

export type ReferenceVideoPriceInput = {
  readonly query: VendorPriceQuery;
  readonly video: boolean;
  readonly duration: number | undefined;
  readonly validDuration: boolean;
  readonly seconds: number;
  readonly hasVideoReference: boolean;
};

function roundInputVideoSeconds(total: number, rounding: InputVideoDurationRounding): number {
  if (rounding === "ceil") return Math.ceil(total - 1e-9);
  if (rounding === "floor") return Math.floor(total + 1e-9);
  return total;
}

function applyInputVideoFormula(formula: InputVideoBillingFormula, outputSec: number, inputSec: number): number {
  switch (formula) {
    case "sum": return outputSec + inputSec;
    case "at-least-output": return outputSec + Math.max(outputSec, inputSec);
    case "at-least-two-thirds-output": return outputSec + Math.max(inputSec, Math.ceil((outputSec * 2) / 3 - 1e-9));
  }
}

function resolveVerifiedInputVideoCeiling(rule: InputVideoBillingRule, query: VendorPriceQuery, isEdit: boolean): number | undefined {
  if (rule.maxInputSeconds !== undefined) return rule.maxInputSeconds;
  const perClip = isEdit ? rule.editMaxPerClipSeconds ?? rule.maxPerClipSeconds : rule.maxPerClipSeconds;
  const clipCount = query.referenceVideoCount;
  if (perClip !== undefined && typeof clipCount === "number" && Number.isSafeInteger(clipCount) && clipCount >= 1) {
    const bounded = rule.maxClips !== undefined ? Math.min(clipCount, rule.maxClips) : clipCount;
    return roundInputVideoSeconds(bounded * perClip, rule.rounding);
  }
  const fallback = query.maxReferenceVideoSeconds;
  return typeof fallback === "number" && Number.isFinite(fallback) && fallback > 0
    ? roundInputVideoSeconds(fallback, rule.rounding) : undefined;
}

function applyVerifiedInputVideoPricing(
  rule: InputVideoBillingRule,
  inputRate: number,
  effectiveRate: number,
  ctx: ReferenceVideoPriceInput,
  quoteKind: PriceQuoteKindFields,
): ReferenceVideoPricing {
  const isEdit = ctx.query.videoTaskType === "edit";
  if (ctx.query.videoTaskType === "extend" && rule.extendUsesStandardRate) {
    return { unitRate: effectiveRate, totalSeconds: ctx.seconds, videoCost: 0, quoteKind };
  }
  const clips = ctx.query.referenceVideoDurations;
  const rawInputSec = clips?.length && clips.every(seconds => Number.isFinite(seconds) && seconds > 0)
    ? clips.reduce((sum, seconds) => sum + seconds, 0) : undefined;
  const cappedInputSec = rawInputSec !== undefined
    ? Math.min(rule.maxInputSeconds ?? Infinity, roundInputVideoSeconds(rawInputSec, rule.rounding)) : undefined;

  let outputSec = ctx.seconds;
  let resolvedDuration: true | undefined;
  let upperBound = quoteKind.kind === "upper-bound";
  if (isEdit && !ctx.validDuration) {
    if (rule.editFollowsInput) {
      if (cappedInputSec === undefined) return { abort: "auto-param" };
      outputSec = cappedInputSec;
      resolvedDuration = true;
    } else if (rule.editReserveDurationSec !== undefined) {
      outputSec = rule.editReserveDurationSec;
      resolvedDuration = true;
      upperBound = true;
    } else {
      return { abort: "auto-param" };
    }
  } else if (rule.editReserveDurationSec !== undefined && (ctx.duration === -1 || (isEdit && ctx.query.durationAuto))) {
    outputSec = rule.editReserveDurationSec;
    resolvedDuration = true;
    upperBound = true;
  }

  let inputSec = cappedInputSec;
  if (inputSec === undefined) {
    const maxRef = resolveVerifiedInputVideoCeiling(rule, ctx.query, isEdit);
    if (maxRef === undefined) return { abort: "input-media" };
    inputSec = maxRef;
    upperBound = true;
  }
  const totalSeconds = applyInputVideoFormula(rule.formula, outputSec, inputSec);
  const resolved = resolvedDuration ? { resolvedDuration } : {};
  if (upperBound) {
    if (quoteKind.kind === "lower-bound") {
      return { unitRate: inputRate, totalSeconds, videoCost: 0, quoteKind, assumedMedia: true, ...resolved };
    }
    return {
      unitRate: inputRate, totalSeconds, videoCost: 0, ...resolved,
      quoteKind: { kind: "upper-bound", bound: { by: "auto-duration", seconds: totalSeconds } },
    };
  }
  return { unitRate: inputRate, totalSeconds, videoCost: 0, quoteKind, ...resolved };
}

export function applyReferenceVideoPricing(
  row: SnapshotUnitRow,
  ctx: ReferenceVideoPriceInput,
  tier: string,
  effectiveRate: number,
  quoteKind: PriceQuoteKindFields,
): ReferenceVideoPricing {
  if (ctx.video && ctx.hasVideoReference && row.inputVideoUnitRates) {
    const inputRate = row.inputVideoUnitRates[tier];
    if (inputRate === undefined) return { abort: "not-listed" };
    if (row.inputVideoBilling) {
      return applyVerifiedInputVideoPricing(row.inputVideoBilling, inputRate, effectiveRate, ctx, quoteKind);
    }
    // 有 inputVideoUnitRates 但未登记官方参考视频秒数算法（如 seedance-2-6、seedance-2.0 全家及未来新型号）：
    // 按相加估一个粗估（「约」），绝不报准价，也不报「最多」（upper-bound）。
    const clips = ctx.query.referenceVideoDurations;
    const measuredSum = clips?.length && clips.every(seconds => Number.isFinite(seconds) && seconds > 0)
      ? clips.reduce((sum, seconds) => sum + seconds, 0) : undefined;
    const maxRef = ctx.query.maxReferenceVideoSeconds;
    const addedSec = measuredSum ?? (typeof maxRef === "number" && Number.isFinite(maxRef) && maxRef > 0 ? maxRef : 0);
    return { unitRate: inputRate, totalSeconds: ctx.seconds + addedSec, videoCost: 0, quoteKind, assumedMedia: true, forceRough: true };
  }
  if (row.inputVideoRate && ctx.hasVideoReference) {
    const clips = ctx.query.referenceVideoDurations;
    if (!clips?.length || clips.some(seconds => !Number.isFinite(seconds) || seconds <= 0)) return { abort: "input-media" };
    return {
      unitRate: effectiveRate,
      totalSeconds: ctx.seconds,
      videoCost: row.inputVideoRate * clips.reduce((sum, seconds) => sum + Math.round(seconds), 0),
      quoteKind,
    };
  }
  return { unitRate: effectiveRate, totalSeconds: ctx.seconds, videoCost: 0, quoteKind };
}
