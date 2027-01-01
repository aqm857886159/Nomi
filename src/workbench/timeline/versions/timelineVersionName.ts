import type { TFunction } from 'i18next'
import type { TimelineVersionDone, TimelineVersionRow } from '../../../../electron/shared/contracts/timelineVersions'
import type { TranslationKey } from '../../../i18n/translationKey'
import { previewRatioOf } from '../../preview/previewAspectRatios'
import type { PreviewAspectRatio } from '../../workbenchTypes'
import type { VersionFact } from './versionFacts'

/** 一件事怎么说：only = 只动了一处、点得出名字；all = 说有几处。 */
const WORDS: Record<Exclude<VersionFact, 'aspect'>, { all: TranslationKey; only?: TranslationKey }> = {
  opened: { all: 'timelineVersions.done.opened' },
  first: { all: 'timelineVersions.done.first' },
  cleared: { all: 'timelineVersions.done.cleared' },
  shotsRemoved: { all: 'timelineVersions.done.shotsRemoved', only: 'timelineVersions.done.shotRemoved' },
  shotsAdded: { all: 'timelineVersions.done.shotsAdded', only: 'timelineVersions.done.shotAdded' },
  shotsMoved: { all: 'timelineVersions.done.shotsMoved', only: 'timelineVersions.done.shotMoved' },
  shorter: { all: 'timelineVersions.done.shorter', only: 'timelineVersions.done.shotShorter' },
  longer: { all: 'timelineVersions.done.longer', only: 'timelineVersions.done.shotLonger' },
  split: { all: 'timelineVersions.done.split', only: 'timelineVersions.done.shotSplit' },
  slipped: { all: 'timelineVersions.done.slipped', only: 'timelineVersions.done.shotSlipped' },
  swapped: { all: 'timelineVersions.done.swapped', only: 'timelineVersions.done.shotSwapped' },
  framed: { all: 'timelineVersions.done.framed', only: 'timelineVersions.done.shotFramed' },
  soundChanged: { all: 'timelineVersions.done.soundChanged', only: 'timelineVersions.done.shotSound' },
  captionsAdded: { all: 'timelineVersions.done.captionsAdded' },
  captionsRemoved: { all: 'timelineVersions.done.captionsRemoved' },
  captionsRewritten: { all: 'timelineVersions.done.captionsRewritten' },
  captionsRestyled: { all: 'timelineVersions.done.captionsRestyled' },
  captionsRetimed: { all: 'timelineVersions.done.captionsRetimed' },
  transitionsAdded: { all: 'timelineVersions.done.transitionsAdded' },
  transitionsRemoved: { all: 'timelineVersions.done.transitionsRemoved' },
  transitionsChanged: { all: 'timelineVersions.done.transitionsChanged' },
  musicAdded: { all: 'timelineVersions.done.musicAdded' },
  musicRemoved: { all: 'timelineVersions.done.musicRemoved' },
  musicChanged: { all: 'timelineVersions.done.musicChanged' },
  soundsAdded: { all: 'timelineVersions.done.soundsAdded' },
  soundsRemoved: { all: 'timelineVersions.done.soundsRemoved' },
  soundsChanged: { all: 'timelineVersions.done.soundsChanged' },
}

/** 这一镜在句子里怎么写：「镜 11」，没有镜号就写标题。 */
export const clipWord = (clip: TimelineVersionDone['clip'], t: TFunction): string =>
  clip?.number ? t('generationList.shot', { index: clip.number }) : clip?.title ? t('timelineVersions.titled', { title: clip.title }) : ''

function factText({ what, count = 1, clip, aspect }: TimelineVersionDone, t: TFunction): string {
  if (what === 'aspect') {
    const { label, width, height } = previewRatioOf(aspect as PreviewAspectRatio)
    const shape: string = t(width === height ? 'timelinePreview.exportCheck.square' : width > height ? 'timelinePreview.exportCheck.landscape' : 'timelinePreview.exportCheck.portrait')
    return t('timelineVersions.done.aspect', { shape: `${shape} ${label}` })
  }
  // 更新的 Nomi 写下的、这一版还不会说的事，不编。
  const words = what in WORDS ? WORDS[what as keyof typeof WORDS] : undefined
  if (!words) return t('timelineVersions.done.other')
  const name = clipWord(clip, t)
  return words.only && count === 1 && name ? t(words.only, { clip: name }) : t(words.all, { count })
}

/** 一版动了什么。列表里最多说 most 样，不带「等」；不给 most 就全说。 */
export function versionName(done: readonly TimelineVersionDone[], t: TFunction, most = Infinity): string {
  const said = [...new Set(done.map((fact) => factText(fact, t)))]
  if (said.length === 0) return t('timelineVersions.done.other')
  // 英文里第二件事起小写开头，中文照旧。
  return said.slice(0, most).map((fact, index) => index ? fact.charAt(0).toLowerCase() + fact.slice(1) : fact).join(t('timelineVersions.join'))
}

/** 列表里的一行：最多说两样。和下面那行说得一模一样时（两版都从同一版改出来），先说下面那版没有的。 */
export function versionRowName(done: readonly TimelineVersionDone[], below: readonly TimelineVersionDone[] | undefined, t: TFunction): string {
  const name = versionName(done, t, 2)
  if (!below || name !== versionName(below, t, 2)) return name
  const saidBelow = new Set(below.map((fact) => factText(fact, t)))
  const shared = (fact: TimelineVersionDone) => saidBelow.has(factText(fact, t))
  return versionName([...done.filter((fact) => !shared(fact)), ...done.filter(shared)], t, 2)
}

/** 哪天、几点：今天、昨天，再早写日期，不是今年的带上年。 */
export function versionWhen({ at }: Pick<TimelineVersionRow, 'at'>, t: TFunction, locale: string): { day: string; time: string } {
  const [then, now] = [new Date(at), new Date()]
  const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const daysAgo = Math.round((midnight(now) - midnight(then)) / 86_400_000)
  return {
    day: daysAgo === 0 ? t('timelineVersions.today') : daysAgo === 1 ? t('timelineVersions.yesterday')
      : new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', ...(then.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) }).format(then),
    time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(then),
  }
}
