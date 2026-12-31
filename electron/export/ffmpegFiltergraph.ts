import { BT709_SETPARAMS, buildColorNormalizeScaleFilter, buildTextOverlayColorFilter } from "./colorNormalize";
import { filmFrame } from "../shared/filmFrameColors";
import type { NomiRenderAsset, NomiRenderClip, NomiRenderManifestV1, NomiRenderTrack, NomiRenderTransition } from "./exportManifest";
import {
  emitExactBlackSegment,
  emitExactClearSegment,
  emitFramedSegment,
  emitPartialBaseWindows,
  emitSequentialPlanStream,
  frameTimebase,
  framingOverlayPosition,
  labelForClip,
  planVisualTrackSegments,
  readManifestFraming,
  type VisualTrackSegmentPlan,
  type VisualTrackUnit,
} from "./exportSegmentPlan";
import {
  FfmpegFiltergraphError,
  formatNumber,
  formatSeconds,
  placeOnTimeline,
  secondsFromFrames,
  SOURCE_LEAD_SECONDS,
  videoSlot,
  type FfmpegFiltergraphPlanInput,
} from "./ffmpegGraphPrimitives";
import { buildTextOverlayGraph, type FfmpegTextOverlayInput } from "./ffmpegTextOverlayGraph";

export type FfmpegFiltergraphInput = {
  manifest: NomiRenderManifestV1;
  textOverlays?: FfmpegTextOverlayInput[];
  /** 只画这几帧（时间轴帧号），按给的顺序一帧接一帧输出。不给 = 整片，也就是导出。 */
  frames?: readonly number[];
};

/** 时间轴的一截，画到输出的第几帧。导出 = 一截整片；联系表 = 每格一截一帧。 */
type FrameWindow = { startFrame: number; endFrame: number; at: number };

export type FfmpegFiltergraphPlan = {
  inputs: FfmpegFiltergraphPlanInput[];
  filterComplex: string;
  videoOutputLabel: string;
  audioOutputLabel?: string;
  /** 有输出音轨也可能是用户把所有片段都设了静音。 */
  audioExpected?: boolean;
  warnings: string[];
  /** 主视觉轨分段计划（供测试与诊断核查接缝帧数与直通主体帧数）。 */
  segmentStats?: VisualTrackSegmentPlan<ResolvedClip>["stats"];
};

type ResolvedClip = {
  track: NomiRenderTrack;
  trackIndex: number;
  clip: NomiRenderClip;
  asset: NomiRenderAsset;
  inputIndex: number;
  slot?: ReturnType<typeof videoSlot>;
};

type VisualTransitionGroup = {
  clips: ResolvedClip[];
  transitions: NomiRenderTransition[];
};

const DEFAULT_TRANSITION_FRAMES = 15;
const TARGET_AUDIO_SAMPLE_RATE = 48_000;

function samplesFromSeconds(seconds: number): number {
  return Math.max(0, Math.round(seconds * TARGET_AUDIO_SAMPLE_RATE));
}

function clipAudioProcessingFilters(clip: NomiRenderClip, fps: number): string {
  const audio = clip.audio;
  if (!audio) return "";

  const filters: string[] = [];
  if (audio.muted) {
    filters.push("volume=0");
  } else if (audio.gainDb !== 0) {
    filters.push(`volume=${formatNumber(10 ** (audio.gainDb / 20))}`);
  }
  if (audio.fadeInFrames > 0) {
    filters.push(`afade=t=in:st=0:d=${formatSeconds(secondsFromFrames(audio.fadeInFrames, fps))}`);
  }
  if (audio.fadeOutFrames > 0) {
    const fadeStartFrames = clip.endFrame - clip.startFrame - audio.fadeOutFrames;
    filters.push(
      `afade=t=out:st=${formatSeconds(secondsFromFrames(fadeStartFrames, fps))}:` +
        `d=${formatSeconds(secondsFromFrames(audio.fadeOutFrames, fps))}`,
    );
  }
  return filters.length > 0 ? `,${filters.join(",")}` : "";
}

function sourceLabelForClip(clip: Pick<ResolvedClip, "clip">, stream: "video" | "audio"): string {
  return labelForClip(clip.clip.id, `${stream}_source`);
}

