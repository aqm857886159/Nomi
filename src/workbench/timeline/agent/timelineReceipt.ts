import { TIMELINE_RECEIPT_LIMIT, TIMELINE_RECEIPT_NOTE_MAX_CHARS, type TimelineReceipt } from '../../../../electron/shared/agentCapabilities/timelineWrite'
import { layerOf, requireClip } from '../kernel/timelineClips'
import { itemsOf, shotsOf, type Item } from '../kernel/timelineFollow'
import { clipVisibleFrames, lastEndOf, type Span } from '../kernel/timelineGeometry'
import { trimAsked } from '../kernel/timelineOperationRules'
import type { TimelineEditResult, TimelineOperation } from '../kernel/timelineKernel'
import { pictureRows, soundRows, underRows, type TimelineClip, type TimelineState } from '../timelineTypes'
import { computeTimelineDuration } from '../timelineMath'
import { readingTime, timelineReading, type ShotName } from './timelineReading'
import { isClip, timelineChanges, type TimelineChange } from './timelineChanges'

// 给模型的回执。改了什么从 timelineChanges.ts 那份名单来，不看模型说了什么：回执里的起止帧和重新读到的一定一样。
// 这里只多算一件名单上没有的：要的和落的差在哪。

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

/** 名单分成给模型的四列：点名改了的、顺带挪了的、跟着走的字幕、跟着删的字幕。 */
function receiptLists(changes: readonly TimelineChange[], before: TimelineState, after: TimelineState, name: ShotName) {
  const current = timelineReading(after, name)
  const previous = timelineReading(before, name)
  type Changed = NonNullable<TimelineReceipt['changed']>[number]
  const changed = new Map<string, Changed>()
  const pushed: NonNullable<TimelineReceipt['pushed']> = []
  const captionsMoved: typeof pushed = []
  const captionsRemoved: NonNullable<TimelineReceipt['captionsRemoved']> = []
  const row = (op: Changed['op'], item: Item, layer?: number): Changed => ({
    op, clipId: item.id, ...(item.sourceNodeId ? { sourceId: item.sourceNodeId } : {}),
    startFrame: item.startFrame, endFrame: item.endFrame, ...(layer === undefined ? {} : { layer }), ...current(item),
  })
  const first = (entry: Changed) => { if (!changed.has(entry.clipId)) changed.set(entry.clipId, entry) }
  for (const change of changes) {
    const { kind, asked } = change
    if (kind === 'aspect') continue
    if (kind === 'added') first(row(asked?.op ?? (isClip(change.now) ? 'split' : 'place'), change.now, change.layer))
    // 一段名下写最后点到它的那种操作：切开、加转场排在单独改它的后面。
    else if (kind === 'cut') change.pieces.forEach((piece) => first(row('split', piece)))
    else if (kind === 'seam') { if (asked) first(row('transition', change.to)) }
    else if (kind === 'removed') {
      if (asked?.gone || isClip(change.was)) changed.set(change.was.id, { op: asked?.op ?? 'remove', clipId: change.was.id, ...previous(change.was) })
      else captionsRemoved.push({ clipId: change.was.id, text: change.was.text, ...previous(change.was) })
    } else {
      const { was, now } = change
      if (was.id !== now.id) changed.set(was.id, { op: 'remove', clipId: was.id, ...previous(was) })
      if (change.part !== undefined || (asked && (kind === 'edited' || asked.moved))) changed.set(now.id, row(asked?.op ?? 'split', now, change.layer))
      else if (was.startFrame !== now.startFrame) (isClip(now) ? pushed : captionsMoved).push({ clipId: now.id, startFrame: now.startFrame, wasStartFrame: was.startFrame, ...current(now) })
    }
  }
  return { changed: [...changed.values()], pushed, captionsMoved, captionsRemoved }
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
  const clip = operation.kind === 'move' ? itemsOf(before).find(({ id }) => id === operation.clipId) : operation.sequence.find((item) => item.clip.type !== 'audio')?.clip
  return clip && { id: clip.id, startFrame: operation.startFrame, endFrame: operation.startFrame + clip.endFrame - clip.startFrame }
}

