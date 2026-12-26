/**
 * Transcript cache persistence, source fingerprinting, target resolution, and canonical frame math.
 * Owned alongside `electron/video/understanding.ts` as the single source of truth for transcript projection.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fileVersionFingerprint } from "../assets/projectCacheFile";
import { absolutePathFromLocalAssetUrl } from "../assets/localAssetFile";
import { iterateProjectAssets } from "../assets/assetReferenceIdentity";
import { listProjectAssets } from "../assets/projectAssetStore";
import { LOCAL_SPEECH_VENDOR_KEY } from "../catalog/localSpeech";
import { writeJsonFileAtomic } from "../jsonFile";
import { firstString, isJsonRecord } from "../jsonUtils";
import { projectDirById, readProject } from "../projects/repository";
import type { TranscriptStatus } from "../shared/agentCapabilities/transcriptRead";
import type { TranscriptErrorCode } from "../shared/observability/errorTaxonomyDomains";
import type { TranscriptSegment } from "./shotTimeline";

export type { TranscriptStatus } from "../shared/agentCapabilities/transcriptRead";
export type { TranscriptErrorCode } from "../shared/observability/errorTaxonomyDomains";
export type { TranscriptSegment } from "./shotTimeline";

const DEFAULT_TRANSCRIPT_FPS = 30;
export const DEFAULT_READ_MAX_SEGMENTS = 200;
export const MAX_READ_SEGMENTS_LIMIT = 500;
/** 一次读到的句子不超过这么多，才把每个词的时间一起给助手（一小时的稿子全给，光时间就占掉几万字）。 */
export const WORD_TIMES_MAX_SEGMENTS = 40;
export const DEFAULT_FIND_MAX_MATCHES = 20;
export const MAX_FIND_MATCHES_LIMIT = 50;

export interface ProjectedTranscriptSegment extends Omit<TranscriptSegment, "words"> {
  words?: string;
  index: number;
  startFrame: number;
  endFrame: number;
}

export interface TranscriptAsset {
  version: 1;
  sourceAssetId: string;
  sourceUrl: string;
  sourceFingerprint: string;
  language: string;
  hasAudio: boolean;
  status: Exclude<TranscriptStatus, "untranscribed">;
  complete: boolean;
  segments: TranscriptSegment[];
  durationSeconds?: number;
  vendorKey?: string;
  modelKey?: string;
  failureReason?: string;
  failureKind?: "local-speech";
  updatedAt: string;
}

export class TranscriptServiceError extends Error {
  readonly code: TranscriptErrorCode;

  constructor(code: TranscriptErrorCode, message: string) {
    super(message);
    this.name = "TranscriptServiceError";
    this.code = code;
  }
}

export class TranscriptCancelledError extends Error {
  readonly code = "cancelled" as const;

  constructor(message = "Transcription was cancelled.") {
    super(message);
    this.name = "TranscriptCancelledError";
  }
}

export type ProjectMediaAsset = {
  id: string;
  title: string;
  url: string;
  absolutePath?: string;
  mediaKind: "video" | "audio" | "image" | "other";
  data: Record<string, unknown>;
};

function roundSeconds(seconds: number): number {
  return Math.round(seconds * 1000) / 1000;
}

/** Canonical fps normalization shared across transcript projection and range queries. */
function normalizeTranscriptFps(fps?: number): number {
  return typeof fps === "number" && Number.isFinite(fps) && fps > 0 ? fps : DEFAULT_TRANSCRIPT_FPS;
}

/** Canonical seconds -> frame conversion (matches Nomi timeline integer-frame grid). */
export function secondsToFrame(seconds: number, fps = DEFAULT_TRANSCRIPT_FPS): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.max(0, Math.round(seconds * normalizeTranscriptFps(fps)));
}

/** Canonical frame -> seconds conversion. */
export function frameToSeconds(frame: number, fps = DEFAULT_TRANSCRIPT_FPS): number {
  if (!Number.isFinite(frame) || frame <= 0) return 0;
  return frame / normalizeTranscriptFps(fps);
}

