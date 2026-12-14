import type { ExportQuality, ExportResolution } from '../export/exportTypes'
import { closestPreviewAspectRatio, isPreviewAspectRatio } from '../preview/previewAspectRatios'
import type { PreviewAspectRatio } from '../workbenchTypes'
import { DEFAULT_TIMELINE_PROFILE, normalizeTimeline, timelineHasVisualClips } from './timelineMath'
import type { TimelineClip, TimelineState } from './timelineTypes'

export type CompositionAspectAuthority = 'explicit' | 'storyboard' | 'auto-first-visual' | 'default'
export type CompositionResolution = Exclude<ExportResolution, 'source'>
export type CompositionQuality = ExportQuality
export type Composition = TimelineState & {
  aspect: PreviewAspectRatio
  aspectAuthority: CompositionAspectAuthority
  resolution: CompositionResolution
  quality: CompositionQuality
}

export function createDefaultComposition(): Composition {
  return normalizeTimeline()
}

type CompositionState = { timeline: TimelineState }
export const selectCompositionAspectRatio = ({ timeline }: CompositionState) => timeline.aspect ?? DEFAULT_TIMELINE_PROFILE.aspect
export const selectCompositionResolution = ({ timeline }: CompositionState) => timeline.resolution ?? DEFAULT_TIMELINE_PROFILE.resolution
export const selectCompositionQuality = ({ timeline }: CompositionState) => timeline.quality ?? DEFAULT_TIMELINE_PROFILE.quality

/** Only old records need inference. Reopening a saved composition must not replay storyboard edits. */
export function normalizeComposition(
  input: unknown,
  legacy: { previewAspect?: unknown; storyboardAspect?: unknown } = {},
): Composition {
  const timeline = normalizeTimeline(input)
  if (input && typeof input === 'object' && 'aspect' in input && isPreviewAspectRatio(input.aspect)) return timeline
  const old = legacy.previewAspect
  const preview = old && typeof old === 'object' && 'ratio' in old && 'source' in old ? old : undefined
  if (preview?.source === 'manual' && isPreviewAspectRatio(preview.ratio)) {
    return resolveCompositionAspect({ kind: 'explicit', current: timeline, aspectRatio: preview.ratio })
  }
  if (isPreviewAspectRatio(legacy.storyboardAspect)) {
    return resolveCompositionAspect({ kind: 'storyboard', current: timeline, aspectRatio: legacy.storyboardAspect })
  }
  if (preview?.source === 'auto' && isPreviewAspectRatio(preview.ratio)) {
    return { ...timeline, aspect: preview.ratio, aspectAuthority: 'auto-first-visual' }
  }
  return timeline
}

type AspectEvent =
  | { kind: 'visual-commit'; previous: TimelineState; next: TimelineState }
  | { kind: 'storyboard' | 'explicit'; current: TimelineState; aspectRatio: PreviewAspectRatio }
  | { kind: 'travel'; current: TimelineState; traveled: TimelineState }

const priority: Record<CompositionAspectAuthority, number> = {
  default: 0, 'auto-first-visual': 1, storyboard: 2, explicit: 3,
}

function firstVisual(timeline: TimelineState): TimelineClip | undefined {
  let first: TimelineClip | undefined
  for (const track of timeline.tracks) {
    if (track.type === 'audio') continue
    for (const clip of track.clips) {
      if (!first || clip.startFrame < first.startFrame ||
          (clip.startFrame === first.startFrame && clip.type === 'video')) first = clip
    }
  }
  return first
}

function hasProfile(timeline: TimelineState): timeline is Composition {
  return Boolean(timeline.aspect && timeline.aspectAuthority && timeline.resolution && timeline.quality)
}

function complete(timeline: TimelineState): Composition {
  if (hasProfile(timeline)) return timeline
  return {
    ...timeline,
    aspect: selectCompositionAspectRatio({ timeline }),
    aspectAuthority: timeline.aspectAuthority ?? DEFAULT_TIMELINE_PROFILE.aspectAuthority,
    resolution: selectCompositionResolution({ timeline }),
    quality: selectCompositionQuality({ timeline }),
  }
}

export function resolveCompositionAspect(event: AspectEvent): Composition {
  if (event.kind === 'visual-commit') {
    const { previous, next } = event
    // A media edit owns the tracks only. Never trust a replacement profile from the proposal.
    const { aspect, aspectAuthority, resolution, quality } = complete(previous)
    const committed = { ...next, aspect, aspectAuthority, resolution, quality }
    if (previous.aspectAuthority !== 'default' || timelineHasVisualClips(previous) || !timelineHasVisualClips(next)) return committed
    const source = firstVisual(next)?.sourceAspectRatio
    if (source === undefined || !Number.isFinite(source) || source <= 0) return committed
    return { ...committed, aspect: closestPreviewAspectRatio(source), aspectAuthority: 'auto-first-visual' }
  }

  const current = complete(event.current)
  if (event.kind === 'travel') {
    const traveled = complete(event.traveled)
    const rank = priority[current.aspectAuthority]
    const keep = rank >= priority.storyboard && rank > priority[traveled.aspectAuthority]
    if (!keep && traveled.resolution === current.resolution && traveled.quality === current.quality) return traveled
    const { aspect, aspectAuthority } = keep ? current : traveled
    return { ...traveled, aspect, aspectAuthority, resolution: current.resolution, quality: current.quality }
  }

  if (event.kind === 'storyboard' && current.aspectAuthority === 'explicit') return current
  if (current.aspect === event.aspectRatio && current.aspectAuthority === event.kind) return current
  return { ...current, aspect: event.aspectRatio, aspectAuthority: event.kind }
}
