import { describe, expect, it } from "vitest";
import type { NomiRenderAsset, NomiRenderClip } from "./exportManifest";
import { emitSeamTransition, evaluateBodyStreamCopyEligibility, planVisualTrackSegments, type VisualTrackUnit } from "./exportSegmentPlan";
import type { ExportProfile } from "./exportTypes";

const profile: ExportProfile = {
  preset: "publish",
  container: "mp4",
  videoCodec: "h264",
  audioCodec: "aac",
  audioMode: "mixdown",
  width: 1920,
  height: 1080,
  fps: 24,
  pixelFormat: "yuv420p",
  quality: "standard",
};

const bt709Asset = (id: string, overrides: Partial<NomiRenderAsset> = {}): NomiRenderAsset => ({
  id,
  kind: "video",
  absolutePath: `/media/${id}.mp4`,
  width: 1920,
  height: 1080,
  fps: 24,
  videoCodec: "h264",
  pixelFormat: "yuv420p",
  colorRange: "tv",
  colorSpace: "bt709",
  colorPrimaries: "bt709",
  colorTransfer: "bt709",
  ...overrides,
});

const clipRef = (clip: NomiRenderClip, asset: NomiRenderAsset) => ({ clip, asset });

describe("evaluateBodyStreamCopyEligibility", () => {
  it("marks an exact-match BT.709 tv H.264 1080p24 segment as stream-copy eligible", () => {
    const asset = bt709Asset("v1");
    const clip: NomiRenderClip = { id: "c1", assetId: "v1", startFrame: 0, endFrame: 240 };
    expect(evaluateBodyStreamCopyEligibility({
      clip, asset, clipOffsetFrames: 0, startFrame: 0, endFrame: 240, profile, textOverlays: [], hasMultipleVisualTracks: false,
    })).toEqual({ eligible: true, reasons: [] });
  });

  it.each([239, 120])("a %i-frame source filling a 240-frame slot needs re-encoding", (sourceEndFrame) => {
    const clip: NomiRenderClip = { id: "c1", assetId: "v1", startFrame: 0, endFrame: 240, sourceEndFrame };
    expect(evaluateBodyStreamCopyEligibility({
      clip, asset: bt709Asset("v1"), clipOffsetFrames: 0, startFrame: 0, endFrame: 240, profile, textOverlays: [], hasMultipleVisualTracks: false,
    })).toEqual({ eligible: false, reasons: ["retimed_video"] });
  });

  it("reports exact reencode reasons when color, codec, framing, overlay, or source offset mismatch", () => {
    const untagged = bt709Asset("v2", { colorSpace: undefined, colorRange: "pc", width: 1280, height: 720, videoCodec: "hevc" });
    const clip: NomiRenderClip = { id: "c2", assetId: "v2", startFrame: 0, endFrame: 120, sourceStartFrame: 24, transform: { fit: "cover", scale: 1.2 } };
    const result = evaluateBodyStreamCopyEligibility({
      clip, asset: untagged, clipOffsetFrames: 0, startFrame: 0, endFrame: 120, profile,
      textOverlays: [{ startFrame: 10, endFrame: 30 }], hasMultipleVisualTracks: true,
    });
    expect(result.eligible).toBe(false);
    expect(result.reasons).toEqual(expect.arrayContaining([
      "multi_visual_track",
      "text_overlay_active",
      "codec_mismatch",
      "resolution_mismatch",
      "color_normalization_required",
      "framing_transform_active",
      "non_zero_source_trim",
    ]));
  });
});

describe("planVisualTrackSegments", () => {
  it("isolates ONLY transition seams while leaving body segments untouched across chained transitions and gaps", () => {
    const a = clipRef({ id: "a", assetId: "a", startFrame: 10, endFrame: 110 }, bt709Asset("a"));
    const b = clipRef({ id: "b", assetId: "b", startFrame: 110, endFrame: 210 }, bt709Asset("b"));
    const c = clipRef({ id: "c", assetId: "c", startFrame: 210, endFrame: 310 }, bt709Asset("c"));
    const units: VisualTrackUnit<typeof a>[] = [{
      id: "transition_a",
      trackIndex: 0,
      startFrame: 10,
      grouped: true,
      clips: [a, b, c],
      transitions: [
        { fromClipId: "a", toClipId: "b", type: "dissolve", durationFrames: 12 },
        { fromClipId: "b", toClipId: "c", type: "fade", durationFrames: 10 },
      ],
    }];

    const plan = planVisualTrackSegments({ units, durationFrames: 330, profile });
    expect(plan.canConcatSequentially).toBe(true);
    expect(plan.allSegmentsStreamCopyEligible).toBe(false);
    expect(plan.segments.map((seg) => [seg.kind, seg.startFrame, seg.endFrame])).toEqual([
      ["gap", 0, 10],
      ["body", 10, 110],
      ["seam", 110, 122],
      ["body", 122, 210],
      ["seam", 210, 220],
      ["body", 220, 310],
      ["gap", 310, 330],
    ]);
    expect(plan.stats).toEqual({
      totalFrames: 330,
      bodyFrames: 278,
      seamFrames: 22,
      gapFrames: 30,
      streamCopyEligibleFrames: 100, // only `a` starts at sourceStart 0 with offset 0
    });
  });

  it("falls back to non-sequential mode when two units on the same track overlap", () => {
    const first = clipRef({ id: "a", assetId: "a", startFrame: 0, endFrame: 60 }, bt709Asset("a"));
    const overlap = clipRef({ id: "b", assetId: "b", startFrame: 30, endFrame: 90 }, bt709Asset("b"));
    const plan = planVisualTrackSegments({
      units: [
        { id: "a", trackIndex: 0, startFrame: 0, grouped: false, clips: [first], transitions: [] },
        { id: "b", trackIndex: 0, startFrame: 30, grouped: false, clips: [overlap], transitions: [] },
      ],
      durationFrames: 90,
      profile,
    });
    expect(plan.canConcatSequentially).toBe(false);
    expect(plan.segments).toEqual([]);
  });

  it("restores constant frame_rate with exact reciprocal rational before xfade for FFmpeg 7+ (including 29.97fps)", () => {
    const filters: string[] = [];
    emitSeamTransition({
      fromTailLabel: "from_tail",
      toHeadLabel: "to_head",
      transition: { fromClipId: "a", toClipId: "b", type: "dissolve", durationFrames: 6 },
      durationFrames: 6,
      fps: 29.97,
      profile: { ...profile, fps: 29.97 },
      backgroundColor: "black",
      seamKey: "s0",
      outLabel: "seam_out",
      filters,
    });
    expect(filters[0]).toContain("settb=100/2997,setpts=N,fps=2997/100:start_time=0:round=near[clip_s0_xf_from]");
    expect(filters[1]).toContain("settb=100/2997,setpts=N,fps=2997/100:start_time=0:round=near[clip_s0_xf_to]");
    expect(filters[2]).toContain("[clip_s0_xf_from][clip_s0_xf_to]xfade=transition=fade:");
  });
});
