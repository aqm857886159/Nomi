// 他手上这条随包片子，字改到哪一步了。只从时间轴此刻的样子算，不另记一份进度。
import { FIRST_FILM_CAPTIONS, FIRST_FILM_ENDING, FIRST_FILM_NAME } from '../../../electron/shared/firstFilm'
import type { TimelineState, TimelineTextClip } from '../timeline/timelineTypes'

type Words = Pick<TimelineState, 'textClips'>
const SHIPPED_CAPTIONS = new Map(FIRST_FILM_CAPTIONS.map((line) => [line.id, new Set<string>(Object.values(line.text))]))

/** 护手霜自己的那几句里，他没改过的。改过的就是他的话了，不算。 */
export const shippedCaptions = ({ textClips }: Words): TimelineTextClip[] =>
  textClips.filter((clip) => SHIPPED_CAPTIONS.get(clip.id)?.has(clip.text))

/** 结尾那句大字，删了就没有。 */
export const endingLine = ({ textClips }: Words): TimelineTextClip | undefined => textClips.find((clip) => clip.id === FIRST_FILM_ENDING.id)
const shippedIn = (text: string) => (Object.keys(FIRST_FILM_ENDING.text) as (keyof typeof FIRST_FILM_ENDING.text)[]).find((locale) => FIRST_FILM_ENDING.text[locale] === text)
/** 结尾还是护手霜那句。 */
export const endingUntouched = (timeline: Words): boolean => shippedIn(endingLine(timeline)?.text ?? '') !== undefined
/** 片子跟着结尾那句叫：还是原来那句就叫冬禾护手霜，换成他的话就叫他的话。空的不拿来当名字。 */
export function filmNameFrom(ending: string): string {
  const locale = shippedIn(ending)
  return locale ? FIRST_FILM_NAME[locale] : ending.replace(/\s+/g, ' ').trim()
}

/** 等他填的空位，按先后。 */
export const blankLines = ({ textClips }: Words): TimelineTextClip[] =>
  textClips.filter((clip) => !clip.text.trim()).sort((a, b) => a.startFrame - b.startFrame)

/**
 * 他想改字时，眼前能点的是哪一处：
 * `blank` 画面上有「加一句」· `ending` 还是原来那几句，先改结尾那句大字 · `any` 剩下的都是他的话，哪句都能改 · `null` 一句字都没有。
 */
export function editableWords(timeline: Words): 'blank' | 'ending' | 'any' | null {
  if (blankLines(timeline).length) return 'blank'
  if (shippedCaptions(timeline).length && endingLine(timeline)) return 'ending'
  return timeline.textClips.length ? 'any' : null
}