/** Projects raw timed whisper segments onto the canonical project frame grid. */
export function projectTranscriptSegments(
  segments: readonly TranscriptSegment[],
  fps = DEFAULT_TRANSCRIPT_FPS,
): ProjectedTranscriptSegment[] {
  const safeFps = normalizeTranscriptFps(fps);
  return segments.map((segment, index) => {
    const startFrame = secondsToFrame(segment.start, safeFps);
    const endFrame = Math.max(startFrame, secondsToFrame(segment.end, safeFps));
    return {
      index,
      start: roundSeconds(segment.start),
      end: roundSeconds(Math.max(segment.start, segment.end)),
      startFrame,
      endFrame,
      text: segment.text,
    };
  });
}

/** 一句里每个词落在哪几帧，写成 `词@起帧-止帧`。旧稿没有词，回 undefined。 */
export function wordFrames(segment: TranscriptSegment, fps: number): string | undefined {
  return segment.words?.map((word) => `${word.text}@${secondsToFrame(word.start, fps)}-${secondsToFrame(word.end, fps)}`).join(" ");
}

export function resolveProjectTranscriptFps(projectId: string): number {
  try {
    const project = readProject(projectId);
    const payload = isJsonRecord(project?.payload) ? project.payload : null;
    const timeline = payload && isJsonRecord(payload.timeline) ? payload.timeline : null;
    return normalizeTranscriptFps(Number(timeline?.fps));
  } catch {
    return DEFAULT_TRANSCRIPT_FPS;
  }
}

function inferAssetMediaKind(data: Record<string, unknown>): ProjectMediaAsset["mediaKind"] {
  const kind = firstString(data.kind).toLowerCase();
  if (kind === "video" || kind === "audio" || kind === "image") return kind;
  const contentType = firstString(data.contentType).toLowerCase();
  if (contentType.startsWith("video/")) return "video";
  if (contentType.startsWith("audio/")) return "audio";
  if (contentType.startsWith("image/")) return "image";
  return "other";
}

export function listProjectMediaAssets(projectId: string): ProjectMediaAsset[] {
  const items = iterateProjectAssets((cursor) => listProjectAssets({ projectId, cursor, limit: 500 }));
  return [...items].map((item) => ({
    id: item.id,
    title: item.name || item.id,
    url: firstString(item.data.url),
    ...(firstString(item.data.absolutePath) ? { absolutePath: firstString(item.data.absolutePath) } : {}),
    mediaKind: inferAssetMediaKind(item.data),
    data: item.data,
  }));
}

/** 片段上写的可能还是网页链接：素材旁边记着它原来的链接，两种写法都认；同一条链接存过几份，用最新的（素材按新到旧排，后写的赢）。 */
const assetsByUrl = (assets: readonly ProjectMediaAsset[]) =>
  new Map([...assets].reverse().flatMap((asset) => [asset.url, firstString(asset.data.originalUrl)].filter(Boolean).map((url) => [url, asset] as const)));

/** 时间轴上这一段放的是哪份素材。 */
export function assetOfClip(projectId: string, clipUrl: string): ProjectMediaAsset {
  const asset = assetsByUrl(listProjectMediaAssets(projectId)).get(clipUrl);
  if (!asset) throw new TranscriptServiceError("asset_not_found", `No project media is stored for "${clipUrl.slice(0, 120)}".`);
  return asset;
}