function placeClearClip(options: {
  resolved: ResolvedClip;
  sourceLabel: string;
  range: { startFrame: number; endFrame: number; sourceStartFrame?: number };
  fps: number;
  profile: NomiRenderManifestV1["profile"];
  key: string;
  filters: string[];
}): string {
  const { resolved, sourceLabel, range, fps, profile, key, filters } = options;
  const tb = frameTimebase(fps);
  const framing = readManifestFraming(resolved.clip.transform);
  const segmentLabel = labelForClip(key, "segment");
  const fittedLabel = labelForClip(key, "fitted");
  const bgLabel = labelForClip(key, "bg");
  const readyLabel = labelForClip(key, "ready");
  filters.push(placeOnTimeline(range, sourceLabel, fps, segmentLabel, 0, resolved.slot));
  const scaleFilter = buildColorNormalizeScaleFilter({
    asset: resolved.asset,
    width: Math.round(profile.width * framing.scale),
    height: Math.round(profile.height * framing.scale),
    forceAspectRatio: framing.fit === "cover" ? "increase" : "decrease",
  });
  filters.push(
    `[${segmentLabel}]${scaleFilter},setsar=1,format=yuva420p,${BT709_SETPARAMS},` +
      `scale=in_color_matrix=bt709:in_range=tv:out_range=pc:flags=accurate_rnd+full_chroma_int,format=rgba[${fittedLabel}]`,
  );
  emitExactClearSegment({
    width: profile.width,
    height: profile.height,
    fps,
    frames: range.endFrame - range.startFrame,
    label: bgLabel,
    backgroundColor: filmFrame.background,
    filters,
  });
  const { x, y } = framingOverlayPosition(framing);
  filters.push(
    `[${bgLabel}][${fittedLabel}]overlay=x='${x}':y='${y}':eof_action=pass:format=rgb,format=rgba,settb=${tb},setpts=N[${readyLabel}]`,
  );
  return readyLabel;
}

function isVisualTrack(track: NomiRenderTrack): boolean {
  return track.kind === "visual" || track.kind === "video" || track.type === "visual" || track.type === "video";
}

function collectReferencedClips(manifest: NomiRenderManifestV1): ResolvedClip[] {
  const inputIndexByAssetId = new Map<string, number>();
  const resolved: ResolvedClip[] = [];

  manifest.timeline.tracks.forEach((track, trackIndex) => {
    track.clips.forEach((clip) => {
      if (!clip.assetId) {
        throw new FfmpegFiltergraphError("unsupported_clip", `Clip ${clip.id} has no assetId`);
      }

      const asset = manifest.assets[clip.assetId];
      if (!asset) {
        throw new FfmpegFiltergraphError("missing_asset", `Clip ${clip.id} references missing asset ${clip.assetId}`);
      }

      let inputIndex = inputIndexByAssetId.get(asset.id);
      if (inputIndex === undefined) {
        inputIndex = inputIndexByAssetId.size;
        inputIndexByAssetId.set(asset.id, inputIndex);
      }

      resolved.push({ track, trackIndex, clip, asset, inputIndex, slot: asset.kind === "video" ? videoSlot(clip) : undefined });
    });
  });

  return resolved;
}

/**
 * Resolve authored transitions into linear same-track groups. The persisted
 * timeline keeps clips contiguous and stores transitions as metadata, so the
 * exporter must reject ambiguous pairs instead of guessing across tracks.
 */
