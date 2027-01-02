import { failedSettlement, recordTaskSettlement } from "../telemetry/taskSettlement";
import pLimit from "p-limit";
// 视频拆解编排：一条本地视频 → 一张结构化分镜表。
//
// 三条上游合流（其中两条是**现成的**，只有取音轨是本次新增）：
//   画面 ── detectShotCuts 找切点(本地 ffmpeg,零成本) → 每镜抽 N 帧 → 多模态 chat 一次读 N 帧
//   声音 ── extractAudioTrack(新) → 已接好的 whisper-1 转写(verbose_json,带时间戳)
//   合流 ── shotTimeline.assignSegmentsToShots 按时间戳把句子归属到镜头
//
// 为什么一镜喂多帧而不是一帧（实测，见 docs/plan/2026-08-13-video-deconstruction-storyboard-table.md）：
// 单帧会漏掉「出现又消失」的字幕/角标/价格——同一镜的 3 帧里，下载弹窗只在第 3 帧出现。
// 而多帧几乎白送：image token 线性涨，**墙钟只慢 26%**（8.8s → 11.1s，瓶颈在模型思考不在传图）。
//
// 为什么 maxTokens 给到 4000（`deconstructSpend.DECONSTRUCT_MAX_TOKENS`）：gemini-3.5-flash 是**思考型**模型，回「可用」两个字都要烧 47
// completion_tokens。给小了 → 正文为空 + finishReason='length'，看着像模型不行，其实是自己截断的。
import { detectShotCuts } from "./detectShotCuts";
import { extractFilmFrame, resolveVideoLocalPath } from "./extractVideoFrame";
import { probeMediaMetadata } from "../export/mediaProbe";
import {
  assignSegmentsToShots,
  buildShotBoundaries,
  sampleSecondsForShot,
  type ShotBoundary,
  type ShotDialogue,
} from "./shotTimeline";
import {
  hasTranscript,
  resolveTranscribeLeg,
  transcribeLanguage,
  transcribeVideo,
} from "./understanding";
import { quantizeShotSeconds } from "../shared/canvas/shotTime";
import type { DeconstructionReading, DeconstructionShot, ShotCutCoverage } from "../shared/canvas/shotTable";
import { firstString, trim } from "../jsonUtils";
// main 上 chooseTextModel/resolveTextBrainKeys 已从 agentChatV2 抽到 textBrainResolver（1040 commit 间的重构）；
// 旧分支从 agentChatV2 import 已失效，port 时改指真源（docs/ARCHITECTURE-NOW 的「文本大脑」判据同一处）。
import { resolveVisionLeg, type VisionLegIdentity } from "./deconstructVisionLeg";
import type { AppBatchOrigin } from "../productionRun/appSpendDecision";
import { openDeconstructBatch, quoteDeconstructBatch, shotReadingOf, type DeconstructBatch } from "./deconstructSpend";
import { explainedMessageOf } from "../shared/generationDefiniteSendRefusal";
import { tagNomiError } from "../shared/nomiErrorCodes";
import { desktopT } from "../i18n";
import { logError, logInfo } from "../logging/logger";

/** 用户自定义列：`hint` 会拼进 VLM 的输出 schema —— 你想让 AI 关注什么，就加一列告诉它。 */
export type DeconstructColumn = {
  name: string;
  hint?: string;
};

