// 「指到的东西」怎么写成一条链接（纯函数）。同一条链接，用户的话里、助手的回话里、历史里都能用：
//   画布上的卡    nomi:canvas/<节点>（挑的是它的旧版本就带 ?v=<哪一版>）
//   卡上圈的一处  nomi:canvas/<节点>?v=<哪一版>&box=<左,上,宽,高>（0–1，按图的宽高算）
//   时间轴的一段  nomi:clip/<片段>
//   片子的第几秒  nomi:time/<秒>
// `n` 是它在这句话里的号（①②③）。用户指的才有；助手说到一样东西时没有。
import { MIN_REGION_SIDE, type RegionRect } from './imageRegion'

export type Thing =
  | Readonly<{ kind: 'node'; nodeId: string; take?: string }>
  | Readonly<{ kind: 'area'; nodeId: string; take: string; box: RegionRect }>
  | Readonly<{ kind: 'clip'; clipId: string }>
  | Readonly<{ kind: 'time'; seconds: number }>

export type ThingLink = Readonly<{ thing: Thing; n?: number }>
/** 句子里的一枚：原样的链接和读出来的东西。链接就是它的身份。 */
export type ThingInText = ThingLink & Readonly<{ url: string }>

const SCHEME = 'nomi:'

const short = (value: number): string => String(Number(value.toFixed(4)))

export function thingUrl({ thing, n }: ThingLink): string {
  const query = new URLSearchParams()
  if ('take' in thing && thing.take) query.set('v', thing.take)
  if (thing.kind === 'area') {
    query.set('box', [thing.box.x, thing.box.y, thing.box.width, thing.box.height].map(short).join(','))
  }
  if (n !== undefined) query.set('n', String(n))
  const path = thing.kind === 'clip' ? `clip/${encodeURIComponent(thing.clipId)}`
    : thing.kind === 'time' ? `time/${short(thing.seconds)}`
      : `canvas/${encodeURIComponent(thing.nodeId)}`
  // 逗号不用转义：这条链接助手也要会写，人也看得懂。
  const tail = query.toString().replace(/%2C/g, ',')
  return `${SCHEME}${path}${tail ? `?${tail}` : ''}`
}

function boxOf(text: string | null): RegionRect | null {
  const [x, y, width, height, ...rest] = (text ?? '').split(',').map(Number)
  if (rest.length || ![x, y, width, height].every(Number.isFinite)) return null
  const inside = x! >= 0 && y! >= 0 && x! + width! <= 1.0001 && y! + height! <= 1.0001
  return inside && width! >= MIN_REGION_SIDE / 2 && height! >= MIN_REGION_SIDE / 2 ? { x: x!, y: y!, width: width!, height: height! } : null
}

function thingOf(place: string, id: string, query: URLSearchParams): Thing | null {
  if (!id) return null
  if (place === 'clip') return { kind: 'clip', clipId: id }
  if (place === 'time') return Number(id) >= 0 ? { kind: 'time', seconds: Number(id) } : null
  if (place !== 'canvas') return null
  const take = query.get('v')
  if (!query.has('box')) return take ? { kind: 'node', nodeId: id, take } : { kind: 'node', nodeId: id }
  const box = boxOf(query.get('box'))
  return box && take ? { kind: 'area', nodeId: id, take, box } : null
}

/** 认不出就是 null：别的网址、写坏的链接都不当成「指到的东西」。 */
export function parseThingUrl(url: string): ThingLink | null {
  const match = /^nomi:([a-z]+)\/([^?#]+)(?:\?([^#]*))?$/.exec(url)
  if (!match) return null
  const query = new URLSearchParams(match[3] ?? '')
  let id: string
  try { id = decodeURIComponent(match[2]!) } catch { return null }
  const thing = thingOf(match[1]!, id, query)
  if (!thing) return null
  const n = Number(query.get('n'))
  return Number.isInteger(n) && n > 0 ? { thing, n } : { thing }
}

/** 两个框叠在一起的那部分占多少（0–1）。 */
function overlap(a: RegionRect, b: RegionRect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  if (width <= 0 || height <= 0) return 0
  return (width * height) / (a.width * a.height + b.width * b.height - width * height)
}

/** 手画两次不会分毫不差：大半叠在一起就是同一处。 */
const SAME_SPOT = 0.7

export function sameThing(a: Thing | null, b: Thing | null): boolean {
  if (!a || !b) return false
  if (a.kind === 'node' && b.kind === 'node') return a.nodeId === b.nodeId && a.take === b.take
  if (a.kind === 'area' && b.kind === 'area') return a.nodeId === b.nodeId && a.take === b.take && overlap(a.box, b.box) >= SAME_SPOT
  if (a.kind === 'clip' && b.kind === 'clip') return a.clipId === b.clipId
  return a.kind === 'time' && b.kind === 'time' && Math.abs(a.seconds - b.seconds) < 0.05
}

/** 下一个号：接着最大的往下数。删掉 ① 时 ② 还是 ②，已经写在句子里的不会变成说另一样东西。 */
export function nextNumber(links: readonly ThingLink[]): number {
  return Math.max(0, ...links.map((link) => link.n ?? 0)) + 1
}

/** 号写成字：①②③，过了二十写 (21)。 */
export const thingMark = (n: number): string => (n <= 20 ? String.fromCodePoint(0x245f + n) : `(${n})`)

const LINK_IN_TEXT = /\[((?:\\.|[^\]\\\n])*)\]\((nomi:(?:canvas|clip|time)\/[^)\s]*)\)/g

export function canvasCardLink(words: string, nodeId: string): string {
  const url = thingUrl({ thing: { kind: 'node', nodeId } })
  return '[' + words.replace(/[\\[\]]/g, '\\$&') + '](' + url + ')'
}

/** 只换助手整卡链接的地址，保留原来的名字、版本引用、圈选和时间轴链接。 */
export function resolveCanvasCardLinks(text: string, nodes: ReadonlyMap<string, string | null>): string {
  if (!nodes.size || !text.includes('](nomi:canvas/')) return text
  return text.replace(LINK_IN_TEXT, (original, words: string, url: string) => {
    const link = parseThingUrl(url)
    if (link?.thing.kind !== 'node' || url.includes('?')) return original
    const nodeId = nodes.get(link.thing.nodeId)
    return nodeId ? '[' + words + '](' + thingUrl({ thing: { kind: 'node', nodeId } }) + ')' : original
  })
}

/**
 * 画不出标签的地方（复制出去的字、问话卡的选项、写进提示词和文稿的字）只留名字：「[镜 03](nomi:…)」→「镜 03」。
 * 地址里有编号，那是给软件认的，不给人看。
 */
export function withoutThingUrls(text: string): string {
  return text.includes('](nomi:') ? text.replace(LINK_IN_TEXT, (_, words: string) => words.replace(/\\([[\]\\])/g, '$1')) : text
}

/** 同上，整份参数里的每一句话都过一遍；没有链接就原样还回去。 */
export function withoutThingUrlsIn(value: unknown): unknown {
  if (typeof value === 'string') return withoutThingUrls(value)
  if (Array.isArray(value)) {
    const next = value.map(withoutThingUrlsIn)
    return next.some((entry, index) => entry !== value[index]) ? next : value
  }
  if (!value || typeof value !== 'object') return value
  const next = Object.entries(value).map(([key, entry]) => [key, withoutThingUrlsIn(entry)] as const)
  return next.some(([key, entry]) => entry !== (value as Record<string, unknown>)[key]) ? Object.fromEntries(next) : value
}
