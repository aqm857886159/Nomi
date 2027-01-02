import type { TaskRequest } from '../../taskTypes'

export type DurationMultiplierNotice = { afterSeconds: number; multiplier: number };

export type VendorPriceRequest = {
  vendorKey: string; request: TaskRequest;
  /** 问价时提示词是清空的（正文不过 IPC，改一个字也不重问）；念台词的，界面先把台词折成整秒带过来（`spokenLineSeconds`）。 */
  spokenSeconds?: number;
};
/** Preview of a public rate, never a consumable approval or a record of actual billing. */
export type VendorPriceQuery = {
  vendorKey: string; modelId: string; kind: "image" | "video" | "audio"; resolution?: string; dynamicRange?: string; size?: string; quality?: string;
  audioTier?: "text" | "reference" | "reference-video" | "separate" | "dubbing";
  durationSec?: number; count: number; referenceCount: number; hasAudio?: boolean; hasVideoInput?: boolean;
  /** 仅当请求体真带视频参考（非纯音频参考）时为真；省略时回落到 hasVideoInput。 */
  hasVideoReference?: boolean;
  referenceVideoDurations?: number[];
  /** 请求里附带的参考视频 / 源视频段数（按单段上限与条数推算未测时长时使用）。 */
  referenceVideoCount?: number;
  /** 视频子任务类型（由 omni_reference_task_type 投影）：edit / extend / reference，仅在 applyReferenceVideoPricing 按已核实公式使用。 */
  videoTaskType?: "edit" | "extend" | "reference";
  /** 参考视频未测出时长时，档案声明的参考视频总时长上限（秒），用于 `-input` 档按最长秒数给上限「最多约 X」。 */
  maxReferenceVideoSeconds?: number;
  flags?: Readonly<Record<string, boolean>>;
  /** 已知有未计价的输出选项，只允许显示基础档。 */
  assumedOptions?: true;
  /**
   * 图层分离（一张输入图 → 底图 + 透明图层）：`maxImages` 是请求里的层数上限（含底图），`size` 是清晰度档。
   * 供应商按「上限 × 档位单价 + 输入图费」预扣、按实际层数结算，所以这里给的是预扣口径的约数，不是实际扣费。
   */
  layerSplit?: { maxImages: number };
  /**
   * 时长选了「自动」（报文 -1 = 交给模型自选）：`durationSec` 是这个控件的最长秒数（档案 `max`），按它给上限——
   * 供应商出完按模型实际选的时长结算，所以这次「最多大约多少」。
   */
  durationAuto?: true;
  /** 按台词估的念白秒数：价按它报「约」；`durationSec` 仍是最长秒数，供应商提交时按它先押。 */
  spokenSeconds?: number;
};
/** 价目日期（快照日期，`YYYY-MM-DD`）；价永远连着它出来，渲染层拿不到没日期的价。 */
export type PriceAsOf = string;
/**
 * 估不出的原因（封闭五选一，悬停文案按它穷举取 key，漏一种过不了类型检查）：
 * - `input-media`：带输入媒体（参考图 / 视频），价目只公开了出片部分、算不出这次；
 * - `token`：按 token 计费，出完才知道用量；
 * - `tiered`：按阶梯计费，档位出完才定；
 * - `auto-param`：尺寸 / 质量 / 清晰度 / 时长选了「自动」或还没选，选定后才能估；
 * - `not-listed`：价目里没有这个模型或这组选项的价。
 */
export const PRICE_UNKNOWN_REASONS = ["input-media", "token", "tiered", "auto-param", "not-listed"] as const;
export type PriceUnknownReason = typeof PRICE_UNKNOWN_REASONS[number];
/**
 * 有价的四种口径：
 * - `estimate`：按公开价的这次约数；
 * - `output-estimate`：只算了输出、实际按 token 结算 → 键上印「≈」；
 * - `upper-bound`：按上限估、出完按实际产出结算（图层分离按层数上限；时长「自动」档 / 估不出念多久的 Seed Audio 生成按最长秒数）→ 键上印「≤」，必带 `bound` 说按哪个上限；
 * - `lower-bound`：只算了出片部分、输入媒体另计（只加不减）→ 键上印「≥」。
 */
export const PRICE_QUOTE_KINDS = ["estimate", "output-estimate", "upper-bound", "lower-bound"] as const;
export type PriceQuoteKind = typeof PRICE_QUOTE_KINDS[number];
/** 「≤」按哪个上限估（悬停按它说依据）：图层分离的层数上限，或时长「自动」档按最长 `seconds` 秒。 */
export type UpperBoundBasis = { by: "layers" } | { by: "auto-duration"; seconds: number };
/** 口径与上限依据绑在一起：只有 `upper-bound` 带 `bound`，而且必带——「≤」说不出依据的报价造不出来。 */
export type PriceQuoteKindFields =
  | { kind: Exclude<PriceQuoteKind, "upper-bound">; bound?: undefined }
  | { kind: "upper-bound"; bound: UpperBoundBasis };
export type VendorPriceQuoteAmount =
  | { unit: "usd"; usd: number; credits?: undefined; creditsConversionAsOf?: undefined; usdConversionAsOf?: undefined }
  | { unit: "usd"; usd: number; credits: number; creditsConversionAsOf: PriceAsOf; usdConversionAsOf?: undefined }
  | { unit: "credits"; credits: number; usd?: undefined; usdConversionAsOf?: undefined; creditsConversionAsOf?: undefined }
  | { unit: "credits"; credits: number; usd: number; usdConversionAsOf: PriceAsOf; creditsConversionAsOf?: undefined };

