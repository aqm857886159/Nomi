import { describe, expect, it } from "vitest";
import recorded from "../../tests/fixtures/apimart/media-pricing-api.json";
import priceSnapshot from "./priceSnapshot.json";
import { normalizeApimartModel } from "./priceSnapshotNormalize";

// 录下来的真实价目响应（4 个模型）→ 我们自己的归一行。原始响应不入仓。
const row = (id: keyof typeof recorded.models) => normalizeApimartModel(id, recorded.models[id], recorded.list);

describe("normalizeApimartModel", () => {
  it("Seedance 2.5: per-second tiers, input tier noted, image reference keeps the tier (doc-verified), 4K settled by tokens", () => {
    // 形状取自 2026-12-14 的真实响应：按秒计费 + token* 档位表 + 每秒单价（含 -input 档）。
    const detail = { success: true, data: { model_name: "seedance-2.5", membership: { category: "video" }, billing_type: "per_second",
      billing_tiers: { token: 12.5 }, resolution_enabled: true,
      resolution_paid_prices: { "480P": 0.09608, "720P": 0.216, "1080P": 0.5346, "4K": 0.86088, "720P-input": 0.13 } } };
    expect(normalizeApimartModel("seedance-2.5", detail, null))
      .toMatchObject({ billing: "per-unit", category: "video", hasInputTier: true, imageRefKeepsTier: true, tokenSettledTiers: ["4k"] });
  });
  it("a tiered video model that is not doc-verified stays tiered (never guessed into a per-second price)", () => {
    const source = recorded.models["doubao-seedance-2.5"];
    const detail = { ...source, data: { ...source.data, model_name: "some-other-tiered-video" } };
    expect(normalizeApimartModel("some-other-tiered-video", detail, recorded.list)).toMatchObject({ billing: "tiered" });
  });
  it("token-billed image models and the token-formula size/quality model keep their own kinds", () => {
    expect(row("gemini-nano-banana-2.1")).toMatchObject({ billing: "token" });
    expect(row("gpt-image-2.6-flare")).toMatchObject({ billing: "size-quality", rateBySizeQuality: expect.any(Object) });
  });
  it("a per-image model needs the list to say usd_per_image, else no row (the price owner then says not-listed)", () => {
    expect(row("gpt-image-2")).toMatchObject({ billing: "per-unit", category: "image", unitRates: expect.any(Object) });
    expect(normalizeApimartModel("gpt-image-2", recorded.models["gpt-image-2"], null)).toBeNull();
  });
  it("GPT Image 2 keeps the no-size edit rule independently of the API input fee", () => {
    expect(row("gpt-image-2")).toEqual(priceSnapshot.vendors.apimart.models["gpt-image-2"]);
    expect(row("gpt-image-2")).toMatchObject({
      billing: "per-unit", inputImageRate: 0, editWithoutSizeUsesMinTier: true, unitRates: { "1k": 0.0085, "2k": 0.015, "4k": 0.022 },
    });
    const source = recorded.models["gpt-image-2"];
    const withRate = (rate: unknown) => normalizeApimartModel("gpt-image-2",
      { ...source, data: { ...source.data, input_image_paid_price: rate } }, recorded.list);
    expect(withRate(0.004)).toMatchObject({ inputImageRate: 0.004, editWithoutSizeUsesMinTier: true });
    expect(withRate(null)).not.toHaveProperty("inputImageRate");
    expect(withRate(-1)).not.toHaveProperty("inputImageRate");
  });
  it("an unverified per-image model does not inherit free image inputs", () => {
    const id = "flux-3-image-klein";
    const list = { success: true, data: { models: { image: [{ id, specification: "image", fixed_prices: { unit: "usd_per_image" } }] } } };
    const detail = { success: true, data: { model_name: id, membership: { category: "image" }, paid_price: 0.009 } };
    const unverified = normalizeApimartModel(id, detail, list);
    expect(unverified).toMatchObject({ billing: "per-unit" });
    expect(unverified).not.toHaveProperty("inputImageRate");
    expect(unverified).not.toHaveProperty("editWithoutSizeUsesMinTier");
  });
  it("uses paid output tiers, flattens audio matrices and excludes token and input tariffs", () => {
    const data = { model_name: "v", membership: { category: "video" }, billing_type: "per_second",
      billing_tiers: { token: 8 }, default_spec: "720P", paid_price: 2,
      resolution_paid_prices: { "480P": 0.2, "720P": 0.4, "480P-input": 0.1 },
      billing_tier_paid_prices: { token: 7, "token-input": 3, pro: 1, broken: "4" },
      billing_matrix_paid_prices: { "720P": { video: 0.4, audio: 0.6 }, "4K": { video: 1, audio: 2 } } };
    expect(normalizeApimartModel("v", { success: true, data }, null)).toEqual({
      billing: "tiered", category: "video", roughEstimate: { basis: "official-tier", defaultTier: "720p",
        unitRates: { "480p": 0.2, "720p": 0.4, pro: 1, "720p-audio": 0.6, "4k": 1, "4k-audio": 2 } },
    });
  });
  it("keeps token precharges distinct from per-second rates and never uses a token price as a media price", () => {
    const normalize = (extra: Record<string, unknown>) => normalizeApimartModel("x", { success: true,
      data: { model_name: "x", membership: { category: "image" }, billing_type: "tiered_token", token_price: { output: 12 }, ...extra } }, null);
    expect(normalize({})).toEqual({ billing: "token", category: "image" });
    expect(normalize({ precharge_prices: { resolution_prices: { "2K": 0.2 } } })).toMatchObject({
      roughEstimate: { basis: "official-token", unitRates: { "2k": 0.2 }, defaultTier: "2k" },
    });
    expect(normalize({ paid_price: 0.5, precharge_prices: { model_price: 1 } })).toMatchObject({
      roughEstimate: { unitRates: { "*": 0.5 }, defaultTier: "*" },
    });
    expect(normalize({ membership: { category: "video" }, precharge_billing_type: "fixed", model_price: 0.1 })).toMatchObject({
      roughEstimate: { unitRates: { "*": 0.1 }, defaultTier: "*", perCall: true },
    });
  });
  it("refresh preserves a medium square reference when automatic size has no rate", () => {
    expect(row("gpt-image-2.6-flare")).toMatchObject({ defaultSizeKey: "1:1", defaultQuality: "medium" });
  });
  it("garbage in → no row, no throw", () => {
    expect(normalizeApimartModel("x", null, null)).toBeNull();
    expect(normalizeApimartModel("x", { success: true, data: {} }, null)).toBeNull();
  });
});
