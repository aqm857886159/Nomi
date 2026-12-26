import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { encodeMention, nameEndingAt, namesInText, nameStartedAt, referenceNumberAt } from './promptMentions'

// 写到一半按 Tab：连上写到的那张图，或接上这一镜写好的字。只算「光标这里该给什么」，不碰界面、不碰画布。每次最多给一样。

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
  /** 这一镜已经写好的字，不带头像标记；查不到是哪一镜就是空的。 */
  shot: string
}>

export type OfferPick = Readonly<{ image: CalledImage; at: number }>

/** `at` 是标签画在哪；`skip` 是按 Esc 收起时记下的那几处写法。 */
export type PromptOffer = Readonly<{ at: number; skip: readonly string[] }> & (
  /** 刚写完名字（第一枚是它，后面是别处还没连的）、「图2」（replace 换掉那几个字）、长名字写到一半（complete 是还差的字）。 */
  | Readonly<{ kind: 'name'; picks: readonly [OfferPick, ...OfferPick[]]; replace?: readonly [number, number]; complete?: string }>
  /** 字早写好了，或刚贴进来一段：末尾一颗全管。 */
  | Readonly<{ kind: 'text'; picks: readonly [OfferPick, ...OfferPick[]] }>
  | Readonly<{ kind: 'full'; image: CalledImage; max: number }>
  /**
   * 灰着接在后面的字：这一镜写好的，或按 N 写出来的。`picks` 是里面写到的图，`at` 数的是这段字里第几个字后面。
   * `whole` 是整段给的（空着的框、按 N 写的），光标在哪、在不在框里都留着。
   */
  | Readonly<{ kind: 'words'; text: string; picks: readonly OfferPick[]; whole: boolean }>
)
export type WordsOffer = Extract<PromptOffer, { kind: 'words' }>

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

/** 灰字里写到的图也跟着连：已经连着的只补头像，字里有头像的、放不下的不带。`before` 是它前面的字，名字正好从中间断开也认得。 */
function wordsOffer(words: { at: number; before: string; text: string; chips: ReadonlySet<string>; skip: string; whole: boolean }, sheet: PromptCallSheet | null): WordsOffer {
  const { at, before, text, chips, skip, whole } = words
  const picks = (sheet ? namesInText(before + text, sheet.names) : []).flatMap((hit): OfferPick[] => {
    const [image] = hit.end > before.length ? sheet!.images(hit.name) : []
    return image && !chips.has(image.url) ? [{ image, at: hit.end - before.length }] : []
  })
  const fits = new Set(sheet?.fits(picks.map((pick) => pick.image)))
  return { kind: 'words', at, text, picks: picks.filter((pick) => fits.has(pick.image)), skip: [skip], whole }
}

/** 收下灰字时写进框里的那一串：真连上的那几张，名字后面跟着头像。 */
export function wordsWithReferences({ text, picks }: WordsOffer, landed: ReadonlySet<string>): string {
  let out = ''
  let from = 0
  for (const { image, at } of picks) if (landed.has(image.url)) { out += text.slice(from, at) + encodeMention(image.url); from = at }
  return out + text.slice(from)
}

/** 按 N 写出来、还没收下的字：灰着接在全文末尾，跟光标在哪无关。 */
export function writtenWordsOffer(doc: ProseMirrorNode, text: string, sheet: PromptCallSheet | null): WordsOffer {
  const { text: before, chips } = flatten(doc)
  return wordsOffer({ at: doc.content.size - 1, before, text, chips, skip: NO_MORE, whole: true }, sheet)
}

const PAUSE = '，。；：！？,.;:!?\\n'
/** 一段字分成小句，交回每一小句开头是第几个字。 */
const clauseStarts = (text: string) => [...text.matchAll(new RegExp(`[^${PAUSE}\\s][^${PAUSE}]*`, 'g'))].map((clause) => clause.index)

/**
 * 接本镜写好的字：正在写的这一小句从头到现在，和本镜某一小句的开头一字不差、而且只对得上一处，才接到下一个标点；
 * 小句刚写完，给下一小句。只对得上最后两三个字就接，会接出胡话。
 */
function nextClause(before: string, after: string, shot: string): { head: string; text: string } | null {
  const paused = new RegExp(`[${PAUSE}]`)
  let from = before.trimEnd().length
  while (from > 0 && paused.test(before[from - 1]!)) from -= 1
  while (from > 0 && !paused.test(before[from - 1]!)) from -= 1
  const last = before.slice(from).trimStart()
  // 太短的开头几乎哪儿都对得上。
  if (last.length < (/[\u3400-\u9fff]/.test(last) ? 3 : 8)) return null
  const hits = clauseStarts(shot).filter((at) => shot.startsWith(last, at))
  if (hits.length !== 1) return null
  const [text = ''] = new RegExp(`^[${PAUSE}\\s]*[^${PAUSE}]+[${PAUSE}]?`).exec(shot.slice(hits[0]! + last.length)) ?? []
  return text.trim() && !after.trimStart().startsWith(text.trim()) ? { head: last, text } : null
}

/** `…` 开头记的是「这样开头的都不再给」；只有它自己，就是本镜的字都不要了。 */
const NO_MORE = '…'
const notWanted = (head: string, skipped: ReadonlySet<string>) => [...skipped].some((written) => written.startsWith(NO_MORE) && head.startsWith(written.slice(1)))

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

/** 先后：空着的框给这一镜整段字；早写好的一整段 → 「图2」 → 刚写完的名字 → 长名字写到一半 → 接本镜的字。 */
export function promptReferenceOffer({ doc, caret, whole, skipped: before }: OfferInput, sheet: PromptCallSheet): PromptOffer | null {
  const { text, pos, chips } = flatten(doc)
  const skipped = stillSkipped(text, before)
  if (!text.trim()) {
    return sheet.shot.trim() && !notWanted('', skipped) ? wordsOffer({ at: doc.content.size - 1, before: '', text: sheet.shot.trim(), chips, skip: NO_MORE, whole: true }, sheet) : null
  }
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
  const called = hit && imageFor(hit)
  if (called) {
    if (sheet.fits([called]).length) return { kind: 'name', at: caret, skip: [written(hit)], picks: [{ image: called, at: caret }, ...unlinked(called)] }
    return sheet.full === undefined ? null : { kind: 'full', at: caret, skip: [written(hit)], image: called, max: sheet.full }
  }
  // 后面还有字，就是在改中间：接什么都会和它撞上。
  if (at < text.length && !/[\s\p{P}]/u.test(text[at]!)) return null
  const started = hit ? null : nameStartedAt(text, at, sheet.names)
  const image = started && imageFor(started)
  if (started && image && !skipped.has(`…${written(started)}`) && sheet.fits([image]).length) {
    return { kind: 'name', at: caret, skip: [`…${written(started)}`], picks: [{ image, at: caret }], complete: started.name.slice(started.end - started.start) }
  }
  const [own, rest] = [text.slice(0, at), text.slice(at)].map((part) => part.replaceAll(CHIP, ''))
  const next = nextClause(own!, rest!, sheet.shot)
  return next && !notWanted(next.head, skipped) ? wordsOffer({ at: caret, before: own!, text: next.text, chips, skip: NO_MORE + next.head, whole: false }, sheet) : null
}
