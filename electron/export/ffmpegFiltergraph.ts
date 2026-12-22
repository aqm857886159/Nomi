import type { NomiRenderAsset, NomiRenderClip, NomiRenderManifestV1, NomiRenderTrack, NomiRenderTransition } from "./exportManifest";
import {
  FfmpegFiltergraphError,
  formatNumber,
  formatSeconds,
  loopedStillInput,
  secondsFromFrames,
  type FfmpegFiltergraphPlanInput,
} from "./ffmpegGraphPrimitives";
import { buildTextOverlayGraph, type FfmpegTextOverlayInput } from "./ffmpegTextOverlayGraph";

export type FfmpegFiltergraphInput = {
  manifest: NomiRenderManifestV1;
  textOverlays?: FfmpegTextOverlayInput[];
};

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

function buildInputs(resolvedClips: ResolvedClip[], fps: number): FfmpegFiltergraphPlanInput[] {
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

/**
 * 一段画面在滤镜图里的唯一写法：恰好「结束帧 − 起始帧」张，第一张落在 `startFrame`。
 *
 * 显示哪一帧只由整数帧决定，不用 overlay 的 `enable`：那个开关两路输入共用，后到的一路会用
 * 自己的 n / t 重算它（FFmpeg 6.1.1 avfilter.c `consume_update`），切点上就露出白底。
 * 流本身不多不少，流里没有的帧自然露底板。
 *
 * - `round=up`：第 n 格放「不晚于 n/fps 的最近一张」，和预览定位到那一刻看到的同一张。
 *   先提前 1 毫秒，是因为 mkv / webm 只存整毫秒，不让取整把本该到的那张推迟一格。
 * - `tpad`：素材不够长就停在最后一张，由 `trim` 收在结束帧。
 */
function placeOnTimeline({ clip, asset }: ResolvedClip, sourceLabel: string, fps: number, startFrame: number, outLabel: string): string {
  if (asset.kind !== "image" && asset.kind !== "video") {
    throw new FfmpegFiltergraphError("unsupported_clip", `Asset ${asset.id} is not visual`);
  }
  const sourceStart = clip.sourceStartFrame ?? 0;
  const sourceEnd = sourceStart + clip.endFrame - clip.startFrame;
  return `${sourceLabel}settb=AVTB,setpts=PTS-1000,fps=${fps}:start_time=0:round=up,tpad=stop_mode=clone:stop=-1,` +
    `trim=start_frame=${sourceStart}:end_frame=${sourceEnd},setpts=N+${startFrame}[${outLabel}]`;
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

  filters.push(placeOnTimeline(resolved, sourceLabel, fps, 0, segmentLabel));
  filters.push(framingFilters(framing, profile.width, profile.height, segmentLabel, fittedLabel));
  filters.push(`color=white:size=${profile.width}x${profile.height}:rate=${fps}:duration=${formatSeconds(duration)}[${backgroundLabel}]`);
  const { x, y } = framingOverlayPosition(framing);
  filters.push(`[${backgroundLabel}][${fittedLabel}]overlay=x='${x}':y='${y}':eof_action=pass,format=${profile.pixelFormat}[${fullLabel}]`);
  return fullLabel;
}

// 视觉链：白底 base + 逐单元（单个 clip 或一组转场）按取景 scale → 居中/偏移 overlay（所见即所得）。
// 输出未定型的视觉 label（[vcomposite] 或 [base]），format=pixelFormat 由 compile 收口到链尾一次
// （避免中间媒体奇数尺寸触发 yuv420p 报错）。返回 { filters, videoLabel }。
function buildVisualGraph(
  manifest: NomiRenderManifestV1,
  visualClips: ResolvedClip[],
  transitionGroups: VisualTransitionGroup[],
): { filters: string[]; videoLabel: string } {
  const { profile } = manifest;
  const fps = manifest.timeline.fps;
  const durationSeconds = secondsFromFrames(manifest.timeline.durationFrames, fps);
  // 白底 = 与预览舞台一致（--nomi-paper 纯白）；contain 留白边、cover 铺满，三引擎统一。
  const filters = [`color=white:size=${profile.width}x${profile.height}:rate=${fps}:duration=${formatSeconds(durationSeconds)}[base]`];
  const groupByClipId = new Map<string, VisualTransitionGroup>();
  transitionGroups.forEach((group) => group.clips.forEach((clip) => groupByClipId.set(clip.clip.id, group)));

  const units: VisualUnit[] = [];
  const seenGroups = new Set<VisualTransitionGroup>();
  for (const resolved of visualClips) {
    const group = groupByClipId.get(resolved.clip.id);
    if (group && seenGroups.has(group)) continue;
    if (group) seenGroups.add(group);
    const first = group?.clips[0] ?? resolved;
    units.push({
      id: group ? `transition_${first.clip.id}` : first.clip.id,
      trackIndex: first.trackIndex,
      startFrame: first.clip.startFrame,
      clips: group?.clips ?? [resolved],
      transitions: group?.transitions ?? [],
    });
  }
  units.sort((left, right) => left.trackIndex - right.trackIndex || left.startFrame - right.startFrame || left.id.localeCompare(right.id));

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
    if (rest.length === 0) {
      const segmentLabel = labelForClip(first.clip.id, "segment");
      const fittedLabel = labelForClip(first.clip.id, "fitted");
      // 取景：按 contain/cover×scale 缩放（不补边），位置由下方 overlay 居中+偏移决定。
      const framing = resolveClipFraming(first.clip.transform);
      filters.push(placeOnTimeline(first, sourceLabelForVisual(first), fps, unit.startFrame, segmentLabel));
      filters.push(framingFilters(framing, profile.width, profile.height, segmentLabel, fittedLabel));
      const { x, y } = framingOverlayPosition(framing);
      return { label: fittedLabel, position: `x='${x}':y='${y}'` };
    }
    let previousLabel = buildTransitionClipFrame(first, sourceLabelForVisual(first), filters, profile, fps, 0);
    let elapsedFrames = first.clip.endFrame - first.clip.startFrame;
    rest.forEach((current, offset) => {
      const index = offset + 1;
      const currentLabel = buildTransitionClipFrame(current, sourceLabelForVisual(current), filters, profile, fps, index);
      const transition = unit.transitions[offset];
      const currentFrames = current.clip.endFrame - current.clip.startFrame;
      const heldPrevious = labelForClip(`${unit.clips[offset].clip.id}_transition_held`, "video");
      const paddedCurrent = labelForClip(`${current.clip.id}_transition_padded`, "video");
      // 前一段放完后由 blend 的 eof_action=repeat 停在末帧，后一段用首帧垫到自己的起始帧。
      filters.push(`[${previousLabel}]format=${TRANSITION_BLEND_FORMAT}[${heldPrevious}]`);
      filters.push(`[${currentLabel}]tpad=start_mode=clone:start=${elapsedFrames},format=${TRANSITION_BLEND_FORMAT}[${paddedCurrent}]`);
      const outputLabel = labelForClip(`${first.clip.id}_transition_blend`, String(index));
      const blend = transitionBlendExpression(
        transition.type,
        secondsFromFrames(elapsedFrames, fps),
        secondsFromFrames(transition.durationFrames ?? DEFAULT_TRANSITION_FRAMES, fps),
      );
      filters.push(`[${heldPrevious}][${paddedCurrent}]blend=all_expr='${blend}':eof_action=repeat:shortest=0[${outputLabel}]`);
      previousLabel = outputLabel;
      elapsedFrames += currentFrames;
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
  return { filters, videoLabel: baseLabel };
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

  const audioSources = manifest.profile.audioCodec === "none" ? [] : resolvedClips.filter(
    ({ track, asset }) => isAudioTrack(track) || asset.kind === "audio" || (asset.kind === "video" && asset.hasAudio === true),
  );
  const audioFilters = buildAudioGraph(audioSources, fps, durationSeconds);
  const transitionResolution = collectVisualTransitionGroups(manifest.timeline.transitions, visualClips, fps);
  const visual = buildVisualGraph(manifest, visualClips, transitionResolution.groups);
  const filters = visual.filters;

  const inputs = buildInputs(resolvedClips, fps);
  let videoOutputLabel = "[vout]";
  if (textOverlays.length > 0) {
    // 文字层接在视觉链尾（最上层），末条 overlay 收口 format=pixelFormat → [voutfinal]。
    const overlayGraph = buildTextOverlayGraph(
      textOverlays,
      inputs.length,
      visual.videoLabel,
      fps,
      durationSeconds,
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
