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
import { codeDeclaredFallbackOrigins, fetchVendorWithBaseFallback } from "./vendorBaseFallback";
import { authorizeSubmitDestination } from "./vendorOutboundGuard";

export type ProviderCostActual = {
  amount: number;
  unit: "credits";
  provider: string;
};

type CostFieldPath = readonly string[];

const COST_FIELDS_BY_PROVIDER: Record<string, readonly CostFieldPath[]> = {
  apimart: [["data", "credits_cost"]],
  kie: [["data", "creditsConsumed"]],
};

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function readPath(value: unknown, path: CostFieldPath): unknown {
  let current = value;
  for (const segment of path) {
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return undefined;
      current = current[index];
      continue;
    }
    if (!current || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/**
 * Some providers wrap the final record in an array (`data[0]`), while others
 * return an object.  Walk only object keys so we can support both without
 * knowing a vendor's entire response schema.
 */
function findNumericField(value: unknown, field: string): number | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findNumericField(item, field);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const direct = record[field];
  if (isFiniteNonNegative(direct)) return direct;
  for (const child of Object.values(record)) {
    const found = findNumericField(child, field);
    if (found !== undefined) return found;
  }
  return undefined;
}

export function extractProviderCostActual(providerKey: string, response: unknown): ProviderCostActual | undefined {
  const provider = String(providerKey || "").trim().toLowerCase();
  const paths = COST_FIELDS_BY_PROVIDER[provider];
  if (!provider || !paths) return undefined;
  for (const path of paths) {
    const direct = readPath(response, path);
    if (isFiniteNonNegative(direct)) return { amount: direct, unit: "credits", provider };
    const fallback = findNumericField(response, path[path.length - 1]);
    if (fallback !== undefined) return { amount: fallback, unit: "credits", provider };
  }
  return undefined;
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
      const credits = isFiniteNonNegative(row.cost_credits) ? row.cost_credits : usd !== undefined ? usd * 10 : 0;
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
