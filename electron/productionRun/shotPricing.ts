import { budgetExceeds, createBudgetAmountAccumulator, sumBudgetAmounts } from "./budgetLedger";
import type { ExecutionContractV1, PlanCandidate } from "../capabilityCore/executionContract";

/**
 * P4 S2 — preview projection + gate projection + seal precheck (pure, provider-free).
 *
 * **算式本身不住在这里**：`deriveShotPrice`（基价 + 命中的规格加价）2026-09-11 搬进了中立契约层
 * `electron/shared/contracts/shotPricingRule.ts`，因为付费确认卡要在渲染层用同一条算式**当场**重算
 * 价格（改一个 chip 价格就得动），而渲染层 import 不到主进程实现层。这里只做**投影与门前检查**，
 * 并把算式原样转出去，好让既有调用方一个字都不用改（P1：不留第二份算式）。
 *
 * 价目的唯一真相源仍是目录行的 `model.pricing`（`electron/catalog/types.ts`，用户可改），
 * 「算不出绝不落成 0」的语义也由那条算式一处守住。
 */

import { deriveShotPrice, type PricingResolver, type ShotPrice } from "../shared/contracts/shotPricingRule";
import type { VendorPricePreview } from "../shared/contracts/vendorPricePreview";

export type {
  ModelPricingSpec,
  ModelPricing,
  ModelPricingRow,
  PricingResolver,
  ShotPrice,
  PricedCandidate,
  ShotPriceInput,
} from "../shared/contracts/shotPricingRule";
export { deriveShotPrice };

/**
 * 画布单镜封印记进 Run 账本的那个数（A2.1 过渡，A2.2 账本按单位分桶后删掉）。
 *
 * 今天 Run 账本只有一个桶，装的是「用户在目录里填的价」（目录点数）。报价已经改由价目主人对这一次真发的请求算
 * （`quoteFinalRequest`），但只有出自用户目录价的那一支能落进这个桶，且原样是那个目录数（APIMart 带换算的那一支读
 * `credits`，就是用户填的数）；按公开价目估的美元 / 点数不往这个桶里折——那是另一种单位，A2.2 给它们各开一个桶。
 */
export function ledgerShotPriceOf(price: VendorPricePreview | null): ShotPrice {
  // 本机跑（本地 ComfyUI）：已知不要钱，账本记 0（不是「未知」）。
  if (price?.kind === "local") return { known: true, amount: 0 };
  if (!price || price.kind === "unknown" || price.origin !== "catalog") return { known: false };
  const amount = price.credits;
  return amount !== undefined && Number.isFinite(amount) ? { known: true, amount } : { known: false };
}

/**
 * 这里曾经住着 `GenerationPricingUnavailableError` / `assertKnownShotPrice`（`generation_pricing_unknown`）：
 * 目录证明不了价格 → 整条付费门拒绝。2026-09-21 用户拍板删除，**没有留 fallback**（P1）。
 *
 * 它当初要防的是「把未知静默当成 0 元放行」，而拒绝生成只是当时选的手段——同一个仓库里另一条
 * 钱闸（`electron/spendGrant.ts` 的 `unknownRemaining` 名额位）从来没这么选，证明「不当 0」和
 * 「能生成」可以同时成立。现在这件事由**类型**守：授权信封的 `price.maximum: number | null` +
 * `budget.unknownJobCount`，让编译器在每一处求和/比较的地方拦住「顺手当 0」（R17）。
 *
 * 这条不变量的 owner 从「一个抛点」变成了「信封的形状」，见
 * `electron/productionRun/productionGenerationAuthorization.ts`。
 */

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

// ---------------------------------------------------------------------------------------------------
// Preview projection
// ---------------------------------------------------------------------------------------------------

/** A structured, i18n-safe degradation reason. The renderer maps `code` (+`params`) via t(); never a string. */
export type ShotDegradation = {
  code: "model_cannot_take_character_reference";
  params: { modelId: string };
};

