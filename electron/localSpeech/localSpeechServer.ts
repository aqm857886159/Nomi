/**
 * 本地转写 —— sidecar 进程的生命周期与 `/inference` 调用。谁在什么时候用它，归 `localSpeechEngine.ts`。
 *
 * ## 为什么起一个常驻进程、而不是每段跑一次 CLI
 *
 * whisper 的启动成本几乎全在**把权重读进显存/内存**（默认档 574 MB，冷启实测 ~10 秒）。
 * 一条 8 分钟的视频会切成两段、半小时的切成六段——按 CLI 跑就是把这 10 秒乘上段数。
 * 常驻 server 把模型热在内存里，段与段之间只花推理时间。这也是近邻项目（OpenWhispr）
 * 的选型，它的 `src/helpers/whisperServer.js` 就是 spawn + 本机随机端口 + POST `/inference`。
 *
 * ## 三条边界
 *
 * 1. **只听回环**：`--host 127.0.0.1` + 端口由 OS 分配。不听 0.0.0.0——那等于在用户机器上
 *    开了一个任何局域网设备都能喂音频的转写服务。
 * 2. **没人用了当场收**：开一次要一秒多，几段一起听就共用一个；最后一段听完立刻关，不保温——
 *    省下的那一秒换不来「用户关掉窗口后后台还留着一个吃 600 MB 内存的进程」。
 * 3. **出站仍走 `hardenedFetch`**：时限 / 大小上限同一处；目标精确到 `http://127.0.0.1:<port>`，不跟重定向。
 */
import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import os from "node:os";
import crypto from "node:crypto";
import { hardenedFetch } from "../hardenedFetch";
import { logInfo, logWarn } from "../logging/logger";
import { registerQuitDrain } from "../quitTeardown";
import { localSpeechFailure } from "./localSpeechErrors";
import { wavOf } from "./localSpeechSound";
import type { EngineSegment, EngineToken, Span } from "./localSpeechSegments";

/** 起进程后最多等这么久才认为它没起来（冷启要读几百 MB 权重，给足）。 */
const START_TIMEOUT_MS = 120_000;
/** 单段推理的上限。5 分钟音频在最慢的纯 CPU 路径上也该在这之内收敛。 */
const INFERENCE_TIMEOUT_MS = 30 * 60_000;
const HEALTH_POLL_MS = 250;

/** 人声检测的结果只写在引擎的日志里，和回信差几毫秒到；等这么久还没有就当它坏了。 */
const VOICE_LOG_WAIT_MS = 5_000;

/** 让 OS 挑一个空闲端口再立刻还回去——比「随机数 + 撞了重试」少一整类 flake。 */
function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error("no free port"))));
    });
  });
}

/**
 * sidecar 的启动参数（纯函数，好让「词要带时间」「语言必须 auto」这两条不变量由测试盯着，
 * 而不是靠读一遍 spawn 那行代码——能让门岗拦的别留给人，R17）。
 */
export function buildServerArgs(input: { modelPath: string; voiceModelPath: string; alignmentPreset: string; port: number }): string[] {
  // 线程数取可用核数的一半、夹在 [2, 8]：留一半给 ffmpeg 切片与 UI，别把整机吃满。
  const threads = Math.min(8, Math.max(2, Math.floor((os.cpus()?.length || 4) / 2)));
  return [
    "-m", input.modelPath,
    // 只是告诉它人声模型在哪；听写时不开（开了词时间会挪歪），`voices` 单问的那一次才开。
    "-vm", input.voiceModelPath,
    "--host", "127.0.0.1",
    "--port", String(input.port),
    "-t", String(threads),
    // 默认语言也写 auto：请求里还会再带一次，但 CLI 默认值是 `en`，
    // 万一哪天请求字段名变了，兜底也必须是「自动检测」而不是「当英文处理」（硬约束①②）。
    "-l", "auto",
    // 词的时间靠对齐（DTW）；它和默认开着的 flash-attn 不能同用。
    "-nfa",
    "-dtw", input.alignmentPreset,
  ];
}

/** 开一次引擎要的几样。 */
export type EngineFiles = { executablePath: string; modelPath: string; voiceModelPath: string; alignmentPreset: string };

/** 还活着的引擎进程。软件退出时没人来收——不收，就留下一个吃几百 MB 的孤儿进程。 */
const liveServers = new Set<LocalSpeechServer>();
registerQuitDrain("local-speech-engine", () => { for (const server of liveServers) server.stop(); }, { required: false, timeoutMs: 500 });

export class LocalSpeechServer {
  private child: ChildProcess | null = null;
  /** 引擎这一次请求以来说的话：起不来时报最后几行，人声检测的结果也在里面。 */
  private log = "";
  readonly port: number;
  readonly origin: string;

  private constructor(port: number) {
    this.port = port;
    this.origin = `http://127.0.0.1:${port}`;
  }