export type DeconstructVideoPayload = {
  videoUrl: string;
  projectId: string;
  /** IPC 的请求号：主进程按「发送方:requestId」登记这次拆解，取消口按它撤（缺了主进程直接拒）。 */
  requestId?: string;
  /** 他点的那颗按钮上写着的报价：首拆那份估价，或继续拆那一批。 */
  resumeQuoteId?: string;
  /** 切点灵敏度；不传则采用 detectShotCuts 检出的全部切点。 */
  threshold?: number;
  /** 每镜取几帧，默认 3。调到 1 = 省钱档（会漏快闪字幕）。 */
  framesPerShot?: number;
  customColumns?: DeconstructColumn[];
  /** 同时在跑的镜头数。默认 4：再高对单条视频收益递减，且容易撞供应商限流。 */
  concurrency?: number;
  /** 旧调用方按本次切点筛镜。旧表单镜重读另带表上保存的起止时间。 */
  shotIndexes?: number[];
  retryShotRange?: Pick<ShotBoundary, "startSeconds" | "endSeconds">;
  /** 这次拆解挂在哪个画布节点上（分镜表节点）。断了重来按它认回已经读到的镜，不重买。 */
  nodeId?: string;
  /**
   * 这次对白用**哪一条转写线**。缺省 = 沿用既有的自动解析（跟着文本大脑那家的音频线走）。
   * 显式给 `local-speech` 那一行就是本地离线转写；显式给 `"cloud"` 就是**这次强制走云端**
   * （本地跑挂之后那个「改用云端重试」按钮走的正是它——它必须是一个**显式的用户动作**，
   * 不能由代码在失败时自己切，那样用户会在不知情的情况下花钱，也就再没人知道本地那条坏了）。
   */
  transcribe?: { vendorKey: string; modelKey: string } | "cloud";
  /**
   * 这次**读图**用哪个模型（与 `transcribe` 同形，2026-10-11）。显式给定 = 用户在拆解栏选的：
   * 解不出（停用 / 被删）就整次拒绝，不悄悄换别家。缺省 = 先看 `visionPreferred`，再自动挑。
   */
  vision?: VisionLegIdentity;
  /** 软偏好（渲染层带来的「用户在 Agent 面板选的脑」）：它此刻可用且能读图才采用，否则当没给。 */
  visionPreferred?: VisionLegIdentity;
};

/** 一镜分析完的中间形态（编排内部用；失败时带原因，不是只留一个空对象）。 */
type AnalyzedShot = {
  shot: ShotBoundary;
  frameUrls: string[];
  parsed: Record<string, unknown> | null;
  failureReason?: string;
};

export type DeconstructVideoOptions = {
  /**
   * `detail` 是阶段内部那句更细的话（本地转写的下载/分段进度）。
   * 只有会长时间停在一个阶段的路才会给它，云端那两条不给——**不按 vendor 分支**，谁报谁给。
   */
  onPhase?: (phase: 0 | 1 | 2, detail?: string) => void;
  /** 边读边报：切出来哪几镜、哪一镜读到了什么、台词听完了。只给正在看的人看，结果以回来的整份为准。 */
  onReading?: (reading: DeconstructionReading) => void;
  /** 谁起的（D-1216-a3）：主窗口里起的（他点的、应用内助手替他起的）次数不多就不再弹卡；外面的助手发起的，一次也要问。必填：漏说在编译期就红。 */
  origin: AppBatchOrigin;
  /**
   * 这次拆解的停止信号。**必填**，理由同 origin：新调用方漏传在编译期就红，而不是写出一条停不下来的拆解。
   * 由主进程请求登记签发（electron/ipcRequestRegistry.ts：渲染层撤回 / 发起窗口销毁 / 项目会话失效 / 退出）。
   * 第一刀（2026-10-27）：已取消就不再起新的本机子进程、不再进付费闸；取消那一刻已经过了付费闸的那一次照常结算。
   */
  signal: AbortSignal;
};

export type DeconstructVideoResult = {
  shots: DeconstructionShot[];
  durationSeconds: number;
  hasAudio: boolean;
  /**
   * 这张表是不是整条片子。**必填**——这正是 2026-09-22 修的那条：
   * 做成可选字段，读侧「忘了带」就又会变成一次静默截断，而编译器帮不上忙。
   */
  cutCoverage: ShotCutCoverage;
  /** 整次失败的**类别**（机器可读）。`local-speech` = 本地离线转写那一路挂了，UI 据此给「改用云端重试」。 */
  failureKind?: "local-speech";
  /** 画面分析失败的镜号（诚实回报，UI 据此提示「这几镜没读出来，可单独重试」）。 */
  failedShotIndexes: number[];
  /**
   * 整次拆解层面的失败原因（如「对白没取到：这台机器上没有可用的转写模型」）。
   * UI 顶部**一行**显示它——不是每一格摊一句「没读出」（B10 拍板：一条原因，不要满屏兜底文案）。
   */
  failureReason?: string;
};

// 重读行只交回这一镜，绝不拿局部结果替换原表的全片统计。
type DeconstructResponse = DeconstructVideoResult
  | (Omit<DeconstructVideoResult, "cutCoverage"> & { retryShot: true; cutCoverage?: never });

export class DeconstructError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "DeconstructError";
  }
}

