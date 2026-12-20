import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyBuiltinSeeds } from "../../catalog/seedBuiltins";
import { parsePriceSnapshot, type PriceSnapshotFile, type SnapshotModelRow, type VendorPriceSnapshot } from "../../catalog/priceSnapshotShape";
import priceSnapshotJson from "../../catalog/priceSnapshot.json";
import { priceFromSnapshot, quoteFinalRequest } from "./vendorPricePreview";
import { renderFinalPriceRequest } from "./vendorPriceRequest";
import { createGenerationNode } from "../../../src/workbench/generationCanvas/model/graphOps";
import { priceRequest } from "../../../src/workbench/generationCanvas/spend/useNodePricePreview";
import type { CatalogState } from "../../catalog/types";
import type { VendorPriceQuery, VendorPriceQuote, VendorPriceRequest } from "../../shared/contracts/vendorPricePreview";

// 价格的唯一主人：按最终请求体报价，读入仓的带日期快照，不联网。
// 反例（每条都做过「改坏 → 红、还原 → 绿」，日志见 PR 正文）：
//   把 priceFromSnapshot 里 `hasImageRefs` 那段删掉（带参考图又回到 null / 照常报精确价）→「带参考图」几条红；
//   把「模型不在快照」改回 null → not-listed 那条红；把目录价分支删掉 → 目录价那条红。

const AS_OF = "2026-12-14";
const unit = (over: Partial<Extract<SnapshotModelRow, { billing: "per-unit" }>> = {}): SnapshotModelRow => ({
  billing: "per-unit", category: "video", unitRates: { "480p": 0.1, "720p": 0.2, "1080p": 0.5 },
  hasInputTier: false, imageRefKeepsTier: false, tokenSettledTiers: [], ...over,
});
const snapshotOf = (models: Record<string, SnapshotModelRow>): VendorPriceSnapshot => ({
  asOf: AS_OF, unit: "usd", creditsPerUsd: { rate: 10, asOf: "2026-11-23" },
  source: { list: "https://x/list", model: "https://x/model/<id>" }, models,
});
const q: VendorPriceQuery = { vendorKey: "apimart", kind: "video", modelId: "m", referenceCount: 0, hasVideoInput: false,
  durationSec: 5, count: 1, resolution: "720p", hasAudio: false };

