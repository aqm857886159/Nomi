import equal from 'fast-deep-equal'
import { TIMELINE_RECEIPT_LIMIT, type TimelineReceipt } from '../../../../electron/shared/agentCapabilities/timelineWrite'
import { requireClip } from '../kernel/timelineClips'
import { itemsOf, shotsOf } from '../kernel/timelineFollow'
import { clipVisibleFrames, lastEndOf, type Span } from '../kernel/timelineGeometry'
import type { TimelineEditResult, TimelineOperation } from '../kernel/timelineKernel'
import type { TimelineClip, TimelineState } from '../timelineTypes'

// 回执只讲事实：拿改之前和改之后的时间轴对一遍，不看模型说了什么。这样回执里的起止帧和重新读到的一定一样。

/** 这个操作点名了哪几段。转场落在后一段的开头。 */
function namedBy(operation: TimelineOperation): (string | undefined)[] {
  if (operation.kind === 'place') return 'sequence' in operation ? operation.sequence.map(({ clip }) => clip.id) : operation.clips.map(({ clip }) => clip.id)
  if (operation.kind === 'transition') return [operation.toClipId]
  return [
    ...('clipId' in operation ? [operation.clipId] : []),
    ...('clipIds' in operation ? operation.clipIds ?? [] : []),
    ...('id' in operation ? [operation.id] : []),
  ]
}

/** 放完镜头给模型自己核对：哪几镜该上还没上，哪一镜的同一段画面放了两遍。一镜切成两半不算放重。 */
function shotFacts(after: TimelineState, shotIds: readonly string[]): string[] {
  const clips = after.tracks.flatMap((track) => track.clips)
  const usesOf = (id: string) => clips.filter((clip) => clip.sourceNodeId === id)
  const windowOf = (clip: TimelineClip) => clip.type === 'image' ? { from: 0, to: 1 } : { from: clip.offsetStartFrame, to: clip.frameCount - clip.offsetEndFrame }
  const shownTwice = (uses: TimelineClip[]) => uses.map(windowOf).sort((left, right) => left.from - right.from).some((window, index, all) => index > 0 && window.from < all[index - 1].to)
  const fact = (text: string, ids: readonly string[]) => ids.length > 0 ? [`${text}: ${ids.slice(0, TIMELINE_RECEIPT_LIMIT).join(', ')}`] : []
  return [
    ...fact('Generated but not on the timeline', shotIds.filter((id) => usesOf(id).length === 0)),
    ...fact('On the timeline twice', [...new Set(clips.map((clip) => clip.sourceNodeId))].filter((id) => shownTwice(usesOf(id)))),
  ]
}

/** 没了的那几样，和是不是点名要删的；没点名的是跟着镜头一起走的。高亮、聊天那一行、给模型的回执都读这一份。 */
export function removedItems(before: TimelineState, after: TimelineState, operations: readonly TimelineOperation[]) {
  const left = new Set(itemsOf(after).map((item) => item.id))
  const named = new Set(operations.flatMap((operation) => operation.kind === 'remove' || (operation.kind === 'text' && operation.action === 'remove') ? namedBy(operation) : []))
  return itemsOf(before).filter((item) => !left.has(item.id)).map((item) => ({ item, named: named.has(item.id) }))
}

