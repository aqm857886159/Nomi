/**
 * Single Owner for video speech transcription, whisper execution, and read/search projections
 * (`transcribeVideo`, `transcribeProjectAsset`, `readTranscript`, `findTranscript`).
 *
 * Consolidates `extractAudioTrack` + whisper (local `whisper.cpp` / cloud `runTask`),
 * eliminating any duplicate ASR or frame-conversion pipeline in `deconstructVideo.ts` or agent tools.
 */
import { readCatalog } from "../catalog/catalogStore";
import { findExecutableModelForMode, findExecutableModelInMode } from "../catalog/executableModel";
import { desktopT, getDesktopLocale } from "../i18n";
import { firstString, isJsonRecord, trim } from "../jsonUtils";
import { logError } from "../logging/logger";
import { runTask } from "../runtime";
import { readVendorPreferenceSettings } from "../settings/vendorPreferenceSettings";
import { stoppableAdmission, TOKEN_ADMISSION, type TaskAdmission } from "../tasks/taskSpend";
import { extractAudioTrack } from "./extractAudioTrack";
import {
  DEFAULT_FIND_MAX_MATCHES,
  DEFAULT_READ_MAX_SEGMENTS,
  MAX_FIND_MATCHES_LIMIT,
  MAX_READ_SEGMENTS_LIMIT,
  TranscriptCancelledError,
  TranscriptServiceError,
  WORD_TIMES_MAX_SEGMENTS,
  clearMemoryTranscriptCache,
  computeSourceFingerprint,
  listProjectMediaAssets,
  matchAssetIdentityForUrl,
  persistCachedTranscriptAsset,
  projectTranscriptSegments,
  readCachedTranscriptAsset,
  resolveProjectTranscriptFps,
  resolveTargetMediaAsset,
  wordFrames,
  type ProjectMediaAsset,
  type ProjectedTranscriptSegment,
  type TranscriptAsset,
  type TranscriptSegment,
  type TranscriptStatus,
} from "./transcriptCache";

export { TranscriptServiceError, frameToSeconds, projectTranscriptSegments, secondsToFrame } from "./transcriptCache";

export type TranscribeLegResolution =
  | { ok: true; vendorKey: string; modelKey: string }
  | { ok: false; reason: "requested-unavailable"; requested: { vendorKey: string; modelKey: string }; detail: string }
  | { ok: false; reason: "none" };

export type TranscribeVideoRequest = {
  projectId: string;
  videoUrl: string;
  sourceAssetId?: string;
  leg: { vendorKey: string; modelKey: string; grantId: string; nodeId: string };
  admission: TaskAdmission;
  signal: AbortSignal;
  language?: string;
  forceRerun?: boolean;
  persistCache?: boolean;
  onDetail?: (detail: string) => void;
};

export type TranscribeVideoOutcome = {
  asset: TranscriptAsset;
  segments: ProjectedTranscriptSegment[];
  language: string;
  hasAudio: boolean;
  fromCache: boolean;
  cachedPath?: string;
  stopped?: boolean;
};

export type ReadTranscriptInput = {
  projectId: string;
  sourceAssetId?: string;
  fromFrame?: number;
  toFrame?: number;
  maxSegments?: number;
};

export type ReadTranscriptResult = {
  operation: "read_transcript";
  sourceAssetId: string;
  assetTitle: string;
  fps: number;
  status: TranscriptStatus;
  complete: boolean;
  hasAudio: boolean | null;
  language: string | null;
  totalSegments: number;
  returnedSegments: number;
  truncated: boolean;
  nextFromFrame?: number;
  segments: ProjectedTranscriptSegment[];
  failureReason?: string;
  note?: string;
};

export type FindTranscriptInput = {
  projectId: string;
  query: string;
  sourceAssetId?: string;
  maxMatches?: number;
};

type FindTranscriptMatch = {
  sourceAssetId: string;
  assetTitle: string;
  index: number;
  start: number;
  end: number;
  startFrame: number;
  endFrame: number;
  text: string;
};

