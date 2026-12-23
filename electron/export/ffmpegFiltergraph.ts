import { filmFrame } from "../shared/filmFrameColors";
import type { NomiRenderAsset, NomiRenderClip, NomiRenderManifestV1, NomiRenderTrack, NomiRenderTransition } from "./exportManifest";
import {
  FfmpegFiltergraphError,
  formatNumber,
  formatSeconds,
  loopedStillInput,
  placeOnTimeline,
  secondsFromFrames,
  SOURCE_LEAD_SECONDS,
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
};

type ResolvedClip = {
  track: NomiRenderTrack;
  trackIndex: number;
  clip: NomiRenderClip;
  asset: NomiRenderAsset;
  inputIndex: number;
};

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

// ── 取景（fit / 缩放 / 平移）──────────────────────────────────────────────
// 与预览 CSS / WebM canvas computeFramedRect 同一套公式，用 ffmpeg 运行期表达式实现
// （iw/ih=源尺寸，main_w/overlay_w=帧/已缩放媒体）。offsetX/Y 为帧尺寸的归一化分数。
type ClipFraming = {
  fit: "contain" | "cover";
  scale: number;
  offsetX: number;
  offsetY: number;
};

const DEFAULT_FRAMING: ClipFraming = { fit: "contain", scale: 1, offsetX: 0, offsetY: 0 };

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** 从 clip.transform 读出取景（缺省补默认、清洗、缩放 clamp[0.25,4]，与 src 端 resolveClipFraming 同语义）。 */
function resolveClipFraming(transform: NomiRenderClip["transform"]): ClipFraming {
  if (!transform || typeof transform !== "object") return { ...DEFAULT_FRAMING };
  const raw = transform as Record<string, unknown>;
  const scale = finiteOr(raw.scale, DEFAULT_FRAMING.scale);
  return {
    fit: raw.fit === "cover" ? "cover" : "contain",
    scale: Math.max(0.25, Math.min(4, scale)),
    offsetX: finiteOr(raw.offsetX, DEFAULT_FRAMING.offsetX),
    offsetY: finiteOr(raw.offsetY, DEFAULT_FRAMING.offsetY),
  };
}

/**
 * 取景 → scale + overlay 表达式。
 * factor = (contain? min : max)(W/iw, H/ih) × scale；缩放后居中再加 offset(×帧尺寸)。
 * 表达式带单引号（ffmpeg 滤镜解析器识别），逗号转义 `\,`（已用真 ffmpeg 验证语法+几何）。
 */
function framingFilters(
  framing: ClipFraming,
  width: number,
  height: number,
  segmentLabel: string,
  fittedLabel: string,
): string {
  const fitFn = framing.fit === "cover" ? "max" : "min";
  const factor = `${fitFn}(${width}/iw\\,${height}/ih)*${formatNumber(framing.scale)}`;
  return `[${segmentLabel}]scale=w='${factor}*iw':h='${factor}*ih'[${fittedLabel}]`;
}

function framingOverlayPosition(framing: ClipFraming): { x: string; y: string } {
  return {
    x: `(main_w-overlay_w)/2+(${formatNumber(framing.offsetX)})*main_w`,
    y: `(main_h-overlay_h)/2+(${formatNumber(framing.offsetY)})*main_h`,
  };
}

function labelForClip(clipId: string, suffix: string): string {
  const safeId = clipId.replace(/[^a-zA-Z0-9_]/g, "_");
  return `clip_${safeId}_${suffix}`;
}

function sourceLabelForClip(clip: Pick<ResolvedClip, "clip">, stream: "video" | "audio"): string {
  return labelForClip(clip.clip.id, `${stream}_source`);
}

type VisualTransitionGroup = {
  clips: ResolvedClip[];
  transitions: NomiRenderTransition[];
};

type VisualUnit = {
  id: string;
  trackIndex: number;
  startFrame: number;
  grouped: boolean;
  /** 从本单元的第几帧画起。转场进度照这个帧号算，和整片画时是同一个数。 */
  fromFrame: number;
  /** 每段在这一截里从第几帧开始露面；转场从本单元的第几帧算起。 */
  padFrames: number[];
  blendFrames: number[];
  clips: ResolvedClip[];
  /** 第 i 条连接 clips[i] 与 clips[i + 1]；单个 clip 时为空。 */
  transitions: NomiRenderTransition[];
};

const DEFAULT_TRANSITION_FRAMES = 15;

