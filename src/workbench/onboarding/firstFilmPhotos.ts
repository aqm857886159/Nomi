// 随包片子换上他的照片：哪几段还是随包的画面，换的时候时间轴上要动哪几处。只算，不写。
import { FIRST_FILM_ENDING, FIRST_FILM_SHOTS, isShippedFirstFilmResult } from '../../../electron/shared/firstFilm'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { DEFAULT_CLIP_FRAMING } from '../timeline/clipFraming'
import type { TimelineOperation } from '../timeline/kernel/timelineKernel'
import { takenIds } from '../timeline/kernel/timelineClips'
import { freeId } from '../timeline/kernel/timelineInspect'
import { normalizeTextFontId } from '../timeline/textFonts'
import type { TimelineClip, TimelineState } from '../timeline/timelineTypes'
import { shippedCaptions } from './firstFilmWords'

const SHOT_NODES: ReadonlySet<string> = new Set(FIRST_FILM_SHOTS.map((shot) => shot.nodeId))
/** 比这还短的一段放不下一句话，不留空位。 */
const SHORTEST_LINE = 30

/** 还放着护手霜画面的几段，按先后。切开的每一截都算；他重拍过的那一镜是他的，不算。 */
export function shippedShots({ tracks }: Pick<TimelineState, 'tracks'>, nodes: readonly Pick<GenerationCanvasNode, 'id' | 'result'>[]): TimelineClip[] {
  const his = new Set(nodes.filter((node) => SHOT_NODES.has(node.id) && !isShippedFirstFilmResult(node)).map((node) => node.id))
  return tracks.flatMap((track) => track.clips)
    .filter((clip) => clip.type === 'video' && SHOT_NODES.has(clip.sourceNodeId) && !his.has(clip.sourceNodeId))
    .sort((a, b) => a.startFrame - b.startFrame)
}

export type PhotoSwap = {
  /** 一起交给内核的一步。空的 = 没有要换的。 */
  operations: readonly TimelineOperation[]
  /** 第一个等他填的空位：换完停在这里。 */
  firstBlank: { id: string; startFrame: number } | null
  /** 护手霜那几句有没有跟着去掉。 */
  captionsGone: boolean
}

/**
 * 每段长短、先后都不动，只换画面，照片铺满。照片不够就轮着用，多出来的留在「素材」里。
 * 护手霜那几句没改过的一起去掉；换过画面、上面又没有别的字的那几段，各留一个空的「加一句」，样子跟结尾那句走。
 */
export function planPhotoSwap(timeline: TimelineState, shots: readonly TimelineClip[], photos: readonly TimelineClip[]): PhotoSwap {
  if (!shots.length || !photos.length) return { operations: [], firstBlank: null, captionsGone: false }
  const gone = new Set(shippedCaptions(timeline).map((clip) => clip.id))
  const staying = timeline.textClips.filter((clip) => !gone.has(clip.id))
  const look = staying.find((clip) => clip.id === FIRST_FILM_ENDING.id)
  const { style, scale, position, fontFamily: savedFont } = { ...FIRST_FILM_ENDING, ...look }
  const fontFamily = normalizeTextFontId(savedFont)
  // 标题只带得走颜色：旧存盘里写过的样子预设本来就没画出来，原样带上会被内核拒。
  const kept = style === 'title' ? look?.look?.color && { color: look.look.color } : look?.look
  const taken = new Set(takenIds(timeline))
  const blanks = shots
    .map((shot) => ({ startFrame: shot.startFrame + 2, endFrame: shot.endFrame - 2 }))
    .filter((span) => span.endFrame - span.startFrame >= SHORTEST_LINE
      && !staying.some((clip) => clip.startFrame < span.endFrame && span.startFrame < clip.endFrame))
    .map((span) => {
      const id = freeId(taken, 'first-film-blank')
      taken.add(id)
      return { id, ...span }
    })
  return {
    operations: [
      ...shots.flatMap((shot, index): TimelineOperation[] => [
        { kind: 'replace', clipId: shot.id, clip: photos[index % photos.length] },
        { kind: 'clip-framing', clipId: shot.id, framing: { ...DEFAULT_CLIP_FRAMING, fit: 'cover' } },
      ]),
      ...(gone.size ? [{ kind: 'remove' as const, clipIds: [...gone] }] : []),
      ...blanks.map((blank): TimelineOperation => ({
        kind: 'text', action: 'add', text: '', ...blank, style, scale, position, fontFamily, ...(kept ? { look: kept } : {}),
      })),
    ],
    firstBlank: blanks[0] ?? null,
    captionsGone: gone.size > 0,
  }
}
