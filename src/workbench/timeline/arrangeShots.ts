// 「按分镜顺序排进时间轴」点下去之后的那一套：排、说结果、排不上说人话。
// 时间轴工具条「更多」、助手那张下一步卡、分镜页右上那颗钮走的都是这一个。
import i18n from '../../i18n'
import { reportAdoptionOutcome } from '../adoption/adoptionReceipt'
import type { ArrangeStoryboardToTimelineOptions } from '../generationCanvas/agent/sendStoryboardToTimeline'
import { assetPlacementFailureText } from './addAssetToTimeline'
import { arrangedMessage } from './arrangeableShots'

export async function arrangeShots(
  options: ArrangeStoryboardToTimelineOptions,
  ui: Readonly<{ receipt: (message: string) => void; refuse: (message: string) => void }>,
): Promise<boolean> {
  try {
    const { arrangeStoryboardToTimeline } = await import('../generationCanvas/agent/sendStoryboardToTimeline')
    const result = await arrangeStoryboardToTimeline(options)
    // 没有可排的时候入口点不了；点得了却一个都没排上，是那几镜的文件读不出来。
    if (result.outcome.status === 'nothing_to_adopt') {
      ui.refuse(i18n.t('timelineEditor.adoption.failedRecovered'))
      return false
    }
    reportAdoptionOutcome(result.outcome, {
      level: 'inline', present: result.ok ? ui.receipt : ui.refuse,
      successMessage: result.sent.length > 0 ? arrangedMessage(result.sent.length) : undefined,
    })
    return result.ok
  } catch (error: unknown) {
    ui.refuse(assetPlacementFailureText(error))
    return false
  }
}
