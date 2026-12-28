import { editTimeline, type TimelineOperation } from './kernel/timelineKernel'
import { drawnRows, pictureRows, soundRows, underRows, type TimelineClip, type TimelineRow, type TimelineRowTarget, type TimelineState } from './timelineTypes'

// 「松手会落在哪」只在这里答。拖时间轴上的、从镜头格和素材格拖进来的、从电脑里拖进来的，都走这两步：
// 先看指针在哪一行（rowTargetAt），再让内核真做一遍（landingOf）。屏上亮的就是它做出来的结果，松手再做一遍还是它。

type RowKind = 'picture' | 'sound'
type Rows = Pick<TimelineState, 'tracks'>
/** 屏上现在画着的一行，从上到下排。waiting = 平时空着不画、等着接东西才画出来的。 */
export type TimelineRowsMeasured = readonly { kind: RowKind; layer: number; top: number; bottom: number; waiting: boolean }[]

/** 离两行中间的缝这么近，算插在中间。 */
const SEAM_REACH = 6

export const measureTimelineRows = (tracksElement: Element): TimelineRowsMeasured =>
  [...tracksElement.querySelectorAll<HTMLElement>('[data-row-layer]')].map((row) => {
    const { top, bottom } = row.getBoundingClientRect()
    return { kind: row.dataset.rowKind === 'sound' ? 'sound' : 'picture', layer: Number(row.dataset.rowLayer), top, bottom, waiting: row.dataset.rowWaiting === 'true' }
  })

/** 指针在这个高度，说的是哪一行。画面往上、往下出了头，声音往下出了头，就在最外面新开一行；停在两行中间的缝上，就插在中间。 */
export function rowTargetAt(rows: TimelineRowsMeasured, kind: RowKind, clientY: number): TimelineRowTarget {
  const own = rows.filter((row) => row.kind === kind).sort((a, b) => a.top - b.top)
  if (own.every((row) => row.waiting)) return { layer: 0 }
  const [highest, lowest] = [own[0], own.at(-1)!]
  // 声音上面是画面，没有「再往上」。主行空着时，它下面不另开一行：放进主行就是。
  if (kind === 'picture' && clientY < highest.top) return { layer: highest.layer + 1, insert: true }
  if (clientY > lowest.bottom && !lowest.waiting) return { layer: lowest.layer + (kind === 'picture' ? -1 : 1), insert: true }
  for (const [index, lower] of own.slice(1).entries()) {
    const upper = own[index]
    // 缝归离主行（或第一行声音）远的那一行：它往外让。
    if (clientY >= upper.bottom - SEAM_REACH && clientY <= lower.top + SEAM_REACH) return { layer: Math.abs(upper.layer) > Math.abs(lower.layer) ? upper.layer : lower.layer, insert: true }
  }
  return { layer: own.find((row) => clientY >= row.top && clientY <= row.bottom)?.layer ?? 0 }
}

/**
 * 一次拖动里，一直问它「指针说的是哪一行」。时间轴贴着窗口的底：下面多出一行，上面的都往上让，能让到指针底下来。
 * 行自己挪了、手没动，不算换行：先照行没挪时认，手上下走多少就还多少，还完就照屏上的认。
 */
export function aimAtRows(measure: () => TimelineRowsMeasured): (kind: RowKind, clientY: number) => TimelineRowTarget {
  let last: { kind: RowKind; top: number; clientY: number } | undefined, owed = 0
  return (kind, clientY) => {
    const rows = measure(), top = rows.find((row) => row.kind === kind && row.layer === 0)?.top
    if (top === undefined || last?.kind !== kind) owed = 0
    else owed = Math.sign(owed + top - last.top) * Math.max(0, Math.abs(owed + top - last.top) - Math.abs(clientY - last.clientY))
    last = top === undefined ? undefined : { kind, top, clientY }
    return rowTargetAt(rows, kind, clientY + owed)
  }
}

/** 最外面能多出一行的三个地方：最上面、画面最下面、声音最下面。 */
export type TimelineEdge = 'over' | 'under' | 'sound'

export type TimelineLanded = {
  clip: TimelineClip
  /** 这一下来到这一行的都有谁：手里那一段，和跟它一起挪过来的。 */
  clips: readonly TimelineClip[]
  trackId: string
  kind: RowKind
  /** 在第几行。新开的行，按它插在哪儿算。 */
  layer: number
  /** 真的会多出一行。 */
  opens: boolean
  /** 多出来的这一行在哪一边。 */
  edge: TimelineEdge
  /** 在那一边的最外面，不是插在两行中间。 */
  outermost: boolean
}

/** 做完以后那一段在哪。 */
export function landedIn(before: Rows, after: Rows, clipId: string): TimelineLanded | null {
  const fromMain = (timeline: Rows) => [...pictureRows(timeline).slice(0, 1), ...underRows(timeline)]
  for (const [edge, rowsOf] of [['over', pictureRows], ['under', fromMain], ['sound', soundRows]] as const) {
    const rows = rowsOf(after)
    for (const track of rows) {
      const clip = track.clips.find((item) => item.id === clipId)
      if (!clip) continue
      // 照松手前画着的行数：拖空了要收掉的那一行，这时还画着。
      const was = rowsOf(before), away = rows.slice(0, rows.indexOf(track)).reduce((at, row) => Math.max(at, was.findIndex((old) => old.id === row.id) + 1), 0)
      const already = was.find((row) => row.id === track.id), opens = !already
      return { clip, clips: track.clips.filter((item) => item === clip || !already?.clips.some(({ id }) => id === item.id)), trackId: track.id, kind: edge === 'sound' ? 'sound' : 'picture', layer: edge === 'under' ? -away : away, opens, edge, outermost: opens && away === was.length }
    }
  }
  const kept = after.tracks.find((track) => track.clips.some((item) => item.id === clipId))
  const clip = kept?.clips.find((item) => item.id === clipId)
  return kept && clip ? { clip, clips: [clip], trackId: kept.id, kind: 'picture', layer: 0, opens: false, edge: 'over', outermost: false } : null
}

