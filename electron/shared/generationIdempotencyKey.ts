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
/** 供应商对幂等值写法的要求，写在接口声明里（`HttpOperation.idempotency`）。缺省 hex：定长 64 位十六进制。 */
export type WireIdempotencyShape = "hex" | "uuid";
/** 线上（供应商请求头）的幂等值，只能由 `deriveWireIdempotencyKey` 产出。 */
export type WireIdempotencyKey = string & { readonly [WIRE_IDEMPOTENCY_KEY_BRAND]: true };

/**
 * 内部身份键（账本 / 回执 / 对账用，可任意长）→ 供应商请求头的唯一派生口：同一内部键永远得同一个值，
 * 长度恒定。`vendorHttp` 的请求头只接这个类型，原文塞头在类型上写不出来。
 * hex 的算法不能换：升级前发出去、结果没回来的付费提交，靠同一个值让供应商认出是同一单。
 */
export function deriveWireIdempotencyKey(key: BoundIdempotencyKey, shape: WireIdempotencyShape = "hex"): WireIdempotencyKey {
  if (shape === "hex") return createHash("sha256").update(key).digest("hex") as WireIdempotencyKey;
  // 标准 UUID v5（RFC 9562 §5.5）：SHA-1(URL 命名空间 + 内部键)，再盖上版本位 5 和变体位。
  const urlNamespace = "6ba7b8119dad11d180b400c04fd430c8"; // nomi-secret-scan:allow RFC 9562 公开写明的 URL 命名空间编号，不是凭证
  const hash = createHash("sha1").update(Buffer.from(urlNamespace, "hex")).update(key).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  return hash.toString("hex", 0, 16).replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-") as WireIdempotencyKey;
}

export function bindIdempotencyKey(value: string): BoundIdempotencyKey {
  return requireBoundIdempotencyKey(value, "Paid submission");
}
