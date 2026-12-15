import type { H3_RESOLUTIONS } from "../shared/catalog/metasoH3";

// GET /api/h3/prices, billingVersion 2, DEFAULT tier. Each row has identical
// input-video and output rates. Store hundredths to keep the charge exact.
type Resolution = typeof H3_RESOLUTIONS[number];
export const METASO_PRICING = {
  snapshotDate: "2026-12-15", unit: "credits", billingVersion: 2,
  generation: { "480p": 682, "512p": 1020, "768P": 1020, "1080p": 1591, "2K": 1700 } satisfies Record<Resolution, number>,
  regeneration: 680, image: 437, freeInputImages: 5, contextIr: 874, longThreshold: 15,
} as const;

export const METASO_DOUBLE_DURATION_TIP = {
  zh: "超过 15 秒整条按双倍计",
  en: "For videos over 15 seconds, double the rate applies to the entire video.",
} as const;

export type MetasoEstimateInput = {
  model: string;
  resolution?: string;
  duration?: number;
  outputVideoSeconds?: number;
  inputVideoSeconds?: number;
  refVideoSeconds?: number;
  inputImageCount?: number;
  contextIrEnabled?: boolean;
  context_ir_enabled?: boolean;
  fast_mode?: boolean;
  generate_audio?: boolean;
};

export function estimateMetasoLocalCredits(input: MetasoEstimateInput) {
  const rates = METASO_PRICING;
  const quote = (hundredths: number, doubleDurationApplied = false) => ({
    credits: hundredths / 100, unit: rates.unit, snapshotDate: rates.snapshotDate, doubleDurationApplied,
    tip: doubleDurationApplied ? METASO_DOUBLE_DURATION_TIP : null,
  });
  if (input.fast_mode) return null;
  if (input.model === "MiniMax-H3-Context-IR") return quote(rates.contextIr);
  if (input.model === "MiniMax-H3-Image") return quote(rates.image);
  const regenerate = input.model === "MiniMax-H3-Regeneration";
  if (!regenerate && input.model !== "MiniMax-H3") return null;
  const duration = regenerate ? input.outputVideoSeconds : input.duration;
  const seconds = (regenerate ? input.inputVideoSeconds : input.refVideoSeconds ?? input.inputVideoSeconds) ?? 0;
  const images = input.inputImageCount ?? 0;
  if (!duration || !Number.isFinite(duration) || duration <= 0 || !Number.isFinite(seconds) || seconds < 0 ||
    !Number.isSafeInteger(images) || images < 0) return null;
  const extraImages = Math.max(0, images - rates.freeInputImages) * rates.image;
  if (regenerate) {
    if (input.resolution !== undefined && input.resolution !== "2K") return null;
    return quote(rates.regeneration * (duration + seconds) + extraImages);
  }
  const resolution = input.resolution;
  if (!resolution || !Object.prototype.hasOwnProperty.call(rates.generation, resolution) || !Number.isInteger(duration) ||
    duration < 4 || duration > (resolution === "2K" ? 15 : 30)) return null;
  const rate = rates.generation[resolution as Resolution];
  const double = duration > rates.longThreshold;
  const enhancement = (input.context_ir_enabled ?? input.contextIrEnabled) ? rates.contextIr : 0;
  return quote((rate * (duration + seconds) + extraImages) * (double ? 2 : 1) + enhancement, double);
}
