import { isJsonRecord } from "../jsonUtils";

/**
 * 价目快照（入仓、带日期、按供应商 vendorKey 分键）的形状——我们自己的归一形状，不存供应商的原始响应。
 * 往里加一家 = 加一个 vendorKey 键 + 它的声明式快照规则与行；报价函数 `electron/ai/onboarding/vendorPricePreview.ts`
 * 只认这个形状。数据由 `scripts/refresh-price-snapshot.mjs` 每次发版前免费刷新（不用密钥），`scripts/check-price-snapshot-age.mjs` 守日期。
 */
export type SnapshotCategory = "image" | "video";
export type SnapshotUnit = "usd" | "credits";
export type DatedRate = { rate: number; asOf: string };
export type DurationMultiplierRule = { afterSeconds: number; multiplier: number };
export type InputImagePricingRule = { freeCount: number; ratePerExtra: number };
/**
 * 参考视频计费秒数的官方公式（D = 输出秒数，R = 参考视频合计取整后秒数）：
 * - `sum`：`D + R`（Seedance 2.5）；
 * - `at-least-output`：`D + max(D, R)`（可灵 4.0 / 4.0 Flash）；
 * - `at-least-two-thirds-output`：`D + max(R, ceil(D × 2/3))`（zoe）。
 */
export type InputVideoBillingFormula = "sum" | "at-least-output" | "at-least-two-thirds-output";
/** 多段参考视频合计秒数的官方取整方式（先求和再取整）。 */
export type InputVideoDurationRounding = "none" | "ceil" | "floor";
export type InputVideoBillingRule = {
  formula: InputVideoBillingFormula;
  rounding: InputVideoDurationRounding;
  /** 官方明写的参考视频总时长上限（秒），如 Seedance 2.5 / 可灵 4.0 为 30，可灵 4.0 Flash 为 20。 */
  maxInputSeconds?: number;
  /** 无全局总时长上限时，官方明写的单段最长秒数与最多条数（如 zoe：参考 15.2s / 编辑 30.2s，最多 10 段）。 */
  maxPerClipSeconds?: number;
  maxClips?: number;
  editMaxPerClipSeconds?: number;
  /** 编辑模式省略 duration 时输出秒数跟随输入视频（如可灵 4.0 / 4.0 Flash）。 */
  editFollowsInput?: true;
  /** 编辑模式省略 duration（或 duration = -1）时的官方预扣输出秒数（如 zoe 为 30）。 */
  editReserveDurationSec?: number;
  /** 视频续写（extend）按标准档 × 新增秒数计费，不走 `-input` 档（如可灵 4.0 / 4.0 Flash）。 */
  extendUsesStandardRate?: true;
  /** 官方计费原文地址与核对日期。 */
  source: { url: string; checkedAt: string };
};
export type SnapshotRequestShape = {
  allowedTransforms?: readonly string[];
  /** 未核实完整计费语义的变换只供粗估。 */
  roughOnlyTransforms?: readonly string[];
  /** 供应商已核实的线上名 → 价目行。是否能报价仍由行的计费方式和参数决定。 */
  pricingIds?: Readonly<Record<string, string>>;
  endpoints?: Readonly<Partial<Record<SnapshotCategory | "audio", readonly string[]>>>;
  ignoredKeys?: readonly string[];
};

