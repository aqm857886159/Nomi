import { describe, expect, it } from "vitest";
import { priceFromSnapshot, quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import { renderFinalPriceRequest } from "../ai/onboarding/vendorPriceRequest";
import { createGenerationNode } from "../../src/workbench/generationCanvas/model/graphOps";
import i18n from "../../src/i18n";
import { sendCostPillText, sendCostRoughPrinted, type PriceTranslate } from "../../src/workbench/generationCanvas/spend/sendCostFormat";
import { priceRequest } from "../../src/workbench/generationCanvas/spend/useNodePricePreview";
import { ensureArchetypeNodeMeta } from "../../src/workbench/generationCanvas/nodes/controls/archetypeMeta";
import { getArchetypeById } from "../shared/modelArchetypes/builtInCatalog";
import type { ActiveBuiltinCatalog } from "../shared/activeBuiltinCatalog.generated";
import type { VendorPricePreview, VendorPriceRequest } from "../shared/contracts/vendorPricePreview";
import { modeTransportFor, resolveModelArchetype } from "../shared/modelArchetypes";
import { findArchetypeMode } from "../shared/videoCapabilities/sampleMode";
import { applyBuiltinSeeds } from "./seedBuiltins";
import { parsePriceSnapshot, snapshotModelId } from "./priceSnapshotShape";
import snapshot from "./priceSnapshot.json";

const tOf = (locale: string) => i18n.getFixedT(locale) as unknown as PriceTranslate;

const { vendors } = parsePriceSnapshot(snapshot);
// 和 gen-model-facts.mjs 的 collectActiveBuiltinModels 同源，包含别名和样片执行行。
const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-12-20T00:00:00Z").state;

// 例外必须逐行列出，不能按快照类型自动豁免，否则正式价被降级也会通过。
type ApimartModel = ActiveBuiltinCatalog["apimart"]["image" | "video"];
type Exception = { reason: string } & (
  | { type: "token"; billing: "token" | "size-quality"; expected: "official-token" }
  | { type: "unquoted"; billing: "tiered"; expected: "official-tier" }
  | { type: "unquoted"; billing: "per-unit"; expected: "lower-bound" | "flag-assumed" }
);
const token = (reason: string) => ({ type: "token", billing: "token", expected: "official-token", reason } as const);
const autoSize = { type: "token", billing: "size-quality", expected: "official-token",
  reason: "按 token 结算，自动比例由上游选择，尺寸 × 质量表没有 auto 比例。" } as const;
const tier = (reason: string) => ({ type: "unquoted", billing: "tiered", expected: "official-tier", reason } as const);
const exceptions = new Map<string, Exception>(Object.entries({
  "gpt-image-2.5-flare": autoSize,
  "gpt-image-2.5-sunburst": autoSize,
  "gpt-image-2.6-flare": autoSize,
  "gpt-image-2.6-sunburst": autoSize,
  "gemini-nano-banana-2.1": token("输出分辨率仅确定预扣，按实际 token 用量结算。"),
  "gemini-nano-banana-3": token("文本、推理和图片按各自 token 用量结算。"),
  "gemini-3.1-flash-lite-image": token("按 token 计价，仅有基础预扣金额。"),
  "gemini-omni-1.2-flash": token("视频有分辨率预扣档，结算还需实际 token 用量。"),
  "kling-v3": tier("模式和声音组合只有分档参考表，标准价和升级价分列。"),
  "happywan-prime": tier("2026-12-25 起新增 4K-HDR 分档表（SDR/HDR 与输入档分列），快照按官方分档参考价展示。"),
  "Omni-Flash-Ext": tier("按清晰度和时长组合预扣，按次表只作参考。"),
  "pixverse-v6": tier("声音升级档和基础分辨率档分列，快照只提供分档参考。"),
  "pixverse-v6-max": tier("Max 使用独立的声音和清晰度分档参考表。"),
  "veo3.1-fast-official": tier("官方快速通道只有音视频组合档参考价。"),
  "veo3.1-quality-official": tier("官方高质通道只有音视频组合档参考价。"),
  "viduq3": { type: "unquoted", billing: "per-unit", expected: "lower-bound",
    reason: "必须提供参考图，未核实图片输入费用，只有输出下限。" },
  "MiniMax-H3-Regeneration": { type: "unquoted", billing: "per-unit", expected: "flag-assumed",
    reason: "再生成只提交来源任务号，缺少计费所需的原片时长。" },
} satisfies Partial<Record<ApimartModel, Exception>>));

function numeric(price: VendorPricePreview | null, id: string) {
  if (!price || price.kind === "unknown" || price.kind === "local") throw new Error(`${id}: ${JSON.stringify(price)}`);
  const amount = price.unit === "usd" ? price.usd : price.credits;
  expect(Number.isFinite(amount) && amount > 0, id).toBe(true);
}

function imageNodeRequest(modelKey: ApimartModel, archetypeId: string = modelKey) {
  const node = createGenerationNode({ id: "image", kind: "image", prompt: "Waves" });
  node.meta = { modelVendor: "apimart", modelKey, archetype: { id: archetypeId, modeId: "t2i" } };
  return priceRequest(node, { nodes: [node], edges: [] })!;
}

describe("default media price coverage", () => {
  it("prices every snapshot row, including the entire token and tiered inventory", () => {
    const classes = { token: 0, tiered: 0 };
    for (const [vendorKey, vendor] of Object.entries(vendors)) {
      for (const [modelId, row] of Object.entries(vendor.models)) {
        const id = vendorKey + "/" + modelId;
        // 按分钟的档位和时长上限来自实际生成请求，不能只凭型号猜。
        const preview = row.billing === "per-minute"
          ? quoteFinalRequest({ vendorKey, request: { kind: "text_to_audio", prompt: "Waves", extras: { modelKey: modelId, modeId: "generate" } } }, catalog)
          : priceFromSnapshot({ vendorKey, modelId, kind: row.category, count: 1, referenceCount: 0 }, vendor);
        if (row.billing === "per-minute") expect(preview, id).toMatchObject({ kind: "upper-bound", origin: "snapshot" });
        numeric(preview, id);
        if (row.billing === "tiered" || row.billing === "token") {
          expect(preview, id).toMatchObject({ kind: "rough", sourceReason: row.billing, basis: row.roughEstimate?.basis });
          if (vendorKey === "apimart") classes[row.billing]++;
        }
      }
    }
    expect(classes.token).toBeGreaterThanOrEqual(17);
    expect(classes.tiered).toBeGreaterThanOrEqual(13);
  });

  it.each([
    ["doubao-seedream-4.5", "seedream-4.5", { size: "1:1", resolution: "2K" }, 0.026, "约 0.26 积分"],
    ["flux-3-image", "flux-3-image", { aspect_ratio: "auto", resolution: "1k", grounding: true }, 0.048, "约 0.48 积分"],
  ] as const)("prints the default %s credit quote in words", (modelKey, model, fields, usd, credits) => {
    const payload = imageNodeRequest(modelKey, modelKey === "doubao-seedream-4.5" ? "seedream" : modelKey);
    expect(renderFinalPriceRequest(payload, catalog)).toMatchObject({ body: { model, ...fields } });
    const price = quoteFinalRequest(payload, catalog);
    expect(price).toMatchObject({ kind: "estimate", origin: "snapshot", usd });
    if (price?.kind === "estimate") expect(sendCostPillText(price, "zh-CN", "credits", tOf("zh-CN"))).toBe(credits);
  });

  it("keeps Sunburst auto distinct from the published 1:1 output price at the same 1K quality", () => {
    const modelKey = "gpt-image-2.6-sunburst";
    const payload = imageNodeRequest(modelKey);
    expect(renderFinalPriceRequest(payload, catalog)).toMatchObject({ body: { model: modelKey, size: "auto", resolution: "1k", quality: "medium" } });
    expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: "rough", basis: "official-token", sourceReason: "token", usd: 0.034776 });
    const explicit = (size: string) => quoteFinalRequest({ ...payload, request: {
      ...payload.request, extras: { ...payload.request.extras, size },
    } }, catalog);
    expect(explicit("1:1")).toMatchObject({ kind: "output-estimate", usd: 0.034776 });
    expect(explicit("16:9")).toMatchObject({ kind: "output-estimate", usd: 0.022176 });
  });

  it.each([
    ["grok-imagine-1.5-video-apimart", "grok-imagine-1.5-video-ext", 6 * 0.0102],
    ["kling-v4-flash", "kling-v4-flash", 5 * 0.0857144],
    ["muse-video-ext", "muse-video-ext", 10 * 0.012],
  ] as const)("uses the published default video tier for %s", (modelKey, wire, usd) => {
    const payload: VendorPriceRequest = { vendorKey: "apimart", request: { kind: "text_to_video", prompt: "Waves", extras: { modelKey } } };
    expect(renderFinalPriceRequest(payload, catalog)).toMatchObject({ body: { model: wire } });
    expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: "estimate", usd, source: expect.stringContaining("?model=" + modelKey) });
  });

  it("keeps a real token-only default visibly approximate", () => {
    const modelKey = "gemini-nano-banana-2.1";
    expect(vendors.apimart!.models[modelKey]?.billing).toBe("token");
    const price = quoteFinalRequest({ vendorKey: "apimart", request: {
      kind: "text_to_image", prompt: "Waves", extras: { modelKey },
    } }, catalog);
    expect(price).toMatchObject({ kind: "rough", basis: "official-token", sourceReason: "token", usd: 0.02688 });
    if (price?.kind === "rough") expect(sendCostRoughPrinted(price, "en", "credits", tOf("en")).text).toBe("about 0.27 credits");
  });

  it.each([
    ["apimart", "Omni-Flash-Ext", "rough", { modelKey: "Omni-Flash-Ext" }],
    ["apimart", "veo3.1-fast", "estimate", { modelKey: "veo3.1-fast" }],
    ["apimart", "veo3.1-quality", "estimate", { modelKey: "veo3.1-fast", archetype: { id: "veo-3.1", modeId: "t2v", variantId: "quality" } }],
    ["metaso", "MiniMax-H3-Regeneration", "rough", { modelKey: "MiniMax-H3-Regeneration", source_task_id: "source-job" }],
  ] as const)("prices %s/%s through its catalog mapping", (vendorKey, modelId, kind, extras) => {
    const price = quoteFinalRequest({ vendorKey, request: {
      kind: "text_to_video", prompt: "source_task_id" in extras ? "" : "Waves", extras,
    } }, catalog);
    numeric(price, vendorKey + "/" + modelId);
    expect(price).toMatchObject({ kind, origin: "snapshot" });
    if (vendorKey === "apimart") expect(price).toHaveProperty("source", expect.stringContaining("?model=" + modelId));
  });

  it("requires exact APIMart defaults except documented token or unquoted models, with zero gaps", () => {
    const unknown: string[] = [];
    const nonExact: string[] = [];
    const unused = new Set(exceptions.keys());
    const visited = new Set<string>();
    for (const model of catalog.models) {
      const { vendorKey, modelKey, kind } = model;
      if (kind !== "video" && kind !== "image") continue;
      if (vendorKey !== "apimart" && !vendors[vendorKey]) continue;
      const snapshot = vendors[vendorKey]!;
      if (snapshot.coverage === "listed-models" && !snapshot.models[snapshotModelId(snapshot, modelKey)]) continue;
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
      if (vendorKey === "apimart") {
        const final = renderFinalPriceRequest(payload, catalog);
        if (!final || !("body" in final)) throw new Error(`${id} failed to render its default request`);
        const { body } = final;
        const row = vendors.apimart!.models[snapshotModelId(vendors.apimart!, final.modelId)];
        expect(row?.category, id).toBe(kind);
        const exception = exceptions.get(modelKey);
        const result = price?.kind === "rough" ? price.basis : price?.kind;
        if (exception) {
          unused.delete(modelKey);
          expect(exception.reason.trim(), id).not.toBe("");
          expect(price, id).toMatchObject({ origin: "snapshot", source: expect.any(String) });
          expect(row?.billing, id).toBe(exception.billing);
          expect(result, id).toBe(exception.expected);
        } else if (price?.kind !== "estimate" || price.origin !== "snapshot") {
          const spec = [body.size ?? body.aspect_ratio, body.resolution, body.quality, body.duration].filter(Boolean).join(" · ");
          nonExact.push(`${modelKey} [${spec}] → ${body.model}: ${price?.kind === "rough" ? `rough(${result})` : result}`);
        }
      }
      if (price?.kind === "unknown") unknown.push(id);
      else numeric(price, id);
    }
    expect([...visited].filter(id => id.startsWith("apimart/")).length).toBeGreaterThanOrEqual(61);
    expect([...unused]).toEqual([]);
    expect(visited.size).toBeGreaterThanOrEqual(69);
    expect(unknown).toEqual([]);
    expect(nonExact).toEqual([]);
  });
});

