/**
 * 钱那一轴的对等（A4 对账）：同一个模型，**两把闸对「算不出价」给的是不是同一个答案**。
 *
 *   · 令牌闸（试跑／认证／视频拆解）：`spendQuote.ts quoteSpendLine` → 价目主人 `quoteFinalRequest`（A2.1 起，
 *     和发送键同一个函数）→ `spendGrant.ts` 的按单位分桶 + `unknownRemaining` 名额位。
 *   · 信封闸（Agent 付款卡／提交执行计划／MCP／全自动 Run）：
 *     `liveGenerationRuntime.ts` 的 `resolveShotPrice` → `vendorPricePreview.ts#resolveCatalogShotPrice` →
 *     信封上的 `price.maximum` +
 *     `productionGenerationAuthorization.ts countUnknownJobPrices`（只记目录自填价）。
 *
 * 两条必须同时成立：**算不出价不许折成 0**（0 是「免费」，不是「不知道」），
 * 且用户在目录里填的价两把闸给同一个数（令牌闸按原单位记：APIMart 带换算的那一支，`credits` 就是用户填的数）。
 * 只有公开价目、目录没填价的那一行，今天两把闸不同：令牌闸知道美元价，信封闸记「未知」——不折 0，A2.2 收成一份。
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", async () => {
  const nodeFs = await import("node:fs");
  const nodeOs = await import("node:os");
  const nodePath = await import("node:path");
  return electronStub(nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), "nomi-parity-spend-")));
});

import { seedParityCatalog } from "./generationParityTestUtils";

import { electronStub } from "./parityElectronMock";
import { quoteSpendLine } from "../spendQuote";
import { __resetSpendGrantsForTests, assertAndConsumeQuotedSpend, mintSpendGrant, SpendNotAuthorizedError } from "../spendGrant";
import { ledgerShotPriceOf } from "../productionRun/shotPricing";
import * as store from "../catalog/catalogStore";
import { createLiveGenerationRuntime } from "../capabilityCore/liveGenerationRuntime";
import type { GenerationProviderBootstrap } from "../capabilityCore/generationProviderBootstrap";
import { countUnknownJobPrices } from "../productionRun/productionGenerationAuthorization";
import { sumPricesByUnit } from "../shared/contracts/vendorPriceTotals";
import type { VendorPricePreview } from "../shared/contracts/vendorPricePreview";

const ROUGH = { vendorKey: "apimart", modelKey: "gpt-image-2-official" };
const PRICED = { vendorKey: "apimart", modelKey: "gpt-image-2", cost: 0.3 };
const SNAPSHOT_ONLY = { vendorKey: "apimart", modelKey: "z-image-turbo" };
const stubBootstrap = (): GenerationProviderBootstrap => ({ providers: [], readinessByProvider: {} });
const runtime = createLiveGenerationRuntime({ catalogReader: store.readCatalog, bootstrap: stubBootstrap });

type Answer = { token: VendorPricePreview | null; envelope: { amount: number | null; unknown: number } };
const answers = new Map<string, Answer>();

beforeAll(async () => {
  await seedParityCatalog(["apimart"]);
  store.upsertModelCatalogModel({
    vendorKey: PRICED.vendorKey, modelKey: PRICED.modelKey, kind: "image", enabled: true,
    pricing: { cost: PRICED.cost, enabled: true, specCosts: [] },
  });

  const { resolveShotPrice } = runtime.current();

  for (const row of [ROUGH, PRICED, SNAPSHOT_ONLY]) {
    const line = quoteSpendLine({ vendorKey: row.vendorKey, modelKey: row.modelKey, request: { kind: "text_to_image", prompt: "", extras: {} } });
    const shot = resolveShotPrice({
      providerId: row.vendorKey, modelId: row.modelKey, mode: "text_to_image", prompt: "", parameters: {},
    });
    const maximum = shot.known ? shot.amount : null;
    answers.set(row.modelKey, {
      token: line.price,
      envelope: { amount: maximum, unknown: countUnknownJobPrices([{ price: { maximum } }]) },
    });
  }
});

describe("钱那一轴 · 令牌闸 vs 信封闸", () => {
  it("样片未填价时，两把闸都取父行 480p 的基价和规格加价", () => {
    const vendorKey = "apimart";
    const modelKey = "doubao-seedance-2.5-sample";
    store.upsertModelCatalogModel({
      vendorKey, modelKey: "doubao-seedance-2.5", kind: "video", enabled: true,
      pricing: { enabled: true, cost: 2, specCosts: [{ specKey: "resolution:480p", enabled: true, cost: 3 }] },
    });
    const request = { kind: "text_to_video" as const, prompt: "Waves breaking", extras: { duration: 8 } };
    const line = quoteSpendLine({ vendorKey, modelKey, request });
    expect(line).toMatchObject({ modelKey, price: { origin: "catalog", credits: 5 } });
    expect(runtime.current().resolveShotPrice({
      providerId: vendorKey, modelId: modelKey, mode: request.kind, prompt: request.prompt, parameters: request.extras,
    })).toEqual({ known: true, amount: 5 });
  });

  it("只供展示的预扣参考只用一个未知名额，不能充当预算或入账", async () => {
    const answer = answers.get(ROUGH.modelKey)!;
    expect(answer.token).toMatchObject({ kind: "rough", basis: "official-token", sourceReason: "token" });
    const line = { ...ROUGH, price: answer.token };
    const totals = sumPricesByUnit([line]);
    expect(totals).toMatchObject({ subtotals: [], unknownCount: 1 });
    expect(ledgerShotPriceOf(answer.token)).toEqual({ known: false });
    expect(answer.envelope).toEqual({ amount: null, unknown: 1 });
    const grant = mintSpendGrant({ nodeIds: ["node"], maxAttemptsPerNode: 2, quote: { lines: [line], totals } });
    const confirm = vi.fn(async () => false);
    await assertAndConsumeQuotedSpend(grant, "node", line, confirm);
    expect(confirm).not.toHaveBeenCalled();
    await expect(assertAndConsumeQuotedSpend(grant, "node", line, confirm)).rejects.toThrow(SpendNotAuthorizedError);
    expect(confirm).toHaveBeenCalledTimes(1);
    __resetSpendGrantsForTests();
  });

  it("目录里填了价的模型：两把闸给同一个数（令牌闸按原单位），未知计数都是 0", () => {
    const answer = answers.get(PRICED.modelKey)!;
    expect(answer.token).toMatchObject({ origin: "catalog", credits: PRICED.cost });
    expect(sumPricesByUnit([{ vendorKey: PRICED.vendorKey, price: answer.token }]).unknownCount).toBe(0);
    expect(answer.envelope).toEqual({ amount: PRICED.cost, unknown: 0 });
  });

  it("只有公开价目的模型：令牌闸按美元记，信封闸记「未知」——谁都不折 0（A2.2 收成一份）", () => {
    const answer = answers.get(SNAPSHOT_ONLY.modelKey)!;
    expect(answer.token).toMatchObject({ origin: "snapshot", unit: "usd" });
    expect((answer.token as { usd: number }).usd).toBeGreaterThan(0);
    expect(answer.envelope).toEqual({ amount: null, unknown: 1 });
  });
});