describe("committed snapshot", () => {
  it("parses through the validator and is dated", () => {
    const file = parsePriceSnapshot(priceSnapshotJson);
    expect(file.vendors.apimart?.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(file.vendors.apimart?.unit).toBe("usd");
    expect(Object.keys(file.vendors.apimart!.models).length).toBeGreaterThan(50);
  });
  it("a bad row throws instead of being silently dropped", () => {
    const bad = JSON.parse(JSON.stringify(priceSnapshotJson)) as PriceSnapshotFile;
    (bad.vendors.apimart!.models as Record<string, unknown>)["zz"] = { billing: "per-unit" };
    expect(() => parsePriceSnapshot(bad)).toThrow();
  });
  it("rejects missing/invalid asOf, unit, dated conversions, and declarative rules", () => {
    const baseVendor = {
      asOf: "2026-12-15",
      unit: "credits",
      source: { list: "https://api.acme-cloud.example/list", model: "https://api.acme-cloud.example/model/<id>" },
      models: {
        v: { billing: "per-unit", category: "video", unitRates: { "720p": 10.2 }, hasInputTier: false, imageRefKeepsTier: true, tokenSettledTiers: [] },
      },
    };
    const wrap = (vendor: Record<string, unknown>) => ({ schema: 1, vendors: { "acme-cloud": vendor } });

    const noAsOf = { ...baseVendor } as Record<string, unknown>;
    delete noAsOf.asOf;
    expect(() => parsePriceSnapshot(wrap(noAsOf))).toThrow();
    expect(() => parsePriceSnapshot(wrap({ ...baseVendor, asOf: "2026/12/15" }))).toThrow();
    expect(() => parsePriceSnapshot(wrap({ ...baseVendor, asOf: "not-a-date" }))).toThrow();

    const noUnit = { ...baseVendor } as Record<string, unknown>;
    delete noUnit.unit;
    expect(() => parsePriceSnapshot(wrap(noUnit))).toThrow();
    expect(() => parsePriceSnapshot(wrap({ ...baseVendor, unit: "eur" }))).toThrow();

    expect(() => parsePriceSnapshot(wrap({ ...baseVendor, usdPerCredit: { rate: 0.1 } }))).toThrow();
    expect(() => parsePriceSnapshot(wrap({ ...baseVendor, usdPerCredit: { rate: 0.1, asOf: "bad" } }))).toThrow();
    expect(() => parsePriceSnapshot(wrap({ ...baseVendor, creditsPerUsd: { rate: 10, asOf: "2026-12-15" } }))).toThrow();
    expect(() => parsePriceSnapshot(wrap({ ...baseVendor, unit: "usd", usdPerCredit: { rate: 0.1, asOf: "2026-12-15" } }))).toThrow();

    const badRow = (patch: Record<string, unknown>) => wrap({
      ...baseVendor,
      models: { v: { ...baseVendor.models.v, ...patch } },
    });
    expect(() => parsePriceSnapshot(badRow({ durationMultiplier: { afterSeconds: 15, multiplier: 1 } }))).toThrow();
    expect(() => parsePriceSnapshot(badRow({ durationMultiplier: { afterSeconds: 15, multiplier: 0.5 } }))).toThrow();
    expect(() => parsePriceSnapshot(badRow({ durationMultiplier: { afterSeconds: 0, multiplier: 2 } }))).toThrow();
    expect(() => parsePriceSnapshot(badRow({ inputImagePricing: { freeCount: -1, ratePerExtra: 4.37 } }))).toThrow();
    expect(() => parsePriceSnapshot(badRow({ inputImagePricing: { freeCount: 5, ratePerExtra: -1 } }))).toThrow();
    expect(() => parsePriceSnapshot(badRow({ category: "image", editWithoutSizeUsesMinTier: "true" }))).toThrow(/bad row/);
    expect(() => parsePriceSnapshot(badRow({ maxDurationByTier: { "720p": 0 } }))).toThrow();
    expect(() => parsePriceSnapshot(badRow({ maxDurationByTier: {} }))).toThrow();
    expect(() => parsePriceSnapshot(badRow({ unquotableFlags: [""] }))).toThrow();
    expect(() => parsePriceSnapshot(badRow({ unquotableFlags: "bad" }))).toThrow();
  });
});

describe("priceFromSnapshot (pure)", () => {
  const snap = snapshotOf({ m: unit() });
  it("plain video: exact price × seconds, dated", () => {
    const r = priceFromSnapshot(q, snap);
    expect(r).toMatchObject({ kind: "estimate", origin: "snapshot", unit: "usd", asOf: AS_OF });
    expect(r.kind === "unknown" ? 0 : r.usd).toBeCloseTo(1, 9);
    expect(r.kind === "unknown" ? 0 : r.credits).toBeCloseTo(10, 9);
  });
  it("a model missing from the snapshot is unknown/not-listed, never null and never 0", () => {
    expect(priceFromSnapshot({ ...q, modelId: "nope" }, snap)).toEqual({ kind: "unknown", reason: "not-listed", asOf: AS_OF });
  });
  it("duration or resolution still on auto is unknown/auto-param", () => {
    expect(priceFromSnapshot({ ...q, durationSec: undefined }, snap)).toMatchObject({ kind: "unknown", reason: "auto-param" });
    expect(priceFromSnapshot({ ...q, resolution: undefined }, snap)).toMatchObject({ kind: "unknown", reason: "auto-param" });
  });
  it("image reference on a model whose listing has no input tier: lower bound (output price), not null, not unknown", () => {
    expect(priceFromSnapshot({ ...q, referenceCount: 1 }, snap)).toMatchObject({ kind: "lower-bound", unit: "usd", usd: expect.closeTo(1, 9), asOf: AS_OF });
  });
  it("image reference where the listing has an input tier that the doc does not exempt: input-media (no false floor)", () => {
    const withTier = snapshotOf({ m: unit({ hasInputTier: true }) });
    expect(priceFromSnapshot({ ...q, referenceCount: 1 }, withTier)).toMatchObject({ kind: "unknown", reason: "input-media" });
    const exempt = snapshotOf({ m: unit({ hasInputTier: true, imageRefKeepsTier: true }) });
    expect(priceFromSnapshot({ ...q, referenceCount: 1 }, exempt)).toMatchObject({ kind: "lower-bound" });
  });
  it("video input is always input-media", () => {
    expect(priceFromSnapshot({ ...q, hasVideoInput: true }, snap)).toMatchObject({ kind: "unknown", reason: "input-media" });
  });
  it("token-settled tier, token rows and tiered rows say why", () => {
    const s = snapshotOf({ m: unit({ tokenSettledTiers: ["720p"] }), t: { billing: "token", category: "video" } as SnapshotModelRow,
      u: { billing: "tiered", category: "video" } as SnapshotModelRow });
    expect(priceFromSnapshot(q, s)).toMatchObject({ kind: "unknown", reason: "token" });
    expect(priceFromSnapshot({ ...q, modelId: "t" }, s)).toMatchObject({ kind: "unknown", reason: "token" });
    expect(priceFromSnapshot({ ...q, modelId: "u" }, s)).toMatchObject({ kind: "unknown", reason: "tiered" });
  });
  it("image: per-image price needs an explicit input-image fee to claim a floor", () => {
    const img = { ...q, kind: "image" as const, durationSec: undefined, resolution: "2k" };
    const plain = snapshotOf({ m: unit({ category: "image", unitRates: { "2k": 0.03 } }) });
    expect(priceFromSnapshot({ ...img, count: 2 }, plain)).toMatchObject({ kind: "estimate", usd: expect.closeTo(0.06, 9) });
    expect(priceFromSnapshot({ ...img, referenceCount: 1 }, plain)).toMatchObject({ kind: "unknown", reason: "input-media" });
    const fee = snapshotOf({ m: unit({ category: "image", unitRates: { "2k": 0.03 }, inputImageRate: 0.006 }) });
    expect(priceFromSnapshot({ ...img, referenceCount: 1 }, fee)).toMatchObject({ kind: "lower-bound" });
  });
});

describe("declarative credits-only vendor (acme-cloud)", () => {
  const ACME_AS_OF = "2026-12-15";
  const acmeFile = parsePriceSnapshot({
    schema: 1,
    vendors: {
      "acme-cloud": {
        asOf: ACME_AS_OF,
        unit: "credits",
        officialOrigins: ["https://api.acme-cloud.example"],
        requestShape: {
          endpoints: { video: ["/v1/videos/generations"] },
          ignoredKeys: ["style_preset"],
        },
        source: { list: "https://api.acme-cloud.example/pricing", model: "https://api.acme-cloud.example/pricing/<id>" },
        models: {
          "acme-video-pro": {
            billing: "per-unit",
            category: "video",
            unitRates: { "720p": 10.2, "1080p": 20 },
            hasInputTier: false,
            imageRefKeepsTier: true,
            tokenSettledTiers: [],
            durationMultiplier: { afterSeconds: 15, multiplier: 2 },
            maxDurationByTier: { "720p": 30, "1080p": 15 },
            inputImagePricing: { freeCount: 5, ratePerExtra: 4.37 },
            flagSurcharges: { hd_audio: 3.5 },
            unquotableFlags: ["experimental_mode"],
          },
        },
      },
    },
  });
  const acmeSnapshot = acmeFile.vendors["acme-cloud"]!;
  const acmeCatalog = (bodyExtra: Record<string, unknown> = {}): CatalogState => ({
    version: 3,
    vendors: [{
      key: "acme-cloud", name: "Acme Cloud", enabled: true, authType: "bearer",
      baseUrlHint: "https://api.acme-cloud.example", createdAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z",
    }],
    models: [{
      vendorKey: "acme-cloud", modelKey: "acme-video-pro", labelZh: "Acme Video Pro", kind: "video", enabled: true,
      createdAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z",
    }],
    mappings: [{
      id: "acme-t2v", name: "Acme Video Pro T2V",
      vendorKey: "acme-cloud", modelKey: "acme-video-pro", taskKind: "text_to_video", enabled: true,
      create: {
        method: "POST",
        path: "/v1/videos/generations",
        headers: {},
        body: {
          model: "acme-video-pro",
          resolution: "{{request.params.resolution}}",
          duration: "{{request.params.duration}}",
          style_preset: "{{request.params.style_preset}}",
          ...bodyExtra,
        },
      },
      createdAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z",
    }],
    apiKeysByVendor: {},
  });

  it("pure priceFromSnapshot: 15s (153), 16s doubled (326.4 + durationMultiplier), 5 vs 6 reference images, and usd === undefined", () => {
    const baseQ: VendorPriceQuery = {
      vendorKey: "acme-cloud", modelId: "acme-video-pro", kind: "video",
      resolution: "720p", durationSec: 15, count: 1, referenceCount: 0, hasVideoInput: false,
    };
    const r15 = priceFromSnapshot(baseQ, acmeSnapshot);
    expect(r15).toEqual({
      kind: "estimate",
      origin: "snapshot",
      unit: "credits",
      credits: 153,
      source: "https://api.acme-cloud.example/pricing/acme-video-pro",
      asOf: ACME_AS_OF,
    });
    expect(r15.kind !== "unknown" ? r15.usd : "bad").toBeUndefined();

    const r16 = priceFromSnapshot({ ...baseQ, durationSec: 16 }, acmeSnapshot);
    expect(r16).toMatchObject({
      kind: "estimate",
      origin: "snapshot",
      unit: "credits",
      durationMultiplier: { afterSeconds: 15, multiplier: 2 },
      asOf: ACME_AS_OF,
    });
    expect(r16.kind !== "unknown" ? r16.credits : 0).toBeCloseTo(326.4, 9);
    expect(r16.kind !== "unknown" ? r16.usd : "bad").toBeUndefined();

    const r5Refs = priceFromSnapshot({ ...baseQ, referenceCount: 5 }, acmeSnapshot);
    expect(r5Refs).toMatchObject({ kind: "estimate", unit: "credits", credits: 153 });
    expect(r5Refs.kind !== "unknown" ? r5Refs.usd : "bad").toBeUndefined();

    const r6Refs = priceFromSnapshot({ ...baseQ, referenceCount: 6 }, acmeSnapshot);
    expect(r6Refs).toMatchObject({ kind: "estimate", unit: "credits" });
    expect(r6Refs.kind !== "unknown" ? r6Refs.credits : 0).toBeCloseTo(157.37, 9);
    expect(r6Refs.kind !== "unknown" ? r6Refs.usd : "bad").toBeUndefined();

    // maxDurationByTier, flagSurcharges, unquotableFlags
    expect(priceFromSnapshot({ ...baseQ, resolution: "1080p", durationSec: 16 }, acmeSnapshot)).toEqual({
      kind: "unknown", reason: "not-listed", asOf: ACME_AS_OF,
    });
    const rFlag = priceFromSnapshot({ ...baseQ, flags: { hd_audio: true } }, acmeSnapshot);
    expect(rFlag.kind !== "unknown" ? rFlag.credits : 0).toBeCloseTo(156.5, 9);
    expect(priceFromSnapshot({ ...baseQ, flags: { experimental_mode: true } }, acmeSnapshot)).toEqual({
      kind: "unknown", reason: "not-listed", asOf: ACME_AS_OF,
    });

    // usdPerCredit populates usd & usdConversionAsOf
    const withFx: VendorPriceSnapshot = { ...acmeSnapshot, usdPerCredit: { rate: 0.05, asOf: "2026-12-01" } };
    const rFx = priceFromSnapshot(baseQ, withFx);
    expect(rFx).toMatchObject({ kind: "estimate", unit: "credits", credits: 153, usd: 7.65, usdConversionAsOf: "2026-12-01" });
  });

  it("full quoteFinalRequest: 15s, 16s doubled, 5/6 refs via content/images, boolean flags & non-boolean rejection, officialOrigins check", () => {
    const req = (duration: number, extra: Record<string, unknown> = {}): VendorPriceRequest => ({
      vendorKey: "acme-cloud",
      request: {
        kind: "text_to_video",
        prompt: "waves",
        extras: { modelKey: "acme-video-pro", resolution: "720p", duration, style_preset: "cinematic", ...extra },
      },
    });

    const q15 = quoteFinalRequest(req(15), acmeCatalog(), acmeFile);
    expect(q15).toMatchObject({ kind: "estimate", origin: "snapshot", unit: "credits", credits: 153, asOf: ACME_AS_OF, vendorName: "Acme Cloud" });
    expect(q15 && q15.kind !== "unknown" ? q15.usd : "bad").toBeUndefined();

    const q16 = quoteFinalRequest(req(16), acmeCatalog(), acmeFile);
    expect(q16).toMatchObject({
      kind: "estimate", origin: "snapshot", unit: "credits",
      durationMultiplier: { afterSeconds: 15, multiplier: 2 }, asOf: ACME_AS_OF,
    });
    expect(q16 && q16.kind !== "unknown" && q16.kind !== "local" ? q16.credits : 0).toBeCloseTo(326.4, 9);
    expect(q16 && q16.kind !== "unknown" ? q16.usd : "bad").toBeUndefined();

    const fiveUrls = Array.from({ length: 5 }, (_, i) => `https://cdn.example/${i}.png`);
    const sixUrls = [...fiveUrls, "https://cdn.example/5.png"];
    expect(quoteFinalRequest(req(15, { images: fiveUrls }), acmeCatalog({ images: "{{request.params.images}}" }), acmeFile))
      .toMatchObject({ kind: "estimate", unit: "credits", credits: 153 });

    const q6Images = quoteFinalRequest(req(15, { images: sixUrls }), acmeCatalog({ images: "{{request.params.images}}" }), acmeFile);
    expect(q6Images && q6Images.kind !== "unknown" && q6Images.kind !== "local" ? q6Images.credits : 0).toBeCloseTo(157.37, 9);
    expect(q6Images && q6Images.kind !== "unknown" ? q6Images.usd : "bad").toBeUndefined();

    // content array input images + video rejection
    const content6 = sixUrls.map((url) => ({ type: "image_url", image_url: { url } }));
    const q6Content = quoteFinalRequest(req(15, { content: content6 }), acmeCatalog({ content: "{{request.params.content}}" }), acmeFile);
    expect(q6Content && q6Content.kind !== "unknown" && q6Content.kind !== "local" ? q6Content.credits : 0).toBeCloseTo(157.37, 9);
    expect(quoteFinalRequest(req(15, { content: [{ type: "video_url", video_url: { url: "v.mp4" } }] }), acmeCatalog({ content: "{{request.params.content}}" }), acmeFile))
      .toMatchObject({ kind: "unknown", reason: "input-media" });

    // flags: boolean surcharge & unquotable & non-boolean rejection
    const qFlag = quoteFinalRequest(req(15, { hd_audio: true }), acmeCatalog({ hd_audio: "{{request.params.hd_audio}}" }), acmeFile);
    expect(qFlag && qFlag.kind !== "unknown" && qFlag.kind !== "local" ? qFlag.credits : 0).toBeCloseTo(156.5, 9);
    expect(quoteFinalRequest(req(15, { hd_audio: "yes" }), acmeCatalog({ hd_audio: "{{request.params.hd_audio}}" }), acmeFile))
      .toEqual({ kind: "unknown", reason: "not-listed", asOf: ACME_AS_OF, vendorName: "Acme Cloud" });
    expect(quoteFinalRequest(req(15, { experimental_mode: true }), acmeCatalog({ experimental_mode: "{{request.params.experimental_mode}}" }), acmeFile))
      .toEqual({ kind: "unknown", reason: "not-listed", asOf: ACME_AS_OF, vendorName: "Acme Cloud" });

    // relay URL rejected via officialOrigins
    const relayCatalog = acmeCatalog();
    relayCatalog.vendors[0]!.baseUrlHint = "https://relay.example";
    expect(quoteFinalRequest(req(15), relayCatalog, acmeFile)).toBeNull();
  });
});

describe("quoteFinalRequest (by the final request body)", () => {
  // 种子行是共享对象：测试要改它，先深拷贝，免得上一条的改动漏到下一条。
  const seeded = () => structuredClone(applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-11-08T00:00:00Z").state);
  const t2v: VendorPriceRequest = { vendorKey: "apimart", request: { kind: "text_to_video", prompt: "",
    extras: { modelKey: "doubao-seedance-2.5", archetype: { id: "seedance-2.5-apimart", modeId: "t2v" },
      archetypeInput: { resolution: "720p", duration: 5, generate_audio: true } } } };

  it("APIMart multi-model quotes match committed snapshot rates exactly", () => {
    const catalog = seeded();
    const r25 = quoteFinalRequest(t2v, catalog);
    expect(r25).toMatchObject({ kind: "estimate", origin: "snapshot", unit: "usd", creditsConversionAsOf: "2026-11-23", vendorName: "APIMart", asOf: expect.stringMatching(/^\d{4}-/) });
    expect(r25 && r25.kind !== "unknown" ? r25.usd : 0).toBeCloseTo(1.08, 9);
    expect(r25 && r25.kind !== "unknown" && r25.kind !== "local" ? r25.credits : 0).toBeCloseTo(10.8, 9);

    const imgReq: VendorPriceRequest = {
      vendorKey: "apimart",
      request: { kind: "text_to_image", prompt: "cat", extras: { modelKey: "gpt-image-2", resolution: "1K", size: "1:1" } },
    };
    const rImg = quoteFinalRequest(imgReq, catalog);
    expect(rImg).toMatchObject({ kind: "estimate", origin: "snapshot", unit: "usd" });
    expect(rImg && rImg.kind !== "unknown" ? rImg.usd : 0).toBeCloseTo(0.0085, 9);

    const flareReq: VendorPriceRequest = {
      vendorKey: "apimart",
      request: {
        kind: "text_to_image",
        prompt: "cat",
        extras: { modelKey: "gpt-image-2.6-flare", archetype: { id: "gpt-image-2.6-flare", modeId: "t2i" },
          archetypeInput: { size: "1:1", resolution: "1K", quality: "medium", background: "auto" } },
      },
    };
    const rFlare = quoteFinalRequest(flareReq, catalog);
    expect(rFlare).toMatchObject({ kind: "output-estimate", origin: "snapshot", unit: "usd" });
    expect(rFlare && rFlare.kind !== "unknown" ? rFlare.usd : 0).toBeCloseTo(0.034776, 9);
  });
  it.each([
    ["1K", undefined, 0.0085], ["2K", undefined, 0.0085], ["4K", undefined, 0.0085],
    ["1K", "16:9", 0.0085], ["2K", "16:9", 0.015], ["4K", "16:9", 0.022],
  ] as const)(
    "GPT Image 2 edit with a local image at %s and size %s quotes a $%s floor", (resolution, size, usd) => {
      const catalog = seeded();
      const node = createGenerationNode({ id: "edit", kind: "image", prompt: "Add a lighthouse" });
      const referenceImageUrls = ["nomi-local://asset/harbor.png"];
      node.meta = { modelVendor: "apimart", modelKey: "gpt-image-2", archetype: { id: "gpt-image-2", modeId: "i2i" },
        referenceImageUrls, resolution, aspect_ratio: size };
      const payload = priceRequest(node, { nodes: [node], edges: [] })!;
      expect(payload.request.kind).toBe("image_edit");
      const final = renderFinalPriceRequest(payload, catalog);
      expect(final).toMatchObject({ body: { model: "gpt-image-2", image_urls: referenceImageUrls, resolution: resolution.toLowerCase() } });
      if (size) expect(final).toHaveProperty("body.size", size);
      else expect(final).not.toHaveProperty("body.size");
      expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: "lower-bound", origin: "snapshot", unit: "usd", usd });
    },
  );
  it("GPT Image 2 keeps explicit auto and text-to-image at 4K, and validates the tier before applying an edit floor", () => {
    const snapshot = parsePriceSnapshot(priceSnapshotJson).vendors.apimart!;
    const edit = { vendorKey: "apimart", modelId: "gpt-image-2", kind: "image" as const, count: 1, referenceCount: 1, resolution: "4K" };
    expect(priceFromSnapshot({ ...edit, size: "  " }, snapshot)).toMatchObject({ kind: "lower-bound", usd: 0.0085 });
    expect(priceFromSnapshot({ ...edit, size: "auto" }, snapshot)).toMatchObject({ kind: "lower-bound", usd: 0.022 });
    expect(priceFromSnapshot({ ...edit, referenceCount: 0 }, snapshot)).toMatchObject({ kind: "estimate", usd: 0.022 });
    expect(priceFromSnapshot({ ...edit, resolution: undefined }, snapshot)).toMatchObject({ kind: "unknown", reason: "auto-param" });
    expect(priceFromSnapshot({ ...edit, resolution: "8K" }, snapshot)).toMatchObject({ kind: "unknown", reason: "not-listed" });
  });
  it("keeps input-media for an unverified per-image row in the committed snapshot", () => {
    const snapshot = parsePriceSnapshot(priceSnapshotJson).vendors.apimart!;
    expect(priceFromSnapshot({ vendorKey: "apimart", modelId: "flux-3-image-klein", kind: "image",
      resolution: "1K", count: 1, referenceCount: 1 }, snapshot)).toMatchObject({ kind: "unknown", reason: "input-media" });
  });
  it("Seedance 2.5 image-to-video with a reference image: lower bound (the old code returned nothing)", () => {
    const node = createGenerationNode({ id: "n", kind: "video", prompt: "go" });
    node.meta = { modelVendor: "apimart", vendor: "apimart", modelKey: "doubao-seedance-2.5", referenceImageUrls: ["nomi-local://asset/first.png"],
      archetype: { id: "seedance-2.5-apimart", modeId: "i2v" }, archetypeInput: { resolution: "720p", duration: 5, generate_audio: true } };
    const request = priceRequest(node, { nodes: [node], edges: [] })!;
    expect(request.request.kind).toBe("image_to_video");
    const r = quoteFinalRequest(request, seeded());
    expect(r).toMatchObject({ kind: "lower-bound", origin: "snapshot", unit: "usd" });
  });
  it("Seedance 2.5 with a reference video is unknown/input-media, never a number", () => {
    const catalog = seeded();
    const mapping = catalog.mappings.find((m) => m.vendorKey === "apimart" && m.modelKey === "doubao-seedance-2.5" && m.taskKind === "text_to_video" && m.create)!;
    mapping.create!.body = { ...(mapping.create!.body as object), reference_video_urls: ["clip.mp4"] };
    expect(quoteFinalRequest(t2v, catalog)).toMatchObject({ kind: "unknown", reason: "input-media" });
  });
  // D-1220-duration-auto：时长「自动」（-1）按这个型号的最长时长（控件 max 30 秒）给上限「≤」，不再「估不出」。
  // 判据：金额 = 同一请求选 30 秒的约价；口径 upper-bound、依据是自动时长 30 秒。什么都不做（旧的 auto-param）→ 红。
  const withInput = (base: VendorPriceRequest, input: Record<string, unknown>): VendorPriceRequest =>
    ({ ...base, request: { ...base.request, extras: { ...base.request.extras, archetypeInput: input } } });
  it("Seedance 2.5 on automatic duration is an upper bound at its longest 30 s", () => {
    const auto = quoteFinalRequest(withInput(t2v, { resolution: "720p", duration: -1, generate_audio: true }), seeded());
    const longest = quoteFinalRequest(withInput(t2v, { resolution: "720p", duration: 30, generate_audio: true }), seeded());
    expect(auto).toMatchObject({ kind: "upper-bound", bound: { by: "auto-duration", seconds: 30 }, origin: "snapshot", unit: "usd" });
    expect(longest).toMatchObject({ kind: "estimate" });
    const usd = (quote: typeof auto) => (quote && quote.kind !== "unknown" && quote.kind !== "local" ? quote.usd ?? -1 : -1);
    expect(usd(auto)).toBeCloseTo(usd(longest), 9);
    expect(usd(auto)).toBeCloseTo(0.216 * 30, 9);
  });
  it("Wan 3.0 on automatic duration is an upper bound at its longest 30 s; Seedance auto with a reference image stays unknown", () => {
    const wan: VendorPriceRequest = { vendorKey: "apimart", request: { kind: "text_to_video", prompt: "",
      extras: { modelKey: "wan3.0-video", archetype: { id: "wan-3.0-apimart", modeId: "t2v" }, archetypeInput: { resolution: "720P", duration: -1, audio: true } } } };
    expect(quoteFinalRequest(wan, seeded())).toMatchObject({ kind: "upper-bound", bound: { by: "auto-duration", seconds: 30 } });
    // 参考图另计只加不减（下限）撞上自动时长（上限）：哪头都定不住 → 诚实说估不出。
    const node = createGenerationNode({ id: "n", kind: "video", prompt: "go" });
    node.meta = { modelVendor: "apimart", vendor: "apimart", modelKey: "doubao-seedance-2.5", referenceImageUrls: ["nomi-local://asset/first.png"],
      archetype: { id: "seedance-2.5-apimart", modeId: "i2v" }, resolution: "720p", duration: -1, generate_audio: true };
    expect(quoteFinalRequest(priceRequest(node, { nodes: [node], edges: [] })!, seeded())).toMatchObject({ kind: "unknown", reason: "auto-param" });
    // 同一镜改回定秒数：照旧是参考图的下限（反面：不是凡带图都估不出）。
    node.meta = { ...node.meta, duration: 5 };
    expect(quoteFinalRequest(priceRequest(node, { nodes: [node], edges: [] })!, seeded())).toMatchObject({ kind: "lower-bound" });
  });
  it("a model whose doc lists no automatic duration (Kling 4.5 Preview) never turns -1 into an upper bound", () => {
    // 全部拦下的反面：上限只给档案声明了「自动」档的控件；没声明的型号存了 -1 仍是「估不出」，不会印出按 max 算的数。
    const node = createGenerationNode({ id: "k45", kind: "video", prompt: "go" });
    node.meta = { modelVendor: "apimart", vendor: "apimart", modelKey: "kling-v4.5-preview", archetype: { id: "kling-v4.5-preview", modeId: "t2v" },
      resolution: "720p", duration: -1 };
    const auto = quoteFinalRequest(priceRequest(node, { nodes: [node], edges: [] })!, seeded());
    expect(auto).toMatchObject({ kind: "unknown", reason: "auto-param" });
    node.meta = { ...node.meta, duration: 5 };
    expect(quoteFinalRequest(priceRequest(node, { nodes: [node], edges: [] })!, seeded())).not.toMatchObject({ kind: "unknown" });
  });
  it("a model that is in the catalog but not in the snapshot is unknown/not-listed", () => {
    const empty: PriceSnapshotFile = { schema: 1, vendors: { apimart: snapshotOf({}) } };
    expect(quoteFinalRequest(t2v, seeded(), empty)).toEqual({ kind: "unknown", reason: "not-listed", asOf: AS_OF, vendorName: "APIMart" });
  });
  it("a model the listing prices by tier says tiered, even when the request carries keys the price list does not classify", () => {
    // Kling 3.0 的请求体带价目没登记的键：以前一律说「价目里没有」，但它在价目里是有行的（分档）。
    const node = createGenerationNode({ id: "k", kind: "video", prompt: "go" });
    node.meta = { modelVendor: "apimart", vendor: "apimart", modelKey: "kling-v3", archetypeInput: { duration: 5 } };
    const request = priceRequest(node, { nodes: [node], edges: [] })!;
    expect(quoteFinalRequest(request, seeded())).toMatchObject({ kind: "unknown", reason: "tiered" });
  });
  it("a price the user filled in the model catalog wins, with no snapshot date", () => {
    const catalog = seeded();
    const model = catalog.models.find((m) => m.vendorKey === "apimart" && m.modelKey === "doubao-seedance-2.5")!;
    model.pricing = { cost: 42, enabled: true, specCosts: [] };
    expect(quoteFinalRequest(t2v, catalog)).toMatchObject({ kind: "estimate", origin: "catalog", unit: "usd", credits: 42, usd: 4.2 });
    model.pricing = { cost: 42, enabled: false, specCosts: [] };
    expect(quoteFinalRequest(t2v, catalog)).toMatchObject({ kind: "estimate", origin: "snapshot", unit: "usd" });
  });
  it("never quotes a relay or other vendor as APIMart", () => {
    const catalog = seeded();
    catalog.vendors.find((v) => v.key === "apimart")!.baseUrlHint = "https://relay.example/v1";
    expect(quoteFinalRequest(t2v, catalog)).toBeNull();
    expect(quoteFinalRequest({ ...t2v, vendorKey: "kie" }, seeded())).toBeNull();
  });
  it("an official APIMart request the price list cannot cover (custom transform) is unknown/not-listed, not silence", () => {
    const catalog = seeded();
    const mapping = catalog.mappings.find((m) => m.vendorKey === "apimart" && m.modelKey === "doubao-seedance-2.5" && m.taskKind === "text_to_video" && m.create)!;
    mapping.create!.request_transform = "custom-price-changing-operation";
    expect(quoteFinalRequest(t2v, catalog)).toMatchObject({ kind: "unknown", reason: "not-listed" });
  });
  it("is deterministic offline: no network call is made", () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => { throw new Error("network used"); }) as typeof fetch;
    try { expect(quoteFinalRequest(t2v, seeded())).not.toBeNull(); } finally { globalThis.fetch = original; }
  });
});

