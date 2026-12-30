// 他指的那几样，跟着那句话走。
//
// 句子里只有链接（哪张卡、哪一版、哪一块）；发出去那一刻再记下它叫什么、画面在哪，放进这条消息本来就带着的
// 上下文快照里，不加存盘字段。之后那张卡改了名、换了版、删了，这句话说的还是他当时指的那一样。
import { z } from 'zod'
import type { AgentContextHandle, AgentContextSnapshot } from './agentContextSnapshot'
import type { RegionRect } from './imageRegion'
import { mentionAsFileName, mentionUrlsInOrder } from './storyboard/promptMentions'
import { parseThingUrl, thingMark, type Thing, type ThingInText } from './thingLink'

const factsSchema = z.object({
  name: z.string(),
  /** 指的是哪一版；`older` = 发的时候卡上摆着的已经不是它。 */
  resultId: z.string().optional(),
  versionNo: z.number().int().positive().optional(),
  older: z.literal(true).optional(),
  /** 时间轴上从第几秒到第几秒，来自哪张卡。 */
  seconds: z.tuple([z.number(), z.number()]).optional(),
  fromNodeId: z.string().optional(),
  /** 他看见的那张画面；视频再写第几秒。 */
  picture: z.object({ url: z.string().min(1), at: z.number().nonnegative().optional() }).optional(),
})
export type PointedFacts = Readonly<z.infer<typeof factsSchema>>
/** 句子里的一枚，和它当时的样子。`facts` 没有 = 发的时候就已经不在了。 */
export type PointedThing = ThingInText & Readonly<{ facts?: PointedFacts }>

/** 要裁成图的那一块：哪张图（视频的第几秒）、哪个框；没有框就是整张。 */
export type PointedPictureSource = Readonly<{ url: string; at?: number; box?: RegionRect }>

const POINTED = 'pointed'

/** 他指的那一枚 → 这条消息带着走的一条引用。 */
export function pointedHandle({ url, thing, n }: ThingInText, facts: PointedFacts, revision: string): AgentContextHandle | null {
  if (thing.kind === 'time') return null
  const targetId = thing.kind === 'clip' ? thing.clipId : thing.nodeId
  return {
    // 同一张卡上可以圈好几处，所以一枚一条，不按卡合并。
    id: `${POINTED}:${n ?? url}`, kind: thing.kind === 'clip' ? 'timelineClip' : 'canvasNode', targetId, revision,
    intentRole: 'source', locator: { type: 'custom', key: POINTED, value: url },
    display: { title: [n && thingMark(n), facts.name].filter(Boolean).join(' · ') }, extensions: facts,
  }
}

const pointedUrl = ({ locator }: AgentContextHandle): string | null =>
  (locator?.type === 'custom' && locator.key === POINTED && typeof locator.value === 'string' ? locator.value : null)

/** 这句话指着的几样，按先后。快照是从盘上读回来的，写坏的那条当作没有。 */
export function pointedInMessage(text: string, snapshot: AgentContextSnapshot | undefined): readonly PointedThing[] {
  const facts = new Map(snapshot?.handles.flatMap((handle) => {
    const url = pointedUrl(handle)
    const read = url ? factsSchema.safeParse(handle.extensions) : null
    return url && read?.success ? [[url, read.data] as const] : []
  }))
  return mentionUrlsInOrder(text).flatMap((url) => {
    const link = parseThingUrl(url)
    return link ? [{ ...link, url, facts: facts.get(url) }] : []
  })
}

/** 指的东西在下面单说，别的引用照旧列。 */
export const withoutPointed = (snapshot: AgentContextSnapshot): AgentContextSnapshot =>
  ({ ...snapshot, handles: snapshot.handles.filter((handle) => pointedUrl(handle) === null) })

/** 句子里那一枚写成字：指的东西写它的号，附件写文件名。内部地址不外发。 */
export function mentionInWords(url: string): string {
  const link = parseThingUrl(url)
  return link ? (link.n ? thingMark(link.n) : '') : mentionAsFileName(url)
}

/**
 * 他指的那几样当时叫什么（链接 → 名字）。那句话只剩字的地方（对话的名字、整理过的旧对话）都从这里取：
 * 过两天再看，「镜 03 和镜 05 对调」认得出，「① 和 ② 对调」认不出。
 */
export function pointedNames(snapshot: AgentContextSnapshot | undefined): Readonly<Record<string, string>> {
  return Object.fromEntries(snapshot?.handles.flatMap((handle) => {
    const url = pointedUrl(handle)
    const name = url && factsSchema.safeParse(handle.extensions).data?.name
    return url && name ? [[url, name]] : []
  }) ?? [])
}

const short = (value: number): string => String(Number(value.toFixed(2)))

function what(thing: Thing, facts: PointedFacts): string {
  const name = facts.name ? ` "${facts.name}"` : ''
  if (thing.kind === 'time') return `${short(thing.seconds)}s into the film`
  if (thing.kind === 'clip') {
    const at = facts.seconds ? `, ${facts.seconds.map(short).join('-')}s on the timeline` : ''
    return `timeline clip${name} (clipId ${thing.clipId})${at}${facts.fromNodeId ? `, made by card ${facts.fromNodeId}` : ''}`
  }
  const version = facts.versionNo ? `, version ${facts.versionNo}${facts.older ? ' (not the one on the card now)' : ''}` : ''
  if (thing.kind === 'node') return `card${name} (nodeId ${thing.nodeId})${version}`
  const { x, y, width, height } = thing.box
  return `only one area of card${name} (nodeId ${thing.nodeId})${version}; the area is x ${short(x)}-${short(x + width)}, y ${short(y)}-${short(y + height)} of the picture`
}

/** 给模型看的：①②③ 各是什么。`note` = 它的画面怎么样了（附在下面 / 没附上，为什么）。 */
export function describePointed(things: readonly PointedThing[], note: (thing: PointedThing) => string): string {
  const lines = things.flatMap((entry) => {
    if (!entry.n) return []
    if (!entry.facts && entry.thing.kind !== 'time') return [`${thingMark(entry.n)} is no longer in this project.`]
    return [`${thingMark(entry.n)} = ${what(entry.thing, entry.facts ?? { name: '' })}. ${note(entry)}`.trimEnd()]
  })
  return lines.length ? `[What the creator pointed at in this message]\n${lines.join('\n')}` : ''
}
