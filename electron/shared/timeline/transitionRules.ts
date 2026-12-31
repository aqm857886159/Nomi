import type { TimelineTransitionType } from "./transitionTypes";

/** 没写时长的转场默认长度（帧）：时间轴、预览、导出、联系表与剪映草稿统一读这一处。 */
export const DEFAULT_TRANSITION_FRAMES = 15;

export type TransitionLegalityReason =
  | "missing_endpoint"
  | "non_visual"
  | "different_track"
  | "wrong_order"
  | "not_contiguous"
  | "invalid_duration"
  | "duplicate_connection";

export type TransitionClipSpan = {
  startFrame: number;
  endFrame: number;
};

export type TransitionClipLike = TransitionClipSpan & {
  id: string;
  /** 仅音频片段传 false；不传按轨道视觉属性判。 */
  isVisual?: boolean;
};

export type TransitionTrackLike<TClip extends TransitionClipLike = TransitionClipLike> = {
  id: string;
  /** 仅音频轨传 false；默认视为视觉轨。 */
  isVisual?: boolean;
  clips: readonly TClip[];
};

export type TransitionLike = {
  fromClipId: string;
  toClipId: string;
  type: TimelineTransitionType;
  durationFrames?: number;
};

export type EvaluatedTransition<
  TClip extends TransitionClipLike = TransitionClipLike,
  TTransition extends TransitionLike = TransitionLike,
> = {
  transition: TTransition;
  placementTrackId: string | null;
  boundaryFrame: number;
  connected: boolean;
  from: TClip | null;
  to: TClip | null;
  durationFrames: number | null;
  /** 为什么不起作用；空的就是预览、导出、联系表里都会有。 */
  reason: TransitionLegalityReason | null;
};

export type VisualTransitionGroup<
  TClip,
  TTransition extends TransitionLike = TransitionLike,
> = {
  clips: TClip[];
  transitions: TTransition[];
};

/** 没写时长的转场：默认 15 帧，短段最多占一半。 */
export function defaultTransitionDurationFrames(from: TransitionClipSpan, to: TransitionClipSpan): number {
  return Math.min(
    DEFAULT_TRANSITION_FRAMES,
    Math.floor(Math.min(from.endFrame - from.startFrame, to.endFrame - to.startFrame) / 2),
  );
}

/**
 * 从底到顶排好的视觉轨里，哪几行下面压着别的画面、需要透出下层（含转场不铺黑底）。
 * 只要更底下存在至少一条有片段的视觉轨，本行就透底；最底下的非空视觉轨（及无背景层的单轨片子）不透底。
 */
export function resolveVisualTracksWithUnderlay(
  visualTracksBottomToTop: readonly { id: string; clips: readonly unknown[] }[],
): ReadonlySet<string> {
  const firstNonEmpty = visualTracksBottomToTop.findIndex((track) => track.clips.length > 0);
  if (firstNonEmpty < 0) return new Set();
  return new Set(visualTracksBottomToTop.slice(firstNonEmpty + 1).map((track) => track.id));
}

type LocatedClip<TClip extends TransitionClipLike> = {
  trackId: string;
  isVisual: boolean;
  clip: TClip;
};

function locateClips<TClip extends TransitionClipLike>(
  tracks: readonly TransitionTrackLike<TClip>[],
): Map<string, LocatedClip<TClip>> {
  const located = new Map<string, LocatedClip<TClip>>();
  for (const track of tracks) {
    const trackVisual = track.isVisual !== false;
    for (const clip of track.clips) {
      located.set(clip.id, {
        trackId: track.id,
        isVisual: clip.isVisual ?? trackVisual,
        clip,
      });
    }
  }
  return located;
}

function resolveConnectionReason<TClip extends TransitionClipLike>(
  from: LocatedClip<TClip> | undefined,
  to: LocatedClip<TClip> | undefined,
): TransitionLegalityReason | null {
  if (!from || !to) return "missing_endpoint";
  if (!from.isVisual || !to.isVisual) return "non_visual";
  if (from.trackId !== to.trackId) return "different_track";
  if (from.clip.id === to.clip.id || to.clip.startFrame < from.clip.startFrame) return "wrong_order";
  if (from.clip.endFrame !== to.clip.startFrame) return "not_contiguous";
  return null;
}

function resolvedTransitionDuration<TClip extends TransitionClipLike>(
  transition: TransitionLike,
  from: LocatedClip<TClip> | undefined,
  to: LocatedClip<TClip> | undefined,
): number | null {
  if (transition.type !== "dissolve" && transition.type !== "fade") return 0;
  if (transition.durationFrames !== undefined) return transition.durationFrames;
  return from && to ? defaultTransitionDurationFrames(from.clip, to.clip) : null;
}

/**
 * 转场合不合法、默认几帧的唯一判据：时间轴 UI、预览舞台、MP4 导出、联系表与剪映草稿都读这一份。
 * 只看同一视觉轨且时间首尾相接（`from.endFrame === to.startFrame`、后段不早于前段）；
 * 中间是否叠着其他片段（如老项目底图行叠图）不影响转场成立。
 */
export function evaluateTransitions<
  TClip extends TransitionClipLike,
  TTransition extends TransitionLike,