  /**
   * 起进程并等到它真的能应答。**等的是「健康检查通过」，不是 sleep 一个拍脑袋的秒数**——
   * 冷热盘差十倍，固定等待要么白等要么在慢机器上假失败。
   */
  static async start(input: EngineFiles, signal: AbortSignal): Promise<LocalSpeechServer> {
    const port = await pickFreePort().catch((error: unknown) => {
      throw localSpeechFailure("engine-start-failed", error instanceof Error ? error.message : String(error));
    });
    const server = new LocalSpeechServer(port);
    const args = buildServerArgs({ ...input, port });
    const child = spawn(input.executablePath, args, { windowsHide: true });
    server.child = child;
    liveServers.add(server);
    const keep = (chunk: unknown) => { server.log += String(chunk); };
    child.stderr?.on("data", keep);
    child.stdout?.on("data", keep);

    let exited: { code: number | null } | null = null;
    child.on("error", (error) => {
      keep(`\n${error.message}`);
      exited = { code: null };
    });
    child.on("exit", (code) => {
      exited = { code };
    });

    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (signal.aborted) {
        server.stop();
        throw localSpeechFailure("cancelled", "engine-start");
      }
      if (exited) {
        server.stop();
        throw localSpeechFailure("engine-start-failed", server.log.trim().slice(-300) || "engine exited during startup");
      }
      if (await server.healthy()) {
        // 日志报的就是真正传出去的那份参数（不另算一遍 threads——那会变成第二个真相源，
        // 也正是这次抽函数时留下悬空引用的地方）。
        logInfo("local-speech", "engine-started", { port, threads: args[args.indexOf("-t") + 1] });
        return server;
      }
      await new Promise((resolve) => setTimeout(resolve, HEALTH_POLL_MS));
    }
    server.stop();
    throw localSpeechFailure("engine-start-failed", `timed out after ${START_TIMEOUT_MS}ms: ${server.log.trim().slice(-200)}`);
  }

  private async healthy(): Promise<boolean> {
    try {
      const response = await hardenedFetch(this.origin, {
        timeoutMs: 2_000,
        allowRedirect: false,
        throwOnNon2xx: false,
        maxBytes: 64 * 1024,
      });
      return response.status > 0;
    } catch {
      return false;
    }
  }

  /**
   * 哪几处有人说话。引擎没有单问这一件的入口，照它自己的说明开着人声检测听「一毫秒」：检测完，没有可听的就立刻回来，不花听写的工夫。
   * 结果它只写日志、不写回信——和我们读 ffmpeg 量静音是同一种读法，引擎版本钉死，写法不会变。
   */
  async voices(pcm: Uint8Array, signal?: AbortSignal): Promise<Span[]> {
    await this.infer(pcm, { language: "english", duration: "1", vad: "true", no_language_probabilities: "true" }, signal);
    for (const until = Date.now() + VOICE_LOG_WAIT_MS; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 5))) {
      const spans = parseVoiceLog(this.log);
      if (spans) return spans;
    }
    throw localSpeechFailure("chunk-failed", `no voice detection result: ${this.log.trim().slice(-200)}`);
  }

  /** 说的是什么语言、有几成把握（硬约束①②：只从声音认，不接受调用方覆盖）。同样只听「一毫秒」，回信里就有，比让它听完再说省一半。 */
  async language(pcm: Uint8Array, signal?: AbortSignal): Promise<{ language: string; confidence: number }> {
    const { detectedLanguage: language, confidence } = await this.infer(pcm, { language: "english", duration: "1" }, signal);
    return { language, confidence };
  }

  /** 按这种语言听写。 */
  async listen(pcm: Uint8Array, language: string, signal?: AbortSignal): Promise<EngineSegment[]> {
    return (await this.infer(pcm, listenAs(language), signal)).segments.filter((segment) => !isOpening(segment));
  }

  private async infer(pcm: Uint8Array, fields: Record<string, string>, signal?: AbortSignal): Promise<ReturnType<typeof parseInferenceResponse>> {
    this.log = "";
    const boundary = `----nomi${crypto.randomUUID().replace(/-/g, "")}`;
    const body = buildMultipartBody(boundary, wavOf(pcm), fields);
    const response = await hardenedFetch(`${this.origin}/inference`, {
      method: "POST",
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
      body,
      timeoutMs: INFERENCE_TIMEOUT_MS,
      maxBytes: 64 * 1024 * 1024,
      allowRedirect: false,
      throwOnNon2xx: false,
      signal,
    });
    if (response.status < 200 || response.status >= 300) {
      throw localSpeechFailure("chunk-failed", `HTTP ${response.status}: ${response.bytes.toString("utf8").slice(0, 200)}`);
    }
    return parseInferenceResponse(response.bytes.toString("utf8"));
  }

  /** 收进程。留一个吃几百 MB 的孤儿进程比转写失败还糟。 */
  stop(): void {
    const child = this.child;
    this.child = null;
    liveServers.delete(this);
    if (!child || child.killed) return;
    try {
      child.kill("SIGTERM");
    } catch (error) {
      logWarn("local-speech", "engine-stop-failed", { reason: error instanceof Error ? error.message : String(error) });
    }
  }
}

