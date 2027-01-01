// APIMart 公开价目接口的一次返回 → 目录里该登记的价。契约测试和每日文档雷达共用这一条，不各算各的。
// 规则：列表价 × price_factor；分档取最高档；峰谷取峰（取价那一刻的时段系数 time_rate 已乘在 price_factor 里，先除掉）；
// 缓存读取（隐式 / 显式）取高，缓存写入（5 分钟 / 1 小时）取高；接口里整个没有的字段 = 不填。
type PriceRow = Record<string, number | undefined>;
export type ApimartPricingRecord = {
  price_factor: number;
  time_rate?: number;
  rates: PriceRow;
  tiers?: PriceRow[] | null;
  time_pricing?: { windows: Array<{ rate: number }> } | null;
};

export const APIMART_PRICE_FIELDS = {
  inputPerMTokUsd: ["input"],
  outputPerMTokUsd: ["output"],
  cacheReadPerMTokUsd: ["cached_input", "explicit_cached_input"],
  cacheWritePerMTokUsd: ["cache_write", "cache_write_5m", "cache_write_1h"],
} as const;
export type ApimartPriceField = keyof typeof APIMART_PRICE_FIELDS;

export function declaredApimartPrice(record: ApimartPricingRecord): Record<ApimartPriceField, number | undefined> {
  const rows = [record.rates, ...(record.tiers ?? [])];
  const peak = Math.max(1, ...(record.time_pricing?.windows ?? []).map((window) => window.rate));
  const highest = (fields: readonly string[]) => {
    const values = rows.flatMap((row) => fields.map((field) => row[field]).filter((value): value is number => typeof value === "number"));
    return values.length ? Math.max(...values) * (record.price_factor / (record.time_rate ?? 1)) * peak : undefined;
  };
  return Object.fromEntries(Object.entries(APIMART_PRICE_FIELDS).map(([key, fields]) => [key, highest(fields)])) as Record<ApimartPriceField, number | undefined>;
}
