import { expect, it } from "vitest";
import { modelArgumentTolerance } from "./modelArgumentTolerance";

it("maps aliases before filtering unknown fields and preserves canonical values", () => {
  const prepare = modelArgumentTolerance({ knownFields: ["title"], fieldAliases: { title: ["name"] } });
  expect(prepare({ name: "A", extra: 1 })).toEqual({ title: "A" });
  expect(prepare({ name: "A", title: "B" })).toEqual({ title: "B" });
});