/** 这次拆解被停下了（用户点取消 / 发起窗口没了 / 项目换了 / 退出）。不是失败：IPC 侧据此回「已停」，不写失败、不记失败日志。 */
export class DeconstructCancelledError extends Error {
  constructor() {
    super("deconstruct cancelled");
    this.name = "DeconstructCancelledError";
  }
}

/** 报价卡上他说了不：一个请求都没发，不是失败。IPC 侧回 `{ declined: true }`，表上写「你取消了」。 */
export class DeconstructDeclinedError extends DeconstructCancelledError {}

/** 编排里每一步发之前都过这一下：已取消就不往下走——不起新的本机子进程、不发新的付费调用。 */
function stopIfCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new DeconstructCancelledError();
}

/** 取消时记的那一笔（日志 `deconstruct.cancelled`）。过了付费闸的记「已发或未知」：供应商可能已受理，不说退款、不说没花钱。 */
type CancelReceipt = {
  quotedCalls: number;
  sentOrUnknown: number;
  /** 转写腿：none = 没起跑；stopped = 被停下（没进闸，或回来时已取消）；settled = 照常回来；failed = 取消前就失败了。 */
  transcribe: "none" | "stopped" | "settled" | "failed";
};

export const DECONSTRUCT_FRAMES_PER_SHOT = 3;
export const DECONSTRUCT_CONCURRENCY = 4;

/**
 * 拼 VLM 的提示词。自定义列在这里**动态进 schema** —— 这是「加一列就等于告诉 AI 多看一个维度」
 * 的实现点（derive 不 hardcode：列是用户数据，schema 随它长）。
 */
export function buildShotAnalysisPrompt(shot: ShotBoundary, frameCount: number, columns: DeconstructColumn[]): string {
  const extraKeys = columns
    .filter((c) => trim(c.name))
    .map((c) => `  "${trim(c.name)}": "${trim(c.hint) || `该镜的「${trim(c.name)}」`}"`);
  return [
    `你在拆解一条广告片的第 ${shot.index} 个镜头（${shot.startSeconds.toFixed(1)}s–${shot.endSeconds.toFixed(1)}s）。`,
    `下面是这一镜按时间顺序的 ${frameCount} 帧。它们是**同一个镜头**的不同时刻，请合起来看，不要当成 ${frameCount} 个镜头。`,
    "特别注意：有些文字（字幕/价格/促销角标）只在部分帧出现，请把**所有帧里出现过的**屏幕文字都收进 onScreenText。",
    // 字段用界面语言写（2026-10-18 效果评测：中文界面里「运镜」一列 64%–100% 是英文；英文界面拿到的又全是中文）。
    // 景别仍从下面那六档中文里选（下游按这六个词认），imagePrompt 是喂给图片模型的，不限语言。
    desktopT("deconstruct.fieldLanguage"),
    "只返回 JSON，不要 markdown、不要代码块、不要任何解释。JSON 结构：",
    "{",
    '  "shotSize": "景别，从 极特写/特写/近景/中景/全景/远景 里选一个",',
    '  "mood": "情绪，2-4 个字",',
    '  "visual": "画面描述，30-60 字，说清主体、动作、构图、光线",',
    '  "onScreenText": "画面上出现的文字，多条用 / 分隔；没有就空字符串",',
    '  "imagePrompt": "可直接喂图片模型的提示词，含主体/构图/光线/材质/风格",',
    '  "motionPrompt": "运镜提示词，只说镜头怎么动、主体怎么演进，不要复述静态外观"',
    ...(extraKeys.length ? [",", extraKeys.join(",\n")] : []),
    "}",
  ].join("\n");
}

