import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { nameEndingAt, namesInText, nameStartedAt, referenceNumberAt } from './promptMentions'

// 写到名字按 Tab 就连上：只算「光标这里该给什么」，不碰界面、不碰画布。每次最多给一样。

/** 字里叫得到的一张图。 */
export type CalledImage = Readonly<{
  /** 来源卡 id。 */
  key: string
  /** 字里叫它什么；`title` 是卡上的全名，同名的几张靠它分。 */
  name: string
  title: string
  url: string
  /** 已经是这张卡的参考：按 Tab 只补头像。 */
  linked: boolean
  thumbnailUrl?: string
}>

/** 宿主在他停手那一刻给的名单。 */
export type PromptCallSheet = Readonly<{
  /** 全片的名字，没出图的也在：简称只对得上一个才认。 */
  names: readonly string[]
  /** 这个名字能用的图；第一张是先用的，后面是同名可换的。没出图的、他删过的是空的。只问字里写到的那几个。 */
  images: (name: string) => readonly CalledImage[]
  /** 现在的参考图，按发送时的先后：「图2」就是第二张。 */
  references: readonly Readonly<{ url: string; name: string; thumbnailUrl?: string }>[]
  /** 收满了：上限几张。 */
  full?: number
  /** 这几张按先后放进来，真放得下的那几张（已经连着的都算）。 */
  fits: (picked: readonly CalledImage[]) => CalledImage[]
}>

export type OfferPick = Readonly<{ image: CalledImage; at: number }>

/** `at` 是标签画在哪；`skip` 是按 Esc 收起时记下的那几处写法。 */
export type PromptOffer = Readonly<{ at: number; skip: readonly string[] }> & (
  /** 刚写完名字（第一枚是它，后面是别处还没连的）、「图2」（replace 换掉那几个字）、长名字写到一半（complete 是还差的字）。 */
  | Readonly<{ kind: 'name'; picks: readonly [OfferPick, ...OfferPick[]]; replace?: readonly [number, number]; complete?: string }>
  /** 字早写好了，或刚贴进来一段：末尾一颗全管。 */
  | Readonly<{ kind: 'text'; picks: readonly [OfferPick, ...OfferPick[]] }>
  | Readonly<{ kind: 'full'; image: CalledImage; max: number }>
)

/** 头像在摊平的字里占一个字符。 */
const CHIP = '\uFFFC'

/** 文档摊成一串字（段落之间、换行各一个换行符，头像占一个字符）；`pos` 是每个字符在文档里的位置。 */
function flatten(doc: ProseMirrorNode) {
  let text = ''
  const pos: number[] = []
  const chips = new Set<string>()
  const put = (chars: string, at: number) => { for (let i = 0; i < chars.length; i += 1) pos.push(at + i); text += chars }
  doc.descendants((node, at, parent) => {
    if (node.isTextblock) { if (parent?.firstChild !== node) put('\n', at); return }
    if (node.isText) put(node.text!, at)
    else if (node.type.name === 'hardBreak') put('\n', at)
    else if (node.isInline) { put(CHIP, at); chips.add(String(node.attrs.url ?? '')) }
  })
  return { text, pos, chips }
}

/** Esc 收起的那一处还写在字里就不再出；`…` 开头的是长名字写到一半那次，写完整以后另算。 */
export const stillSkipped = (text: string, skipped: ReadonlySet<string>) => new Set([...skipped].filter((written) => text.includes(written.replace(/^…/, ''))))

type OfferInput = Readonly<{
  doc: ProseMirrorNode
  /** 光标；没有焦点或选着一段字是 null。 */
  caret: number | null
  /** 这段字不是他刚一个个打出来的：早写好的、刚贴进来的。 */
  whole: boolean
  skipped: ReadonlySet<string>
}>

/** 先后：早写好的一整段 → 「图2」 → 刚写完的名字 → 长名字写到一半。 */
export function promptReferenceOffer({ doc, caret, whole, skipped: before }: OfferInput, sheet: PromptCallSheet): PromptOffer | null {
  const { text, pos, chips } = flatten(doc)
  if (!text.trim()) return null
  const skipped = stillSkipped(text, before)
  /** 第 index 个字符后面的位置。 */
  const after = (index: number) => pos[index - 1]! + 1
  const written = (hit: { start: number; end: number }) => text.slice(hit.start, hit.end)
  /** 这个名字还没有头像、没被收起，是哪张图。 */
  const imageFor = (hit: { name: string; start: number; end: number }) => {
    const images = sheet.images(hit.name)
    return images.some((image) => chips.has(image.url)) || skipped.has(written(hit)) ? undefined : images[0]
  }
  /** 字里写到、还没连、也放得下的那几张；`first` 先占位置。 */
  const unlinked = (first?: CalledImage): OfferPick[] => {
    const rest = namesInText(text, sheet.names).flatMap((hit) => {
      const image = imageFor(hit)
      return image && !image.linked && image.key !== first?.key ? [{ image, at: after(hit.end) }] : []
    })
    if (!rest.length) return rest
    const fits = new Set(sheet.fits([...(first ? [first] : []), ...rest.map((pick) => pick.image)]))
    return rest.filter((pick) => fits.has(pick.image))
  }

  if (whole) {
    const [first, ...rest] = unlinked()
    if (first) {
      const picks = [first, ...rest] as const
      return { kind: 'text', at: after(text.length), picks, skip: picks.flatMap(({ image }) => namesInText(text, [image.name]).map(written)) }
    }
  }
  if (caret === null) return null
  let at = pos.findIndex((position) => position >= caret)
  if (at < 0) at = text.length

  const number = referenceNumberAt(text, at)
  const numbered = number && sheet.references[number.index - 1]
  if (numbered && !skipped.has(written(number))) {
    return {
      kind: 'name', at: caret, skip: [written(number)], replace: [caret - (number.end - number.start), caret],
      picks: [{ image: { key: '', title: numbered.name, linked: true, ...numbered }, at: caret }],
    }
  }
  const hit = nameEndingAt(text, at, sheet.names)
  if (hit) {
    const image = imageFor(hit)
    if (!image) return null
    if (sheet.fits([image]).length) return { kind: 'name', at: caret, skip: [written(hit)], picks: [{ image, at: caret }, ...unlinked(image)] }
    return sheet.full === undefined ? null : { kind: 'full', at: caret, skip: [written(hit)], image, max: sheet.full }
  }
  const started = nameStartedAt(text, at, sheet.names)
  const image = started && imageFor(started)
  if (!started || !image || skipped.has(`…${written(started)}`) || !sheet.fits([image]).length) return null
  return { kind: 'name', at: caret, skip: [`…${written(started)}`], picks: [{ image, at: caret }], complete: started.name.slice(started.end - started.start) }
}
