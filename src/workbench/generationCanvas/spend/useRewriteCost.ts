import React from 'react'
import { useTranslation } from 'react-i18next'
import { getTextBrain } from '../../api/promptLibraryApi'
import { rewriteTaskRequest } from '../../creation/aiRewrite/rewritePrompt'
import { sendCostPrinted, sendCostRoughPrinted } from './sendCostFormat'
import { useSendCostUnit } from './sendCostUnitStore'
import { usePricePreview } from './useNodePricePreview'
import { sendCostState } from './useSendCost'

/**
 * 点一下「帮写」约多少，写的就是发送键上那种字（「约 0.4 积分」），单位跟发送键走。问的就是点下去会发的那一份请求。
 * `prompt` 只在指着这颗键时才给，null = 不问；没有价钱资料、一时读不到选的模型，都是空的，不写「未知」。
 */
export function useRewriteCost(prompt: string | null): string | undefined {
  const { t, i18n } = useTranslation()
  const [unit] = useSendCostUnit()
  const [brain, setBrain] = React.useState<Awaited<ReturnType<typeof getTextBrain>>>(null)
  const asking = prompt !== null
  React.useEffect(() => {
    if (!asking) return
    let active = true
    // 读不到就不写价；点下去时发送那边会说原因。
    getTextBrain({ strict: true }).then(next => { if (active) setBrain(next) }, () => { if (active) setBrain(null) })
    return () => { active = false }
  }, [asking])
  const preview = usePricePreview(React.useMemo(() => (
    prompt !== null && brain ? { vendorKey: brain.vendor, request: rewriteTaskRequest(prompt, brain) } : null
  ), [prompt, brain]))
  // 字变了、新价还没回来：留着上一个数，回来了再换。这里等多久都留着——气泡开着、点下去照样要花钱，不能空一截。
  const last = React.useRef(preview.quote)
  if (preview.vendorKey && !preview.pending) last.current = preview.quote
  const state = sendCostState(preview.pending ? { ...preview, quote: last.current } : preview, { idle: true })
  if (state.kind === 'rough') return sendCostRoughPrinted(state.rough, i18n.language, unit, t).text
  if (state.kind === 'quote') return sendCostPrinted(state.quote, i18n.language, unit, t).text
  return undefined
}