>(
  tracks: readonly TransitionTrackLike<TClip>[],
  transitions: readonly TTransition[] = [],
): EvaluatedTransition<TClip, TTransition>[] {
  if (transitions.length === 0) return [];
  const located = locateClips(tracks);
  const outgoing = new Set<string>();
  const incoming = new Set<string>();

  return transitions.map((transition) => {
    const from = located.get(transition.fromClipId);
    const to = located.get(transition.toClipId);
    const placementTrackId = from?.trackId ?? to?.trackId ?? null;
    const boundaryFrame = from?.clip.endFrame ?? to?.clip.startFrame ?? 0;
    const connectionReason = resolveConnectionReason(from, to);
    const connected = connectionReason === null;
    const durationFrames = resolvedTransitionDuration(transition, from, to);
    let reason = connectionReason;

    if (reason === null && (transition.type === "dissolve" || transition.type === "fade")) {
      const shortestClip = Math.min(
        (from?.clip.endFrame ?? 0) - (from?.clip.startFrame ?? 0),
        (to?.clip.endFrame ?? 0) - (to?.clip.startFrame ?? 0),
      );
      if (
        !Number.isInteger(durationFrames) ||
        durationFrames === null ||
        durationFrames < 1 ||
        durationFrames >= shortestClip
      ) {
        reason = "invalid_duration";
      } else if (outgoing.has(transition.fromClipId) || incoming.has(transition.toClipId)) {
        reason = "duplicate_connection";
      } else {
        outgoing.add(transition.fromClipId);
        incoming.add(transition.toClipId);
      }
    }

    return {
      transition,
      placementTrackId,
      boundaryFrame,
      connected,
      from: from?.clip ?? null,
      to: to?.clip ?? null,
      durationFrames,
      reason,
    };
  });
}

function warningForTransitionReason(transition: TransitionLike, reason: TransitionLegalityReason): string {
  const pair = `Transition ${transition.fromClipId}->${transition.toClipId} was ignored because`;
  switch (reason) {
    case "missing_endpoint":
    case "non_visual":
      return `${pair} both endpoints must be visual clips.`;
    case "different_track":
      return `${pair} transitions must stay on one visual track.`;
    case "wrong_order":
      return `${pair} the first clip must come before the second on the same visual track.`;
    case "not_contiguous":
      return `${pair} clips must be contiguous.`;
    case "invalid_duration":
      return `${pair} its duration must be shorter than both clips.`;
    case "duplicate_connection":
      return `${pair} a clip can only have one adjacent transition.`;
  }
}

/**
 * 把合法的 `dissolve` / `fade` 转场按同轨串成线性分组（供 MP4 导出、联系表、剪映草稿共用）。
 * 合法性与默认 15 帧全部委托 `evaluateTransitions`，不另立判据。
 */
export function collectVisualTransitionGroups<
  TClip extends { trackIndex: number; clip: { id: string; startFrame: number; endFrame: number } },
  TTransition extends TransitionLike,
>(
  transitions: readonly TTransition[] | undefined,
  visualClips: readonly TClip[],
): { groups: VisualTransitionGroup<TClip, TTransition>[]; warnings: string[] } {
  if (!transitions || transitions.length === 0) return { groups: [], warnings: [] };

  const blendTransitions = transitions.filter(
    (transition) => transition.type === "dissolve" || transition.type === "fade",
  );
  if (blendTransitions.length === 0) return { groups: [], warnings: [] };

  const clipsByTrack = new Map<number, Array<TransitionClipLike & { entry: TClip }>>();
  for (const entry of visualClips) {
    const list = clipsByTrack.get(entry.trackIndex) ?? [];
    list.push({
      id: entry.clip.id,
      startFrame: entry.clip.startFrame,
      endFrame: entry.clip.endFrame,
      isVisual: true,
      entry,
    });
    clipsByTrack.set(entry.trackIndex, list);
  }
  const tracks: TransitionTrackLike<TransitionClipLike & { entry: TClip }>[] = [...clipsByTrack.entries()].map(
    ([trackIndex, clips]) => ({ id: String(trackIndex), isVisual: true, clips }),
  );

  const outgoing = new Map<string, { transition: TTransition; to: TClip; durationFrames: number }>();
  const incoming = new Set<string>();
  const warnings: string[] = [];

  for (const evaluated of evaluateTransitions(tracks, blendTransitions)) {
    if (evaluated.reason !== null || !evaluated.from || !evaluated.to || evaluated.durationFrames === null) {
      warnings.push(warningForTransitionReason(evaluated.transition, evaluated.reason ?? "missing_endpoint"));
      continue;
    }
    outgoing.set(evaluated.from.entry.clip.id, {
      transition: evaluated.transition,
      to: evaluated.to.entry,
      durationFrames: evaluated.durationFrames,
    });
    incoming.add(evaluated.to.entry.clip.id);
  }

  const groups: VisualTransitionGroup<TClip, TTransition>[] = [];
  const consumed = new Set<string>();
  const ordered = [...visualClips].sort(
    (left, right) =>
      left.trackIndex - right.trackIndex ||
      left.clip.startFrame - right.clip.startFrame ||
      left.clip.id.localeCompare(right.clip.id),
  );
  for (const first of ordered) {
    if (consumed.has(first.clip.id) || incoming.has(first.clip.id)) continue;
    const firstEdge = outgoing.get(first.clip.id);
    if (!firstEdge) continue;

    const clips = [first];
    const groupTransitions: TTransition[] = [];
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

  return { groups, warnings };
}
