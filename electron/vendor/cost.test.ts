import { describe, expect, it } from "vitest";
import { readTaskCostActual } from "../tasks/taskResultReading";

describe("readTaskCostActual（收口到 taskResultReading 唯一扣费读法）", () => {
  it("reads APIMart credits_cost without confusing the money cost field", () => {
    expect(
      readTaskCostActual({
        vendorKey: "apimart",
        response: { data: { cost: 0.852, credits_cost: 8.52, status: "completed" } },
      }).actualCost,
    ).toEqual({ amount: 8.52, unit: "credits", provider: "apimart" });
  });

  it("reads APIMart records nested in a data array and keeps zero as known", () => {
    expect(readTaskCostActual({ vendorKey: "APIMART", response: { data: [{ credits_cost: 0 }] } }).actualCost).toEqual({
      amount: 0,
      unit: "credits",
      provider: "apimart",
    });
  });

  it("reads KIE recordInfo creditsConsumed", () => {
    expect(
      readTaskCostActual({
        vendorKey: "kie",
        response: { code: 200, data: { state: "success", creditsConsumed: 50, resultJson: "{\"resultUrls\":[]}" } },
      }).actualCost,
    ).toEqual({ amount: 50, unit: "credits", provider: "kie" });
  });

  it("does not guess for missing, invalid, empty-vendor, or undeclared custom-vendor responses", () => {
    expect(readTaskCostActual({ vendorKey: "apimart", response: { data: { credits_cost: "8.52" } } }).actualCost).toBeUndefined();
    expect(readTaskCostActual({ vendorKey: "kie", response: { data: { creditsConsumed: -1 } } }).actualCost).toBeUndefined();
    expect(readTaskCostActual({ vendorKey: "", response: { data: { credits_cost: 8 } } }).actualCost).toBeUndefined();
    expect(readTaskCostActual({ vendorKey: "custom", response: { data: { cost: 3, credits_cost: 8 } } }).actualCost).toBeUndefined();
  });
});
