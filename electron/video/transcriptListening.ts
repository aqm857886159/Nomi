/**
 * 「没听过就自己去听」：助手读稿、剪辑页「自动字幕」发现这份素材还没听过，都在这里起一次本机听写。
 *
 * 听写本身、缓存、「一段素材只听一次」都归 `understanding.transcribeVideo`；这里只管三件那边不知道的事：
 * 本机识别文件还没下载时先问（不问不下）、听得久时先回「在听、约还要多久」而不让工具干等、
 * 和给创作者看的那一行进度。走的是本机免费那一档——价目主人把它认作本机跑，不铸令牌、不弹花钱卡。
 */
import { probeMediaMetadata } from "../export/mediaProbe";
import { absolutePathFromLocalAssetUrl } from "../assets/localAssetFile";
import { desktopT } from "../i18n";
import { isLocalSpeechModelCached, pendingLocalSpeechBytes } from "../localSpeech/localSpeechInstall";
import { LOCAL_SPEECH_MODEL_KEY, LOCAL_SPEECH_VENDOR_KEY } from "../catalog/localSpeech";
import { LOCAL_SPEECH_DEFAULT_TIER, localSpeechEngineForPlatform, localSpeechTier } from "../shared/localSpeech/localSpeechAssets";
import type { ListenResult } from "../shared/localSpeech/listenResult";
import { TOKEN_ADMISSION } from "../tasks/taskSpend";
import { assetOfClip, computeSourceFingerprint, readCachedTranscriptAsset, resolveTargetMediaAsset, type ProjectMediaAsset } from "./transcriptCache";
import { resolveTranscribeLeg, transcribeVideo, type TranscribeVideoOutcome } from "./understanding";

/** 一次工具调用最多陪着等多久；超过就回「在听」，听写自己接着跑。 */
export const LISTEN_WAIT_MS = 25_000;
const NOTE_EVERY_MS = 2_000;
const LONGEST_NAME = 12;
/** 「约多久」的下载网速假设（字节/秒），只用来给创作者一个量级。 */
const ASSUMED_DOWNLOAD_BYTES_PER_SECOND = 5_000_000;

type Asker = "assistant" | "captions";
type Job = { name: string; done: Promise<TranscribeVideoOutcome>; startedAt: number; expectedSeconds: number; downloading: boolean; detail?: string; settled?: TranscribeVideoOutcome | Error; stop: AbortController; askers: Set<Asker> };

/** 按项目和素材的地址认：剪辑页反复来问同一段时，不用每次把整个素材库翻一遍。 */
const jobs = new Map<string, Job>();
const urlOf = (asset: ProjectMediaAsset) => asset.url || `file://${asset.absolutePath}`;

export function resetTranscriptListeningForTests(): void {
  jobs.clear();
}

async function expectedSeconds(projectId: string, asset: ProjectMediaAsset): Promise<number> {
  const tier = localSpeechTier(LOCAL_SPEECH_DEFAULT_TIER);
  const file = asset.absolutePath || absolutePathFromLocalAssetUrl(asset.url, projectId);
  if (!tier || !file) return 30;
  const meta = await probeMediaMetadata(file).catch(() => null);
  const factor = localSpeechEngineForPlatform()?.gpuAccelerated ? tier.measuredRealtimeFactor : tier.measuredCpuRealtimeFactor;
  // 冷启读权重约十秒。
  return 10 + (meta?.durationSeconds ?? 0) / factor;
}

function start(projectId: string, asset: ProjectMediaAsset, key: string, seconds: number, downloading: boolean): Job {
  const leg = resolveTranscribeLeg({ vendorKey: LOCAL_SPEECH_VENDOR_KEY, modelKey: LOCAL_SPEECH_MODEL_KEY });
  if (!leg.ok) throw new Error(leg.reason === "requested-unavailable" ? leg.detail : desktopT("deconstruct.noTranscribeModel"));
  // 面板上只有一行宽：名字太长会把「还要多久」挤出去。
  const title = [...asset.title];
  const name = title.length > LONGEST_NAME ? `${title.slice(0, LONGEST_NAME).join("")}…` : asset.title;
  const job = { name, startedAt: Date.now(), expectedSeconds: seconds, downloading, stop: new AbortController(), askers: new Set<Asker>() } as Job;
  job.done = transcribeVideo({
    projectId,
    videoUrl: urlOf(asset),
    sourceAssetId: asset.id,
    leg: { vendorKey: leg.vendorKey, modelKey: leg.modelKey, grantId: "", nodeId: `listen:${key}` },
    admission: TOKEN_ADMISSION,
    // 不挂在某一次工具调用上：助手这一轮停了，听到一半的稿子还要；只有剪辑页那个「停」会真的停。关软件时引擎进程由它自己的主人收。
    signal: job.stop.signal,
    onDetail: (detail) => { job.detail = detail; },
  });
  job.done.then((outcome) => { job.settled = outcome; }, (error: unknown) => { job.settled = error instanceof Error ? error : new Error(String(error)); });
  jobs.set(key, job);
  return job;
}