export function collectVisualTransitionGroups(
  transitions: NomiRenderTransition[] | undefined,
  visualClips: ResolvedClip[],
  fps: number,
): { groups: VisualTransitionGroup[]; warnings: string[] } {
  if (!transitions || transitions.length === 0) return { groups: [], warnings: [] };

  const byClipId = new Map(visualClips.map((entry) => [entry.clip.id, entry]));
  const outgoing = new Map<string, { transition: NomiRenderTransition; to: ResolvedClip; durationFrames: number }>();
  const incoming = new Set<string>();
  const warnings: string[] = [];

  for (const transition of transitions) {
    if (transition.type !== "dissolve" && transition.type !== "fade") continue;
    const from = byClipId.get(transition.fromClipId);
    const to = byClipId.get(transition.toClipId);
    if (!from || !to) {
      warnings.push(`Transition ${transition.fromClipId}->${transition.toClipId} was ignored because both endpoints must be visual clips.`);
      continue;
    }
    if (from.trackIndex !== to.trackIndex) {
      warnings.push(`Transition ${transition.fromClipId}->${transition.toClipId} was ignored because transitions must stay on one visual track.`);
      continue;
    }
    if (from.clip.endFrame !== to.clip.startFrame) {
      warnings.push(`Transition ${transition.fromClipId}->${transition.toClipId} was ignored because clips must be contiguous.`);
      continue;
    }
    const minimumDuration = Math.min(
      from.clip.endFrame - from.clip.startFrame,
      to.clip.endFrame - to.clip.startFrame,
    );
    const durationFrames = transition.durationFrames ?? Math.min(DEFAULT_TRANSITION_FRAMES, Math.floor(minimumDuration / 2));
    if (!Number.isInteger(durationFrames) || durationFrames < 1 || durationFrames >= minimumDuration) {
      warnings.push(`Transition ${transition.fromClipId}->${transition.toClipId} was ignored because its duration must be shorter than both clips.`);
      continue;
    }
    if (outgoing.has(from.clip.id) || incoming.has(to.clip.id)) {
      warnings.push(`Transition ${transition.fromClipId}->${transition.toClipId} was ignored because a clip can only have one adjacent transition.`);
      continue;
    }
    outgoing.set(from.clip.id, { transition, to, durationFrames });
    incoming.add(to.clip.id);
  }

  const groups: VisualTransitionGroup[] = [];
  const consumed = new Set<string>();
  const ordered = [...visualClips].sort((left, right) =>
    left.trackIndex - right.trackIndex || left.clip.startFrame - right.clip.startFrame || left.clip.id.localeCompare(right.clip.id),
  );
  for (const first of ordered) {
    if (consumed.has(first.clip.id) || incoming.has(first.clip.id)) continue;
    const firstEdge = outgoing.get(first.clip.id);
    if (!firstEdge) continue;

    const clips = [first];
    const groupTransitions: NomiRenderTransition[] = [];
    let current = first;
    while (true) {
      const edge = outgoing.get(current.clip.id);
      if (!edge || consumed.has(edge.to.clip.id)) break;
      clips.push(edge.to);
      groupTransitions.push({ ...edge.transition, durationFrames: edge.durationFrames });
      consumed.add(current.clip.id);
      current = edge.to;
    }
    consumed.add(current.clip.id);
    if (clips.length > 1) {
      groups.push({ clips, transitions: groupTransitions });
    }
  }

  void fps;
  return { groups, warnings };
}

function buildFullInputs(resolvedClips: ResolvedClip[]): FfmpegFiltergraphPlanInput[] {
  return [...new Map(resolvedClips.map(({ asset }) => [asset.id, asset])).values()].map(
    ({ id, absolutePath, kind }) => ({ assetId: id, path: absolutePath, kind, inputArgs: [] }),
  );
}

function buildPartialInput(asset: NomiRenderAsset, sourceStartFrame: number, fps: number): FfmpegFiltergraphPlanInput {
  if (asset.kind === "image") {
    return { assetId: asset.id, path: asset.absolutePath, kind: asset.kind, inputArgs: [] };
  }
  const from = Math.max(0, secondsFromFrames(sourceStartFrame, fps) - SOURCE_LEAD_SECONDS);
  return {
    assetId: asset.id,
    path: asset.absolutePath,
    kind: asset.kind,
    inputArgs: ["-noaccurate_seek", "-ss", formatSeconds(from)],
  };
}

/**
 * 构建音频滤镜。音频源 = 独立音频轨 clip + 自带音轨的 video clip（asset.hasAudio）。
 * 统一重采样为 48kHz 立体声（单声道 0 dB 镜像不降响度），按样本精确定位，多源用 FFmpeg 6.1.1 原生 `normalize=0`。
 */
