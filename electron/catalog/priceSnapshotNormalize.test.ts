import { describe, expect, it } from "vitest";
import recorded from "../../tests/fixtures/apimart/media-pricing-api.json";
import seedAudio from "../../tests/fixtures/apimart/seed-audio-1-5-pricing.json";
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
    expect(row("gpt-image-2.6-flare")).toMatchObject({ billing: "size-quality" });
  });
  it("a per-image model needs the list to say usd_per_image, else no row (the price owner then says not-listed)", () => {
    expect(row("gpt-image-2")).toMatchObject({ billing: "per-unit", category: "image" });
    expect(normalizeApimartModel("gpt-image-2", recorded.models["gpt-image-2"], null)).toBeNull();
  });
  it("Seed Audio 1.5 keeps the published per-minute tiers instead of collapsing to tiered", () => {
    expect(normalizeApimartModel("seed-audio-1.5", seedAudio, null)).toEqual({
      billing: "per-minute", category: "audio",
      usdPerMinute: { text: 0.15, reference: 0.15, "reference-video": 0.9, separate: 0.05, dubbing: 0.6 },
    });
  });
  it("garbage in → no row, no throw", () => {
    expect(normalizeApimartModel("x", null, null)).toBeNull();
    expect(normalizeApimartModel("x", { success: true, data: {} }, null)).toBeNull();
  });
});
