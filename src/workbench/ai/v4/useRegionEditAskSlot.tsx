// 助手替他开好「改一块」时，对话栏输入框上方那一格：改的是哪张、用哪个模型、大约多少钱，点「生成」才发。
// 它不另算一份：框、那句话、模型、价钱都读图上写字框那一份（`useRegionEditOffer`），「生成」和图上的发送键是同一下。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { ModelOption } from '../../../config/models'
import { toast } from '../../../ui/toast'
import { declineRegionEditAsk, useRegionEditAsks, type RegionEditAsk } from '../../generationCanvas/regionEdit/regionEditAsk'
import { RegionEditNote } from '../../generationCanvas/regionEdit/RegionEditNote'
import { EMPTY_REGION_DRAFT, useRegionEditSession } from '../../generationCanvas/regionEdit/regionEditSession'
import { useRegionEditOffer } from '../../generationCanvas/regionEdit/useRegionEditOffer'
import { fallbackSummaryParts } from '../../generationCanvas/nodes/composerHeadlineSummary'
import type { VendorMappingsReader } from '../../generationCanvas/nodes/controls/useChannelCreateBody'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import type { InterventionData } from './agentPanelV4Types'
import { usePublishSpendOfferRows } from './spendCardOfferRows'

export type RegionEditAskSlot = Readonly<{
  slot: InterventionData
  body: JSX.Element
  handlers: Readonly<{ onConfirm: () => void; onReject: () => void }>
}>

const NO_OPTIONS: readonly ModelOption[] = []
const NO_MAPPINGS: VendorMappingsReader = () => undefined

/** 没有在问 → null。同时问着几张时先到先答。 */
export function useRegionEditAskSlot(): RegionEditAskSlot | null {
  const { t } = useTranslation()
  const ask = useRegionEditAsks((state) => state.asks[0] ?? null)
  const node = useGenerationCanvasStore((state) => (ask ? selectCanvasNodeById(state, ask.nodeId) : undefined)) ?? null
  const draft = useRegionEditSession((state) => (ask ? state.drafts[ask.draftKey] : undefined)) ?? EMPTY_REGION_DRAFT
  const offer = useRegionEditOffer({ node, draft, options: ask?.options ?? NO_OPTIONS, readMappings: ask?.readMappings ?? NO_MAPPINGS })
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

const NOOP = (): void => undefined

function RegionEditAskBody({ ask, summary, note }: { ask: RegionEditAsk; summary: string; note: string | undefined }): JSX.Element {
  // 对话里跟着一行指向那张图，点了就去看；和付费确认条的那一组同一条路。
  usePublishSpendOfferRows(React.useMemo(() => ({
    operationId: ask.id,
    pointers: [{ shotId: ask.nodeId, nodeId: ask.nodeId, shotRef: '', removed: false, exclusion: null }],
    busy: ask.sending, onExclude: NOOP, onRestore: NOOP,
  }), [ask.id, ask.nodeId, ask.sending]))
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-v4-block="spend-body">
      <p className="m-0 min-w-0 truncate text-caption text-nomi-ink-80" data-v4-block="spend-params" title={summary}>{summary}</p>
      <RegionEditNote blocked={note} />
    </div>
  )
}
