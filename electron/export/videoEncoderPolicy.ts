// 导出 H.264 视频编码器策略与真机硬件能力探测（N2：只看 `-encoders` 列表不够，必须实编实解并校验 BT.709 标签）。
// 所有硬编失败、标签缺失、驱动异常或质量门不达标均自动回落 `libx264`，创作者零配置、零报错。
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { BT709_H264_VUI_BSF, BT709_OUTPUT_ARGS, BT709_SETPARAMS } from "./colorNormalize";
import type { ExportProfile, ExportQuality } from "./exportTypes";
import { parseFfprobeJson, resolveFfprobePath, runBoundedProcess, type RunProbeProcess } from "./mediaProbe";

export type VideoEncoderKind =
  | "libx264"
  | "h264_videotoolbox"
  | "h264_nvenc"
  | "h264_qsv"
  | "h264_amf"
  | "h264_mf";

export type VideoEncoderSelection = Readonly<{
  kind: VideoEncoderKind;
  hardware: boolean;
}>;

export const SOFTWARE_ENCODER: VideoEncoderSelection = Object.freeze({
  kind: "libx264",
  hardware: false,
});

const QUALITY_CRF: Record<ExportQuality, string> = {
  small: "28",
  standard: "23",
  high: "18",
};

const SOFTWARE_PRESET: Record<ExportQuality, string> = {
  small: "veryfast",
  standard: "veryfast",
  // D-1214-export-card-accept #3：high 档保持 medium 画质，绝不以画质换速度。
  high: "medium",
};

const VIDEOTOOLBOX_ARM64_Q: Record<ExportQuality, string> = {
  small: "52",
  standard: "65",
  high: "78",
};

const NVENC_CONFIG: Record<ExportQuality, { preset: string; cq: string; lookahead?: string }> = {
  small: { preset: "p4", cq: "28" },
  standard: { preset: "p5", cq: "23" },
  high: { preset: "p6", cq: "18", lookahead: "20" },
};

const PROBE_TIMEOUT_MS = 10_000;
const PROBE_MAX_ENCODE_MS = 8_000;
const PROBE_FRAME_COUNT = 16;

const probeCache = new Map<string, VideoEncoderSelection>();
const runtimeFailedEncoders = new Set<VideoEncoderKind>();

/** 平台候选硬编优先级队列（macOS VideoToolbox；Windows NVENC → QSV → AMF → MF；其余直接软编）。 */
export function hardwareEncoderCandidates(platform: NodeJS.Platform = process.platform): readonly VideoEncoderKind[] {
  if (platform === "darwin") return ["h264_videotoolbox"];
  if (platform === "win32") return ["h264_nvenc", "h264_qsv", "h264_amf", "h264_mf"];
  return [];
}

/**
 * 给定档位下是否允许使用该硬件编码器。
 * Intel Mac / QSV / AMF / MF 在 `high` 档的码控保真低于 `libx264 -preset medium -crf 18`，
 * 依 D-1214 #3 与质量锁，这些编码器在 `high` 档直接走 `libx264 medium`。
 */
export function effectiveEncoderForQuality(
  encoder: VideoEncoderSelection,
  quality: ExportQuality,
  arch: string = process.arch,
): VideoEncoderSelection {
  if (!encoder.hardware) return SOFTWARE_ENCODER;
  if (quality === "high") {
    if (encoder.kind === "h264_videotoolbox" && arch !== "arm64") return SOFTWARE_ENCODER;
    if (encoder.kind === "h264_qsv" || encoder.kind === "h264_amf" || encoder.kind === "h264_mf") {
      return SOFTWARE_ENCODER;
    }
  }
  return encoder;
}

function scaledBitrateKbps(baseAt1080p: number, width: number, height: number): string {
  const ratio = Math.max(0.25, Math.min(4, (width * height) / (1920 * 1080)));
  return `${Math.round(baseAt1080p * ratio)}k`;
}

/**
 * 生成编码器专属的视频编码参数（不含输入/滤镜/音频/容器参数，统一输出 High Profile + BT.709 1-1-1 tv）。
 */