/** An honest per-shot duration estimate: a known seconds value, or explicitly unknown. */
export type DurationEstimate = { known: true; seconds: number } | { known: false };

/** 候选与合同共用的计价字段。静态投影可省略方式与提示词，真目录缺方式时保留未知。 */
export type ShotPricingCandidateInput = Pick<ExecutionContractV1, "providerId" | "modelId" | "modeId" | "variantId" | "parameters">
  & Partial<Pick<ExecutionContractV1, "mode" | "prompt">>;

export type PreviewShotInput = {
  shotId: string;
  candidate: ShotPricingCandidateInput & Partial<Pick<PlanCandidate, "references">>;
  /** Whether this shot references a character (for the "model can't take a face" degradation). */
  hasCharacter?: boolean;
  /** Whether the selected model exposes a reference-image channel. */
  supportsReferenceImage?: boolean;
};

export type PreviewShotProjection = {
  shotId: string;
  price: ShotPrice;
  durationEstimate: DurationEstimate;
  degradations: ShotDegradation[];
};

export type MultiShotPreviewTotal = {
  /** Sum of the KNOWN per-shot prices only. Unknown-price shots are excluded (not counted as 0). */
  knownSubtotal: number;
  /** How many shots have an unknown price — the honest "we could not price N of these" signal. */
  unknownShotCount: number;
  currency: string;
};

export type MultiShotPreviewProjection = {
  shots: PreviewShotProjection[];
  total: MultiShotPreviewTotal;
};

// ---------------------------------------------------------------------------------------------------
// P4 S3a — multi-shot confirmation gate projection (the wire shape carried through the three layers:
// approvalReceipt challenge → mcpProtocol → appIntegration → renderer confirmation card).
// ---------------------------------------------------------------------------------------------------

/**
 * A single read-only shot row on the multi-shot confirmation card. Every field is already resolved
 * to what the card shows: `providerModelText` is the human-readable "model · mode" string built here
 * (the renderer never re-joins provider/model), while `degradations` stay STRUCTURED (code + params)
 * so the renderer translates them via t() — never a pre-rendered string that would pierce the i18n gate.
 * Price/duration keep the S2 honest-unknown semantics (never a fabricated 0/"¥0").
 */
export type MultiShotGateShot = {
  shotId: string;
  index: number;
  sceneOneLiner: string;
  providerModelText: string;
  durationSeconds: number | null;
  price: ShotPrice;
  degradations: ShotDegradation[];
  /** Safe, user-visible reference identities; paths and provider URLs never cross this boundary. */
  referenceMedia?: Array<{ assetId: string; kind?: string; role?: string; version: number }>;
};

/**
 * The whole multi-shot projection attached to a generation gate challenge. Serializable end-to-end.
 * Its presence is what makes the renderer show the multi-shot card instead of the flat single-shot one;
 * a single-shot gate omits it entirely (byte-identical to today — the single-shot E2E is the regression gate).
 */
export type MultiShotGateProjection = {
  planVersion?: number;
  planHash?: string;
  specs?: {
    durationSeconds?: number | null;
    aspectRatio?: string | null;
    shotCount?: number | null;
  };
  shots: MultiShotGateShot[];
  currency?: string;
  hardLimit?: number | null;
  anchorChips?: Array<{ label: string; price: ShotPrice }>;
  waitSeconds?: number | null;
  /** J06 — 估计依据：'coldstart' = 无历史数据时给区间（low/high），'historical' = P50/P90 实测值。 */
  etaBasis?: 'coldstart' | 'historical';
  /** J06 — 冷启动悲观上限（秒）；仅 etaBasis='coldstart' 时存在。 */
  waitSecondsHigh?: number | null;
  frozenItems?: string[];
  expiresAt?: string | null;
};

export type ProjectMultiShotPreviewInput = {
  shots: ReadonlyArray<PreviewShotInput>;
  resolvePricing: PricingResolver;
  resolveShotPrice?: (candidate: ShotPricingCandidateInput) => ShotPrice;
  /** Estimate a shot's duration in seconds, or return undefined when it cannot be estimated. */
  durationSeconds: (candidate: PreviewShotInput["candidate"]) => number | undefined;
  currency?: string;
};

