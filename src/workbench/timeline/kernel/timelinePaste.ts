import { BACKDROP_TRACK_ID, pictureRows, trackForClipType, underRows, UNDER_TRACK_ID, type TimelineClip, type TimelineState } from '../timelineTypes'
import { bringIn, layerOf, placeInRow, refuse, requireClip, requireFrame, takenIds, withTrackClips, type KeptTimeline } from './timelineClips'
import { dropBrokenSeams, followShots, itemsOf, shotsOf, shotUnder, signed, type Item } from './timelineFollow'
import { nearestLegalStart, withClipStartFrame, type Span } from './timelineGeometry'
import { freeId, type Notes } from './timelineInspect'
import { placeInOrder, type PlaceInOrder } from './timelineOrder'

// 复制和粘贴。操作表在 timelineOperationRules.ts，这里只放它用的两个动作。

/** 复制下来的那几段。画面按次序插；其余的记着跟哪一镜、差几帧，落单的记着比第一段晚几帧。剪掉原件以后也贴得出来。 */
export type TimelineClipboard = {
  /** 这几段原来占的那一截。 */
  span: Span
  pictures: PlaceInOrder['sequence']
  riders: readonly { item: Item; shotId?: string; offset: number; trackId?: string }[]
}

export function copyOf(timeline: TimelineState, ids: readonly string[]): TimelineClipboard | null {
  const picked = itemsOf(timeline).filter((item) => ids.includes(item.id)).sort((left, right) => left.startFrame - right.startFrame)
  if (picked.length === 0) return null
  const shots = shotsOf(timeline)
  const isShot = new Set(shots.all.map((shot) => shot.id))
  const pictures = picked.filter((item): item is TimelineClip => isShot.has(item.id))
  const trackOf = new Map(timeline.tracks.flatMap((track) => track.clips.map((clip) => [clip.id, track.id] as const)))
  return {
    span: { startFrame: picked[0].startFrame, endFrame: Math.max(...picked.map((item) => item.endFrame)) },
    pictures: pictures.map((clip, index) => {
      const next = pictures[index + 1]?.id
      const seam = timeline.transitions?.find((item) => item.fromClipId === clip.id && item.toClipId === next)
      if (!seam) return { clip }
      const { fromClipId: _from, toClipId: _to, ...transition } = seam
      return { clip, transition }
    }),
    // 字幕排在最后：上面那几行的镜头、配音先落定，归它们的字幕才知道跟到哪。
    riders: picked.filter((item) => !isShot.has(item.id)).sort((left, right) => Number('type' in right) - Number('type' in left)).map((item) => {
      const shot = shotUnder(shots, item)
      const owner = shot && picked.some((clip) => clip.id === shot.id) ? shot : undefined
      const trackId = 'type' in item ? trackOf.get(item.id) : undefined
      return { item, shotId: owner?.id, offset: item.startFrame - (owner ?? picked[0]).startFrame, ...(trackId ? { trackId } : {}) }
    }),
  }
}

/** 剪走了什么就能贴回什么：拿删之前和删之后的差，删掉的每一段（名下的字幕、配音、贴图一起）都进剪贴板。 */
export function cutOf(before: TimelineState, after: TimelineState): TimelineClipboard | null {
  const left = new Set(itemsOf(after).map((item) => item.id))
  return copyOf(before, itemsOf(before).filter((item) => !left.has(item.id)).map((item) => item.id))
}

/** 画面插进离 atFrame 最近的接缝、后面顺移；跟着一起复制的落在它那一镜的原位置，落单的落在 atFrame 起，被占就滑到最近的空位。notBefore 之前都算占着：复制出来的只往原件后面排。 */
export function paste(timeline: KeptTimeline, { pictures, riders }: TimelineClipboard, atFrame: number, notes: Notes, notBefore = 0): KeptTimeline {
  requireFrame(atFrame, 'operation.atFrame')
  const taken = takenIds(timeline)
  const renamed = new Map<string, string>()
  const rename = (id: string) => {
    const next = freeId(taken, `${id}-copy`)
    taken.add(next)
    renamed.set(id, next)
    return next
  }
  const sequence = pictures.map(({ clip, transition }) => ({ clip: { ...clip, id: rename(clip.id) }, transition }))
  let next = timeline
  if (sequence.length > 0) {
    const placed = placeInOrder(timeline, { sequence, startFrame: atFrame }, notes)
    next = dropBrokenSeams(timeline, followShots(timeline, placed, notes), renamed)
  }
  for (const { item, shotId, offset, trackId } of riders) {
    const shot = shotId ? requireClip(next, renamed.get(shotId)!).clip : undefined, from = shot?.startFrame ?? atFrame
    const desiredStart = Math.max(0, from + offset)
    const length = item.endFrame - item.startFrame
    const landing = (lane: readonly Span[]) => nearestLegalStart(shotId ? lane : [...lane, { startFrame: 0, endFrame: notBefore }], length, desiredStart)
    if (!('type' in item)) {
      const caption = withClipStartFrame(bringIn({ ...item, id: rename(item.id) }), shot ? desiredStart : landing(next.textClips))
      next = { ...next, textClips: [...next.textClips, shot ? signed(shotsOf(next), caption, shot) : caption] }
      continue
    }
    // 主行以外的贴回它那一层，那一层已经收掉了就放到同一边的最外面；声音回原来那一行。老项目垫底的图片还垫回底下。
    if (trackId !== BACKDROP_TRACK_ID) {
      const outside = item.type === 'audio' ? 0 : trackId?.startsWith(UNDER_TRACK_ID) ? -1 - underRows(next).length : pictureRows(next).length
      next = placeInRow(next, [withClipStartFrame(bringIn({ ...item, id: rename(item.id) }), desiredStart)], { layer: layerOf(next, trackId) ?? outside }, 'operation.clipboard')
      continue
    }
    const track = next.tracks.find((candidate) => candidate.id === BACKDROP_TRACK_ID) ?? trackForClipType(next, item.type) ?? refuse('track_not_found', 'operation.clipboard', `No track takes ${item.type} clips`)
    next = withTrackClips(next, track.id, [...track.clips, withClipStartFrame(bringIn({ ...item, id: rename(item.id) }), landing(track.clips))])
  }
  return next
}