function buildAudioGraph(
  audioSources: ResolvedClip[],
  fps: number,
  timelineDurationSeconds: number,
): string[] {
  if (audioSources.length === 0) return [];

  const filters: string[] = [];
  const sourceUseCount = new Map<number, number>();
  audioSources.forEach(({ inputIndex }) => {
    sourceUseCount.set(inputIndex, (sourceUseCount.get(inputIndex) ?? 0) + 1);
  });
  const sourceUseIndex = new Map<number, number>();
  audioSources.forEach((source) => {
    const count = sourceUseCount.get(source.inputIndex) ?? 1;
    if (count <= 1) return;
    const index = sourceUseIndex.get(source.inputIndex) ?? 0;
    if (index === 0) {
      const labels = audioSources
        .filter(({ inputIndex }) => inputIndex === source.inputIndex)
        .map((candidate) => `[${sourceLabelForClip(candidate, "audio")}]`)
        .join("");
      filters.push(`[${source.inputIndex}:a]asplit=${count}${labels}`);
    }
    sourceUseIndex.set(source.inputIndex, index + 1);
  });

  const timelineSamples = samplesFromSeconds(timelineDurationSeconds);
  const sourceLabels: string[] = [];
  audioSources.forEach(({ clip, inputIndex, slot }, index) => {
    const outLabel = audioSources.length === 1 ? "aout" : labelForClip(clip.id, `audio${index}`);
    const sourceCount = sourceUseCount.get(inputIndex) ?? 1;
    const sourceLabel = sourceCount > 1
      ? `[${sourceLabelForClip({ clip }, "audio")}]`
      : `[${inputIndex}:a]`;
    const delaySamples = samplesFromSeconds(secondsFromFrames(clip.startFrame, fps));
    const clipDurationFrames = clip.endFrame - clip.startFrame;
    const sourceStart = secondsFromFrames(clip.sourceStartFrame ?? 0, fps);
    const sourceEnd = secondsFromFrames(clip.sourceEndFrame ?? (clip.sourceStartFrame ?? 0) + clipDurationFrames, fps);
    // atempo 保持音高，输出样本数会有舍入。先收在片段内（定格的尾巴补静音），再按成片时间淡入淡出。
    const tempo = slot && slot.playbackRate < 1 ? `,atempo=${slot.playbackRate}` : "";
    const fill = tempo || slot?.holdFrames
      ? `${tempo},apad,atrim=end_sample=${samplesFromSeconds(secondsFromFrames(clip.endFrame, fps)) - delaySamples}`
      : "";
    // FFmpeg 6.1.1 的 adelay 接在 atempo 后时，开头补的静音没有时间戳，会把整条混音推迟一个 AAC 包。
    // 延迟已经落实到样本里，按 48 kHz 样本序号给它们从零排时戳。
    const clock = tempo ? ",asetpts=N" : "";
    const clipAudioFilters = clipAudioProcessingFilters(clip, fps);
    const equalizeDuration = audioSources.length > 1
      ? `,apad,atrim=end_sample=${timelineSamples}`
      : "";
    filters.push(
      `${sourceLabel}aresample=${TARGET_AUDIO_SAMPLE_RATE}:first_pts=0,pan=stereo|FL=FL+FC+0.707*BL+0.707*SL|FR=FR+FC+0.707*BR+0.707*SR,` +
        `atrim=start=${formatSeconds(sourceStart)}:end=${formatSeconds(sourceEnd)},` +
        `asetpts=PTS-STARTPTS${fill}${clipAudioFilters},adelay=${delaySamples}S:all=1${clock}${equalizeDuration}[${outLabel}]`,
    );
    sourceLabels.push(`[${outLabel}]`);
  });

  if (sourceLabels.length > 1) {
    filters.push(
      `${sourceLabels.join("")}amix=inputs=${sourceLabels.length}:duration=longest:dropout_transition=0:normalize=0[aout]`,
    );
  }

  return filters;
}

function placeAndFrameClip(options: {
  resolved: ResolvedClip;
  sourceLabel: string;
  range: { startFrame: number; endFrame: number; sourceStartFrame?: number };
  fps: number;
  profile: NomiRenderManifestV1["profile"];
  key: string;
  filters: string[];
}): string {
  const { resolved, sourceLabel, range, fps, profile, key, filters } = options;
  const segmentLabel = labelForClip(key, "segment");
  filters.push(placeOnTimeline(range, sourceLabel, fps, segmentLabel, 0, resolved.slot));
  return emitFramedSegment({
    segmentLabel,
    clip: resolved.clip,
    asset: resolved.asset,
    durationFrames: range.endFrame - range.startFrame,
    fps,
    profile,
    backgroundColor: filmFrame.background,
    key,
    filters,
  });
}

