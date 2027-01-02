import React from 'react'
import type { StarterVideoResolution } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import { resolveAutoGenerationModel } from '../../../config/autoGenerationModel'
import { useModelOptions } from '../../../config/useModelOptions'
import { peekGenerationRecommendations, subscribeCatalogStore } from '../../../config/modelCatalogCache'
import { createGenerationNode } from '../model/graphOps'
import { buildNodeModelChangePatch } from '../nodes/buildNodeModelChangePatch'
import { priceRequest, usePricePreview, type NodePricePreview } from './useNodePricePreview'

/** 权限菜单里说「一条多少钱」用的长度：确认卡、画布上的新视频卡默认也是这么长。 */
export const STARTER_CLIP_SECONDS = 5

/**
 * 没人点名型号时，一条 5 秒的视频按这一档出要多少钱。和画布上真的新建一张自动卡走同一条路——同一个挑型号的、
 * 同一个落参数的、同一个出价人——所以菜单里写的就是切过去以后要扣的数。老用户（null）不问。
 */
export function useStarterClipPrice(resolution: StarterVideoResolution | null): NodePricePreview {
  const options = useModelOptions('video')
  const recommendations = React.useSyncExternalStore(subscribeCatalogStore, peekGenerationRecommendations, peekGenerationRecommendations)
  return usePricePreview(React.useMemo(() => {
    const picked = resolution
      ? resolveAutoGenerationModel({ taskKind: 'text_to_video', options, recommendations })
      : null
    if (!picked?.starter) return null
    const card = createGenerationNode({ id: 'starter-clip', kind: 'video' })
    const { meta } = buildNodeModelChangePatch({
      node: card, nodes: [card], edges: [], modelOptions: options,
      value: picked.option.value, vendor: picked.vendorKey, modelAuto: true, starter: picked.starter,
    })
    const clip = { ...card, meta: { ...meta, resolution, duration: STARTER_CLIP_SECONDS } }
    return priceRequest(clip, { nodes: [clip], edges: [] })
  }, [resolution, options, recommendations]))
}
