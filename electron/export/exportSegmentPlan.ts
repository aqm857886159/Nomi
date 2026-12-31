// 视觉轨分段计划与接缝滤镜发射器：把单条视觉轨切成互不重叠的「空档 / 片段主体 / 转场接缝」，
// 让未触碰转场的主体帧跳过转场混合直通 concat，并记录每段主体是否满足无损流拷贝条件。
import { DEFAULT_TRANSITION_FRAMES } from "../shared/timeline/transitionRules";
import {
  BT709_SETPARAMS,
  buildBlackFrameSource,
  buildColorNormalizeScaleFilter,
  classifyInputColor,
} from "./colorNormalize";
import type { NomiRenderAsset, NomiRenderClip, NomiRenderTransition } from "./exportManifest";
import type { ExportProfile } from "./exportTypes";
import { formatNumber, formatSeconds, secondsFromFrames } from "./ffmpegGraphPrimitives";

export type SegmentClipRef<TClip extends { clip: NomiRenderClip; asset: NomiRenderAsset } = { clip: NomiRenderClip; asset: NomiRenderAsset }> = TClip;

export type VisualTrackUnit<TClip extends SegmentClipRef = SegmentClipRef> = {
  id: string;
  trackIndex: number;
  startFrame: number;
  grouped: boolean;
  clips: TClip[];
  transitions: NomiRenderTransition[];
};

export type PlannedGapSegment = {
  kind: "gap";
  startFrame: number;
  endFrame: number;
};

export type PlannedBodySegment<TClip extends SegmentClipRef = SegmentClipRef> = {
  kind: "body";
  startFrame: number;
  endFrame: number;
  entry: TClip;
  /** 本段主体相对片段自身起点的帧偏移（紧跟转场之后时 = 上一段转场的 durationFrames）。 */
  clipOffsetFrames: number;
  streamCopyEligible: boolean;
  reencodeReasons: string[];
};

export type PlannedSeamSegment<TClip extends SegmentClipRef = SegmentClipRef> = {
  kind: "seam";
  startFrame: number;
  endFrame: number;
  transition: NomiRenderTransition;
  durationFrames: number;
  from: TClip;
  to: TClip;
};

export type PlannedVisualSegment<TClip extends SegmentClipRef = SegmentClipRef> =
  | PlannedGapSegment
  | PlannedBodySegment<TClip>
  | PlannedSeamSegment<TClip>;

export type VisualTrackSegmentPlan<TClip extends SegmentClipRef = SegmentClipRef> = {
  canConcatSequentially: boolean;
  allSegmentsStreamCopyEligible: boolean;
  segments: PlannedVisualSegment<TClip>[];
  stats: {
    totalFrames: number;
    bodyFrames: number;
    seamFrames: number;
    gapFrames: number;
    streamCopyEligibleFrames: number;
  };
};

type OverlayRange = { startFrame: number; endFrame: number };