function buildOverlayClipLayer(options: {
  resolved: ResolvedClip;
  sourceLabel: string;
  range: { startFrame: number; endFrame: number; sourceStartFrame?: number };
  firstFrame: number;
  fps: number;
  profile: NomiRenderManifestV1["profile"];
  key: string;
  filters: string[];
}): { label: string; position: string } {
  const { resolved, sourceLabel, range, firstFrame, fps, profile, key, filters } = options;
  const framing = readManifestFraming(resolved.clip.transform);
  const segmentLabel = labelForClip(key, "segment");
  const fittedLabel = labelForClip(key, "fitted");

  filters.push(placeOnTimeline(range, sourceLabel, fps, segmentLabel, firstFrame, resolved.slot));
  const scaleFilter = buildColorNormalizeScaleFilter({
    asset: resolved.asset,
    width: Math.round(profile.width * framing.scale),
    height: Math.round(profile.height * framing.scale),
    forceAspectRatio: framing.fit === "cover" ? "increase" : "decrease",
  });
  filters.push(`[${segmentLabel}]${scaleFilter},setsar=1,${BT709_SETPARAMS}[${fittedLabel}]`);
  const { x, y } = framingOverlayPosition(framing);
  return { label: fittedLabel, position: `x='${x}':y='${y}'` };
}

function buildVisualUnits(
  visualClips: ResolvedClip[],
  transitionGroups: VisualTransitionGroup[],
): VisualTrackUnit<ResolvedClip>[] {
  const groupByClipId = new Map<string, VisualTransitionGroup>();
  transitionGroups.forEach((group) => group.clips.forEach((clip) => groupByClipId.set(clip.clip.id, group)));

  const units: VisualTrackUnit<ResolvedClip>[] = [];
  const seenGroups = new Set<VisualTransitionGroup>();
  for (const resolved of visualClips) {
    if (resolved.asset.kind !== "image" && resolved.asset.kind !== "video") {
      throw new FfmpegFiltergraphError("unsupported_clip", `Asset ${resolved.asset.id} is not visual`);
    }
    const group = groupByClipId.get(resolved.clip.id);
    if (group && seenGroups.has(group)) continue;
    if (group) seenGroups.add(group);
    const first = group?.clips[0] ?? resolved;
    units.push({
      id: group ? `transition_${first.clip.id}` : first.clip.id,
      trackIndex: first.trackIndex,
      startFrame: first.clip.startFrame,
      grouped: Boolean(group),
      clips: group?.clips ?? [resolved],
      transitions: group?.transitions ?? [],
    });
  }
  units.sort((left, right) => left.trackIndex - right.trackIndex || left.startFrame - right.startFrame || left.id.localeCompare(right.id));
  return units;
}

