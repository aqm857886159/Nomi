// @ 内联引用的「持久化格式 + 发送投影」单源(规范 §4 R6 / §6)。纯函数,与 Tiptap UI 解耦、可单测。
//
// 持久化格式:prompt 字符串里内联标记 `@[asset:<encodeURIComponent(url)>]`(encode 保证内部无 `]`,可安全正则解析)。
//   - 纯文字 prompt 不含标记 → 一切照旧(向后兼容,投影是 no-op)。
//   - 这一格式存进 node.prompt;Tiptap 加载时解析回 chip,编辑时序列化回标记。
//
// 最终投影(R6 单一真相源,最易漂移):**同一个有序数组**既产出 prompt 文本(chip→@imageN)、
//   又是 reference_image 的顺序。numbering = 该 url 在「有序图片参考数组」里的位置 → 句中编号与数组顺序天然一致。

import { mediaKindFromExtension } from '../contracts/mediaImportPolicy'

const MENTION_RE = /@\[asset:([^\]]+)\]/g

export type PromptReferenceKind = 'image' | 'video' | 'audio'
export type PromptReference = { url: string; kind: PromptReferenceKind; index: number }

function safeDecode(enc: string): string {
  try { return decodeURIComponent(enc) } catch { return enc }
}

/** 把一个素材 url 编码成 prompt 里的内联标记。 */
export function encodeMention(url: string): string {
  return `@[asset:${encodeURIComponent(url)}]`
}

export type PromptSegment = { type: 'text'; value: string } | { type: 'mention'; url: string }

/** 按文本出现顺序取出引用 URL；重复引用只保留第一次，供绑定顺序使用。 */
export function mentionUrlsInOrder(prompt: string): string[] {
  const seen = new Set<string>()
  return parsePromptSegments(prompt).flatMap((segment) => {
    if (segment.type !== 'mention' || seen.has(segment.url)) return []
    seen.add(segment.url)
    return [segment.url]
  })
}

/** 把含标记的 prompt 解析成「文字 / 引用」段(供 Tiptap 渲染成 文本 + chip)。 */
export function parsePromptSegments(prompt: string): PromptSegment[] {
  const segments: PromptSegment[] = []
  let lastIndex = 0
  const re = new RegExp(MENTION_RE.source, 'g')
  let match: RegExpExecArray | null
  while ((match = re.exec(prompt)) !== null) {
    if (match.index > lastIndex) segments.push({ type: 'text', value: prompt.slice(lastIndex, match.index) })
    segments.push({ type: 'mention', url: safeDecode(match[1]) })
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < prompt.length) segments.push({ type: 'text', value: prompt.slice(lastIndex) })
  return segments
}

/** prompt 里是否含 @ 引用标记。 */
export function hasMentions(prompt: string): boolean {
  return new RegExp(MENTION_RE.source).test(prompt)
}

/**
 * 最终投影(R6):把 prompt 里的 `@[asset:url]` 标记替换成 `@imageN`,
 * N = 该 url 在 orderedImageUrls(有序图片参考数组,= 发送的 reference_image 顺序)里的位置 +1。
 * 数组里找不到(对应 tile 已删)→ 标记移除(连带清理多余空格)。无标记时原样返回(no-op,向后兼容)。
 */
export function normalizePromptReferences(
  references: readonly string[] | readonly PromptReference[],
): PromptReference[] {
  if (!references.length) return []
  if (typeof references[0] === 'string') {
    return (references as readonly string[]).map((url, index) => ({ url, kind: 'image' as const, index: index + 1 }))
  }
  return [...references as readonly PromptReference[]]
}

/**
 * **编号规则的唯一 owner**：一串「按实际发送顺序排好的参考」→ `@imageN / @videoN / @audioN` 的编号。
 * N 是该 url 在**同类**参考里的位置（图第几张、视频第几条），与线缆上那几个数组的下标一一对应。
 *
 * 为什么必须共享：手动画布那条路按档案的槽顺序走一遍就得到这串有序参考
 * （`archetypeMeta.orderedSentMediaReferenceUrls` 末尾那两行做的就是本函数），Run 路径按
 * `candidate.references` 的数组顺序走。**顺序怎么来的两路可以不同（槽 vs 数组），但「排好之后怎么编号」
 * 只能有一个答案**——否则同一张参考图在两条路上会被写成 @image1 和 @image2，模型照着句子找图就找错了。
 */