export function buildVideoEncoderArgs(
  profile: Pick<ExportProfile, "quality" | "width" | "height">,
  encoder: VideoEncoderSelection = SOFTWARE_ENCODER,
  arch: string = process.arch,
): string[] {
  const effective = effectiveEncoderForQuality(encoder, profile.quality, arch);

  if (effective.kind === "h264_videotoolbox") {
    if (arch === "arm64") {
      return [
        "-c:v", "h264_videotoolbox",
        "-profile:v", "high",
        "-allow_sw", "0",
        "-realtime", "0",
        "-q:v", VIDEOTOOLBOX_ARM64_Q[profile.quality],
      ];
    }
    const baseKbps = profile.quality === "small" ? 3_500 : 8_000;
    return [
      "-c:v", "h264_videotoolbox",
      "-profile:v", "high",
      "-allow_sw", "0",
      "-b:v", scaledBitrateKbps(baseKbps, profile.width, profile.height),
    ];
  }

  if (effective.kind === "h264_nvenc") {
    const cfg = NVENC_CONFIG[profile.quality];
    return [
      "-c:v", "h264_nvenc",
      "-profile:v", "high",
      "-preset", cfg.preset,
      "-rc", "vbr",
      "-cq", cfg.cq,
      "-b:v", "0",
      "-spatial-aq", "1",
      ...(cfg.lookahead ? ["-rc-lookahead", cfg.lookahead] : []),
    ];
  }

  if (effective.kind === "h264_qsv") {
    return [
      "-c:v", "h264_qsv",
      "-profile:v", "high",
      "-preset", "medium",
      "-global_quality", QUALITY_CRF[profile.quality],
    ];
  }

  if (effective.kind === "h264_amf") {
    const qpI = profile.quality === "small" ? "28" : "22";
    const qpP = profile.quality === "small" ? "28" : "23";
    return [
      "-c:v", "h264_amf",
      "-profile:v", "high",
      "-quality", "balanced",
      "-rc", "cqp",
      "-qp_i", qpI,
      "-qp_p", qpP,
    ];
  }

  if (effective.kind === "h264_mf") {
    return [
      "-c:v", "h264_mf",
      "-profile:v", "high",
      "-rate_control", "quality",
      "-quality", profile.quality === "small" ? "60" : "75",
    ];
  }

  return [
    "-c:v", "libx264",
    "-profile:v", "high",
    "-preset", SOFTWARE_PRESET[profile.quality],
    "-crf", QUALITY_CRF[profile.quality],
  ];
}

export function markHardwareEncoderFailed(kind: VideoEncoderKind): void {
  if (kind !== "libx264") {
    runtimeFailedEncoders.add(kind);
    probeCache.clear();
  }
}

/** @internal 只给测试用 */
export function resetVideoEncoderProbeCache(): void {
  probeCache.clear();
  runtimeFailedEncoders.clear();
}

export type ProbeEncoderOptions = Readonly<{
  ffmpegPath: string;
  ffprobePath?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  envOverride?: string;
  signal?: AbortSignal;
  runProcess?: RunProbeProcess;
}>;

const KNOWN_ENCODERS = new Set<VideoEncoderKind>([
  "libx264",
  "h264_videotoolbox",
  "h264_nvenc",
  "h264_qsv",
  "h264_amf",
  "h264_mf",
]);

async function isEncoderListed(
  ffmpegPath: string,
  candidate: VideoEncoderKind,
  runProcess: RunProbeProcess,
  signal?: AbortSignal,
): Promise<boolean> {
  const list = await runProcess(ffmpegPath, ["-hide_banner", "-encoders"], {
    signal,
    timeoutMs: PROBE_TIMEOUT_MS,
    maxStdoutBytes: 512 * 1024,
    maxStderrBytes: 64 * 1024,
  });
  return list.code === 0 && new RegExp(`\\b${candidate}\\b`).test(list.stdout);
}

/**
 * 真机四步实探（Stage 1 列表 → Stage 2 1080p 16 帧真实编码 + BT.709 三层标签 → Stage 3 解码与 ffprobe 标签核验 → Stage 4 速度门）。
 * 任一步不过即跳过该硬编，不会让后续真实导出撞驱动坑。
 */
