import equal from 'fast-deep-equal'
import type { TimelineVersionDone } from '../../../../electron/shared/contracts/timelineVersions'
import { timelineChanges, isClip, lengthOf, markOf, type TimelineChange, type TimelineMark } from '../agent/timelineChanges'
import { sameAspects } from '../composition'
import { shotsOf, shotUnder, type Item } from '../kernel/timelineFollow'
import { itemsOf } from '../kernel/timelineKernel'
import { shownItem, type Seam } from '../kernel/timelineShown'
import type { TimelineClip, TimelineState, TimelineTextClip } from '../timelineTypes'

/**
 * 两版之间动了什么，按创作者会说的话数：删 2 镜、加 8 句字幕。改动名单是现成的 `timelineChanges`，
 * 这里只把它数成几件事。被带着挪的（前面剪短、后面跟着往前）不算他动的。
 * 顺序就是写出来的顺序：最像「这一版跟那一版不一样在哪」的排前面。
 */
export const VERSION_FACTS = [
  'opened', 'first', 'cleared', 'shotsRemoved', 'shotsAdded', 'shotsMoved', 'shorter', 'longer', 'captionsAdded', 'captionsRemoved',
  'transitionsAdded', 'transitionsRemoved', 'soundChanged', 'swapped', 'musicAdded', 'musicRemoved', 'musicChanged', 'soundsAdded', 'soundsRemoved', 'soundsChanged', 'split',
  'captionsRewritten', 'aspect', 'framed', 'slipped', 'transitionsChanged', 'captionsRestyled', 'captionsRetimed',
] as const
export type VersionFact = typeof VERSION_FACTS[number]
/** 这一镜叫什么：有镜号用镜号，没有用标题。 */
export type ClipCalled = (clip: TimelineClip) => { number?: string; title?: string }

const isShot = (item: Item): item is TimelineClip & { type: 'image' | 'video' } => isClip(item) && item.type !== 'audio'
const sourceSpan = (clip: TimelineClip) => ({ from: clip.offsetStartFrame, to: clip.frameCount - clip.offsetEndFrame })
const seamShown = (seam?: Seam) => seam && seam.type !== 'cut' ? seam : undefined

/** 新来的一段和原来某一段是同一份素材、原来那段又让出了这一截：是切开的，不是新加的。复制的那份和原来那段重着，不算。 */
function splitIds(before: TimelineState, after: TimelineState): string[] {
  const was = itemsOf(before).filter(isClip), now = new Map(itemsOf(after).filter(isClip).map((clip) => [clip.id, clip]))
  const had = new Set(was.map(({ id }) => id))
  const pieces = [...now.values()].filter(({ id }) => !had.has(id))
  return was.filter((whole) => pieces.some((piece) => {
    if (piece.type !== whole.type || piece.sourceNodeId !== whole.sourceNodeId || piece.url !== whole.url || whole.type === 'image') return false
    const [part, all, left] = [sourceSpan(piece), sourceSpan(whole), now.get(whole.id)]
    if (part.from >= all.to || part.to <= all.from) return false
    return !left || sourceSpan(left).from >= part.to || sourceSpan(left).to <= part.from
  })).map(({ id }) => id)
}

/** 两边都在的镜头里，先后变了的那几个：留下最长的一串没变先后的，剩下的就是挪过的。 */
function reordered(before: readonly TimelineClip[], after: readonly TimelineClip[]): Set<string> {
  const place = new Map(before.map(({ id }, index) => [id, index]))
  const kept = after.filter(({ id }) => place.has(id))
  const best = kept.map(() => 1), previous = kept.map(() => -1)
  kept.forEach((clip, index) => {
    for (let other = 0; other < index; other += 1) {
      if (place.get(kept[other].id)! < place.get(clip.id)! && best[other] >= best[index]) { best[index] = best[other] + 1; previous[index] = other }
    }
  })
  const steady = new Set<string>()
  for (let index = best.indexOf(Math.max(0, ...best)); index >= 0; index = previous[index]) steady.add(kept[index].id)
  return new Set(kept.filter(({ id }) => !steady.has(id)).map(({ id }) => id))
}