export function numberPromptReferences(
  references: readonly Readonly<{ url: string; kind?: PromptReferenceKind }>[],
): PromptReference[] {
  const counts: Record<PromptReferenceKind, number> = { image: 0, video: 0, audio: 0 }
  return references.map((reference) => {
    const kind = reference.kind ?? 'image'
    counts[kind] += 1
    return { url: reference.url, kind, index: counts[kind] }
  })
}

export function promptReferenceForUrl(
  url: string,
  references: readonly string[] | readonly PromptReference[],
): PromptReference | null {
  return normalizePromptReferences(references).find((reference) => reference.url === url) ?? null
}

function projectPromptMentions(
  prompt: string,
  references: readonly string[] | readonly PromptReference[],
  /** 这一次没有的那几个 @ 写成什么。缺省抹掉（对应的参考格已经被用户移走）；已经发过的对话要留下它叫什么。 */
  absent: (url: string) => string = () => '',
): string {
  if (!prompt) return prompt
  const byUrl = new Map(normalizePromptReferences(references).map((reference) => [reference.url, reference]))
  const replaced = prompt.replace(MENTION_RE, (_full, enc: string) => {
    const url = safeDecode(enc)
    const reference = byUrl.get(url)
    return reference ? `@${reference.kind}${reference.index}` : absent(url)
  })
  return collapsePromptWhitespace(replaced)
}

/** 发给模型前的最终 Prompt：严格按实际参考图数组顺序转成 @imageN。 */
export const projectPromptForSend = projectPromptMentions

/**
 * 一个 @ 没有对应的附件跟着发时，用它的文件名代替：模型读得懂，内部地址也不外发。
 * 项目素材地址的最后一段就是磁盘上的文件名（`localAssetUrl` 逐段编码）。
 */
export function mentionAsFileName(url: string): string {
  let name = ''
  try { name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '') } catch { /* 不是地址，下面用统称 */ }
  return `「${name || '素材'}」`
}

/** 非编辑态 Prompt 预览：与最终发送口径相同，绝不显示内部 @[asset:URL] 标记。 */
export const projectPromptForDisplay = projectPromptMentions

// 删标记后清理多余空格/标点前空白(「 @image1  走」→「@image1 走」)。最终投影与
// removeMention 同源调用(对抗评审 must-fix:别两处各清各的导致行为漂移)。
export function collapsePromptWhitespace(text: string): string {
  return text.replace(/[ \t]{2,}/g, ' ').replace(/\s+([，。、,.!?])/g, '$1').trim()
}

/**
 * 发出去的那段话里，他自己写的那一截。Nomi 会在末尾另起一段补话（导演台的构图说明、换个说法重试），那不是他写的：
 * 只留和他现在这段一样多的段数。
 */
export function authoredPartOfSent(sent: string, authored: string): string {
  return sent.split('\n\n').slice(0, authored.split('\n\n').length).join('\n\n')
}

/** 只剩词：@ 引用（编辑框里的标记、发出去的 @imageN）都拿掉。编号跟着参考图怎么排走，首帧一占第 1 张后面全要改号，不能拿来判他改没改词。 */
function wordsOnly(text: string): string {
  return collapsePromptWhitespace(text.replace(MENTION_RE, '').replace(/@(?:image|video|audio)\d+/g, ''))
}

/** 他写的词和发出去的那份是不是同一段话。 */
export function sameAuthoredWords(authored: string, sent: string): boolean {
  const mine = wordsOnly(authored)
  return mine === wordsOnly(authoredPartOfSent(wordsOnly(sent), mine))
}

/**
 * 删 tile 时同步抹掉描述框里指向该 url 的所有 @ chip(对抗评审 must-fix:UX 清理孤儿 chip)。
 * 按持久化整串 `@[asset:encodeURIComponent(url)]` 精确匹配(含 %/中文/空格的 url 也对得上)、删**全部**重复、
 * 复用 collapsePromptWhitespace;url 不在 prompt 里 → 原样返回(no-op,避免无谓 setContent 抢光标)。
 */
export function removeMention(prompt: string, url: string): string {
  if (!prompt) return prompt
  const marker = encodeMention(url)
  if (!prompt.includes(marker)) return prompt
  return collapsePromptWhitespace(prompt.split(marker).join(''))
}

/**
 * 删掉的 @：上一版提示词里有、这一版没有的引用 url（「删 @ 同步删参考」那条路的判据）。
 * 只比 url 集合：同一张图在提示词里出现几次都算一张；还剩一枚就不算删。
 */
