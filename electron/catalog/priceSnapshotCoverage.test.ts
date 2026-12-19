import { describe, expect, it } from "vitest";
import gaps from "../../scripts/price-unknown-gap-baseline.json";
import { priceFromSnapshot, quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import type { VendorPricePreview, VendorPriceRequest } from "../shared/contracts/vendorPricePreview";
import { modeTransportFor, resolveModelArchetype } from "../shared/modelArchetypes";
import { findArchetypeMode } from "../shared/videoCapabilities/sampleMode";
import { applyBuiltinSeeds } from "./seedBuiltins";
import { parsePriceSnapshot } from "./priceSnapshotShape";
import snapshot from "./priceSnapshot.json";

const { vendors } = parsePriceSnapshot(snapshot);
// 和 gen-model-facts.mjs 的 collectActiveBuiltinModels 同源，包含别名和样片执行行。
const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-12-20T00:00:00Z").state;

function numeric(price: VendorPricePreview | null, id: string) {
  if (!price || price.kind === "unknown" || price.kind === "local") throw new Error(`${id}: ${JSON.stringify(price)}`);
  const amount = price.unit === "usd" ? price.usd : price.credits;
  expect(Number.isFinite(amount) && amount > 0, id).toBe(true);
}

describe("default media price coverage", () => {
  it("prices every snapshot row, including the entire token and tiered inventory", () => {
    const classes = { token: 0, tiered: 0 };
    for (const [vendorKey, vendor] of Object.entries(vendors)) {
      for (const [modelId, row] of Object.entries(vendor.models)) {
        const id = vendorKey + "/" + modelId;
        const preview = priceFromSnapshot({ vendorKey, modelId, kind: row.category, count: 1, referenceCount: 0 }, vendor);
        numeric(preview, id);
        if (row.billing === "tiered" || row.billing === "token") {
          expect(preview, id).toMatchObject({ kind: "rough", sourceReason: row.billing, basis: row.roughEstimate?.basis });
          if (vendorKey === "apimart") classes[row.billing]++;
        }
      }
    }
    expect(classes.token).toBeGreaterThanOrEqual(17);
    expect(classes.tiered).toBeGreaterThanOrEqual(12);
  });

  it("runs every active image/video default through the real mappings and rejects new or stale gaps", () => {
    const unknown: string[] = [];
    const visited = new Set<string>();
    for (const model of catalog.models) {
      const { vendorKey, modelKey, kind } = model;
      if (!vendors[vendorKey] || (kind !== "video" && kind !== "image")) continue;
      const id = vendorKey + "/" + modelKey;
      visited.add(id);
      const archetype = resolveModelArchetype(model, { variant: { variantId: undefined, modelId: modelKey } });
      const mode = archetype && findArchetypeMode(archetype, archetype.defaultModeId);
      // 只填必需输入，不替档案挑计费参数。无文生方式的行仍走默认图生 / 参考方式。
      const extras: Record<string, unknown> = { modelKey };
      if (mode?.params.some(param => param.key === "source_task_id")) extras.source_task_id = "source-job";
      const image = "https://example.invalid/still.png";
      if (mode?.slots.some(slot => slot.kind === "first_frame" && slot.min)) extras.firstFrameUrl = image;
      if (mode?.slots.some(slot => slot.kind === "image_ref" && slot.min)) extras.referenceImageUrls = [image];
      const taskKind = modeTransportFor(mode, archetype, vendorKey) ?? (kind === "video" ? "text_to_video" : "text_to_image");
      const payload: VendorPriceRequest = { vendorKey, request: { kind: taskKind, prompt: extras.source_task_id ? "" : "Waves", extras } };
      const price = quoteFinalRequest(payload, catalog);
      if (price?.kind === "unknown") {
        expect(price.reason, id).toBe("not-listed");
        expect(vendors[vendorKey]!.models[modelKey], id).toBeUndefined();
        unknown.push(id);
      } else numeric(price, id);
    }
    expect(visited.size).toBeGreaterThanOrEqual(69);
    // 逐项相等，禁止空循环、重复登记、意外新增和已经恢复的旧豁免。
    expect(unknown.sort()).toEqual(gaps);
  });
});
