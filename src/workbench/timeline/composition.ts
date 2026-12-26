import equal from 'fast-deep-equal'
import type { ExportQuality, ExportResolution } from '../export/exportTypes'
import { closestPreviewAspectRatio } from '../preview/previewAspectRatios'
import type { PreviewAspectRatio } from '../workbenchTypes'
import { DEFAULT_TIMELINE_PROFILE, timelineHasVisualClips } from './timelineMath'
import type { FilmAspects, TimelineClip, TimelineState } from './timelineTypes'

export type CompositionAspectAuthority = 'explicit' | 'storyboard' | 'auto-first-visual' | 'default'
export type CompositionResolution = Exclude<ExportResolution, 'source'>
export type CompositionQuality = ExportQuality
export type Composition = TimelineState & {
  aspects: FilmAspects
  aspectAuthority: CompositionAspectAuthority
  resolution: CompositionResolution
  quality: CompositionQuality
}

type CompositionState = { timeline: TimelineState }
/** 主画幅：新镜头、分镜、制作任务都照它。看着哪种不影响它。 */
export const primaryAspect = ({ aspects }: Pick<TimelineState, 'aspects'>): PreviewAspectRatio => (aspects ?? DEFAULT_TIMELINE_PROFILE.aspects)[0]
/** 正在看的那种：预览、属性、导出都照它。记着的那种已经不在了，就看主画幅。 */
export const viewedAspect = ({ aspects, viewAspect }: Pick<TimelineState, 'aspects' | 'viewAspect'>): PreviewAspectRatio =>
  viewAspect && aspects?.includes(viewAspect) ? viewAspect : primaryAspect({ aspects })
export const selectPrimaryAspect = ({ timeline }: CompositionState) => primaryAspect(timeline)
export const selectViewedAspect = ({ timeline }: CompositionState) => viewedAspect(timeline)
export const selectCompositionResolution = ({ timeline }: CompositionState) => timeline.resolution ?? DEFAULT_TIMELINE_PROFILE.resolution
export const selectCompositionQuality = ({ timeline }: CompositionState) => timeline.quality ?? DEFAULT_TIMELINE_PROFILE.quality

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

function complete(timeline: TimelineState): Composition {
  if (timeline.aspects && timeline.aspectAuthority && timeline.resolution && timeline.quality) return timeline as Composition
  return {
    ...timeline,
    aspects: timeline.aspects ?? DEFAULT_TIMELINE_PROFILE.aspects,
    aspectAuthority: timeline.aspectAuthority ?? DEFAULT_TIMELINE_PROFILE.aspectAuthority,
    resolution: selectCompositionResolution({ timeline }),
    quality: selectCompositionQuality({ timeline }),
  }
}

/** 第一次放上画面、画幅还没人定过：照第一段画面定。 */
export function withFirstVisualAspect(previous: TimelineState, next: TimelineState): Composition {
  const film = complete(next)
  if (film.aspectAuthority !== 'default' || timelineHasVisualClips(previous) || !timelineHasVisualClips(next)) return film
  const source = firstVisual(next)?.sourceAspectRatio
  if (source === undefined || !Number.isFinite(source) || source <= 0) return film
  return { ...film, aspects: [closestPreviewAspectRatio(source)], aspectAuthority: 'auto-first-visual' }
}

/**
 * 把片子换成这种画幅：创作者选的换正在看的那种，分镜带来的换主画幅；创作者选过以后分镜不再改。
 * 手调过的黑边、大小、位置跟到新的那种。已经留着的那种不会被盖掉。
 */
export function withAspectChosen<T extends TimelineState>(timeline: T, aspectRatio: PreviewAspectRatio, authority: 'storyboard' | 'explicit'): T {
  const film = complete(timeline)
  if (authority === 'storyboard' && film.aspectAuthority === 'explicit') return timeline
  if (film.aspects.includes(aspectRatio)) {
    // 分镜要的那种已经留着：排到第一位当主画幅，别的照留。
    const aspects: FilmAspects = authority === 'storyboard' ? [aspectRatio, ...film.aspects.filter((aspect) => aspect !== aspectRatio)] : film.aspects
    return equal(aspects, film.aspects) && film.aspectAuthority === authority ? timeline : { ...timeline, aspects, aspectAuthority: authority }
  }
  const from = authority === 'explicit' ? viewedAspect(film) : primaryAspect(film)
  const swap = (aspect: PreviewAspectRatio) => aspect === from ? aspectRatio : aspect
  const [primary, ...others] = film.aspects
  const { viewAspect, ...rest } = timeline
  const moved = (clip: TimelineClip): TimelineClip => {
    if (!clip.framings?.[from]) return clip
    const { [from]: framing, ...framings } = clip.framings
    return { ...clip, framings: { ...framings, [aspectRatio]: framing } }
  }
  return {
    ...rest as T,
    aspects: [swap(primary), ...others.map(swap)],
    ...(viewAspect ? { viewAspect: swap(viewAspect) } : {}),
    aspectAuthority: authority,
    tracks: timeline.tracks.map((track) => track.clips.some((clip) => clip.framings?.[from]) ? { ...track, clips: track.clips.map(moved) } : track),
  }
}

/** 画幅一样不一样：有哪几种、谁定的。正在看哪种不算。 */
export const sameAspects = (left: TimelineState, right: TimelineState): boolean =>
  equal(complete(left).aspects, complete(right).aspects) && complete(left).aspectAuthority === complete(right).aspectAuthority
