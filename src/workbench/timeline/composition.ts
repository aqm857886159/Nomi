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
 * 片子要这种画幅。创作者选的：加一种、接着看它，原来的一格不动；还没放画面、只有一种时没什么要留的，直接换。
 * 分镜带来的：排第一位当主画幅。原来那种手调过才留着，没调过就换掉；创作者选过以后分镜不再改。
 */
export function withAspectChosen<T extends TimelineState>(timeline: T, aspectRatio: PreviewAspectRatio, authority: 'storyboard' | 'explicit'): T {
  const film = complete(timeline)
  const { viewAspect: _seen, ...rest } = timeline
  const settled = (aspects: FilmAspects, viewAspect?: PreviewAspectRatio): T => {
    const nextView = viewAspect && viewAspect !== aspects[0] ? viewAspect : undefined
    return equal(aspects, film.aspects) && film.aspectAuthority === authority && timeline.viewAspect === nextView
      ? timeline
      : { ...rest as T, aspects, aspectAuthority: authority, ...(nextView ? { viewAspect: nextView } : {}) }
  }
  if (authority === 'explicit') {
    if (film.aspects.includes(aspectRatio)) return settled(film.aspects, aspectRatio)
    return settled(film.aspects.length === 1 && !timelineHasVisualClips(film) ? [aspectRatio] : [...film.aspects, aspectRatio], aspectRatio)
  }
  if (film.aspectAuthority === 'explicit') return timeline
  const [primary, ...others] = film.aspects
  const keep = film.aspects.includes(aspectRatio) || film.tracks.some((track) => track.clips.some((clip) => clip.framings?.[primary]))
  return settled([aspectRatio, ...(keep ? film.aspects : others).filter((aspect) => aspect !== aspectRatio)])
}

/** 不要这种画幅了：它的黑边、大小、位置一起去掉。去的是主画幅就由下一种顶上；最后一种去不掉。 */
export function withoutAspect<T extends TimelineState>(timeline: T, aspectRatio: PreviewAspectRatio): T {
  const film = complete(timeline)
  const [primary, ...others] = film.aspects.filter((aspect) => aspect !== aspectRatio)
  if (!primary || !film.aspects.includes(aspectRatio)) return timeline
  const cleared = (clip: TimelineClip): TimelineClip => {
    if (!clip.framings?.[aspectRatio]) return clip
    const { [aspectRatio]: _gone, ...framings } = clip.framings
    return { ...clip, framings }
  }
  const { viewAspect, ...rest } = timeline
  return {
    ...rest as T,
    aspects: [primary, ...others],
    ...(viewAspect && viewAspect !== primary && viewAspect !== aspectRatio ? { viewAspect } : {}),
    aspectAuthority: 'explicit',
    tracks: timeline.tracks.map((track) => track.clips.some((clip) => clip.framings?.[aspectRatio]) ? { ...track, clips: track.clips.map(cleared) } : track),
  }
}

/** 画幅一样不一样：有哪几种、谁定的。正在看哪种不算。 */
export const sameAspects = (left: TimelineState, right: TimelineState): boolean =>
  equal(complete(left).aspects, complete(right).aspects) && complete(left).aspectAuthority === complete(right).aspectAuthority