/** 改之前和改之后对一遍：点名改了的、顺带挪了的、跟着走的字幕、跟着删的字幕。给模型的回执和给人看的那句都从这里来。 */
export function timelineChanges(before: TimelineState, after: TimelineState, operations: readonly TimelineOperation[]) {
  const named = new Map(operations.flatMap((operation) => namedBy(operation).flatMap((id) => id ? [[id, operation.kind] as const] : [])))
  const was = new Map(itemsOf(before).map((item) => [item.id, item]))
  const now = new Map(itemsOf(after).map((item) => [item.id, item]))
  const changed: NonNullable<TimelineReceipt['changed']> = []
  const pushed: NonNullable<TimelineReceipt['pushed']> = []
  const captionsMoved: typeof pushed = []
  const captionsRemoved: NonNullable<TimelineReceipt['captionsRemoved']> = []
  // 转场记在后一段名下。
  const cutInto = ({ transitions = [] }: TimelineState, clipId: string) => transitions.filter((item) => item.toClipId === clipId)
  const untouched = (clipId: string) => equal(was.get(clipId), now.get(clipId)) && equal(cutInto(before, clipId), cutInto(after, clipId))
  for (const item of now.values()) {
    const old = was.get(item.id)
    const { id: clipId, sourceNodeId, startFrame, endFrame } = item
    // 没点名却是新来的：切开以后的后半段，或跟着镜头放上来的字幕。
    const op = named.get(clipId) ?? (old ? undefined : 'type' in item ? 'split' : 'place')
    if (op && untouched(clipId)) continue
    if (op) changed.push({ op, clipId, ...(sourceNodeId ? { sourceId: sourceNodeId } : {}), startFrame, endFrame })
    else if (old && old.startFrame !== startFrame) ('type' in item ? pushed : captionsMoved).push({ clipId, startFrame, wasStartFrame: old.startFrame })
  }
  for (const { item, named: asked } of removedItems(before, after, operations)) {
    if (asked || 'type' in item) changed.push({ op: asked ? named.get(item.id) ?? 'remove' : 'remove', clipId: item.id })
    else captionsRemoved.push({ clipId: item.id, text: item.text })
  }
  return { changed, pushed, captionsMoved, captionsRemoved }
}

type Placed = Span & { id: string }

/** 操作写了帧数的，那一段该占哪几帧。 */
function placeAsked(operation: TimelineOperation, before: TimelineState): Placed | undefined {
  if (operation.kind === 'text') {
    if (operation.action === 'remove' || (operation.startFrame ?? operation.endFrame) === undefined) return undefined
    const id = operation.action === 'add' ? operation.id : operation.clipId
    const now = before.textClips.find((clip) => clip.id === id)
    return { id, startFrame: operation.startFrame ?? now?.startFrame ?? 0, endFrame: operation.endFrame ?? now?.endFrame ?? 0 }
  }
  if ((operation.kind !== 'move' && operation.kind !== 'place') || !('startFrame' in operation) || operation.startFrame === undefined) return undefined
  const clip = operation.kind === 'move' ? requireClip(before, operation.clipId).clip : operation.sequence.find((item) => item.clip.type !== 'audio')?.clip
  return clip && { id: clip.id, startFrame: operation.startFrame, endFrame: operation.startFrame + clip.endFrame - clip.startFrame }
}

type Why = 'taken' | 'freed' | 'closes_up' | 'shortest' | 'source_end' | 'film_start' | 'neighbour'
/** 没照要求落下的一处：要的、落的、为什么。只在这里算；给模型的英文在下面，给人看的那句在 timelinePlanSummary.ts。 */
export type Miss = { id: string; /** 第几个操作要的。 */ step: number; why: Why; holders: readonly Placed[]; canRipple?: boolean }
  & ({ kind: 'place'; asked: Span; landed: Span } | { kind: 'length'; asked: number; got: number })

/** 想放的地方现在是谁占着。 */
function whoIsThere(after: TimelineState, { id, startFrame, endFrame }: Placed): Pick<Miss, 'why' | 'holders'> {
  const lane = after.textClips.some((clip) => clip.id === id) ? after.textClips
    : after.tracks.find((track) => track.type === 'audio')?.clips.find((clip) => clip.id === id) ? after.tracks.flatMap((track) => track.type === 'audio' ? track.clips : []) : shotsOf(after).all
  const others = lane.filter((other) => other.id !== id)
  const holders = others.filter((other) => other.startFrame < endFrame && other.endFrame > startFrame)
  return { holders, why: holders.length > 0 ? 'taken' : startFrame >= lastEndOf(others) ? 'closes_up' : 'freed' }
}