type Why = 'taken' | 'freed' | 'closes_up' | 'shortest' | 'source_end' | 'film_start' | 'neighbour'
/** 没照要求落下的一处：要的、落的、为什么。只在这里算；给模型的英文在下面，给人看的那句在 timelinePlanSummary.ts。 */
export type Miss = { /** 现在的样子。 */ item: Item; why: Why; holders: readonly Item[]; canRipple?: boolean }
  & ({ kind: 'place'; asked: Span } | { kind: 'length'; edge: 'left' | 'right'; asked: number; got: number })

/** 想放的地方现在是谁占着。没人占着：按次序插入且排在最后的会紧接前一段；其余是当时被占着。 */
function whoIsThere(after: TimelineState, { id, startFrame, endFrame }: Placed, canCloseUp: boolean): Pick<Miss, 'why' | 'holders'> {
  const row = after.tracks.find((track) => track.clips.some((clip) => clip.id === id))
  const lane: readonly Item[] = !row ? after.textClips : row.type === 'audio' || layerOf(after, row.id) ? row.clips : shotsOf(after).all
  const others = lane.filter((other) => other.id !== id)
  const holders = others.filter((other) => other.startFrame < endFrame && other.endFrame > startFrame)
  return { holders, why: holders.length > 0 ? 'taken' : canCloseUp && startFrame >= lastEndOf(others) ? 'closes_up' : 'freed' }
}

/** 裁剪要的长短没全给：先碰到了哪条边界。 */
function trimStoppedBy(after: TimelineState, clipId: string, { edge, deltaFrame }: ReturnType<typeof trimAsked>): Pick<Miss, 'why' | 'holders' | 'canRipple'> {
  const { clip, track } = requireClip(after, clipId)
  if (edge === 'left' ? deltaFrame > 0 : deltaFrame < 0) return { why: 'shortest', holders: [] }
  if (clip.type !== 'image' && clip[edge === 'left' ? 'offsetStartFrame' : 'offsetEndFrame'] === 0) return { why: 'source_end', holders: [] }
  const holders = track.clips.filter((other) => edge === 'left' ? other.endFrame === clip.startFrame : other.startFrame === clip.endFrame)
  return { why: holders.length > 0 ? 'neighbour' : 'film_start', holders, canRipple: shotsOf(after).all.includes(clip) }
}

/** 这一刀真的让这一段变长（正）或变短（负）了几帧。 */
function trimGot(before: TimelineState, done: TimelineState, { clipId }: { clipId: string }): number {
  return clipVisibleFrames(requireClip(done, clipId).clip) - clipVisibleFrames(requireClip(before, clipId).clip)
}

/**
 * 要的和落的比一次，每种操作都从这里查：当步没落到、整批做完仍不在那里，才算一处；后面的步骤改到了就不算。
 * 记下的是最后一次写了帧数的那步：值是空的 = 正好落在要的地方。
 */
function askedAndLanded(operations: readonly TimelineOperation[], states: readonly TimelineState[]): Map<string, Miss | undefined> {
  const after = states[states.length - 1]
  const said = new Map<string, Miss | undefined>()
  /** 占地方的只有同一行的；老项目垫底的那一行和主行算一起。 */
  const laneOf = (id: string) => {
    const row = after.tracks.find((track) => track.clips.some((clip) => clip.id === id))
    return row ? `${row.type} ${layerOf(after, row.id) ?? 0}` : after.textClips.some((clip) => clip.id === id) ? 'text' : 'visual 0'
  }
  const takenLater = (fromIndex: number, target: Placed) => {
    const lane = laneOf(target.id)
    return operations.slice(fromIndex + 1).some((later, offset) => {
      const next = placeAsked(later, states[fromIndex + 1 + offset])
      return Boolean(next && next.id !== target.id && laneOf(next.id) === lane && next.startFrame < target.endFrame && next.endFrame > target.startFrame)
    })
  }
  operations.forEach((operation, index) => {
    const [before, done] = [states[index], states[index + 1]]
    const asked = placeAsked(operation, before)
    const missing = (timeline: TimelineState) => asked && itemsOf(timeline).find((item) => item.id === asked.id && (item.startFrame !== asked.startFrame || (!('type' in item) && item.endFrame !== asked.endFrame)))
    const landed = missing(after)
    if (asked) said.delete(asked.id)
    const canCloseUp = operation.kind === 'move' || (operation.kind === 'text' && operation.action !== 'add')
    if (asked && !landed) said.set(asked.id, undefined)
    else if (asked && landed && (missing(done) || !takenLater(index, asked))) said.set(asked.id, { kind: 'place', item: landed, asked, ...whoIsThere(after, asked, canCloseUp) })
    if (operation.kind !== 'trim') return
    const want = trimAsked(requireClip(before, operation.clipId).clip, operation)
    const wanted = want.edge === 'left' ? -want.deltaFrame : want.deltaFrame
    const got = trimGot(before, done, operation)
    const item = itemsOf(after).find(({ id }) => id === operation.clipId)
    said.set(`${operation.clipId} length`, got === wanted || !item ? undefined : { kind: 'length', item, edge: want.edge, asked: wanted, got, ...trimStoppedBy(done, operation.clipId, want) })
  })
  return said
}