const inOrder = (timeline: TimelineState) => [...shotsOf(timeline).all].sort((left, right) => left.startFrame - right.startFrame)
/** 字幕和声音跟着哪一镜。没跟着谁的是铺底，挪没挪看它开头底下那一镜。 */
function followingOf(timeline: TimelineState) {
  const shots = shotsOf(timeline)
  return {
    isBed: (item: Item) => !shotUnder(shots, item),
    shotOf: (item: Item) => shotUnder(shots, item) ?? shots.all.find((shot) => shot.startFrame <= item.startFrame && item.startFrame < shot.endFrame),
  }
}
/** 和前一镜隔着多少；前一镜换了人就不比（删了、挪了的已经说过）。 */
function gapsOf(shots: readonly TimelineClip[]): Map<string, { after?: string; frames: number }> {
  return new Map(shots.map((shot, index) => [shot.id, { after: shots[index - 1]?.id, frames: shot.startFrame - (shots[index - 1]?.endFrame ?? 0) }]))
}

/** 两版的改动名单。切开的从素材认出来，不然会当成删一段加一段。 */
const changesBetween = (before: TimelineState, after: TimelineState): TimelineChange[] =>
  timelineChanges(before, after, splitIds(before, after).map((clipId) => ({ kind: 'split', clipId, atFrame: 0 }) as const))

const captionStyle = ({ text: _text, startFrame: _start, endFrame: _end, ...style }: TimelineTextClip) => shownItem({ ...style, text: '', startFrame: 0, endFrame: 1 })

/** 动了哪几件事，每件事是哪几段。名字和框都从这里出：写「剪短 6 镜」，框着的就是那 6 镜。 */
type Hit = { clip?: TimelineClip; marks: readonly TimelineMark[] }
function factsBetween(before: TimelineState, after: TimelineState): Map<VersionFact, Map<string, Hit>> {
  const hit = new Map<VersionFact, Map<string, Hit>>()
  const say = (what: VersionFact, item: Item, { clip = isShot(item) ? item : undefined, marks = [markOf('changed', item)] }: Partial<Hit> = {}) =>
    hit.set(what, (hit.get(what) ?? new Map<string, Hit>()).set(item.id, { clip, marks }))

  const [shotsWas, shotsNow] = [inOrder(before), inOrder(after)]
  const moved = reordered(shotsWas, shotsNow)
  for (const clip of shotsNow) if (moved.has(clip.id)) say('shotsMoved', clip)
  const [gapsWas, gapsNow] = [gapsOf(shotsWas), gapsOf(shotsNow)]
  for (const clip of shotsNow) {
    const [was, now] = [gapsWas.get(clip.id), gapsNow.get(clip.id)!]
    if (was && was.after === now.after && was.frames !== now.frames) say('shotsMoved', clip)
  }

  const [followed, following] = [followingOf(before), followingOf(after)]
  /** 字幕和声音自己动过：换了地方、换了长短。跟着镜头一起挪的、跟着镜头一起变长短的不算，那一镜已经说了。 */
  const retimed = (was: Item, now: Item) => {
    const [from, to] = [followed.shotOf(was), following.shotOf(now)]
    const together = from && to && from.id === to.id
    const moved = was.startFrame !== now.startFrame && !(together && was.startFrame - from.startFrame === now.startFrame - to.startFrame)
    return moved || (lengthOf(was) !== lengthOf(now) && !(together && lengthOf(from) !== lengthOf(to)))
  }
  for (const change of changesBetween(before, after)) {
    if (change.kind === 'added') {
      const { now } = change
      say(!isClip(now) ? 'captionsAdded' : isShot(now) ? 'shotsAdded' : following.isBed(now) ? 'musicAdded' : 'soundsAdded', now, change)
    } else if (change.kind === 'removed') {
      const { was } = change
      say(!isClip(was) ? 'captionsRemoved' : isShot(was) ? 'shotsRemoved' : followed.isBed(was) ? 'musicRemoved' : 'soundsRemoved', was, { marks: [] })
    } else if (change.kind === 'cut') say(change.lost.some((frames) => frames > 0) ? 'shorter' : 'split', change.was, change)
    else if (change.kind === 'seam') {
      const [was, now] = [seamShown(change.was), seamShown(change.now)]
      const { from, to } = change
      const marks = now ? [markOf('changed', { ...to, endFrame: to.startFrame + Math.max(1, now.frames ?? 1) })] : []
      if (was || now) say(!was ? 'transitionsAdded' : now ? 'transitionsChanged' : 'transitionsRemoved', { ...to, id: `${from.id}>${to.id}` }, { marks })
    } else if (change.kind === 'aspect') {
      continue
    } else {
      const { was, now } = change
      if (!isClip(was) || !isClip(now)) {
        if (isClip(was) || isClip(now)) continue
        if (was.text !== now.text) say('captionsRewritten', now)
        if (!equal(captionStyle(was), captionStyle(now))) say('captionsRestyled', now)
        if (retimed(was, now)) say('captionsRetimed', now)
        continue
      }
      const longer = lengthOf(now) - lengthOf(was)
      // 剪短一镜，淡入淡出跟着收短，那不是他调的声音：按现在的长短比。
      const heardDifferently = !equal(shownItem({ ...now, audio: was.audio }), shownItem(now))
      if (isShot(now)) {
        const swapped = was.url !== now.url || was.sourceNodeId !== now.sourceNodeId
        if (swapped) say('swapped', now)
        if (longer !== 0) say(longer < 0 ? 'shorter' : 'longer', now)
        else if (!swapped && was.offsetStartFrame !== now.offsetStartFrame) say('slipped', now)
        const [shownWas, shownNow] = [shownItem(was), shownItem(now)]
        if ('framings' in shownWas && 'framings' in shownNow && !equal(shownWas.framings, shownNow.framings)) say('framed', now)
        if (heardDifferently) say('soundChanged', now)
      } else if (heardDifferently || was.url !== now.url || retimed(was, now)) say(following.isBed(now) ? 'musicChanged' : 'soundsChanged', now)
    }
  }
  return hit
}

