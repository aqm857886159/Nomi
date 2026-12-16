import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { bindIdempotencyKey, deriveWireIdempotencyKey, type WireIdempotencyKey } from "./generationIdempotencyKey";

it("derives a fixed-length, deterministic wire key from any internal identity", () => {
  const long = bindIdempotencyKey(`generation:${"r".repeat(300)}:attempt-1`);
  expect(deriveWireIdempotencyKey(long)).toBe(createHash("sha256").update(long).digest("hex"));
  expect(deriveWireIdempotencyKey(long)).toHaveLength(64);
  expect(deriveWireIdempotencyKey(long)).toBe(deriveWireIdempotencyKey(bindIdempotencyKey(long)));
  expect(deriveWireIdempotencyKey(bindIdempotencyKey("a"))).not.toBe(deriveWireIdempotencyKey(bindIdempotencyKey("b")));
});

it("keeps the wire key a distinct type: neither the internal key nor a plain string fits", () => {
  // @ts-expect-error an internal identity key is not a wire key
  const fromInternal: WireIdempotencyKey = bindIdempotencyKey("internal");
  // @ts-expect-error a plain string is not a wire key
  const fromString: WireIdempotencyKey = "plain";
  expect([fromInternal, fromString]).toHaveLength(2);
});
