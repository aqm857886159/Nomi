import { describe, expect, it } from "vitest";
import { BT709_SETPARAMS } from "./colorNormalize";
import type { NomiRenderManifestV1 } from "./exportManifest";
import type { ExportProfile } from "./exportTypes";
import { compileFfmpegFiltergraph } from "./ffmpegFiltergraph";
import { FfmpegFiltergraphError } from "./ffmpegGraphPrimitives";

const profile: ExportProfile = {
  preset: "publish",
  container: "mp4",
  videoCodec: "h264",
  audioCodec: "none",
  audioMode: "mute",
  width: 1920,
  height: 1080,
  fps: 30,
  pixelFormat: "yuv420p",
  quality: "standard",
};

function manifest(overrides: Partial<NomiRenderManifestV1> = {}): NomiRenderManifestV1 {
  return {
    version: 1,
    projectId: "project-1",
    createdAt: "2026-05-24T00:00:00.000Z",
    timeline: {
      fps: 30,
      durationFrames: 150,
      range: { startFrame: 0, endFrame: 150 },
      tracks: [],
    },
    profile,
    assets: {},
    ...overrides,
  };
}

describe("compileFfmpegFiltergraph", () => {
  it("builds BT.709 normalized sequential graph for one image clip without redundant overlay", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        assets: {
          image1: { id: "image1", kind: "image", absolutePath: "/media/still.png", width: 1000, height: 800 },
        },
        timeline: {
          fps: 30,
          durationFrames: 150,
          range: { startFrame: 0, endFrame: 150 },
          tracks: [{ id: "visual-1", kind: "visual", clips: [{ id: "clip-1", assetId: "image1", startFrame: 0, endFrame: 150 }] }],
        },
      }),
    });

    expect(plan.inputs).toEqual([{ assetId: "image1", path: "/media/still.png", kind: "image", inputArgs: [] }]);
    expect(plan.filterComplex).toContain("[0:v]settb=AVTB,setpts=PTS-501,fps=30:start_time=0:round=up,tpad=stop_mode=clone:stop=-1,trim=start_frame=0:end_frame=150,setpts=N+0[clip_clip_1_segment]");
    // 默认取景 contain×1：全范围静态图按 BT.709 tv 归一 + 等比补黑边直出，零冗余 overlay
    expect(plan.filterComplex).toContain("scale=w=1920:h=1080:force_original_aspect_ratio=decrease:force_divisible_by=2:out_color_matrix=bt709:in_range=pc:out_range=tv:flags=lanczos+accurate_rnd+full_chroma_int,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p");
    expect(plan.filterComplex).toContain(`[vcomposite]format=yuv420p,${BT709_SETPARAMS}[vout]`);
    expect(plan.filterComplex).not.toContain("overlay=");
    expect(plan.filterComplex).not.toContain("color=white");
    expect(plan.videoOutputLabel).toBe("[vout]");
    expect(plan.segmentStats).toMatchObject({ totalFrames: 150, bodyFrames: 150, seamFrames: 0, gapFrames: 0 });
  });

  it("cover 取景 → max 缩放铺满；非零 offset 进 overlay 位置", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        assets: { image1: { id: "image1", kind: "image", absolutePath: "/media/still.png" } },
        timeline: {
          fps: 30,
          durationFrames: 150,
          range: { startFrame: 0, endFrame: 150 },
          tracks: [{ id: "visual-1", kind: "visual", clips: [{ id: "clip-1", assetId: "image1", startFrame: 0, endFrame: 150, transform: { fit: "cover", scale: 1.5, offsetX: 0.2, offsetY: -0.1 } }] }],
        },
      }),
    });
    expect(plan.filterComplex).toContain("scale=w=2880:h=1620:force_original_aspect_ratio=increase:out_color_matrix=bt709:in_range=pc:out_range=tv");
    expect(plan.filterComplex).toContain("overlay=x='(main_w-overlay_w)/2+(0.2)*main_w':y='(main_h-overlay_h)/2+(-0.1)*main_h'");
  });

  it("builds trim/scale BT.709 graph for one video clip honoring source frames", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        assets: {
          video1: { id: "video1", kind: "video", absolutePath: "/media/source.mov", durationSeconds: 30, width: 3840, height: 2160, fps: 30 },
        },
        timeline: {
          fps: 30,
          durationFrames: 60,
          range: { startFrame: 0, endFrame: 60 },
          tracks: [{ id: "visual-1", kind: "visual", clips: [{ id: "clip-1", assetId: "video1", startFrame: 0, endFrame: 60, sourceStartFrame: 30, sourceEndFrame: 90 }] }],
        },
      }),
    });

    expect(plan.inputs).toEqual([{ assetId: "video1", path: "/media/source.mov", kind: "video", inputArgs: [] }]);
    expect(plan.filterComplex).toContain("[0:v]settb=AVTB,setpts=PTS-501,fps=30:start_time=0:round=up,tpad=stop_mode=clone:stop=-1,trim=start_frame=30:end_frame=90,setpts=N+0[clip_clip_1_segment]");
    expect(plan.filterComplex).toContain("scale=w=1920:h=1080:force_original_aspect_ratio=decrease:force_divisible_by=2:in_color_matrix=bt709:out_color_matrix=bt709:in_range=tv:out_range=tv");
    expect(plan.filterComplex).toContain(BT709_SETPARAMS);
  });

  it("preserves deterministic bottom-to-top layer order for overlapping visual tracks", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        assets: {
          bottom: { id: "bottom", kind: "image", absolutePath: "/media/bottom.png" },
          top: { id: "top", kind: "image", absolutePath: "/media/top.png" },
        },
        timeline: {
          fps: 30,
          durationFrames: 60,
          range: { startFrame: 0, endFrame: 60 },
          tracks: [
            { id: "bottom-track", kind: "visual", clips: [{ id: "clip-bottom", assetId: "bottom", startFrame: 0, endFrame: 60 }] },
            { id: "top-track", kind: "visual", clips: [{ id: "clip-top", assetId: "top", startFrame: 0, endFrame: 60 }] },
          ],
        },
      }),
    });

    expect(plan.filterComplex.indexOf("[clip_clip_bottom_ready]")).toBeLessThan(plan.filterComplex.indexOf("[clip_clip_top_fitted]"));
    expect(plan.filterComplex).toContain("[vbase][clip_clip_top_fitted]overlay");
  });

  it("splits repeated visual inputs before branching the filtergraph", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        assets: { video1: { id: "video1", kind: "video", absolutePath: "/media/source.mp4" } },
        timeline: {
          fps: 30,
          durationFrames: 120,
          range: { startFrame: 0, endFrame: 120 },
          tracks: [{
            id: "visual-1",
            kind: "visual",
            clips: [
              { id: "clip-first", assetId: "video1", startFrame: 0, endFrame: 60 },
              { id: "clip-second", assetId: "video1", startFrame: 60, endFrame: 120 },
            ],
          }],
        },
      }),
    });

    expect(plan.filterComplex).toContain("[0:v]split=2[clip_clip_first_video_source][clip_clip_second_video_source]");
    expect(plan.filterComplex).toContain("[clip_clip_first_video_source]settb=AVTB");
    expect(plan.filterComplex).toContain("[clip_clip_second_video_source]settb=AVTB");
    expect(plan.filterComplex).toContain("concat=n=2:v=1:a=0");
  });

  it("emits exact BT.709 black gap segments around non-zero-start visual clips", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        assets: {
          image1: { id: "image1", kind: "image", absolutePath: "/media/still.png" },
        },
        timeline: {
          fps: 30,
          durationFrames: 150,
          range: { startFrame: 0, endFrame: 150 },
          tracks: [{ id: "visual-1", kind: "visual", clips: [{ id: "clip-1", assetId: "image1", startFrame: 60, endFrame: 90 }] }],
        },
      }),
    });

    expect(plan.filterComplex).toContain("color=black:size=1920x1080:rate=30:");
    expect(plan.filterComplex).toContain("trim=end_frame=60,settb=1/30,setpts=N[seg_0]");
    expect(plan.filterComplex).toContain("trim=start_frame=0:end_frame=30,setpts=N+0[clip_clip_1_segment]");
    expect(plan.filterComplex).toContain("trim=end_frame=60,settb=1/30,setpts=N[seg_2]");
    expect(plan.filterComplex).toContain("concat=n=3:v=1:a=0,settb=1/30,setpts=N[vcomposite]");
    expect(plan.filterComplex).toContain(`[vcomposite]format=yuv420p,${BT709_SETPARAMS}[vout]`);
    expect(plan.segmentStats).toMatchObject({ totalFrames: 150, bodyFrames: 30, gapFrames: 120, seamFrames: 0 });
  });

  it("classifies missing asset before FFmpeg spawn", () => {
    expect(() => compileFfmpegFiltergraph({
      manifest: manifest({
        timeline: {
          fps: 30,
          durationFrames: 30,
          range: { startFrame: 0, endFrame: 30 },
          tracks: [{ id: "visual-1", kind: "visual", clips: [{ id: "clip-1", assetId: "missing", startFrame: 0, endFrame: 30 }] }],
        },
        assets: {},
      }),
    })).toThrow(FfmpegFiltergraphError);

    try {
      compileFfmpegFiltergraph({
        manifest: manifest({
          timeline: {
            fps: 30,
            durationFrames: 30,
            range: { startFrame: 0, endFrame: 30 },
            tracks: [{ id: "visual-1", kind: "visual", clips: [{ id: "clip-1", assetId: "missing", startFrame: 0, endFrame: 30 }] }],
          },
          assets: {},
        }),
      });
    } catch (error) {
      expect(error).toBeInstanceOf(FfmpegFiltergraphError);
      expect((error as FfmpegFiltergraphError).code).toBe("missing_asset");
    }
  });

  it("audioCodec none → 不产出音频输出", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        assets: { a1: { id: "a1", kind: "audio", absolutePath: "/media/a1.wav", durationSeconds: 10 } },
        timeline: {
          fps: 30, durationFrames: 150, range: { startFrame: 0, endFrame: 150 },
          tracks: [{ id: "audio-1", kind: "audio", clips: [{ id: "a-clip-1", assetId: "a1", startFrame: 0, endFrame: 150 }] }],
        },
      }),
    });
    expect(plan.audioOutputLabel).toBeUndefined();
    expect(plan.filterComplex).not.toContain("[aout]");
  });

  it("单个音频源 → 48kHz 立体声归一 + sample-exact adelay 直出 [aout]，不用 amix", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        profile: { ...profile, audioCodec: "aac", audioMode: "mixdown" },
        assets: { a1: { id: "a1", kind: "audio", absolutePath: "/media/a1.wav", durationSeconds: 10 } },
        timeline: {
          fps: 30, durationFrames: 300, range: { startFrame: 0, endFrame: 300 },
          tracks: [{ id: "audio-1", kind: "audio", clips: [{ id: "a-clip-1", assetId: "a1", startFrame: 30, endFrame: 180 }] }],
        },
      }),
    });
    expect(plan.audioOutputLabel).toBe("[aout]");
    expect(plan.filterComplex).toContain(
      "[0:a]aresample=48000:first_pts=0,pan=stereo|FL=FL+FC+0.707*BL+0.707*SL|FR=FR+FC+0.707*BR+0.707*SR," +
      "atrim=start=0:end=5,asetpts=PTS-STARTPTS,adelay=48000S:all=1[aout]",
    );
    expect(plan.filterComplex).not.toContain("amix");
  });

  it("applies clip gain and frame-based fades before timeline delay", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        profile: { ...profile, audioCodec: "aac", audioMode: "mixdown" },
        assets: { a1: { id: "a1", kind: "audio", absolutePath: "/media/a1.wav", durationSeconds: 10 } },
        timeline: {
          fps: 30,
          durationFrames: 300,
          range: { startFrame: 0, endFrame: 300 },
          tracks: [{
            id: "audio-1",
            kind: "audio",
            clips: [{
              id: "a-clip-1",
              assetId: "a1",
              startFrame: 30,
              endFrame: 180,
              audio: { gainDb: -6, muted: false, fadeInFrames: 15, fadeOutFrames: 30 },
            }],
          }],
        },
      }),
    });

    expect(plan.filterComplex).toContain(
      "atrim=start=0:end=5,asetpts=PTS-STARTPTS," +
      "volume=0.501187,afade=t=in:st=0:d=0.5,afade=t=out:st=4:d=1," +
      "adelay=48000S:all=1[aout]",
    );
  });

  it("uses zero volume for clip mute and keeps explicit defaults clean", () => {
    const makeAudioPlan = (audio: { gainDb: number; muted: boolean; fadeInFrames: number; fadeOutFrames: number }) => compileFfmpegFiltergraph({
      manifest: manifest({
        profile: { ...profile, audioCodec: "aac", audioMode: "mixdown" },
        assets: { a1: { id: "a1", kind: "audio", absolutePath: "/media/a1.wav", durationSeconds: 10 } },
        timeline: {
          fps: 30,
          durationFrames: 150,
          range: { startFrame: 0, endFrame: 150 },
          tracks: [{ id: "audio-1", kind: "audio", clips: [{ id: "clip", assetId: "a1", startFrame: 0, endFrame: 150, audio }] }],
        },
      }),
    });

    expect(makeAudioPlan({ gainDb: -6, muted: true, fadeInFrames: 0, fadeOutFrames: 0 }).filterComplex)
      .toContain("asetpts=PTS-STARTPTS,volume=0,adelay=0S:all=1[aout]");
    expect(makeAudioPlan({ gainDb: -60, muted: false, fadeInFrames: 0, fadeOutFrames: 0 }).filterComplex)
      .toContain("asetpts=PTS-STARTPTS,volume=0,adelay=0S:all=1[aout]");
    expect(makeAudioPlan({ gainDb: -60, muted: false, fadeInFrames: 0, fadeOutFrames: 0 }).audioExpected)
      .toBe(false);
    expect(makeAudioPlan({ gainDb: 0, muted: false, fadeInFrames: 0, fadeOutFrames: 0 }).filterComplex)
      .toContain("atrim=start=0:end=5,asetpts=PTS-STARTPTS,adelay=0S:all=1[aout]");

    // 音频 atrim 始终按可见时长 clipDurationFrames 裁切，不受过期 sourceEndFrame 漂移影响
    const staleEndPlan = compileFfmpegFiltergraph({
      manifest: manifest({
        profile: { ...profile, audioCodec: "aac", audioMode: "mixdown" },
        assets: { a1: { id: "a1", kind: "audio", absolutePath: "/media/a1.wav", durationSeconds: 10 } },
        timeline: {
          fps: 30, durationFrames: 60, range: { startFrame: 0, endFrame: 60 },
          tracks: [{ id: "audio-1", kind: "audio", clips: [{ id: "clip", assetId: "a1", startFrame: 0, endFrame: 60, sourceStartFrame: 30, sourceEndFrame: 210 }] }],
        },
      }),
    });
    expect(staleEndPlan.filterComplex).toContain("atrim=start=1:end=3,");
  });

  it("多个音频源 → 48kHz 样本精确补齐并用 FFmpeg 6.1.1 normalize=0 混音", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        profile: { ...profile, audioCodec: "aac", audioMode: "mixdown" },
        assets: {
          a1: { id: "a1", kind: "audio", absolutePath: "/media/a1.wav", durationSeconds: 10 },
          a2: { id: "a2", kind: "audio", absolutePath: "/media/a2.wav", durationSeconds: 10 },
        },
        timeline: {
          fps: 30, durationFrames: 300, range: { startFrame: 0, endFrame: 300 },
          tracks: [
            { id: "audio-1", kind: "audio", clips: [{ id: "a-clip-1", assetId: "a1", startFrame: 0, endFrame: 150 }] },
            { id: "audio-2", kind: "audio", clips: [{ id: "a-clip-2", assetId: "a2", startFrame: 30, endFrame: 180 }] },
          ],
        },
      }),
    });
    expect(plan.audioOutputLabel).toBe("[aout]");
    expect(plan.filterComplex).toContain("adelay=0S:all=1,apad,atrim=end_sample=480000[clip_a_clip_1_audio0]");
    expect(plan.filterComplex).toContain("adelay=48000S:all=1,apad,atrim=end_sample=480000[clip_a_clip_2_audio1]");
    expect(plan.filterComplex).toContain("amix=inputs=2:duration=longest:dropout_transition=0:normalize=0[aout]");
  });

  it("多轨配乐 + 旁白 + 音效并发 → 全部参与 amix 混音", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        profile: { ...profile, audioCodec: "aac", audioMode: "mixdown" },
        assets: {
          bgm: { id: "bgm", kind: "audio", absolutePath: "/media/bgm.wav", durationSeconds: 10 },
          vo: { id: "vo", kind: "audio", absolutePath: "/media/vo.wav", durationSeconds: 4 },
          sfx: { id: "sfx", kind: "audio", absolutePath: "/media/sfx.wav", durationSeconds: 1 },
        },
        timeline: {
          fps: 30, durationFrames: 300, range: { startFrame: 0, endFrame: 300 },
          tracks: [
            { id: "audioTrack", kind: "audio", clips: [{ id: "bgm-1", assetId: "bgm", startFrame: 0, endFrame: 300 }] },
            { id: "audioTrack-2", kind: "audio", clips: [{ id: "vo-1", assetId: "vo", startFrame: 30, endFrame: 150 }] },
            { id: "audioTrack-3", kind: "audio", clips: [{ id: "sfx-1", assetId: "sfx", startFrame: 60, endFrame: 90 }] },
          ],
        },
      }),
    });
    expect(plan.audioOutputLabel).toBe("[aout]");
    expect(plan.filterComplex).toContain("adelay=0S:all=1,apad,atrim=end_sample=480000[clip_bgm_1_audio0]");
    expect(plan.filterComplex).toContain("adelay=48000S:all=1,apad,atrim=end_sample=480000[clip_vo_1_audio1]");
    expect(plan.filterComplex).toContain("adelay=96000S:all=1,apad,atrim=end_sample=480000[clip_sfx_1_audio2]");
    expect(plan.filterComplex).toContain("amix=inputs=3:duration=longest:dropout_transition=0:normalize=0[aout]");
  });

  it("从自带音轨的 video clip 提取源音轨（hasAudio）", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        profile: { ...profile, audioCodec: "aac", audioMode: "mixdown" },
        assets: {
          video1: { id: "video1", kind: "video", absolutePath: "/media/clip.mp4", durationSeconds: 30, hasAudio: true },
        },
        timeline: {
          fps: 30, durationFrames: 60, range: { startFrame: 0, endFrame: 60 },
          tracks: [{ id: "visual-1", kind: "visual", clips: [{ id: "clip-1", assetId: "video1", startFrame: 0, endFrame: 60, sourceStartFrame: 30, sourceEndFrame: 90 }] }],
        },
      }),
    });
    expect(plan.filterComplex).toContain("trim=start_frame=30:end_frame=90");
    expect(plan.audioOutputLabel).toBe("[aout]");
    expect(plan.filterComplex).toContain("atrim=start=1:end=3,asetpts=PTS-STARTPTS,adelay=0S:all=1[aout]");
  });

  it("短视频只对探测到的原声变速，定格补静音，伴音仍按原样混入", () => {
    const video = { id: "take", kind: "video" as const, absolutePath: "/media/take.mp4", hasAudio: true };
    const clip = { id: "take", assetId: video.id, startFrame: 30, endFrame: 90, sourceStartFrame: 6, sourceEndFrame: 60 };
    const plan = compileFfmpegFiltergraph({ manifest: manifest({
      profile: { ...profile, audioCodec: "aac", audioMode: "mixdown" },
      assets: {
        take: video, silent: { ...video, id: "silent", hasAudio: false },
        music: { id: "music", kind: "audio", absolutePath: "/media/music.wav" },
      },
      timeline: {
        fps: 30, durationFrames: 210, range: { startFrame: 0, endFrame: 210 },
        tracks: [
          { id: "v", kind: "visual", clips: [clip,
            { ...clip, id: "hold", startFrame: 90, endFrame: 150, sourceEndFrame: 36 },
            { ...clip, id: "silent", assetId: "silent", startFrame: 150, endFrame: 210 },
          ] },
          { id: "a", kind: "audio", clips: [{ id: "music", assetId: "music", startFrame: 0, endFrame: 210, sourceEndFrame: 150 }] },
        ],
      },
    }) });
    expect(plan.filterComplex).toContain("atrim=start=0.2:end=2,asetpts=PTS-STARTPTS,atempo=0.9,apad,atrim=end_sample=96000,adelay=48000S:all=1");
    expect(plan.filterComplex).toContain("atrim=start=0.2:end=1.2,asetpts=PTS-STARTPTS,apad,atrim=end_sample=96000,adelay=144000S:all=1");
    expect(plan.filterComplex).toContain("atrim=start=0:end=7,asetpts=PTS-STARTPTS,adelay=0S:all=1");
    expect(plan.filterComplex).not.toContain("[1:a]");
    expect(plan.filterComplex.match(/atempo=/g)).toHaveLength(1);
    expect(plan.filterComplex).toContain("amix=inputs=3:");
  });

  it("asplits repeated video audio inputs before mixing", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        profile: { ...profile, audioCodec: "aac", audioMode: "mixdown" },
        assets: { video1: { id: "video1", kind: "video", absolutePath: "/media/clip.mp4", hasAudio: true } },
        timeline: {
          fps: 30,
          durationFrames: 120,
          range: { startFrame: 0, endFrame: 120 },
          tracks: [{
            id: "visual-1",
            kind: "visual",
            clips: [
              { id: "clip-first", assetId: "video1", startFrame: 0, endFrame: 60 },
              { id: "clip-second", assetId: "video1", startFrame: 60, endFrame: 120 },
            ],
          }],
        },
      }),
    });

    expect(plan.filterComplex).toContain("[0:a]asplit=2[clip_clip_first_audio_source][clip_clip_second_audio_source]");
    expect(plan.filterComplex).toContain("[clip_clip_first_audio_source]aresample=48000:first_pts=0");
    expect(plan.filterComplex).toContain("[clip_clip_second_audio_source]aresample=48000:first_pts=0");
  });

  it("video clip 无音轨（hasAudio 未设）→ 不产出音频", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        profile: { ...profile, audioCodec: "aac", audioMode: "mixdown" },
        assets: { video1: { id: "video1", kind: "video", absolutePath: "/media/silent.mp4", durationSeconds: 30 } },
        timeline: {
          fps: 30, durationFrames: 60, range: { startFrame: 0, endFrame: 60 },
          tracks: [{ id: "visual-1", kind: "visual", clips: [{ id: "clip-1", assetId: "video1", startFrame: 0, endFrame: 60 }] }],
        },
      }),
    });
    expect(plan.audioOutputLabel).toBeUndefined();
  });

  it("appends BT.709 pre-normalized text overlay chain after the visual graph", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        assets: {
          image1: { id: "image1", kind: "image", absolutePath: "/media/still.png", width: 1000, height: 800 },
        },
        timeline: {
          fps: 30,
          durationFrames: 150,
          range: { startFrame: 0, endFrame: 150 },
          tracks: [{ id: "visual-1", kind: "visual", clips: [{ id: "clip-1", assetId: "image1", startFrame: 0, endFrame: 150 }] }],
        },
      }),
      textOverlays: [
        { path: "/tmp/job/text-overlay-0.png", startFrame: 0, endFrame: 90 },
        { path: "/tmp/job/text-overlay-1.png", startFrame: 30, endFrame: 150 },
      ],
    });

    expect(plan.inputs[1]).toEqual({ assetId: "text_overlay_0", path: "/tmp/job/text-overlay-0.png", kind: "image", inputArgs: [] });
    expect(plan.inputs[2]).toEqual({ assetId: "text_overlay_1", path: "/tmp/job/text-overlay-1.png", kind: "image", inputArgs: [] });
    // 每条字幕在 tpad 之前先做一次 BT.709 yuva420p 转换，避免逐克隆帧重复转换和 BT.601 色偏
    expect(plan.filterComplex).toContain(`[1:v]scale=in_range=pc:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuva420p,${BT709_SETPARAMS}[vtxtcolor0]`);
    expect(plan.filterComplex).toContain("[vtxtcolor0]settb=AVTB,setpts=PTS-501,fps=30:start_time=0:round=up,tpad=stop_mode=clone:stop=-1,trim=start_frame=0:end_frame=90,setpts=N+0[vtxtsrc0]");
    expect(plan.filterComplex).toContain("[vtxtcolor1]settb=AVTB,setpts=PTS-501,fps=30:start_time=0:round=up,tpad=stop_mode=clone:stop=-1,trim=start_frame=0:end_frame=120,setpts=N+30[vtxtsrc1]");
    expect(plan.filterComplex).toContain("[vcomposite][vtxtsrc0]overlay=0:0:eof_action=pass[vtxt0]");
    expect(plan.filterComplex).toContain(`[vtxt0][vtxtsrc1]overlay=0:0:eof_action=pass,format=yuv420p,${BT709_SETPARAMS}[voutfinal]`);
    expect(plan.videoOutputLabel).toBe("[voutfinal]");
  });

  it("leaves the graph untouched when there are no text overlays", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        assets: { image1: { id: "image1", kind: "image", absolutePath: "/media/still.png" } },
        timeline: {
          fps: 30,
          durationFrames: 150,
          range: { startFrame: 0, endFrame: 150 },
          tracks: [{ id: "visual-1", kind: "visual", clips: [{ id: "clip-1", assetId: "image1", startFrame: 0, endFrame: 150 }] }],
        },
      }),
      textOverlays: [],
    });
    expect(plan.videoOutputLabel).toBe("[vout]");
    expect(plan.filterComplex).not.toContain("text_overlay");
    expect(plan.inputs).toHaveLength(1);
  });

  describe("文字叠加层的生成预算", () => {
    const FPS = 30;

    function overlayPlan(
      durationFrames: number,
      windows: ReadonlyArray<{ startFrame: number; endFrame: number }>,
    ) {
      return compileFfmpegFiltergraph({
        manifest: manifest({
          assets: { video1: { id: "video1", kind: "video", absolutePath: "/media/take.mp4", durationSeconds: durationFrames / FPS } },
          timeline: {
            fps: FPS,
            durationFrames,
            range: { startFrame: 0, endFrame: durationFrames },
            tracks: [{ id: "visual-1", kind: "visual", clips: [{ id: "clip-1", assetId: "video1", startFrame: 0, endFrame: durationFrames }] }],
          },
        }),
        textOverlays: windows.map((window, index) => ({ path: `/tmp/job/text-overlay-${index}.png`, ...window })),
      });
    }

    const generatedFrames = (plan: ReturnType<typeof overlayPlan>): number[] =>
      [...plan.filterComplex.matchAll(/trim=start_frame=0:end_frame=(\d+),setpts=N\+\d+\[vtxtsrc\d+\]/g)].map((match) => Number(match[1]));

    it("200 条字幕：每张图只读一次，生成的总帧数 = 各自窗口之和，而不是 200 × 全片长", () => {
      const windows = Array.from({ length: 200 }, (_, index) => ({ startFrame: index * 90, endFrame: index * 90 + 90 }));
      const plan = overlayPlan(18_000, windows);
      expect(plan.inputs.slice(1).map((input) => input.inputArgs)).toEqual(windows.map(() => []));
      expect(generatedFrames(plan)).toEqual(windows.map(() => 90));
    });

    it("片头贴边、空档、重叠、单帧窗都只生成自己的窗口", () => {
      const plan = overlayPlan(900, [
        { startFrame: 0, endFrame: 30 },
        { startFrame: 120, endFrame: 150 },
        { startFrame: 140, endFrame: 260 },
        { startFrame: 500, endFrame: 501 },
      ]);
      expect(generatedFrames(plan)).toEqual([30, 30, 120, 1]);
      expect(plan.filterComplex).toContain("trim=start_frame=0:end_frame=1,setpts=N+500[vtxtsrc3]");
    });

    it("层序 = 数组序：第 k 条叠在第 k-1 条的输出上，最后一条收口 format + setparams", () => {
      const plan = overlayPlan(900, [
        { startFrame: 0, endFrame: 300 },
        { startFrame: 100, endFrame: 400 },
        { startFrame: 200, endFrame: 500 },
      ]);
      expect(plan.filterComplex).toContain("[vcomposite][vtxtsrc0]overlay=0:0:eof_action=pass[vtxt0]");
      expect(plan.filterComplex).toContain("[vtxt0][vtxtsrc1]overlay=0:0:eof_action=pass[vtxt1]");
      expect(plan.filterComplex).toContain(`[vtxt1][vtxtsrc2]overlay=0:0:eof_action=pass,format=yuv420p,${BT709_SETPARAMS}[voutfinal]`);
      expect(plan.videoOutputLabel).toBe("[voutfinal]");
    });

    it("窗口非正（endFrame ≤ startFrame）fail-closed，不许悄悄产出负时长输入", () => {
      expect(() => overlayPlan(900, [{ startFrame: 120, endFrame: 120 }])).toThrow(FfmpegFiltergraphError);
      expect(() => overlayPlan(900, [{ startFrame: 120, endFrame: 90 }])).toThrow(/endFrame > startFrame/);
    });
  });

  it("renders an authored dissolve with seam-only xfade and zero gbrp/blend_expr", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        assets: {
          first: { id: "first", kind: "image", absolutePath: "/media/first.png" },
          second: { id: "second", kind: "image", absolutePath: "/media/second.png" },
        },
        timeline: {
          fps: 30,
          durationFrames: 60,
          range: { startFrame: 0, endFrame: 60 },
          tracks: [{
            id: "visual-1",
            kind: "visual",
            clips: [
              { id: "clip-first", assetId: "first", startFrame: 0, endFrame: 30 },
              { id: "clip-second", assetId: "second", startFrame: 30, endFrame: 60 },
            ],
          }],
          transitions: [{ fromClipId: "clip-first", toClipId: "clip-second", type: "dissolve", durationFrames: 6 }],
        },
      }),
    });

    expect(plan.filterComplex).toContain("xfade=transition=fade:duration=0.2:offset=0,trim=end_frame=6");
    // FFmpeg 7.0+ 的 setpts 会将 frame_rate 置为 1/0，xfade 两路输入必须紧接显式 CFR fps 滤镜。
    expect(plan.filterComplex.match(/settb=1\/30,setpts=N,fps=30:start_time=0:round=near\[clip_[^\]]+_xf_(?:from|to)\]/g)).toHaveLength(2);
    expect(plan.filterComplex).toContain("tpad=stop_mode=clone:stop=5");
    expect(plan.filterComplex).toContain("concat=n=3:v=1:a=0,settb=1/30,setpts=N[vcomposite]");
    expect(plan.filterComplex).not.toContain("blend=all_expr");
    expect(plan.filterComplex).not.toContain("format=gbrp");
    expect(plan.segmentStats).toMatchObject({ totalFrames: 60, bodyFrames: 54, seamFrames: 6, gapFrames: 0 });
    expect(plan.warnings).toEqual([]);
  });

  it("uses seam-only BT.709 dip-to-black fade and leaves following hard cut unblended", () => {
    const plan = compileFfmpegFiltergraph({
      manifest: manifest({
        assets: {
          first: { id: "first", kind: "image", absolutePath: "/media/first.png" },
          second: { id: "second", kind: "image", absolutePath: "/media/second.png" },
          third: { id: "third", kind: "image", absolutePath: "/media/third.png" },
        },
        timeline: {
          fps: 30,
          durationFrames: 90,
          range: { startFrame: 0, endFrame: 90 },
          tracks: [{
            id: "visual-1",
            kind: "visual",
            clips: [
              { id: "clip-first", assetId: "first", startFrame: 0, endFrame: 30 },
              { id: "clip-second", assetId: "second", startFrame: 30, endFrame: 60 },
              { id: "clip-third", assetId: "third", startFrame: 60, endFrame: 90 },
            ],
          }],
          transitions: [
            { fromClipId: "clip-first", toClipId: "clip-second", type: "fade" },
            { fromClipId: "clip-second", toClipId: "clip-third", type: "cut" },
          ],
        },
      }),
    });

    expect(plan.filterComplex).toContain("fade=t=out:st=0:d=0.25:color=black");
    expect(plan.filterComplex).toContain("fade=t=in:st=0.25:d=0.25:color=black");
    expect(plan.filterComplex).not.toContain("blend=all_expr");
    expect(plan.filterComplex).not.toContain("format=gbrp");
    expect(plan.segmentStats).toMatchObject({ totalFrames: 90, bodyFrames: 75, seamFrames: 15, gapFrames: 0 });
    expect(plan.warnings).toEqual([]);
  });
});
