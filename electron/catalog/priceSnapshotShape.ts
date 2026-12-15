import { isJsonRecord } from "../jsonUtils";

/**
 * 价目快照（入仓、带日期、按供应商 vendorKey 分键）的形状——我们自己的归一形状，不存供应商的原始响应。
 * 往里加一家（秘塔……）= 加一个 vendorKey 键 + 它的行；同一家的新模型（Seed Audio）加一行。报价函数 `electron/ai/onboarding/vendorPricePreview.ts`
 * 只认这个形状。数据由 `scripts/refresh-price-snapshot.mjs` 每次发版前免费刷新（不用密钥），`scripts/check-price-snapshot-age.mjs` 守日期。
 */
export type SnapshotCategory = "image" | "video";

/** 一个单位的价（美元）：视频 = 每秒，图片 = 每张；key = 小写清晰度档（`720p`、带声音 `720p-audio`），没有档位表 = `*`。 */
export type SnapshotUnitRow = {
  billing: "per-unit";
  category: SnapshotCategory;
  usdPerUnit: Readonly<Record<string, number>>;
  /** 价目另有「带输入视频」档（`-input`）：价目只写了它存在，没写图片参考算不算它。 */
  hasInputTier: boolean;
  /** 官方计费页明写「参考图不改档」的模型才为真（见刷新脚本里的出处）：带图片参考时可给下限。 */
  imageRefKeepsTier: boolean;
  /** 这几档（小写）官方说按实际 token 结算，预扣价不是结算价 → 估不出（`token`）。 */
  tokenSettledTiers: readonly string[];
  /** 每张输入图另收的价（美元）；写了才说明「参考图只加不减」→ 带图片参考时图片可给下限。 */
  inputImageUsd?: number;
  /** 图层分离的预扣口径（只在价目列了层数上限与档位价时才有）。 */
  layerSplit?: { maxImages: number; usdByTier: Readonly<Record<string, number>>; inputFirstFree: boolean };
};
/** 只给输出的 token 估算（尺寸 × 质量表）：实际按 token 结算，只能给「仅输出」约数。 */
export type SnapshotSizeQualityRow = {
  billing: "size-quality";
  category: "image";
  usdBySizeQuality: Readonly<Record<string, Readonly<Record<string, number>>>>;
};
export type SnapshotTokenRow = { billing: "token"; category: SnapshotCategory };
export type SnapshotTieredRow = { billing: "tiered"; category: SnapshotCategory };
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
  /** 价目出处（总表 / 单模型地址），只作溯源。 */
  source: { list: string; model: string };
  models: Readonly<Record<string, SnapshotModelRow>>;
};
export type PriceSnapshotFile = { schema: 1; vendors: Readonly<Record<string, VendorPriceSnapshot>> };

const finitePositive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
const rateTable = (value: unknown): value is Record<string, number> => isJsonRecord(value) && Object.keys(value).length > 0 && Object.values(value).every(finitePositive);

function validRow(row: unknown): row is SnapshotModelRow {
  if (!isJsonRecord(row)) return false;
  if (row.billing === "per-minute") return row.category === "audio" && rateTable(row.usdPerMinute);
  if (row.category !== "image" && row.category !== "video") return false;
  switch (row.billing) {
    case "token": case "tiered": return true;
    case "size-quality":
      return row.category === "image" && isJsonRecord(row.usdBySizeQuality) && Object.values(row.usdBySizeQuality).every(rateTable);
    case "per-unit": {
      if (!rateTable(row.usdPerUnit) || typeof row.hasInputTier !== "boolean" || typeof row.imageRefKeepsTier !== "boolean") return false;
      if (!Array.isArray(row.tokenSettledTiers) || !row.tokenSettledTiers.every((t) => typeof t === "string" && t in (row.usdPerUnit as object))) return false;
      if (row.inputImageUsd !== undefined && !(typeof row.inputImageUsd === "number" && Number.isFinite(row.inputImageUsd) && row.inputImageUsd >= 0)) return false;
      const split = row.layerSplit;
      return split === undefined || (isJsonRecord(split) && Number.isSafeInteger(split.maxImages) && (split.maxImages as number) >= 1
        && rateTable(split.usdByTier) && typeof split.inputFirstFree === "boolean");
    }
    default: return false;
  }
}

/** 读进来的 JSON 必须逐行合形状；坏一行整份拒（不静默丢行：丢行会把「价目里有」变成「价目里没有」）。 */
export function parsePriceSnapshot(raw: unknown): PriceSnapshotFile {
  if (!isJsonRecord(raw) || raw.schema !== 1 || !isJsonRecord(raw.vendors)) throw new Error("price snapshot: bad envelope");
  for (const [vendorKey, vendor] of Object.entries(raw.vendors)) {
    if (!isJsonRecord(vendor) || typeof vendor.asOf !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(vendor.asOf)
        || !isJsonRecord(vendor.source) || typeof vendor.source.list !== "string" || typeof vendor.source.model !== "string"
        || !isJsonRecord(vendor.models)) throw new Error(`price snapshot: bad vendor ${vendorKey}`);
    for (const [modelId, row] of Object.entries(vendor.models)) {
      if (!validRow(row)) throw new Error(`price snapshot: bad row ${vendorKey}/${modelId}`);
    }
  }
  return raw as unknown as PriceSnapshotFile;
}