/** 没照要求落下的那几处。 */
export const missesOf = (operations: readonly TimelineOperation[], states: readonly TimelineState[]): Miss[] =>
  [...askedAndLanded(operations, states).values()].flatMap((miss) => miss ? [miss] : [])

type Clock = ReturnType<typeof readingTime>

function holderName(item: Span & { id: string }, clock: Clock): string {
  const time = clock.range(item)
  return time ? `${item.id} (${time})` : item.id
}

function missNote(miss: Miss, clock: Clock): string {
  const { id } = miss.item
  const them = miss.holders.map(item => holderName(item, clock)).join(', ')
  const many = miss.holders.length > 1
  const why = {
    taken: `${them} ${many ? 'are' : 'is'} there`,
    freed: 'that place was taken then and is free now',
    closes_up: 'the last one closes up to the one before it',
    shortest: 'the clip and its captions need a minimum duration',
    source_end: 'the source ends there',
    film_start: 'it already started at 0 s',
    neighbour: `${them} was in the way`,
  }[miss.why] + (miss.canRipple ? '. Write ripple:true to make the later shots follow' : '')
  if (miss.kind === 'place') {
    const wanted = clock.range(miss.asked)
    const landed = clock.range(miss.item)
    return wanted && landed ? `${id} is at ${landed}, not ${wanted}: ${why}` : `${id} could not be placed as requested: ${why}`
  }
  return `${id} got ${clock.length(miss.got)} of the requested ${clock.length(miss.asked)} ${miss.asked > 0 ? 'longer' : 'shorter'}: ${why}`
}

