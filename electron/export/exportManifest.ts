import path from "node:path";

import { isTimelineTransitionType, type TimelineTransitionType } from "../shared/timeline/transitionTypes";
import { type ExportProfile, isMp4ExportProfile } from "./exportTypes";

export type NomiRenderManifestV1 = {
  version: 1;
  projectId: string;
  createdAt: string;
  timeline: {
    fps: number;
    durationFrames: number;
    range: { startFrame: number; endFrame: number };
    tracks: NomiRenderTrack[];
    /** Authored transitions between adjacent visual clips. */
    transitions?: NomiRenderTransition[];
  };
  profile: ExportProfile;
  assets: Record<string, NomiRenderAsset>;
  diagnostics?: { warnings: string[] };
};

export type NomiRenderTransition = {
  fromClipId: string;
  toClipId: string;
  type: TimelineTransitionType;
  durationFrames?: number;
};

export type NomiRenderAsset = {
  id: string;
  kind: "image" | "video" | "audio";
  absolutePath: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec?: string;
  pixelFormat?: string;
  colorRange?: string;
  colorSpace?: string;
  colorPrimaries?: string;
  colorTransfer?: string;
  audioCodec?: string;
  hasAudio?: boolean;
  sampleRate?: number;
  channels?: number;
};

export type NomiRenderTrack = {
  id: string;
  kind?: string;
  type?: string;
  /** 叠在主行上面的画面行：没画面的地方露出下面那行，转场也不铺黑底。 */
  over?: boolean;
  clips: NomiRenderClip[];
};

type NomiRenderClipAudio = {
  gainDb: number;
  muted: boolean;
  fadeInFrames: number;
  fadeOutFrames: number;
};

export type NomiRenderClip = {
  id: string;
  assetId?: string;
  startFrame: number;
  endFrame: number;
  sourceStartFrame?: number;
  sourceEndFrame?: number;
  transform?: Record<string, unknown>;
  audio?: NomiRenderClipAudio;
  text?: Record<string, unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertRecord(value: unknown, fieldName: string): asserts value is Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`${fieldName} must be an object`);
  }
}

