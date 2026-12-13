import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { configureVendorBaseFallback, resetVendorBaseFallbackForTests } from "../../vendor/vendorBaseFallback";
import { appFetch } from "../../appFetch";
import { readCatalog } from "../../catalog/catalogStore";
import {
  buildAuthenticatedPriceSearchParams,
  publicPriceFor,
  publicPriceGap,
  readPublicPriceListing,
  readVendorPricePreview,
} from "./vendorPricePreview";
import recorded from "../../../tests/fixtures/apimart/media-pricing-api.json";
import type { VendorPriceQuery, VendorPriceRequest } from "../../shared/contracts/vendorPricePreview";
import { applyBuiltinSeeds } from "../../catalog/seedBuiltins";
import { priceQueryFromRequest } from "./vendorPriceRequest";

vi.mock("../../appFetch", () => ({ appFetch: vi.fn() }));
vi.mock("../../catalog/catalogStore", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../catalog/catalogStore")>(), readCatalog: vi.fn(),
}));
vi.mock("../../catalog/secrets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../catalog/secrets")>();
  return {
    ...actual,
    decryptApiKeyRecord: vi.fn((rec) => (rec?.enabled && rec.enc === "safeStorage" ? rec.apiKey : actual.decryptApiKeyRecord(rec))),
  };
});
const q: VendorPriceQuery = { vendorKey: "apimart", kind: "video", modelId: "doubao-seedance-2.0-mini",
  referenceCount: 0, hasVideoInput: false, durationSec: 5, count: 1, resolution: "720p" };
const data = { model_name: q.modelId, membership: { category: "video" }, billing_type: "per_second", resolution_enabled: true,
  resolution_paid_prices: { "720P": 0.0390344, "720P-input": 0.02376 } };
const quote = (d: Record<string, unknown> = data, input = q, list: unknown = null) =>
  publicPriceFor(input, { success: true, data: d }, list, "official");

