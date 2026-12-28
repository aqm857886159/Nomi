import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveFfmpegPath } from "./ffmpegRunner";
import {
  buildVideoEncoderArgs,
  effectiveEncoderForQuality,
  hardwareEncoderCandidates,
  markHardwareEncoderFailed,
  resetVideoEncoderProbeCache,
  resolveVideoEncoder,
  SOFTWARE_ENCODER,
} from "./videoEncoderPolicy";

afterEach(() => {
  resetVideoEncoderProbeCache();
  vi.unstubAllEnvs();
});

describe("hardwareEncoderCandidates & quality args", () => {
  it("orders platform hardware candidates accurately (darwin VideoToolbox, win32 NVENC->QSV->AMF->MF, linux software)", () => {
    expect(hardwareEncoderCandidates("darwin")).toEqual(["h264_videotoolbox"]);
    expect(hardwareEncoderCandidates("win32")).toEqual(["h264_nvenc", "h264_qsv", "h264_amf", "h264_mf"]);
    expect(hardwareEncoderCandidates("linux")).toEqual([]);
  });

  it("enforces D-1214 #3 high-quality lock (libx264 medium crf 18; small/standard veryfast)", () => {
    expect(buildVideoEncoderArgs({ quality: "small", width: 1920, height: 1080 }, SOFTWARE_ENCODER))
      .toEqual(["-c:v", "libx264", "-profile:v", "high", "-preset", "veryfast", "-crf", "28"]);
    expect(buildVideoEncoderArgs({ quality: "standard", width: 1920, height: 1080 }, SOFTWARE_ENCODER))
      .toEqual(["-c:v", "libx264", "-profile:v", "high", "-preset", "veryfast", "-crf", "23"]);
    expect(buildVideoEncoderArgs({ quality: "high", width: 1920, height: 1080 }, SOFTWARE_ENCODER))
      .toEqual(["-c:v", "libx264", "-profile:v", "high", "-preset", "medium", "-crf", "18"]);
  });

  it("uses -q:v on Apple Silicon arm64, bitrate on Intel x64, and drops Intel/QSV/AMF/MF to libx264 on high tier", () => {
    expect(buildVideoEncoderArgs({ quality: "standard", width: 1920, height: 1080 }, { kind: "h264_videotoolbox", hardware: true }, "arm64"))
      .toEqual(["-c:v", "h264_videotoolbox", "-profile:v", "high", "-allow_sw", "0", "-realtime", "0", "-q:v", "65"]);
    expect(buildVideoEncoderArgs({ quality: "standard", width: 1920, height: 1080 }, { kind: "h264_videotoolbox", hardware: true }, "x64"))
      .toEqual(["-c:v", "h264_videotoolbox", "-profile:v", "high", "-allow_sw", "0", "-b:v", "8000k"]);
    expect(effectiveEncoderForQuality({ kind: "h264_videotoolbox", hardware: true }, "high", "x64")).toEqual(SOFTWARE_ENCODER);
    expect(effectiveEncoderForQuality({ kind: "h264_qsv", hardware: true }, "high", "x64")).toEqual(SOFTWARE_ENCODER);
    expect(effectiveEncoderForQuality({ kind: "h264_amf", hardware: true }, "high", "x64")).toEqual(SOFTWARE_ENCODER);
    expect(effectiveEncoderForQuality({ kind: "h264_mf", hardware: true }, "high", "x64")).toEqual(SOFTWARE_ENCODER);
    expect(effectiveEncoderForQuality({ kind: "h264_nvenc", hardware: true }, "high", "x64")).toEqual({ kind: "h264_nvenc", hardware: true });
  });
});

describe("resolveVideoEncoder probing & fallback", () => {
  const validBt709ProbeJson = JSON.stringify({
    streams: [{
      codec_type: "video", codec_name: "h264", width: 1920, height: 1080, pix_fmt: "yuv420p",
      color_space: "bt709", color_primaries: "bt709", color_transfer: "bt709", color_range: "tv",
    }],
    format: { duration: "0.667" },
  });

  it("rejects a hardware encoder that drops BT.709 color tags and falls through to the next working encoder", async () => {
    const runProcess = vi.fn(async (_cmd: string, args: string[]) => {
      if (args.includes("-encoders")) {
        return { code: 0, stdout: " V....D h264_nvenc\n V....D h264_qsv\n", stderr: "" };
      }
      if (args.includes("h264_nvenc")) return { code: 0, stdout: "", stderr: "" };
      if (args.includes("h264_qsv")) return { code: 0, stdout: "", stderr: "" };
      if (args.includes("-print_format")) {
        // First probe (nvenc) is missing color_space -> must reject! Second probe (qsv) has full BT.709 tv.
        const isFirst = runProcess.mock.calls.filter((c) => c[1].includes("-print_format")).length === 1;
        return {
          code: 0,
          stdout: isFirst
            ? JSON.stringify({ streams: [{ codec_type: "video", codec_name: "h264", width: 1920, height: 1080, pix_fmt: "yuv420p" }], format: {} })
            : validBt709ProbeJson,
          stderr: "",
        };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    const selected = await resolveVideoEncoder({
      ffmpegPath: "/fake/ffmpeg",
      ffprobePath: "/fake/ffprobe",
      platform: "win32",
      arch: "x64",
      envOverride: "auto",
      runProcess,
    });
    expect(selected).toEqual({ kind: "h264_qsv", hardware: true });

    // Once marked failed at runtime, re-resolving skips h264_qsv and falls back to software libx264.
    markHardwareEncoderFailed("h264_qsv");
    const afterFailure = await resolveVideoEncoder({
      ffmpegPath: "/fake/ffmpeg",
      ffprobePath: "/fake/ffprobe",
      platform: "win32",
      arch: "x64",
      envOverride: "auto",
      runProcess: vi.fn(async () => ({ code: 1, stdout: "", stderr: "unavailable" })),
    });
    expect(afterFailure).toEqual(SOFTWARE_ENCODER);
  });

  it("honors NOMI_EXPORT_ENCODER=software override without spawning probes", async () => {
    const runProcess = vi.fn();
    const selected = await resolveVideoEncoder({
      ffmpegPath: "/fake/ffmpeg",
      envOverride: "software",
      runProcess,
    });
    expect(selected).toEqual(SOFTWARE_ENCODER);
    expect(runProcess).not.toHaveBeenCalled();
  });

  it("real FFmpeg 6.1.1 probe on this machine verifies end-to-end encode, decode, and BT.709 1-1-1 tv tags", async () => {
    const selected = await resolveVideoEncoder({
      ffmpegPath: resolveFfmpegPath(),
      envOverride: "auto",
    });
    expect(["libx264", ...hardwareEncoderCandidates()]).toContain(selected.kind);
    expect(selected.hardware).toBe(selected.kind !== "libx264");
    // GitHub Actions macOS VMs lack physical VideoToolbox Media Engine; local Apple Silicon Macs must detect it.
    if (!process.env.CI && process.platform === "darwin" && process.arch === "arm64") {
      expect(selected).toEqual({ kind: "h264_videotoolbox", hardware: true });
    }
  }, 30_000);
});
