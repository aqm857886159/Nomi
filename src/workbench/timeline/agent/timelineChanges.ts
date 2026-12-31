import equal from 'fast-deep-equal'
import type { PreviewAspectRatio } from '../../workbenchTypes'
import { resolveClipAudio } from '../clipAudio'
import { clipFramingImpact, hasMeasuredRatio, type ClipFramingImpact } from '../clipFraming'
import { sameAspects, viewedAspect } from '../composition'
import { layerOf } from '../kernel/timelineClips'
import { itemsOf, shotsOf, shotUnder, type Item } from '../kernel/timelineFollow'
import { byStart, moveTo } from '../kernel/timelineGeometry'
import type { TimelineOperation } from '../kernel/timelineKernel'
import { shownItem, shownSeams, type Seam } from '../kernel/timelineShown'
import type { TimelineClip, TimelineState } from '../timelineTypes'

// 改了什么，只有这一份名单：拿改之前和改之后的时间轴对一遍。高亮、聊天那一行、给模型的回执、播放头都读它。
// 操作只用来认「点名了谁」，里面的帧数、秒数、文字一概不带进名单：要的不一定是落下的。

/** 点名要它做什么。没点名的是被别处带着动的。 */
export type Asked = Readonly<{
  /** 最后点到它的那种操作，只写进给模型的回执。 */
  op: TimelineOperation['kind']
  /** 第几个操作放上来的：一起放的说成一句。 */
  placed?: number
  gone?: boolean
  moved?: boolean
}>
/** 高亮里的一条色带。removed = 这里少了东西，added = 新来的，changed = 还是它，长短、位置或设置变了。 */
export type TimelineMark = { kind: 'removed' | 'added' | 'changed'; clipId: string; startFrame: number; endFrame: number }

/** 名单上的一条，说一件事。marks 空着的是被带着动的，不标。 */
export type TimelineChange = Readonly<{ at: number; marks: readonly TimelineMark[]; asked?: Asked; /** 它变短、没了或变长以后，后面的镜头正好跟着合拢或让开。 */ follow?: 'closed' | 'opened' }> & (
  /** layer：新来的，放在主行以外时写第几层；原来就有的，点名换了行才写，换到第几层。 */
  | { kind: 'added'; now: Item; layer?: number }
  | { kind: 'removed'; was: Item }
  /** part = 切开以后的第几段。 */
  | { kind: 'edited' | 'moved'; was: Item; now: Item; part?: number; layer?: number }
  /** 一段切成了几段。lost[i] = 第 i 个切口上去掉了几帧。 */
  | { kind: 'cut'; was: TimelineClip; pieces: readonly TimelineClip[]; lost: readonly number[] }
  | { kind: 'seam'; from: TimelineClip; to: TimelineClip; was?: Seam; now?: Seam }
  | { kind: 'aspect'; fromAspect: PreviewAspectRatio; toAspect: PreviewAspectRatio; unmeasured: readonly TimelineClip[]; impacted: readonly Readonly<{ clip: TimelineClip; impact: ClipFramingImpact }>[] }
)

export const isClip = (item: Item): item is TimelineClip => 'type' in item
export const lengthOf = ({ startFrame, endFrame }: Pick<Item, 'startFrame' | 'endFrame'>) => endFrame - startFrame
const sourceEnd = (clip: TimelineClip) => clip.frameCount - clip.offsetEndFrame
export const markOf = (kind: TimelineMark['kind'], { id, startFrame, endFrame }: Item): TimelineMark => ({ kind, clipId: id, startFrame, endFrame })

/** 这个操作点名了哪几段。 */
function namedBy(operation: TimelineOperation): (string | undefined)[] {
  if (operation.kind === 'place') return 'sequence' in operation ? operation.sequence.map(({ clip }) => clip.id) : operation.clips.map(({ clip }) => clip.id)
  return [
    ...('clipId' in operation ? [operation.clipId] : []),
    ...('clipIds' in operation ? operation.clipIds ?? [] : []),
    ...('id' in operation ? [operation.id] : []),
  ]
}

