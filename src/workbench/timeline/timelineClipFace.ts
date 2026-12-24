import type { TimelineClipName } from '../generation/list/storyboardLabels'

/** 名字条里字的估宽（11px）：宁可多估一点，也不让半个镜号被切掉。中日韩一个字和 W、M 这些宽字母 11，空格 3.2，其余 7。 */
export const textWidth = (text: string) => [...text].reduce((sum, char) => sum + (char.codePointAt(0)! > 0x2e80 || /[MWmw@%]/.test(char) ? 11 : /\s/.test(char) ? 3.2 : 7), 0)
/** 时长和名字之间的空：间隔 4，再往里让 4。时长的数字比名字窄一点。 */
const DURATION_GAP = 8
const durationWidth = (duration: string) => DURATION_GAP + duration.length * 6.2
/** 镜号后面的标题至少露出这么宽才写：再窄只剩一个字加省略号，不如只留镜号。 */
const TITLE_MIN_WIDTH = 30
/** 有标题的段，到这么宽才又写名字又写时长。 */
const TITLED_WITH_DURATION_WIDTH = 150
/** 两位数字要占的宽；比它还窄就什么都不写，停上去才说。 */
const NUMBER_MIN_WIDTH = 17
/** 比这窄就放不下左右两个把手，选中时改画一圈框。 */
export const CLIP_HANDLES_MIN_WIDTH = 36

/** 一个字加省略号要占的宽。 */
const FIRST_LETTER_WIDTH = 20

/** 句子放得下就写整句，放不下截断；再窄也露头一个字，居中写；一个字都放不下才空着，停上去看全文。`taken` 是平常两边的空和图标占掉的。 */
export function shortText(text: string, width: number, taken = 12): { text: string; centered: boolean } {
  if (Math.min(textWidth(text), FIRST_LETTER_WIDTH) <= width - taken) return { text, centered: false }
  const [first = '', ...rest] = text
  const fitting = [rest.length ? `${first}…` : first, first].find((short) => textWidth(short) + 2 <= width)
  return { text: fitting ?? '', centered: true }
}

export type TimelineClipFace = {
  mode: 'full' | 'name' | 'shot' | 'number' | 'none'
  text: string
  /** 名字最多占这么宽，超出的截成省略号。 */
  textRoom: number
  showDuration: boolean
}

/** 完整的名字：悬停提示、读屏用它。 */
export const fullClipName = ({ storyboard, shot, title }: Pick<TimelineClipName, 'storyboard' | 'shot' | 'title'>) => [storyboard, shot, title].filter(Boolean).join(' · ')

/**
 * 一段写什么字。窄下去时先丢时长，再丢分镜名、截标题，镜号最后丢（只剩两位数字），再窄就不写。
 * `width` 是看得见的那一截：名字跟着横滚贴在左边，滚出去的部分不算。
 */
export function timelineClipFace({ name, duration, width, padding = 6, reserved = 0, notice = '' }: {
  name: TimelineClipName
  duration: string
  width: number
  /** 名字条左右各让出多少（选中时让出把手）。 */
  padding?: number
  /** 名字条里别的东西占的宽（静音图标）。 */
  reserved?: number
  /** 比名字更要紧的一句（「镜 06 没生成出来」）：整句放得下就写它，放不下照旧写名字。 */
  notice?: string
}): TimelineClipFace {
  const room = width - 2 * padding - reserved
  if (notice && textWidth(notice) <= room) {
    const both = textWidth(notice) + durationWidth(duration) <= room
    return { mode: 'full', text: notice, textRoom: room - (both ? durationWidth(duration) : 0), showDuration: both }
  }
  const shotWidth = textWidth(name.shot)
  const short = fullClipName({ ...name, storyboard: '' })
  const showDuration = name.title ? width - reserved >= TITLED_WITH_DURATION_WIDTH : shotWidth + durationWidth(duration) <= room
  const textRoom = Math.max(0, room - (showDuration ? durationWidth(duration) : 0))
  const whole = fullClipName(name)
  const face = (mode: TimelineClipFace['mode'], text: string): TimelineClipFace => ({ mode, text, textRoom, showDuration: showDuration && mode !== 'number' })
  if (name.title && textRoom >= Math.min(textWidth(short), shotWidth + TITLE_MIN_WIDTH)) {
    return face(showDuration ? 'full' : 'name', textWidth(whole) <= textRoom ? whole : short)
  }
  if (name.shot && shotWidth <= textRoom) {
    return face(showDuration ? 'full' : 'shot', !name.title && textWidth(whole) <= textRoom ? whole : name.shot)
  }
  // 只剩两位数字时静音图标先让开：先答得出是哪一镜。
  if (name.number) return width >= NUMBER_MIN_WIDTH ? face('number', name.number) : face('none', '')
  // 不是分镜里的段只有标题：一样截断，不整条不写。
  const rest = shortText(name.title, width, width - textRoom)
  return rest.text ? face(rest.centered ? 'number' : 'name', rest.text) : face('none', '')
}
