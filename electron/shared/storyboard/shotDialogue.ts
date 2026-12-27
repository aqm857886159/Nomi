/**
 * 一镜的对白怎么读、怎么改（唯一主人）。存的是一段字「谁：原话」，和提示词分开；
 * 聊天里那一行、画布编辑框、时间轴字幕要的都是原话，改的也是原话，谁说的原样留着。
 */

/** 一句话开头的「谁：」。时间（2:30）和网址里的冒号不算。 */
const SPEAKER = /^\s*[^\s：:「」“”"\n][^：:「」“”"\n]{0,31}(?:：|:(?![\d/]))\s*/

export type ShotDialogue = Readonly<{
  /** 原话前面那一截，连冒号一起，改完原话照原样拼回去。没写谁说的就是空串。 */
  head: string
  /** 谁说的。 */
  speaker: string
  /** 原话。 */
  words: string
}>

const QUOTES: Readonly<Record<string, string>> = { '「': '」', '『': '』', '“': '”', '"': '"' }

function withoutQuotes(text: string): string {
  const close = QUOTES[text[0] ?? '']
  return close && text.length > 1 && text.indexOf(close, 1) === text.length - 1 ? text.slice(1, -1) : text
}

/** 没存过对白 = undefined；存的是空的 = 明说这一镜没有人说话。 */
export function readShotDialogue(value: unknown): ShotDialogue | undefined {
  if (typeof value !== 'string') return undefined
  const lines = value.split('\n')
  // 几个人轮着说：谁说的本来就在字里，整段照写。
  if (lines.slice(1).some(line => SPEAKER.test(line))) return { head: '', speaker: '', words: value }
  const head = SPEAKER.exec(value)?.[0] ?? ''
  return { head, speaker: head.replace(/[：:]\s*$/, '').trim(), words: withoutQuotes(value.slice(head.length)) }
}

/** 改完原话存回去的那一段字。 */
export function writeShotDialogue(previous: unknown, words: string): string {
  return `${readShotDialogue(previous)?.head ?? ''}${words}`
}