function timelineReferencedAssetIds(projectId: string, assets: readonly ProjectMediaAsset[]): Set<string> {
  const project = readProject(projectId);
  const payload = isJsonRecord(project?.payload) ? project.payload : null;
  const timeline = payload && isJsonRecord(payload.timeline) ? payload.timeline : null;
  const tracks = Array.isArray(timeline?.tracks) ? timeline.tracks : [];
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const byUrl = assetsByUrl(assets);
  const matched = new Set<string>();
  for (const track of tracks) {
    if (!isJsonRecord(track) || !Array.isArray(track.clips)) continue;
    for (const clip of track.clips) {
      if (!isJsonRecord(clip)) continue;
      const clipAssetId = firstString(clip.assetId);
      if (clipAssetId && byId.has(clipAssetId)) {
        matched.add(clipAssetId);
        continue;
      }
      const clipUrl = firstString(clip.url, clip.sourceUrl, clip.mediaUrl);
      const urlMatch = clipUrl ? byUrl.get(clipUrl) : undefined;
      if (urlMatch) matched.add(urlMatch.id);
    }
  }
  return matched;
}

export function resolveTargetMediaAsset(projectId: string, sourceAssetId?: string): ProjectMediaAsset {
  const assets = listProjectMediaAssets(projectId);
  if (sourceAssetId) {
    const found = assets.find((asset) => asset.id === sourceAssetId);
    if (!found) {
      throw new TranscriptServiceError("asset_not_found", `Asset "${sourceAssetId}" was not found in project "${projectId}".`);
    }
    if (found.mediaKind !== "video" && found.mediaKind !== "audio") {
      throw new TranscriptServiceError(
        "unsupported_media",
        `Asset "${sourceAssetId}" (${found.mediaKind}) does not support audio transcription.`,
      );
    }
    return found;
  }

  const avAssets = assets.filter((asset) => asset.mediaKind === "video" || asset.mediaKind === "audio");
  if (avAssets.length === 0) {
    throw new TranscriptServiceError("asset_not_found", `No video or audio assets exist in project "${projectId}".`);
  }
  const videos = avAssets.filter((asset) => asset.mediaKind === "video");
  if (videos.length === 1) return videos[0];
  if (videos.length === 0 && avAssets.length === 1) return avAssets[0];

  const candidates = videos.length > 0 ? videos : avAssets;
  const onTimeline = timelineReferencedAssetIds(projectId, candidates);
  if (onTimeline.size === 1) {
    const onlyId = [...onTimeline][0];
    const timelineMatch = candidates.find((asset) => asset.id === onlyId);
    if (timelineMatch) return timelineMatch;
  }

  const list = candidates.slice(0, 8).map((asset) => `${asset.id} (${asset.title})`).join(", ");
  throw new TranscriptServiceError(
    "ambiguous_asset",
    `Multiple video/audio assets exist in project "${projectId}". Specify sourceAssetId: ${list}.`,
  );
}

export function matchAssetIdentityForUrl(
  projectId: string,
  videoUrl: string,
  explicitSourceAssetId?: string,
): ProjectMediaAsset | null {
  try {
    const assets = listProjectMediaAssets(projectId);
    return explicitSourceAssetId
      ? assets.find((asset) => asset.id === explicitSourceAssetId) ?? null
      : assets.find((asset) => asset.url === videoUrl) ?? null;
  } catch {
    return null;
  }
}

/**
 * Computes a source identity fingerprint so any change to the underlying file (hash, byte length, or mtimeNs)
 * invalidates stale cached transcripts immediately.
 */
export function computeSourceFingerprint(
  projectId: string,
  videoUrl: string,
  assetData?: Record<string, unknown>,
): string {
  const recordedHash = firstString(assetData?.sha256, assetData?.contentHash);
  if (recordedHash) return `hash:${recordedHash}`;

  const directPath = firstString(assetData?.absolutePath);
  const candidates: string[] = [];
  if (directPath) candidates.push(directPath);
  if (videoUrl) {
    const localAssetPath = absolutePathFromLocalAssetUrl(videoUrl, projectId);
    if (localAssetPath && !candidates.includes(localAssetPath)) {
      candidates.push(localAssetPath);
    } else if (videoUrl.startsWith("file://")) {
      try {
        const fsPath = fileURLToPath(videoUrl);
        if (fsPath && !candidates.includes(fsPath)) candidates.push(fsPath);
      } catch {
        // Invalid file:// URL.
      }
    } else if (path.isAbsolute(videoUrl) && !candidates.includes(videoUrl)) {
      candidates.push(videoUrl);
    }
  }
  for (const localPath of candidates) {
    try {
      return fileVersionFingerprint(fs.statSync(localPath, { bigint: true }), localPath);
    } catch {
      // Try next candidate or fall back to URL identity.
    }
  }
  return `url:${videoUrl}`;
}