/** 一个单位的价（按供应商 `unit` 计价）：视频 = 每秒，图片 = 每张；key = 小写清晰度档（`720p`、带声音 `720p-audio`），没有档位表 = `*`。 */
export type SnapshotUnitRow = {
  billing: "per-unit";
  category: SnapshotCategory;
  unitRates: Readonly<Record<string, number>>;
  /** 供应商明确规定的缺省值，只在实际报文省略该字段时使用。 */
  defaultResolution?: string;
  defaultDurationSec?: number;
  /** 单独向预估接口核价的行保留自己的来源和核对日。 */
  quoteSource?: { url: string; asOf: string };
  /** 价目另有「带输入视频」档（`-input`）：价目只写了它存在，没写图片参考算不算它。 */
  hasInputTier: boolean;
  /** 带参考视频时切换到的每秒单价表（`-input` 档）。 */
  inputVideoUnitRates?: Readonly<Record<string, number>>;
  /** 已核实官方计费原文的参考视频秒数算法与取整方式；缺此字段时一律只报「约」，不报准价也不报「最多」。 */
  inputVideoBilling?: InputVideoBillingRule;
  /** 官方计费页明写「参考图不改档」的模型才为真（见刷新脚本里的出处）：带图片参考时可给下限。 */
  imageRefKeepsTier: boolean;
  /** 这几档（小写）官方说按实际 token 结算，预扣价仅供粗估。 */
  tokenSettledTiers: readonly string[];
  /** 每张输入图另收的价（与供应商 `unit` 一致）；写了才说明「参考图只加不减」→ 带图片参考时图片可给下限。 */
  inputImageRate?: number;
  /** Verified free audio and a rate per video second, rounded separately per clip. */
  inputVideoRate?: number;
  /** 改图省略 size 时分辨率跟随输入图，计费档不确定，只能按最低档报下限。 */
  editWithoutSizeUsesMinTier?: boolean;
  /** 图层分离的预扣口径（只在价目列了层数上限与档位价时才有）。 */
  layerSplit?: { maxImages: number; rateByTier: Readonly<Record<string, number>>; inputFirstFree: boolean };
  /** 超过指定秒数整条按倍数计费的声明规则。 */
  durationMultiplier?: DurationMultiplierRule;
  /** 按档位声明的最大支持时长（秒）。 */
  maxDurationByTier?: Readonly<Record<string, number>>;
  /** 按前 N 张免费、超出每张另计的输入图计费规则。 */
  inputImagePricing?: InputImagePricingRule;
  /** 布尔标志位附加费用表（按 flag 名 → 加价）。 */
  flagSurcharges?: Readonly<Record<string, number>>;
  /** 开启时只能按基础档粗估的布尔标志位。 */
  unquotableFlags?: readonly string[];
};
/** 只给输出的 token 估算（尺寸 × 质量表）：实际按 token 结算，只能给「仅输出」约数。 */
export type SnapshotSizeQualityRow = {
  billing: "size-quality";
  category: "image";
  rateBySizeQuality: Readonly<Record<string, Readonly<Record<string, number>>>>;
  defaultSizeKey?: string;
  defaultQuality?: string;
};
export type RoughEstimateSpec = {
  basis: "official-token" | "official-tier";
  unitRates: Readonly<Record<string, number>>;
  defaultTier: string;
  /** 固定预扣或已包含时长的组合档都按次计价。 */
  perCall?: true;
};
export type SnapshotTokenRow = { billing: "token"; category: SnapshotCategory; roughEstimate?: RoughEstimateSpec };
export type SnapshotTieredRow = { billing: "tiered"; category: SnapshotCategory; roughEstimate?: RoughEstimateSpec };
/** 按分钟的公开档（Seed Audio）：生成档的一次预扣由产品页时长上限乘这一档，不在这行里另编时长。 */
export type SnapshotAudioMinuteRow = {
  billing: "per-minute";
  category: "audio";
  usdPerMinute: Readonly<Record<string, number>>;
};
export type SnapshotModelRow = SnapshotUnitRow | SnapshotSizeQualityRow | SnapshotTokenRow | SnapshotTieredRow | SnapshotAudioMinuteRow;