/**
 * 中文片子先给引擎看的一句。不给，中文口播常常从头到尾没有一个标点，字幕和读稿断不开句。
 * 逗号只能用半角：全角的会让引擎吐出半个字。英文自己会写标点，给了反而漏词；拿中文的给英文，它会译成中文。别的语言没量过，不给。
 * 特意写成没人会说的一句：引擎把它当听到的念出来时，`isOpening` 认得出。
 */
const OPENING = "以下是一段普通话的口播稿,每句话都带标点。";

export function listenAs(language: string): Record<string, string> {
  return { language, prompt: language === "chinese" ? OPENING : "", no_language_probabilities: "true" };
}

/** 引擎念出来的是开场那句（或其中一截），不是片子里的话。三五个字的不算，片子里真会说。 */
export function isOpening({ tokens }: EngineSegment): boolean {
  const letters = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");
  const said = letters(tokens.map((token) => token.text).join(""));
  return said.length >= 6 && letters(OPENING).includes(said);
}

/**
 * 手搓 multipart：只有一个文件字段加几个文本字段，形状固定。
 * 为什么不用 web `FormData` —— 那要经 `appFetch` 那条不过目的地策略的裸出口才发得出去
 * （`check:outbound-policy` 规则 2 盯着谁能 import 它），为了几个字段去多开一个出站口不划算。
 */
function buildMultipartBody(boundary: string, wavBytes: Uint8Array, fields: Record<string, string>): Buffer {
  const field = (name: string, value: string) =>
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`, "utf8");
  return Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="chunk.wav"\r\nContent-Type: audio/wav\r\n\r\n`,
      "utf8",
    ),
    Buffer.from(wavBytes),
    Buffer.from("\r\n", "utf8"),
    ...Object.entries(fields).map(([name, value]) => field(name, value)),
    // verbose_json：与云端 whisper 的同名格式同形状，所以上层解析器一份就够（P1）。
    field("response_format", "verbose_json"),
    // temperature=0：同一段音频每次跑出同样的字，否则「重试一次」会变成掷骰子。
    field("temperature", "0.0"),
    Buffer.from(`--${boundary}--\r\n`, "utf8"),
  ]);
}

function tokenOf(item: unknown): EngineToken {
  const word = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
  // `t_dtw` 单位是百分之一秒。没对齐时是 -1：`-dtw` 没生效或引擎换了版本，不许退回引擎自己的起止假装能用。
  const aligned = Number(word.t_dtw);
  if (typeof word.word !== "string" || !(aligned >= 0)) throw localSpeechFailure("chunk-failed", "response has no aligned word timestamps");
  return { text: word.word, alignedAt: aligned / 100 };
}

/**
 * 解 `/inference` 的 verbose_json。
 * **空结果不当成功**：没有 `segments` 字段（而不是「有但为空」）说明形状不对，直接抛——
 * 静默返回空数组会让用户对着一列空白的对白猜（硬约束：不许静默空结果）。
 */
export function parseInferenceResponse(text: string): { segments: EngineSegment[]; detectedLanguage: string; confidence: number } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw localSpeechFailure("chunk-failed", `unparsable response: ${text.slice(0, 160)}`);
  }
  const record = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;
  const rawSegments = record.segments;
  if (!Array.isArray(rawSegments)) {
    throw localSpeechFailure("chunk-failed", `response has no segments: ${text.slice(0, 160)}`);
  }
  const segments: EngineSegment[] = [];
  for (const item of rawSegments) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    if (!(typeof entry.text === "string" && entry.text.trim())) continue;
    if (!Array.isArray(entry.words)) throw localSpeechFailure("chunk-failed", "response has no word timestamps");
    segments.push({ tokens: entry.words.map(tokenOf) });
  }
  return {
    segments,
    detectedLanguage: typeof record.detected_language === "string" ? record.detected_language : String(record.language || ""),
    confidence: Number(record.detected_language_probability ?? 0),
  };
}

/** 引擎的日志 → 哪几处有人说话（这段声音里的秒）。还没写完是 null；写着 0 处就是没人说话。 */
export function parseVoiceLog(log: string): Span[] | null {
  const count = /Final speech segments after filtering: (\d+)/.exec(log)?.[1];
  const spans = [...log.matchAll(/VAD segment \d+: start = ([\d.]+), end = ([\d.]+)/g)].map(([, start, end]) => ({ start: Number(start), end: Number(end) }));
  return count !== undefined && spans.length >= Number(count) ? spans : null;
}