function shotDegradations(shot: PreviewShotInput): ShotDegradation[] {
  const degradations: ShotDegradation[] = [];
  if (shot.hasCharacter === true && shot.supportsReferenceImage === false) {
    degradations.push({ code: "model_cannot_take_character_reference", params: { modelId: shot.candidate.modelId } });
  }
  return degradations;
}

/**
 * Project a multi-shot plan into per-shot preview rows + an honest total. Pure — no provider call
 * (preview must stay zero-request, an S2 invariant). Unknown prices/durations surface as unknown.
 */
export function projectMultiShotPreview(input: ProjectMultiShotPreviewInput): MultiShotPreviewProjection {
  const currency = input.currency?.trim() || "CNY";
  const shots = input.shots.map((shot): PreviewShotProjection => {
    const price = input.resolveShotPrice ? input.resolveShotPrice(shot.candidate)
      : deriveShotPrice({ candidate: shot.candidate, resolvePricing: input.resolvePricing });
    const seconds = input.durationSeconds(shot.candidate);
    const durationEstimate: DurationEstimate = isFiniteNonNegative(seconds)
      ? { known: true, seconds }
      : { known: false };
    return { shotId: shot.shotId, price, durationEstimate, degradations: shotDegradations(shot) };
  });
  const knownSubtotal = sumBudgetAmounts(shots.map(shot => shot.price.known ? shot.price.amount : 0));
  const unknownShotCount = shots.reduce((count, shot) => (shot.price.known ? count : count + 1), 0);
  return { shots, total: { knownSubtotal, unknownShotCount, currency } };
}

// ---------------------------------------------------------------------------------------------------
// P4 S4 — build the multi-shot gate projection (the real display.shots the confirmation card renders).
// This is the ASSEMBLY the S3a card was waiting on (mcpGenerationTools.ts:616 "scales once shots[] is
// threaded through"). Pure — no provider call (the gate stays zero-request). Same single source of
// truth as the single-shot preview (deriveShotPrice / shotDegradations), so prices/degradations agree.
// ---------------------------------------------------------------------------------------------------

/** One shot's already-resolved display inputs (the caller joins provider/model into the human string). */
export type GateShotInput = {
  shotId: string;
  /** One-line scene description shown on the card (from the candidate prompt). */
  sceneOneLiner: string;
  /** Human "provider · model（mode）" string built by the caller — the renderer never re-joins it. */
  providerModelText: string;
  candidate: ShotPricingCandidateInput & Pick<PlanCandidate, "references">;
  durationSeconds?: number;
  hasCharacter?: boolean;
  supportsReferenceImage?: boolean;
};

export type BuildMultiShotGateProjectionInput = {
  shots: ReadonlyArray<GateShotInput>;
  resolvePricing: PricingResolver;
  resolveShotPrice?: (candidate: ShotPricingCandidateInput) => ShotPrice;
  currency?: string;
  planVersion?: number;
  planHash?: string;
  specs?: MultiShotGateProjection["specs"];
  hardLimit?: number | null;
  anchorChips?: MultiShotGateProjection["anchorChips"];
  waitSeconds?: number | null;
  frozenItems?: string[];
  expiresAt?: string | null;
};

/**
 * Build the serializable {@link MultiShotGateProjection} the confirmation card renders. Every per-shot
 * row is resolved to what the card shows; prices keep the honest-unknown semantics (never a fabricated
 * 0), and degradations stay STRUCTURED (code + params) so the renderer translates them via t().
 */