/** 听完了、能直接用的稿子。本机的旧稿一个词的时间都没有，那一版每句话的时间也不准：当没听过，重听一次。 */
const isUsable = ({ status, vendorKey, segments }: TranscriptAsset) => (status === "complete" || status === "no_audio")
  && !(vendorKey === LOCAL_SPEECH_VENDOR_KEY && segments.length > 0 && !segments.some((segment) => segment.words));

const memoryTranscriptCache = new Map<string, TranscriptAsset>();

export function clearMemoryTranscriptCache(): void {
  memoryTranscriptCache.clear();
}

function existingProjectDir(projectId: string): string | null {
  const dir = projectDirById(String(projectId || "").trim());
  if (!dir) return null;
  try {
    return fs.existsSync(dir) ? dir : null;
  } catch {
    return null;
  }
}

function transcriptCacheFilePath(projectDir: string, cacheKey: string): string {
  const digest = crypto.createHash("sha256").update(cacheKey).digest("hex").slice(0, 24);
  return path.join(projectDir, ".nomi", "cache", "transcripts", `${digest}.json`);
}

function isValidTranscriptAsset(value: unknown): value is TranscriptAsset {
  if (!isJsonRecord(value)) return false;
  if (value.version !== 1) return false;
  if (typeof value.sourceUrl !== "string" || typeof value.sourceFingerprint !== "string") return false;
  if (typeof value.language !== "string" || typeof value.hasAudio !== "boolean") return false;
  if (typeof value.complete !== "boolean" || !Array.isArray(value.segments)) return false;
  return value.status === "complete" || value.status === "no_audio" || value.status === "partial" || value.status === "failed";
}

export function readCachedTranscriptAsset(
  projectId: string,
  keys: readonly string[],
  expectedFingerprint: string,
): { asset: TranscriptAsset; cachedPath?: string } | null {
  const projectDir = existingProjectDir(projectId);
  if (!projectDir) return null;

  for (const key of keys) {
    if (!key) continue;
    const memKey = `${projectDir}::${key}`;
    const mem = memoryTranscriptCache.get(memKey);
    if (mem && mem.sourceFingerprint === expectedFingerprint && isUsable(mem)) {
      return { asset: mem, cachedPath: transcriptCacheFilePath(projectDir, key) };
    }
    const filePath = transcriptCacheFilePath(projectDir, key);
    if (!fs.existsSync(filePath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
      if (!isValidTranscriptAsset(parsed)) continue;
      if (parsed.sourceFingerprint !== expectedFingerprint) continue;
      if (!isUsable(parsed)) continue;
      memoryTranscriptCache.set(memKey, parsed);
      return { asset: parsed, cachedPath: filePath };
    } catch {
      // Corrupt cache entry: ignore so transcription recomputes cleanly.
    }
  }
  return null;
}

export function persistCachedTranscriptAsset(projectId: string, asset: TranscriptAsset): string | undefined {
  if (asset.status !== "complete" && asset.status !== "no_audio") return undefined;
  const projectDir = existingProjectDir(projectId);
  if (!projectDir) return undefined;

  const keys = Array.from(new Set([asset.sourceAssetId, asset.sourceUrl].filter(Boolean)));
  let primaryPath: string | undefined;
  for (const key of keys) {
    const filePath = transcriptCacheFilePath(projectDir, key);
    writeJsonFileAtomic(filePath, asset);
    memoryTranscriptCache.set(`${projectDir}::${key}`, asset);
    if (!primaryPath) primaryPath = filePath;
  }
  return primaryPath;
}
