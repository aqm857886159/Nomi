import { describe, expect, it } from "vitest";
import recorded from "../../tests/fixtures/apimart/media-pricing-api.json";
import seedAudio from "../../tests/fixtures/apimart/seed-audio-1-5-pricing.json";
import priceSnapshot from "./priceSnapshot.json";
import { normalizeApimartModel } from "./priceSnapshotNormalize";
import { parsePriceSnapshot } from "./priceSnapshotShape";

// 录下来的真实价目响应（4 个模型）→ 我们自己的归一行。原始响应不入仓。
const row = (id: keyof typeof recorded.models) => normalizeApimartModel(id, recorded.models[id], recorded.list);

describe("normalizeApimartModel", () => {
  it.each(["magi-2", "magi-2.5"] as const)("retains the verified source tariff on refresh for %s", model_name => {
    const data = { model_name, membership: { category: "video" }, billing_type: "per_second", paid_price: 0.08 };
    expect(normalizeApimartModel(model_name, { success: true, data }, null)).toEqual(priceSnapshot.vendors.apimart.models[model_name]);
  });
  it("keeps resolution-duration prices per call and prefers the published default", () => {
    const model_name = "Omni-Flash-Ext";
    const normalize = (default_spec: string, resolution_duration_paid_prices: Record<string, number>) =>
      normalizeApimartModel(model_name, { success: true, data: {
        model_name, membership: { category: "video" }, billing_type: "resolution_duration",
        default_spec, paid_price: 0.3, resolution_duration_paid_prices,
      } }, null);
    expect(normalize("720P-6S", { "360P-4s": 0.15, "720P-6s": 0.3, "1080P-8s": 0.35, "4K-10s": 0.9, "720P-4s": 0 }))
      .toEqual({ billing: "tiered", category: "video", roughEstimate: {
        basis: "official-tier", defaultTier: "720p-6s", perCall: true,
        unitRates: { "360p-4s": 0.15, "720p-6s": 0.3, "1080p-8s": 0.35, "4k-10s": 0.9 },
      } });
    expect(normalize("missing", { "4K-4s": 0.1, "720P-8s": 0.35, "720P-4s": 0.25, "1080P-4s": 0.25 }))
      .toHaveProperty("roughEstimate.defaultTier", "720p-4s");
    expect(normalize("missing", { "720P-6s": -1, "4K-4s": 0.75 })).toBeNull();
  });
  it("keeps fixed-length videos on their per-second rate table", () => {
    const model_name = "veo3.1-fast";
    const result = normalizeApimartModel(model_name, { success: true, data: {
      model_name, membership: { category: "video" }, billing_type: "per_second", default_spec: "720P", duration_options: [8],
      resolution_paid_prices: { "720P": 0.075, "1080P": 0.09375, "4K": 0.225 },
    } }, null);
    expect(result).toMatchObject({ billing: "per-unit", unitRates: { "720p": 0.075, "1080p": 0.09375, "4k": 0.225 } });
    expect(result).toEqual(priceSnapshot.vendors.apimart.models[model_name]);
  });
  it("normalizes happywan-prime with its documented 1080p default tier and 4k-hdr billing tier", () => {
    const result = normalizeApimartModel("happywan-prime", { success: true, data: {
      model_name: "happywan-prime", membership: { category: "video" }, billing_type: "per_second",
      default_spec: "default", paid_price: 0.2571432,
      billing_tiers: { "4K-HDR": 0.558823, "4K-HDR-input": 0.291176 },
      billing_tier_paid_prices: { "4K-HDR": 0.5588232, "4K-HDR-input": 0.2911768 },
      resolution_enabled: true,
      resolution_paid_prices: { "480P": 0.0642856, "720P": 0.1285712, "1080P": 0.2571432, "4K": 0.4852944, "1080P-input": 0.1542856 },
    } }, null);
    expect(result).toEqual(priceSnapshot.vendors.apimart.models["happywan-prime"]);
    expect(result).toMatchObject({ billing: "tiered", roughEstimate: { defaultTier: "1080p", unitRates: { "1080p": 0.2571432, "4k-hdr": 0.5588232 } } });
  });
  it("Seedance 2.5: per-second tiers, input tier retained, image reference keeps the tier (doc-verified), 4K settled by tokens", () => {
    // 形状取自 2026-12-14 的真实响应：按秒计费 + token* 档位表 + 每秒单价（含 -input 档）。
    const detail = { success: true, data: { model_name: "seedance-2.5", membership: { category: "video" }, billing_type: "per_second",
      billing_tiers: { token: 12.5 }, resolution_enabled: true,
      resolution_paid_prices: { "480P": 0.09608, "720P": 0.216, "1080P": 0.5346, "4K": 0.86088, "480P-input": 0.0576, "720P-input": 0.1296, "1080P-input": 0.3192, "4K-input": 0.52768 } } };
    expect(normalizeApimartModel("seedance-2.5", detail, null))
      .toMatchObject({ billing: "per-unit", category: "video", hasInputTier: true, imageRefKeepsTier: true, tokenSettledTiers: ["4k"],
        inputVideoUnitRates: { "480p": 0.0576, "720p": 0.1296, "1080p": 0.3192, "4k": 0.52768 },
        inputVideoBilling: { formula: "sum", rounding: "none", maxInputSeconds: 30, source: { checkedAt: "2027-01-02" } } });
  });
  it.each([
    ["kling-v4", "at-least-output", "ceil"],
    ["kling-v4-flash", "at-least-output", "ceil"],
    ["apimart-zoe", "at-least-two-thirds-output", "floor"],
  ] as const)("emits verified inputVideoBilling on refresh for %s and leaves unverified models without it", (model_name, formula, rounding) => {
    const data = { model_name, membership: { category: "video" }, billing_type: "per_second", resolution_enabled: true,
      resolution_paid_prices: { "720P": 0.2, "720P-input": 0.1 } };
    expect(normalizeApimartModel(model_name, { success: true, data }, null))
      .toMatchObject({ inputVideoBilling: { formula, rounding, source: { checkedAt: "2027-01-02" } } });
    const unverified = normalizeApimartModel("seedance-2.0", { success: true, data: { ...data, model_name: "seedance-2.0" } }, null);
    expect(unverified).not.toHaveProperty("inputVideoBilling");
  });
  it("Seedance 2.0 Mini: only uploaded videos have their own tier, so an image reference is quoted as a floor (doc-verified)", () => {
    const row = priceSnapshot.vendors.apimart.models["seedance-2.0-mini"];
    expect(row).toMatchObject({ billing: "per-unit", category: "video", hasInputTier: true, imageRefKeepsTier: true });
    expect(row.unitRates).toMatchObject({ "480p": 0.0181512, "720p": 0.0390344 });
    const detail = { success: true, data: { model_name: "seedance-2.0-mini", membership: { category: "video" }, billing_type: "per_second", resolution_enabled: true,
      resolution_paid_prices: { "480P": 0.0181512, "720P": 0.0390344, "480P-input": 0.011, "720P-input": 0.0236 } } };
    expect(normalizeApimartModel("seedance-2.0-mini", detail, null)).toMatchObject({ billing: "per-unit", hasInputTier: true, imageRefKeepsTier: true });
  });
  it("Seedance 2.6: per-second tiers quoted as the reservation (all tiers settle by tokens, per-second = token rate × 16:9 frame), web_search unquotable", () => {
    // 形状取自 2026-12-20 的真实响应（api.apimart.ai/api/pricing/model?model=seedance-2-6）。
    const detail = { success: true, data: { model_name: "seedance-2-6", canonical_model_name: "doubao-seedance-2-6", membership: { category: "video" },
      billing_type: "per_second", default_spec: "720P", resolution_enabled: true,
      billing_tiers: { token: 11.7, "token-1080P": 12.8, "token-1080P-input": 7.7, "token-4K": 5.2, "token-4K-input": 3.2, "token-input": 7 },
      resolution_paid_prices: { "720P": 0.25272, "1080P": 0.62208, "4K": 1.01088, "1080P-input": 0.37424, "4K-input": 0.62208, "720P-input": 0.1512 } } };
    const normalized = normalizeApimartModel("seedance-2-6", detail, null);
    expect(normalized).toEqual({ billing: "per-unit", category: "video", unitRates: { "720p": 0.25272, "1080p": 0.62208, "4k": 1.01088 },
      hasInputTier: true, inputVideoUnitRates: { "720p": 0.1512, "1080p": 0.37424, "4k": 0.62208 }, imageRefKeepsTier: true, tokenSettledTiers: [], defaultResolution: "720p", unquotableFlags: ["web_search"] });
    // 每秒价 = token 单价 × 16:9 标准画幅每秒 token 数（宽 × 高 × 24 帧 / 1024）：约数等于预扣额，也等于标准画幅的结算额。
    const tokensPerSecond = (w: number, h: number) => (w * h * 24) / 1024;
    expect(tokensPerSecond(1280, 720) * 11.7e-6).toBeCloseTo(0.25272, 8);
    expect(tokensPerSecond(1920, 1080) * 12.8e-6).toBeCloseTo(0.62208, 8);
    expect(tokensPerSecond(3840, 2160) * 5.2e-6).toBeCloseTo(1.01088, 8);
    // 入仓快照行 = 归一结果（2026-12-25 全量刷新后并入顶层 apimart.asOf，不再留单行 quoteSource）。
    expect(priceSnapshot.vendors.apimart.models["seedance-2-6"]).toEqual(normalized);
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
  it("Seed Audio 1.5 keeps the published per-minute tiers instead of collapsing to tiered", () => {
    expect(normalizeApimartModel("seed-audio-1.5", seedAudio, null)).toEqual({
      billing: "per-minute", category: "audio",
      usdPerMinute: { text: 0.15, reference: 0.15, "reference-video": 0.9, separate: 0.05, dubbing: 0.6 },
    });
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
    const id = "unverified-image";
    const list = { success: true, data: { models: { image: [{ id, specification: "image", fixed_prices: { unit: "usd_per_image" } }] } } };
    const detail = { success: true, data: { model_name: id, membership: { category: "image" }, paid_price: 0.009 } };
    const unverified = normalizeApimartModel(id, detail, list);
    expect(unverified).toMatchObject({ billing: "per-unit" });
    expect(unverified).not.toHaveProperty("inputImageRate");
    expect(unverified).not.toHaveProperty("inputImagePricing");
    expect(unverified).not.toHaveProperty("editWithoutSizeUsesMinTier");
  });
  it.each([
    ["gemini-3-pro-image-preview", "image", 0.02, { "4K": 0.03 }],
    ["MiniMax-Hailuo-2.3", "video", 0.0488, { "1080P": 0.072 }],
    ["MiniMax-Hailuo-2.3-Fast", "video", 0.0248, { "1080P": 0.0424 }],
  ] as const)("retains the verified base rate alongside the upgrade for %s on refresh", (id, category, paid_price, resolution_paid_prices) => {
    const list = { success: true, data: { models: { image: [{ id, specification: "image", fixed_prices: { unit: "usd_per_image" } }] } } };
    const data = { model_name: id, membership: { category }, default_spec: "default", default_spec_source: "unit_price",
      billing_type: category === "video" ? "per_second" : "per_image", paid_price, resolution_paid_prices };
    const row = normalizeApimartModel(id, { success: true, data }, list);
    const { unitRates } = priceSnapshot.vendors.apimart.models[id];
    expect(row).toMatchObject({ billing: "per-unit", unitRates });
    expect(row).not.toHaveProperty("unitRates.8k");
  });
  it("withdraws the free-reference rule if the supplier starts charging for inputs", () => {
    const model_name = "viduq4-preview";
    const data = { model_name, membership: { category: "video" }, billing_type: "per_second", paid_price: 0.0912 };
    const normalize = (input_image_paid_price?: number) =>
      normalizeApimartModel(model_name, { success: true, data: { ...data, input_image_paid_price } }, null);
    expect(normalize()).toHaveProperty("inputImagePricing.ratePerExtra", 0);
    expect(normalize(0.01)).not.toHaveProperty("inputImagePricing");
  });
  it("uses paid output tiers, flattens audio matrices and excludes token and input tariffs", () => {
    const data = { model_name: "v", membership: { category: "video" }, billing_type: "per_second",
      billing_tiers: { token: 8 }, default_spec: "720P", paid_price: 2,
      resolution_paid_prices: { "480P": 0.2, "720P": 0.4, "480P-input": 0.1 },
      billing_tier_paid_prices: { token: 7, "token-input": 3, pro: 1, broken: "4" },
      billing_matrix_paid_prices: { "720P": { video: 0.4, audio: 0.6 }, "4K": { video: 1, audio: 2 } } };
    expect(normalizeApimartModel("v", { success: true, data }, null)).toEqual({
      billing: "tiered", category: "video", roughEstimate: { basis: "official-tier", defaultTier: "720p",
        unitRates: { "480p": 0.2, "720p": 0.4, std: 2, pro: 1, "720p-audio": 0.6, "4k": 1, "4k-audio": 2 } },
    });
  });
  it("uses the paid base for mode tiers, without overwriting an explicit std or adding it to resolution tiers", () => {
    const normalize = (tiers: Record<string, number>, paid = 0.0672) => normalizeApimartModel("kling-v3", { success: true,
      data: { model_name: "kling-v3", membership: { category: "video" }, billing_tiers: { pro: 0.112 },
        billing_tier_paid_prices: tiers, paid_price: paid } }, null);
    const tiers = { "4k": 0.42856, "4k-sound": 0.42856, pro: 0.0896, "pro-sound": 0.1344, sound: 0.1008 };
    const kling = normalize(tiers);
    expect(kling).toMatchObject({ roughEstimate: { defaultTier: "std", unitRates: { std: 0.0672 } } });
    expect(kling).toEqual(priceSnapshot.vendors.apimart.models["kling-v3"]);
    expect(normalize({ ...tiers, STD: 0.05 })).toHaveProperty("roughEstimate.unitRates.std", 0.05);
    expect(normalize(tiers, 0)).toHaveProperty("roughEstimate.defaultTier", "pro");
    expect(normalize({ "4K": 0.01, "1080P": 0.4, "360P": 0.1 })).toHaveProperty("roughEstimate.defaultTier", "360p");
    expect(normalize({ "360P": 0.1, "1080P": 0.1 })).toHaveProperty("roughEstimate.defaultTier", "1080p");
    expect(normalize({ "720P-audio": 0.05 })).not.toHaveProperty("roughEstimate.unitRates.std");
  });
  it.each([
    ["gpt-image-2-official", 0.16872, { "16:9": 0.00304, "1:1": 0.00488 }, "1:1"],
    ["minimax-h3-image", 0.08, { "1K": 0.024, "2K": 0.024, "4K": 0.08 }, "1k"],
    ["minimax-h3-image-highspeed", 0.152, { "1K": 0.04, "2K": 0.04, "4K": 0.152 }, "1k"],
    ["gemini-3-pro-image-preview-official", 0.1072, { "4K": 0.192 }, "default"],
  ] as const)("prefers the base output of %s over a blanket precharge", (id, paid_price, resolution_paid_prices, defaultTier) => {
    const result = normalizeApimartModel(id, { success: true, data: { model_name: id, membership: { category: "image" },
      billing_type: "tiered_token", default_spec: "default", paid_price, resolution_paid_prices } }, null);
    expect(result).toHaveProperty("roughEstimate.defaultTier", defaultTier);
    expect(result).not.toHaveProperty("roughEstimate.unitRates.*");
  });
  it("matches the default tiers and rates of all 17 token and 16 tiered rows", () => {
    const rows = parsePriceSnapshot(priceSnapshot).vendors.apimart!.models;
    const defaults: Record<string, [string, number]> = {};
    const counts = { token: 0, tiered: 0 };
    for (const [id, model] of Object.entries(rows)) {
      if (model.billing !== "token" && model.billing !== "tiered") continue;
      counts[model.billing]++;
      const { defaultTier, unitRates, perCall } = model.roughEstimate!;
      expect(defaultTier, id).not.toBe("4k");
      if (Object.keys(unitRates).length > 1) expect(unitRates, id).not.toHaveProperty("*");
      expect(perCall === true, id).toBe(id === "MiniMax-H3-Context-IR" || id === "Omni-Flash-Ext");
      defaults[id] = [defaultTier, unitRates[defaultTier]!];
    }
    expect(counts).toEqual({ token: 17, tiered: 16 });
    expect(defaults).toEqual({
      "MiniMax-H3-Context-IR": ["*", 0.1],
      "Omni-Flash-Ext": ["720p-6s", 0.3],
      "gemini-2.5-flash-image-preview-official": ["*", 0.0312],
      "gemini-3-pro-image-preview-official": ["default", 0.1072],
      "gemini-3.1-flash-image-preview-official": ["1k", 0.0536],
      "gemini-3.1-flash-lite-image": ["*", 0.032],
      "gemini-nano-banana-2.1": ["1k", 0.02688],
      "gemini-nano-banana-3": ["1k", 0.02688],
      "gemini-omni-1.1-flash": ["720p", 0.088],
      "gemini-omni-1.2-flash": ["720p", 0.06],
      "gemini-omni-flash-preview": ["720p", 0.088],
      "gpt-image-2-official": ["1:1", 0.00488],
      "happywan-prime": ["1080p", 0.2571432],
      "kling-v2-6": ["std", 0.0368],
      "kling-v2-6-motion-control": ["std", 0.05712],
      "kling-v3": ["std", 0.0672],
      "kling-v3-motion-control": ["std", 0.10288],
      "kling-v3-omni": ["std", 0.0672],
      "kling-video-o1": ["std", 0.0672],
      "mai-image-2.6": ["1k", 0.032],
      "mai-image-2.6-flash": ["1k", 0.016],
      "mai-image-2.7": ["1k", 0.028],
      "mai-image-2.7-flash": ["1k", 0.0088],
      "minimax-h3-image": ["1k", 0.024],
      "minimax-h3-image-highspeed": ["1k", 0.04],
      "pixverse-v6": ["540p", 0.024],
      "pixverse-v6-max": ["540p", 0.032],
      "pixverse-v7": ["720p", 0.0568],
      "seedance-2-5-flash": ["720p", 0.14192],
      "seedance-2-6-flash": ["720p", 0.081216],
      "veo3.1-fast-official": ["720p", 0.064],
      "veo3.1-quality-official": ["720p", 0.16],
      "wan2.6-i2v-flash": ["720p", 0.0168],
    });
  });
  it("keeps token precharges distinct from per-second rates and never uses a token price as a media price", () => {
    const normalize = (extra: Record<string, unknown>) => normalizeApimartModel("x", { success: true,
      data: { model_name: "x", membership: { category: "image" }, billing_type: "tiered_token", token_price: { output: 12 }, ...extra } }, null);
    expect(normalize({})).toEqual({ billing: "token", category: "image" });
    expect(normalize({ paid_price: 0.5, precharge_prices: { resolution_prices: { "2K": 0.2 } } })).toMatchObject({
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