export type FindTranscriptResult = {
  operation: "find_transcript";
  query: string;
  sourceAssetId?: string;
  fps: number;
  status: TranscriptStatus;
  complete: boolean;
  hasAudio: boolean | null;
  searchedAssets: number;
  untranscribedAssets: number;
  totalMatches: number;
  truncated: boolean;
  matches: FindTranscriptMatch[];
  hint?: string;
  failureReason?: string;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Derives default ASR language from active desktop locale. */
export function transcribeLanguage(): string {
  return getDesktopLocale() === "en" ? "en" : "zh";
}

/** Checks whether a transcribe model mapping uses a local engine (`localEngine`) rather than cloud API. */
function servesTranscribeLocally(model: { vendorKey: string; modelKey: string }): boolean {
  return readCatalog().mappings.some(
    (mapping) =>
      mapping.enabled &&
      mapping.taskKind === "transcribe" &&
      mapping.vendorKey === model.vendorKey &&
      (!mapping.modelKey || mapping.modelKey === model.modelKey) &&
      Boolean(mapping.create?.localEngine),
  );
}

/** Resolves the transcribe leg using the shared mode-capable catalog selector. */
export function resolveTranscribeLeg(requested?: { vendorKey: string; modelKey: string } | "cloud"): TranscribeLegResolution {
  if (requested && requested !== "cloud") {
    try {
      const { vendor, model } = findExecutableModelInMode(requested.vendorKey, requested.modelKey, "transcribe");
      return { ok: true, vendorKey: vendor.key, modelKey: model.modelKey };
    } catch (error) {
      return { ok: false, reason: "requested-unavailable", requested, detail: messageOf(error) };
    }
  }
  const resolved = findExecutableModelForMode("transcribe", {
    orderedVendorKeys: readVendorPreferenceSettings().orderedVendorKeys,
    ...(requested === "cloud" ? { accept: (model: { vendorKey: string; modelKey: string }) => !servesTranscribeLocally(model) } : {}),
  });
  return resolved ? { ok: true, vendorKey: resolved.vendor.key, modelKey: resolved.model.modelKey } : { ok: false, reason: "none" };
}

const inflightTranscriptions = new Map<string, Promise<TranscribeVideoOutcome>>();

export function resetTranscriptCacheForTests(): void {
  clearMemoryTranscriptCache();
  inflightTranscriptions.clear();
}

function normalizeWhisperSegments(raw: unknown): TranscriptSegment[] {
  if (!isJsonRecord(raw) || !Array.isArray(raw.segments)) return [];
  return raw.segments.flatMap((item) => {
    if (!isJsonRecord(item)) return [];
    const start = Number(item.start);
    const end = Number(item.end);
    const text = firstString(item.text);
    if (!Number.isFinite(start) || !text.trim()) return [];
    const words = Array.isArray(item.words) ? item.words.flatMap((word) => (isJsonRecord(word) && typeof word.text === "string"
      && Number.isFinite(word.start) && Number.isFinite(word.end) ? [{ start: word.start as number, end: word.end as number, text: word.text }] : [])) : [];
    return [{ start, end: Number.isFinite(end) ? end : start, text, ...(words.length ? { words } : {}) }];
  });
}

function buildAssetEnvelope(
  base: Pick<TranscriptAsset, "sourceAssetId" | "sourceUrl" | "sourceFingerprint" | "language"> & {
    vendorKey: string;
    modelKey: string;
    durationSeconds?: number;
  },
  extra: Pick<TranscriptAsset, "hasAudio" | "status" | "complete" | "segments" | "failureReason" | "failureKind">,
): TranscriptAsset {
  return {
    version: 1,
    sourceAssetId: base.sourceAssetId,
    sourceUrl: base.sourceUrl,
    sourceFingerprint: base.sourceFingerprint,
    language: base.language,
    vendorKey: base.vendorKey,
    modelKey: base.modelKey,
    ...(base.durationSeconds !== undefined ? { durationSeconds: base.durationSeconds } : {}),
    hasAudio: extra.hasAudio,
    status: extra.status,
    complete: extra.complete,
    segments: extra.segments,
    ...(extra.failureReason ? { failureReason: extra.failureReason } : {}),
    ...(extra.failureKind ? { failureKind: extra.failureKind } : {}),
    updatedAt: new Date().toISOString(),
  };
}

/** 这条片子的话之前听写过、存着的那份还对得上，就在 `cached` 里。拆解报价也问它：有了就不再买一次转写。 */
export function keptTranscript(projectId: string, videoUrl: string, wantedAssetId?: string) {
  const matchedAsset = matchAssetIdentityForUrl(projectId, videoUrl, wantedAssetId);
  const sourceAssetId = wantedAssetId || matchedAsset?.id || videoUrl;
  const sourceFingerprint = computeSourceFingerprint(projectId, videoUrl, matchedAsset?.data);
  return { sourceAssetId, sourceFingerprint, cached: readCachedTranscriptAsset(projectId, [sourceAssetId, videoUrl], sourceFingerprint) };
}

/**
 * Single Transcription Service Owner:
 * extractAudioTrack -> local/cloud whisper (`runTask({ kind: "transcribe" })`) -> normalized timed segments
 * -> `.nomi/cache/transcripts` persistence -> canonical fps projection.
 */
export async function transcribeVideo(request: TranscribeVideoRequest): Promise<TranscribeVideoOutcome> {
  const { projectId, videoUrl, leg, admission, signal, forceRerun = false, persistCache = true, onDetail } = request;
  const language = trim(request.language) || transcribeLanguage();
  const { sourceAssetId, sourceFingerprint, cached } = keptTranscript(projectId, videoUrl, request.sourceAssetId);
  const fps = resolveProjectTranscriptFps(projectId);

  if (!forceRerun) {
    if (cached) {
      return {
        asset: cached.asset,
        segments: projectTranscriptSegments(cached.asset.segments, fps),
        language: cached.asset.language,
        hasAudio: cached.asset.hasAudio,
        fromCache: true,
        cachedPath: cached.cachedPath,
      };
    }
  }

  // 一段素材不管谁先听（拆解、助手、字幕）只听一次：按素材和文件版本认，不按语言和档位认。
  const inflightKey = `${projectId}::${sourceAssetId}::${sourceFingerprint}`;
  if (!forceRerun) {
    const existing = inflightTranscriptions.get(inflightKey);
    if (existing) return existing;
  }

  const runPromise = (async (): Promise<TranscribeVideoOutcome> => {
    const base = { sourceAssetId, sourceUrl: videoUrl, sourceFingerprint, language, vendorKey: leg.vendorKey, modelKey: leg.modelKey };
    let track: Awaited<ReturnType<typeof extractAudioTrack>>;
    try {
      track = await extractAudioTrack({ videoUrl, projectId, ...(forceRerun ? { forceRerun: true } : {}) }, { signal });
    } catch (error) {
      if (signal.aborted) throw new TranscriptCancelledError();
      logError("tasks", "deconstruct.audio-track-failed", error, { projectId });
      const failedAsset = buildAssetEnvelope(base, { hasAudio: false, status: "failed", complete: false, segments: [], failureReason: messageOf(error) });
      return { asset: failedAsset, segments: [], language, hasAudio: false, fromCache: false };
    }

    if (!track.hasAudio || !track.url) {
      const noAudioAsset = buildAssetEnvelope({ ...base, durationSeconds: track.durationSeconds }, { hasAudio: false, status: "no_audio", complete: true, segments: [] });
      const cachedPath = persistCache ? persistCachedTranscriptAsset(projectId, noAudioAsset) : undefined;
      return { asset: noAudioAsset, segments: [], language, hasAudio: false, fromCache: false, cachedPath };
    }

    const { registerLocalSpeechProgressSink } = await import("../localSpeech/localSpeechProgressBus");
    const releaseSink = registerLocalSpeechProgressSink(leg.nodeId, (progress) => {
      if (progress.phase === "starting") {
        if (!progress.gpuAccelerated) onDetail?.(desktopT("localSpeech.noGpuNotice", { minutes: progress.estimatedMinutes }));
        return;
      }
      onDetail?.(
        progress.phase === "downloading"
          ? desktopT("localSpeech.progressDownload", { done: Math.round(progress.doneBytes / 1_000_000), total: Math.round(progress.totalBytes / 1_000_000) })
          : desktopT("localSpeech.progressChunk", { index: progress.chunkIndex + 1, count: progress.chunkCount, done: Math.round(progress.doneSeconds), total: Math.round(progress.totalSeconds) }),
      );
    });

    try {
      if (signal.aborted) throw new TranscriptCancelledError();
      const result = await runTask(
        {
          vendor: leg.vendorKey,
          request: {
            kind: "transcribe",
            prompt: "",
            extras: { projectId, file: track.url, language, modelKey: leg.modelKey, grantId: leg.grantId, nodeId: leg.nodeId },
          },
        },
        admission,
      );
      const raw = (result as { raw?: unknown }).raw;
      const segments = normalizeWhisperSegments(raw);
      const detectedLang = isJsonRecord(raw) ? firstString(raw.language) || language : language;

      if (!segments.length && isJsonRecord(raw) && firstString(raw.text).trim()) {
        const partialAsset = buildAssetEnvelope(
          { ...base, language: detectedLang, durationSeconds: track.durationSeconds },
          { hasAudio: true, status: "partial", complete: false, segments: [], failureReason: desktopT("deconstruct.transcriptUntimed", { model: leg.modelKey }) },
        );
        return { asset: partialAsset, segments: [], language: detectedLang, hasAudio: true, fromCache: false };
      }

      const completeAsset = buildAssetEnvelope(
        { ...base, language: detectedLang, durationSeconds: track.durationSeconds },
        { hasAudio: true, status: "complete", complete: true, segments },
      );
      const cachedPath = persistCache ? persistCachedTranscriptAsset(projectId, completeAsset) : undefined;
      return { asset: completeAsset, segments: projectTranscriptSegments(segments, fps), language: detectedLang, hasAudio: true, fromCache: false, cachedPath };
    } catch (error) {
      if (signal.aborted) throw new TranscriptCancelledError();
      // 「听完了，没人说话」是一个结论，不是失败：落进缓存，下次读直接给，不重听。
      if (isLocalSpeechSilence(error)) {
        const silent = buildAssetEnvelope({ ...base, durationSeconds: track.durationSeconds }, { hasAudio: true, status: "complete", complete: true, segments: [] });
        const cachedPath = persistCache ? persistCachedTranscriptAsset(projectId, silent) : undefined;
        return { asset: silent, segments: [], language, hasAudio: true, fromCache: false, cachedPath };
      }
      logError("tasks", "deconstruct.transcribe-failed", error, { projectId });
      const failureKind = error instanceof Error && error.name === "LocalSpeechError" ? ("local-speech" as const) : undefined;
      const failedAsset = buildAssetEnvelope(
        { ...base, durationSeconds: track.durationSeconds },
        { hasAudio: true, status: "failed", complete: false, segments: [], failureReason: messageOf(error), ...(failureKind ? { failureKind } : {}) },
      );
      return { asset: failedAsset, segments: [], language, hasAudio: true, fromCache: false };
    } finally {
      releaseSink();
    }
  })();

  if (!forceRerun) inflightTranscriptions.set(inflightKey, runPromise);
  try {
    return await runPromise;
  } finally {
    if (inflightTranscriptions.get(inflightKey) === runPromise) inflightTranscriptions.delete(inflightKey);
  }
}

export type TranscribeProjectAssetOptions = {
  projectId: string;
  sourceAssetId?: string;
  transcribe?: { vendorKey: string; modelKey: string } | "cloud";
  language?: string;
  forceRerun?: boolean;
  signal: AbortSignal;
  authorizeSpend: (plan: {
    projectId: string;
    sourceAssetId: string;
    leg: { vendorKey: string; modelKey: string };
    parameters: { language: string };
  }) => Promise<{ grantId: string; nodeId: string } | null>;
  onDetail?: (detail: string) => void;
};

/** On-demand transcription path for a project asset (checks valid cache before requesting spend confirmation). */
export async function transcribeProjectAsset(options: TranscribeProjectAssetOptions): Promise<TranscribeVideoOutcome> {
  const asset = resolveTargetMediaAsset(options.projectId, options.sourceAssetId);
  const videoUrl = asset.url || (asset.absolutePath ? `file://${asset.absolutePath}` : "");
  if (!videoUrl) {
    throw new TranscriptServiceError("asset_not_found", `Asset "${asset.id}" has no resolvable video/audio URL.`);
  }
  const sourceFingerprint = computeSourceFingerprint(options.projectId, videoUrl, asset.data);
  const fps = resolveProjectTranscriptFps(options.projectId);

  if (!options.forceRerun) {
    const cached = readCachedTranscriptAsset(options.projectId, [asset.id, videoUrl], sourceFingerprint);
    if (cached) {
      return {
        asset: cached.asset,
        segments: projectTranscriptSegments(cached.asset.segments, fps),
        language: cached.asset.language,
        hasAudio: cached.asset.hasAudio,
        fromCache: true,
        cachedPath: cached.cachedPath,
      };
    }
  }

  const legResolution = resolveTranscribeLeg(options.transcribe);
  if (!legResolution.ok) {
    throw new TranscriptServiceError(
      "transcribe_unavailable",
      legResolution.reason === "requested-unavailable" ? legResolution.detail : desktopT("deconstruct.noTranscribeModel"),
    );
  }

  const language = trim(options.language) || transcribeLanguage();
  if (options.signal.aborted) throw new TranscriptCancelledError();

  const auth = await options.authorizeSpend({
    projectId: options.projectId,
    sourceAssetId: asset.id,
    leg: { vendorKey: legResolution.vendorKey, modelKey: legResolution.modelKey },
    parameters: { language },
  });
  if (options.signal.aborted) throw new TranscriptCancelledError();
  if (!auth?.grantId) {
    throw new TranscriptServiceError("transcribe_unavailable", desktopT("deconstruct.spendDeclined"));
  }

  const admission = stoppableAdmission(options.signal, TOKEN_ADMISSION);
  return transcribeVideo({
    projectId: options.projectId,
    videoUrl,
    sourceAssetId: asset.id,
    leg: { vendorKey: legResolution.vendorKey, modelKey: legResolution.modelKey, grantId: auth.grantId, nodeId: auth.nodeId },
    admission,
    signal: options.signal,
    language,
    forceRerun: options.forceRerun,
    onDetail: options.onDetail,
  });
}

function isLocalSpeechSilence(error: unknown): boolean {
  return error instanceof Error && error.name === "LocalSpeechError" && (error as { reason?: string }).reason === "empty-result";
}

/** Read-only, range-sliced & paginated view of a project video/audio transcript. */
export function readTranscript(input: ReadTranscriptInput): ReadTranscriptResult {
  const { projectId, sourceAssetId, fromFrame, toFrame } = input;
  if (fromFrame !== undefined && (!Number.isInteger(fromFrame) || fromFrame < 0)) {
    throw new TranscriptServiceError("invalid_range", "fromFrame must be a non-negative integer.");
  }
  if (toFrame !== undefined && (!Number.isInteger(toFrame) || toFrame <= 0)) {
    throw new TranscriptServiceError("invalid_range", "toFrame must be a positive integer.");
  }
  if (fromFrame !== undefined && toFrame !== undefined && toFrame <= fromFrame) {
    throw new TranscriptServiceError("invalid_range", "toFrame must be strictly greater than fromFrame.");
  }

  const maxSegments = Math.min(MAX_READ_SEGMENTS_LIMIT, Math.max(1, Math.floor(input.maxSegments ?? DEFAULT_READ_MAX_SEGMENTS)));
  const target = resolveTargetMediaAsset(projectId, sourceAssetId);
  const fps = resolveProjectTranscriptFps(projectId);
  const fingerprint = computeSourceFingerprint(projectId, target.url, target.data);
  const cached = readCachedTranscriptAsset(projectId, [target.id, target.url], fingerprint);

  if (!cached) {
    return {
      operation: "read_transcript",
      sourceAssetId: target.id,
      assetTitle: target.title,
      fps,
      status: "untranscribed",
      complete: false,
      hasAudio: null,
      language: null,
      totalSegments: 0,
      returnedSegments: 0,
      truncated: false,
      segments: [],
      note: "Not listened to yet. Do not claim there is no speech.",
    };
  }

  const asset = cached.asset;
  if (!asset.hasAudio || asset.status === "no_audio") {
    return {
      operation: "read_transcript",
      sourceAssetId: target.id,
      assetTitle: target.title,
      fps,
      status: "no_audio",
      complete: true,
      hasAudio: false,
      language: asset.language,
      totalSegments: 0,
      returnedSegments: 0,
      truncated: false,
      segments: [],
      note: "Source media has no audio track.",
    };
  }

  if (asset.status !== "complete") {
    return {
      operation: "read_transcript",
      sourceAssetId: target.id,
      assetTitle: target.title,
      fps,
      status: asset.status,
      complete: false,
      hasAudio: asset.hasAudio,
      language: asset.language,
      totalSegments: 0,
      returnedSegments: 0,
      truncated: false,
      segments: [],
      ...(asset.failureReason ? { failureReason: asset.failureReason } : {}),
    };
  }

  const projected = projectTranscriptSegments(asset.segments, fps);
  const filtered = projected.filter((segment) => {
    if (fromFrame !== undefined && segment.endFrame <= fromFrame && !(segment.endFrame === segment.startFrame && segment.startFrame >= fromFrame)) {
      return false;
    }
    if (toFrame !== undefined && segment.startFrame >= toFrame) return false;
    return true;
  });

  const truncated = filtered.length > maxSegments;
  const page = truncated ? filtered.slice(0, maxSegments) : filtered;
  const showWords = page.length <= WORD_TIMES_MAX_SEGMENTS;
  const segments = page.map((segment) => {
    const words = showWords ? wordFrames(asset.segments[segment.index], fps) : undefined;
    return words ? { ...segment, words } : segment;
  });
  const nextFromFrame =
    truncated && filtered[maxSegments] ? Math.max(filtered[maxSegments].startFrame, (fromFrame ?? -1) + 1) : undefined;

  return {
    operation: "read_transcript",
    sourceAssetId: target.id,
    assetTitle: target.title,
    fps,
    status: "complete",
    complete: true,
    hasAudio: true,
    language: asset.language,
    totalSegments: projected.length,
    returnedSegments: segments.length,
    truncated,
    ...(nextFromFrame !== undefined ? { nextFromFrame } : {}),
    segments,
    ...(projected.length === 0 ? { note: "Listened to the whole file: nobody speaks." } : {}),
    ...(!showWords && asset.segments.some((segment) => segment.words) ? { note: `Read ${WORD_TIMES_MAX_SEGMENTS} segments or fewer to get word times.` } : {}),
  };
}

function normalizeSearchText(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

/** Time-coordinate speech search across a specific asset or all cached project video/audio assets. */
export function findTranscript(input: FindTranscriptInput): FindTranscriptResult {
  const query = trim(input.query);
  if (!query) throw new TranscriptServiceError("invalid_query", "Search query must be a non-empty string.");

  const maxMatches = Math.min(MAX_FIND_MATCHES_LIMIT, Math.max(1, Math.floor(input.maxMatches ?? DEFAULT_FIND_MAX_MATCHES)));
  const fps = resolveProjectTranscriptFps(input.projectId);
  const targets: ProjectMediaAsset[] = input.sourceAssetId
    ? [resolveTargetMediaAsset(input.projectId, input.sourceAssetId)]
    : listProjectMediaAssets(input.projectId).filter((asset) => asset.mediaKind === "video" || asset.mediaKind === "audio");

  if (targets.length === 0) {
    throw new TranscriptServiceError("asset_not_found", `No video or audio assets exist in project "${input.projectId}".`);
  }

  const needle = normalizeSearchText(query);
  const allMatches: FindTranscriptMatch[] = [];
  let cachedCount = 0;
  let untranscribedCount = 0;
  let audioCount = 0;
  let noAudioCount = 0;

  for (const target of targets) {
    const fingerprint = computeSourceFingerprint(input.projectId, target.url, target.data);
    const cached = readCachedTranscriptAsset(input.projectId, [target.id, target.url], fingerprint);
    if (!cached) {
      untranscribedCount += 1;
      continue;
    }
    cachedCount += 1;
    const asset = cached.asset;
    if (!asset.hasAudio || asset.status === "no_audio") {
      noAudioCount += 1;
      continue;
    }
    if (asset.status !== "complete") continue;
    audioCount += 1;
    for (const seg of projectTranscriptSegments(asset.segments, fps)) {
      if (normalizeSearchText(seg.text).includes(needle)) {
        allMatches.push({
          sourceAssetId: target.id,
          assetTitle: target.title,
          index: seg.index,
          start: seg.start,
          end: seg.end,
          startFrame: seg.startFrame,
          endFrame: seg.endFrame,
          text: seg.text,
        });
      }
    }
  }

  const status: TranscriptStatus =
    cachedCount === 0
      ? "untranscribed"
      : noAudioCount === cachedCount && untranscribedCount === 0
        ? "no_audio"
        : untranscribedCount > 0
          ? "partial"
          : "complete";
  const complete = status === "complete" || status === "no_audio";
  const hasAudio: boolean | null =
    cachedCount === 0 ? null : status === "no_audio" ? false : audioCount > 0 ? true : untranscribedCount > 0 ? null : false;

  const truncated = allMatches.length > maxMatches;
  const matches = truncated ? allMatches.slice(0, maxMatches) : allMatches;
  const hints: string[] = [];
  if (truncated) hints.push(`Showing first ${maxMatches} of ${allMatches.length} matches; narrow query or pass sourceAssetId.`);
  if (untranscribedCount > 0) hints.push(`${untranscribedCount} asset(s) not listened to yet and were skipped; read_transcript listens to one.`);

  return {
    operation: "find_transcript",
    query,
    ...(input.sourceAssetId ? { sourceAssetId: input.sourceAssetId } : {}),
    fps,
    status,
    complete,
    hasAudio,
    searchedAssets: targets.length,
    untranscribedAssets: untranscribedCount,
    totalMatches: allMatches.length,
    truncated,
    matches,
    ...(hints.length > 0 ? { hint: hints.join(" ") } : {}),
  };
}
