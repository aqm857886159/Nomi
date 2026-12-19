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
  it("Seedance 2.6: per-second tiers quoted as the reservation (all tiers settle by tokens, per-second = token rate × 16:9 frame), web_search unquotable", () => {
    // 形状取自 2026-12-20 的真实响应（api.apimart.ai/api/pricing/model?model=seedance-2-6）。
    const detail = { success: true, data: { model_name: "seedance-2-6", canonical_model_name: "doubao-seedance-2-6", membership: { category: "video" },
      billing_type: "per_second", resolution_enabled: true,
      billing_tiers: { token: 11.7, "token-1080P": 12.8, "token-1080P-input": 7.7, "token-4K": 5.2, "token-4K-input": 3.2, "token-input": 7 },
      resolution_paid_prices: { "720P": 0.25272, "1080P": 0.62208, "4K": 1.01088, "1080P-input": 0.37424, "4K-input": 0.62208, "720P-input": 0.1512 } } };
    const normalized = normalizeApimartModel("seedance-2-6", detail, null);
    expect(normalized).toEqual({ billing: "per-unit", category: "video", unitRates: { "720p": 0.25272, "1080p": 0.62208, "4k": 1.01088 },
      hasInputTier: true, imageRefKeepsTier: true, tokenSettledTiers: [], unquotableFlags: ["web_search"] });
    // 每秒价 = token 单价 × 16:9 标准画幅每秒 token 数（宽 × 高 × 24 帧 / 1024）：约数等于预扣额，也等于标准画幅的结算额。
    const tokensPerSecond = (w: number, h: number) => (w * h * 24) / 1024;
    expect(tokensPerSecond(1280, 720) * 11.7e-6).toBeCloseTo(0.25272, 8);
    expect(tokensPerSecond(1920, 1080) * 12.8e-6).toBeCloseTo(0.62208, 8);
    expect(tokensPerSecond(3840, 2160) * 5.2e-6).toBeCloseTo(1.01088, 8);
    // 入仓快照行 = 归一结果（只多一个单行取价日期）。
    const { quoteSource, ...committed } = priceSnapshot.vendors.apimart.models["seedance-2-6"] as Record<string, unknown>;
    expect(quoteSource).toMatchObject({ asOf: "2026-12-20" });
    expect(committed).toEqual(normalized);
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
  it("garbage in → no row, no throw", () => {
    expect(normalizeApimartModel("x", null, null)).toBeNull();
    expect(normalizeApimartModel("x", { success: true, data: {} }, null)).toBeNull();
  });
});
