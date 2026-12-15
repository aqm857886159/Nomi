import { createHash } from "node:crypto";
declare const BOUND_IDEMPOTENCY_KEY_BRAND: unique symbol;
export type BoundIdempotencyKey = string & { readonly [BOUND_IDEMPOTENCY_KEY_BRAND]: true };

export function requireBoundIdempotencyKey(value: unknown, context: string): BoundIdempotencyKey {
  if (typeof value === "string" && /[\r\n]/.test(value)) {
    throw new Error(`${context} idempotency key contains invalid header characters`);
  }
  const key = typeof value === "string" ? value.trim() : "";
  if (!key) throw new Error(`${context} requires a non-empty bound idempotency key`);
  return key as BoundIdempotencyKey;
}

declare const WIRE_IDEMPOTENCY_KEY_BRAND: unique symbol;
/** 线上（供应商请求头）的幂等值：定长 64 位十六进制，只能由 `deriveWireIdempotencyKey` 产出。 */
export type WireIdempotencyKey = string & { readonly [WIRE_IDEMPOTENCY_KEY_BRAND]: true };

/**
 * 内部身份键（账本 / 回执 / 对账用，可任意长）→ 供应商请求头的唯一派生口：同一内部键永远得同一个值，
 * 长度恒定（秘塔文档限 ≤128）。`vendorHttp` 的请求头只接这个类型，原文塞头在类型上写不出来。
 */
export function deriveWireIdempotencyKey(key: BoundIdempotencyKey): WireIdempotencyKey {
  return createHash("sha256").update(key).digest("hex") as WireIdempotencyKey;
}

export function bindIdempotencyKey(value: string): BoundIdempotencyKey {
  return requireBoundIdempotencyKey(value, "Paid submission");
}
