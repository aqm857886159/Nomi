import { describe, expect, it } from "vitest";
import type { VendorPricePreview } from "./vendorPricePreview";
import { priceBucketAmount, sumPricesByUnit, type PriceTotals } from "./vendorPriceTotals";

const usd = (amount: number, extra: Partial<Extract<VendorPricePreview, { unit: "usd" }>> = {}): VendorPricePreview => ({
  kind: "estimate", origin: "snapshot", asOf: "2026-12-14", unit: "usd", usd: amount, source: "t", ...extra,
} as VendorPricePreview);
const usdWithCredits = (amount: number, credits: number, asOf = "2026-11-23"): VendorPricePreview => ({
  kind: "estimate", origin: "snapshot", asOf: "2026-12-14", unit: "usd", usd: amount, credits, creditsConversionAsOf: asOf, source: "t",
});
const credits = (amount: number, vendorName?: string): VendorPricePreview => ({
  kind: "estimate", origin: "snapshot", asOf: "2026-12-14", unit: "credits", credits: amount, source: "t", ...(vendorName ? { vendorName } : {}),
});
const unknown: VendorPricePreview = { kind: "unknown", reason: "token", asOf: "2026-12-14" };

describe("sumPricesByUnit — 不同单位永不相加", () => {
  it("粗估与未知都只占一个未知名额，不改变任何桶或换算", () => {
    const tag = { kind: "rough", mediaKind: "image", basis: "official-token", sourceReason: "token", origin: "snapshot", asOf: "2026-12-20", source: "t" } as const;
    const rough = [
      { vendorKey: "a", price: { ...tag, unit: "usd", usd: 3, credits: 30, creditsConversionAsOf: "2026-12-01" } },
      { vendorKey: "b", price: { ...tag, unit: "credits", credits: 7, usd: 2, usdConversionAsOf: "2026-12-01" } },
    ] as const;
    for (const item of rough) expect(priceBucketAmount(item)).toBeNull();
    expect(sumPricesByUnit(rough)).toEqual({ subtotals: [], unknownCount: 2, includesLowerBound: false, itemCount: 2 });
    const firm = [{ vendorKey: "a", price: usdWithCredits(1, 10) }, { vendorKey: "b", price: credits(4) }];
    expect(sumPricesByUnit([...rough, ...firm])).toEqual({ ...sumPricesByUnit(firm), itemCount: 4, unknownCount: 2 });
  });

  it("美元和某家的点数分成两个桶，美元在前", () => {
    const totals = sumPricesByUnit([
      { vendorKey: "metaso", price: credits(5, "秘塔") },
      { vendorKey: "apimart", price: usd(0.03) },
      { vendorKey: "apimart", price: usd(0.05) },
    ]);
    expect(totals.subtotals).toHaveLength(2);
    expect(totals.subtotals[0]).toMatchObject({ bucket: "usd", unit: "usd" });
    expect(totals.subtotals[0]!.usd).toBeCloseTo(0.08);
    expect(totals.subtotals[1]).toMatchObject({ bucket: "credits:metaso", unit: "credits", credits: 5, vendorKey: "metaso", vendorName: "秘塔" });
    expect(totals).toMatchObject({ unknownCount: 0, includesLowerBound: false, itemCount: 3 });
  });

  it("两家的点数各自一桶，按供应商显示名排", () => {
    const totals = sumPricesByUnit([
      { vendorKey: "zeta", price: credits(2, "Zeta") },
      { vendorKey: "acme", price: credits(3, "Acme") },
      { vendorKey: "zeta", price: credits(4, "Zeta") },
    ]);
    expect(totals.subtotals.map((row) => [row.bucket, row.credits])).toEqual([["credits:acme", 3], ["credits:zeta", 6]]);
  });

  it("换成点数的美元仍在美元桶里：同一家同一日期的换算才一起给，换算值不另开桶", () => {
    const same = sumPricesByUnit([
      { vendorKey: "apimart", price: usdWithCredits(0.03, 0.3) },
      { vendorKey: "apimart", price: usdWithCredits(0.05, 0.5) },
    ]);
    expect(same.subtotals).toHaveLength(1);
    expect(same.subtotals[0]).toMatchObject({ bucket: "usd", unit: "usd", creditsConversionAsOf: "2026-11-23" });
    expect(same.subtotals[0]!.credits).toBeCloseTo(0.8);
    // 桶里有一项没换算 → 整桶不给换算值（不拿一部分的换算冒充整桶）。
    const partial = sumPricesByUnit([
      { vendorKey: "apimart", price: usdWithCredits(0.03, 0.3) },
      { vendorKey: "other", price: usd(0.05) },
    ]);
    expect(partial.subtotals[0]).toMatchObject({ unit: "usd" });
    expect(partial.subtotals[0]).not.toHaveProperty("credits");
    // 两家各自的点数换算不同 → 不混。
    const twoVendors = sumPricesByUnit([
      { vendorKey: "apimart", price: usdWithCredits(0.03, 0.3) },
      { vendorKey: "other", price: usdWithCredits(0.05, 7) },
    ]);
    expect(twoVendors.subtotals[0]).toMatchObject({ unit: "usd" });
    expect(twoVendors.subtotals[0]).not.toHaveProperty("credits");
  });

  it("估不出的和没价目的（null）只计个数，不当 0、不丢", () => {
    expect(priceBucketAmount({ vendorKey: "relay", price: null })).toBeNull();
    expect(priceBucketAmount({ vendorKey: "apimart", price: unknown })).toBeNull();
    const totals = sumPricesByUnit([
      { vendorKey: "apimart", price: usd(0.03) },
      { vendorKey: "apimart", price: unknown },
      { vendorKey: "relay", price: null },
    ]);
    expect(totals.unknownCount).toBe(2);
    expect(totals.itemCount).toBe(3);
    expect(totals.subtotals).toHaveLength(1);
  });

  it("本地免费（local）既不进任何金钱桶，也不计入 unknownCount", () => {
    const localPrice = { kind: "local", asOf: "2026-12-14", source: "comfyui" } as unknown as VendorPricePreview;
    const totals = sumPricesByUnit([
      { vendorKey: "local-comfy", price: localPrice },
      { vendorKey: "apimart", price: usd(0.05) },
    ]);
    expect(totals).toEqual({
      subtotals: [{ bucket: "usd", unit: "usd", usd: 0.05 }],
      unknownCount: 0,
      includesLowerBound: false,
      itemCount: 2,
    });
  });

  it("点数桶带美元换算：全部同家同日才给 usd 换算，任一项缺换算或混入异日后永久保持 mixed 不再恢复", () => {
    const creditsWithUsd = (amount: number, usdVal: number, asOf = "2026-12-14"): VendorPricePreview => ({
      kind: "estimate",
      origin: "snapshot",
      asOf: "2026-12-14",
      unit: "credits",
      credits: amount,
      usd: usdVal,
      usdConversionAsOf: asOf,
      vendorName: "秘塔",
      source: "t",
    });

    const unified = sumPricesByUnit([
      { vendorKey: "metaso", price: creditsWithUsd(10, 0.1, "2026-12-14") },
      { vendorKey: "metaso", price: creditsWithUsd(20, 0.2, "2026-12-14") },
    ]);
    expect(unified.subtotals).toHaveLength(1);
    expect(unified.subtotals[0]).toMatchObject({
      bucket: "credits:metaso",
      unit: "credits",
      credits: 30,
      usdConversionAsOf: "2026-12-14",
      vendorKey: "metaso",
      vendorName: "秘塔",
    });
    expect(unified.subtotals[0]!.usd).toBeCloseTo(0.3);

    // 首项无换算（current === null）、次项有换算 -> 整桶不给换算
    const nullThenConverted = sumPricesByUnit([
      { vendorKey: "metaso", price: credits(10, "秘塔") },
      { vendorKey: "metaso", price: creditsWithUsd(20, 0.2, "2026-12-14") },
    ]);
    expect(nullThenConverted.subtotals[0]).not.toHaveProperty("usd");

    // 前两项因不同日期变成 mixed 后，第 3 项即使带换算也必须维持 mixed 不得覆盖回来
    const mixedSticky = sumPricesByUnit([
      { vendorKey: "apimart", price: usdWithCredits(0.1, 1, "2026-11-01") },
      { vendorKey: "apimart", price: usdWithCredits(0.2, 2, "2026-12-01") },
      { vendorKey: "apimart", price: usdWithCredits(0.3, 3, "2026-12-01") },
    ]);
    expect(mixedSticky.subtotals[0]).not.toHaveProperty("credits");
  });

  it("下限口径照加，但记下「含下限」", () => {
    const totals = sumPricesByUnit([
      { vendorKey: "apimart", price: usd(0.1, { kind: "lower-bound" }) },
      { vendorKey: "apimart", price: usd(0.2) },
    ]);
    expect(totals.includesLowerBound).toBe(true);
    expect(totals.subtotals[0]!.usd).toBeCloseTo(0.3);
  });

  it("全估不出：没有任何桶，没有一个被编出来的 0", () => {
    expect(sumPricesByUnit([{ vendorKey: "apimart", price: unknown }])).toEqual({ subtotals: [], unknownCount: 1, includesLowerBound: false, itemCount: 1 });
  });

  it("类型上没有跨单位的总数可读", () => {
    const totals: PriceTotals = sumPricesByUnit([]);
    // @ts-expect-error 合计没有标量总数这个字段：两种单位加成一个数在类型上写不出来。
    void totals.total;
    // @ts-expect-error 同上：也没有 amount。
    void totals.amount;
    expect(totals.subtotals).toEqual([]);
  });
});