function askedOf(operations: readonly TimelineOperation[]): Map<string, Asked> {
  const asked = new Map<string, Asked>()
  operations.forEach((operation, index) => {
    const { kind } = operation
    const text = kind === 'text' ? operation : undefined
    const retimed = text && text.action !== 'remove' && (text.startFrame ?? text.endFrame) !== undefined
    const wants: Asked = {
      op: kind,
      ...(kind === 'place' ? { placed: index } : {}),
      ...(kind === 'remove' || text?.action === 'remove' ? { gone: true } : {}),
      ...(kind === 'move' || kind === 'shift' || retimed ? { moved: true } : {}),
    }
    for (const id of namedBy(operation)) if (id) asked.set(id, { ...asked.get(id), ...wants })
  })
  return asked
}

/** 切出来的那一半没有来历可查：在点名切过的那几段里，找同一份素材、画面重叠最多的那一段。 */
function cutFrom(piece: TimelineClip, cut: readonly TimelineClip[]): TimelineClip | undefined {
  const shared = (clip: TimelineClip) => clip.type === 'image' ? 1 : Math.min(sourceEnd(clip), sourceEnd(piece)) - Math.max(clip.offsetStartFrame, piece.offsetStartFrame)
  return cut.filter((clip) => clip.type === piece.type && clip.sourceNodeId === piece.sourceNodeId && clip.url === piece.url && shared(clip) > 0)
    .sort((left, right) => shared(right) - shared(left))[0]
}

/** 只切了一刀、别的什么都没做的话，这一半该是什么样：头尾接着原来那一段，切口上两边都不带淡入淡出。图片没有中间，少掉的都算在尾巴上。 */
function justCut(whole: TimelineClip, pieces: readonly TimelineClip[], index: number): TimelineClip {
  const piece = pieces[index]
  const [first, last] = [index === 0, index === pieces.length - 1]
  const still = whole.type === 'image'
  const head = still || !first ? 0 : piece.offsetStartFrame - whole.offsetStartFrame
  const tail = !last ? 0 : still ? lengthOf(whole) - pieces.reduce((sum, item) => sum + lengthOf(item), 0) : piece.offsetEndFrame - whole.offsetEndFrame
  const startFrame = first ? whole.startFrame : pieces[index - 1].endFrame
  const endFrame = startFrame + head + lengthOf(piece) + tail
  const { audio } = whole
  return {
    ...whole, id: piece.id, startFrame, endFrame,
    ...(still ? { frameCount: piece.frameCount } : { offsetStartFrame: piece.offsetStartFrame - head, offsetEndFrame: piece.offsetEndFrame - tail }),
    ...(audio ? { audio: resolveClipAudio({ ...audio, ...(first ? {} : { fadeInFrames: 0 }), ...(last ? {} : { fadeOutFrames: 0 }) }, endFrame - startFrame) } : {}),
  }
}

/** 同一段改之前和改之后：没变的不上名单，只挪了位置的另算一种。 */
function compare(was: Item, now: Item, asked?: Asked, layer?: number): Extract<TimelineChange, { kind: 'edited' | 'moved' }>[] {
  if (layer === undefined && equal(shownItem(was), shownItem(now))) return []
  const kind = equal(shownItem({ ...moveTo(was, now.startFrame), id: now.id }), shownItem(now)) ? 'moved' : 'edited'
  return [{ kind, was, now, at: now.startFrame, asked, ...(layer === undefined ? {} : { layer }), marks: (kind === 'edited' ? asked : asked?.moved) ? [markOf('changed', now)] : [] }]
}

/** 每一段在第几层。字幕不分层；老项目垫底的那一行当主行说，助手从来不知道有它。 */
const layersIn = (timeline: TimelineState) => new Map(timeline.tracks.flatMap((track) => track.clips.map((clip): [string, number] => [clip.id, layerOf(timeline, track.id) ?? 0])))