/** 裁剪要的长短没全给：先碰到了哪条边界。 */
function trimStoppedBy(after: TimelineState, { clipId, edge, deltaFrame }: Extract<TimelineOperation, { kind: 'trim' }>): Pick<Miss, 'why' | 'holders' | 'canRipple'> {
  const { clip, track } = requireClip(after, clipId)
  if (edge === 'left' ? deltaFrame > 0 : deltaFrame < 0) return { why: 'shortest', holders: [] }
  if (clip.type !== 'image' && clip[edge === 'left' ? 'offsetStartFrame' : 'offsetEndFrame'] === 0) return { why: 'source_end', holders: [] }
  const holders = track.clips.filter((other) => edge === 'left' ? other.endFrame === clip.startFrame : other.startFrame === clip.endFrame)
  return { why: holders.length > 0 ? 'neighbour' : 'film_start', holders, canRipple: shotsOf(after).all.includes(clip) }
}

/** 这一刀真的让这一段变长（正）或变短（负）了几帧。 */
export function trimGot(before: TimelineState, done: TimelineState, { clipId }: { clipId: string }): number {
  return clipVisibleFrames(requireClip(done, clipId).clip) - clipVisibleFrames(requireClip(before, clipId).clip)
}

/**
 * 要的和落的比一次，每种操作都从这里查：当步没落到、整批做完仍不在那里，才算一处；后面的步骤改到了就不算。
 * 记下的是最后一次写了帧数的那步：值是空的 = 正好落在要的地方。
 */
export function askedAndLanded(operations: readonly TimelineOperation[], states: readonly TimelineState[]): Map<string, Miss | undefined> {
  const after = states[states.length - 1]
  const said = new Map<string, Miss | undefined>()
  operations.forEach((operation, index) => {
    const [before, done] = [states[index], states[index + 1]]
    const asked = placeAsked(operation, before)
    const missing = (timeline: TimelineState) => asked && itemsOf(timeline).find((item) => item.id === asked.id && (item.startFrame !== asked.startFrame || (!('type' in item) && item.endFrame !== asked.endFrame)))
    const landed = missing(after)
    if (asked) said.delete(asked.id)
    if (asked && !landed) said.set(asked.id, undefined)
    else if (asked && landed && missing(done)) said.set(asked.id, { kind: 'place', id: asked.id, step: index, asked, landed, ...whoIsThere(after, asked) })
    if (operation.kind !== 'trim') return
    const wanted = operation.edge === 'left' ? -operation.deltaFrame : operation.deltaFrame
    const got = trimGot(before, done, operation)
    const met = got === wanted || !itemsOf(after).some(({ id }) => id === operation.clipId)
    said.set(`${operation.clipId} length`, met ? undefined : { kind: 'length', id: operation.clipId, step: index, asked: wanted, got, ...trimStoppedBy(done, operation) })
  })
  return said
}

function missNote(miss: Miss): string {
  const them = miss.holders.map(({ id, startFrame, endFrame }) => `${id} (${startFrame}-${endFrame})`).join(', ')
  const many = miss.holders.length > 1
  const why = {
    taken: `${them} ${many ? 'are' : 'is'} there`,
    freed: 'that place was taken then and is free now',
    closes_up: 'the last one closes up to the one before it',
    shortest: 'a clip keeps at least one frame, and one for each of its captions',
    source_end: 'its source has no more frames on that side',
    film_start: 'it already started at frame 0',
    neighbour: `${them} was in the way`,
  }[miss.why] + (miss.canRipple ? '. Write ripple:true to make the later shots follow' : '')
  return miss.kind === 'place'
    ? `${miss.id} is at ${miss.landed.startFrame}-${miss.landed.endFrame}, not ${miss.asked.startFrame}-${miss.asked.endFrame}: ${why}`
    : `${miss.id} got ${Math.abs(miss.got)} of the ${Math.abs(miss.asked)} frames ${miss.asked > 0 ? 'longer' : 'shorter'}: ${why}`
}

/** 声音比最后一个画面长出多少帧，成片就多出多少帧黑屏。没有画面时不算。 */
function soundPastPicture({ tracks }: TimelineState): { frames: number; clipId?: string } {
  const picture = lastEndOf(tracks.filter((track) => track.type === 'visual').flatMap((track) => track.clips))
  const [last] = tracks.filter((track) => track.type === 'audio').flatMap((track) => track.clips).sort((left, right) => right.endFrame - left.endFrame)
  return picture > 0 && last ? { frames: Math.max(0, last.endFrame - picture), clipId: last.id } : { frames: 0 }
}

