import { useTranslation } from 'react-i18next'
import type { VendorPriceRequest } from '../../../../electron/shared/contracts/vendorPricePreview'
import { printableQuote, publicEstimateCny, publicEstimateUsd } from '../../generationCanvas/spend/sendCostFormat'
import { useSendCostUnit } from '../../generationCanvas/spend/sendCostUnitStore'
import { usePriceCandidates, type PriceCandidate } from '../../generationCanvas/spend/useNodePricePreview'

export const FIRST_SHOT_SECONDS = 5

/** 刚开户的人拍的第一段：Seedance 2.0 Mini、480p、5 秒、只用文字。拿这份请求去问价目主人，自己不写价。 */
const FIRST_SHOT_REQUEST: VendorPriceRequest = {
  vendorKey: 'apimart',
  request: {
    kind: 'text_to_video', prompt: '',
    extras: {
      modelKey: 'doubao-seedance-2.0', archetype: { id: 'seedance-2-apimart', modeId: 't2v', variantId: 'mini' },
      archetypeInput: { resolution: '480p', duration: FIRST_SHOT_SECONDS },
    },
  },
}
export const FIRST_SHOT_PRICE: readonly PriceCandidate[] = [{ rowId: 'first-shot', request: FIRST_SHOT_REQUEST }]

/** 拍这一段大约多少，写成他花的那种钱。价由主进程那一个报价函数出，读不到是 null。 */
export function useFirstShotPrice(canvasPrice?: PriceCandidate): string | null {
  const { i18n } = useTranslation()
  const [unit] = useSendCostUnit()
  const quote = printableQuote(usePriceCandidates(canvasPrice ? [canvasPrice] : FIRST_SHOT_PRICE)?.[0]?.price)
  // 多张合价、上下限和只算输出的价格都不能写成这一张的约价。
  if (!quote || (canvasPrice && (quote.kind !== 'estimate' || (canvasPrice.outputCount ?? 1) > 1))) return null
  // 他还没用过积分，默认写他花的那种钱。
  const inCny = unit === 'cny' || (unit === 'credits' && i18n.language.toLowerCase().startsWith('zh'))
  return inCny ? publicEstimateCny(quote, i18n.language) : publicEstimateUsd(quote, i18n.language)
}
