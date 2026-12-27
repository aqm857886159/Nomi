import crypto from "node:crypto";
import type { SpendQuote, SpendQuoteLine } from "./shared/contracts/spendQuote";
import { priceBucketAmount, sumPricesByUnit, type PriceBucketKey } from "./shared/contracts/vendorPriceTotals";

// 付费生成统一确认守卫——令牌（spend grant）核心。
// 方案：docs/plan/2026-06-21-spend-confirmation-gate.md（务实纵深 + 媒体生成/调试出口闸）。
//
// 不变量（红队结论钉死）：
// - 令牌只在主进程铸造与持有，桌面桥不提供铸造入口；
// - grantId 用 crypto.randomUUID（勿可猜的 Date.now+Math.random）；
// - 绑定 nodeIds + 每节点重试上限：重试天然落在本节点预算内，不放大；
// - 校验+消费在同一同步 tick 原子完成（先减再发请求），防并发 TOCTOU 一令牌烧两次；
// - 闸由调用方放在「缓存命中之后、真实 vendor 调用之前」，避免给免费缓存命中白烧预算。
//
// 信任边界（务实纵深，非密码学证明真人）：Nomi 的 AI 只能发 tool-call / 生成文本，
// 够不到 ipcRenderer 也 dispatch 不了真 click；只要铸令牌只挂在「真人确认按钮 onClick」、
// 删掉自动放行旁路、且本守卫在主进程硬拦所有 vendor 出口，AI 就触发不了未确认的付费生成。

type SpendGrant = {
  grantId: string;
  // nodeId → 剩余可发起的 vendor 请求次数（首发 + 自动重试共享，= maxAttemptsPerNode）。
  nodeBudgets: Map<string, number>;
  expiresAt: number;
  quote?: SpendQuote;
  /** 还能花多少：按单位分桶（美元一桶、每家点数各一桶），不同单位永不互抵。 */
  remainingByBucket: Map<PriceBucketKey, number>;
  unknownRemaining: number;
};

/** 报价按桶记下的额度（与 `sumPricesByUnit` 同一个分桶规则）。 */
function remainingOf(quote: SpendQuote | undefined): Map<PriceBucketKey, number> {
  const remaining = new Map<PriceBucketKey, number>();
  for (const subtotal of quote?.totals.subtotals ?? []) {
    remaining.set(subtotal.bucket, subtotal.unit === "usd" ? subtotal.usd : subtotal.credits);
  }
  return remaining;
}

/**
 * 小数累加后的误差容忍：同一份报价拆成几次扣，`0.1 + 0.2` 记成 `0.30000000000000004`，
 * 再按 `0.1`、`0.2` 扣下去时最后一次会差一丝。只容忍浮点误差（相对 1e-9），不容忍真超额。
 */
function covers(remaining: number, amount: number): boolean {
  return remaining + Math.max(1, Math.abs(amount)) * 1e-9 >= amount;
}

const GRANTS = new Map<string, SpendGrant>();
// 令牌有效期：足够跑完一批生成，又不长期挂着。批量大可由调用方铸多颗或调大。
const DEFAULT_TTL_MS = 30 * 60 * 1000;
// 单节点默认可发起次数：1 次首发 + 最多 2 次自动重试（与 controller 重试预算对齐）。
const DEFAULT_MAX_ATTEMPTS_PER_NODE = 3;

function now(): number {
  return Date.now();
}

function purgeExpired(): void {
  const t = now();
  for (const [id, grant] of GRANTS) {
    if (grant.expiresAt <= t) GRANTS.delete(id);
  }
}

/**
 * 只供已登记的主进程付费流程调用。没有覆盖本次请求的报价时，核销前仍须确认。
 * @param nodeIds 本次确认要生成的节点 id 集合（空集 = 非节点付费，如 onboarding/调试，用占位 key）。
 * @returns 不透明 grantId。
 */
export function mintSpendGrant(options: {
  nodeIds: readonly string[];
  maxAttemptsPerNode?: number;
  ttlMs?: number;
  quote?: SpendQuote;
}): string {
  purgeExpired();
  const grantId = crypto.randomUUID();
  const attempts = Math.max(1, Math.floor(options.maxAttemptsPerNode ?? DEFAULT_MAX_ATTEMPTS_PER_NODE));
  const nodeBudgets = new Map<string, number>();
  const ids = options.nodeIds.length > 0 ? options.nodeIds : [GENERIC_NODE_KEY];
  for (const id of ids) {
    const key = String(id || "").trim() || GENERIC_NODE_KEY;
    nodeBudgets.set(key, attempts);
  }
  GRANTS.set(grantId, { grantId, nodeBudgets, expiresAt: now() + (options.ttlMs ?? DEFAULT_TTL_MS), quote: options.quote,
    remainingByBucket: remainingOf(options.quote),
    unknownRemaining: options.quote?.totals.unknownCount ?? 0 });
  return grantId;
}

/** 非节点付费（onboarding 拉模型 / 测连接 / mapping 调试）共用的占位 nodeId。 */
export const GENERIC_NODE_KEY = "__generic__";

export class SpendNotAuthorizedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpendNotAuthorizedError";
  }
}

