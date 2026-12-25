// 图片只需产出一帧且宽高为正，尾部元数据损坏不影响已解出的图片（2026-09-29）。
// 视频必须整段能播（#165）。生成校验私有暂存件，上传检查已保留的原件。两者只在失败后的处理上有别。
// 解码用异步子进程，超时或启动失败单列 unverified，不能当作文件损坏。
import { open } from "node:fs/promises";
import { GENERATED_VIDEO_DECODE_MAX_MS, VIDEO_DECODE_STALL_MS, VIDEO_PACKET_PROBE_MAX_MS } from "../shared/assets/providerMediaRetrievalBudget";
import { parseFfmpegProgressChunk } from "../export/ffmpegProgress";
import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { BoundedProcessError, MEDIA_DECODER_PROTOCOL_WHITELIST, resolveFfprobePath, runBoundedProcess } from "../export/mediaProbe";
import { logInfo, logWarn } from "../logging/logger";
import { tagNomiError } from "../shared/nomiErrorCodes";
import { desktopT } from "../desktopStrings";

export type GeneratedMediaKind = "image" | "video" | "audio";

/** 判决的全部可能。`message` 是 ffmpeg 的原话（截断后），只给日志，不给用户界面。 */
export type DecodeVerdict =
  | Readonly<{ verdict: "decodable"; width?: number; height?: number; message: string }>
  | Readonly<{ verdict: "undecodable"; reason: "decoder_exit" | "no_frame" | "no_dimensions" | "incomplete_video"; message: string }>
  | Readonly<{ verdict: "unverified"; reason: "timeout" | "decoder_unavailable"; message: string }>;

/** 12 秒是旧的固定上限，留作**底**：小文件的行为不变；大文件在这上面按大小加。 */
export const DECODE_TIMEOUT_BASE_MS = 12_000;
/** 使用 ffmpeg-static b6.1.1 单线程解码大 PNG 时，每 MiB 多给 1 秒，给杀毒扫描与磁盘排队留余量。 */
const DECODE_TIMEOUT_PER_MIB_MS = 1_000;
/** 图片和短音频采样的时限。视频单独按进度判停滞。 */
export const DECODE_TIMEOUT_CAP_MS = 120_000;

export function decodeTimeoutMs(byteLength: number): number {
  const mib = Math.max(0, Number.isFinite(byteLength) ? byteLength : 0) / (1024 * 1024);
  return Math.min(DECODE_TIMEOUT_CAP_MS, Math.round(DECODE_TIMEOUT_BASE_MS + mib * DECODE_TIMEOUT_PER_MIB_MS));
}

// 视频解到 EOF。默认 ffmpeg 在坏包后仍可能退出 0，故只给视频开 -xerror。
// null 丢弃已解码画面，progress 只报进度，避免逐帧 framehash 撑爆长片的输出上限。
export function decodeInvocation(kind: GeneratedMediaKind, inputPath: string, pictureStream = "0:v:0"): string[] {
  const input = ["-hide_banner", "-v", "error", "-protocol_whitelist", MEDIA_DECODER_PROTOCOL_WHITELIST];
  if (kind === "video") return [
    ...input, "-xerror", "-threads", "2", "-i", inputPath, "-map", "0:V:0", "-map", "0:a?",
    "-nostats", "-progress", "pipe:2", "-f", "null", "-",
  ];
  return [
    ...input, "-i", inputPath,
    "-map", kind === "audio" ? "0:a:0" : pictureStream,
    ...(kind === "audio" ? ["-t", "1"] : ["-frames:v", "1"]),
    "-f", "framehash", "-hash", "crc32", "-",
  ];
}

type DecodeRun = {
  status: number | null;
  signal: NodeJS.Signals | null;
  frame?: number;
  stdout: string;
  stderr: string;
  error?: { code?: string; message?: string };
};

