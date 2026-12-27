import { describe, expect, it } from "vitest";
import { applyBuiltinSeeds } from "../../catalog/seedBuiltins";
import type { CatalogState } from "../../catalog/types";
import type { VendorPriceRequest } from "../../shared/contracts/vendorPricePreview";
import { sumPricesByUnit, type PricedItem } from "../../shared/contracts/vendorPriceTotals";
import { priceTotalsText, sendCostAmountText, sendCostPrinted } from "../../../src/workbench/generationCanvas/spend/sendCostFormat";
import { priceRequest } from "../../../src/workbench/generationCanvas/spend/useNodePricePreview";
import { createGenerationNode } from "../../../src/workbench/generationCanvas/model/graphOps";
import i18n from "../../../src/i18n";
import { quoteFinalRequest, REWRITE_OUTPUT_TOKENS } from "./vendorPricePreview";

// 点 N 这一下约多少：只给人看的粗估。它加进来之后，确认卡、发送键、批量条、助手面板的数一个字都不能变。

const catalog: CatalogState = structuredClone(applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-12-27T00:00:00Z").state);
const rewrite = (modelKey: string, prompt = "雨夜的站台", kind = "prompt_refine", vendorKey = "apimart"): VendorPriceRequest =>
  ({ vendorKey, request: { kind: kind as VendorPriceRequest["request"]["kind"], prompt, extras: { modelKey } } });
const row = (modelKey: string) => catalog.models.find((m) => m.vendorKey === "apimart" && m.modelKey === modelKey)!;

const translator = (locale: string) => i18n.getFixedT(locale) as unknown as Parameters<typeof sendCostAmountText>[1];
const zh = translator("zh-CN");
const en = translator("en");
/** 同一台 APIMart 上，发送键要报的那一份。 */
const sent = quoteFinalRequest({ vendorKey: "apimart", request: { kind: "text_to_video", prompt: "",
  extras: { modelKey: "doubao-seedance-2.5", archetype: { id: "seedance-2.5-apimart", modeId: "t2v" },
    archetypeInput: { resolution: "720p", duration: 5, generate_audio: true } } } }, catalog);

describe("帮写、改写一次约多少", () => {
  it("字数乘目录里的单价：发出去多少现成，写回来按常量", () => {
    // Gemini 4 Neon：每百万字进 2.4、出 12 美元。5 个汉字 15 个字节，算 5 个。
    const usd = (5 * 2.4 + REWRITE_OUTPUT_TOKENS * 12) / 1_000_000;
    const price = quoteFinalRequest(rewrite("gemini-4-neon"), catalog);
    expect(price).toMatchObject({ kind: "rough", mediaKind: "text", unit: "usd", source: row("gemini-4-neon").tokenPricing!.source.url });
    if (price?.kind !== "rough" || price.unit !== "usd") throw new Error("应当是美元粗估");
    expect(price.usd).toBeCloseTo(usd, 10);
    expect(price.credits).toBeCloseTo(usd * 10, 10);
    expect(sendCostAmountText(price, zh, "zh-CN", "credits")).toBe("≈0.36 积分");
    expect(sendCostAmountText(price, en, "en", "credits")).toBe("≈0.36 Credits");
  });

  it("本机真扣过费的那 8 次，哪次都不比约价贵出一成", () => {
    for (const output of [115, 253, 378, 539, 1381, 2109, 2462, 2995]) expect(output).toBeLessThanOrEqual(REWRITE_OUTPUT_TOKENS * 1.1);
  });

  it("没有单价的回空，不写未知；聊天照旧不报；看图写字按读一张图报，不套帮写的用量", () => {
    const { tokenPricing: _, ...unpriced } = row("gemini-4-neon");
    const without = { ...catalog, models: catalog.models.map((m) => (m === row("gemini-4-neon") ? unpriced : m)) };
    expect(quoteFinalRequest(rewrite("gemini-4-neon"), without)).toBeNull();
    expect(quoteFinalRequest(rewrite("no-such-model"), catalog)).toBeNull();
    expect(quoteFinalRequest(rewrite("gemini-4-neon", "雨夜", "chat"), catalog)).toBeNull();
    // 读一张图实测 1178 进、1160 出（拆片逐镜读画面量的），乘这一行的官方单价；和提示词多长无关。
    const { inputPerMTokUsd, outputPerMTokUsd } = row("gemini-4-neon").tokenPricing!;
    for (const prompt of ["雨夜", "雨夜".repeat(500)]) {
      expect(quoteFinalRequest(rewrite("gemini-4-neon", prompt, "image_to_prompt"), catalog)).toMatchObject({
        kind: "rough", mediaKind: "image", perCall: true, usd: expect.closeTo((1178 * inputPerMTokUsd + 1160 * outputPerMTokUsd) / 1e6, 8),
      });
    }
  });

  it("同一台 APIMart：发送键写什么单位，气泡就写什么单位", () => {
    const tip = quoteFinalRequest(rewrite("gemini-4-neon"), catalog);
    if (sent?.kind !== "estimate" || tip?.kind !== "rough") throw new Error("应当一份约价、一份粗估");
    for (const [locale, t] of [["zh-CN", zh], ["en", en]] as const) {
      // 积分在键上画成硬币（unit = credits），气泡只能放字，写出来。
      for (const [unit, mark] of [["credits", t("generationCommon.composer.sendCost.unitCredits")], ["cny", "¥"], ["usd", "$"]] as const) {
        expect(sendCostPrinted(sent, locale, unit, t).unit).toBe(unit);
        expect(sendCostAmountText(tip, t, locale, unit)).toContain(mark);
        if (unit !== "credits") expect(sendCostPrinted(sent, locale, unit, t).text).toContain(mark);
      }
    }
  });

  it("一批里有文字也有图：合计和「估不出几个」跟文字那项是空的时候逐字一样，画布上的文字卡根本不问价", () => {
    expect(sent).toMatchObject({ kind: "estimate" });
    const batch = (text: PricedItem["price"]) => sumPricesByUnit([{ vendorKey: "apimart", price: sent }, { vendorKey: "apimart", price: text }]);
    const priced = batch(quoteFinalRequest(rewrite("gemini-4-neon"), catalog));
    expect(priced).toEqual(batch(null));
    for (const [locale, t] of [["zh-CN", zh], ["en", en]] as const) for (const unit of ["credits", "cny", "usd"] as const) {
      expect(priceTotalsText(priced, locale, unit, t)).toEqual(priceTotalsText(batch(null), locale, unit, t));
    }
    const text = createGenerationNode({ id: "t", kind: "text", title: "旁白" });
    expect(priceRequest(text, { nodes: [text], edges: [] } as never)).toBeNull();
  });
});