function clipNoteText(text: string, maxChars = TIMELINE_RECEIPT_NOTE_MAX_CHARS): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, Math.max(0, maxChars - 1))}…`
}

function boundedNote(title: string, said: readonly string[]): string[] {
  if (said.length === 0) return []
  const prefix = `${title} (${said.length}): `
  const suffix = '; …'
  const limit = TIMELINE_RECEIPT_NOTE_MAX_CHARS
  const kept: string[] = []
  let used = prefix.length
  const maxItems = Math.min(5, said.length)
  for (let index = 0; index < maxItems; index++) {
    const entry = said[index]!
    const sep = kept.length > 0 ? '; ' : ''
    const hasMore = index + 1 < said.length
    const reserve = hasMore ? suffix.length : 0
    if (used + sep.length + entry.length + reserve <= limit) {
      kept.push(entry)
      used += sep.length + entry.length
      continue
    }
    if (kept.length === 0) {
      const room = Math.max(1, limit - prefix.length - reserve)
      kept.push(clipNoteText(entry, room))
    }
    return [clipNoteText(`${prefix}${kept.join('; ')}${suffix}`, limit)]
  }
  return [clipNoteText(`${prefix}${kept.join('; ')}${said.length > kept.length ? suffix : ''}`, limit)]
}

/** 说了放第几层、最后不在那一层的：那儿被占着就往外找空的，中间也不留空行。 */
function rowNotes(after: TimelineState, operations: readonly TimelineOperation[], clock: Clock): string[] {
  const asked = new Map(operations.flatMap((operation): [string, number | undefined][] => operation.kind === 'move' ? [[operation.clipId, operation.layer]]
    : operation.kind === 'place' && 'sequence' in operation ? operation.sequence.map(({ clip }) => [clip.id, operation.layer]) : []))
  return after.tracks.flatMap((row) => row.clips.flatMap((clip) => {
    const layer = layerOf(after, row.id) ?? 0, want = asked.get(clip.id)
    if (want === undefined || want === layer) return []
    const rows = row.type === 'audio' ? soundRows(after) : want < 0 ? [undefined, ...underRows(after)] : pictureRows(after)
    const holders = (rows[Math.abs(want)]?.clips ?? []).filter((other) => other.startFrame < clip.endFrame && other.endFrame > clip.startFrame)
    const names = holders.slice(0, 2).map(item => holderName(item, clock)).join(', ')
    const holderSummary = holders.length > 2 ? `${names} +${holders.length - 2} more` : names
    return [`${clip.id} is on layer ${layer}, not ${want}: ${holders.length > 0 ? `${holderSummary} ${holders.length > 1 ? 'are' : 'is'} there` : 'no empty layer is kept in between'}`]
  }))
}

/** 声音比最后一个画面长出多少帧，成片就多出多少帧黑屏。没有画面时不算。 */
function soundPastPicture({ tracks }: TimelineState): { frames: number; clipId?: string } {
  const picture = lastEndOf(tracks.filter((track) => track.type === 'visual').flatMap((track) => track.clips))
  const [last] = tracks.filter((track) => track.type === 'audio').flatMap((track) => track.clips).sort((left, right) => right.endFrame - left.endFrame)
  return picture > 0 && last ? { frames: Math.max(0, last.endFrame - picture), clipId: last.id } : { frames: 0 }
}

/** 改了画幅后给模型的事实：有哪些片段露黑边或被裁边，手工取景已保留。 */
function aspectNote(change: Extract<TimelineChange, { kind: 'aspect' }>): string {
  const describe = (clip: TimelineClip) => clip.label && clip.label !== clip.id ? `${clip.id} (${clip.label})` : clip.id
  const pct = (value: number) => `${Math.round(value * 100)}%`
  const list = (items: readonly TimelineClip[]) => `${items.slice(0, TIMELINE_RECEIPT_LIMIT).map(describe).join(', ')}${items.length > TIMELINE_RECEIPT_LIMIT ? ', …' : ''}`
  const parts: string[] = []
  const bars = (edges: 'top-bottom' | 'left-right' | 'both', label: string) => {
    const group = change.impacted.filter((entry) => entry.impact.kind === 'bars' && entry.impact.edges === edges)
    if (group.length === 0) return
    const maxPct = Math.max(...group.map(({ impact }) => impact.kind === 'bars' ? impact.barRatio : 0))
    parts.push(`${group.length} ${group.length === 1 ? 'clip shows' : 'clips show'} ${label} black bars (up to ${pct(maxPct)}): ${list(group.map(({ clip }) => clip))}`)
  }
  bars('top-bottom', 'top/bottom')
  bars('left-right', 'left/right')
  bars('both', 'all-around')
  const cropped = change.impacted.filter((entry) => entry.impact.kind === 'crop')
  if (cropped.length > 0) {
    const maxPct = Math.max(...cropped.map(({ impact }) => impact.kind === 'crop' ? impact.croppedRatio : 0))
    parts.push(`${cropped.length} ${cropped.length === 1 ? 'clip crops' : 'clips crop'} edges (up to ${pct(maxPct)}): ${list(cropped.map(({ clip }) => clip))}`)
  }
  if (change.unmeasured.length) parts.push(`Source dimensions unavailable for: ${list(change.unmeasured)}`)
  if (parts.length === 0) return `Aspect ratio changed to ${change.toAspect}.`
  const hasBars = change.impacted.some(({ impact }) => impact.kind === 'bars')
  return `Aspect ratio changed to ${change.toAspect}. ${parts.join('; ')}. Manual framings were kept${hasBars ? '; use set_clip_properties with fit:"cover" to fill' : ''}.`
}

/** 照做了、但有话要说的。整批做完再写，说的都是最后的样子：半路上被压短、后来又删掉的字幕不提。 */
export function timelineNotes(
  before: TimelineState,
  operations: readonly TimelineOperation[],
  { steps, yielded }: Pick<TimelineEditResult, 'steps' | 'yielded'>,
  changes?: readonly TimelineChange[],
  sourceRatios?: ReadonlyMap<string, number>,
): string[] {
  const resolvedChanges = changes ?? timelineChanges(before, steps[steps.length - 1] ?? before, operations, sourceRatios)
  const states = [before, ...steps]
  const after = states[steps.length]
  const clock = readingTime(after.fps)
  const now = new Map(itemsOf(after).map((item) => [item.id, item]))
  const landed = askedAndLanded(operations, states)
  const crowded = [...yielded].flatMap(([id, how]) => {
    const item = now.get(id)
    if (!item || landed.has(id)) return []
    const time = clock.range(item)
    return [`${id} ${how}${time ? ` to ${time}` : ''}`]
  })
  const cut = resolvedChanges.flatMap((change) => change.kind === 'seam' && !change.asked && change.was && !change.now ? [change.was] : [])
  const aspect = resolvedChanges.flatMap((change) => change.kind === 'aspect' ? [aspectNote(change)] : [])
  const rest = operations.flatMap((operation) => {
    const item = operation.kind === 'replace' && 'clip' in operation ? now.get(operation.clipId) : undefined
    return item && 'offsetEndFrame' in item && item.offsetEndFrame > 0 ? [`${item.id} ${clock.length(item.offsetEndFrame)}`] : []
  })
  const past = soundPastPicture(after)
  return [
    ...aspect,
    ...boundedNote('Not as asked', [...landed.values()].flatMap((miss) => miss ? [missNote(miss, clock)] : [])),
    ...boundedNote('On another layer', rowNotes(after, operations, clock)),
    ...boundedNote('No room at their own place', crowded),
    ...boundedNote('Removed with their cut', cut.map((item) => `${item.fromClipId}>${item.toClipId} ${item.type}`)),
    ...boundedNote('End of the new source left out, because a replaced clip keeps its length', rest),
    ...(past.frames > soundPastPicture(before).frames ? [clipNoteText(`${past.clipId} now runs ${clock.length(past.frames)} past the last picture; the film ends in black for that long`)] : []),
  ]
}

export function timelineReceipt(
  before: TimelineState,
  after: TimelineState,
  operations: readonly TimelineOperation[],
  result: Pick<TimelineEditResult, 'steps' | 'yielded'>,
  /** 画布上该进成片的镜头。 */
  shotIds: readonly string[],
  sourceRatios?: ReadonlyMap<string, number>,
  name: ShotName = () => undefined,
): TimelineReceipt {
  const changes = timelineChanges(before, after, operations, sourceRatios)
  const lists = receiptLists(changes, before, after, name)
  const totalFrames = computeTimelineDuration(after)
  const { changed, pushed, captionsMoved, captionsRemoved } = lists
  const aspectChange = changes.find((change): change is Extract<TimelineChange, { kind: 'aspect' }> => change.kind === 'aspect')
  const sameAspect = changes.length === 0 ? operations.find((op): op is Extract<TimelineOperation, { kind: 'aspect' }> => op.kind === 'aspect') : undefined
  const unlisted = Object.values(lists).reduce((sum, list) => sum + Math.max(0, list.length - TIMELINE_RECEIPT_LIMIT), 0)
  const notes = [
    ...timelineNotes(before, operations, result, changes, sourceRatios),
    ...(operations.some(({ kind }) => kind === 'place') ? shotFacts(after, shotIds).map((entry) => clipNoteText(entry)) : []),
    ...(changes.length === 0 ? [sameAspect ? `Already ${sameAspect.aspectRatio}; nothing on the timeline changed` : 'Nothing on the timeline changed'] : []),
    ...(unlisted > 0 ? [`${unlisted} more clips are not listed here; read_timeline shows all of them`] : []),
  ]
  const column = <K extends string, T>(key: K, list: T[]) => list.length > 0 ? { [key]: list.slice(0, TIMELINE_RECEIPT_LIMIT) } as { [P in K]: T[] } : {}
  return {
    timelineId: 'main',
    totalFrames,
    ...readingTime(after.fps).duration(totalFrames),
    ...(aspectChange ? { aspectRatio: aspectChange.toAspect } : {}),
    ...column('changed', changed), ...column('pushed', pushed), ...column('captionsMoved', captionsMoved), ...column('captionsRemoved', captionsRemoved),
    ...(notes.length > 0 ? { notes } : {}),
  }
}