async function probeSingleHardwareEncoder(
  candidate: VideoEncoderKind,
  options: Required<Pick<ProbeEncoderOptions, "ffmpegPath" | "arch">> & Pick<ProbeEncoderOptions, "ffprobePath" | "signal" | "runProcess">,
): Promise<boolean> {
  const runProcess: RunProbeProcess = options.runProcess
    ?? ((command, args, opts) => runBoundedProcess(command, args, opts ?? { timeoutMs: 30_000, maxStdoutBytes: 512 * 1024, maxStderrBytes: 64 * 1024 }));
  const { ffmpegPath, arch, signal } = options;
  if (!(await isEncoderListed(ffmpegPath, candidate, runProcess, signal))) return false;

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "nomi-hw-probe-"));
  const probeFile = path.join(tempDir, "probe.mp4");
  try {
    const encoderArgs = buildVideoEncoderArgs(
      { quality: "standard", width: 1920, height: 1080 },
      { kind: candidate, hardware: true },
      arch,
    );
    const encodeStart = performance.now();
    const encoded = await runProcess(
      ffmpegPath,
      [
        "-y", "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=24:d=0.67",
        "-vf", `scale=1920:1080:in_range=auto:out_range=tv:out_color_matrix=bt709:flags=bicubic+accurate_rnd+full_chroma_int,format=yuv420p,${BT709_SETPARAMS}`,
        "-frames:v", String(PROBE_FRAME_COUNT), "-r", "24",
        ...encoderArgs,
        ...BT709_OUTPUT_ARGS,
        "-bsf:v", BT709_H264_VUI_BSF,
        "-movflags", "+faststart+write_colr",
        probeFile,
      ],
      { signal, timeoutMs: PROBE_TIMEOUT_MS, maxStdoutBytes: 16 * 1024, maxStderrBytes: 64 * 1024 },
    );
    const encodeMs = performance.now() - encodeStart;
    if (encoded.code !== 0 || encodeMs > PROBE_MAX_ENCODE_MS) return false;

    const decoded = await runProcess(
      ffmpegPath,
      ["-hide_banner", "-loglevel", "error", "-i", probeFile, "-map", "0:v:0", "-f", "null", "-"],
      { signal, timeoutMs: PROBE_TIMEOUT_MS, maxStdoutBytes: 16 * 1024, maxStderrBytes: 64 * 1024 },
    );
    if (decoded.code !== 0 || decoded.stderr.trim().length > 0) return false;

    const ffprobePath = options.ffprobePath ?? resolveFfprobePath(undefined, ffmpegPath);
    if (!ffprobePath) return false;
    const probed = await runProcess(
      ffprobePath,
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", probeFile],
      { signal, timeoutMs: PROBE_TIMEOUT_MS, maxStdoutBytes: 128 * 1024, maxStderrBytes: 16 * 1024 },
    );
    if (probed.code !== 0) return false;
    const meta = parseFfprobeJson(probed.stdout);
    return (
      meta.videoCodec === "h264"
      && meta.width === 1920
      && meta.height === 1080
      && meta.pixelFormat === "yuv420p"
      && meta.colorSpace === "bt709"
      && meta.colorPrimaries === "bt709"
      && meta.colorTransfer === "bt709"
      && meta.colorRange === "tv"
    );
  } catch {
    if (signal?.aborted) throw new Error("encoder probe cancelled");
    return false;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * 解析当前机器最佳视频编码器（带会话缓存；支持 `NOMI_EXPORT_ENCODER=auto|software|<encoder>` 覆盖）。
 * 任何探测异常一律静默回落 `SOFTWARE_ENCODER`（绝不阻断导出）。
 */
export async function resolveVideoEncoder(options: ProbeEncoderOptions): Promise<VideoEncoderSelection> {
  const override = (options.envOverride ?? process.env.NOMI_EXPORT_ENCODER ?? "auto").trim().toLowerCase();
  if (override === "software" || override === "libx264") return SOFTWARE_ENCODER;
  if (override !== "auto" && override !== "" && KNOWN_ENCODERS.has(override as VideoEncoderKind)) {
    const kind = override as VideoEncoderKind;
    return { kind, hardware: kind !== "libx264" };
  }

  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const cacheKey = `${options.ffmpegPath}|${platform}|${arch}`;
  const cached = probeCache.get(cacheKey);
  if (cached && !runtimeFailedEncoders.has(cached.kind)) return cached;

  const candidates = hardwareEncoderCandidates(platform).filter((kind) => !runtimeFailedEncoders.has(kind));
  for (const candidate of candidates) {
    if (options.signal?.aborted) return SOFTWARE_ENCODER;
    try {
      const ok = await probeSingleHardwareEncoder(candidate, {
        ffmpegPath: options.ffmpegPath,
        ffprobePath: options.ffprobePath,
        arch,
        signal: options.signal,
        runProcess: options.runProcess,
      });
      if (ok) {
        const selected: VideoEncoderSelection = Object.freeze({ kind: candidate, hardware: true });
        probeCache.set(cacheKey, selected);
        return selected;
      }
    } catch {
      if (options.signal?.aborted) return SOFTWARE_ENCODER;
    }
  }

  probeCache.set(cacheKey, SOFTWARE_ENCODER);
  return SOFTWARE_ENCODER;
}