export type VendorPriceSnapshot = {
  /** 快照日期 `YYYY-MM-DD`：这家的价目哪天取的。 */
  asOf: string;
  /** 快照的原生计价单位。 */
  unit: SnapshotUnit;
  /** 仅核实部分型号时，只对已入仓的型号启用公开报价。 */
  coverage?: "listed-models";
  /** 当 `unit === "usd"` 时可选的美元换积分倍率（带日期）。 */
  creditsPerUsd?: DatedRate;
  /** 当 `unit === "credits"` 时可选的积分换美元倍率（带日期）。 */
  usdPerCredit?: DatedRate;
  /** 无内置种子时声明的官方服务 origin 列表。 */
  officialOrigins?: readonly string[];
  /** 声明式请求校验与规范化配置。 */
  requestShape?: SnapshotRequestShape;
  /** 价目出处（总表 / 单模型地址），只作溯源。 */
  source: { list: string; model: string };
  models: Readonly<Record<string, SnapshotModelRow>>;
};
export type PriceSnapshotFile = { schema: 1; vendors: Readonly<Record<string, VendorPriceSnapshot>> };

/** 同名独立报价优先，禁止猜测标点或把近似名称当作同一价目。 */
export function snapshotModelId(vendor: VendorPriceSnapshot, modelId: string): string {
  return vendor.models[modelId] ? modelId : vendor.requestShape?.pricingIds?.[modelId] ?? modelId;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value: unknown): value is string =>
  typeof value === "string" && DATE_RE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const finitePositive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
const finiteNonNegative = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const rateTable = (value: unknown): value is Record<string, number> =>
  isJsonRecord(value) && Object.keys(value).length > 0 && Object.values(value).every(finitePositive);
const validDatedRate = (value: unknown): value is DatedRate =>
  isJsonRecord(value) && finitePositive(value.rate) && validDate(value.asOf);
const nonEmptyStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string" && item.trim().length > 0);

function validDurationMultiplier(value: unknown): value is DurationMultiplierRule {
  return isJsonRecord(value)
    && Number.isSafeInteger(value.afterSeconds) && (value.afterSeconds as number) >= 1
    && typeof value.multiplier === "number" && Number.isFinite(value.multiplier) && value.multiplier > 1;
}

function validInputImagePricing(value: unknown): value is InputImagePricingRule {
  return isJsonRecord(value)
    && Number.isSafeInteger(value.freeCount) && (value.freeCount as number) >= 0
    && finiteNonNegative(value.ratePerExtra);
}

const INPUT_VIDEO_FORMULAS = new Set<string>(["sum", "at-least-output", "at-least-two-thirds-output"]);
const INPUT_VIDEO_ROUNDINGS = new Set<string>(["none", "ceil", "floor"]);

function validInputVideoBilling(value: unknown): value is InputVideoBillingRule {
  if (!isJsonRecord(value)) return false;
  if (typeof value.formula !== "string" || !INPUT_VIDEO_FORMULAS.has(value.formula)) return false;
  if (typeof value.rounding !== "string" || !INPUT_VIDEO_ROUNDINGS.has(value.rounding)) return false;
  if (value.maxInputSeconds !== undefined && !finitePositive(value.maxInputSeconds)) return false;
  if (value.maxPerClipSeconds !== undefined && !finitePositive(value.maxPerClipSeconds)) return false;
  if (value.maxClips !== undefined && (!Number.isSafeInteger(value.maxClips) || (value.maxClips as number) < 1)) return false;
  if (value.editMaxPerClipSeconds !== undefined && !finitePositive(value.editMaxPerClipSeconds)) return false;
  if (value.editFollowsInput !== undefined && value.editFollowsInput !== true) return false;
  if (value.editReserveDurationSec !== undefined && !finitePositive(value.editReserveDurationSec)) return false;
  if (value.extendUsesStandardRate !== undefined && value.extendUsesStandardRate !== true) return false;
  return isJsonRecord(value.source)
    && typeof value.source.url === "string"
    && URL.canParse(value.source.url)
    && new URL(value.source.url).protocol === "https:"
    && validDate(value.source.checkedAt);
}