/**
 * 价从哪来：`snapshot` = 入仓价目快照（必带日期）；`catalog` = 用户自己在目录里给这个模型填的价（`model.pricing`，用户填的优先，
 * 没有「价目日期」可言——悬停说「按你填的价」）。两支都由主进程那一个报价函数出，渲染层只读。
 */
export type VendorPriceQuote = PriceQuoteKindFields & {
  durationMultiplier?: DurationMultiplierNotice;
  vendorName?: string;
  source: string;
  /** 供应商提交时先押的积分，比这次约价多时才有：出完按实际扣，多的退回。只是公开价目里的一个数，这里不读谁的钱够不够。 */
  heldCredits?: number;
} & VendorPriceQuoteAmount & (
  | { origin: "snapshot"; asOf: PriceAsOf; partialSelection?: undefined }
  /** `partialSelection`：草稿参数还没选全（渲染不出一次请求），按已选的参数估——悬停要说出来，不只印一个数。 */
  | { origin: "catalog"; asOf?: undefined; partialSelection?: true }
);

export type VendorPriceUnknown = { kind: "unknown"; reason: PriceUnknownReason; asOf: PriceAsOf; vendorName?: string };
/**
 * 跑在创作者自己机器上的供应商（本地 ComfyUI）：不花供应商的钱，已知是 0（`unit: "usd"`、`usd: 0`）。
 * 不是 `VendorPriceQuote`——印价的函数只收 `VendorPriceQuote`，所以它印不成「0」（和以前一样键上不印）；
 * 合计时不进任何单位的桶，也不算「估不出」；账本记已知 0；点头的卡上不印价。
 */
export type VendorPriceLocal = {
  kind: "local"; origin: "local"; source: string; vendorName?: string;
  unit: "usd"; usd: 0;
};

export const ROUGH_PRICE_BASES = [
  "official-token",
  "official-tier",
  "token-settled-reserve",
  "auto-param-default",
  "input-media-assumed",
  "flag-assumed",
] as const;
export type RoughPriceBasis = typeof ROUGH_PRICE_BASES[number];

/** 仅供展示。金额与正式报价同形，判别值独立，不能交给要求 VendorPriceQuote 的消费者。 */
export type VendorPriceRough = {
  kind: "rough";
  mediaKind: "image" | "video" | "text";
  origin: "snapshot";
  /** 固定预扣按次展示，不附加每秒或每张的单位。 */
  perCall?: true;
  basis: RoughPriceBasis;
  sourceReason: PriceUnknownReason;
  asOf: PriceAsOf;
  vendorName?: string;
  source: string;
  durationMultiplier?: DurationMultiplierNotice;
} & VendorPriceQuoteAmount;

export type SnapshotPricePreview = VendorPriceQuote | VendorPriceRough | VendorPriceUnknown;
/** 价目主人唯一的出口：正式报价、仅展示的粗估、本机跑已知 0、或估不出（必带原因）。 */
export type VendorPricePreview = SnapshotPricePreview | VendorPriceLocal;

/**
 * Wire / request keys declaring how many images a single image request produces.
 * The only list: quoting, the unmapped send path, the confirm card and the composer's quantity control all read it.
 */
export const OUTPUT_COUNT_KEYS = ["n", "num_images", "outputCount", "output_count", "count", "batch_size", "number_of_images"] as const;

/**
 * Single canonical owner for extracting the rendered output count from a final wire HTTP body.
 * Only an omitted count means 1; malformed values stay NaN so quotes reject them instead of falling back to 1.
 */
export function renderedOutputCount(body: Record<string, unknown>): number {
  let raw: unknown = undefined;
  for (const key of OUTPUT_COUNT_KEYS) {
    if (body[key] !== undefined) {
      raw = body[key];
      break;
    }
  }
  if (raw === undefined) {
    // Batch upscale omits n: each input image produces one output image (1-14 images).
    if ((body.task === "upscale" || body.generation_type === "upscale")
        && Array.isArray(body.image_urls) && body.image_urls.length >= 1) {
      return body.image_urls.length;
    }
    return 1;
  }
  return typeof raw === "number" || typeof raw === "string" ? Number(raw) : Number.NaN;
}

function positiveSafeInt(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 1 ? value : undefined;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : undefined;
  }
  return undefined;
}

function nonEmptyStringCount(value: unknown): number {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim().length > 0).length : 0;
}

/**
 * Single canonical owner for extracting output count from a TaskRequest prior to HTTP template rendering.
 * Shared by confirmation card construction (`buildCatalogTaskRequest`) and custom-catalog pricing when no
 * HTTP template mapping exists (`resolveEffectiveCatalogPricing`).
 */
export function taskRequestOutputCount(
  request: { kind?: string; extras?: Record<string, unknown> } | undefined,
  options?: { declaredControlKey?: string; modeId?: string },
): number {
  if (!request || (request.kind !== "text_to_image" && request.kind !== "image_edit")) return 1;
  const extras = request.extras;
  if (!extras || typeof extras !== "object") return 1;
  if (options?.declaredControlKey) return positiveSafeInt(extras[options.declaredControlKey]) ?? 1;
  const archetypeMode = extras.archetype && typeof extras.archetype === "object"
    ? (extras.archetype as { modeId?: unknown }).modeId
    : undefined;
  const isUpscale = options?.modeId === "upscale"
    || (options?.modeId === undefined && (archetypeMode === "upscale" || extras.task === "upscale" || extras.generation_type === "upscale"));
  if (isUpscale) {
    const count = nonEmptyStringCount(extras.referenceImages) || nonEmptyStringCount(extras.image_urls);
    return count >= 1 ? count : 1;
  }
  if (options?.modeId !== undefined) return 1;
  for (const key of OUTPUT_COUNT_KEYS) {
    if (extras[key] !== undefined) return positiveSafeInt(extras[key]) ?? 1;
  }
  return 1;
}
