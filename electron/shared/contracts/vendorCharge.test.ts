import { describe, expect, it } from "vitest";
import priceSnapshot from "../../catalog/priceSnapshot.json";
import { CREDITS_PER_USD, shownPriceOf, spentOf } from "./vendorCharge";
import type { VendorPriceQuote, VendorPriceRough } from "./vendorPricePreview";

const listed = { kind: "estimate", origin: "snapshot", source: "t", asOf: "2026-12-01", unit: "usd", usd: 0.3 } as const satisfies VendorPriceQuote;

describe("花了多少", () => {
  it("真扣的在前，点头时的价在后，都没有就是没有；真扣是 0 也是真扣", () => {
    const cost = { amount: 0.3, currency: "usd", unit: "estimate" } as const;
    expect(spentOf("apimart", { settledCredits: 2, provenance: { cost } })).toMatchObject({ actual: true, price: { usd: 0.2, credits: 2 } });
    expect(spentOf("apimart", { settledCredits: 0, provenance: { cost } })).toMatchObject({ actual: true, price: { usd: 0, credits: 0 } });
    expect(spentOf("apimart", { provenance: { cost: { ...cost, unit: "actual" } } })).toMatchObject({ actual: true, price: { usd: 0.3, credits: 3 } });
    expect(spentOf("apimart", { provenance: { cost } })).toMatchObject({ actual: false, price: { kind: "estimate", usd: 0.3, credits: 3 } });
    expect(spentOf("apimart", { priceAtLeast: true, provenance: { cost } })).toMatchObject({ price: { kind: "lower-bound" } });
    expect(spentOf("apimart", { provenance: { cost: { ...cost, amount: 0 } } })).toMatchObject({ actual: false, price: { kind: "local" } });
    expect(spentOf("apimart", {})).toBeNull();
  });

  it("没有换算的家，回什么单位就是什么单位", () => {
    expect(spentOf("other", { settledCredits: 5 })?.price).toMatchObject({ unit: "credits", credits: 5 });
    expect(spentOf("other", { settledCredits: 5 })?.price).not.toHaveProperty("usd");
  });

  it("记的就是键上印的那个数：约数、至少、粗估都记；估不出的没有", () => {
    const rough = { ...listed, kind: "rough", mediaKind: "video", basis: "official-token", sourceReason: "token" } as VendorPriceRough;
    expect([listed, { ...listed, kind: "lower-bound" as const }, rough].map(shownPriceOf))
      .toEqual([{ amount: 0.3, currency: "usd" }, { amount: 0.3, currency: "usd", atLeast: true }, { amount: 0.3, currency: "usd" }]);
    expect(shownPriceOf({ kind: "local", origin: "local", source: "t", unit: "usd", usd: 0 })).toEqual({ amount: 0, currency: "usd" });
    expect([shownPriceOf(null), shownPriceOf({ kind: "unknown", reason: "token", asOf: "2026-12-01" })]).toEqual([undefined, undefined]);
  });

  it("价目快照里的换算就是这里的那一份", () => {
    const inSnapshot = Object.entries(priceSnapshot.vendors).flatMap(([key, vendor]) => "creditsPerUsd" in vendor ? [[key, vendor.creditsPerUsd]] : []);
    expect(Object.fromEntries(inSnapshot)).toEqual(CREDITS_PER_USD);
  });
});