/** 联系表抽帧路径（`frames` 非空）：按帧窗口精确裁剪同一份分段计划，与整片导出共用同一套转场算法。 */
function buildPartialVisualGraph(options: {
  manifest: NomiRenderManifestV1;
  unitsByTrack: Map<number, VisualTrackUnit<ResolvedClip>[]>;
  windows: FrameWindow[];
}): { filters: string[]; videoLabel: string; inputs: FfmpegFiltergraphPlanInput[] } {
  const { manifest, unitsByTrack, windows } = options;
  const { profile, timeline } = manifest;
  const fps = timeline.fps;
  const tb = frameTimebase(fps);
  const filters: string[] = [];
  const inputs: FfmpegFiltergraphPlanInput[] = [];
  const trackIndices = [...unitsByTrack.keys()].sort((a, b) => a - b);
  const totalOutputFrames = windows.reduce((sum, w) => sum + (w.endFrame - w.startFrame), 0);

  if (trackIndices.length === 0) {
    emitExactBlackSegment({ width: profile.width, height: profile.height, fps, frames: Math.max(1, totalOutputFrames), label: "base", backgroundColor: filmFrame.background, filters });
    return { filters, videoLabel: "base", inputs };
  }

  const addInput = ({ asset, slot }: ResolvedClip, start: number): string => {
    const idx = inputs.length;
    // 取样窗口是变速后的帧号，跳读要回到源文件时间，尤其不能跳到定格画面的后面。
    const sourceStartFrame = slot ? Math.min(slot.to - 1, slot.from + (start - slot.from) * slot.playbackRate) : start;
    inputs.push(buildPartialInput(asset, sourceStartFrame, fps));
    return `[${idx}:v]`;
  };

  const basePlan = planVisualTrackSegments({
    units: unitsByTrack.get(trackIndices[0])!,
    durationFrames: timeline.durationFrames,
    profile,
    hasMultipleVisualTracks: trackIndices.length > 1,
    defaultTransitionFrames: DEFAULT_TRANSITION_FRAMES,
  });

  const baseWindowLabels = emitPartialBaseWindows({
    plan: basePlan,
    windows,
    placePartialClip: (entry, range, key) => placeAndFrameClip({
      resolved: entry,
      sourceLabel: addInput(entry, range.sourceStartFrame),
      range,
      fps,
      profile,
      key,
      filters,
    }),
    fps,
    profile,
    backgroundColor: filmFrame.background,
    filters,
  });

  let currentLabel = "base";
  if (baseWindowLabels.length === 0) {
    emitExactBlackSegment({ width: profile.width, height: profile.height, fps, frames: Math.max(1, totalOutputFrames), label: currentLabel, backgroundColor: filmFrame.background, filters });
  } else if (baseWindowLabels.length === 1) {
    currentLabel = baseWindowLabels[0];
  } else {
    filters.push(`${baseWindowLabels.map((l) => `[${l}]`).join("")}concat=n=${baseWindowLabels.length}:v=1:a=0,settb=${tb},setpts=N[vbase]`);
    currentLabel = "vbase";
  }

  const overlayTrackIndices = basePlan.canConcatSequentially ? trackIndices.slice(1) : trackIndices;
  let stackIndex = 0;
  for (const trackIdx of overlayTrackIndices) {
    for (const unit of unitsByTrack.get(trackIdx)!) {
      for (const [wIndex, window] of windows.entries()) {
        for (const [cIndex, entry] of unit.clips.entries()) {
          const begin = Math.max(window.startFrame, entry.clip.startFrame);
          const end = Math.min(window.endFrame, entry.clip.endFrame);
          if (begin >= end) continue;
          const sourceStart = (entry.clip.sourceStartFrame ?? 0) + (begin - entry.clip.startFrame);
          const at = window.at + (begin - window.startFrame);
          const layer = buildOverlayClipLayer({
            resolved: entry,
            sourceLabel: addInput(entry, sourceStart),
            range: { startFrame: at, endFrame: at + (end - begin), sourceStartFrame: sourceStart },
            firstFrame: at,
            fps,
            profile,
            key: `po${wIndex}_t${trackIdx}_${entry.clip.id}_${cIndex}`,
            filters,
          });
          const out = `pvstack${stackIndex++}`;
          filters.push(`[${currentLabel}][${layer.label}]overlay=${layer.position}:shortest=0:eof_action=pass[${out}]`);
          currentLabel = out;
        }
      }
    }
  }

  return { filters, videoLabel: currentLabel, inputs };
}

