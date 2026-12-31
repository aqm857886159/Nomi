/**
 * 「没听过就自己去听」：助手读稿、剪辑页「自动字幕」发现这份素材还没听过，都在这里起一次本机听写。
 *
 * 听写本身、缓存、「一段素材只听一次」都归 `understanding.transcribeVideo`；这里只管三件那边不知道的事：
 * 本机识别文件还没下载时先问（不问不下）、听得久时先回「在听、约还要多久」而不让工具干等、
 * 和给创作者看的那一行进度。走的是本机免费那一档——价目主人把它认作本机跑，不记账、不弹花钱卡；换成要花钱的模型，这条路发不出去。
 */
import { probeMediaMetadata } from "../export/mediaProbe";
import { absolutePathFromLocalAssetUrl } from "../assets/localAssetFile";
import { desktopT } from "../i18n";
import { registerInflightProbe } from "../inflightProbe";
import { isLocalSpeechModelCached, pendingLocalSpeechBytes } from "../localSpeech/localSpeechInstall";
import { LOCAL_SPEECH_MODEL_KEY, LOCAL_SPEECH_VENDOR_KEY } from "../catalog/localSpeech";
import { LOCAL_SPEECH_DEFAULT_TIER, localSpeechEngineForPlatform, localSpeechTier } from "../shared/localSpeech/localSpeechAssets";
import type { ListenResult } from "../shared/localSpeech/listenResult";
import { LOCAL_ONLY_ADMISSION } from "../productionRun/runApprovedAdmission";
import { isFeaturePaused } from "../update/pausedFeatures";
import { assetOfClip, computeSourceFingerprint, readCachedTranscriptAsset, resolveTargetMediaAsset, type ProjectMediaAsset } from "./transcriptCache";
import { resolveTranscribeLeg, runTranscription, transcribeLanguage, transcribeVideo, type TranscribeVideoOutcome } from "./understanding";

/** 一次工具调用最多陪着等多久；超过就回「在听」，听写自己接着跑。 */
export const LISTEN_WAIT_MS = 25_000;
const NOTE_EVERY_MS = 2_000;
const LONGEST_NAME = 12;
/** 「约多久」的下载网速假设（字节/秒），只用来给创作者一个量级。 */
const ASSUMED_DOWNLOAD_BYTES_PER_SECOND = 5_000_000;

type Job = { name: string; done: Promise<TranscribeVideoOutcome>; startedAt: number; expectedSeconds: number; /** 正在下载识别文件：下到哪了。 */ download?: string; settled?: TranscribeVideoOutcome | Error; stop: AbortController; /** 助手也要这份稿：剪辑页按「停」不许把它停掉。 */ forAssistant: boolean; consumers: Set<symbol> };

const jobs = new Map<string, Job>();
const inflight = new Set<Job>();
const urlOf = (asset: ProjectMediaAsset) => asset.url || `file://${asset.absolutePath}`;

/** @internal 只给测试用 */
export async function resetTranscriptListeningForTests(): Promise<void> {
  const pending = [...new Set([...jobs.values(), ...inflight])];
  jobs.clear();
  for (const job of pending) job.stop.abort();
  await Promise.allSettled(pending.map((job) => job.done));
}

registerInflightProbe("transcript-listening", {
  count: () => inflight.size,
  settle: resetTranscriptListeningForTests,
});

async function expectedSeconds(projectId: string, asset: ProjectMediaAsset): Promise<number> {
  const tier = localSpeechTier(LOCAL_SPEECH_DEFAULT_TIER);
  const file = asset.absolutePath || absolutePathFromLocalAssetUrl(asset.url, projectId);
  if (!tier || !file) return 30;
  const meta = await probeMediaMetadata(file).catch(() => null);
  const factor = localSpeechEngineForPlatform()?.gpuAccelerated ? tier.measuredRealtimeFactor : tier.measuredCpuRealtimeFactor;
  // 冷启读权重约十秒。
  return 10 + (meta?.durationSeconds ?? 0) / factor;
}

function start(projectId: string, asset: ProjectMediaAsset, key: string, seconds: number): Job {
  const leg = resolveTranscribeLeg({ vendorKey: LOCAL_SPEECH_VENDOR_KEY, modelKey: LOCAL_SPEECH_MODEL_KEY });
  if (!leg.ok) throw new Error(leg.reason === "requested-unavailable" ? leg.detail : desktopT("deconstruct.noTranscribeModel"));
  // 面板上只有一行宽：名字太长会把「还要多久」挤出去。
  const title = [...asset.title];
  const name = title.length > LONGEST_NAME ? `${title.slice(0, LONGEST_NAME).join("")}…` : asset.title;
  const job = { name, startedAt: Date.now(), expectedSeconds: seconds, stop: new AbortController(), forAssistant: false, consumers: new Set<symbol>() } as Job;
  job.done = transcribeVideo({
    projectId,
    videoUrl: urlOf(asset),
    sourceAssetId: asset.id,
    leg,
    send: async (file) => ({
      kind: "answered",
      reply: await runTranscription(
        { vendor: leg.vendorKey, request: { kind: "transcribe", prompt: "", extras: { projectId, nodeId: `listen:${key}`, modelKey: leg.modelKey, language: transcribeLanguage(), file } } },
        LOCAL_ONLY_ADMISSION, undefined,
        { onDetail: (detail, downloading) => { job.download = downloading ? detail : undefined; }, signal: job.stop.signal },
      ),
    }),
    // 不挂在某一次工具调用上：助手这一轮停了，听到一半的稿子还要；只有剪辑页那边不要了才真的停。关软件时引擎进程由它自己的主人收。
    signal: job.stop.signal,
  });
  inflight.add(job);
  const settle = (value: TranscribeVideoOutcome | Error) => {
    job.settled = value;
    inflight.delete(job);
    if (!(value instanceof Error) && (value.asset.status === "complete" || value.asset.status === "no_audio") && jobs.get(key) === job) jobs.delete(key);
  };
  job.done.then(settle, (error: unknown) => settle(error instanceof Error ? error : new Error(String(error))));
  jobs.set(key, job);
  return job;
}

