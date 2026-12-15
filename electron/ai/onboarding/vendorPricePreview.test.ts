import { describe, expect, it } from "vitest";
import { applyBuiltinSeeds } from "../../catalog/seedBuiltins";
import { parsePriceSnapshot, type PriceSnapshotFile, type SnapshotModelRow, type VendorPriceSnapshot } from "../../catalog/priceSnapshotShape";
import priceSnapshotJson from "../../catalog/priceSnapshot.json";
import { priceFromSnapshot, quoteFinalRequest } from "./vendorPricePreview";
import { createGenerationNode } from "../../../src/workbench/generationCanvas/model/graphOps";
import { priceRequest } from "../../../src/workbench/generationCanvas/spend/useNodePricePreview";
import type { VendorPriceQuery, VendorPriceRequest } from "../../shared/contracts/vendorPricePreview";

// 价格的唯一主人：按最终请求体报价，读入仓的带日期快照，不联网。
// 反例（每条都做过「改坏 → 红、还原 → 绿」，日志见 PR 正文）：
//   把 priceFromSnapshot 里 `hasImageRefs` 那段删掉（带参考图又回到 null / 照常报精确价）→「带参考图」几条红；
//   把「模型不在快照」改回 null → not-listed 那条红；把目录价分支删掉 → 目录价那条红。

const AS_OF = "2026-12-14";
const unit = (over: Partial<Extract<SnapshotModelRow, { billing: "per-unit" }>> = {}): SnapshotModelRow => ({
  billing: "per-unit", category: "video", usdPerUnit: { "480p": 0.1, "720p": 0.2, "1080p": 0.5 },
  hasInputTier: false, imageRefKeepsTier: false, tokenSettledTiers: [], ...over,
});
const snapshotOf = (models: Record<string, SnapshotModelRow>): VendorPriceSnapshot => ({
  asOf: AS_OF, source: { list: "https://x/list", model: "https://x/model/<id>" }, models,
});
const q: VendorPriceQuery = { vendorKey: "apimart", kind: "video", modelId: "m", referenceCount: 0, hasVideoInput: false,
  durationSec: 5, count: 1, resolution: "720p", hasAudio: false };

describe("committed snapshot", () => {
  it("parses through the validator and is dated", () => {
    const file = parsePriceSnapshot(priceSnapshotJson);
    expect(file.vendors.apimart?.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Object.keys(file.vendors.apimart!.models).length).toBeGreaterThan(50);
  });
  it("a bad row throws instead of being silently dropped", () => {
    const bad = JSON.parse(JSON.stringify(priceSnapshotJson)) as PriceSnapshotFile;
    (bad.vendors.apimart!.models as Record<string, unknown>)["zz"] = { billing: "per-unit" };
    expect(() => parsePriceSnapshot(bad)).toThrow();
  });
});

describe("priceFromSnapshot (pure)", () => {
  const snap = snapshotOf({ m: unit() });
  it("plain video: exact price × seconds, dated", () => {
    const r = priceFromSnapshot(q, snap);
    expect(r).toMatchObject({ kind: "estimate", origin: "snapshot", asOf: AS_OF });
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
    expect(priceFromSnapshot({ ...q, referenceCount: 1 }, snap)).toMatchObject({ kind: "lower-bound", usd: expect.closeTo(1, 9), asOf: AS_OF });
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
    const plain = snapshotOf({ m: unit({ category: "image", usdPerUnit: { "2k": 0.03 } }) });
    expect(priceFromSnapshot({ ...img, count: 2 }, plain)).toMatchObject({ kind: "estimate", usd: expect.closeTo(0.06, 9) });
    expect(priceFromSnapshot({ ...img, referenceCount: 1 }, plain)).toMatchObject({ kind: "unknown", reason: "input-media" });
    const fee = snapshotOf({ m: unit({ category: "image", usdPerUnit: { "2k": 0.03 }, inputImageUsd: 0.006 }) });
    expect(priceFromSnapshot({ ...img, referenceCount: 1 }, fee)).toMatchObject({ kind: "lower-bound" });
  });
});

describe("quoteFinalRequest (by the final request body)", () => {
  // 种子行是共享对象：测试要改它，先深拷贝，免得上一条的改动漏到下一条。
  const seeded = () => structuredClone(applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-11-08T00:00:00Z").state);
  const t2v: VendorPriceRequest = { vendorKey: "apimart", request: { kind: "text_to_video", prompt: "",
    extras: { modelKey: "doubao-seedance-2.5", archetype: { id: "seedance-2.5-apimart", modeId: "t2v" },
      archetypeInput: { resolution: "720p", duration: 5, generate_audio: true } } } };

  it("Seedance 2.5 text-to-video: a dated estimate from the snapshot", () => {
    expect(quoteFinalRequest(t2v, seeded())).toMatchObject({ kind: "estimate", origin: "snapshot", asOf: expect.stringMatching(/^\d{4}-/) });
  });
  it("Seedance 2.5 image-to-video with a reference image: lower bound (the old code returned nothing)", () => {
    const node = createGenerationNode({ id: "n", kind: "video", prompt: "go" });
    node.meta = { modelVendor: "apimart", vendor: "apimart", modelKey: "doubao-seedance-2.5", referenceImageUrls: ["nomi-local://asset/first.png"],
      archetype: { id: "seedance-2.5-apimart", modeId: "i2v" }, archetypeInput: { resolution: "720p", duration: 5, generate_audio: true } };
    const request = priceRequest(node, { nodes: [node], edges: [] })!;
    expect(request.request.kind).toBe("image_to_video");
    const r = quoteFinalRequest(request, seeded());
    expect(r).toMatchObject({ kind: "lower-bound", origin: "snapshot" });
  });
  it("Seedance 2.5 with a reference video is unknown/input-media, never a number", () => {
    const catalog = seeded();
    const mapping = catalog.mappings.find((m) => m.vendorKey === "apimart" && m.modelKey === "doubao-seedance-2.5" && m.taskKind === "text_to_video" && m.create)!;
    mapping.create!.body = { ...(mapping.create!.body as object), reference_video_urls: ["clip.mp4"] };
    expect(quoteFinalRequest(t2v, catalog)).toMatchObject({ kind: "unknown", reason: "input-media" });
  });
  it("Seedance 2.5 on automatic duration is unknown/auto-param", () => {
    const auto = { ...t2v, request: { ...t2v.request, extras: { ...t2v.request.extras, archetypeInput: { resolution: "720p", duration: -1, generate_audio: true } } } };
    expect(quoteFinalRequest(auto, seeded())).toMatchObject({ kind: "unknown", reason: "auto-param" });
  });
  it("a model that is in the catalog but not in the snapshot is unknown/not-listed", () => {
    const empty: PriceSnapshotFile = { schema: 1, vendors: { apimart: snapshotOf({}) } };
    expect(quoteFinalRequest(t2v, seeded(), empty)).toEqual({ kind: "unknown", reason: "not-listed", asOf: AS_OF });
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
    expect(quoteFinalRequest(t2v, catalog)).toMatchObject({ kind: "estimate", origin: "catalog", credits: 42, usd: 4.2 });
    model.pricing = { cost: 42, enabled: false, specCosts: [] };
    expect(quoteFinalRequest(t2v, catalog)).toMatchObject({ kind: "estimate", origin: "snapshot" });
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
