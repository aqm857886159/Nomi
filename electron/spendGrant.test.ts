import { sumPricesByUnit } from './shared/contracts/vendorPriceTotals'
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  mintSpendGrant,
  assertAndConsumeSpendGrant,
  SpendNotAuthorizedError,
  GENERIC_NODE_KEY,
  __resetSpendGrantsForTests,
  __spendGrantCountForTests,
} from "./spendGrant";

describe("spendGrant 付费守卫令牌", () => {
  beforeEach(() => __resetSpendGrantsForTests());

  it("无令牌 → 拦截（AI 不小心触发生成的真实威胁）", () => {
    expect(() => assertAndConsumeSpendGrant(undefined, "n1")).toThrow(SpendNotAuthorizedError);
    expect(() => assertAndConsumeSpendGrant("", "n1")).toThrow(SpendNotAuthorizedError);
  });

  it("伪造/未知 grantId → 拦截", () => {
    mintSpendGrant({ nodeIds: ["n1"] });
    expect(() => assertAndConsumeSpendGrant("not-a-real-grant", "n1")).toThrow(SpendNotAuthorizedError);
  });

  it("grantId 不可猜：是 uuid 形态", () => {
    const id = mintSpendGrant({ nodeIds: ["n1"] });
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("授权的节点放行，未授权节点拦截（防借 A 令牌生成 B）", () => {
    const id = mintSpendGrant({ nodeIds: ["A", "B"], maxAttemptsPerNode: 1 });
    expect(() => assertAndConsumeSpendGrant(id, "A")).not.toThrow();
    expect(() => assertAndConsumeSpendGrant(id, "C")).toThrow(SpendNotAuthorizedError);
  });

  it("每节点重试预算：用尽即拦（首发+重试共享 maxAttempts）", () => {
    const id = mintSpendGrant({ nodeIds: ["A"], maxAttemptsPerNode: 3 });
    assertAndConsumeSpendGrant(id, "A"); // 首发
    assertAndConsumeSpendGrant(id, "A"); // 重试1
    assertAndConsumeSpendGrant(id, "A"); // 重试2
    expect(() => assertAndConsumeSpendGrant(id, "A")).toThrow(SpendNotAuthorizedError); // 第4次超预算
  });

  it("预算耗尽后令牌即焚（无残留可复用）", () => {
    const id = mintSpendGrant({ nodeIds: ["A"], maxAttemptsPerNode: 1 });
    assertAndConsumeSpendGrant(id, "A");
    expect(__spendGrantCountForTests()).toBe(0);
    expect(() => assertAndConsumeSpendGrant(id, "A")).toThrow(SpendNotAuthorizedError);
  });

  it("过期令牌 → 拦截并清除", () => {
    const id = mintSpendGrant({ nodeIds: ["A"], ttlMs: 0 });
    expect(() => assertAndConsumeSpendGrant(id, "A")).toThrow(/过期/);
    expect(__spendGrantCountForTests()).toBe(0);
  });

  it("非节点付费（onboarding/调试）走占位 key", () => {
    const id = mintSpendGrant({ nodeIds: [], maxAttemptsPerNode: 1 });
    expect(() => assertAndConsumeSpendGrant(id, GENERIC_NODE_KEY)).not.toThrow();
    expect(() => assertAndConsumeSpendGrant(id, GENERIC_NODE_KEY)).toThrow(SpendNotAuthorizedError);
  });

  it("多节点：各自独立预算，互不串用", () => {
    const id = mintSpendGrant({ nodeIds: ["A", "B"], maxAttemptsPerNode: 1 });
    assertAndConsumeSpendGrant(id, "A");
    // A 用尽，B 仍可用
    expect(() => assertAndConsumeSpendGrant(id, "A")).toThrow(SpendNotAuthorizedError);
    expect(() => assertAndConsumeSpendGrant(id, "B")).not.toThrow();
  });
});


describe('quote-bound paid submission', () => {
  const credits = (amount: number) => ({ kind: 'estimate' as const, unit: 'credits' as const, credits: amount, origin: 'catalog' as const, source: 'catalog' })
  const line = (amount: number) => ({ vendorKey: 'relay', modelKey: 'image', price: credits(amount) })
  const quoteOf = (...lines: ReturnType<typeof line>[]) => ({ lines, totals: sumPricesByUnit(lines) })
  it('asks again when a batch exceeds its confirmed quote and never spends after rejection', async () => {
    const { assertAndConsumeQuotedSpend } = await import('./spendGrant')
    const grantId = mintSpendGrant({ nodeIds: ['a', 'b'], quote: quoteOf(line(2)) })
    const ask = vi.fn(async () => false)
    await assertAndConsumeQuotedSpend(grantId, 'a', line(2), ask)
    expect(ask).not.toHaveBeenCalled()
    await expect(assertAndConsumeQuotedSpend(grantId, 'b', line(3), ask)).rejects.toThrow()
    expect(ask).toHaveBeenCalledOnce()
  })
  it('requires quote confirmation for a legacy count-only grant', async () => {
    const { assertAndConsumeQuotedSpend } = await import('./spendGrant')
    const grantId = mintSpendGrant({ nodeIds: ['a'] })
    const ask = vi.fn(async () => true)
    await assertAndConsumeQuotedSpend(grantId, 'a', line(1), ask)
    expect(ask).toHaveBeenCalledOnce()
  })
  it('never covers one unit with an amount confirmed in another unit', async () => {
    const { assertAndConsumeQuotedSpend } = await import('./spendGrant')
    // 确认的是 5 点（relay 的点数）；这一次要花的是 0.5 美元——数小，但不是同一种钱，必须重新问。
    const grantId = mintSpendGrant({ nodeIds: ['a'], quote: quoteOf(line(5)) })
    const ask = vi.fn(async () => false)
    const usd = { vendorKey: 'relay', modelKey: 'image', price: { kind: 'estimate' as const, unit: 'usd' as const, usd: 0.5, origin: 'snapshot' as const, asOf: '2026-12-01', source: 'snapshot' } }
    await expect(assertAndConsumeQuotedSpend(grantId, 'a', usd, ask)).rejects.toThrow()
    expect(ask).toHaveBeenCalledOnce()
  })
  it('估不出价的那一镜：创作者确认过就照发、不再问；名额只有确认时那几个', async () => {
    const { assertAndConsumeQuotedSpend } = await import('./spendGrant')
    const unknown = { vendorKey: 'relay', modelKey: 'image', price: { kind: 'unknown' as const, reason: 'not-listed' as const, asOf: '2026-12-01' } }
    const grantId = mintSpendGrant({ nodeIds: ['a', 'b'], quote: { lines: [unknown], totals: sumPricesByUnit([unknown]) } })
    const ask = vi.fn(async () => false)
    await assertAndConsumeQuotedSpend(grantId, 'a', unknown, ask)
    expect(ask).not.toHaveBeenCalled()
    // 确认时只有一镜估不出；第二镜也估不出，就不在确认过的范围里，要再问。
    await expect(assertAndConsumeQuotedSpend(grantId, 'b', unknown, ask)).rejects.toThrow()
    expect(ask).toHaveBeenCalledOnce()
  })
  it('keeps credits of two vendors in separate buckets', async () => {
    const { assertAndConsumeQuotedSpend } = await import('./spendGrant')
    const grantId = mintSpendGrant({ nodeIds: ['a'], quote: quoteOf(line(5)) })
    const ask = vi.fn(async () => false)
    await expect(assertAndConsumeQuotedSpend(grantId, 'a', { ...line(1), vendorKey: 'other' }, ask)).rejects.toThrow()
    expect(ask).toHaveBeenCalledOnce()
  })
})