/**
 * 看旧版时时间轴上框哪几段：旧版里和现在不一样的镜头、字幕、转场。框是一整列，别的框合起来已经盖满的就不再套一层。
 * 旧版里没有的画不出来；声音也不框，配乐一框就是整条片子。这两样顶上「回去以后」那句说。
 */
export function versionMarks(now: TimelineState, viewed: TimelineState): TimelineMark[] {
  const marks = [...factsBetween(now, viewed)].flatMap(([what, items]) => /^(sound|music)/.test(what) ? [] : [...items.values()].flatMap((item) => item.marks))
  // 先框镜头、长的在前，再轮到字幕。
  const captions = new Set(viewed.textClips.map(({ id }) => id))
  const rank = (mark: TimelineMark) => (captions.has(mark.clipId) ? 1e9 : 0) - lengthOf(mark)
  const boxed: TimelineMark[] = []
  for (const mark of marks.sort((one, other) => rank(one) - rank(other))) {
    const reached = boxed.reduce((at, box) => box.startFrame <= at ? Math.max(at, box.endFrame) : at, mark.startFrame)
    if (reached < mark.endFrame) boxed.push(mark)
    boxed.sort((one, other) => one.startFrame - other.startFrame)
  }
  return boxed
}

export function versionFacts(before: TimelineState, after: TimelineState, called: ClipCalled): TimelineVersionDone[] {
  const [had, has] = [itemsOf(before), itemsOf(after)]
  if (had.length === 0 && has.length > 0) return [{ what: 'first', count: inOrder(after).length || has.length }]
  if (had.length > 0 && has.length === 0) return [{ what: 'cleared' }]
  const hit = factsBetween(before, after)
  return VERSION_FACTS.flatMap((what): TimelineVersionDone[] => {
    const items = hit.get(what)
    if (!items) return what === 'aspect' && !sameAspects(before, after) ? [{ what, ...aspectChange(before, after) }] : []
    const [only] = items.values()
    return [{ what, count: items.size, ...(items.size === 1 && only.clip ? { clip: called(only.clip) } : {}) }]
  })
}

/** 开始留之前就有的那一份：不知道是谁剪的、剪过什么，只说有几镜。 */
export const openedFacts = (timeline: TimelineState): TimelineVersionDone[] => [{ what: 'opened', count: inOrder(timeline).length || itemsOf(timeline).length }]

/** 换成了哪种画幅：新来的那种；只是换了哪种当主画幅、少了一种，就写现在的主画幅。 */
function aspectChange(before: TimelineState, after: TimelineState): Pick<TimelineVersionDone, 'aspect'> {
  const now = after.aspects ?? []
  return { aspect: now.find((aspect) => !before.aspects?.includes(aspect)) ?? now[0] }
}
