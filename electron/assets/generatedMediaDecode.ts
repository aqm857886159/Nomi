// 图片只需产出一帧且宽高为正，尾部元数据损坏不影响已解出的图片（2026-09-29）。
// 视频必须整段能播（#165）。生成校验私有暂存件，上传检查已保留的原件。两者只在失败后的处理上有别。
// 解码用异步子进程，超时或启动失败单列 unverified，不能当作文件损坏。
import { stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { MEDIA_DECODER_PROTOCOL_WHITELIST, resolveFfprobePath } from "../export/mediaProbe";
import { logInfo, logWarn } from "../logging/logger";
import { tagNomiError } from "../shared/nomiErrorCodes";
import { readAssetHeader } from "./assetBytes";
import { contentTypeFromMagicBytes } from "./mediaTypes";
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
/** 天花板：再大的文件，「没验证成」也要在两分钟内给出结论（等待是异步的，不冻主进程；但产物不能无限期挂着不落盘）。 */
export const DECODE_TIMEOUT_CAP_MS = 120_000;

export function decodeTimeoutMs(byteLength: number): number {
  const mib = Math.max(0, Number.isFinite(byteLength) ? byteLength : 0) / (1024 * 1024);
  return Math.min(DECODE_TIMEOUT_CAP_MS, Math.round(DECODE_TIMEOUT_BASE_MS + mib * DECODE_TIMEOUT_PER_MIB_MS));
}

// 视频解到 EOF。默认 ffmpeg 在坏包后仍可能退出 0，故只给视频开 -xerror。
// null 丢弃已解码画面，progress 只报进度，避免逐帧 framehash 撑爆长片的输出上限。
export function decodeInvocation(kind: GeneratedMediaKind, inputPath: string): string[] {
  const input = ["-hide_banner", "-v", "error", "-protocol_whitelist", MEDIA_DECODER_PROTOCOL_WHITELIST];
  if (kind === "video") return [
    ...input, "-xerror", "-threads", "2", "-i", inputPath, "-map", "0:V:0",
    "-nostats", "-progress", "pipe:1", "-f", "null", "-",
  ];
  return [
    ...input, "-i", inputPath,
    "-map", kind === "audio" ? "0:a:0" : "0:v:0",
    ...(kind === "audio" ? ["-t", "1"] : ["-frames:v", "1"]),
    "-f", "framehash", "-hash", "crc32", "-",
  ];
}

type DecodeRun = {
  status: number | null;
  signal: NodeJS.Signals | null;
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
    const played = /^frame=[1-9]\d*$/m.test(run.stdout);
    if (run.status !== 0) return { verdict: "undecodable", reason: played ? "incomplete_video" : "decoder_exit", message };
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
export function generatedMediaValidationError(reason: string): GeneratedMediaValidationError {
  return new GeneratedMediaValidationError(reason);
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
  /** 可 seek 的本机文件。生成产物只传私有暂存件，上传传已落盘的项目文件。 */
  stagedPath: string;
  byteLength: number;
  /** 受控退出 / 取消：中止时击杀解码子进程，抛中止（不是判决，不记「拒收」）。 */
  signal?: AbortSignal;
  contentType: string;
};

export type GeneratedMediaDecodeDeps = {
  run?: (command: string, args: string[], options: { timeout: number; signal?: AbortSignal }) => Promise<DecodeRun>;
  resolveFfmpeg?: () => string;
};

/** stdout 只有进度或短采样的 framehash；stderr 给足空间（一个糟糕的文件可以逐包报错），爆了算「一团糟」，见 interpretDecodeRun。 */
const DECODE_OUTPUT_MAX_BYTES = 1024 * 1024;

/**
 * 跑一次解码器，把异步子进程的结局翻成事实（DecodeRun），不在这里下判决。execFile 里「我们自己结束了它」的两种：
 * 超时（killed）→ ETIMEDOUT；输出超上限 → ENOBUFS。起不来（ENOENT 等字符串码）原样带上；
 * 正常退出码、被外部信号杀掉，按 status / signal 交给 interpretDecodeRun。
 */
export function runDecoder(command: string, args: string[], options: { timeout: number; signal?: AbortSignal }): Promise<DecodeRun> {
  return new Promise((resolve) => {
    execFile(command, args, {
      encoding: "utf8",
      timeout: options.timeout,
      maxBuffer: DECODE_OUTPUT_MAX_BYTES,
      windowsHide: true,
      ...(options.signal ? { signal: options.signal } : {}),
    }, (error, stdout, stderr) => {
      const out = { stdout: String(stdout ?? ""), stderr: String(stderr ?? "") };
      if (!error) return resolve({ status: 0, signal: null, ...out });
      const failure = error as Error & { code?: unknown; killed?: boolean; signal?: NodeJS.Signals | null };
      const message = failure.message;
      if (failure.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return resolve({ status: null, signal: null, ...out, error: { code: "ENOBUFS", message } });
      if (failure.killed) return resolve({ status: null, signal: failure.signal ?? null, ...out, error: { code: "ETIMEDOUT", message } });
      if (typeof failure.code === "number") return resolve({ status: failure.code, signal: null, ...out });
      if (typeof failure.code === "string") return resolve({ status: null, signal: null, ...out, error: { code: failure.code, message } });
      return resolve({ status: null, signal: failure.signal ?? null, ...out });
    });
  });
}

/**
 * ffmpeg 的原话进日志，判决不受它左右。「抱怨了但出图」也记一笔：以后真实供应商的产物长什么样、
 * 解码器对它说了什么，日志里有据可查——不用再等下一次用户报障才去猜。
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

/**
 * MP4 恰好在包与包之间截断时，ffmpeg 也能正常退出。核实样本表指向的包是否都在。
 * 忽略剪辑列表以便数原始样本，不比较播放时长、帧率或剪辑后的帧数。仅 MOV 族的
 * 样本表可这样比（例如 AVI 里一包可以占多个时间单位）。转封装前也要查，避免重建索引抹掉缺包证据。
 */
export async function videoSampleFailure(inputPath: string, options: {
  signal?: AbortSignal; contentType?: string; timeout?: number;
}): Promise<Exclude<DecodeVerdict, { verdict: "decodable" }> | null> {
  const { signal } = options;
  signal?.throwIfAborted();
  const type = options.contentType ?? contentTypeFromMagicBytes(await readAssetHeader(inputPath));
  if (type !== "video/mp4" && type !== "video/quicktime" && type !== "video/x-m4v") return null;
  const timeout = options.timeout ?? decodeTimeoutMs((await stat(inputPath)).size);
  const probe = resolveFfprobePath();
  if (!probe) return { verdict: "unverified", reason: "decoder_unavailable", message: "ffprobe not found" };
  const run = await runDecoder(probe, [
    "-v", "error", "-protocol_whitelist", MEDIA_DECODER_PROTOCOL_WHITELIST, "-ignore_editlist", "1",
    "-select_streams", "V:0", "-count_packets", "-show_entries", "stream=nb_frames,nb_read_packets",
    "-of", "default=noprint_wrappers=1", inputPath,
  ], { timeout, signal });
  signal?.throwIfAborted();
  if (run.status !== 0) return {
    verdict: "unverified", reason: run.error?.code === "ETIMEDOUT" ? "timeout" : "decoder_unavailable",
    message: run.stderr.slice(0, 400),
  };
  const indexed = Number(/^nb_frames=(\d+)$/m.exec(run.stdout)?.[1]);
  const read = Number(/^nb_read_packets=(\d+)$/m.exec(run.stdout)?.[1]);
  if (read < indexed) return { verdict: "undecodable", reason: "incomplete_video", message: `Read ${read} of ${indexed} indexed samples` };
  return null;
}

export async function inspectMediaDecode(input: GeneratedMediaDecodeInput, deps: GeneratedMediaDecodeDeps = {}): Promise<DecodeVerdict> {
  input.signal?.throwIfAborted();
  const timeoutMs = decodeTimeoutMs(input.byteLength);
  const ffmpeg = (deps.resolveFfmpeg ?? resolveFfmpegPath)();
  const startedAt = Date.now();
  const run = ffmpeg
    ? await (deps.run ?? runDecoder)(ffmpeg, decodeInvocation(input.kind, input.stagedPath), { timeout: timeoutMs, ...(input.signal ? { signal: input.signal } : {}) })
    : ({ status: null, signal: null, stdout: "", stderr: "", error: { code: "ENOENT", message: "ffmpeg not found" } } satisfies DecodeRun);
  input.signal?.throwIfAborted();
  const verdict = interpretDecodeRun(input.kind, run);
  if (input.kind === "video" && verdict.verdict === "decodable") {
    const remaining = Math.max(1, timeoutMs - (Date.now() - startedAt));
    return await videoSampleFailure(input.stagedPath, { timeout: remaining, signal: input.signal, contentType: input.contentType }) ?? verdict;
  }
  return verdict;
}

/** 只有生成产物校验失败才拒收。截断属于取回失败，沿用原任务的免费重新取回入口。 */
export async function verifyGeneratedMediaDecodes(input: GeneratedMediaDecodeInput, deps: GeneratedMediaDecodeDeps = {}): Promise<DecodeVerdict> {
  const startedAt = Date.now();
  const verdict = await inspectMediaDecode(input, deps);
  recordDecode(input, verdict, decodeTimeoutMs(input.byteLength), Date.now() - startedAt);
  if (input.kind === "video" && verdict.verdict === "undecodable") {
    // moov 在文件尾时截断可能一帧都读不出，仍属于原任务的取回失败。
    const reason = verdict.reason === "incomplete_video" ? verdict.reason : "decode_failed";
    throw new GeneratedMediaValidationError(reason, tagNomiError("retrieval-download", desktopT("tasks.incompleteVideo")));
  }
  if (verdict.verdict !== "decodable") {
    throw generatedMediaValidationError(verdict.verdict === "unverified" ? "decode_unverified" : "decode_failed");
  }
  return verdict;
}
