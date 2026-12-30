// 「指到的东西」怎么写成一条链接（纯函数）。同一条链接，用户的话里、助手的回话里、历史里都能用：
//   画布上的卡    nomi:canvas/<节点>（挑的是它的旧版本就带 ?v=<哪一版>）
//   卡上圈的一处  nomi:canvas/<节点>?v=<哪一版>&box=<左,上,宽,高>（0–1，按图的宽高算）
//   时间轴的一段  nomi:clip/<片段>
//   片子的第几秒  nomi:time/<秒>
// `n` 是它在这句话里的号（①②③）。用户指的才有；助手说到一样东西时没有。
import { MIN_REGION_SIDE, type RegionRect } from '../../generationCanvas/regionEdit/regionEdit'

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

/**
 * 小图只露出圈住的那一块：窗口多宽多高、整张图在窗口后面多大、往左上挪多少。
 * 圈得又长又窄时窗口宽夹在上下限里，居中露一截。
 */
export function croppedPicture(box: RegionRect, aspect: number, height: number, limits: Readonly<{ min: number; max: number }>): Readonly<{
  width: number; height: number; image: Readonly<{ width: number; height: number; left: number; top: number }>
}> {
  const wanted = (box.width / box.height) * aspect * height
  const width = Math.min(limits.max, Math.max(limits.min, wanted))
  // 盖满窗口的最小放大：图的显示高 = 让圈住的那一块既够宽又够高。
  const imageHeight = Math.max(height / box.height, width / box.width / aspect)
  const imageWidth = imageHeight * aspect
  return {
    width, height,
    image: {
      width: imageWidth, height: imageHeight,
      left: width / 2 - (box.x + box.width / 2) * imageWidth,
      top: height / 2 - (box.y + box.height / 2) * imageHeight,
    },
  }
}