/**
 * The pixel format both transition inputs are forced into before `blend`.
 *
 * `blend`'s expression runs **per plane of whatever format arrives**, and the
 * fade expression below encodes "0 means black". That is only true in RGB. Left
 * in YUV, `A*(1-2p)` drives U and V toward 0 instead of the 128 neutral, so a
 * "淡入淡出" rendered a bright green flash at the seam instead of dipping to
 * black (caught in the 2026-09-06 real-user export walk: the frame at the seam
 * probed rgb(0,138,0)). Declaring the format is what makes the one expression
 * below well-defined; do not drop it.
 */
const TRANSITION_BLEND_FORMAT = "gbrp";

function transitionBlendExpression(type: NomiRenderTransition["type"], offset: number, duration: number): string {
  // Escape the expression commas because they are filtergraph separators.
  const progress = `max(0\\,min(1\\,(T-${formatSeconds(offset)})/${formatSeconds(duration)}))`;
  if (type === "fade") {
    return `if(lt(${progress}\\,0.5)\\,A*(1-2*${progress})\\,B*(2*${progress}-1))`;
  }
  return `A*(1-${progress})+B*${progress}`;
}

function isAudioTrack(track: NomiRenderTrack): boolean {
  return track.kind === "audio" || track.type === "audio";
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

      resolved.push({ track, trackIndex, clip, asset, inputIndex });
    });
  });

  return resolved;
}

/**
 * Resolve authored transitions into linear same-track groups. The persisted
 * timeline keeps clips contiguous and stores transitions as metadata, so the
 * exporter must reject ambiguous pairs instead of guessing across tracks.
 */