export function droppedMentionUrls(previous: string, next: string): string[] {
  const kept = new Set(mentionUrlsInOrder(next))
  return mentionUrlsInOrder(previous).filter((url) => !kept.has(url))
}

/** 一张可被自动引用的图：`key` 是它的稳定身份（分镜 = 锚 id，画布 = 来源节点 id），不是 url。 */
export type AutoMentionCandidate = { key: string; name: string; url: string }

export type AutoMentionResult = {
  prompt: string
  /** 这一轮之后「补过」的身份全集（含之前补过的）。用户删掉的 @ 不会再补回来，判据就是它。 */
  applied: string[]
  /** 这一轮真的插进去的那几张（调用方据此把参考框也绑上）。 */
  inserted: AutoMentionCandidate[]
}

function isWordChar(char: string | undefined): boolean {
  return Boolean(char) && /[A-Za-z0-9_]/.test(char as string)
}

type Span = readonly [start: number, end: number]

function rawSpans(text: string, name: string): Span[] {
  const spans: Span[] = []
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) spans.push([at, at + name.length])
  return spans
}

/**
 * name 在一段**纯文字**里每一处完整出现（拉丁字母要整词，中文按字面）。
 * `longer` 是别的、更长且包含 name 的名字：落在它们某次出现里面的那一处不算（「林」不命中「林薇」里的「林」）。
 */
function nameSpans(text: string, name: string, longer: readonly string[] = []): Span[] {
  const spans = rawSpans(text, name)
  if (!spans.length) return spans
  const masked = longer.flatMap((other) => rawSpans(text, other))
  const latinEdges = isWordChar(name[0]) || isWordChar(name[name.length - 1])
  return spans.filter(([start, end]) => (!latinEdges || (!isWordChar(text[start - 1]) && !isWordChar(text[end])))
    && !masked.some(([from, to]) => start >= from && end <= to))
}

function firstNameEnd(text: string, name: string, longer: readonly string[] = []): number {
  return nameSpans(text, name, longer)[0]?.[1] ?? -1
}

/** 从电脑拖进来的图，卡名带着文件后缀（「林夏.jpg」）：字里不会那么写，给人看也不用露。 */
export function withoutImageSuffix(title: string): string {
  const trimmed = title.trim()
  const dot = trimmed.lastIndexOf('.')
  if (dot <= 0) return trimmed
  return mediaKindFromExtension(trimmed.slice(dot)) === 'image' ? trimmed.slice(0, dot) : trimmed
}