export async function listenToProjectAsset(input: {
  projectId: string;
  sourceAssetId?: string;
  /** 剪辑页问的：时间轴上这一段放的是哪个文件。剪辑页等到听完为止；它的 signal 停了，引擎和下载跟着停。 */
  clipUrl?: string;
  /** 创作者已经点头下载识别文件。 */
  allowDownload?: boolean;
  signal?: AbortSignal;
  /** 给创作者看的那一行。 */
  onNote?: (text: string, downloading: boolean) => void;
  waitMs?: number;
}): Promise<ListenResult> {
  const enteredAt = Date.now();
  const unlessStopped = () => { if (input.clipUrl) input.signal?.throwIfAborted(); };
  unlessStopped();
  const asset = input.clipUrl ? assetOfClip(input.projectId, input.clipUrl) : resolveTargetMediaAsset(input.projectId, input.sourceAssetId);
  if (!asset) return { state: "failed", reason: desktopT("localSpeech.clipFileMissing") };
  const url = urlOf(asset);
  const fingerprint = computeSourceFingerprint(input.projectId, url, asset.data);
  const known = readCachedTranscriptAsset(input.projectId, [asset.id, url], fingerprint);
  if (known) return { state: "heard", segments: known.segments };
  const key = JSON.stringify([input.projectId, url, fingerprint]);
  let job = jobs.get(key);
  if (!job) {
    // 正在听的那份照常听完；停的只是再开一份。
    if (isFeaturePaused("listen")) return { state: "paused" };
    const tier = localSpeechTier(LOCAL_SPEECH_DEFAULT_TIER);
    const engine = localSpeechEngineForPlatform();
    if (!tier || !engine) return { state: "failed", reason: desktopT("localSpeech.unsupported-platform", { detail: `${process.platform}-${process.arch}` }) };
    if (!input.allowDownload && !isLocalSpeechModelCached(tier)) {
      const bytes = pendingLocalSpeechBytes(tier, engine);
      return { state: "needs_download", megabytes: Math.round(bytes / 1_000_000), minutes: Math.max(1, Math.round(bytes / ASSUMED_DOWNLOAD_BYTES_PER_SECOND / 60)) };
    }
    const downloadBytes = isLocalSpeechModelCached(tier) ? 0 : pendingLocalSpeechBytes(tier, engine);
    const seconds = await expectedSeconds(input.projectId, asset) + downloadBytes / ASSUMED_DOWNLOAD_BYTES_PER_SECOND;
    // 量时长那一下别人可能已经起了，剪辑页也可能已经按了「停」。
    unlessStopped();
    job = jobs.get(key) ?? start(input.projectId, asset, key, seconds);
  }
  if (!input.clipUrl) job.forAssistant = true;

  // 估的时间过了就不再报数：停在「约还要 5 秒」几分钟是在骗人。
  const secondsLeft = (current: Job) => Math.max(0, Math.round(current.expectedSeconds - (Date.now() - current.startedAt) / 1000));
  const running = job;
  const consumer = Symbol();
  running.consumers.add(consumer);
  const line = () => {
    const seconds = secondsLeft(running);
    return seconds > 0 ? desktopT("localSpeech.listening", { name: running.name, seconds }) : desktopT("localSpeech.listeningLonger", { name: running.name });
  };
  const note = () => input.onNote?.(running.download || line(), Boolean(running.download));
  note();
  const ticker = setInterval(note, NOTE_EVERY_MS);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    await Promise.race([
      job.done.catch(() => undefined),
      new Promise<void>((resolve) => {
        // 从进函数算起：量时长在忙机器上也要花几秒，不能叠在工具自己的时限上。
        if (!input.clipUrl) timer = setTimeout(resolve, Math.max(0, (input.waitMs ?? LISTEN_WAIT_MS) - (Date.now() - enteredAt)));
        onAbort = () => {
          running.consumers.delete(consumer);
          if (!running.consumers.size && !running.forAssistant && jobs.get(key) === running) {
            jobs.delete(key);
            running.stop.abort();
          }
          resolve();
        };
        if (input.signal?.aborted) onAbort();
        else input.signal?.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    running.consumers.delete(consumer);
    clearInterval(ticker);
    if (timer) clearTimeout(timer);
    if (onAbort) input.signal?.removeEventListener("abort", onAbort);
  }

  const settled = job.settled;
  if (!settled) return { state: "listening", secondsLeft: secondsLeft(job), ...(running.download ? { detail: running.download } : {}) };
  // 交出去一次就忘掉：听成的稿子已经在缓存里；没听成的下一次读重新听。
  if (jobs.get(key) === job) jobs.delete(key);
  if (settled instanceof Error) return { state: "failed", reason: settled.message };
  if (settled.asset.status === "failed" || settled.asset.status === "partial") return { state: "failed", reason: settled.asset.failureReason || settled.asset.status };
  if (settled.asset.sourceFingerprint !== computeSourceFingerprint(input.projectId, url, asset.data)) {
    return { state: "failed", reason: desktopT("localSpeech.clipFileMissing") };
  }
  return { state: "heard", segments: settled.asset.segments };
}