function collectVisualTransitionGroups(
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
    if (transition.type === "cut") continue;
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
    if (transition.type !== "dissolve" && transition.type !== "fade") {
      warnings.push(`Transition ${transition.fromClipId}->${transition.toClipId} (${transition.type}) is not supported by the FFmpeg backend and remains a hard cut.`);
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

  // Keep this argument in the helper signature so its frame/time conversion is
  // explicit at the call site; transition durations are frame-native today.
  void fps;
  return { groups, warnings };
}

/** 一截时间里，这个单元还剩什么：片段裁到这一截，转场的前一段停在末帧。不在这一截里就没有。 */
function cropUnit(unit: VisualUnit, window: FrameWindow, prefix: string): VisualUnit[] {
  const last = unit.clips.length - 1;
  const begin = Math.max(window.startFrame, unit.startFrame);
  const end = Math.min(window.endFrame, unit.clips[last].clip.endFrame);
  if (begin >= end) return [];
  const parts = unit.clips.map((resolved, index) => {
    const { clip } = resolved;
    const next = unit.clips[index + 1];
    const startFrame = Math.max(clip.startFrame, begin);
    const endFrame = Math.min(clip.endFrame, end);
    if (startFrame < endFrame) return { index, startFrame, endFrame, pad: startFrame - begin };
    const intoNext = next ? begin - next.clip.startFrame : -1;
    // 含结束后的第一帧：秒数写成小数后，那一帧的进度是 0.999999，还没到 1。
    const blending = intoNext >= 0 && intoNext <= (unit.transitions[index]?.durationFrames ?? DEFAULT_TRANSITION_FRAMES);
    return blending ? { index, startFrame: clip.endFrame - 1, endFrame: clip.endFrame, pad: 0 } : null;
  }).filter((part) => part !== null);
  const at = window.at + begin - window.startFrame;
  return [{
    ...unit,
    id: prefix + unit.id,
    startFrame: at,
    fromFrame: begin - unit.startFrame,
    padFrames: parts.map((part) => part.pad),
    blendFrames: parts.map((part) => unit.clips[part.index].clip.startFrame - unit.startFrame),
    transitions: parts.slice(1).map((part) => unit.transitions[part.index - 1]),
    clips: parts.map((part) => {
      const { clip } = unit.clips[part.index];
      const from = at + part.startFrame - begin;
      return { ...unit.clips[part.index], clip: {
        ...clip, id: prefix + clip.id,
        sourceStartFrame: (clip.sourceStartFrame ?? 0) + part.startFrame - clip.startFrame,
        startFrame: from, endFrame: from + part.endFrame - part.startFrame,
      } };
    }),
  }];
}

function buildInputs(resolvedClips: ResolvedClip[], fps: number, partial = false): FfmpegFiltergraphPlanInput[] {
  if (partial) return resolvedClips.map((resolved, index) => {
    const { asset, clip } = resolved;
    resolved.inputIndex = index;
    if (asset.kind === "image") return loopedStillInput(asset.id, asset.absolutePath, secondsFromFrames(clip.endFrame - clip.startFrame, fps));
    const from = Math.max(0, secondsFromFrames(clip.sourceStartFrame ?? 0, fps) - SOURCE_LEAD_SECONDS);
    return { assetId: asset.id, path: asset.absolutePath, kind: asset.kind, inputArgs: ["-noaccurate_seek", "-ss", formatSeconds(from)] };
  });
  const byAsset = new Map<string, ResolvedClip[]>();
  for (const resolvedClip of resolvedClips) {
    byAsset.set(resolvedClip.asset.id, [...(byAsset.get(resolvedClip.asset.id) ?? []), resolvedClip]);
  }

  return [...byAsset.values()].map((clips) => {
    const { asset } = clips[0];
    // 静帧的可见窗口 = 用到它的那些 clip 里最长的一个（每个分支后面各自 trim 到自己的时长）。
    const maxDurationSeconds = Math.max(...clips.map(({ clip }) => secondsFromFrames(clip.endFrame - clip.startFrame, fps)));

    if (asset.kind === "image") {
      return loopedStillInput(asset.id, asset.absolutePath, maxDurationSeconds);
    }
    return {
      assetId: asset.id,
      path: asset.absolutePath,
      kind: asset.kind,
      inputArgs: [],
    };
  });
}

/**
 * 构建音频滤镜。音频源 = 独立音频轨 clip + 自带音轨的 video clip（asset.hasAudio）。
 * 每个源：按源内区间 atrim → asetpts 归零 → adelay 平移到时间轴位置。
 * 多源先补齐到时间轴全长，再用旧版 FFmpeg 兼容的 amix + volume 恢复未归一化音量。
 * 返回滤镜行数组（空 = 无音频，输出无 [aout]）。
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
  const sourceLabels: string[] = [];
  audioSources.forEach(({ clip, inputIndex }, index) => {
    const outLabel = audioSources.length === 1 ? "aout" : labelForClip(clip.id, `audio${index}`);
    const sourceCount = sourceUseCount.get(inputIndex) ?? 1;
    const sourceLabel = sourceCount > 1
      ? `[${sourceLabelForClip({ clip }, "audio")}]`
      : `[${inputIndex}:a]`;
    const startMs = Math.round(secondsFromFrames(clip.startFrame, fps) * 1000);
    const clipDurationFrames = clip.endFrame - clip.startFrame;
    const sourceStart = secondsFromFrames(clip.sourceStartFrame ?? 0, fps);
    const sourceEnd = secondsFromFrames(clip.sourceEndFrame ?? (clip.sourceStartFrame ?? 0) + clipDurationFrames, fps);
    const clipAudioFilters = clipAudioProcessingFilters(clip, fps);
    const equalizeDuration = audioSources.length > 1
      ? `,apad,atrim=end=${formatSeconds(timelineDurationSeconds)}`
      : "";
    filters.push(
      `${sourceLabel}atrim=start=${formatSeconds(sourceStart)}:end=${formatSeconds(sourceEnd)},` +
        `asetpts=PTS-STARTPTS${clipAudioFilters},adelay=${startMs}|${startMs}${equalizeDuration}[${outLabel}]`,
    );
    sourceLabels.push(`[${outLabel}]`);
  });

  if (sourceLabels.length > 1) {
    filters.push(
      `${sourceLabels.join("")}amix=inputs=${sourceLabels.length}:duration=longest:dropout_transition=0,` +
        `volume=${sourceLabels.length}[aout]`,
    );
  }

  return filters;
}

/** 转场两侧先各自铺成整幅画面，才能逐像素混合。返回整幅画面的 label。 */
function buildTransitionClipFrame(
  resolved: ResolvedClip,
  sourceLabel: string,
  filters: string[],
  profile: NomiRenderManifestV1["profile"],
  fps: number,
  index: number,
): string {
  const clipKey = `${resolved.clip.id}_transition_${index}`;
  const segmentLabel = labelForClip(clipKey, "segment");
  const fittedLabel = labelForClip(clipKey, "fitted");
  const backgroundLabel = labelForClip(clipKey, "background");
  const fullLabel = labelForClip(clipKey, "full");
  const duration = secondsFromFrames(resolved.clip.endFrame - resolved.clip.startFrame, fps);
  const framing = resolveClipFraming(resolved.clip.transform);

  filters.push(placeOnTimeline(resolved.clip, sourceLabel, fps, segmentLabel, 0));
  filters.push(framingFilters(framing, profile.width, profile.height, segmentLabel, fittedLabel));
  filters.push(`color=${filmFrame.background}:size=${profile.width}x${profile.height}:rate=${fps}:duration=${formatSeconds(duration)}[${backgroundLabel}]`);
  const { x, y } = framingOverlayPosition(framing);
  filters.push(`[${backgroundLabel}][${fittedLabel}]overlay=x='${x}':y='${y}':eof_action=pass,format=${profile.pixelFormat}[${fullLabel}]`);
  return fullLabel;
}

// 视觉链：黑底 base + 逐单元（单个 clip 或一组转场）按取景 scale → 居中/偏移 overlay（所见即所得）。
// 输出未定型的视觉 label（[vcomposite] 或 [base]），format=pixelFormat 由 compile 收口到链尾一次
// （避免中间媒体奇数尺寸触发 yuv420p 报错）。返回 { filters, videoLabel }。
function buildVisualGraph(
  manifest: NomiRenderManifestV1,
  visualClips: ResolvedClip[],
  transitionGroups: VisualTransitionGroup[],
  windows: FrameWindow[],
  partial: boolean,
): { filters: string[]; videoLabel: string; inputs: FfmpegFiltergraphPlanInput[] } {
  const { profile } = manifest;
  const fps = manifest.timeline.fps;
  const durationSeconds = secondsFromFrames(windows.reduce((sum, window) => sum + window.endFrame - window.startFrame, 0), fps);
  const filters = [`color=${filmFrame.background}:size=${profile.width}x${profile.height}:rate=${fps}:duration=${formatSeconds(durationSeconds)}[base]`];
  const groupByClipId = new Map<string, VisualTransitionGroup>();
  transitionGroups.forEach((group) => group.clips.forEach((clip) => groupByClipId.set(clip.clip.id, group)));

  const units: VisualUnit[] = [];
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
      grouped: Boolean(group), fromFrame: 0,
      padFrames: [], blendFrames: [],
      clips: group?.clips ?? [resolved],
      transitions: group?.transitions ?? [],
    });
  }
  units.sort((left, right) => left.trackIndex - right.trackIndex || left.startFrame - right.startFrame || left.id.localeCompare(right.id));
  const shown = windows.flatMap((window, index) => units.flatMap((unit) => cropUnit(unit, window, windows.length > 1 || partial ? `w${index}_` : "")));
  units.splice(0, units.length, ...shown);
  // 一个素材一路输入；只画几帧时每格各开一路，才能各自跳到自己的那一秒。
  const inputs = buildInputs(units.flatMap((unit) => unit.clips), fps, partial);

  // A single FFmpeg input pad cannot safely feed multiple filter branches on
  // older Linux builds. Split repeated visual sources explicitly so a clip
  // reused later in the timeline cannot stall the export graph.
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

  const layers = units.map((unit) => {
    const [first, ...rest] = unit.clips;
    if (!unit.grouped) {
      const segmentLabel = labelForClip(first.clip.id, "segment");
      const fittedLabel = labelForClip(first.clip.id, "fitted");
      // 取景：按 contain/cover×scale 缩放（不补边），位置由下方 overlay 居中+偏移决定。
      const framing = resolveClipFraming(first.clip.transform);
      filters.push(placeOnTimeline(first.clip, sourceLabelForVisual(first), fps, segmentLabel));
      filters.push(framingFilters(framing, profile.width, profile.height, segmentLabel, fittedLabel));
      const { x, y } = framingOverlayPosition(framing);
      return { label: fittedLabel, position: `x='${x}':y='${y}'` };
    }
    let previousLabel = buildTransitionClipFrame(first, sourceLabelForVisual(first), filters, profile, fps, 0);
    if (rest.length === 0) {
      const only = labelForClip(unit.id, "only");
      filters.push(`[${previousLabel}]format=${TRANSITION_BLEND_FORMAT}[${only}]`);
      previousLabel = only;
    }
    const clock = unit.fromFrame > 0 ? `,setpts=N+${unit.fromFrame}` : "";
    rest.forEach((current, offset) => {
      const index = offset + 1;
      const currentLabel = buildTransitionClipFrame(current, sourceLabelForVisual(current), filters, profile, fps, index);
      const transition = unit.transitions[offset];
      const heldPrevious = labelForClip(`${unit.clips[offset].clip.id}_transition_held`, "video");
      const paddedCurrent = labelForClip(`${current.clip.id}_transition_padded`, "video");
      // 前一段放完后由 blend 的 eof_action=repeat 停在末帧，后一段用首帧垫到自己的起始帧。
      filters.push(`[${previousLabel}]format=${TRANSITION_BLEND_FORMAT}${clock}[${heldPrevious}]`);
      filters.push(`[${currentLabel}]tpad=start_mode=clone:start=${unit.padFrames[index]},format=${TRANSITION_BLEND_FORMAT}${clock}[${paddedCurrent}]`);
      const outputLabel = labelForClip(`${first.clip.id}_transition_blend`, String(index));
      const blend = transitionBlendExpression(
        transition.type,
        secondsFromFrames(unit.blendFrames[index], fps),
        secondsFromFrames(transition.durationFrames ?? DEFAULT_TRANSITION_FRAMES, fps),
      );
      filters.push(`[${heldPrevious}][${paddedCurrent}]blend=all_expr='${blend}':eof_action=repeat:shortest=0[${outputLabel}]`);
      previousLabel = outputLabel;
    });
    const timelineLabel = labelForClip(unit.id, "timeline");
    filters.push(`[${previousLabel}]setpts=N+${unit.startFrame}[${timelineLabel}]`);
    return { label: timelineLabel, position: "0:0" };
  });

  let baseLabel = "base";
  layers.forEach(({ label, position }, index) => {
    const outputLabel = index === layers.length - 1 ? "vcomposite" : `vstack${index}`;
    filters.push(`[${baseLabel}][${label}]overlay=${position}:shortest=0:eof_action=pass[${outputLabel}]`);
    baseLabel = outputLabel;
  });
  return { filters, videoLabel: baseLabel, inputs };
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
    ({ track, asset }) => isAudioTrack(track) || asset.kind === "audio" || (asset.kind === "video" && asset.hasAudio === true),
  );
  const audioFilters = buildAudioGraph(audioSources, fps, durationSeconds);
  const transitionResolution = collectVisualTransitionGroups(manifest.timeline.transitions, visualClips, fps);
  const partial = input.frames !== undefined;
  const windows = input.frames?.map((frame, at) => ({ startFrame: frame, endFrame: frame + 1, at })) ?? [{ startFrame: 0, endFrame: manifest.timeline.durationFrames, at: 0 }];
  const visual = buildVisualGraph(manifest, visualClips, transitionResolution.groups, windows, partial);
  const filters = visual.filters;

  // 整片：声音也要这些素材，输入照素材在时间轴上出现的先后排。
  const inputs = partial ? visual.inputs : buildInputs(resolvedClips, fps);
  let videoOutputLabel = "[vout]";
  const shownText = windows.flatMap((window) => textOverlays.flatMap((overlay) => {
    if (!partial) return [overlay];
    const startFrame = Math.max(overlay.startFrame, window.startFrame), endFrame = Math.min(overlay.endFrame, window.endFrame);
    return startFrame < endFrame ? [{ ...overlay, startFrame: window.at + startFrame - window.startFrame, endFrame: window.at + endFrame - window.startFrame }] : [];
  }));
  if (shownText.length > 0) {
    // 文字层接在视觉链尾（最上层），末条 overlay 收口 format=pixelFormat → [voutfinal]。
    const overlayGraph = buildTextOverlayGraph(
      shownText,
      inputs.length,
      visual.videoLabel,
      fps,
      partial ? windows.length : manifest.timeline.durationFrames,
      manifest.profile.pixelFormat,
    );
    filters.push(...overlayGraph.filters);
    inputs.push(...overlayGraph.inputs);
    videoOutputLabel = overlayGraph.videoLabel;
  } else {
    // 无文字：在视觉链尾统一定型一次（中间媒体可能奇数尺寸，不能逐 clip 转 yuv420p）。
    filters.push(`[${visual.videoLabel}]format=${manifest.profile.pixelFormat}[vout]`);
  }

  filters.push(...audioFilters);

  return {
    inputs,
    filterComplex: filters.join(";"),
    videoOutputLabel,
    audioOutputLabel: audioFilters.length > 0 ? "[aout]" : undefined,
    audioExpected: audioSources.some(({ clip }) => !clip.audio?.muted),
    warnings: transitionResolution.warnings,
  };
}
