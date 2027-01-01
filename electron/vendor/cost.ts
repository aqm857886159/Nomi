/**
 * Provider-neutral cost evidence.
 *
 * The renderer estimates from catalog pricing; this module only reads actual
 * provider evidence from a completed response.  A missing field is an honest
 * unknown, never a fabricated zero.
 */

import { authHeaders, looksLikeLogicalError } from "../ai/requestPipeline";
import { builtinVendorSeed } from "../catalog/builtinVendorSeeds";
import type { Vendor } from "../catalog/types";
import { userVendorBaseUrl } from "../catalog/userVendorBase";
import { vendorAuthSpec } from "../catalog/vendorAuthSpec";
import { findIllegalHeader, isJsonRecord } from "../jsonUtils";
import { ignoreExpectedError } from "../shared/expectedError";
import { builtinVendorKeyOfKey } from "../shared/builtinVendorIdentity";
import type { TaskTerminalStatus } from "../shared/contracts/taskStatus";
import { CREDITS_PER_USD } from "../shared/contracts/vendorCharge";
import { codeDeclaredFallbackOrigins, fetchVendorWithBaseFallback } from "./vendorBaseFallback";
import { authorizeSubmitDestination } from "./vendorOutboundGuard";

export type { ProviderCostActual } from "../tasks/taskResultReading";

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

const LOCAL_SYNTHETIC_TASK_ID = /^task-[0-9a-f]{8}-[0-9a-f]{4}-/i;

/**
 * 终态 `/v1/tasks/{id}` 响应未带 `credits_cost` 时，对官方 APIMart 异步任务按需轻量补查一次
 * `GET /v1/logs/requests/{task_id}`（Bearer 鉴权，0 余额可查；404 或网络瞬断静默忽略，绝不影响成片落盘）。
 */
export async function readApimartRequestLogSettlement(input: {
  vendor?: Vendor;
  apiKey?: string;
  taskId: string;
  status: TaskTerminalStatus;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<{ settledCredits: number; settledUsd?: number } | undefined> {
  const vendor = input.vendor;
  const apiKey = String(input.apiKey || "").trim();
  const taskId = String(input.taskId || "").trim();
  if (!vendor || !apiKey || !taskId || LOCAL_SYNTHETIC_TASK_ID.test(taskId)) return undefined;
  const builtinKey = builtinVendorKeyOfKey(vendor.key);
  if (builtinKey !== "apimart") return undefined;
  const seed = builtinVendorSeed(builtinKey);
  if (!seed) return undefined;
  const base = userVendorBaseUrl(vendor);
  if (!URL.canParse(base)) return undefined;
  const parsedBase = new URL(base);
  const allowedOrigins = [new URL(seed.baseUrl).origin, ...codeDeclaredFallbackOrigins(builtinKey)];
  if (
    parsedBase.username
    || parsedBase.password
    || !["/", "/v1", "/v1/"].includes(parsedBase.pathname)
    || !allowedOrigins.includes(parsedBase.origin)
  ) {
    return undefined;
  }
  const headers = authHeaders(vendorAuthSpec(vendor), apiKey);
  if (findIllegalHeader(headers)) return undefined;
  const target = new URL(`/v1/logs/requests/${encodeURIComponent(taskId)}`, parsedBase.origin);
  if (await authorizeSubmitDestination({ vendor, url: target.href, carriesCredential: true })) return undefined;
  try {
    const doFetch = input.fetchImpl ?? fetchVendorWithBaseFallback;
    const response = await doFetch(target.href, {
      method: "GET",
      headers,
      redirect: "error",
      signal: input.signal ?? AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch((error) => ignoreExpectedError("vendor-cost-body-cancel", error));
      return undefined;
    }
    const body = await response.json().catch(() => null);
    if (!isJsonRecord(body) || body.success === false || looksLikeLogicalError(body) !== null) return undefined;
    const rows = Array.isArray(body.data) ? body.data.filter(isJsonRecord) : isJsonRecord(body.data) ? [body.data] : [];
    if (rows.length === 0) return undefined;
    if (input.status === "failed" && rows.some((row) => row.type === "error" && row.cost_credits === 0)) {
      return { settledCredits: 0, settledUsd: 0 };
    }
    const billable = rows.filter((row) => (row.type === "consume" || row.type === "error" || row.type === undefined)
      && (isFiniteNonNegative(row.cost_credits) || isFiniteNonNegative(row.cost_usd)));
    if (billable.length === 0) return undefined;
    let settledCredits = 0;
    let settledUsd = 0;
    let hasUsd = false;
    for (const row of billable) {
      const usd = isFiniteNonNegative(row.cost_usd) ? row.cost_usd : undefined;
      const credits = isFiniteNonNegative(row.cost_credits) ? row.cost_credits : usd !== undefined ? usd * CREDITS_PER_USD.apimart.rate : 0;
      settledCredits += credits;
      if (usd !== undefined) {
        settledUsd += usd;
        hasUsd = true;
      }
    }
    return { settledCredits, ...(hasUsd ? { settledUsd } : {}) };
  } catch {
    return undefined;
  }
}
