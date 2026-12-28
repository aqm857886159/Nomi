// 助手替他开好「改一块」时，对话栏输入框上方那一格：改的是哪张、用哪个模型、大约多少钱，点「生成」才发。
// 它不另算一份：框、那句话、模型、价钱都读图上写字框那一份（`useRegionEditOffer`），「生成」和图上的发送键是同一下。
import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { ModelOption } from '../../../config/models'
import { toast } from '../../../ui/toast'
import { declineRegionEditAsk, useRegionEditAsks } from '../../generationCanvas/regionEdit/regionEditAsk'
import { EMPTY_REGION_DRAFT, useRegionEditSession } from '../../generationCanvas/regionEdit/regionEditSession'
import { useRegionEditOffer } from '../../generationCanvas/regionEdit/useRegionEditOffer'
import { fallbackSummaryParts } from '../../generationCanvas/nodes/composerHeadlineSummary'
import type { VendorMappingsReader } from '../../generationCanvas/nodes/controls/useChannelCreateBody'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import type { InterventionData } from './agentPanelV4Types'
import { RegionEditAskBody } from './RegionEditAskBody'

export type RegionEditAskSlot = Readonly<{
  slot: InterventionData
  body: JSX.Element
  handlers: Readonly<{ onConfirm: () => void; onReject: () => void }>
}>

const noOptions: readonly ModelOption[] = []
const noMappings: VendorMappingsReader = () => undefined

/** 没有在问 → null。同时问着几张时先到先答。 */
export function useRegionEditAskSlot(): RegionEditAskSlot | null {
  const { t } = useTranslation()
  const ask = useRegionEditAsks((state) => state.asks[0] ?? null)
  const node = useGenerationCanvasStore((state) => (ask ? selectCanvasNodeById(state, ask.nodeId) : undefined)) ?? null
  const draft = useRegionEditSession((state) => (ask ? state.drafts[ask.draftKey] : undefined)) ?? EMPTY_REGION_DRAFT
  const offer = useRegionEditOffer({ node, draft, options: ask?.options ?? noOptions, readMappings: ask?.readMappings ?? noMappings, askId: ask?.id })
  if (!ask) return null
  const { pick, controls, cost, blocked, missing, send } = offer
  const summary = [
    t('generationCommon.regionEdit.title'),
    ...(pick ? [pick.option.label, ...fallbackSummaryParts(controls, pick.meta, t('generationCommon.parameters.auto')).map((part) => part.text)] : []),
  ].join(' · ')
  return {
    slot: {
      kind: 'spend',
      spendConfirmationId: ask.id,
      title: '',
      confirmLabel: t('agentPanelV4.spendCard.generate'),
      ...(cost.credits && cost.unit ? { estimate: { text: cost.credits, unit: cost.unit } } : {}),
      ...(missing || ask.sending ? { actionsDisabled: true as const } : {}),
    },
    body: <RegionEditAskBody ask={ask} summary={summary} note={blocked ?? (ask.sending ? undefined : missing)} />,
    handlers: {
      onConfirm: () => {
        void send().catch((error: unknown) => toast(error instanceof Error && error.message ? error.message : t('generationCommon.regionEdit.failed'), 'error'))
      },
      onReject: () => declineRegionEditAsk(ask.id),
    },
  }
}