export type ClipFraming = {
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
export function readManifestFraming(transform: NomiRenderClip["transform"]): ClipFraming {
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

export function isSimpleFraming(framing: ClipFraming): boolean {
  return framing.scale === 1 && framing.offsetX === 0 && framing.offsetY === 0;
}

export function framingOverlayPosition(framing: ClipFraming): { x: string; y: string } {
  return {
    x: `(main_w-overlay_w)/2+(${formatNumber(framing.offsetX)})*main_w`,
    y: `(main_h-overlay_h)/2+(${formatNumber(framing.offsetY)})*main_h`,
  };
}

export function labelForClip(clipId: string, suffix: string): string {
  return `clip_${clipId.replace(/[^a-zA-Z0-9_]/g, "_")}_${suffix}`;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

/** `settb` 必须给整数比（29.97 写成 `1/29.97` 会被部分版本拒掉；折成 `100/2997` 精确无误差）。 */
export function frameTimebase(fps: number): string {
  if (Number.isInteger(fps)) return `1/${fps}`;
  const denominator = Math.round(fps * 1_000);
  const numerator = 1_000;
  const divisor = gcd(numerator, denominator);
  return `${numerator / divisor}/${denominator / divisor}`;
}

/**
 * `fps=` 滤镜使用与 `frameTimebase(fps)` 互为精确倒数的整数比（如 29.97 → `2997/100`）：
 * FFmpeg 7.0+ 的 `setpts` 会将 `outlink->frame_rate` 清空为 `1/0`，而 `xfade` 强制要求两路输入
 * 具备一致的常数 `frame_rate` 且 `time_base = 1/frame_rate`。
 */
function frameRateRational(fps: number): string {
  if (Number.isInteger(fps)) return String(fps);
  const numerator = Math.round(fps * 1_000);
  const denominator = 1_000;
  const divisor = gcd(numerator, denominator);
  return `${numerator / divisor}/${denominator / divisor}`;
}

/** 叠在主行上面的转场多带一层透明度，先乘进颜色里：同一条算式连透明度一起混，没画面的地方一直露着下面那行，不闪黑。 */
const CLEAR_BLEND_FORMAT = "gbrap";

/** 构造精确帧数的合法 BT.709 黑场段（用 `len + 1` 生成再 `trim=end_frame=len` 杜绝 29.97fps 取整少帧）。 */
export function emitExactBlackSegment(options: {
  width: number;
  height: number;
  fps: number;
  frames: number;
  label: string;
  backgroundColor: string;
  filters: string[];
}): void {
  const { width, height, fps, frames, label, backgroundColor, filters } = options;
  const tb = frameTimebase(fps);
  const raw = `${label}_raw`;
  filters.push(
    buildBlackFrameSource(width, height, fps, formatSeconds(secondsFromFrames(frames + 1, fps)), raw, backgroundColor),
  );
  filters.push(`[${raw}]trim=end_frame=${frames},settb=${tb},setpts=N[${label}]`);
}

/** 构造精确帧数的全透明 RGBA 段（用于叠在主行上面的 `over` 视觉轨，不遮挡下层画面）。 */
export function emitExactClearSegment(options: {
  width: number;
  height: number;
  fps: number;
  frames: number;
  label: string;
  backgroundColor: string;
  filters: string[];
}): void {
  const { width, height, fps, frames, label, backgroundColor, filters } = options;
  const tb = frameTimebase(fps);
  filters.push(
    `color=${backgroundColor}@0:size=${width}x${height}:rate=${fps}:duration=${formatSeconds(secondsFromFrames(frames + 1, fps))},` +
      `format=rgba,trim=end_frame=${frames},settb=${tb},setpts=N[${label}]`,
  );
}

/** 将已落位的片段流（`segmentLabel`）归一成精确 `W×H`、`yuv420p`、BT.709 `tv`、时基 `tb`、从第 0 帧起排的整幅画面。 */
export function emitFramedSegment(options: {
  segmentLabel: string;
  clip: NomiRenderClip;
  asset: NomiRenderAsset;
  durationFrames: number;
  fps: number;
  profile: ExportProfile;
  backgroundColor: string;
  key: string;
  filters: string[];
}): string {
  const { segmentLabel, clip, asset, durationFrames, fps, profile, backgroundColor, key, filters } = options;
  const tb = frameTimebase(fps);
  const framing = readManifestFraming(clip.transform);
  const readyLabel = labelForClip(key, "ready");

  if (isSimpleFraming(framing)) {
    const scaleFilter = buildColorNormalizeScaleFilter({
      asset,
      width: profile.width,
      height: profile.height,
      forceAspectRatio: framing.fit === "cover" ? "increase" : "decrease",
      divisibleBy2: framing.fit === "contain",
    });
    const fitStep = framing.fit === "cover"
      ? `crop=${profile.width}:${profile.height}`
      : `pad=${profile.width}:${profile.height}:(ow-iw)/2:(oh-ih)/2:color=${backgroundColor}`;
    filters.push(
      `[${segmentLabel}]${scaleFilter},${fitStep},setsar=1,format=${profile.pixelFormat},${BT709_SETPARAMS},settb=${tb},setpts=N[${readyLabel}]`,
    );
    return readyLabel;
  }

  const fittedLabel = labelForClip(key, "fitted");
  const bgLabel = labelForClip(key, "bg");
  const scaleFilter = buildColorNormalizeScaleFilter({
    asset,
    width: Math.round(profile.width * framing.scale),
    height: Math.round(profile.height * framing.scale),
    forceAspectRatio: framing.fit === "cover" ? "increase" : "decrease",
  });
  filters.push(`[${segmentLabel}]${scaleFilter}[${fittedLabel}]`);
  emitExactBlackSegment({
    width: profile.width,
    height: profile.height,
    fps,
    frames: durationFrames,
    label: bgLabel,
    backgroundColor,
    filters,
  });
  const { x, y } = framingOverlayPosition(framing);
  filters.push(
    `[${bgLabel}][${fittedLabel}]overlay=x='${x}':y='${y}':eof_action=pass,setsar=1,format=${profile.pixelFormat},${BT709_SETPARAMS},settb=${tb},setpts=N[${readyLabel}]`,
  );
  return readyLabel;
}

/**
 * 仅对 `durationFrames` 帧接缝窗执行转场（全片其余主体帧零混合、零 `gbrp`、零 `blend=all_expr`）：
 * - `dissolve`：接缝窗内转 `yuv444p` + `xfade=transition=fade`（与预览 `p = k/D` 逐帧一致）；
 * - `fade`：接缝窗内用原生 `fade=t=out` + `fade=t=in` 压到合法 BT.709 Limited 黑位（`Y=16, U=128, V=128`）。
 */
export function emitSeamTransition(options: {
  fromTailLabel: string;
  toHeadLabel: string;
  transition: NomiRenderTransition;
  durationFrames: number;
  fps: number;
  profile: ExportProfile;
  backgroundColor: string;
  seamKey: string;
  outLabel: string;
  filters: string[];
  /** 叠在主行上面的转场：保留透明通道并在预乘 `gbrap` 混合，避免过黑闪黑或遮挡下层。 */
  clear?: boolean;
}): void {
  const { fromTailLabel, toHeadLabel, transition, durationFrames, fps, profile, backgroundColor, seamKey, outLabel, filters, clear = false } = options;
  const tb = frameTimebase(fps);

  if (clear) {
    const fromPre = labelForClip(seamKey, "clear_from");
    const toPre = labelForClip(seamKey, "clear_to");
    const duration = formatSeconds(secondsFromFrames(durationFrames, fps));
    // Escape the expression commas because they are filtergraph separators.
    const progress = `max(0\\,min(1\\,T/${duration}))`;
    const blend = transition.type === "fade"
      ? `if(lt(${progress}\\,0.5)\\,A*(1-2*${progress})\\,B*(2*${progress}-1))`
      : `A*(1-${progress})+B*${progress}`;
    filters.push(`[${fromTailLabel}]format=${CLEAR_BLEND_FORMAT},premultiply=inplace=1,settb=${tb},setpts=N[${fromPre}]`);
    filters.push(`[${toHeadLabel}]format=${CLEAR_BLEND_FORMAT},premultiply=inplace=1,settb=${tb},setpts=N[${toPre}]`);
    // 混完把颜色还原成没乘过透明度的：overlay 按亮度色度叠已经乘过的，会把整幅压暗一截。
    filters.push(`[${fromPre}][${toPre}]blend=all_expr='${blend}':eof_action=repeat:shortest=0,unpremultiply=inplace=1,format=rgba,settb=${tb},setpts=N[${outLabel}]`);
    return;
  }

  if (transition.type === "fade") {
    const halfOut = Math.ceil(durationFrames / 2);
    const halfIn = durationFrames - halfOut;
    const halfDur = formatSeconds(secondsFromFrames(durationFrames / 2, fps));
    const p1 = labelForClip(seamKey, "fade_out");
    filters.push(
      `[${fromTailLabel}]trim=start_frame=0:end_frame=${halfOut},settb=${tb},setpts=N,` +
        `fade=t=out:st=0:d=${halfDur}:color=${backgroundColor}[${p1}]`,
    );
    if (halfIn <= 0) {
      filters.push(`[${p1}]format=${profile.pixelFormat},${BT709_SETPARAMS},settb=${tb},setpts=N[${outLabel}]`);
      return;
    }
    const p2 = labelForClip(seamKey, "fade_in");
    filters.push(
      `[${toHeadLabel}]trim=start_frame=${halfOut}:end_frame=${durationFrames},settb=${tb},setpts=N+${halfOut},` +
        `fade=t=in:st=${halfDur}:d=${halfDur}:color=${backgroundColor},setpts=N[${p2}]`,
    );
    filters.push(
      `[${p1}][${p2}]concat=n=2:v=1:a=0,settb=${tb},setpts=N,format=${profile.pixelFormat},${BT709_SETPARAMS}[${outLabel}]`,
    );
    return;
  }

  const rate = frameRateRational(fps);
  const from444 = labelForClip(seamKey, "xf_from");
  const to444 = labelForClip(seamKey, "xf_to");
  filters.push(`[${fromTailLabel}]format=yuv444p,${BT709_SETPARAMS},settb=${tb},setpts=N,fps=${rate}:start_time=0:round=near[${from444}]`);
  filters.push(`[${toHeadLabel}]format=yuv444p,${BT709_SETPARAMS},settb=${tb},setpts=N,fps=${rate}:start_time=0:round=near[${to444}]`);
  filters.push(
    `[${from444}][${to444}]xfade=transition=fade:duration=${formatSeconds(secondsFromFrames(durationFrames, fps))}:offset=0,` +
      `trim=end_frame=${durationFrames},settb=${tb},setpts=N,format=${profile.pixelFormat},${BT709_SETPARAMS}[${outLabel}]`,
  );
}

/**
 * 评估一段未经过转场的主体片段在物理上是否满足 H.264 BT.709 无损流拷贝条件。
 * 只要任意一项不满足（含未标 BT.709、full-range、非 H.264、非首帧切点、尺寸/帧率不符、有字幕或叠加轨），
 * 就标明原因并走色彩归一重编码。
 */
export function evaluateBodyStreamCopyEligibility(input: {
  clip: NomiRenderClip;
  asset: NomiRenderAsset;
  clipOffsetFrames: number;
  startFrame: number;
  endFrame: number;
  profile: ExportProfile;
  textOverlays: readonly OverlayRange[];
  hasMultipleVisualTracks: boolean;
}): { eligible: boolean; reasons: string[] } {
  const { clip, asset, clipOffsetFrames, startFrame, endFrame, profile, textOverlays, hasMultipleVisualTracks } = input;
  const reasons: string[] = [];

  if (hasMultipleVisualTracks) reasons.push("multi_visual_track");
  if (textOverlays.some((overlay) => overlay.startFrame < endFrame && overlay.endFrame > startFrame)) {
    reasons.push("text_overlay_active");
  }
  if (asset.kind !== "video") {
    reasons.push("non_video_asset");
  } else {
    if (asset.videoCodec?.toLowerCase() !== "h264") reasons.push("codec_mismatch");
    if (asset.width !== profile.width || asset.height !== profile.height) reasons.push("resolution_mismatch");
    if (asset.fps === undefined || Math.abs(asset.fps - profile.fps) >= 0.01) reasons.push("fps_mismatch");
    if (!classifyInputColor(asset).isAlreadyTargetBt709Tv) reasons.push("color_normalization_required");
  }
  if (!isSimpleFraming(readManifestFraming(clip.transform))) reasons.push("framing_transform_active");
  if ((clip.sourceStartFrame ?? 0) + clipOffsetFrames > 0) reasons.push("non_zero_source_trim");

  return { eligible: reasons.length === 0, reasons };
}

/**
 * 把同一条视觉轨上已排序的视觉单元（单个片段或连续转场组）拆分为按时间轴严格顺排的
 * `gap / body / seam` 段列表。若轨内存在重叠片段，返回 `canConcatSequentially = false`
 * 交由 overlay 叠加路径保底。
 */
export function planVisualTrackSegments<TClip extends SegmentClipRef>(input: {
  units: readonly VisualTrackUnit<TClip>[];
  durationFrames: number;
  profile: ExportProfile;
  textOverlays?: readonly OverlayRange[];
  hasMultipleVisualTracks?: boolean;
  defaultTransitionFrames?: number;
}): VisualTrackSegmentPlan<TClip> {
  const {
    units,
    durationFrames,
    profile,
    textOverlays = [],
    hasMultipleVisualTracks = false,
    defaultTransitionFrames = DEFAULT_TRANSITION_FRAMES,
  } = input;

  const segments: PlannedVisualSegment<TClip>[] = [];
  let cursor = 0;

  for (const unit of units) {
    if (unit.clips.length === 0) continue;
    const unitStart = unit.clips[0].clip.startFrame;
    if (unitStart < cursor) {
      return {
        canConcatSequentially: false,
        allSegmentsStreamCopyEligible: false,
        segments: [],
        stats: { totalFrames: durationFrames, bodyFrames: 0, seamFrames: 0, gapFrames: 0, streamCopyEligibleFrames: 0 },
      };
    }
    if (unitStart > cursor) {
      segments.push({ kind: "gap", startFrame: cursor, endFrame: unitStart });
      cursor = unitStart;
    }

    unit.clips.forEach((entry, index) => {
      const incoming = index > 0 ? unit.transitions[index - 1] : undefined;
      let clipOffsetFrames = 0;

      if (incoming) {
        const seamDuration = incoming.durationFrames ?? defaultTransitionFrames;
        const seamStart = entry.clip.startFrame;
        const seamEnd = Math.min(entry.clip.endFrame, seamStart + seamDuration);
        if (seamEnd > seamStart) {
          segments.push({
            kind: "seam",
            startFrame: seamStart,
            endFrame: seamEnd,
            transition: incoming,
            durationFrames: seamEnd - seamStart,
            from: unit.clips[index - 1],
            to: entry,
          });
          clipOffsetFrames = seamEnd - seamStart;
          cursor = seamEnd;
        }
      }

      const bodyStart = entry.clip.startFrame + clipOffsetFrames;
      const bodyEnd = entry.clip.endFrame;
      if (bodyEnd > bodyStart) {
        const copy = evaluateBodyStreamCopyEligibility({
          clip: entry.clip,
          asset: entry.asset,
          clipOffsetFrames,
          startFrame: bodyStart,
          endFrame: bodyEnd,
          profile,
          textOverlays,
          hasMultipleVisualTracks,
        });
        segments.push({
          kind: "body",
          startFrame: bodyStart,
          endFrame: bodyEnd,
          entry,
          clipOffsetFrames,
          streamCopyEligible: copy.eligible,
          reencodeReasons: copy.reasons,
        });
        cursor = bodyEnd;
      }
    });
  }

  if (cursor < durationFrames) {
    segments.push({ kind: "gap", startFrame: cursor, endFrame: durationFrames });
  }

  let bodyFrames = 0;
  let seamFrames = 0;
  let gapFrames = 0;
  let streamCopyEligibleFrames = 0;
  for (const segment of segments) {
    const length = segment.endFrame - segment.startFrame;
    if (segment.kind === "body") {
      bodyFrames += length;
      if (segment.streamCopyEligible) streamCopyEligibleFrames += length;
    } else if (segment.kind === "seam") {
      seamFrames += length;
    } else {
      gapFrames += length;
    }
  }

  const allSegmentsStreamCopyEligible =
    segments.length > 0 && segments.every((segment) => segment.kind === "body" && segment.streamCopyEligible);

  return {
    canConcatSequentially: true,
    allSegmentsStreamCopyEligible,
    segments,
    stats: {
      totalFrames: durationFrames,
      bodyFrames,
      seamFrames,
      gapFrames,
      streamCopyEligibleFrames,
    },
  };
}

export type PlaceSegmentClip<TClip extends SegmentClipRef> = (options: {
  entry: TClip;
  range: { startFrame: number; endFrame: number; sourceStartFrame?: number };
  key: string;
}) => string;

/** 将一条可顺序拼接的分段计划编译为单条 `concat` 流，每段素材只解码归一一次。 */
export function emitSequentialPlanStream<TClip extends SegmentClipRef>(options: {
  plan: VisualTrackSegmentPlan<TClip>;
  placeClip: PlaceSegmentClip<TClip>;
  fps: number;
  profile: ExportProfile;
  backgroundColor: string;
  prefix: string;
  outLabel: string;
  filters: string[];
  clear?: boolean;
}): void {
  const { plan, placeClip, fps, profile, backgroundColor, prefix, outLabel, filters, clear = false } = options;
  const tb = frameTimebase(fps);

  const clipConsumerCount = new Map<string, number>();
  const clipRefById = new Map<string, TClip>();
  const countUse = (entry: TClip) => {
    clipRefById.set(entry.clip.id, entry);
    clipConsumerCount.set(entry.clip.id, (clipConsumerCount.get(entry.clip.id) ?? 0) + 1);
  };
  for (const segment of plan.segments) {
    if (segment.kind === "body") countUse(segment.entry);
    else if (segment.kind === "seam") {
      countUse(segment.from);
      countUse(segment.to);
    }
  }

  const clipBranches = new Map<string, string[]>();
  for (const [clipId, count] of clipConsumerCount) {
    const entry = clipRefById.get(clipId)!;
    const ready = placeClip({ entry, range: entry.clip, key: `${prefix}${clipId}` });
    if (count === 1) {
      clipBranches.set(clipId, [ready]);
    } else {
      const names = Array.from({ length: count }, (_, idx) => labelForClip(`${prefix}${clipId}`, `use${idx}`));
      filters.push(`[${ready}]split=${count}${names.map((n) => `[${n}]`).join("")}`);
      clipBranches.set(clipId, names);
    }
  }

  const takeBranch = (clipId: string): string => clipBranches.get(clipId)!.shift()!;
  const segmentLabels: string[] = [];

  plan.segments.forEach((segment, segIndex) => {
    const segLabel = `${prefix}seg_${segIndex}`;
    const len = segment.endFrame - segment.startFrame;

    if (segment.kind === "gap") {
      const emitGap = clear ? emitExactClearSegment : emitExactBlackSegment;
      emitGap({ width: profile.width, height: profile.height, fps, frames: len, label: segLabel, backgroundColor, filters });
      segmentLabels.push(segLabel);
      return;
    }

    if (segment.kind === "body") {
      const branch = takeBranch(segment.entry.clip.id);
      const fullClipLen = segment.entry.clip.endFrame - segment.entry.clip.startFrame;
      if (segment.clipOffsetFrames === 0 && len === fullClipLen) {
        segmentLabels.push(branch);
      } else {
        filters.push(`[${branch}]trim=start_frame=${segment.clipOffsetFrames}:end_frame=${segment.clipOffsetFrames + len},settb=${tb},setpts=N[${segLabel}]`);
        segmentLabels.push(segLabel);
      }
      return;
    }

    const fromBranch = takeBranch(segment.from.clip.id);
    const toBranch = takeBranch(segment.to.clip.id);
    const fromLen = segment.from.clip.endFrame - segment.from.clip.startFrame;
    const fromTail = labelForClip(`${prefix}seam_${segIndex}`, "from_tail");
    const toHead = labelForClip(`${prefix}seam_${segIndex}`, "to_head");
    const clonePad = segment.durationFrames > 1 ? `,tpad=stop_mode=clone:stop=${segment.durationFrames - 1}` : "";
    filters.push(`[${fromBranch}]trim=start_frame=${fromLen - 1}:end_frame=${fromLen},settb=${tb},setpts=N${clonePad},setpts=N[${fromTail}]`);
    filters.push(`[${toBranch}]trim=start_frame=0:end_frame=${segment.durationFrames},settb=${tb},setpts=N[${toHead}]`);
    emitSeamTransition({
      fromTailLabel: fromTail,
      toHeadLabel: toHead,
      transition: segment.transition,
      durationFrames: segment.durationFrames,
      fps,
      profile,
      backgroundColor,
      seamKey: `${prefix}seam_${segIndex}`,
      outLabel: segLabel,
      filters,
      clear,
    });
    segmentLabels.push(segLabel);
  });

  if (segmentLabels.length === 1) {
    filters.push(`[${segmentLabels[0]}]null[${outLabel}]`);
    return;
  }
  filters.push(`${segmentLabels.map((label) => `[${label}]`).join("")}concat=n=${segmentLabels.length}:v=1:a=0,settb=${tb},setpts=N[${outLabel}]`);
}

/** 联系表抽帧：将视觉轨分段计划与请求窗口求交，输出逐窗拼接的画面标签数组。 */
export function emitPartialBaseWindows<TClip extends SegmentClipRef>(options: {
  plan: VisualTrackSegmentPlan<TClip>;
  windows: readonly { startFrame: number; endFrame: number; at: number }[];
  placePartialClip: (entry: TClip, range: { startFrame: number; endFrame: number; sourceStartFrame: number }, key: string) => string;
  fps: number;
  profile: ExportProfile;
  backgroundColor: string;
  filters: string[];
  prefix?: string;
  clear?: boolean;
}): string[] {
  const { plan, windows, placePartialClip, fps, profile, backgroundColor, filters, prefix = "pw", clear = false } = options;
  const tb = frameTimebase(fps);
  const labels: string[] = [];
  if (!plan.canConcatSequentially) return labels;

  windows.forEach((window, wIndex) => {
    plan.segments.forEach((segment, sIndex) => {
      const begin = Math.max(window.startFrame, segment.startFrame);
      const end = Math.min(window.endFrame, segment.endFrame);
      if (begin >= end) return;
      const len = end - begin;
      const segLabel = `${prefix}${wIndex}_s${sIndex}`;

      if (segment.kind === "gap") {
        const emitGap = clear ? emitExactClearSegment : emitExactBlackSegment;
        emitGap({ width: profile.width, height: profile.height, fps, frames: len, label: segLabel, backgroundColor, filters });
        labels.push(segLabel);
        return;
      }
      if (segment.kind === "body") {
        const sourceStart = (segment.entry.clip.sourceStartFrame ?? 0) + segment.clipOffsetFrames + (begin - segment.startFrame);
        labels.push(placePartialClip(segment.entry, { startFrame: 0, endFrame: len, sourceStartFrame: sourceStart }, segLabel));
        return;
      }

      const fromLen = segment.from.clip.endFrame - segment.from.clip.startFrame;
      const fromLastSource = (segment.from.clip.sourceStartFrame ?? 0) + fromLen - 1;
      const toSourceStart = segment.to.clip.sourceStartFrame ?? 0;
      const fromOne = placePartialClip(segment.from, { startFrame: 0, endFrame: 1, sourceStartFrame: fromLastSource }, `${segLabel}_from`);
      const fromTail = `${segLabel}_from_tail`;
      const clonePad = segment.durationFrames > 1 ? `,tpad=stop_mode=clone:stop=${segment.durationFrames - 1}` : "";
      filters.push(`[${fromOne}]settb=${tb},setpts=N${clonePad},setpts=N[${fromTail}]`);
      const toHead = placePartialClip(segment.to, { startFrame: 0, endFrame: segment.durationFrames, sourceStartFrame: toSourceStart }, `${segLabel}_to`);
      const fullSeam = `${segLabel}_full`;
      emitSeamTransition({
        fromTailLabel: fromTail,
        toHeadLabel: toHead,
        transition: segment.transition,
        durationFrames: segment.durationFrames,
        fps,
        profile,
        backgroundColor,
        seamKey: segLabel,
        outLabel: fullSeam,
        filters,
        clear,
      });
      const offsetInSeam = begin - segment.startFrame;
      filters.push(`[${fullSeam}]trim=start_frame=${offsetInSeam}:end_frame=${offsetInSeam + len},settb=${tb},setpts=N[${segLabel}]`);
      labels.push(segLabel);
    });
  });
  return labels;
}
