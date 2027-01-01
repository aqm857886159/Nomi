import { describe, expect, it } from "vitest";
import { clampFramingScale, cleanFraming, computeFramedRect, DEFAULT_CLIP_FRAMING, framedVisibleFraction, isSimpleFraming } from "./clipFraming";

describe("shared clipFraming math", () => {
  it("sanitizes raw transform objects and clamps scale into [0.25, 4]", () => {
    expect(cleanFraming(undefined)).toEqual(DEFAULT_CLIP_FRAMING);
    expect(cleanFraming({ fit: "cover", scale: 99, offsetX: 0.25, offsetY: Number.NaN })).toEqual({
      fit: "cover",
      scale: 4,
      offsetX: 0.25,
      offsetY: 0,
    });
    expect(clampFramingScale(0.01)).toBe(0.25);
    expect(isSimpleFraming(DEFAULT_CLIP_FRAMING)).toBe(true);
    expect(isSimpleFraming(cleanFraming({ fit: "cover", scale: 1, offsetX: 0.1 }))).toBe(false);
  });

  it("accounts for offset translation when computing visible fraction", () => {
    const centered = framedVisibleFraction(DEFAULT_CLIP_FRAMING, 320, 180, 320, 180);
    expect(centered).toBeCloseTo(1, 6);
    const shiftedHalfRight = framedVisibleFraction({ fit: "contain", scale: 1, offsetX: 0.5, offsetY: 0 }, 320, 180, 320, 180);
    expect(shiftedHalfRight).toBeCloseTo(0.5, 6);
    const rect = computeFramedRect({ fit: "cover", scale: 1, offsetX: 0, offsetY: 0 }, 360, 640, 640, 360);
    expect(rect.height).toBeCloseTo(640, 6);
    expect(rect.width).toBeCloseTo((640 * 16) / 9, 4);
  });
});