/** 照做了、但有话要说的。整批做完再写，说的都是最后的样子：半路上被压短、后来又删掉的字幕不提。 */
export function timelineNotes(before: TimelineState, operations: readonly TimelineOperation[], { steps, yielded }: Pick<TimelineEditResult, 'steps' | 'yielded'>): string[] {
  const states = [before, ...steps]
  const after = states[steps.length]
  const now = new Map(itemsOf(after).map((item) => [item.id, item]))
  const landed = askedAndLanded(operations, states)
  const crowded = [...yielded].flatMap(([id, how]) => {
    const item = now.get(id)
    return item && !landed.has(id) ? [`${id} ${how} to ${item.startFrame}-${item.endFrame}`] : []
  })
  const joined = ({ transitions = [] }: TimelineState, toClipId: string) => transitions.some((item) => item.toClipId === toClipId)
  const cut = operations.flatMap((operation, index) => operation.kind === 'transition' ? [] : (states[index].transitions ?? []).filter(({ fromClipId, toClipId }) =>
    now.has(fromClipId) && now.has(toClipId) && !joined(states[index + 1], toClipId) && !joined(after, toClipId)))
  const rest = operations.flatMap((operation) => {
    const item = operation.kind === 'replace' && 'clip' in operation ? now.get(operation.clipId) : undefined
    return item && 'offsetEndFrame' in item && item.offsetEndFrame > 0 ? [`${item.id} ${item.offsetEndFrame} frames`] : []
  })
  const past = soundPastPicture(after)
  const note = (title: string, said: readonly string[]) => said.length > 0 ? [`${title} (${said.length}): ${said.slice(0, 5).join('; ')}${said.length > 5 ? '; …' : ''}`] : []
  return [
    ...note('Not as asked', [...landed.values()].flatMap((miss) => miss ? [missNote(miss)] : [])),
    ...note('No room at their own place', crowded),
    ...note('Removed with their cut', cut.map((item) => `${item.fromClipId}>${item.toClipId} ${item.type}`)),
    ...note('End of the new source left out, because a replaced clip keeps its length', rest),
    ...(past.frames > soundPastPicture(before).frames ? [`${past.clipId} now runs ${past.frames} frames past the last picture; the film ends in black for that long`] : []),
  ]
}

export function timelineReceipt(
  before: TimelineState,
  after: TimelineState,
  operations: readonly TimelineOperation[],
  result: Pick<TimelineEditResult, 'steps' | 'yielded'>,
  /** 画布上该进成片的镜头。 */
  shotIds: readonly string[],
): TimelineReceipt {
  const lists = timelineChanges(before, after, operations)
  const { changed, pushed, captionsMoved, captionsRemoved } = lists
  const unlisted = Object.values(lists).reduce((sum, list) => sum + Math.max(0, list.length - TIMELINE_RECEIPT_LIMIT), 0)
  const notes = [
    ...timelineNotes(before, operations, result),
    ...(operations.some(({ kind }) => kind === 'place') ? shotFacts(after, shotIds) : []),
    ...(equal(before, after) ? ['Nothing on the timeline changed'] : []),
    ...(unlisted > 0 ? [`${unlisted} more clips are not listed here; read_timeline shows all of them`] : []),
  ]
  const column = <K extends string, T>(key: K, list: T[]) => list.length > 0 ? { [key]: list.slice(0, TIMELINE_RECEIPT_LIMIT) } as { [P in K]: T[] } : {}
  return {
    timelineId: 'main',
    totalFrames: lastEndOf(itemsOf(after)),
    ...column('changed', changed), ...column('pushed', pushed), ...column('captionsMoved', captionsMoved), ...column('captionsRemoved', captionsRemoved),
    ...(notes.length > 0 ? { notes } : {}),
  }
}