function buildVisualGraph(
  manifest: NomiRenderManifestV1,
  visualClips: ResolvedClip[],
  transitionGroups: VisualTransitionGroup[],
  textOverlays: readonly FfmpegTextOverlayInput[],
  windows: FrameWindow[],
  partial: boolean,
): {
  filters: string[];
  videoLabel: string;
  inputs: FfmpegFiltergraphPlanInput[];
  segmentStats?: VisualTrackSegmentPlan<ResolvedClip>["stats"];
} {
  const { profile, timeline } = manifest;
  const fps = timeline.fps;
  const tb = frameTimebase(fps);
  const units = buildVisualUnits(visualClips, transitionGroups);
  const unitsByTrack = new Map<number, VisualTrackUnit<ResolvedClip>[]>();
  for (const unit of units) {
    const list = unitsByTrack.get(unit.trackIndex) ?? [];
    list.push(unit);
    unitsByTrack.set(unit.trackIndex, list);
  }

  if (partial) {
    return buildPartialVisualGraph({ manifest, unitsByTrack, windows });
  }

  const filters: string[] = [];
  const trackIndices = [...unitsByTrack.keys()].sort((a, b) => a - b);

  if (trackIndices.length === 0) {
    emitExactBlackSegment({ width: profile.width, height: profile.height, fps, frames: Math.max(1, timeline.durationFrames), label: "base", backgroundColor: filmFrame.background, filters });
    return { filters, videoLabel: "base", inputs: [] };
  }

  const visualSourceGroups = new Map<number, ResolvedClip[]>();
  units.flatMap((unit) => unit.clips).forEach((resolved) => {
    const group = visualSourceGroups.get(resolved.inputIndex) ?? [];
    group.push(resolved);
    visualSourceGroups.set(resolved.inputIndex, group);
  });
  visualSourceGroups.forEach((group, inputIndex) => {
    if (group.length <= 1) return;
    const labels = group.map((resolved) => `[${sourceLabelForClip(resolved, "video")}]`).join("");
    filters.push(`[${inputIndex}:v]split=${group.length}${labels}`);
  });

  const sourceLabelForVisual = (resolved: ResolvedClip): string => {
    const repeated = visualSourceGroups.get(resolved.inputIndex)?.length ?? 1;
    return repeated > 1 ? `[${sourceLabelForClip(resolved, "video")}]` : `[${resolved.inputIndex}:v]`;
  };

  const hasMultipleVisualTracks = trackIndices.length > 1;
  const basePlan = planVisualTrackSegments({
    units: unitsByTrack.get(trackIndices[0])!,
    durationFrames: timeline.durationFrames,
    profile,
    textOverlays,
    hasMultipleVisualTracks,
    defaultTransitionFrames: DEFAULT_TRANSITION_FRAMES,
  });

  const placeFullClip = ({ entry, range, key }: { entry: ResolvedClip; range: { startFrame: number; endFrame: number; sourceStartFrame?: number }; key: string }) =>
    placeAndFrameClip({ resolved: entry, sourceLabel: sourceLabelForVisual(entry), range, fps, profile, key, filters });
  const placeClearOverlayClip = ({ entry, range, key }: { entry: ResolvedClip; range: { startFrame: number; endFrame: number; sourceStartFrame?: number }; key: string }) =>
    placeClearClip({ resolved: entry, sourceLabel: sourceLabelForVisual(entry), range, fps, profile, key, filters });

  let currentLabel: string;
  let overlayTrackIndices: number[];
  if (basePlan.canConcatSequentially && basePlan.segments.length > 0) {
    currentLabel = hasMultipleVisualTracks ? "vbase" : "vcomposite";
    emitSequentialPlanStream({ plan: basePlan, placeClip: placeFullClip, fps, profile, backgroundColor: filmFrame.background, prefix: "", outLabel: currentLabel, filters });
    overlayTrackIndices = trackIndices.slice(1);
  } else {
    emitExactBlackSegment({ width: profile.width, height: profile.height, fps, frames: Math.max(1, timeline.durationFrames), label: "base", backgroundColor: filmFrame.background, filters });
    currentLabel = "base";
    overlayTrackIndices = trackIndices;
  }

  const overlayLayers: Array<{ label: string; position: string }> = [];
  for (const trackIdx of overlayTrackIndices) {
    for (const unit of unitsByTrack.get(trackIdx)!) {
      if (!unit.grouped) {
        const entry = unit.clips[0];
        overlayLayers.push(buildOverlayClipLayer({
          resolved: entry,
          sourceLabel: sourceLabelForVisual(entry),
          range: entry.clip,
          firstFrame: entry.clip.startFrame,
          fps,
          profile,
          key: entry.clip.id,
          filters,
        }));
      } else {
        const unitEnd = unit.clips[unit.clips.length - 1].clip.endFrame;
        const shiftedClips = unit.clips.map((entry) => ({
          ...entry,
          clip: { ...entry.clip, startFrame: entry.clip.startFrame - unit.startFrame, endFrame: entry.clip.endFrame - unit.startFrame },
        }));
        const subPlan = planVisualTrackSegments({
          units: [{ ...unit, startFrame: 0, clips: shiftedClips }],
          durationFrames: unitEnd - unit.startFrame,
          profile,
          defaultTransitionFrames: DEFAULT_TRANSITION_FRAMES,
        });
        const clear = unit.clips[0].track.over === true;
        const unitStream = labelForClip(unit.id, "unit");
        const shiftedStream = labelForClip(unit.id, "timeline");
        emitSequentialPlanStream({
          plan: subPlan,
          placeClip: clear ? placeClearOverlayClip : placeFullClip,
          fps,
          profile,
          backgroundColor: filmFrame.background,
          prefix: `${unit.id}_`,
          outLabel: unitStream,
          filters,
          clear,
        });
        const colorFinish = clear ? `${buildTextOverlayColorFilter()},` : "";
        filters.push(`[${unitStream}]${colorFinish}settb=${tb},setpts=N+${unit.startFrame}[${shiftedStream}]`);
        overlayLayers.push({ label: shiftedStream, position: "0:0" });
      }
    }
  }

  overlayLayers.forEach(({ label, position }, index) => {
    const out = index === overlayLayers.length - 1 ? "vcomposite" : `vstack${index}`;
    filters.push(`[${currentLabel}][${label}]overlay=${position}:shortest=0:eof_action=pass[${out}]`);
    currentLabel = out;
  });

  return { filters, videoLabel: currentLabel, inputs: [], segmentStats: basePlan.canConcatSequentially ? basePlan.stats : undefined };
}