export function buildMultiShotGateProjection(input: BuildMultiShotGateProjectionInput): MultiShotGateProjection {
  const shots: MultiShotGateShot[] = input.shots.map((shot, index): MultiShotGateShot => {
    const price = input.resolveShotPrice ? input.resolveShotPrice(shot.candidate)
      : deriveShotPrice({ candidate: shot.candidate, resolvePricing: input.resolvePricing });
    const seconds = shot.durationSeconds;
    return {
      shotId: shot.shotId,
      index: index + 1,
      sceneOneLiner: shot.sceneOneLiner,
      providerModelText: shot.providerModelText,
      durationSeconds: isFiniteNonNegative(seconds) ? seconds : null,
      price,
      degradations: shotDegradations(shot),
      ...(shot.candidate.references?.length ? {
        referenceMedia: shot.candidate.references.map((reference) => ({
          assetId: reference.assetId,
          ...(reference.kind ? { kind: reference.kind } : {}),
          ...(reference.role ? { role: reference.role } : {}),
          version: reference.version,
        })),
      } : {}),
    };
  });
  return {
    ...(input.planVersion !== undefined ? { planVersion: input.planVersion } : {}),
    ...(input.planHash !== undefined ? { planHash: input.planHash } : {}),
    ...(input.specs ? { specs: input.specs } : {}),
    shots,
    currency: input.currency?.trim() || "CNY",
    ...(input.hardLimit !== undefined ? { hardLimit: input.hardLimit } : {}),
    ...(input.anchorChips ? { anchorChips: input.anchorChips } : {}),
    ...(input.waitSeconds !== undefined ? { waitSeconds: input.waitSeconds } : {}),
    ...(input.frozenItems ? { frozenItems: input.frozenItems } : {}),
    ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------
// Seal precheck
// ---------------------------------------------------------------------------------------------------

export type SealAffordabilityShot = {
  shotId: string;
  price: ShotPrice;
};

export type CheckSealAffordabilityInput = {
  /** Shots in checkbox (selection) order — the order maxAffordableShots is counted in. */
  shots: ReadonlyArray<SealAffordabilityShot>;
  /** Existing Run liabilities counted before the ordered shot prefix. */
  existingLiability?: readonly number[];
  /** The hard spend ceiling (policy.maxSpend). null = unbounded. */
  maxSpend: number | null;
};

export type SealAffordabilityResult =
  | { ok: true; hasUnknownPrice: boolean }
  | { ok: false; maxAffordableShots: number; knownSubtotal: number; maxSpend: number };

/**
 * Precheck whether a plan can be sealed under the hard spend ceiling.
 * - maxSpend null → always ok (unbounded); still reports whether any shot price is unknown.
 * - maxSpend set → walk shots in checkbox order accumulating KNOWN prices. Unknown-price shots
 *   contribute 0 toward the cap (we cannot count what we cannot price) but still occupy a slot.
 *   If the running known subtotal exceeds the cap, reject with maxAffordableShots = the count of
 *   shots that fit before the breach (the "最多只能完成前 N 镜" signal, plan §3.1/§4).
 *   When it fits, ok — but flag hasUnknownPrice so the caller can mark cost certainty (plan S2 §3).
 */
export function checkSealAffordability(input: CheckSealAffordabilityInput): SealAffordabilityResult {
  const hasUnknownPrice = input.shots.some((shot) => !shot.price.known);
  const knownSubtotal = sumBudgetAmounts(input.shots.map(shot => shot.price.known ? shot.price.amount : 0));

  if (input.maxSpend === null) return { ok: true, hasUnknownPrice };
  // 下面这一趟只累加**已知**价：`shot.price.known ? amount : 0` 读作「未知不加钱」，
  // 不是「未知是 0 元」——未知是否存在由上面的 `hasUnknownPrice` 单独如实回报。

  const maxSpend = input.maxSpend;
  const add = createBudgetAmountAccumulator();
  for (const amount of input.existingLiability ?? []) add(amount);
  let affordable = 0;
  for (const shot of input.shots) {
    const next = add(shot.price.known ? shot.price.amount : 0);
    if (budgetExceeds(next, maxSpend)) break;
    affordable += 1;
  }
  if (affordable < input.shots.length) {
    return { ok: false, maxAffordableShots: affordable, knownSubtotal, maxSpend };
  }
  return { ok: true, hasUnknownPrice };
}
