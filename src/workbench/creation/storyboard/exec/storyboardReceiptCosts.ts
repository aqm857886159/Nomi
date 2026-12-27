import i18n from '../../../../i18n'
import type { SavedStoryboardRows } from '../../../../../electron/shared/storyboard/storyboardSubjectAdapter'
import { stableShotId } from '../../../generationCanvas/agent/storyboardPlan'
import { isVisualAnchor } from '../../../generationCanvas/agent/storyboardPromptCompiler'
import { PRICE_TOTALS_JOINER, sendCostSpoken } from '../../../generationCanvas/spend/sendCostFormat'
import { getSendCostUnit } from '../../../generationCanvas/spend/sendCostUnitStore'
import { useWorkbenchStore } from '../../../workbenchStore'
import { cardPriceKey, readStoryboardRowPrices, shotPriceKey, storyboardRowCost, storyboardRowRequests } from './storyboardRowPrices'
import { currentShotRows } from './storyboardRowDrafts'

/**
 * 助手写完一步读到的回执：这几行每一行「生成」钮上印的那个约价，一个字不差（同一份请求、同一个印法、同一个单位）。
 * 估不出的照钮上写「价未知」；不走公开价的那家钮上不印，回执里也就没有这一格。方案已经存好了，读价的任何一步坏了都只是少这一格。
 */
export async function withStoryboardRowCosts<T extends object>(data: Record<string, unknown>, reply: T): Promise<T> {
  const { savedRows } = reply as { savedRows?: SavedStoryboardRows }
  if (!savedRows?.length) return reply
  const { documentId, designId } = data as { documentId: string; designId: string }
  const plan = useWorkbenchStore.getState().storyboardDesignsByDocumentId[documentId]?.find((design) => design.id === designId)?.plan
  if (!plan) return reply
  const ctx = { documentId, designId, plan }
  const written = new Set(savedRows.map((row) => row.shotId))
  const shots = await currentShotRows(ctx, plan.shots.filter((shot) => written.has(stableShotId(shot)))).catch((): Awaited<ReturnType<typeof currentShotRows>> => [])
  const cards = plan.anchors.filter((anchor) => isVisualAnchor(anchor) && written.has(anchor.id))
  const t = i18n.t.bind(i18n)
  const { prices } = await readStoryboardRowPrices(await storyboardRowRequests(ctx, { shots, cards }))
  const keys = new Map([...shots.map(({ shot }) => [stableShotId(shot), shotPriceKey(shot)] as const), ...cards.map((card) => [card.id, cardPriceKey(card)] as const)])
  return { ...reply, savedRows: savedRows.map((row) => {
    const label = storyboardRowCost(prices.get(keys.get(row.shotId) ?? '') ?? [], t, i18n.language, getSendCostUnit())
    const cost = label?.parts.map((part) => sendCostSpoken(part, t)).join(PRICE_TOTALS_JOINER)
    return cost ? { ...row, cost } : row
  }) }
}