function validRequestShape(value: unknown): value is SnapshotRequestShape {
  if (!isJsonRecord(value)) return false;
  if (value.allowedTransforms !== undefined && !nonEmptyStrings(value.allowedTransforms)) return false;
  if (value.roughOnlyTransforms !== undefined && !nonEmptyStrings(value.roughOnlyTransforms)) return false;
  if (value.pricingIds !== undefined && (!isJsonRecord(value.pricingIds)
    || !Object.entries(value.pricingIds).every(([key, id]) => key.trim() && typeof id === "string" && id.trim()))) return false;
  if (value.ignoredKeys !== undefined && !nonEmptyStrings(value.ignoredKeys)) return false;
  if (value.endpoints !== undefined) {
    if (!isJsonRecord(value.endpoints)) return false;
    for (const [category, paths] of Object.entries(value.endpoints)) {
      if (category !== "image" && category !== "video" && category !== "audio") return false;
      if (!nonEmptyStrings(paths) || !paths.every((p) => p.startsWith("/"))) return false;
    }
  }
  return true;
}

function validRoughEstimate(value: unknown, billing: "token" | "tiered"): boolean {
  return isJsonRecord(value) && value.basis === (billing === "token" ? "official-token" : "official-tier")
    && rateTable(value.unitRates)
    && Object.keys(value.unitRates).every(key => key.length > 0 && key === key.trim().toLowerCase() && !/^token(?:-|$)/.test(key))
    && typeof value.defaultTier === "string" && Object.prototype.hasOwnProperty.call(value.unitRates, value.defaultTier)
    && (value.perCall === undefined || value.perCall === true);
}

function validRow(row: unknown): row is SnapshotModelRow {
  if (!isJsonRecord(row)) return false;
  if (row.billing === "per-minute") return row.category === "audio" && rateTable(row.usdPerMinute);
  if (row.category !== "image" && row.category !== "video") return false;
  switch (row.billing) {
    case "token": case "tiered":
      return row.roughEstimate === undefined || validRoughEstimate(row.roughEstimate, row.billing);
    case "size-quality": {
      const table = row.rateBySizeQuality;
      if (row.category !== "image" || !isJsonRecord(table) || !Object.keys(table).length || !Object.values(table).every(rateTable)) return false;
      const size = row.defaultSizeKey ?? Object.keys(table)[0];
      if (row.defaultSizeKey === null || typeof size !== "string" || !size.trim() || !Object.prototype.hasOwnProperty.call(table, size)) return false;
      const quality = row.defaultQuality;
      return quality === undefined || (typeof quality === "string" && !!quality.trim() && Object.prototype.hasOwnProperty.call(table[size], quality));
    }
    case "per-unit": {
      if (row.quoteSource !== undefined && (!isJsonRecord(row.quoteSource) || !validDate(row.quoteSource.asOf)
          || typeof row.quoteSource.url !== "string" || !URL.canParse(row.quoteSource.url) || new URL(row.quoteSource.url).protocol !== "https:")) return false;
      if (!rateTable(row.unitRates) || typeof row.hasInputTier !== "boolean" || typeof row.imageRefKeepsTier !== "boolean") return false;
      if (row.defaultResolution !== undefined && (typeof row.defaultResolution !== "string"
        || !Object.prototype.hasOwnProperty.call(row.unitRates, row.defaultResolution))) return false;
      if (row.defaultDurationSec !== undefined && (row.category !== "video" || !finitePositive(row.defaultDurationSec))) return false;
      if (!Array.isArray(row.tokenSettledTiers) || !row.tokenSettledTiers.every((t) => typeof t === "string" && t in (row.unitRates as object))) return false;
      if (row.inputVideoRate !== undefined && (row.category !== "video" || !finiteNonNegative(row.inputVideoRate))) return false;
      if (row.inputVideoUnitRates !== undefined && (row.category !== "video" || !rateTable(row.inputVideoUnitRates))) return false;
      if (row.inputVideoBilling !== undefined && (row.category !== "video" || !validInputVideoBilling(row.inputVideoBilling))) return false;
      if (row.inputImageRate !== undefined && !finiteNonNegative(row.inputImageRate)) return false;
      if (row.editWithoutSizeUsesMinTier !== undefined && typeof row.editWithoutSizeUsesMinTier !== "boolean") return false;
      if (row.durationMultiplier !== undefined && !validDurationMultiplier(row.durationMultiplier)) return false;
      if (row.maxDurationByTier !== undefined && !rateTable(row.maxDurationByTier)) return false;
      if (row.inputImagePricing !== undefined && !validInputImagePricing(row.inputImagePricing)) return false;
      if (row.flagSurcharges !== undefined && (!isJsonRecord(row.flagSurcharges)
          || !Object.entries(row.flagSurcharges).every(([k, v]) => k.trim().length > 0 && finiteNonNegative(v)))) return false;
      if (row.unquotableFlags !== undefined && !nonEmptyStrings(row.unquotableFlags)) return false;
      const split = row.layerSplit;
      return split === undefined || (isJsonRecord(split) && Number.isSafeInteger(split.maxImages) && (split.maxImages as number) >= 1
        && rateTable(split.rateByTier) && typeof split.inputFirstFree === "boolean");
    }
    default: return false;
  }
}

