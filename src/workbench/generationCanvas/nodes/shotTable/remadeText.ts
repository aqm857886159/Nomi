// 新的一镜的提示词怎么摆给人看：说出口的话单独一行，剩下的是画面。拆不出对白就整段当画面，一个字不丢。
import { numberPromptReferences } from '../../../../../electron/shared/storyboard/promptMentions'
import { diffRewrite } from '../../../creation/aiRewrite/rewriteDiff'
import type { RemadeShot } from './remadeShots'

type SpokenLine = Readonly<{ who?: string; words: string }>
export type ShotWording = Readonly<{ lines: readonly SpokenLine[]; look: string }>

const QUOTED = /「([^「」]*)」|“([^“”]*)”|"([^"\n]*)"/g
/** 引号前紧挨着「谁说」才是说出口的话；`说：` 后面也算。 */
const SAID = /(?:大声|小声|轻声|低声|又|再|就|才|接着|继续)?(?:开口说|开口|追问|反问|回答|嘟囔|嘀咕|喊道|说道|问道|答道|说|问|答|喊|念|吼|讲)[：:，,\s]*$/
const SAID_EN = /\b(?:says?|said|asks?|asked|shouts?|yells?|repl(?:y|ies|ied)|answers?|whispers?|mutters?|adds?)[:,\s]*$/i
const COLON = /[：:]\s*$/
/** 画面上的字不是谁说的。 */
const ON_SCREEN = /字幕|屏幕|写着|标题|字样|印着|招牌|标签|\b(?:captions?|subtitles?|text|titles?|signs?|labels?|reads?|screen)\b/i
const SENTENCE_END = /[。！？!?；;\n]/

/** 从右往左找这一句里最后提到的那个人。 */
function speakerIn(sentence: string, names: readonly string[]): string | undefined {
  return names.filter((name) => sentence.includes(name)).sort((a, b) => sentence.lastIndexOf(b) - sentence.lastIndexOf(a) || b.length - a.length)[0]
}

/** 两截画面描述之间抽走了一句对白：把接缝两边多出来的标点收掉。 */
function join(left: string, right: string): string {
  const head = left.replace(/[，,、：:\s]+$/, '')
  if (!head || SENTENCE_END.test(head[head.length - 1]!) || head.endsWith('.')) return head + right.replace(/^[，,、。.；;\s]+/, head.endsWith('.') ? ' ' : '')
  if (!right.trim()) return head
  return /^[\s，,、。.；;！？!?]/.test(right) ? head + right : `${head}${/[\u4e00-\u9fff]/.test(head) ? '，' : ', '}${right}`
}

export function splitSpokenLines(text: string, names: readonly string[]): ShotWording {
  const lines: SpokenLine[] = []
  let look = ''
  let from = 0
  for (const match of text.matchAll(QUOTED)) {
    const before = text.slice(from, match.index)
    const sentence = before.split(/(?<=[。！？!?；;\n])|(?<=\.\s)/).pop() ?? ''
    // 引号前最后一小句（末尾的逗号、冒号属于它自己）。
    const clause = /[^，,]*[，,：:\s]*$/.exec(sentence)![0]
    const spoken = !ON_SCREEN.test(clause) && (SAID.test(clause) || SAID_EN.test(clause) || COLON.test(clause))
    if (!spoken) continue
    const who = speakerIn(sentence, names)
    lines.push({ ...(who ? { who } : {}), words: (match[1] ?? match[2] ?? match[3] ?? '').trim() })
    // 「老叮说：」这种只交代谁说的小句整个不留；「老叮跳起来说：」留下「老叮跳起来」。
    const rest = clause.replace(SAID, '').replace(SAID_EN, '').replace(COLON, '').trim()
    const kept = rest === who || /^(?:他|她|它|he|she|it|they)?$/i.test(rest) ? before.slice(0, before.length - clause.length) : before.slice(0, before.length - clause.length) + rest
    look = join(look, kept)
    from = match.index + match[0].length
  }
  if (!lines.length) return { lines, look: text.trim() }
  return { lines, look: join(look, text.slice(from)).trim() }
}

export type ChangedText = readonly Readonly<{ kind: 'keep' | 'del' | 'add'; text: string }>[]

/** 改得比这还多就不逐字标：满篇划线看不出改了什么。 */
const READABLE_KEEP = 0.4

/** 新旧两句逐字比；没变、或几乎整句重写，就只给新的那句。 */
export function markChange(before: string, after: string): ChangedText {
  if (before === after || !before) return after ? [{ kind: 'keep', text: after }] : []
  const parts = diffRewrite(before, after)
  const kept = parts.reduce((sum, part) => sum + (part.kind === 'keep' ? part.text.length : 0), 0)
  return kept >= Math.max(before.length, after.length) * READABLE_KEEP ? parts : [{ kind: 'keep', text: after }]
}

/** 拍过的一镜，当时发出去的是哪段话（参考写成名字，和现在这段同一种写法）；没拍过、或和现在一样就没有。 */
export function textWhenShot(shot: Pick<RemadeShot, 'node' | 'references' | 'text'>): string | undefined {
  const sent = shot.node.result?.provenance?.prompt
  if (!sent) return undefined
  const names = new Map<string, string | undefined>(numberPromptReferences(shot.references.map((reference) => ({ url: reference.url ?? '', kind: reference.kind })))
    .map((numbered, index) => [`@${numbered.kind}${numbered.index}`, shot.references[index]?.name]))
  const named = sent.replace(/@(?:image|video|audio)\d+/g, (tag) => names.get(tag) ?? tag)
  // 发出去时可能在末尾另起一段补过话（换个说法重试、导演台的构图说明），那不是他改的。
  const text = named.split('\n\n').slice(0, shot.text.split('\n\n').length).join('\n\n')
  return text === shot.text ? undefined : text
}
