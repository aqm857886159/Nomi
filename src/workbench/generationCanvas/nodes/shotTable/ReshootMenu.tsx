import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconRefresh } from '@tabler/icons-react'
import { WorkbenchButton, WorkbenchMenu } from '../../../../design'
import { WORKBENCH_MENU_CONTENT_WIDTH as WIDTH } from '../../../../design/menu'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { useModelLabels } from '../../../generation/list/generationListModelLabels'
import { useWorkbenchStore } from '../../../workbenchStore'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { priceTotalsForDisplay, priceTotalsText } from '../../spend/sendCostFormat'
import { useSendCostUnit } from '../../spend/sendCostUnitStore'
import { priceCandidateOf, usePriceCandidates, type PriceCandidate } from '../../spend/useNodePricePreview'
import { offeredReshoots, reshootCandidates, type ReshootChoice } from './reshootChoices'
import { reshootLaunchMessage } from './reshootRequest'

const NOTHING: { choices: readonly ReshootChoice[]; prices: readonly PriceCandidate[] } = { choices: [], prices: [] }

/**
 * 「重拍 ∨」：换一档型号再拍这一镜，每一档写着大约多少钱。
 * 选中一档只是替他把那句话说给助手（「第 3 镜用 … 重拍」）：花钱照旧走对话里那张条、他点头才发，原来那条也留着让他挑。
 */
export function ReshootMenu({ node, number, bare, onMoreModels }: {
  node: GenerationCanvasNode
  number: number
  /** 收着的那一行只写「重拍」，展开的带图标。 */
  bare: boolean
  onMoreModels: () => void
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const [unit] = useSendCostUnit()
  const nameOf = useModelLabels()
  const ask = useWorkbenchStore((state) => state.remakeLauncher)
  const [open, setOpen] = React.useState(false)
  // 菜单打开那一刻才算有哪几档、才去问价：一张表几十镜，收着时一份都不问。
  const { choices, prices } = React.useMemo(() => {
    if (!open) return NOTHING
    const graph = useGenerationCanvasStore.getState()
    const candidates = reshootCandidates(node, graph)
    return { choices: candidates, prices: candidates.map((choice) => priceCandidateOf(choice.node, graph, { rowId: choice.id })) }
  }, [node, open])
  const offered = offeredReshoots(choices, usePriceCandidates(prices))
  const nameWith = (choice: ReshootChoice): string => [nameOf(choice.node), choice.resolution].filter(Boolean).join(' ')
  return <WorkbenchMenu align="start" onOpenChange={setOpen} ariaLabel={t('shotTable.remade.reshootShot', { shot: number })}
    className={WIDTH} onPointerDown={(event) => event.stopPropagation()}
    trigger={<WorkbenchButton size="sm" iconTier="corner" chevron title={t('shotTable.remade.reshootShot', { shot: number })} data-testid="remade-reshoot"
      onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} className="shrink-0 gap-1 pl-2 pr-1.5 data-[state=open]:bg-workbench-hover">
      {!bare && <IconRefresh aria-hidden="true" />}{t('shotTable.remade.reshoot')}
    </WorkbenchButton>}
    items={[
      { kind: 'radio', id: 'reshoot-with', ...(offered.ranked && offered.choices.length > 1 ? { label: t('shotTable.remade.reshootOrder') } : {}),
        value: offered.choices.find((choice) => choice.current)?.id ?? '',
        onValueChange: (id) => {
          const picked = offered.choices.find((choice) => choice.id === id)
          if (picked) ask?.(reshootLaunchMessage({ nodeId: node.id, number, name: nameWith(picked), ...(picked.variantId ? { variantId: picked.variantId } : {}), ...(picked.resolution ? { resolution: picked.resolution } : {}) }, t))
        },
        options: offered.choices.map((choice) => {
          // 和他点头那张条上的按钮同一句（「约 / 至少 N」），选完对得上。
          const price = choice.price && priceTotalsText(priceTotalsForDisplay([choice.price]), i18n.language, unit, t).amount
          return { id: `reshoot-${choice.id}`, value: choice.id, label: nameWith(choice), disabled: !ask,
            ...(price ? { trailing: price } : {}) }
        }) },
      { kind: 'separator', id: 'reshoot-more' },
      { id: 'reshoot-other-models', label: t('shotTable.remade.moreModels'), trailing: '›', onSelect: onMoreModels },
    ]} />
}