/** 读进来的 JSON 必须逐行合形状；坏一行整份拒（不静默丢行：丢行会把「价目里有」变成「价目里没有」）。 */
export function parsePriceSnapshot(raw: unknown): PriceSnapshotFile {
  if (!isJsonRecord(raw) || raw.schema !== 1 || !isJsonRecord(raw.vendors)) throw new Error("price snapshot: bad envelope");
  for (const [vendorKey, vendor] of Object.entries(raw.vendors)) {
    if (!isJsonRecord(vendor) || !validDate(vendor.asOf)
        || (vendor.unit !== "usd" && vendor.unit !== "credits")
        || !isJsonRecord(vendor.source) || typeof vendor.source.list !== "string" || typeof vendor.source.model !== "string"
        || !isJsonRecord(vendor.models)) throw new Error(`price snapshot: bad vendor ${vendorKey}`);
    if (vendor.coverage !== undefined && vendor.coverage !== "listed-models") throw new Error(`price snapshot: bad coverage for ${vendorKey}`);
    if (vendor.creditsPerUsd !== undefined && (vendor.unit !== "usd" || !validDatedRate(vendor.creditsPerUsd))) {
      throw new Error(`price snapshot: bad creditsPerUsd for ${vendorKey}`);
    }
    if (vendor.usdPerCredit !== undefined && (vendor.unit !== "credits" || !validDatedRate(vendor.usdPerCredit))) {
      throw new Error(`price snapshot: bad usdPerCredit for ${vendorKey}`);
    }
    if (vendor.officialOrigins !== undefined && (!Array.isArray(vendor.officialOrigins)
        || !vendor.officialOrigins.every((origin) => typeof origin === "string" && URL.canParse(origin) && new URL(origin).origin === origin))) {
      throw new Error(`price snapshot: bad officialOrigins for ${vendorKey}`);
    }
    if (vendor.requestShape !== undefined && !validRequestShape(vendor.requestShape)) {
      throw new Error(`price snapshot: bad requestShape for ${vendorKey}`);
    }
    for (const [wire, id] of Object.entries(vendor.requestShape?.pricingIds ?? {})) {
      if (!Object.prototype.hasOwnProperty.call(vendor.models, id)) throw new Error(`price snapshot: missing price row for ${vendorKey}/${wire} → ${id}`);
    }
    for (const [modelId, row] of Object.entries(vendor.models)) {
      if (!validRow(row)) throw new Error(`price snapshot: bad row ${vendorKey}/${modelId}`);
    }
  }
  return raw as unknown as PriceSnapshotFile;
}
