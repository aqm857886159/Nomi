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

it("derives a standard, deterministic UUID when the provider only takes that shape", () => {
  const url = bindIdempotencyKey("https://www.example.com/");
  // 标准 UUID v5（URL 命名空间）的公开对照值，用 Python uuid.uuid5 独立算出。
  expect(deriveWireIdempotencyKey(url, "uuid")).toBe("3d3ed9d2-aa3d-5fa6-90e8-ed662e90f559");
  expect(deriveWireIdempotencyKey(url, "uuid")).toBe(deriveWireIdempotencyKey(url, "uuid"));
  expect(deriveWireIdempotencyKey(bindIdempotencyKey("a"), "uuid")).not.toBe(deriveWireIdempotencyKey(bindIdempotencyKey("b"), "uuid"));
});

it("keeps the wire key a distinct type: neither the internal key nor a plain string fits", () => {
  // @ts-expect-error an internal identity key is not a wire key
  const fromInternal: WireIdempotencyKey = bindIdempotencyKey("internal");
  // @ts-expect-error a plain string is not a wire key
  const fromString: WireIdempotencyKey = "plain";
  expect([fromInternal, fromString]).toHaveLength(2);
});