function assertNonEmptyString(value: unknown, fieldName: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${fieldName} must be a non-empty string`);
  }
}

function assertIntegerInRange(value: unknown, fieldName: string, min: number, max?: number): asserts value is number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || (max !== undefined && value > max)) {
    const rangeDescription = max === undefined ? `>= ${min}` : `>= ${min} and <= ${max}`;
    throw new Error(`${fieldName} must be an integer ${rangeDescription}`);
  }
}

function assertOptionalPositiveNumber(value: unknown, fieldName: string): void {
  if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value <= 0)) {
    throw new Error(`${fieldName} must be a positive finite number when present`);
  }
}

function assertOptionalPositiveInteger(value: unknown, fieldName: string): void {
  if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value) || value <= 0)) {
    throw new Error(`${fieldName} must be a positive finite integer when present`);
  }
}

function assertOptionalString(value: unknown, fieldName: string): void {
  if (value !== undefined && typeof value !== "string") {
    throw new Error(`${fieldName} must be a string when present`);
  }
}

function assertOptionalBoolean(value: unknown, fieldName: string): void {
  if (value !== undefined && typeof value !== "boolean") {
    throw new Error(`${fieldName} must be a boolean when present`);
  }
}

function assertFrameRange(value: unknown, fieldName: string): asserts value is { startFrame: number; endFrame: number } {
  assertRecord(value, fieldName);
  assertIntegerInRange(value.startFrame, `${fieldName}.startFrame`, 0);
  assertIntegerInRange(value.endFrame, `${fieldName}.endFrame`, 0);

  if (value.endFrame < value.startFrame) {
    throw new Error(`${fieldName}.endFrame must be >= ${fieldName}.startFrame`);
  }
}

function assertValidProfile(value: unknown): asserts value is ExportProfile {
  if (!isMp4ExportProfile(value)) {
    throw new Error("profile must be a production MP4 export profile");
  }

  if (!Number.isInteger(value.width) || value.width <= 0 || value.width % 2 !== 0) {
    throw new Error("profile.width must be a positive even integer");
  }

  if (!Number.isInteger(value.height) || value.height <= 0 || value.height % 2 !== 0) {
    throw new Error("profile.height must be a positive even integer");
  }

  assertIntegerInRange(value.fps, "profile.fps", 1, 120);
}

function assertValidClipAudio(
  value: unknown,
  fieldName: string,
  durationFrames: number,
): asserts value is NomiRenderClipAudio {
  assertRecord(value, fieldName);
  if (typeof value.gainDb !== "number" || !Number.isFinite(value.gainDb) || value.gainDb < -60 || value.gainDb > 0) {
    throw new Error(`${fieldName}.gainDb must be a finite number between -60 and 0`);
  }
  if (typeof value.muted !== "boolean") {
    throw new Error(`${fieldName}.muted must be boolean`);
  }
  assertIntegerInRange(value.fadeInFrames, `${fieldName}.fadeInFrames`, 0);
  assertIntegerInRange(value.fadeOutFrames, `${fieldName}.fadeOutFrames`, 0);
  if (value.fadeInFrames + value.fadeOutFrames > durationFrames) {
    throw new Error(`${fieldName} fades cannot exceed the visible clip duration`);
  }
}

function assertValidClip(value: unknown, fieldName: string): asserts value is NomiRenderClip {
  assertRecord(value, fieldName);
  assertNonEmptyString(value.id, `${fieldName}.id`);
  if (value.assetId !== undefined) {
    assertNonEmptyString(value.assetId, `${fieldName}.assetId`);
  }
  assertIntegerInRange(value.startFrame, `${fieldName}.startFrame`, 0);
  assertIntegerInRange(value.endFrame, `${fieldName}.endFrame`, 0);

  if (value.endFrame <= value.startFrame) {
    throw new Error(`${fieldName} clip endFrame must be greater than startFrame`);
  }

  if (value.sourceStartFrame !== undefined) {
    assertIntegerInRange(value.sourceStartFrame, `${fieldName}.sourceStartFrame`, 0);
  }
  if (value.sourceEndFrame !== undefined) {
    assertIntegerInRange(value.sourceEndFrame, `${fieldName}.sourceEndFrame`, 0);
  }
  if (
    value.sourceStartFrame !== undefined &&
    value.sourceEndFrame !== undefined &&
    value.sourceEndFrame <= value.sourceStartFrame
  ) {
    throw new Error(`${fieldName} sourceEndFrame must be greater than sourceStartFrame`);
  }
  if (value.transform !== undefined && !isRecord(value.transform)) {
    throw new Error(`${fieldName}.transform must be an object when present`);
  }
  if (value.audio !== undefined) {
    assertValidClipAudio(value.audio, `${fieldName}.audio`, value.endFrame - value.startFrame);
  }
  if (value.text !== undefined && !isRecord(value.text)) {
    throw new Error(`${fieldName}.text must be an object when present`);
  }
}

function assertValidTrack(value: unknown, fieldName: string): asserts value is NomiRenderTrack {
  assertRecord(value, fieldName);
  assertNonEmptyString(value.id, `${fieldName}.id`);

  if (value.kind !== undefined) {
    assertNonEmptyString(value.kind, `${fieldName}.kind`);
  }
  if (value.type !== undefined) {
    assertNonEmptyString(value.type, `${fieldName}.type`);
  }
  if (value.kind === undefined && value.type === undefined) {
    throw new Error(`${fieldName} must include kind or type`);
  }
  assertOptionalBoolean(value.over, `${fieldName}.over`);

  if (!Array.isArray(value.clips)) {
    throw new Error(`${fieldName}.clips must be an array`);
  }
  value.clips.forEach((clip, clipIndex) => assertValidClip(clip, `${fieldName}.clips[${clipIndex}]`));
}

function assertValidTransitions(value: unknown, fieldName: string): asserts value is NomiRenderTransition[] {
  if (!Array.isArray(value)) {
    throw new Error(`${fieldName} must be an array when present`);
  }
  value.forEach((transition, index) => {
    const path = `${fieldName}[${index}]`;
    assertRecord(transition, path);
    assertNonEmptyString(transition.fromClipId, `${path}.fromClipId`);
    assertNonEmptyString(transition.toClipId, `${path}.toClipId`);
    if (!isTimelineTransitionType(transition.type)) {
      throw new Error(`${path}.type must be a supported transition type`);
    }
    if (transition.durationFrames !== undefined) {
      assertIntegerInRange(transition.durationFrames, `${path}.durationFrames`, 1);
    }
    if (transition.fromClipId === transition.toClipId) {
      throw new Error(`${path} endpoints must be different`);
    }
  });
}

function assertValidAsset(value: unknown, fieldName: string): asserts value is NomiRenderAsset {
  assertRecord(value, fieldName);
  assertNonEmptyString(value.id, `${fieldName}.id`);

  if (value.kind !== "image" && value.kind !== "video" && value.kind !== "audio") {
    throw new Error(`${fieldName}.kind must be image, video, or audio`);
  }

  assertNonEmptyString(value.absolutePath, `${fieldName}.absolutePath`);
  if (!path.isAbsolute(value.absolutePath)) {
    throw new Error(`${fieldName}.absolutePath must be absolute`);
  }

  assertOptionalPositiveNumber(value.durationSeconds, `${fieldName}.durationSeconds`);
  assertOptionalPositiveInteger(value.width, `${fieldName}.width`);
  assertOptionalPositiveInteger(value.height, `${fieldName}.height`);
  assertOptionalPositiveNumber(value.fps, `${fieldName}.fps`);
  assertOptionalString(value.videoCodec, `${fieldName}.videoCodec`);
  assertOptionalString(value.pixelFormat, `${fieldName}.pixelFormat`);
  assertOptionalString(value.colorRange, `${fieldName}.colorRange`);
  assertOptionalString(value.colorSpace, `${fieldName}.colorSpace`);
  assertOptionalString(value.colorPrimaries, `${fieldName}.colorPrimaries`);
  assertOptionalString(value.colorTransfer, `${fieldName}.colorTransfer`);
  assertOptionalString(value.audioCodec, `${fieldName}.audioCodec`);
  assertOptionalBoolean(value.hasAudio, `${fieldName}.hasAudio`);
  assertOptionalPositiveInteger(value.sampleRate, `${fieldName}.sampleRate`);
  assertOptionalPositiveInteger(value.channels, `${fieldName}.channels`);
}

function assertClipAssetReferencesExist(tracks: NomiRenderTrack[], assets: Record<string, NomiRenderAsset>): void {
  tracks.forEach((track, trackIndex) => {
    track.clips.forEach((clip, clipIndex) => {
      if (clip.assetId !== undefined && assets[clip.assetId] === undefined) {
        throw new Error(`timeline.tracks[${trackIndex}].clips[${clipIndex}].assetId ${clip.assetId} must reference an existing asset`);
      }
      const asset = clip.assetId === undefined ? undefined : assets[clip.assetId];
      if (clip.audio !== undefined && (asset?.kind === "image" || track.kind === "image" || track.type === "image")) {
        throw new Error(`timeline.tracks[${trackIndex}].clips[${clipIndex}].audio is not supported for image clips`);
      }
    });
  });
}

function assertValidDiagnostics(value: unknown): asserts value is { warnings: string[] } {
  assertRecord(value, "diagnostics");
  if (!Array.isArray(value.warnings) || value.warnings.some((warning) => typeof warning !== "string")) {
    throw new Error("diagnostics.warnings must be an array of strings");
  }
}

export function assertValidManifest(value: unknown): asserts value is NomiRenderManifestV1 {
  assertRecord(value, "manifest");

  if (value.version !== 1) {
    throw new Error("manifest.version must be 1");
  }
  assertNonEmptyString(value.projectId, "projectId");
  assertNonEmptyString(value.createdAt, "createdAt");

  assertRecord(value.timeline, "timeline");
  assertIntegerInRange(value.timeline.fps, "timeline.fps", 1, 120);
  assertIntegerInRange(value.timeline.durationFrames, "timeline.durationFrames", 0);
  assertFrameRange(value.timeline.range, "timeline.range");

  if (!Array.isArray(value.timeline.tracks)) {
    throw new Error("timeline.tracks must be an array");
  }
  value.timeline.tracks.forEach((track, index) => assertValidTrack(track, `timeline.tracks[${index}]`));
  if (value.timeline.transitions !== undefined) {
    assertValidTransitions(value.timeline.transitions, "timeline.transitions");
  }

  assertValidProfile(value.profile);

  assertRecord(value.assets, "assets");
  Object.entries(value.assets).forEach(([assetId, asset]) => {
    assertValidAsset(asset, `assets.${assetId}`);
    if (asset.id !== assetId) {
      throw new Error(`assets.${assetId}.id must match asset key`);
    }
  });

  assertClipAssetReferencesExist(value.timeline.tracks as NomiRenderTrack[], value.assets as Record<string, NomiRenderAsset>);

  if (value.diagnostics !== undefined) {
    assertValidDiagnostics(value.diagnostics);
  }
}
