/**
 * 钱那一轴的对等（A4 对账）：同一个模型，**两把闸对「算不出价」给的是不是同一个答案**。
 *
 *   · 令牌闸（试跑／认证／视频拆解）：`spendQuote.ts quoteSpendLine` → 价目主人 `quoteFinalRequest`（A2.1 起，
 *     和发送键同一个函数）→ `spendGrant.ts` 的按单位分桶 + `unknownRemaining` 名额位。
 *   · 信封闸（Agent 付款卡／提交执行计划／MCP／全自动 Run）：
 *     `productionRun/catalogPricingResolver.ts` → 信封上的 `price.maximum` +
 *     `productionGenerationAuthorization.ts countUnknownJobPrices`（A2.2 才改读价目主人、按单位分桶）。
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
import { createCatalogShotPriceResolver } from "../productionRun/catalogPricingResolver";
import { countUnknownJobPrices } from "../productionRun/productionGenerationAuthorization";
import { sumPricesByUnit } from "../shared/contracts/vendorPriceTotals";
import type { VendorPricePreview } from "../shared/contracts/vendorPricePreview";

const UNPRICED = { vendorKey: "apimart", modelKey: "gpt-image-2-official" };
const PRICED = { vendorKey: "apimart", modelKey: "gpt-image-2", cost: 0.3 };
const SNAPSHOT_ONLY = { vendorKey: "apimart", modelKey: "z-image-turbo" };

type Answer = { token: VendorPricePreview | null; envelope: { amount: number | null; unknown: number } };
const answers = new Map<string, Answer>();

beforeAll(async () => {
  await seedParityCatalog(["apimart"]);
  const store = await import("../catalog/catalogStore");
  store.upsertModelCatalogModel({
    vendorKey: PRICED.vendorKey, modelKey: PRICED.modelKey, kind: "image", enabled: true,
    pricing: { cost: PRICED.cost, enabled: true, specCosts: [] },
  });

  const resolveShotPrice = createCatalogShotPriceResolver(store.readCatalog().models);

  for (const row of [UNPRICED, PRICED, SNAPSHOT_ONLY]) {
    const line = quoteSpendLine({ vendorKey: row.vendorKey, modelKey: row.modelKey, request: { kind: "text_to_image", prompt: "", extras: {} } });
    const shot = resolveShotPrice({
      providerId: row.vendorKey, modelId: row.modelKey, parameters: {},
    } as never);
    const maximum = shot.known ? shot.amount : null;
    answers.set(row.modelKey, {
      token: line.price,
      envelope: { amount: maximum, unknown: countUnknownJobPrices([{ price: { maximum } }]) },
    });
  }
});

describe("钱那一轴 · 令牌闸 vs 信封闸", () => {
  it("算不出价的模型：两把闸都记「未知」，且都不是 0", () => {
    const answer = answers.get(UNPRICED.modelKey)!;
    expect(answer.token).toMatchObject({ kind: "unknown" });
    expect(sumPricesByUnit([{ vendorKey: UNPRICED.vendorKey, price: answer.token }])).toMatchObject({ subtotals: [], unknownCount: 1 });
    expect(answer.envelope).toEqual({ amount: null, unknown: 1 });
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