async function transcribeShots(
  videoUrl: string,
  projectId: string,
  boundaries: ShotBoundary[],
  leg: { vendorKey: string; modelKey: string },
  send: DeconstructBatch["transcribe"],
  signal: AbortSignal,
): Promise<{ hasAudio: boolean; dialogues: ReturnType<typeof assignSegmentsToShots>; failureReason?: string; failureKind?: "local-speech" }> {
  const empty = assignSegmentsToShots([], boundaries);
  try {
    const outcome = await transcribeVideo({
      projectId,
      videoUrl,
      leg,
      send,
      signal,
      language: transcribeLanguage(),
    });
    return {
      hasAudio: outcome.hasAudio,
      dialogues: outcome.asset.status === "complete" ? assignSegmentsToShots(outcome.asset.segments, boundaries) : empty,
      ...(outcome.asset.failureReason ? { failureReason: outcome.asset.failureReason } : {}),
      ...(outcome.asset.failureKind ? { failureKind: outcome.asset.failureKind } : {}),
    };
  } catch (error) {
    if (signal.aborted) throw new DeconstructCancelledError();
    logError("tasks", "deconstruct.transcribe-failed", error, { projectId });
    return { hasAudio: true, dialogues: empty, failureReason: messageOf(error) };
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 拆一条视频。任一镜的画面分析失败只影响那一镜（标 visionFailed），不毁整批。
 *
 * **钱的闸在这一层**（2026-09-12 修）：切点、抽帧、算时长全是本地零成本的，
 * 先把它们跑完，才知道这次一共要发几次付费调用——然后**一次性**问用户一次，
 * 之后每一单只能从那次点头里取请求（`openDeconstructBatch`），这里碰不到准入，也拼不出第二份。
 */
export async function deconstructVideo(payload: DeconstructVideoPayload, options: DeconstructVideoOptions): Promise<DeconstructResponse> {
  const startedAt = Date.now();
  const receipt: CancelReceipt = { quotedCalls: 0, sentOrUnknown: 0, transcribe: "none" };
  try {
    const result = await runDeconstruction(payload, options, receipt);
    // 两条腿都回来了才发现已取消：结果作废，不交出去（IPC 侧回「已停」）。
    stopIfCancelled(options.signal);
    recordTaskSettlement('video.deconstruct', Date.now() - startedAt, () =>
      result.failureReason || result.failedShotIndexes.length ? failedSettlement(result.failureReason) : { result: 'success' });
    return result;
  } catch (error) {
    recordTaskSettlement('video.deconstruct', Date.now() - startedAt, () =>
      options.signal.aborted || error instanceof DeconstructCancelledError ? { result: 'cancelled' } : failedSettlement(error));
    if (!options.signal.aborted) {
      // 表上那句话按码说原因：码写进消息，才跟得过进程边界。
      if (!(error instanceof Error) || error instanceof DeconstructError || error instanceof DeconstructCancelledError) throw error;
      throw new DeconstructError(explainedMessageOf(error), { cause: error });
    }
    logInfo("tasks", "deconstruct.cancelled", {
      projectId: trim(payload.projectId),
      nodeId: trim(payload.nodeId),
      requestId: trim(payload.requestId),
      quotedCalls: receipt.quotedCalls,
      sentOrUnknown: receipt.sentOrUnknown,
      neverSent: Math.max(0, receipt.quotedCalls - receipt.sentOrUnknown),
      transcribe: receipt.transcribe,
    });
    throw error instanceof DeconstructCancelledError ? error : new DeconstructCancelledError();
  }
}

// 旧表的第二镜在新算法下可能已经是第三镜。镜号只用来写回，取帧与报价认同一段原片。
function savedShotForRetry({ shotIndexes, retryShotRange }: DeconstructVideoPayload, durationSeconds: number): ShotBoundary | undefined {
  if (retryShotRange === undefined) return undefined;
  const index = Array.isArray(shotIndexes) && shotIndexes.length === 1 ? shotIndexes[0] : undefined;
  if (!index || !Number.isSafeInteger(index) || index < 1 || !retryShotRange
    || !Number.isFinite(retryShotRange.startSeconds) || !Number.isFinite(retryShotRange.endSeconds)
    || retryShotRange.startSeconds < 0 || retryShotRange.endSeconds > quantizeShotSeconds(durationSeconds)) {
    throw new DeconstructError("没能切出任何镜头");
  }
  const startSeconds = quantizeShotSeconds(retryShotRange.startSeconds);
  const endSeconds = quantizeShotSeconds(retryShotRange.endSeconds);
  if (endSeconds <= startSeconds) throw new DeconstructError("没能切出任何镜头");
  return { index, startSeconds, endSeconds };
}

async function planDeconstruction(payload: DeconstructVideoPayload, signal: AbortSignal) {
  stopIfCancelled(signal);
  const { videoUrl, projectId } = payload;
  if (!trim(videoUrl)) throw new DeconstructError("缺少源视频地址");
  if (!trim(projectId)) throw new DeconstructError("缺少 projectId");

  const framesPerShot = Math.max(1, payload.framesPerShot ?? DECONSTRUCT_FRAMES_PER_SHOT);
  const columns = (payload.customColumns || []).filter((c) => trim(c.name));

  // 时长算最后一镜的结尾；
  // hasAudio 决定这次到底要不要买一次转写——没有音轨就不该出现在报价里。
  const { filePath, cleanup } = await resolveVideoLocalPath(videoUrl, projectId, signal);
  let durationSeconds: number;
  let sourceHasAudio: boolean;
  try {
    const meta = await probeMediaMetadata(filePath, { signal });
    durationSeconds = typeof meta.durationSeconds === "number" ? meta.durationSeconds : 0;
    sourceHasAudio = meta.hasAudio === true;
  } finally {
    cleanup();
  }
  if (!(durationSeconds > 0)) throw new DeconstructError("读不出视频时长，无法拆解");

  stopIfCancelled(signal);
  const { shotIndexes } = payload;
  const savedShot = savedShotForRetry(payload, durationSeconds);
  const detected = savedShot ? null : await detectShotCuts({ videoUrl, projectId }, { signal });
  const threshold = payload.threshold;
  const cutSeconds = (detected?.cuts ?? [])
    .filter((cut) => (typeof threshold === "number" ? cut.score >= threshold : true))
    .map((cut) => cut.seconds);
  const boundaries = savedShot ? [savedShot] : buildShotBoundaries(cutSeconds, durationSeconds);
  if (!boundaries.length) throw new DeconstructError("没能切出任何镜头");
  // 「这张表是不是整条片子」跟着结果一路走到底。
  //
  // 2026-09-22 之前这一行不存在：`detectShotCuts` 早就把 `truncated` 算好了，而这里只取了 `cuts`，
  // 于是 447 刀的片子拆出一张「看着齐、其实只覆盖到第 55 秒」的表，**一句提示都没有**。
  // 用户自己的灵敏度过滤会让采用数再少一些，所以 `keptCuts` 以**这里**的实际条数为准，
  // 不照抄检测层那个数——两个数不一致时，说谎的一定是照抄的那个。
  const cutCoverage: ShotCutCoverage | null = detected ? {
    ...detected.coverage,
    keptCuts: cutSeconds.length,
    coveredSeconds: cutSeconds.at(-1) ?? 0,
  } : null;

  const visionIdentity = resolveVisionLeg({ requested: payload.vision, preferred: payload.visionPreferred });

  const targets = shotIndexes ? boundaries.filter((shot) => shotIndexes.includes(shot.index)) : boundaries;
  if (!targets.length) throw new DeconstructError("没能切出任何镜头");

  const nodeId = trim(payload.nodeId) || `deconstruct-${projectId}`;
  // 单镜只补画面，保留原表的对白，不重付整片转写费。
  const wantsDialogue = sourceHasAudio && !savedShot;
  // 点名的转写模型跑不了：和读图腿同一条规矩——**整次拒绝，零报价、零付费调用**，不悄悄换别家，
  // 也不「画面照拆、对白留空」（验收线 C1，2026-10-19：那样用户花了读图的钱，拿回一列自己没选的空白）。
  // 「一个能转写的都没有」（自动挑不到 = null）不在此列：画面那半仍值得拆，对白列顶上一行说清原因。
  const transcribeLeg = wantsDialogue ? resolveTranscribeLeg(payload.transcribe) : null;
  const plans = targets.map((shot) => {
    const frameSeconds = sampleSecondsForShot(shot, framesPerShot);
    return { shot, frameSeconds, prompt: buildShotAnalysisPrompt(shot, frameSeconds.length, columns) };
  });
  const batchPlan = {
    projectId, nodeId, videoUrl, vision: visionIdentity,
    // 已经有现成的字幕就不用再买一次转写，也不该算进问他的那几次里。
    transcribe: transcribeLeg && !hasTranscript(projectId, videoUrl) ? transcribeLeg : null,
    shots: plans.map(({ shot, prompt, frameSeconds }) => ({ index: shot.index, prompt, frameSeconds })),
    again: Boolean(payload.shotIndexes),
    signal,
  };
  return { batchPlan, plans, columns, boundaries, cutCoverage, targets, sourceHasAudio, wantsDialogue, transcribeLeg, durationSeconds };
}

/** 继续拆的只读问价：和真拆解一样选模型、切镜、查字幕、翻账，不领单也不弹卡。 */
export async function quoteDeconstruction(payload: DeconstructVideoPayload, signal: AbortSignal) {
  const { batchPlan } = await planDeconstruction(payload, signal);
  return quoteDeconstructBatch(batchPlan);
}

async function runDeconstruction(payload: DeconstructVideoPayload, options: DeconstructVideoOptions, receipt: CancelReceipt): Promise<DeconstructResponse> {
  const { signal } = options;
  // 取消之后不再报进度：表已经是「已取消」，迟到的阶段不该把它演回「进行中」。
  const onPhase = (phase: 0 | 1 | 2, detail?: string): void => { if (!signal.aborted) options.onPhase?.(phase, detail); };
  const onReading = (reading: DeconstructionReading): void => { if (!signal.aborted) options.onReading?.(reading); };
  stopIfCancelled(signal);
  onPhase(0);
  const { videoUrl, projectId } = payload;
  const { batchPlan, plans, columns, boundaries, cutCoverage, targets, sourceHasAudio, wantsDialogue, transcribeLeg, durationSeconds } =
    await planDeconstruction(payload, signal);
  // 转写在本机跑时那句「下到哪了 / 听到哪了」。画面还在读时先收着：他只看一行，那一行说读到第几镜。
  let speechDetail: string | undefined;
  let visionDone = false;
  // 报价卡之前、点头之后各看一眼：已取消就不弹卡；卡上确认与取消同时到，也不发。
  stopIfCancelled(signal);
  const batch = await openDeconstructBatch({
    ...batchPlan, origin: options.origin, resumeQuoteId: payload.resumeQuoteId,
    // 过了闸的那一次照常发出、照常结算（在途不断开），取消时只记「已发或未知」几次。
    count: { quoted: (calls) => { receipt.quotedCalls = calls; }, admitted: () => { receipt.sentOrUnknown += 1; } },
    onSpeechDetail: (detail) => {
      speechDetail = detail;
      if (visionDone) onPhase(2, detail);
    },
  });
  stopIfCancelled(signal);
  if (!batch) throw new DeconstructDeclinedError();

  // 声音那一路和画面那一路并行跑（互不依赖）。
  // `.catch` 当场挂上：transcribeShots 只在取消时 reject，悬空 promise 没人接就会崩主进程（见该函数头注释）。
  // 取消照原样认出来（记「转写腿已停」），不摊成「对白没取到」那句失败；别的意外才落失败原因。
  type AudioOutcome = Awaited<ReturnType<typeof transcribeShots>> & { stopped?: boolean };
  const audioPromise: Promise<AudioOutcome> = transcribeLeg
    ? transcribeShots(videoUrl, projectId, boundaries, transcribeLeg, batch.transcribe, signal).catch((error: unknown) => (signal.aborted
        ? { hasAudio: false, dialogues: assignSegmentsToShots([], boundaries), stopped: true }
        : { hasAudio: false, dialogues: assignSegmentsToShots([], boundaries), failureReason: messageOf(error) }))
    : Promise.resolve({
        hasAudio: sourceHasAudio,
        dialogues: assignSegmentsToShots([], boundaries),
        // 有音轨却没有可用的转写模型 —— 这句话必须说出来，不然用户只看到空白的对白列。
        // （点名的模型跑不了已在报价前整次拒绝，走不到这里。）
        ...(wantsDialogue ? { failureReason: tagNomiError("unfit-model", "No model serves transcribe", { context: "noTranscribe" }) } : {}),
      });

  const shotOf = ({ shot, frameUrls, parsed, failureReason }: AnalyzedShot, line?: ShotDialogue): DeconstructionShot => {
    const said = (key: string): string => (parsed ? firstString(parsed[key]) : "");
    return {
      index: shot.index,
      startSeconds: shot.startSeconds,
      endSeconds: shot.endSeconds,
      // 时长是派生量，不是第二份真相：两端都已落在格子上，减法的浮点尾数（1.5 - 0.7）再吸一次。
      durationSeconds: quantizeShotSeconds(shot.endSeconds - shot.startSeconds),
      sourceFrameUrl: frameUrls.length ? frameUrls[Math.floor(frameUrls.length / 2)] : "",
      shotSize: said("shotSize"),
      mood: said("mood"),
      visual: said("visual"),
      onScreenText: said("onScreenText"),
      dialogue: line?.text || "",
      carriedOver: Boolean(line?.carriedOver),
      imagePrompt: said("imagePrompt"),
      motionPrompt: said("motionPrompt"),
      custom: Object.fromEntries(columns.map(({ name }) => [trim(name), said(trim(name))])),
      ...(parsed ? {} : { visionFailed: true }),
      ...(!parsed && failureReason ? { failureReason } : {}),
    };
  };

  onPhase(1);
  onReading({ cut: targets.map(({ index, startSeconds, endSeconds }) => ({ index, startSeconds, endSeconds })) });
  void audioPromise.then(({ dialogues }) => onReading({ lines: dialogues.map(({ shotIndex, text }) => ({ index: shotIndex, text })) }));
  // 半路上不能再往下发（价变了 / 账记不上）= 整件事停下，不是某一格空白：
  // 后面的镜不再起，收尾时整体抛出——绝不摊进每一格变成满屏「没读出」。
  let shotsDone = 0;
  const analyzeShot = async ({ shot, frameSeconds }: typeof plans[number]): Promise<AnalyzedShot> => {
    const empty: AnalyzedShot = { shot, frameUrls: [], parsed: null };
    // 取消不留原因——它不是这一镜读图失败（结果整份作废）。
    if (batch.broken || signal.aborted) return empty;
    let frameUrls: string[];
    try {
      frameUrls = await Promise.all(
        frameSeconds.map(async (s) => (await extractFilmFrame({ videoUrl, projectId, seconds: s }, { signal })).url),
      );
    } catch (error) {
      if (signal.aborted) return empty;
      logError("tasks", "deconstruct.frame-failed", error, { projectId, shot: String(shot.index) });
      return { ...empty, failureReason: messageOf(error) };
    }
    const outcome = await batch.readShot(shot.index, frameUrls);
    if (outcome.kind === "answered") {
      const parsed = shotReadingOf(outcome.reply);
      // 模型回了但不是可解析的 JSON：也要留一句话，不让这一镜只剩空白。
      return { shot, frameUrls, parsed, ...(parsed ? {} : { failureReason: desktopT("deconstruct.visionUnparseable") }) };
    }
    // 取消之后回来的任何错误（没进闸、在途那一次失败了）都是「已停」，不摊成这一镜读图失败、不记失败日志。
    if (signal.aborted || batch.broken) return { shot, frameUrls, parsed: null };
    logError("tasks", "deconstruct.model-failed", outcome.error, { projectId, shot: String(shot.index) });
    return { shot, frameUrls, parsed: null, failureReason: messageOf(outcome.error) };
  };
  const concurrency = Math.floor(Math.max(1, Math.min(payload.concurrency ?? DECONSTRUCT_CONCURRENCY, plans.length)));
  const limit = pLimit(concurrency);
  const analyzed = await Promise.all(plans.map((plan) => limit(async () => {
    const read = await analyzeShot(plan);
    shotsDone += 1;
    // 整件事停下了不是这一镜没读出来，不拿去说。
    if (!batch.broken) onReading({ shot: shotOf(read) });
    onPhase(1, desktopT("deconstruct.progressShots", { done: shotsDone, total: plans.length }));
    return read;
  })));

  visionDone = true;
  onPhase(2, speechDetail);
  const audio = await audioPromise;
  // 两条腿都停稳了才整件抛：转写那一单要是已经发出去，等它回来记好账。
  if (batch.broken) throw batch.broken;
  if (transcribeLeg) receipt.transcribe = audio.stopped ? "stopped" : audio.failureReason ? "failed" : "settled";
  const { hasAudio, dialogues } = audio;
  const dialogueByIndex = new Map(dialogues.map((d) => [d.shotIndex, d]));
  const failedShotIndexes: number[] = [];

  const shots = analyzed.map((read) => {
    if (!read.parsed) failedShotIndexes.push(read.shot.index);
    return shotOf(read, dialogueByIndex.get(read.shot.index));
  });

  // 片长跟镜头区间落在同一个格子上：否则「最后一镜的 endSeconds」和「整片时长」会差出一条尾数，
  // 同一张卡上两个数字互相打脸。
  return {
    shots,
    durationSeconds: quantizeShotSeconds(durationSeconds),
    hasAudio,
    ...(cutCoverage ? { cutCoverage } : { retryShot: true as const }),
    failedShotIndexes,
    ...(audio.failureReason ? { failureReason: audio.failureReason } : {}),
    ...(audio.failureKind ? { failureKind: audio.failureKind } : {}),
  };
}