describe("pricing chain vendor-agnostic invariant", () => {
  it("VendorPriceQuoteAmount 闭合 4 分支类型合同（check:test-types 守全量编译期反例不可表达）", () => {
    const usdOnly: VendorPriceQuote = { kind: "estimate", origin: "snapshot", unit: "usd", usd: 0.2, asOf: "2026-12-15", source: "s" };
    const usdWithCredits: VendorPriceQuote = { kind: "estimate", origin: "snapshot", unit: "usd", usd: 0.2, credits: 2, creditsConversionAsOf: "2026-11-23", asOf: "2026-12-15", source: "s" };
    const creditsOnly: VendorPriceQuote = { kind: "estimate", origin: "snapshot", unit: "credits", credits: 153, asOf: "2026-12-15", source: "s" };
    const creditsWithUsd: VendorPriceQuote = { kind: "estimate", origin: "snapshot", unit: "credits", credits: 153, usd: 7.65, usdConversionAsOf: "2026-12-01", asOf: "2026-12-15", source: "s" };
    expect([usdOnly.unit, usdWithCredits.unit, creditsOnly.unit, creditsWithUsd.unit]).toEqual(["usd", "usd", "credits", "credits"]);

    // @ts-expect-error unit:"credits" 只带 usd 缺 credits
    const bad1: VendorPriceQuote = { kind: "estimate", origin: "snapshot", unit: "credits", usd: 1, usdConversionAsOf: "2026-12-01", asOf: "2026-12-15", source: "s" };
    // @ts-expect-error unit:"credits" 带 credits + usd 但缺 usdConversionAsOf
    const bad2: VendorPriceQuote = { kind: "estimate", origin: "snapshot", unit: "credits", credits: 10, usd: 1, asOf: "2026-12-15", source: "s" };
    // @ts-expect-error unit:"usd" 缺金额
    const bad3a: VendorPriceQuote = { kind: "estimate", origin: "snapshot", unit: "usd", asOf: "2026-12-15", source: "s" };
    // @ts-expect-error unit:"credits" 缺金额
    const bad3b: VendorPriceQuote = { kind: "estimate", origin: "snapshot", unit: "credits", asOf: "2026-12-15", source: "s" };
    // @ts-expect-error unit:"usd" 带 usd + credits 但缺 creditsConversionAsOf
    const bad4: VendorPriceQuote = { kind: "estimate", origin: "snapshot", unit: "usd", usd: 0.2, credits: 2, asOf: "2026-12-15", source: "s" };
    // @ts-expect-error unit:"usd" 误带 usdConversionAsOf
    const bad5: VendorPriceQuote = { kind: "estimate", origin: "snapshot", unit: "usd", usd: 0.2, usdConversionAsOf: "2026-12-01", asOf: "2026-12-15", source: "s" };
    // @ts-expect-error unit:"usd" 只有 creditsConversionAsOf 没有 credits
    const bad5b: VendorPriceQuote = { kind: "estimate", origin: "snapshot", unit: "usd", usd: 0.2, creditsConversionAsOf: "2026-11-23", asOf: "2026-12-15", source: "s" };
    // @ts-expect-error 缺 unit
    const bad6a: VendorPriceQuote = { kind: "estimate", origin: "snapshot", usd: 0.2, asOf: "2026-12-15", source: "s" };
    // @ts-expect-error 非法 unit:"eur"
    const bad6b: VendorPriceQuote = { kind: "estimate", origin: "snapshot", unit: "eur", usd: 0.2, asOf: "2026-12-15", source: "s" };
    // @ts-expect-error origin:"snapshot" 缺 asOf
    const bad7: VendorPriceQuote = { kind: "estimate", origin: "snapshot", unit: "usd", usd: 0.2, source: "s" };
    // @ts-expect-error VendorPriceSnapshot 缺 unit
    const bad8a: VendorPriceSnapshot = { asOf: "2026-12-15", source: { list: "l", model: "m" }, models: {} };
    // @ts-expect-error VendorPriceSnapshot 缺 asOf
    const bad8b: VendorPriceSnapshot = { unit: "credits", source: { list: "l", model: "m" }, models: {} };
    expect([bad1, bad2, bad3a, bad3b, bad4, bad5, bad5b, bad6a, bad6b, bad7, bad8a, bad8b]).toHaveLength(12);
  });

  it("runtime pricing chain files contain zero hardcoded vendor names", () => {
    const root = path.resolve(__dirname, "../../..");
    const files = [
      "electron/catalog/priceSnapshotShape.ts",
      "electron/shared/contracts/vendorPricePreview.ts",
      "electron/ai/onboarding/vendorPriceRequest.ts",
      "electron/ai/onboarding/vendorPricePreview.ts",
      "src/workbench/generationCanvas/spend/useNodePricePreview.ts",
      "src/workbench/generationCanvas/spend/sendCostFormat.ts",
      "src/workbench/generationCanvas/spend/useSendCost.ts",
    ];
    for (const file of files) {
      const source = fs.readFileSync(path.join(root, file), "utf8");
      expect(source.match(/\b(apimart|kie|volcengine|minimax|higgsfield|runway|replicate|fal)\b/gi), file).toBeNull();
    }
  });
});

