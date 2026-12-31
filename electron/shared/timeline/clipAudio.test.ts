import { describe, expect, it } from "vitest";
import { clipAudioLinearGain, gainFromDecibels, isClipAudioSilent, MAX_CLIP_GAIN_DB, MIN_CLIP_GAIN_DB } from "./clipAudio";

describe("shared clipAudio gain semantics", () => {
  it("treats <= -60 dB (0%) and muted as true silence (linear gain 0)", () => {
    expect(MIN_CLIP_GAIN_DB).toBe(-60);
    expect(MAX_CLIP_GAIN_DB).toBe(0);
    expect(gainFromDecibels(-60)).toBe(0);
    expect(gainFromDecibels(-72)).toBe(0);
    expect(isClipAudioSilent({ gainDb: -60, muted: false })).toBe(true);
    expect(isClipAudioSilent({ gainDb: 0, muted: true })).toBe(true);
    expect(clipAudioLinearGain({ gainDb: -60, muted: false })).toBe(0);
    expect(clipAudioLinearGain({ gainDb: 0, muted: true })).toBe(0);
  });

  it("preserves standard dB conversion for 1%, 50%, and 100%", () => {
    expect(isClipAudioSilent({ gainDb: -40, muted: false })).toBe(false);
    expect(clipAudioLinearGain({ gainDb: -40, muted: false })).toBeCloseTo(0.01, 6);
    expect(clipAudioLinearGain({ gainDb: -6.02, muted: false })).toBeCloseTo(0.5, 3);
    expect(clipAudioLinearGain({ gainDb: 0, muted: false })).toBe(1);
    expect(clipAudioLinearGain(undefined)).toBe(1);
  });
});