/**
 * 这个错是「钱的闸拒了」吗？
 *
 * 编排层必须分得出两件事：某一次调用**供应商那边**失败了（可以只废掉那一格），和这次动作
 * **根本没被授权花钱**（整件事都没发生，摊进每一格就变成了满屏「没读出」）。
 * 跨模块边界后 `instanceof` 会因重复加载的模块副本而失手，所以按 name 也认一次。
 */
export function isSpendAuthorizationError(error: unknown): boolean {
  return error instanceof SpendNotAuthorizedError
    || (error instanceof Error && error.name === "SpendNotAuthorizedError");
}

/**
 * 校验并原子消费一次令牌额度。**所有持 apiKey 发 vendor 请求的出口在真正发请求前必须调它。**
 * 校验通过即同步扣减（无 await），扣到 0 删除该 node 预算、预算空则删整颗令牌——再发请求。
 * 失败抛 SpendNotAuthorizedError（调用方转成人话错误透传）。
 */
export function assertAndConsumeSpendGrant(grantId: string | undefined, nodeId: string | undefined): void {
  const id = String(grantId || "").trim();
  if (!id) throw new SpendNotAuthorizedError("此付费生成未经用户确认（缺少授权令牌），已拦截。");
  const grant = GRANTS.get(id);
  if (!grant) throw new SpendNotAuthorizedError("授权令牌无效或已用尽，请重新确认后再生成。");
  if (grant.expiresAt <= now()) {
    GRANTS.delete(id);
    throw new SpendNotAuthorizedError("授权令牌已过期，请重新确认后再生成。");
  }
  const key = String(nodeId || "").trim() || GENERIC_NODE_KEY;
  const remaining = grant.nodeBudgets.get(key);
  if (remaining === undefined) {
    // 令牌没授权这个节点：防「批准 A 借令牌生成 B」。
    throw new SpendNotAuthorizedError("授权令牌未覆盖该生成目标，已拦截。");
  }
  if (remaining <= 0) {
    throw new SpendNotAuthorizedError("该目标的生成次数已用尽（含重试），请重新确认。");
  }
  // —— 原子消费：以下同步执行，无 await，确保并发不超发 ——
  const next = remaining - 1;
  if (next <= 0) grant.nodeBudgets.delete(key);
  else grant.nodeBudgets.set(key, next);
  if (grant.nodeBudgets.size === 0) GRANTS.delete(id);
}

/** 测试辅助：清空全部令牌。 @internal 只给测试用 */
export function __resetSpendGrantsForTests(): void {
  GRANTS.clear();
}

/** 测试辅助：当前令牌数。 @internal 只给测试用 */
export function __spendGrantCountForTests(): number {
  return GRANTS.size;
}


const confirmationLocks = new Map<string, Promise<void>>();

/** Serialize quote checks and consumption per grant: concurrent jobs cannot overspend one quote. */
export async function assertAndConsumeQuotedSpend(
  grantId: string | undefined,
  nodeId: string | undefined,
  charge: SpendQuoteLine,
  confirm: (charge: SpendQuoteLine) => Promise<boolean>,
): Promise<void> {
  const id = String(grantId || '').trim();
  const previous = confirmationLocks.get(id) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(async () => {
    const grant = GRANTS.get(id);
    const key = String(nodeId || '').trim() || GENERIC_NODE_KEY;
    if (!grant || grant.expiresAt <= now() || !grant.nodeBudgets.has(key)) {
      throw new SpendNotAuthorizedError('Authorization expired or does not cover this target; confirm again');
    }
    const identityApproved = grant.quote?.lines.some((line) => line.vendorKey === charge.vendorKey && line.modelKey === charge.modelKey);
    // 这一次落在哪个桶：估不出的只吃「估不出」的名额；有价的只吃同一单位的额度（美元不拿点数抵，A 家点数不拿 B 家抵）。
    const charged = priceBucketAmount(charge);
    const covered = identityApproved && (charged === null
      ? grant.unknownRemaining > 0
      : covers(grant.remainingByBucket.get(charged.bucket) ?? 0, charged.amount));
    if (!covered) {
      if (!await confirm(charge)) throw new SpendNotAuthorizedError('Updated quote was not confirmed; nothing was submitted');
      // Revalidate after the human wait; expiry/removal cannot be resurrected by a late response.
      if (GRANTS.get(id) !== grant || grant.expiresAt <= now()) throw new SpendNotAuthorizedError('Authorization expired; confirm again');
      grant.quote = { lines: [charge], totals: sumPricesByUnit([charge]) };
      grant.remainingByBucket = remainingOf(grant.quote);
      grant.unknownRemaining = grant.quote.totals.unknownCount;
    }
    assertAndConsumeSpendGrant(id, key);
    if (charged === null) grant.unknownRemaining -= 1;
    else grant.remainingByBucket.set(charged.bucket, (grant.remainingByBucket.get(charged.bucket) ?? 0) - charged.amount);
  });
  confirmationLocks.set(id, current);
  try { await current; } finally { if (confirmationLocks.get(id) === current) confirmationLocks.delete(id); }
}
