import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { VendorPricePreview } from '../../../../electron/shared/contracts/vendorPricePreview'
import { useVendorPreferenceOrder } from '../../common/useVendorPreference'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { PRICE_DEBOUNCE_MS, PRICE_HOLD_MS } from '../../generationCanvas/spend/useNodePricePreview'
import { useSendCostUnit } from '../../generationCanvas/spend/sendCostUnitStore'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { readStoryboardRowPrices, storyboardRowCost, storyboardRowRequests, StoryboardRowCostsContext, type StoryboardRowPrices, type StoryboardRowsToPrice } from './exec/storyboardRowPrices'
import type { AnchorCardRuntime, StoryboardRowRuntime } from './exec/storyboardRowStatus'

type Asked = Readonly<{ keys: ReadonlyMap<string, string>; read: ReadonlyMap<string, VendorPricePreview | null> }>
const NO_PRICES: StoryboardRowPrices = new Map()

/** 有「生成」可按的行才问价：出好的、锁着的、在跑的、可找回的、缺必填参考的，钮不在或者按不下去。 */
function rowsToPrice(rows: readonly StoryboardRowRuntime[], cards: readonly AnchorCardRuntime[]): StoryboardRowsToPrice {
  return {
    // 等卡的镜头按「卡 + 镜头」一起确认，不能在这里标一个只含镜头的价。
    shots: rows.filter(({ exec }) => exec.status === 'ready' || exec.status === 'anchor-ignored' || exec.status === 'failed'),
    cards: cards.filter((card) => card.visual && !card.displayUrl && !card.generating && !card.recoverable).map((card) => card.anchor),
  }
}

/**
 * 整张表问一轮价，发给每一行的「生成」钮。改一处等 `PRICE_DEBOUNCE_MS` 再问；请求没变（改提示词、改名）的行数字不动、不重问；
 * 请求变了的行旧数最多再留 `PRICE_HOLD_MS`——和画布发送键同一条规则。状态只在这一层，回来一个价不会重画整个编辑器。
 */
export function StoryboardRowPricesProvider({ documentId, designId, plan, rows, cards, children }: {
  documentId: string
  designId: string
  plan: StoryboardPlan
  rows: readonly StoryboardRowRuntime[]
  cards: readonly AnchorCardRuntime[]
  children: React.ReactNode
}): JSX.Element {
  const { t, i18n: { language } } = useTranslation()
  const [unit] = useSendCostUnit()
  const vendorOrder = useVendorPreferenceOrder()
  const [shown, setShown] = React.useState({ designId, prices: NO_PRICES })
  const asked = React.useRef<Asked>({ keys: new Map(), read: new Map() })
  React.useEffect(() => {
    const askOnce = (): (() => void) => {
      let active = true
      let hold: ReturnType<typeof setTimeout> | undefined
      const timer = setTimeout(async () => {
        const requests = await storyboardRowRequests({ documentId, designId, plan }, rowsToPrice(rows, cards))
        if (!active) return
        const keys = new Map([...requests].map(([row, list]) => [row, JSON.stringify(list)]))
        const before = asked.current
        hold = setTimeout(() => setShown((last) => (
          { ...last, prices: new Map([...last.prices].filter(([row]) => before.keys.get(row) === keys.get(row))) }
        )), PRICE_HOLD_MS)
        const { prices, read } = await readStoryboardRowPrices(requests, before.read)
        clearTimeout(hold)
        if (!active) return
        asked.current = { keys, read }
        setShown((last) => {
          const held = last.designId === designId ? last.prices : NO_PRICES
          // 数没变的行沿用原来那份，那一行的钮不重画。
          const next = new Map([...prices].map(([row, items]) => {
            const prior = held.get(row)
            return [row, prior && JSON.stringify(prior) === JSON.stringify(items) ? prior : items]
          }))
          return next.size === held.size && [...next].every(([row, items]) => held.get(row) === items) ? last : { designId, prices: next }
        })
      }, PRICE_DEBOUNCE_MS)
      return () => { active = false; clearTimeout(timer); clearTimeout(hold) }
    }
    let stop = askOnce()
    // 画布上连着哪几张参考也算进请求：连线变了重问一轮。
    const stopWatchingEdges = useGenerationCanvasStore.subscribe((state, before) => {
      if (state.edges === before.edges) return
      stop()
      stop = askOnce()
    })
    return () => { stopWatchingEdges(); stop() }
  }, [documentId, designId, plan, rows, cards, vendorOrder])
  const prices = shown.designId === designId ? shown.prices : NO_PRICES
  const costs = React.useMemo(() => new Map([...prices].map(([row, items]) => [row, storyboardRowCost(items, t, language, unit)])), [prices, t, language, unit])
  return <StoryboardRowCostsContext.Provider value={costs}>{children}</StoryboardRowCostsContext.Provider>
}