describe("Metaso video credits from the final request", () => {
  const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "seed").state;
  function quote(modelKey: string, resolution: string, duration: number, archetypeInput?: Record<string, string[] | undefined>) {
    return quoteFinalRequest({ vendorKey: "metaso", request: {
      kind: archetypeInput ? "image_to_video" : "text_to_video", prompt: "",
      extras: { modelKey, resolution, duration, ...(archetypeInput ? { modeId: "ref", archetypeInput } : {}),
        ...(modelKey === "happywan" ? { model_parameters: { seed: 0, generate_audio: false, output_format: "mp4" } } : {}) },
    } }, catalog);
  }
  it.each([
    ["happywan", "480p", 5, 131.15], ["happywan", "720p", 45, 2295.45],
    ["seedance-2.0-mini", "720p", 10, 552.3], ["seedance-2.0-fast", "480p", 10, 480.9],
    ["seedance-2.0", "4k", 5, 4357.4], ["seedance-2.0", "720p", 10, 1713.9],
    ["seedance-2.5", "720p", 30, 7821.6],
  ] as const)("quotes %s %s exactly with or without stills and defers media input", (modelKey, resolution, duration, credits) => {
    const images = { reference_image_urls: ["https://example.invalid/still.png"] };
    for (const refs of [undefined, images]) {
      const result = quote(modelKey, resolution, duration, refs);
      expect(result).toMatchObject({ kind: "estimate", unit: "credits", origin: "snapshot" });
      if (result?.kind === "estimate") {
        expect(result.credits).toBeCloseTo(credits, 2);
        expect(result.durationMultiplier).toBeUndefined();
      }
    }
    for (const refs of [{ reference_video_urls: ["https://example.invalid/v.mp4"] },
      { ...(modelKey.startsWith("seedance-2.0") ? images : {}), reference_audio_urls: ["https://example.invalid/a.mp3"] }]) {
      expect(quote(modelKey, resolution, duration, refs)).toMatchObject({ kind: "unknown", reason: "input-media", asOf: "2026-12-16" });
    }
  });

  it("keeps model quoteSource.asOf on unknown branches such as missing required frame", () => {
    for (const modelKey of ["happywan", "seedance-2.5"] as const) {
      expect(quoteFinalRequest({
        vendorKey: "metaso",
        request: { kind: "image_to_video", prompt: "", extras: { modelKey, modeId: "first", resolution: "720p", duration: 5 } },
      }, catalog)).toMatchObject({ kind: "unknown", reason: "auto-param", asOf: "2026-12-16" });
    }
  });
});