/** 卡名里被叫到的只有分隔号前那一截：「林夏 · 定妆」在字里叫「林夏」。冒号不算：「角色：陈默」前面那截是分类。 */
export function calledName(title: string): string {
  return withoutImageSuffix(title).split(/\s*[·・•|｜/／—–(（[【]|\s+-\s+/, 1)[0]!.trim() || title.trim()
}

/** 字里的一处名字；`name` 是名单里的全名，`start`–`end` 是字里实际写的那几个字。 */
export type NameHit = Readonly<{ name: string; start: number; end: number }>

/**
 * 字里写到的每一处名字。一个名字能写成全名，也能只写后半截（「便利店」叫「深夜便利店」）：两个字起、名单里只对得上一个。
 * 后半截只认中文：英文的最后一个词（Store、Room）几乎总是普通词。
 */
function nameHits(text: string, names: readonly string[]): NameHit[] {
  return names.flatMap((name) => Array.from({ length: Math.max(1, name.length - 1) }, (_, from) => name.slice(from))
    .filter((call) => text.includes(call) && (call === name || !/^[\w\s的]/.test(call)))
    .flatMap((call) => {
      if (call !== name && names.some((other) => other !== name && other.endsWith(call))) return []
      return nameSpans(text, call, names.filter((other) => other !== call && other.includes(call)))
        .map(([start, end]) => ({ name, start, end }))
    }))
}

/** 一段字里写到了谁：每个名字算第一次写到的地方（写了全名就不看后半截），按先后排。 */
export function namesInText(text: string, names: readonly string[]): NameHit[] {
  const first = new Map<string, NameHit>()
  for (const hit of nameHits(text, names)) {
    const seen = first.get(hit.name)
    if (!seen || hit.end - hit.start > seen.end - seen.start) first.set(hit.name, hit)
  }
  return [...first.values()].sort((a, b) => a.start - b.start)
}

/** 光标前正好写完的那个名字；几个都对得上取写得最长的。 */
export function nameEndingAt(text: string, at: number, names: readonly string[]): NameHit | null {
  return nameHits(text, names).filter((hit) => hit.end === at).sort((a, b) => a.start - b.start)[0] ?? null
}

/** 长名字写过了一半（「深夜便」→「深夜便利店」）；只写了「深夜」、或对得上两个名字都不猜。 */
export function nameStartedAt(text: string, at: number, names: readonly string[]): NameHit | null {
  if (at < text.length && !/[\s\p{P}]/u.test(text[at]!)) return null
  const before = text.slice(0, at)
  const started = names.flatMap((name) => {
    for (let length = name.length - 1; length >= 2 && length * 2 > name.length; length -= 1) {
      const start = at - length
      if (before.endsWith(name.slice(0, length)) && !(isWordChar(name[0]) && isWordChar(text[start - 1]))) return [{ name, start, end: at }]
    }
    return []
  })
  return started.length === 1 ? started[0]! : null
}

/** 光标前写的「图2」「image 2」：第几张参考图（1 起）。 */
export function referenceNumberAt(text: string, at: number): { index: number; start: number; end: number } | null {
  const match = /(?:图片?|\bimage ?)(\d{1,2})$/i.exec(text.slice(0, at))
  return match && !/\d/.test(text[at] ?? '') ? { index: Number(match[1]), start: match.index, end: at } : null
}

/**
 * **分镜出图后自动补 @ 的唯一 owner**（2026-10-06 用户拍板方向：「小张@」）。画布不走它：2026-12-26 起写到名字按 Tab 才连，
 * 问的是上面的 `namesInText` / `nameEndingAt`。
 *
 * 一张图出来了 → 在引用它的提示词里，**紧跟在它名字第一次出现的地方**插一枚现有的 @ 引用标记
 * （`@[asset:url]`，与手动 @ 同一种持久化格式），不插末尾、不加任何说明文字。
 *
 * 三条不插：
 *   ① 这个身份之前补过（`applied` 里有）——用户手动删掉的 @ 不许被补回来；
 *   ② 提示词里已经有这张图的 @（用户自己 @ 过）——记成补过，不重复；
 *   ③ 名字没出现在提示词的文字里（只搜文字段，不搜已有标记内部）——不往末尾塞。
 * 名字出现几次只补一次，补在第一次；名字互相包含（「小张」与「小张三」）时，短名字不命中长名字里的那一段。
 *
 * 「更长的名字」要从 `knownNames`（方案里**全部**参考卡名，不管出没出图）里找，不能只看这一轮出图的候选——2026-10-06 独立验收 V-1042：「小张」出图、「小张三」还没出图时，
 * 只看候选会把「小张三走进巷子」改成「小张@三走进巷子」。
 * 纯函数：调用方负责把 `inserted` 那几张绑进参考框（referenceBindings）。
 */
export function insertAutoMentions(
  prompt: string,
  candidates: readonly AutoMentionCandidate[],
  applied: readonly string[] = [],
  knownNames: readonly string[] = [],
): AutoMentionResult {
  const done = new Set(applied)
  const present = new Set(mentionUrlsInOrder(prompt))
  const inserted: AutoMentionCandidate[] = []
  let segments = parsePromptSegments(prompt)
  const ordered = [...candidates]
    .filter((candidate) => candidate.name.trim() && candidate.url)
    .sort((a, b) => b.name.trim().length - a.name.trim().length)
  const names = [...new Set([...ordered.map((candidate) => candidate.name), ...knownNames].map((name) => name.trim()).filter(Boolean))]
  for (const candidate of ordered) {
    if (done.has(candidate.key)) continue
    if (present.has(candidate.url)) { done.add(candidate.key); continue }
    const name = candidate.name.trim()
    const longer = names.filter((other) => other.length > name.length && other.includes(name))
    const index = segments.findIndex((segment) => segment.type === 'text' && firstNameEnd(segment.value, name, longer) >= 0)
    if (index < 0) continue
    const segment = segments[index] as { type: 'text'; value: string }
    const end = firstNameEnd(segment.value, name, longer)
    segments = [
      ...segments.slice(0, index),
      { type: 'text', value: segment.value.slice(0, end) },
      { type: 'mention', url: candidate.url },
      { type: 'text', value: segment.value.slice(end) },
      ...segments.slice(index + 1),
    ]
    present.add(candidate.url)
    done.add(candidate.key)
    inserted.push(candidate)
  }
  if (!inserted.length) return { prompt, applied: [...done], inserted }
  const next = segments.map((segment) => (segment.type === 'text' ? segment.value : encodeMention(segment.url))).join('')
  return { prompt: next, applied: [...done], inserted }
}
