import type { VendorPriceRequest } from '../../../../electron/shared/contracts/vendorPricePreview'
import type { PriceCandidate } from '../../generationCanvas/spend/useNodePricePreview'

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
