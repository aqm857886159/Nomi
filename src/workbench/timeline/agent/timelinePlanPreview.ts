import { timelineOperationSchema } from '../../../../electron/shared/agentCapabilities/timelineRead'
import type { ModelTimelineOperation } from '../../../../electron/shared/timeline/timelineOperations'
import { applyTimelineOperations } from '../kernel/timelineKernel'
import type { TimelineState } from '../timelineTypes'

/**
 * What an Agent edit changed, drawn on the timeline as it is *now*. The bands come
 * from comparing the real before/after timelines, never from the tool arguments:
 * `trim`, `transition`, `text edit` and `audio` carry no geometry at all, so a
 * JSON-derived overlay silently draws boxes at frame 0.
 */
export type TimelinePlanPreviewBand = {
  /** `removed` = something was cut out at this point, `added` = new content, `changed` = same clip, different length / position / settings. */
  kind: 'removed' | 'added' | 'changed'
  clipId: string
  startFrame: number
  endFrame: number
}

// A transcript may hold a partial tool call. Parse entries independently.
// The write still validates the complete batch atomically.
export function timelinePlanOperations(value: unknown): ModelTimelineOperation[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(entry => {
    const parsed = timelineOperationSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
}

type Span = { startFrame: number; endFrame: number }

function clipSpans(timeline: TimelineState): Map<string, Span> {
  const spans = new Map<string, Span>()
  for (const track of timeline.tracks) {
    for (const clip of track.clips) spans.set(clip.id, { startFrame: clip.startFrame, endFrame: clip.endFrame })
  }
  for (const clip of timeline.textClips) spans.set(clip.id, { startFrame: clip.startFrame, endFrame: clip.endFrame })
  return spans
}

function clipSettings(timeline: TimelineState): Map<string, string> {
  const settings = new Map<string, string>()
  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      settings.set(clip.id, JSON.stringify([clip.framing, clip.audio ?? null, clip.offsetStartFrame, clip.offsetEndFrame, clip.text ?? null]))
    }
  }
  for (const clip of timeline.textClips) settings.set(clip.id, JSON.stringify([clip.text, clip.style, clip.position, clip.scale, clip.fontFamily]))
  return settings
}

/** The seam a transition sits on is the incoming clip's head; its width is the transition duration. */
function transitionBands(before: TimelineState, after: TimelineState): TimelinePlanPreviewBand[] {
  const key = (transition: { fromClipId: string; toClipId: string }): string => `${transition.fromClipId}->${transition.toClipId}`
  const beforeKeys = new Set((before.transitions ?? []).map(key))
  const spans = clipSpans(after)
  return (after.transitions ?? [])
    .filter((transition) => !beforeKeys.has(key(transition)))
    .flatMap((transition) => {
      const span = spans.get(transition.toClipId)
      if (!span) return []
      const duration = Math.max(1, transition.durationFrames ?? 1)
      return [{ kind: 'added' as const, clipId: transition.toClipId, startFrame: span.startFrame, endFrame: span.startFrame + duration }]
    })
}

/**
 * Ripple shifts every follower, so "moved" alone is not marked — only when nothing
 * else changed (a pure move). A removed clip leaves a one-frame mark where it was cut.
 */
function clipBands(before: TimelineState, after: TimelineState): TimelinePlanPreviewBand[] {
  const beforeSpans = clipSpans(before)
  const afterSpans = clipSpans(after)
  const beforeSettings = clipSettings(before)
  const afterSettings = clipSettings(after)
  const bands: TimelinePlanPreviewBand[] = []
  const moved: TimelinePlanPreviewBand[] = []
  for (const [clipId, span] of beforeSpans) {
    const next = afterSpans.get(clipId)
    if (!next) bands.push({ kind: 'removed', clipId, startFrame: span.startFrame, endFrame: span.startFrame + 1 })
    else if (next.endFrame - next.startFrame !== span.endFrame - span.startFrame || beforeSettings.get(clipId) !== afterSettings.get(clipId)) {
      bands.push({ kind: 'changed', clipId, ...next })
    } else if (next.startFrame !== span.startFrame) moved.push({ kind: 'changed', clipId, ...next })
  }
  for (const [clipId, span] of afterSpans) {
    if (!beforeSpans.has(clipId)) bands.push({ kind: 'added', clipId, ...span })
  }
  return bands.length ? bands : moved
}

/** Read-only: runs the plan as a `validateOnly` transaction and never commits it. */
export function previewTimelinePlan(timeline: TimelineState, operations: readonly ModelTimelineOperation[]): TimelineState | undefined {
  if (!operations.length) return undefined
  const result = applyTimelineOperations(timeline, operations, { validateOnly: true })
  return result.ok ? result.previewTimeline : undefined
}

/** Sorted by position: the first band is where the playhead should land. */
export function timelineEditBands(before: TimelineState, after: TimelineState): TimelinePlanPreviewBand[] {
  return [...clipBands(before, after), ...transitionBands(before, after)]
    .filter((band) => band.endFrame > band.startFrame)
    .sort((a, b) => a.startFrame - b.startFrame)
}