export function compileFfmpegFiltergraph(input: FfmpegFiltergraphInput): FfmpegFiltergraphPlan {
  const { manifest } = input;
  const textOverlays = input.textOverlays ?? [];
  const fps = manifest.timeline.fps;
  if (!Number.isFinite(fps) || fps <= 0) {
    throw new FfmpegFiltergraphError("invalid_manifest", `Invalid timeline fps: ${fps}`);
  }

  const resolvedClips = collectReferencedClips(manifest);
  const visualClips = resolvedClips.filter(({ track, asset }) => isVisualTrack(track) || asset.kind === "image" || asset.kind === "video");
  const durationSeconds = secondsFromFrames(manifest.timeline.durationFrames, fps);

  const audioSources = manifest.profile.audioCodec === "none" || input.frames ? [] : resolvedClips.filter(
    ({ asset }) => asset.kind === "audio" || (asset.kind === "video" && asset.hasAudio === true),
  );
  const audioFilters = buildAudioGraph(audioSources, fps, durationSeconds);
  const transitionResolution = collectVisualTransitionGroups(manifest.timeline.transitions, visualClips, fps);
  const partial = input.frames !== undefined;
  const windows = input.frames?.map((frame, at) => ({ startFrame: frame, endFrame: frame + 1, at }))
    ?? [{ startFrame: 0, endFrame: manifest.timeline.durationFrames, at: 0 }];
  const visual = buildVisualGraph(manifest, visualClips, transitionResolution.groups, textOverlays, windows, partial);
  const filters = visual.filters;

  const inputs = partial ? visual.inputs : buildFullInputs(resolvedClips);
  let videoOutputLabel = "[vout]";
  const shownText = windows.flatMap((window) => textOverlays.flatMap((overlay) => {
    if (!partial) return [overlay];
    const startFrame = Math.max(overlay.startFrame, window.startFrame);
    const endFrame = Math.min(overlay.endFrame, window.endFrame);
    return startFrame < endFrame
      ? [{ ...overlay, startFrame: window.at + startFrame - window.startFrame, endFrame: window.at + endFrame - window.startFrame }]
      : [];
  }));
  if (shownText.length > 0) {
    const overlayGraph = buildTextOverlayGraph(shownText, inputs.length, visual.videoLabel, fps, manifest.profile.pixelFormat);
    filters.push(...overlayGraph.filters);
    inputs.push(...overlayGraph.inputs);
    videoOutputLabel = overlayGraph.videoLabel;
  } else {
    filters.push(`[${visual.videoLabel}]format=${manifest.profile.pixelFormat},${BT709_SETPARAMS}[vout]`);
  }

  filters.push(...audioFilters);

  return {
    inputs,
    filterComplex: filters.join(";"),
    videoOutputLabel,
    audioOutputLabel: audioFilters.length > 0 ? "[aout]" : undefined,
    audioExpected: audioSources.some(({ clip }) => !clip.audio?.muted),
    warnings: transitionResolution.warnings,
    ...(visual.segmentStats ? { segmentStats: visual.segmentStats } : {}),
  };
}
