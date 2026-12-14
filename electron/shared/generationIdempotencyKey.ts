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

export function bindIdempotencyKey(value: string): BoundIdempotencyKey {
  return requireBoundIdempotencyKey(value, "Paid submission");
}