describe("read-only public media price", () => {
  it("prices the exact resolution and output duration, refusing an unproved base or a reference surcharge", () => {
    expect(quote()?.usd).toBeCloseTo(0.195172, 9);
    expect(quote()?.credits).toBeCloseTo(1.95172, 9);
    for (const patch of [{ modelId: "other" }, { count: 0 }, { durationSec: 0 }, { resolution: "4K" },
      { resolution: undefined }, { referenceCount: 1 }, { hasVideoInput: true }, { hasVideoInput: undefined }])
      expect(quote(data, { ...q, ...patch })).toBeNull();
    for (const patch of [{ billing_tiers: [{}] }, { precharge_billing_type: "token_formula" }, { billing_type: "per_call" }])
      expect(quote({ ...data, ...patch })).toBeNull();
  });
  it("requires a documented per-image unit and exact match, not a precharge or editable local price", () => {
    const img = { ...q, modelId: "gpt-image-2", kind: "image" as const, resolution: "2K", count: 2 };
    const imagePrice = { model_name: img.modelId, membership: { category: "image" }, resolution_enabled: true, resolution_paid_prices: { "2K": 0.015 } };
    const list = (unit: string) => ({ success: true, data: { models: { image: [
      { id: img.modelId, specification: "image", fixed_prices: { unit } }] } } });
    expect(quote(imagePrice, img)).toBeNull();
    expect(quote(imagePrice, img, list("usd_per_call"))).toBeNull();
    expect(quote(imagePrice, img, list("usd_per_image"))).toEqual({ usd: 0.03, credits: 0.3, source: "official" });
  });
  it("uses the published output estimate only for an explicit size and quality, never the automatic precharge ceiling", () => {
    const input: VendorPriceQuery = { ...q, kind: "image", modelId: "gpt-image-2.6-flare", size: "1:1", resolution: "1K", quality: "medium" };
    const d = { model_name: input.modelId, membership: { category: "image" }, billing_type: "tiered_token",
      precharge_billing_type: "size_quality_token_formula", pricing: { unit: "usd_per_million_tokens" },
      size_quality_paid_prices: { "1:1": { medium: 0.034776, auto: 0.168576 }, "1:1@2k": { medium: 0.035 } } };
    expect(quote(d, input)).toMatchObject({ usd: 0.034776, basis: "output-estimate" });
    expect(quote(d, { ...input, resolution: "2K" })?.usd).toBe(0.035);
    for (const change of [{ size: "auto" }, { quality: "auto" }, { size: undefined }, { resolution: "4K" }, { referenceCount: 1 }])
      expect(quote(d, { ...input, ...change })).toBeNull();
  });

  it("gives each model its own recorded APIMart rate, and names the listing's reason when there is no fixed rate", async () => {
    const reference = (modelId: string, kind: "image" | "video"): VendorPriceQuery => ({ vendorKey: "apimart", modelId, kind,
      resolution: kind === "video" ? "720p" : "1k", size: "1:1", quality: "medium", count: 1, durationSec: 1, referenceCount: 0, hasAudio: false, hasVideoInput: false });
    const rows = [["gpt-image-2.6-flare", "image"], ["gpt-image-2", "image"], ["gemini-nano-banana-2.1", "image"], ["doubao-seedance-2.5", "video"]] as const;
    const parsed = rows.map(([id, kind]) => {
      const detail = recorded.models[id];
      const quote = publicPriceFor(reference(id, kind), detail, kind === "image" ? recorded.list : null, "recorded");
      return [id, quote ? { credits: quote.credits, basis: quote.basis ?? null } : null, quote ? null : publicPriceGap(detail)] as const;
    });
    expect(parsed).toEqual([
      ["gpt-image-2.6-flare", { credits: expect.closeTo(0.34776, 9), basis: "output-estimate" }, null],
      ["gpt-image-2", { credits: expect.closeTo(0.085, 9), basis: null }, null],
      ["gemini-nano-banana-2.1", null, "token"],
      ["doubao-seedance-2.5", null, "tiered"],
    ]);
    expect(publicPriceGap({ success: false })).toBeNull();
    expect(publicPriceGap({ success: true, data: { billing_type: "per_second" } })).toBeNull();

    // The official fallback origin keeps this test's cached reads apart from the primary-origin tests below.
    vi.mocked(readCatalog).mockReturnValue({ vendors: [{ key: "apimart", baseUrlHint: "https://api.apib.ai/v1" }] } as ReturnType<typeof readCatalog>);
    vi.mocked(appFetch).mockReset().mockImplementation(async (input) => {
      const url = new URL(String(input));
      return Response.json(url.pathname.endsWith("/all") ? recorded.list : recorded.models[url.searchParams.get("model") as keyof typeof recorded.models]);
    });
    const listings = await Promise.all(rows.map(([id, kind]) => readPublicPriceListing(reference(id, kind))));
    expect(listings.map(l => [l.quote?.credits ?? null, l.gap])).toEqual(parsed.map(([, quote, gap]) => [quote?.credits ?? null, gap]));
    expect(await readVendorPricePreview(reference("gpt-image-2", "image"))).toEqual(listings[1].quote);
    vi.mocked(readCatalog).mockReturnValue({ vendors: [{ key: "apimart", baseUrlHint: "https://relay.example/v1" }] } as ReturnType<typeof readCatalog>);
    expect(await readPublicPriceListing(reference("gemini-nano-banana-2.1", "image"))).toEqual({ quote: null, gap: null });
    vi.mocked(appFetch).mockReset();
  });

  // 图层分离的预扣约价（设计卡 docs/plan/2026-11-26-layer-split.md ★9 第 8 条，D-1126-se-auto-tier）。
  // 数是 2026-11-26 从 APIMart 公开价目原样抄的字段（GET /api/pricing/model?model=seedream-5-5 与 /api/pricing/models/all）。
  // 反例：把档位表里 auto → 高档改成低档 → 第一条红；删掉「首张免费」那一项 → 第三条红；层数超过公开上限仍报价 → 第四条红。
  describe("layer split: layer cap × reservation tier price + input image fee", () => {
    const layerQuery: VendorPriceQuery = { vendorKey: "apimart", kind: "image", modelId: "seedream-5-5", size: "auto", count: 1,
      referenceCount: 1, hasVideoInput: false, layerSplit: { maxImages: 30 } };
    const detail55 = { model_name: "seedream-5-5", membership: { category: "image" }, resolution_enabled: true,
      resolution_paid_prices: { "1K": 0.016, "2K": 0.028, "1.5K": 0.016 }, paid_price: 0.028,
      layer_decomposition_max_images: 100, layer_decomposition_paid_prices: { "1K": 0.016, "2K": 0.028 },
      input_image_paid_price: 0.0064, input_image_first_free: false };
    const list55 = { success: true, data: { models: { image: [{ id: "seedream-5-5", specification: "image", fixed_prices: { unit: "usd_per_image" } }] } } };
    const layerQuote = (d: Record<string, unknown> = detail55, input = layerQuery, list: unknown = list55) => quote(d, input, list);

    it("auto and 2K reserve at the higher tier, 1K and 1.5K at the lower one", () => {
      expect(layerQuote()?.usd).toBeCloseTo(30 * 0.028 + 0.0064, 9);
      expect(layerQuote()?.credits).toBeCloseTo((30 * 0.028 + 0.0064) * 10, 9);
      expect(layerQuote(detail55, { ...layerQuery, size: "2K" })?.usd).toBeCloseTo(30 * 0.028 + 0.0064, 9);
      for (const size of ["1K", "1.5K"]) expect(layerQuote(detail55, { ...layerQuery, size })?.usd).toBeCloseTo(30 * 0.016 + 0.0064, 9);
      expect(layerQuote(detail55, { ...layerQuery, layerSplit: { maxImages: 8 } })?.usd).toBeCloseTo(8 * 0.028 + 0.0064, 9);
    });
    it("is marked as an upper bound (reserved at the layer limit, settled by actual layers) so the send key prints ≤", () => {
      expect(layerQuote()).toMatchObject({ basis: "upper-bound" });
    });
    it("a model whose first input image is free is not charged for it", () => {
      expect(layerQuote({ ...detail55, input_image_first_free: true })?.usd).toBeCloseTo(30 * 0.028, 9);
    });
    it("prints no number when anything it needs is missing or unproved", () => {
      for (const patch of [{ layerSplit: { maxImages: 101 } }, { layerSplit: { maxImages: 0 } }, { size: "4K" }, { referenceCount: 0 }, { referenceCount: 2 }, { count: 2 },
        { modelId: "doubao-seedream-5-0-pro" }])
        expect(layerQuote(detail55, { ...layerQuery, ...patch } as VendorPriceQuery), JSON.stringify(patch)).toBeNull();
      for (const patch of [{ layer_decomposition_paid_prices: { "1K": 0.016 } }, { input_image_paid_price: undefined }, { layer_decomposition_max_images: undefined },
        { billing_tiers: [{}] }, { membership: { category: "video" } }])
        expect(layerQuote({ ...detail55, ...patch }), JSON.stringify(patch)).toBeNull();
      expect(layerQuote(detail55, layerQuery, null)).toBeNull();
      expect(layerQuote(detail55, layerQuery, { success: true, data: { models: { image: [{ id: "seedream-5-5", specification: "image", fixed_prices: { unit: "usd_per_call" } }] } } })).toBeNull();
    });
    it("5.0 Pro prints no number: its page does not say which tier auto reserves at", () => {
      const pro = { ...detail55, model_name: "doubao-seedream-5-0-pro", layer_decomposition_max_images: 17, input_image_first_free: true };
      expect(layerQuote(pro, { ...layerQuery, modelId: "doubao-seedream-5-0-pro", layerSplit: { maxImages: 17 } })).toBeNull();
    });
  });

  it("sends only a public GET to the real configured service origin, shares simultaneous reads, and never quotes a relay as APIMart", async () => {
    const connection = (baseUrlHint: string) => vi.mocked(readCatalog).mockReturnValue({ vendors: [{ key: "apimart", baseUrlHint }] } as ReturnType<typeof readCatalog>);
    connection("https://api.apib.ai/v1");
    vi.mocked(appFetch).mockImplementation(async (input, init) => {
      expect(String(input)).toBe("https://api.apib.ai/api/pricing/model?model=doubao-seedance-2.0-mini");
      expect(init?.method).toBe("GET"); expect(init?.headers).toBeUndefined();
      return Response.json({ success: true, data });
    });
    const [a, b] = await Promise.all([readVendorPricePreview(q), readVendorPricePreview(q)]);
    expect(a?.usd).toBeCloseTo(0.195172, 9); expect(b).toEqual(a); expect(appFetch).toHaveBeenCalledTimes(1);
    connection("https://relay.example/v1");
    expect(await readVendorPricePreview(q)).toBeNull(); expect(appFetch).toHaveBeenCalledTimes(1);
  });

  it("retries a shared failed price read and retains the successful reply", async () => {
    const query = { ...q, modelId: "price-cache-retry" };
    vi.mocked(readCatalog).mockReturnValue({
      vendors: [{ key: "apimart", baseUrlHint: "https://api.apimart.ai/v1" }],
    } as ReturnType<typeof readCatalog>);
    const fetch = vi.mocked(appFetch).mockReset()
      .mockResolvedValueOnce(Response.json(null))
      .mockResolvedValueOnce(Response.json({ success: true, data: { ...data, model_name: query.modelId } }));
    const pair = () => Promise.all([readVendorPricePreview(query), readVendorPricePreview(query)]);
    expect(await pair()).toEqual([null, null]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [first, second] = await pair();
    expect(first?.usd).toBeCloseTo(0.195172, 9);
    expect(second).toEqual(first);
    expect(await readVendorPricePreview(query)).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each(["image", "video"] as const)("projects a real %s create mapping without dispatching it or forwarding credentials", async (kind) => {
    const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-11-09T00:00:00Z").state;
    const secret = "synthetic-price-test-key";
    catalog.apiKeysByVendor.apimart = { vendorKey: "apimart", apiKey: secret, enc: "plain", enabled: true, createdAt: "", updatedAt: "" };
    const request: VendorPriceRequest = { vendorKey: "apimart", request: {
      kind: kind === "image" ? "text_to_image" : "text_to_video", prompt: "local projection only",
      extras: kind === "image" ? {
        modelKey: "gpt-image-2.6-flare", archetype: { id: "gpt-image-2.6-flare", modeId: "t2i" },
        archetypeInput: { size: "1:1", resolution: "1K", quality: "medium", background: "auto" },
      } : {
        modelKey: "doubao-seedance-2.0", archetype: { id: "seedance-2-apimart", modeId: "t2v", variantId: "mini" },
        archetypeInput: { resolution: "720p", duration: 5, generate_audio: false },
      },
    } };
    const mapping = catalog.mappings.find(m => m.vendorKey === request.vendorKey && m.modelKey === request.request.extras?.modelKey && m.taskKind === request.request.kind)!;
    expect(mapping.create?.method).toBe("POST");
    mapping.create!.headers = { Authorization: `Bearer ${secret}` };
    mapping.create!.query = { api_key: secret };
    vi.mocked(readCatalog).mockReturnValue(catalog);
    vi.mocked(appFetch).mockClear();
    const nativeFetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected native transport"));
    try {
      const projected = priceQueryFromRequest(request, catalog);
      expect(projected).toMatchObject({ kind, count: 1, referenceCount: 0 });
      expect(projected).not.toHaveProperty("url");
      expect(projected).not.toHaveProperty("headers");
      expect(projected).not.toHaveProperty("body");
      expect(JSON.stringify(projected)).not.toContain(secret);
      expect(appFetch).not.toHaveBeenCalled();
      vi.mocked(appFetch).mockImplementation(async (input, init) => {
        const url = new URL(String(input));
        expect(url.origin).toBe("https://api.apimart.ai");
        expect(["/api/pricing/model", "/api/pricing/models/all"]).toContain(url.pathname);
        expect(init?.method).toBe("GET");
        expect(init?.headers).toBeUndefined();
        expect(init?.body).toBeUndefined();
        expect(init?.redirect).toBe("error");
        expect(JSON.stringify([input, init])).not.toContain(secret);
        expect([...url.searchParams.keys()]).toEqual(url.pathname.endsWith("/all") ? [] : ["model"]);
        return Response.json({ success: true, data: url.pathname.endsWith("/all")
          ? { models: { image: [{ id: projected!.modelId, specification: "image", fixed_prices: { unit: "usd_per_image" } }] } }
          : { model_name: projected!.modelId, membership: { category: kind }, billing_type: kind === "video" ? "per_second" : "per_image", paid_price: 0.01 } });
      });
      expect(await readVendorPricePreview(projected!)).not.toBeNull();
      expect(appFetch).toHaveBeenCalledTimes(kind === "image" ? 2 : 1);
      expect(nativeFetch).not.toHaveBeenCalled();
      const reads = vi.mocked(appFetch).mock.calls.length;
      mapping.create!.method = "GET";
      expect(priceQueryFromRequest(request, catalog)).toBeNull();
      mapping.create!.method = "POST";
      mapping.create!.path = "https://elsewhere.example/v1/images/generations";
      expect(priceQueryFromRequest(request, catalog)).toBeNull();
      expect(appFetch).toHaveBeenCalledTimes(reads);
    } finally {
      nativeFetch.mockRestore();
    }
  });

  it("caches authenticated /v1/pricing/model by key fingerprint + spec, falls back to public pricing on error, and never sends keys to relays", async () => {
    const spec: VendorPriceQuery = {
      vendorKey: "apimart",
      kind: "video",
      modelId: "doubao-seedance-2.5-discount-spec",
      referenceCount: 0,
      hasVideoInput: false,
      durationSec: 5,
      count: 1,
      resolution: "720p",
    };
    const makeCatalog = (baseUrlHint: string, apiKey?: string, enabled = true) => ({
      version: 3,
      vendors: [{ key: "apimart", name: "APIMart", baseUrlHint, authType: "bearer", authHeader: "Authorization", enabled: true }],
      models: [],
      mappings: [],
      apiKeysByVendor: apiKey
        ? { apimart: { vendorKey: "apimart", apiKey, enc: "safeStorage" as const, enabled, createdAt: "", updatedAt: "" } }
        : {},
    }) as unknown as ReturnType<typeof readCatalog>;

    vi.mocked(readCatalog).mockReturnValue(makeCatalog("https://api.apimart.ai", "sk-vip-member-1"));
    vi.mocked(appFetch).mockReset().mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/pricing/model") {
        return Response.json({ success: true, data: { ...data, model_name: spec.modelId } });
      }
      expect(url.pathname).toBe("/v1/pricing/model");
      expect(url.searchParams.get("model")).toBe(spec.modelId);
      expect(url.searchParams.get("resolution")).toBe("720P");
      expect(url.searchParams.get("duration")).toBe("5");
      expect(url.searchParams.get("n")).toBe("1");
      expect(init?.headers).toEqual({ Authorization: "Bearer sk-vip-member-1" });
      return Response.json({
        code: 200,
        data: { unit: "second", unit_price_usd: 0.03, total_usd: 0.15, estimated: true, price_source: "membership" },
      });
    });

    // 8 concurrent + sequential reads hit cache once -> zero risk of 60 rpm limit
    const burst = await Promise.all(Array.from({ length: 6 }, () => readVendorPricePreview(spec)));
    const again = await readVendorPricePreview(spec);
    expect(burst[0]).toEqual({
      source: "https://api.apimart.ai/v1/pricing/model?duration=5&model=doubao-seedance-2.5-discount-spec&n=1&resolution=720P",
      usd: 0.15,
      credits: 1.5,
      basis: "output-estimate",
    });
    expect(again).toEqual(burst[0]);
    expect(vi.mocked(appFetch).mock.calls.map(([u]) => new URL(String(u)).pathname)).toEqual([
      "/api/pricing/model",
      "/v1/pricing/model",
    ]);

    // Different API key fingerprint gets its own account quote instead of stale VIP cache (public detail stays cached)
    vi.mocked(readCatalog).mockReturnValue(makeCatalog("https://api.apimart.ai", "sk-user-override-2"));
    vi.mocked(appFetch).mockReset().mockResolvedValueOnce(
      Response.json({
        code: 200,
        data: { unit: "second", unit_price_usd: 0.024, total_usd: 0.12, estimated: false, price_source: "user_override" },
      }),
    );
    const secondKeyQuote = await readVendorPricePreview(spec);
    expect(secondKeyQuote).toMatchObject({ usd: 0.12, credits: 1.2 });
    expect(secondKeyQuote?.basis).toBeUndefined();
    expect(vi.mocked(appFetch)).toHaveBeenCalledTimes(1);

    // Transient /v1/pricing/model failure falls back smoothly to unauthenticated public pricing without re-fetching /api/pricing/model
    const fallbackSpec: VendorPriceQuery = { ...spec, modelId: "doubao-seedance-2.0-mini-fallback" };
    vi.mocked(readCatalog).mockReturnValue(makeCatalog("https://api.apimart.ai", "sk-transient-fail"));
    vi.mocked(appFetch).mockReset().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/v1/pricing/model") return new Response("service unavailable", { status: 503 });
      return Response.json({ success: true, data: { ...data, model_name: fallbackSpec.modelId } });
    });
    const fellBack = await readVendorPricePreview(fallbackSpec);
    expect(fellBack?.usd).toBeCloseTo(0.195172, 9);
    expect(vi.mocked(appFetch).mock.calls.map(([u]) => new URL(String(u)).pathname)).toEqual([
      "/api/pricing/model",
      "/v1/pricing/model",
    ]);

    // Modified relay origin NEVER receives API key or pricing call
    vi.mocked(readCatalog).mockReturnValue(makeCatalog("https://relay.example.org/v1", "sk-never-leak"));
    vi.mocked(appFetch).mockReset();
    expect(await readVendorPricePreview(spec)).toBeNull();
    expect(vi.mocked(appFetch)).not.toHaveBeenCalled();
  });

  it("follows the official fallback origin the self-healing ladder switched to; never a hard-coded primary", async () => {
    // 不开代理的国内创作者：主域连不上，梯子已把 apimart 换到官方备用域（落盘状态）。连接里存的仍是主域。
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "price-fallback-"));
    const file = path.join(dir, "vendor-base.json");
    fs.writeFileSync(file, JSON.stringify({ version: 1, overrides: { apimart: "https://api.aiuxu.com" } }));
    resetVendorBaseFallbackForTests();
    configureVendorBaseFallback(file, { restoreDelayMs: 9_999_999 });
    try {
      vi.mocked(readCatalog).mockReturnValue({ vendors: [{ key: "apimart", baseUrlHint: "https://api.apimart.ai/v1" }] } as ReturnType<typeof readCatalog>);
      vi.mocked(appFetch).mockReset();
      vi.mocked(appFetch).mockImplementation(async (input) => {
        expect(new URL(String(input)).origin).toBe("https://api.aiuxu.com");
        return Response.json({ success: true, data });
      });
      const fallbackQuery = { ...q, durationSec: 7 };
      const quoted = await readVendorPricePreview(fallbackQuery);
      expect(vi.mocked(appFetch).mock.calls.map(([input]) => new URL(String(input)).origin)).toEqual(["https://api.aiuxu.com"]);
      expect(quoted?.source).toBe("https://api.aiuxu.com/api/pricing/model?model=doubao-seedance-2.0-mini");
      // 连接本身存成了官方备用域（以前手动填过）也认；不在代码声明里的域不认。
      vi.mocked(readCatalog).mockReturnValue({ vendors: [{ key: "apimart", baseUrlHint: "https://api.aishuch.com/v1" }] } as ReturnType<typeof readCatalog>);
      expect(await readVendorPricePreview({ ...q, durationSec: 8 })).not.toBeNull();
    } finally {
      resetVendorBaseFallbackForTests();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("omits unsupported resolution/size params on /v1/pricing/model for flat-priced models like z-image-turbo and normalizes canonical tier casing", async () => {
    const makeCatalog = (apiKey: string) => ({
      version: 3,
      vendors: [{ key: "apimart", name: "APIMart", baseUrlHint: "https://api.apimart.ai/v1", authType: "bearer", authHeader: "Authorization", enabled: true }],
      models: [],
      mappings: [],
      apiKeysByVendor: { apimart: { vendorKey: "apimart", apiKey, enc: "safeStorage" as const, enabled: true, createdAt: "", updatedAt: "" } },
    }) as unknown as ReturnType<typeof readCatalog>;

    const zImage1k: VendorPriceQuery = {
      vendorKey: "apimart", kind: "image", modelId: "z-image-turbo",
      size: "1:1", resolution: "1K", count: 1, referenceCount: 0, hasVideoInput: false,
    };
    const zImage2k: VendorPriceQuery = { ...zImage1k, size: "16:9", resolution: "2K" };
    const zImageDetail = {
      success: true,
      data: {
        model_name: "z-image-turbo",
        membership: { category: "image" },
        default_spec: "default",
        default_spec_source: "unit_price",
        paid_price: 0.01,
      },
    };
    const imageList = {
      success: true,
      data: { models: { image: [{ id: "z-image-turbo", specification: "image", fixed_prices: { unit: "usd_per_image" } }] } },
    };

    vi.mocked(readCatalog).mockReturnValue(makeCatalog("sk-zimage-vip"));
    vi.mocked(appFetch).mockReset().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/pricing/model") return Response.json(zImageDetail);
      if (url.pathname === "/api/pricing/models/all") return Response.json(imageList);
      if (url.pathname === "/v1/pricing/model") {
        if (url.searchParams.has("resolution") || url.searchParams.has("size") || url.searchParams.has("quality") || url.searchParams.has("duration")) {
          return Response.json({ error: { code: "invalid_request", message: `Unsupported "resolution": "${url.searchParams.get("resolution")}"` } }, { status: 400 });
        }
        return Response.json({ code: 200, data: { unit: "per_image", unit_price_usd: 0.008, total_usd: 0.008, price_source: "membership" } });
      }
      return new Response("not found", { status: 404 });
    });

    const quote1k = await readVendorPricePreview(zImage1k);
    const quote2k = await readVendorPricePreview(zImage2k);
    expect(quote1k).toEqual({
      source: "https://api.apimart.ai/v1/pricing/model?model=z-image-turbo&n=1",
      usd: 0.008,
      credits: 0.08,
    });
    expect(quote2k).toEqual(quote1k);
    // Changing 1K->2K or 1:1->16:9 on a flat-priced model hits the same normalized cache key (only 1 /v1/pricing/model call).
    expect(vi.mocked(appFetch).mock.calls.filter(([u]) => new URL(String(u)).pathname === "/v1/pricing/model")).toHaveLength(1);

    // Resolution-tiered image model (readModelUnitPrices sends lowercase "1k", size "1:1", quality "medium", durationSec 1)
    const gptImage2Query: VendorPriceQuery = {
      vendorKey: "apimart", kind: "image", modelId: "gpt-image-2",
      size: "1:1", quality: "medium", resolution: "1k", count: 1, durationSec: 1, referenceCount: 0, hasVideoInput: false,
    };
    const gptImage2Detail = {
      success: true,
      data: {
        model_name: "gpt-image-2",
        membership: { category: "image" },
        resolution_enabled: true,
        resolution_paid_prices: { "1K": 0.0085, "2K": 0.015, "4K": 0.022 },
      },
    };
    vi.mocked(appFetch).mockReset().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/pricing/model") return Response.json(gptImage2Detail);
      expect(url.pathname).toBe("/v1/pricing/model");
      expect([...url.searchParams.entries()]).toEqual([["model", "gpt-image-2"], ["n", "1"], ["resolution", "1K"]]);
      return Response.json({ code: 200, data: { unit: "per_image", total_usd: 0.0068 } });
    });
    const gpt2Quote = await readVendorPricePreview(gptImage2Query);
    expect(gpt2Quote).toMatchObject({
      source: "https://api.apimart.ai/v1/pricing/model?model=gpt-image-2&n=1&resolution=1K",
      usd: 0.0068,
    });
    expect(gpt2Quote?.credits).toBeCloseTo(0.068, 9);
  });

  it("projects /v1/pricing/model query params strictly from each vendor model's pricing schema", () => {
    // Flat-rate image & video models omit resolution/size/quality (and image omits duration)
    expect(buildAuthenticatedPriceSearchParams(
      { vendorKey: "apimart", kind: "image", modelId: "z-image-turbo", size: "1:1", resolution: "1K", quality: "medium", durationSec: 1, count: 1, referenceCount: 0, hasVideoInput: false },
      { success: true, data: { model_name: "z-image-turbo", membership: { category: "image" }, paid_price: 0.01 } },
    )?.toString()).toBe("model=z-image-turbo&n=1");

    expect(buildAuthenticatedPriceSearchParams(
      { vendorKey: "apimart", kind: "video", modelId: "kling-v3", resolution: "1080p", durationSec: 5, count: 1, referenceCount: 0, hasVideoInput: false },
      { success: true, data: { model_name: "kling-v3", membership: { category: "video" }, billing_type: "per_second", paid_price: 0.0672 } },
    )?.toString()).toBe("duration=5&model=kling-v3&n=1");

    // Resolution-tiered video models normalize tier casing ("hd" -> "HD", "720p" -> "720P") and reject unlisted tiers
    expect(buildAuthenticatedPriceSearchParams(
      { vendorKey: "apimart", kind: "video", modelId: "flux-3-video", resolution: "hd", durationSec: 5, count: 1, referenceCount: 0, hasVideoInput: false },
      { success: true, data: { model_name: "flux-3-video", membership: { category: "video" }, resolution_enabled: true, resolution_paid_prices: { DRAFT: 0.06, HD: 0.15, FHD: 0.24 } } },
    )?.toString()).toBe("duration=5&model=flux-3-video&n=1&resolution=HD");

    expect(buildAuthenticatedPriceSearchParams(
      { vendorKey: "apimart", kind: "image", modelId: "gemini-3-pro-image-preview", resolution: "1K", count: 1, referenceCount: 0, hasVideoInput: false },
      { success: true, data: { model_name: "gemini-3-pro-image-preview", membership: { category: "image" }, resolution_enabled: true, resolution_paid_prices: { "4K": 0.03 }, paid_price: 0.02 } },
    )).toBeNull();

    // size_quality (grok-imagine-image-2.0) keeps resolution + quality, drops size
    expect(buildAuthenticatedPriceSearchParams(
      { vendorKey: "apimart", kind: "image", modelId: "grok-imagine-image-2.0", size: "16:9", resolution: "1k", quality: "medium", count: 1, referenceCount: 0, hasVideoInput: false },
      { success: true, data: { model_name: "grok-imagine-image-2.0", membership: { category: "image" }, billing_type: "size_quality", size_quality_paid_prices: { "1K": { low: 0.038, medium: 0.057 } } } },
    )?.toString()).toBe("model=grok-imagine-image-2.0&n=1&quality=medium&resolution=1K");

    // size_quality_token_formula (gpt-image-2.6-flare) keeps size + quality + lowercase resolution, refuses "auto"
    const gpt26Detail = recorded.models["gpt-image-2.6-flare"];
    expect(buildAuthenticatedPriceSearchParams(
      { vendorKey: "apimart", kind: "image", modelId: "gpt-image-2.6-flare", size: "1:1", resolution: "1K", quality: "medium", count: 1, referenceCount: 0, hasVideoInput: false },
      gpt26Detail,
    )?.toString()).toBe("model=gpt-image-2.6-flare&n=1&quality=medium&resolution=1k&size=1%3A1");
    expect(buildAuthenticatedPriceSearchParams(
      { vendorKey: "apimart", kind: "image", modelId: "gpt-image-2.6-flare", size: "auto", resolution: "1K", quality: "medium", count: 1, referenceCount: 0, hasVideoInput: false },
      gpt26Detail,
    )).toBeNull();

    // resolution_duration (Omni-Flash-Ext) keeps canonical resolution + duration when combo exists
    const omniDetail = {
      success: true,
      data: {
        model_name: "Omni-Flash-Ext",
        membership: { category: "video" },
        billing_type: "resolution_duration",
        resolution_duration_paid_prices: { "720P-6s": 0.3, "1080P-8s": 0.5 },
      },
    };
    expect(buildAuthenticatedPriceSearchParams(
      { vendorKey: "apimart", kind: "video", modelId: "Omni-Flash-Ext", resolution: "720p", durationSec: 6, count: 1, referenceCount: 0, hasVideoInput: false },
      omniDetail,
    )?.toString()).toBe("duration=6&model=Omni-Flash-Ext&n=1&resolution=720P");
    expect(buildAuthenticatedPriceSearchParams(
      { vendorKey: "apimart", kind: "video", modelId: "Omni-Flash-Ext", resolution: "720p", durationSec: 5, count: 1, referenceCount: 0, hasVideoInput: false },
      omniDetail,
    )).toBeNull();

    // Missing/unverified public pricing detail fails closed (never sends raw unvalidated params)
    expect(buildAuthenticatedPriceSearchParams(
      { vendorKey: "apimart", kind: "image", modelId: "z-image-turbo", resolution: "1K", count: 1, referenceCount: 0, hasVideoInput: false },
      null,
    )).toBeNull();
  });
});