describe("Agnes Video 2.5 official per-second prices", () => {
  it("keeps other Agnes models outside the newly verified quote coverage", () => {
    expect(Object.keys(vendors.agnes!.models)).toEqual(["agnes-video-2.5"]);
    for (const modelKey of ["agnes-video-2.5-flash", "agnes-video-v2.0"]) {
      expect(quoteFinalRequest({ vendorKey: "agnes", request: { kind: "text_to_video", prompt: "Waves", extras: { modelKey } } }, catalog)).toBeNull();
    }
  });

  it("quotes the saved 960P canvas node using the same 720P request as generation", () => {
    const node = createGenerationNode({ id: "video", kind: "video", prompt: "Waves" });
    node.meta = ensureArchetypeNodeMeta({ modelVendor: "agnes", modelKey: "agnes-video-2.5", size: "960P", duration: "8" }, getArchetypeById("agnes-video-2.5")!)!;
    const payload = priceRequest(node, { nodes: [node], edges: [] })!;
    expect(renderFinalPriceRequest(payload, catalog)).toMatchObject({ body: { size: "720P", seconds: "8" } });
    expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: "estimate", unit: "usd", usd: 0.2 });
    expect(node.meta.size).toBe("960P");
  });

  it("uses the documented reference billing and does not claim a complete video-input quote", () => {
    const payload: VendorPriceRequest = { vendorKey: "agnes", request: {
      kind: "image_to_video", prompt: "Waves", extras: { modelKey: "agnes-video-2.5", mode: "reference", size: "1080P", duration: 8,
        archetypeInput: { mode: "reference", images: Array.from({ length: 6 }, (_, i) => `https://example.com/${i}.png`) } },
    } };
    expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: "estimate", usd: 0.325 });
    const videoReference: VendorPriceRequest = { ...payload, request: { ...payload.request,
      extras: { ...payload.request.extras, archetypeInput: { mode: "reference", videos: ["https://example.com/reference.mp4"] } },
    } };
    expect(quoteFinalRequest(videoReference, catalog)).toMatchObject({ kind: "rough", basis: "input-media-assumed" });
  });

  it.each([["720P", 0.025], ["1080P", 0.040], ["1K", 0.040], ["2K", 0.055]] as const)(
    "quotes the rendered %s tier at its published rate", (size, rate) => {
      const request: VendorPriceRequest = { vendorKey: "agnes", request: {
        kind: "text_to_video", prompt: "Waves", extras: { modelKey: "agnes-video-2.5", size, duration: 8, aspect_ratio: "1:1" },
      } };
      expect(renderFinalPriceRequest(request, catalog)).toMatchObject({ body: { seconds: "8", size } });
      expect(quoteFinalRequest(request, catalog)).toMatchObject({ kind: "estimate", unit: "usd", usd: 8 * rate });
    },
  );
});