export function timelineChanges(
  before: TimelineState,
  after: TimelineState,
  operations: readonly TimelineOperation[],
  sourceRatios?: ReadonlyMap<string, number>,
): TimelineChange[] {
  const asked = askedOf(operations)
  const was = new Map(itemsOf(before).map((item) => [item.id, item]))
  const now = new Map(itemsOf(after).map((item) => [item.id, item]))
  const [rowsBefore, rowsAfter] = [layersIn(before), layersIn(after)]
  /** 点名换了行的，换到第几层。别的行收掉了、层数跟着变的不算。 */
  const newRow = (wasId: string, nowId: string) => asked.get(nowId)?.moved && rowsBefore.get(wasId) !== rowsAfter.get(nowId) ? rowsAfter.get(nowId) : undefined

  // 先认出切开的：原来那一段 → 现在的几段，按素材里的先后排。
  const cut = [...was.values()].filter(isClip).filter(({ id }) => operations.some((operation) => operation.kind === 'split' && operation.clipId === id))
  const piecesOf = new Map<string, TimelineClip[]>()
  const added: Item[] = []
  for (const item of now.values()) {
    if (was.has(item.id)) continue
    const whole = isClip(item) && asked.get(item.id)?.placed === undefined ? cutFrom(item, cut) : undefined
    if (!whole || !isClip(item)) added.push(item)
    else piecesOf.set(whole.id, [...(piecesOf.get(whole.id) ?? [now.get(whole.id)].flatMap((left) => left && isClip(left) ? [left] : [])), item]
      .sort((left, right) => left.offsetStartFrame - right.offsetStartFrame || left.startFrame - right.startFrame))
  }
  /** 改之前的那一段，现在从哪一段起、到哪一段止。没了就是空的。 */
  const headOf = (id: string) => piecesOf.get(id)?.[0] ?? now.get(id)
  const tailOf = (id: string) => piecesOf.get(id)?.at(-1) ?? now.get(id)

  const shots = shotsOf(before)
  const inOrder = [...shots.all].sort((left, right) => left.startFrame - right.startFrame)
  const left = inOrder.filter(({ id }) => headOf(id))
  // 没了的那一段，现在的时间轴上是哪一处：跟着前面最近那个还在的镜头走，不越过后面那个；后面没有镜头了，没了的镜头就在片尾。
  // 跟着镜头一起没的，就是那一镜的地方。
  const seamOf = (item: Item): number => {
    const owner = (shotUnder(shots, item) ?? item).id
    const shot = inOrder.find(({ id }) => id === owner && !headOf(id))
    const { startFrame } = shot ?? item
    const previous = left.filter((other) => other.startFrame <= startFrame).at(-1)
    const next = left.find((other) => other.startFrame >= startFrame)
    const end = shot ? previous ? tailOf(previous.id)!.endFrame : 0 : Infinity
    const shift = !previous ? 0 : startFrame < previous.endFrame ? headOf(previous.id)!.startFrame - previous.startFrame : tailOf(previous.id)!.endFrame - previous.endFrame
    return Math.min(startFrame + shift, next ? headOf(next.id)!.startFrame : end)
  }
  /** 这一镜的末尾从 was.endFrame 到了 end，后面那一镜是不是正好跟着挪了这么多。中间连着没了的几镜一起算。 */
  const followOf = (shot: Item, end: number): TimelineChange['follow'] => {
    if (!inOrder.some(({ id }) => id === shot.id)) return undefined
    let { endFrame } = shot
    for (const other of inOrder) if (!headOf(other.id) && other.startFrame <= endFrame) endFrame = Math.max(endFrame, other.endFrame)
    const next = inOrder.find(({ id, startFrame }) => startFrame >= endFrame && id !== shot.id && headOf(id))
    const shift = next ? headOf(next.id)!.startFrame - next.startFrame : 0
    return shift === 0 || shift !== end - endFrame ? undefined : shift < 0 ? 'closed' : 'opened'
  }

  const changes: TimelineChange[] = added.map((item) => {
    const layer = rowsAfter.get(item.id)
    return { kind: 'added', now: item, ...(layer ? { layer } : {}), at: item.startFrame, asked: asked.get(item.id), marks: [markOf('added', item)] }
  })
  for (const item of was.values()) {
    const pieces = piecesOf.get(item.id)
    const head = headOf(item.id)
    if (!head) {
      const at = seamOf(item)
      changes.push({ kind: 'removed', was: item, at, asked: asked.get(item.id), follow: followOf(item, at), marks: [{ kind: 'removed', clipId: item.id, startFrame: at, endFrame: at + 1 }] })
    } else if (!isClip(item) || !pieces || pieces.length === 1) {
      // 切开以后只留下一段，编号不是原来那个：也是点名切的。
      changes.push(...compare(item, head, asked.get(head.id) ?? (head.id === item.id ? undefined : { op: 'split' }), newRow(item.id, head.id)).map((change) => lengthOf(head) === lengthOf(item) ? change : { ...change, follow: followOf(item, head.endFrame) }))
    } else {
      const lost = pieces.slice(1).map((piece, index) => item.type === 'image' ? 0 : Math.max(0, piece.offsetStartFrame - sourceEnd(pieces[index])))
      const shorter = lost.some((frames) => frames > 0)
      const follow = followOf(item, pieces.at(-1)!.endFrame)
      changes.push({
        kind: 'cut', was: item, pieces, lost, at: pieces[0].startFrame, asked: asked.get(item.id), ...(shorter ? { follow } : {}),
        marks: pieces.map((piece) => markOf(piece.id === item.id ? 'changed' : 'added', piece)),
      })
      // 切完又单独动过其中一段的，另说；没点名、只是被带着挪了的不说。
      changes.push(...pieces.flatMap((piece, index) => compare(justCut(item, pieces, index), piece, asked.get(piece.id), newRow(item.id, piece.id))
        .filter((change) => change.kind === 'edited' || change.asked?.moved)
        .map((change) => ({ ...change, part: index + 1, marks: [], ...(!shorter && index === pieces.length - 1 ? { follow } : {}) }))))
    }
  }

  // 接缝：切开以后，进这一段的转场跟着前半走，出这一段的跟着后半走，还是原来那一条。
  const wholeOf = new Map([...piecesOf].flatMap(([id, pieces]) => [[`>${pieces[0].id}`, id], [`${pieces.at(-1)!.id}>`, id]]))
  const keyOf = ({ fromClipId, toClipId }: Pick<Seam, 'fromClipId' | 'toClipId'>) => `${wholeOf.get(`${fromClipId}>`) ?? fromClipId}>${wholeOf.get(`>${toClipId}`) ?? toClipId}`
  const [seamsBefore, seamsAfter] = [new Map(shownSeams(before).map((seam) => [`${seam.fromClipId}>${seam.toClipId}`, seam])), new Map(shownSeams(after).map((seam) => [keyOf(seam), seam]))]
  const askedSeams = new Set(operations.flatMap((operation) => operation.kind === 'transition' ? [`${operation.fromClipId}>${operation.toClipId}`, keyOf(operation)] : []))
  for (const key of new Set([...seamsBefore.keys(), ...seamsAfter.keys()])) {
    const [old, current] = [seamsBefore.get(key), seamsAfter.get(key)]
    const named = askedSeams.has(key)
    // 没点名、还放得出来的不算变：没写时长的转场本来就跟着两边的长短走。
    if (old && current && old.type === current.type && (old.frames === current.frames || (!named && current.frames !== undefined))) continue
    const [from, to] = current ? [now.get(current.fromClipId), now.get(current.toClipId)] : [tailOf(old!.fromClipId), headOf(old!.toClipId)]
    // 哪一头没了，转场就是跟着那一段没的，删那一段的话已经说了。
    if (!from || !to || !isClip(from) || !isClip(to)) continue
    const endFrame = to.startFrame + Math.max(1, current?.frames ?? 1)
    changes.push({
      kind: 'seam', from, to, was: old, now: current, at: to.startFrame, asked: named ? { op: 'transition' } : undefined,
      marks: named ? [{ kind: !old ? 'added' : current ? 'changed' : 'removed', clipId: to.id, startFrame: to.startFrame, endFrame }] : [],
    })
  }
  const [wasAspect, nowAspect] = [viewedAspect(before), viewedAspect(after)]
  if (wasAspect !== nowAspect || !sameAspects(before, after)) {
    const unmeasured: TimelineClip[] = []
    const impacted = after.tracks
      .filter((track) => track.type === 'visual')
      .flatMap((track) => track.clips)
      .sort(byStart)
      .flatMap((clip) => {
        const ratio = sourceRatios?.get(clip.id) ?? clip.sourceAspectRatio
        if (!hasMeasuredRatio(ratio)) {
          if (clip.type !== 'audio') unmeasured.push(clip)
          return []
        }
        const impact = clipFramingImpact(clip, nowAspect, ratio)
        return impact ? [{ clip, impact }] : []
      })
    changes.push({
      kind: 'aspect',
      fromAspect: wasAspect,
      toAspect: nowAspect,
      impacted,
      unmeasured,
      at: impacted[0]?.clip.startFrame ?? 0,
      asked: operations.some((operation) => operation.kind === 'aspect') ? { op: 'aspect' } : undefined,
      marks: impacted.map(({ clip }) => markOf('changed', clip)),
    })
  }
  return changes.sort((left, right) => left.at - right.at)
}