/** 照这一步真做一遍，看那一段会落在哪。做不成是 null。 */
export function landingOf(timeline: TimelineState, operation: TimelineOperation, clipId: string): { landed: TimelineLanded; after: TimelineState } | null {
  const edited = editTimeline(timeline as Parameters<typeof editTimeline>[0], [operation])
  const landed = edited.ok ? landedIn(timeline, edited.timeline, clipId) : null
  return landed && { landed, after: edited.timeline }
}

/** 手里拎着一段的时候屏上画什么。没拎着、或只在自己那一行里左右挪时是 null。 */
export type TimelineLanding = {
  clipId: string
  /** 复制着走：手里是哪一段的副本，原来那段留在原处。 */
  fromId?: string
  /** 按下那一刻：有哪几行照它画，松手前不多不少，行不在手底下跑。 */
  before: TimelineState
  /** 松手以后。拖的是时间轴上已有的，时间轴此刻就是它，不另带一份。 */
  after?: TimelineState
  /** 哪几边的新行位置腾出来过，腾几行写几个：拖着的时候一直留着，一边只跳一次。 */
  rooms: readonly TimelineEdge[]
}

const soundsDrawn = (timeline: Rows): TimelineRow[] => drawnRows(timeline).filter(({ role }) => role === 'sound')
const roomsAt = (rooms: readonly TimelineEdge[], edge: TimelineEdge): TimelineEdge[] => rooms.filter((room) => room === edge)

export function nextLanding(current: TimelineLanding | null, { clipId, fromId, before, after }: Omit<TimelineLanding, 'after' | 'rooms'> & { after: TimelineState }, incoming = false): TimelineLanding | null {
  const landed = landedIn(before, after, clipId)
  // 镜头换行带着自己的配音：配音另开的那一行也一直留着，拖回来又拖出去不跟着一跳一跳。
  const voices = landed?.kind === 'picture' ? soundsDrawn(after).length - soundsDrawn(before).length : 0
  const stays = !incoming && !current && before.tracks.some((track) => track.id === landed?.trackId && track.clips.some((clip) => clip.id === (fromId ?? clipId)))
  if (!landed || stays) return current?.clipId === clipId ? current : null
  const held = current?.rooms ?? [], opening: TimelineEdge[] = [...(landed.outermost ? [landed.edge] : []), ...Array<TimelineEdge>(Math.max(0, voices)).fill('sound')]
  const more = (['over', 'under', 'sound'] as const).flatMap((edge) => roomsAt(opening, edge).slice(roomsAt(held, edge).length))
  const rooms = more.length > 0 ? [...held, ...more] : held
  if (current?.clipId === clipId && current.before === before && current.rooms === rooms && !incoming) return current
  return { clipId, ...(fromId ? { fromId } : {}), before, rooms, ...(incoming ? { after } : {}) }
}

/** 从外面拿来的，松手以后还要等文件读完：这中间时间轴自己变了，就照真的画。 */
export const landingOn = (timeline: Rows, landing: TimelineLanding | null | undefined): TimelineLanding | null => !landing || (landing.after && landing.before !== timeline) ? null : landing
/** 行里的东西照哪一份画：从外面拎着一份进来时，照松手以后的；别的时候就是时间轴此刻。 */
export const timelineOnScreen = <T extends Rows>(timeline: T, landing: TimelineLanding | null | undefined): T | TimelineState => landingOn(timeline, landing)?.after ?? timeline

/** room = 松手会多出来的那一行，或者给它腾着的位置。 */
export type TimelineRowOnScreen = TimelineRow | { role: 'room'; edge: TimelineEdge }

/**
 * 屏上此刻从上到下画哪几行。面板照它画，高度也照它算：画了几行就有几行的高，松手那一下谁都不挪。
 * 手里拎着一段时，它能去的那几行照按下那一刻画，行不在手底下跑；要落的那一行空着没画出来，这时也画。
 */
export function rowsOnScreen(timeline: Rows, lit: TimelineLanding | null | undefined): TimelineRowOnScreen[] {
  const landing = landingOn(timeline, lit)
  if (!landing) return drawnRows(timeline)
  const { before, after = timeline, clipId, rooms } = landing
  const landed = landedIn(before, after, clipId)
  const pressed = drawnRows(before, before.tracks.find((track) => track.id === landed?.trackId))
  const from = (...roles: TimelineRow['role'][]) => pressed.filter(({ role }) => roles.includes(role))
  const room = (edge: TimelineEdge): TimelineRowOnScreen => ({ role: 'room', edge })
  // 拎着镜头时，声音行照此刻的画：配音跟去了哪一行，现在就看得见。少了一行的先空着位置，松手才收。
  const was = from('sound'), sounds = landed?.kind === 'sound' ? was : soundsDrawn(after)
  const spare = was.length + roomsAt(rooms, 'sound').length - sounds.length
  return [...roomsAt(rooms, 'over').map(room), ...from('main', 'overlay'), ...roomsAt(rooms, 'under').map(room), ...from('backdrop'), ...sounds, ...Array.from({ length: spare }, () => room('sound'))]
}