/** 剪辑页按了「停」：真的停下引擎和下载。助手也在等同一份时只撤自己这一边。 */
export function stopListeningForCaptions(projectId: string): void {
  for (const [key, job] of jobs) {
    if (!key.startsWith(`${projectId}::`) || !job.askers.delete("captions") || job.askers.size > 0) continue;
    job.stop.abort();
    jobs.delete(key);
  }
}

export async function listenToProjectAsset(input: {
  projectId: string;
  sourceAssetId?: string;
  /** 剪辑页问的：时间轴上这一段放的是哪个文件。 */
  clipUrl?: string;
  /** 创作者已经点头下载识别文件。 */
  allowDownload?: boolean;
  signal?: AbortSignal;
  /** 给创作者看的那一行。 */
  onNote?: (text: string) => void;
  waitMs?: number;
}): Promise<ListenResult> {
  const enteredAt = Date.now();
  let key = `${input.projectId}::${input.clipUrl ?? ""}`;
  let job = jobs.get(key);
  if (!job) {
    const asset = input.clipUrl ? assetOfClip(input.projectId, input.clipUrl) : resolveTargetMediaAsset(input.projectId, input.sourceAssetId);
    key = `${input.projectId}::${urlOf(asset)}`;
    const known = readCachedTranscriptAsset(input.projectId, [asset.id, urlOf(asset)], computeSourceFingerprint(input.projectId, urlOf(asset), asset.data));
    if (known) return { state: "heard", segments: known.asset.segments };
    job = jobs.get(key);
    if (!job) {
      const tier = localSpeechTier(LOCAL_SPEECH_DEFAULT_TIER);
      const engine = localSpeechEngineForPlatform();
      if (!tier || !engine) return { state: "failed", reason: desktopT("localSpeech.unsupported-platform", { detail: `${process.platform}-${process.arch}` }) };
      if (!input.allowDownload && !isLocalSpeechModelCached(tier)) {
        const bytes = pendingLocalSpeechBytes(tier, engine);
        return { state: "needs_download", megabytes: Math.round(bytes / 1_000_000), minutes: Math.max(1, Math.round(bytes / ASSUMED_DOWNLOAD_BYTES_PER_SECOND / 60)) };
      }
      const downloadBytes = isLocalSpeechModelCached(tier) ? 0 : pendingLocalSpeechBytes(tier, engine);
      const seconds = await expectedSeconds(input.projectId, asset) + downloadBytes / ASSUMED_DOWNLOAD_BYTES_PER_SECOND;
      // 量时长那一下别人可能已经起了。
      job = jobs.get(key) ?? start(input.projectId, asset, key, seconds, downloadBytes > 0);
    }
  }
  job.askers.add(input.clipUrl ? "captions" : "assistant");

  // 估的时间过了就不再报数：停在「约还要 5 秒」几分钟是在骗人。
  const secondsLeft = (current: Job) => Math.max(0, Math.round(current.expectedSeconds - (Date.now() - current.startedAt) / 1000));
  const running = job;
  const downloadLine = () => (running.downloading ? running.detail : undefined);
  const line = () => {
    const seconds = secondsLeft(running);
    return seconds > 0 ? desktopT("localSpeech.listening", { name: running.name, seconds }) : desktopT("localSpeech.listeningLonger", { name: running.name });
  };
  const note = () => input.onNote?.(downloadLine() || line());
  note();
  const ticker = setInterval(note, NOTE_EVERY_MS);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    await Promise.race([
      job.done.catch(() => undefined),
      new Promise<void>((resolve) => {
        // 从进函数算起：量时长在忙机器上也要花几秒，不能叠在工具自己的时限上。
        timer = setTimeout(resolve, Math.max(0, (input.waitMs ?? LISTEN_WAIT_MS) - (Date.now() - enteredAt)));
        onAbort = () => resolve();
        input.signal?.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    clearInterval(ticker);
    if (timer) clearTimeout(timer);
    if (onAbort) input.signal?.removeEventListener("abort", onAbort);
  }

  const settled = job.settled;
  if (!settled) return { state: "listening", secondsLeft: secondsLeft(job), ...(downloadLine() ? { detail: downloadLine() } : {}) };
  // 交出去一次就忘掉：听成的稿子已经在缓存里；没听成的下一次读重新听。
  if (jobs.get(key) === job) jobs.delete(key);
  if (settled instanceof Error) return { state: "failed", reason: settled.message };
  if (settled.asset.status === "failed" || settled.asset.status === "partial") return { state: "failed", reason: settled.asset.failureReason || settled.asset.status };
  return { state: "heard", segments: settled.asset.segments };
}
