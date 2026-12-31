import { describe, expect, it } from "vitest";
import { availableSourceFrames } from "./mediaFrames";

describe("availableSourceFrames", () => {
  it("rounds measured duration to frames consistently across preview and jianying", () => {
    // 3.018s @ 30fps = 90.54 帧：此前预览算 91 帧、剪映 Math.floor(90.54 + 0.3) 算 90 帧误报 audioShort
    expect(availableSourceFrames(3.018, 30)).toBe(91);
    expect(availableSourceFrames(2.991, 30)).toBe(90);
    expect(availableSourceFrames(2.98, 30)).toBe(89);
    expect(availableSourceFrames(2, 30)).toBe(60);
  });

  it("returns 0 for non-positive or non-finite inputs", () => {
    expect(availableSourceFrames(0, 30)).toBe(0);
    expect(availableSourceFrames(-1, 30)).toBe(0);
    expect(availableSourceFrames(Number.NaN, 30)).toBe(0);
    expect(availableSourceFrames(3, 0)).toBe(0);
  });
});