/** 一次 ffmpeg 运行 → 判决。纯函数：单测直接喂真实输出 / 模拟输出。 */
export function interpretDecodeRun(kind: GeneratedMediaKind, run: DecodeRun): DecodeVerdict {
  const message = String(run.stderr ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
  if (run.error) {
    const timedOut = run.error.code === "ETIMEDOUT";
    // 输出爆缓冲（ENOBUFS）= ffmpeg 对这个文件吐了上百 KB 的错误，不是「没验证成」而是它真的一团糟。
    if (run.error.code === "ENOBUFS") return { verdict: "undecodable", reason: "decoder_exit", message };
    return {
      verdict: "unverified",
      reason: timedOut ? "timeout" : "decoder_unavailable",
      message: message || String(run.error.message ?? run.error.code ?? ""),
    };
  }
  if (kind === "video") {
    const played = (run.frame ?? parseFfmpegProgressChunk(run.stdout).frame ?? 0) > 0;
    // Matroska 提前结束、AAC 末包解码线程失败时，随包 FFmpeg 6.1.1 都可能正常退出。
    const failed = /\b(?:file ended prematurely|premature EOF|unexpected end of file|decoder thread returned error|error (?:submitting|processing) packet (?:to|in) decoder)\b/i.test(run.stderr);
    if (run.status !== 0 || failed) return { verdict: "undecodable", reason: played ? "incomplete_video" : "decoder_exit", message };
    if (!played) return { verdict: "undecodable", reason: "no_frame", message };
    return { verdict: "decodable", message };
  }
  if (run.status !== 0) return { verdict: "undecodable", reason: "decoder_exit", message };
  const stdout = String(run.stdout ?? "");
  const frames = stdout.split(/\r?\n/).filter((line) => /^0,/.test(line)).length;
  if (frames < 1) return { verdict: "undecodable", reason: "no_frame", message };
  if (kind === "audio") return { verdict: "decodable", message };
  const dimensions = /^#dimensions 0: (\d+)x(\d+)$/m.exec(stdout);
  const width = Number(dimensions?.[1]);
  const height = Number(dimensions?.[2]);
  if (!(width > 0) || !(height > 0)) return { verdict: "undecodable", reason: "no_dimensions", message };
  return { verdict: "decodable", width, height, message };
}

/**
 * 生成产物校验失败（落盘前的字节 / 解码检查没过）。结构化类型让取回器不读人话就知道：同一份字节再校验
 * 一万次也是同一个结论（#975 V-975：坏 MP4 被当成暂时错误，每 15 秒整段重下一次）。
 */
export class GeneratedMediaValidationError extends Error {
  readonly reason: string;

  constructor(reason: string, tagged = tagNomiError("output-unreadable", `Generated media validation failed (${reason})`)) {
    super(tagged);
    this.name = "GeneratedMediaValidationError";
    this.reason = reason;
  }
}

/** 生成产物校验失败的**唯一**抛法：带机器码，渲染层按码归类，不靠这句英文。 */
export function generatedMediaValidationError(reason: string, expectedKind?: string): GeneratedMediaValidationError {
  if (expectedKind !== "video") return new GeneratedMediaValidationError(reason);
  const unverified = reason === "timeout" || reason === "decoder_unavailable";
  const code = reason === "timeout" ? "retrieval-timeout" : "retrieval-download";
  const message = desktopT(unverified ? "tasks.unverifiedVideo" : "tasks.incompleteVideo");
  return new GeneratedMediaValidationError(reason, tagNomiError(code, message));
}

/**
 * 字节是能解码的媒体，但不是这笔任务要的那一类（V-1213：视频任务取回一张参考图）。仍是校验失败（取回器照旧
 * 判「确定性、别重下」），但码是 retrieval-download：钱已经付了、任务还在，节点落「可找回」，不是付费重试。
 */
const OUTPUT_KIND_LABEL = {
  image: "tasks.outputKind.image", video: "tasks.outputKind.video", audio: "tasks.outputKind.audio", model3d: "tasks.outputKind.model3d",
} as const;
const outputKindLabel = (kind: string): string => kind in OUTPUT_KIND_LABEL ? desktopT(OUTPUT_KIND_LABEL[kind as keyof typeof OUTPUT_KIND_LABEL]) : kind;

export function generatedMediaKindMismatchError(expected: string, got: string): GeneratedMediaValidationError {
  return new GeneratedMediaValidationError("task_kind_mismatch", tagNomiError("retrieval-download",
    desktopT("tasks.retrievalStage.download") + desktopT("tasks.outputKindMismatch", { expected: outputKindLabel(expected), got: outputKindLabel(got) })));
}

export type GeneratedMediaDecodeInput = {
  kind: GeneratedMediaKind;
  /** 可 seek 的项目文件或本次上传、生成的私有暂存件。 */
  stagedPath: string;
  byteLength: number;
  /** 受控退出 / 取消：中止时击杀解码子进程，抛中止（不是判决，不记「拒收」）。 */
  signal?: AbortSignal;
  contentType: string;
};

type DecoderOptions = { timeout: number; timeoutMode?: "stalled"; maxRuntimeMs?: number; signal?: AbortSignal };
export type GeneratedMediaDecodeDeps = {
  run?: (command: string, args: string[], options: DecoderOptions) => Promise<DecodeRun>;
  resolveFfmpeg?: () => string;
  videoMaxRuntimeMs?: number;
};

const DECODE_OUTPUT_MAX_BYTES = 1024 * 1024;

/** 与探测、转码共用进程组终止和清理期限。长片只累计帧数，不缓存逐条进度。 */
export async function runDecoder(command: string, args: string[], options: DecoderOptions): Promise<DecodeRun> {
  const deadline = options.maxRuntimeMs ? AbortSignal.timeout(options.maxRuntimeMs) : undefined;
  const signal = deadline && options.signal ? AbortSignal.any([options.signal, deadline]) : deadline ?? options.signal;
  let frame = 0;
  try {
    const result = await runBoundedProcess(command, args, {
      timeoutMs: options.timeout, signal,
      maxStdoutBytes: DECODE_OUTPUT_MAX_BYTES, maxStderrBytes: DECODE_OUTPUT_MAX_BYTES,
      ...(options.timeoutMode === "stalled" ? {
        timeoutMode: "stalled", stderrMode: "tail",
        onProgress: (progress: { frame?: number }) => { frame = Math.max(frame, progress.frame ?? 0); },
      } : {}),
    });
    return { status: result.code, signal: null, stdout: result.stdout, stderr: result.stderr, frame };
  } catch (error) {
    options.signal?.throwIfAborted();
    const failure = error instanceof BoundedProcessError ? error.code : "spawn_failed";
    const code = deadline?.aborted || failure === "timeout" ? "ETIMEDOUT" : failure === "output_limit" ? "ENOBUFS" : failure;
    return { status: null, signal: null, stdout: "", stderr: "", frame, error: { code, message: failure } };
  }
}

/**
 * 图片解码器的原话仅进日志。视频额外识别提前结束的诊断。
 */
function recordDecode(input: GeneratedMediaDecodeInput, verdict: DecodeVerdict, timeoutMs: number, elapsedMs: number): void {
  const fields = {
    kind: input.kind,
    contentType: input.contentType,
    bytes: input.byteLength,
    verdict: verdict.verdict,
    ms: elapsedMs,
    timeoutMs,
    decoderMessage: verdict.message,
    ...("reason" in verdict ? { reason: verdict.reason } : {}),
    ...(verdict.verdict === "decodable" && verdict.width ? { width: verdict.width, height: verdict.height } : {}),
  };
  if (verdict.verdict === "decodable") {
    if (verdict.message) logInfo("assets", "generated-media-decoded-with-warnings", fields);
    return;
  }
  logWarn("assets", "generated-media-decode-rejected", fields);
}

type DecodeFailure = Exclude<DecodeVerdict, { verdict: "decodable" }>;

function incomplete(message: string): DecodeFailure {
  return { verdict: "undecodable", reason: "incomplete_video", message };
}

/**
 * 分片 MP4 常没有 nb_frames，末包短一个字节也可能仍计一包。按顶层 box 的边界 seek，
 * 核对每段 mdat 声明的末端。size=1 使用 64 位长度，size=0 表示一直到 EOF。
 */
async function missingMediaData(inputPath: string, signal: AbortSignal): Promise<DecodeFailure | null> {
  const file = await open(inputPath, "r");
  try {
    const { size } = await file.stat();
    const header = Buffer.alloc(16);
    let fragmentPending = false;
    for (let offset = 0; offset + 8 <= size;) {
      signal.throwIfAborted();
      const { bytesRead } = await file.read(header, 0, header.length, offset);
      if (bytesRead < 8) return incomplete("Short box header");
      const type = header.toString("latin1", 4, 8);
      const length = header.readUInt32BE(0);
      if (length === 1 && bytesRead < 16) return incomplete("Short extended box header");
      const extent = length === 1 ? Number(header.readBigUInt64BE(8)) : length || size - offset;
      if (extent < (length === 1 ? 16 : 8)) return incomplete("Invalid box size");
      if (type === "moof") fragmentPending = true;
      if (type === "mdat") {
        if (extent > size - offset) return incomplete(`mdat at ${offset} extends beyond EOF`);
        fragmentPending = false;
      }
      offset += extent;
    }
    return fragmentPending ? incomplete("Missing fragment media data") : null;
  } finally {
    await file.close();
  }
}

type PacketStream = {
  codec_type?: string; codec_name?: string; nb_frames?: string; nb_read_packets?: string;
  disposition?: { attached_pic?: number };
};

/** 忽略剪辑列表以便数原始样本。PCM 等按块读取的音轨，一个包可以含多个样本。 */
export async function videoSampleFailure(input: GeneratedMediaDecodeInput, run: typeof runDecoder = runDecoder): Promise<DecodeFailure | null> {
  const { contentType, stagedPath, signal } = input;
  if (contentType !== "video/mp4" && contentType !== "video/quicktime" && contentType !== "video/x-m4v") return null;
  const budget = AbortSignal.timeout(VIDEO_PACKET_PROBE_MAX_MS);
  const probeSignal = signal ? AbortSignal.any([signal, budget]) : budget;
  try {
    const missing = await missingMediaData(stagedPath, probeSignal);
    if (missing) return missing;
    const probe = resolveFfprobePath();
    if (!probe) return { verdict: "unverified", reason: "decoder_unavailable", message: "ffprobe not found" };
    const result = await run(probe, [
      "-v", "error", "-protocol_whitelist", MEDIA_DECODER_PROTOCOL_WHITELIST, "-ignore_editlist", "1",
      "-count_packets", "-show_entries", "stream=codec_type,codec_name,nb_frames,nb_read_packets:stream_disposition=attached_pic",
      "-of", "json", stagedPath,
    ], { timeout: VIDEO_PACKET_PROBE_MAX_MS, signal: probeSignal });
    probeSignal.throwIfAborted();
    if (result.status !== 0 || result.error) return {
      verdict: "unverified", reason: result.error?.code === "ETIMEDOUT" ? "timeout" : "decoder_unavailable",
      message: result.stderr.slice(0, 400) || result.error?.message || "Packet probe failed",
    };
    const { streams } = JSON.parse(result.stdout) as { streams: PacketStream[] };
    if (!streams.some(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic)) {
      return { verdict: "unverified", reason: "decoder_unavailable", message: "No video stream in packet probe" };
    }
    for (const stream of streams) {
      if (stream.disposition?.attached_pic || (stream.codec_type !== "video" && stream.codec_type !== "audio")) continue;
      if (/^(?:ad)?pcm_/.test(stream.codec_name ?? "")) continue;
      const indexed = Number(stream.nb_frames);
      const read = Number(stream.nb_read_packets) || 0;
      if (read < indexed) return incomplete(`Read ${read} of ${indexed} indexed ${stream.codec_type} samples`);
    }
    return null;
  } catch {
    signal?.throwIfAborted();
    return { verdict: "unverified", reason: budget.aborted ? "timeout" : "decoder_unavailable", message: "Could not verify video samples" };
  }
}

export async function inspectMediaDecode(input: GeneratedMediaDecodeInput, deps: GeneratedMediaDecodeDeps = {}): Promise<DecodeVerdict> {
  const { kind, signal, stagedPath } = input;
  signal?.throwIfAborted();
  const ffmpeg = (deps.resolveFfmpeg ?? resolveFfmpegPath)();
  if (!ffmpeg) return { verdict: "unverified", reason: "decoder_unavailable", message: "ffmpeg not found" };
  const run = deps.run ?? runDecoder;
  const options: DecoderOptions = kind === "video"
    ? { timeout: VIDEO_DECODE_STALL_MS, timeoutMode: "stalled", maxRuntimeMs: deps.videoMaxRuntimeMs, signal }
    : { timeout: decodeTimeoutMs(input.byteLength), signal };
  const result = await run(ffmpeg, decodeInvocation(kind, stagedPath), options);
  signal?.throwIfAborted();
  const verdict = interpretDecodeRun(kind, result);
  if (kind !== "video" || verdict.verdict === "unverified") return verdict;
  if (verdict.verdict === "decodable") return await videoSampleFailure(input, run) ?? verdict;
  if (verdict.reason === "incomplete_video") return verdict;

  // 严格解码可能在第一次进度报告前就退出。首帧只用来区分两种提醒，绝不据此放行。
  const sample = await run(ffmpeg, decodeInvocation("image", stagedPath, "0:V:0"), { timeout: DECODE_TIMEOUT_BASE_MS, signal });
  signal?.throwIfAborted();
  const prefix = interpretDecodeRun("image", sample);
  if (prefix.verdict === "unverified") return prefix;
  return prefix.verdict === "decodable" ? incomplete(verdict.message) : verdict;
}

/** 生成视频的校验失败保留原任务的免费取回入口。 */
export async function verifyGeneratedMediaDecodes(input: GeneratedMediaDecodeInput, deps: GeneratedMediaDecodeDeps = {}): Promise<DecodeVerdict> {
  const startedAt = Date.now();
  const verdict = await inspectMediaDecode(input, { ...deps, videoMaxRuntimeMs: GENERATED_VIDEO_DECODE_MAX_MS });
  const timeout = input.kind === "video" ? GENERATED_VIDEO_DECODE_MAX_MS + VIDEO_PACKET_PROBE_MAX_MS : decodeTimeoutMs(input.byteLength);
  recordDecode(input, verdict, timeout, Date.now() - startedAt);
  if (verdict.verdict !== "decodable") {
    const reason = input.kind === "video" ? verdict.reason : verdict.verdict === "unverified" ? "decode_unverified" : "decode_failed";
    throw generatedMediaValidationError(reason, input.kind);
  }
  return verdict;
}
