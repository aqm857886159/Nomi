import { expect, it } from "vitest";
import { sanitizeForBroadCompat, sanitizeObjectStrings } from "./promptSanitize";

it.each(["←→⇐⇒", "👩‍🎨 é", "“A”—‘B’… × ≥ −　", ""])("preserves creator text %s", text => {
  expect(sanitizeForBroadCompat(text)).toBe(text);
  expect(sanitizeObjectStrings({ nested: [text, 42, null] })).toEqual({ nested: [text, 42, null] });
});
