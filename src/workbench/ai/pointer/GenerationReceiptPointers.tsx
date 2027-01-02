// 每次生成只有一组：确认中挂在记录下，交接后跟到回合末尾。位置由 flowWithReceipts 分配。
// 确认条和行共用出价投影。交接后 Run 给出节点身份，指向行和末行都读实时画布。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { useShallow } from 'zustand/react/shallow'
import { useStoreWithEqualityFn } from 'zustand/traditional'
import { IconAlertCircle, IconPlayerStop } from '@tabler/icons-react'
import { NomiLoadingMark } from '../../../design'
import { ICON_TIERS } from '../../../design/iconTiers'
import { cn } from '../../../utils/cn'
import { sameFlatRecords } from '../../generationCanvas/nodes/composerGraphSnapshot'
import { useGenerationQueueStore } from '../../generationCanvas/runner/generationQueueStore'
import { selectGenerationFeedbackNode } from '../../observability/useGenerationFeedback'
import { ThumbCornerX } from '../../assets/ThumbCornerX'
import { IconAlertTriangle, IconCheck } from '../v4/AgentPanelV4Icons'
import type { SpendCardPointer } from '../v4/agentPanelSpendCard'
import type { GenerationOffer } from '../v4/agentPanelV4Types'
import { spendOfferSubject, useSpendAsked, useSpendOfferRows, type SpendOfferRows } from '../v4/spendCardOfferRows'
import { priceTotalsText } from '../../generationCanvas/spend/sendCostFormat'
import { useSendCostUnit } from '../../generationCanvas/spend/sendCostUnitStore'
import { ShotLineRows, type NodePointerRowAccessory } from './ShotLineRows'
import { formatStoryboardShotLabel, isAutoStoryboardShotTitle } from '../../generation/list/storyboardLabels'
import type { NodePointerSubject, Translate } from './nodePointerModel'
import { memoSignature, type SignatureMemo } from '../v4/useAgentPanelSpendCard'
import { RemakeTakeCard } from './RemakeFilmCards'
import { RemakePicturesCard } from './RemakePicturesCard'
import { isFinishedTake, selectFilmPictures, type FilmPictures } from './remakeFilmFacts'
import { receiptLine, receiptNodeForLine, receiptShots, shotsLastSentIn, type ReceiptLine, type ReceiptShot } from './generationReceiptFacts'

const STOP_COPY = {
  stopped: 'agentToolFailure.generation_cancelled',
  unsent: 'agentPanelV4.spendCard.receiptUnsent',
  ready: 'agentPanelV4.spendCard.receiptReady',
  unknown: 'generationCommon.observability.error.submissionUnknown.reason',
} as const

const RECEIPT_COPY = {
  video: {
    ...STOP_COPY,
    finishing: 'agentPanelV4.spendCard.receiptFinishingVideo',
    generating: 'agentPanelV4.spendCard.receiptGeneratingVideo',
    generated: 'agentPanelV4.spendCard.receiptGeneratedVideo',
    incomplete: 'agentPanelV4.spendCard.receiptGeneratedCountVideo',
    failed: 'agentPanelV4.spendCard.receiptFailedVideo',
    partial: 'agentPanelV4.spendCard.receiptPartialVideo',
  },
  image: {
    ...STOP_COPY,
    finishing: 'agentPanelV4.spendCard.receiptFinishingImage',
    generating: 'agentPanelV4.spendCard.receiptGeneratingImage',
    generated: 'agentPanelV4.spendCard.receiptGeneratedImage',
    incomplete: 'agentPanelV4.spendCard.receiptGeneratedCountImage',
    failed: 'agentPanelV4.spendCard.receiptFailedImage',
    partial: 'agentPanelV4.spendCard.receiptPartialImage',
  },
} as const

const stoppedStyle = { icon: IconPlayerStop, tone: 'text-nomi-ink-60' }
const RECEIPT_STYLE = {
  stopped: stoppedStyle,
  unsent: stoppedStyle,
  finishing: stoppedStyle,
  unknown: { icon: null, tone: 'text-nomi-ink-60' },
  ready: { icon: IconCheck, tone: 'text-nomi-ink-60' },
  generating: { icon: NomiLoadingMark, tone: 'text-nomi-ink-60' },
  generated: { icon: IconCheck, tone: 'text-nomi-ink-60' },
  incomplete: { icon: null, tone: 'text-nomi-ink-60' },
  failed: { icon: IconAlertCircle, tone: 'font-medium text-nomi-danger-ink' },
  partial: { icon: IconAlertTriangle, tone: 'font-medium text-nomi-warning-ink' },
} satisfies Record<ReceiptLine['phase'], { icon: React.ElementType | null; tone: string }>

const readFilmPictures = (state: ReturnType<typeof useGenerationCanvasStore.getState>, nodeIds: readonly string[], memo: { current: SignatureMemo | null }): string =>
  memoSignature(state, nodeIds.join('\n'), memo, () => JSON.stringify(selectFilmPictures(nodeIds, state.nodes, state.edges)))

/**
 * 行尾那颗小钮本身（摆在哪、什么时候露出来、淡不淡归组指向管，`NodePointerRowAccessory`）。
 * 「不生成」是一颗小 ×，样子和读屏名是输入框里参考图那一颗（共用 ThumbCornerX），这里不另写；「恢复」是一颗常驻的小文字钮。
 */
function ExclusionToggle({ pointer, offer }: { pointer: SpendCardPointer; offer: SpendOfferRows }): JSX.Element {
  const { t } = useTranslation()
  if (pointer.exclusion === 'restore') {
    const name = t('agentPanelV4.spendCard.restoreName', { shot: pointer.shotRef })
    return (
      <button
        type="button"
        aria-label={name}
        title={name}
        disabled={offer.busy}
        onClick={() => offer.onRestore(pointer.shotId)}
        data-spend-exclusion="restore"
        className="inline-flex h-6 items-center rounded-nomi-sm px-1.5 text-caption text-nomi-ink-80 hover:bg-nomi-ink-05 hover:text-nomi-ink disabled:opacity-40"
      >
        {t('agentPanelV4.spendCard.restore')}
      </button>
    )
  }
  const name = t('agentPanelV4.spendCard.excludeName', { shot: pointer.shotRef })
  return <ThumbCornerX aria-label={name} title={name} disabled={offer.busy} onClick={() => offer.onExclude(pointer.shotId)} data-spend-exclusion="exclude" />
}

/** 这一行挂什么：可去掉的挂「不生成 ×」（悬停 / 聚焦才露）；去掉了的淡下去、常驻「恢复」；别的（已在交、已删除……）不挂。 */
function exclusionAccessory(pointer: SpendCardPointer | undefined, offer: SpendOfferRows): NodePointerRowAccessory | null {
  if (!pointer?.exclusion) return null
  const restore = pointer.exclusion === 'restore'
  return { action: <ExclusionToggle pointer={pointer} offer={offer} />, pinned: restore, dimmed: restore }
}

const EMPTY_SHOTS: readonly ReceiptShot[] = []

function receiptSubject(shot: ReceiptShot, t: Translate, hostFailed: boolean): NodePointerSubject {
  const nodeId = shot.nodeId ?? ''
  if (!shot.detached) {
    if (!hostFailed) return { nodeId }
    const hostFailure = t(shot.stop === 'unknown' ? 'agentPanelV4.spendCard.pointerUnclear' : 'agentPanelV4.spendCard.pointerFailed')
    return { nodeId, hostFailure }
  }
  const shotText = shot.shotNumber ? formatStoryboardShotLabel(t, { number: shot.shotNumber, scoped: false, designTitle: '' }) : undefined
  const title = shot.title && (!shot.shotNumber || !isAutoStoryboardShotTitle(shot.title, shot.shotNumber)) ? shot.title : undefined
  const fallbackLabel = shotText || title ? { ...(shotText ? { shot: shotText } : {}), ...(title ? { title } : {}) } : undefined
  return { nodeId, removed: true, ...(fallbackLabel ? { fallbackLabel } : {}) }
}

/**
 * 「3 条都发出去了，扣约 2.72 积分。」：数就是他点头时卡上写着的那个（`useSpendAsked`），不另算。
 * 交出去的不是卡上那几条（中途停了、有一条没交成、单独点过 ↑、关掉重开过）或当时估不出价，就没有这一句。
 */
function useSentSentence(operationId: string, shots: readonly ReceiptShot[], presentationId?: string): string | null {
  const { t, i18n } = useTranslation()
  const asked = useSpendAsked(operationId, presentationId)
  const [unit] = useSendCostUnit()
  if (!asked || shots.length !== asked.nodeIds.length) return null
  const wentOut = new Set(shots.flatMap(shot => (shot.nodeId && !shot.failedBeforeSending ? [shot.nodeId] : [])))
  if (!asked.nodeIds.every(nodeId => wentOut.has(nodeId))) return null
  const price = priceTotalsText(asked.totals, i18n.language, unit, t).amount
  if (!price) return null
  return t(shots.length === 1 ? 'agentPanelV4.spendCard.line.sentOne' : 'agentPanelV4.spendCard.line.sent', { count: shots.length, price })
}

export function GenerationReceiptPointers({ operationId, presentationId, stopped }: GenerationOffer): JSX.Element | null {
  const { t } = useTranslation()
  const offer = useSpendOfferRows(operationId, presentationId)
  const shots = useStoreWithEqualityFn(
    useProductionCanvasLandingStore,
    store => (offer ? EMPTY_SHOTS : receiptShots(store.runs, operationId, { presentationId, stopped })),
    sameFlatRecords,
  )
  // 重试入队时旧结果可能仍在节点上。与画布一样优先读排队状态，进度帧不改变计数就不重绘。
  const entries = useGenerationQueueStore(state => state.entries)
  const line = useGenerationCanvasStore(useShallow(state => receiptLine(shots.map(shot => {
    if (shot.detached || !shot.nodeId) return undefined
    const node = selectCanvasNodeById(state, shot.nodeId)
    const queued = Boolean(node && entries.length && selectGenerationFeedbackNode(node, null, entries).queued)
    return receiptNodeForLine(shot, node, queued)
  }), shots.length === 1 ? shots[0]?.stop : undefined)))
  const failedNodeIds = useGenerationCanvasStore(useShallow(state => shots.flatMap(shot => {
    if (shot.detached || !shot.nodeId || (!shot.failedBeforeSending && shot.stop !== 'unknown')) return []
    const node = selectCanvasNodeById(state, shot.nodeId)
    if (!node) return []
    if (shot.stop === 'unknown') return receiptNodeForLine(shot, node, false)?.status === 'success' ? [] : [shot.nodeId]
    if (node.status !== 'idle') return []
    if (entries.length && selectGenerationFeedbackNode(node, null, entries).queued) return []
    return [shot.nodeId]
  })))
  const subjects = React.useMemo<NodePointerSubject[]>(
    () => {
      if (offer) return offer.pointers.map(spendOfferSubject)
      const failedSet = new Set(failedNodeIds)
      return shots.filter(shot => shot.nodeId || shot.detached).map(shot => receiptSubject(shot, t, Boolean(shot.nodeId && failedSet.has(shot.nodeId))))
    },
    [failedNodeIds, offer, shots, t],
  )
  // 照片子拍自己的：这一回要的东西全好了，就放东西本身，不再列一行行。只拍了一镜 = 那一镜（重拍过就两条摆一起挑）；出的是人物图 = 那几张图。
  // 停下之前已经发出去的照样会拍成：收据认出这一回的东西好了（按这一回的运行号，不认旧片），就照常摆成片。
  const stoppedOrUnclear = Boolean(stopped) || shots.some(shot => shot.stop !== undefined)
  const stopActive = stoppedOrUnclear && line?.phase !== 'generated' && line?.phase !== 'ready'
  const latest = useProductionCanvasLandingStore(useShallow(store => (offer || stopActive || shots.some(shot => shot.detached || shot.failedBeforeSending) ? [] : shotsLastSentIn(store.runs, operationId, presentationId))))
  const ready = useGenerationCanvasStore(state => latest.length > 0 && latest.every(nodeId => {
    const node = selectCanvasNodeById(state, nodeId)
    return node?.status === 'success' && !(entries.length && selectGenerationFeedbackNode(node, null, entries).queued)
  }))
  const take = useGenerationCanvasStore(state => (ready && shots.length === 1 && isFinishedTake(selectCanvasNodeById(state, latest[0])) ? latest[0] : undefined))
  const memo = React.useRef<SignatureMemo | null>(null)
  const picturesKey = useGenerationCanvasStore(state => (ready && !take ? readFilmPictures(state, latest, memo) : 'null'))
  const pictures = React.useMemo(() => JSON.parse(picturesKey) as FilmPictures | null, [picturesKey])
  const sentSentence = useSentSentence(operationId, shots, presentationId)
  const sentence = stoppedOrUnclear ? null : sentSentence
  if (take) return <RemakeTakeCard nodeId={take} />
  if (pictures) return <RemakePicturesCard {...pictures} />
  if (subjects.length === 0 && !line) {
    return stopped ? <span role="status" className="text-caption text-nomi-ink-60">{t(STOP_COPY.stopped)}</span> : null
  }
  const Icon = line ? RECEIPT_STYLE[line.phase].icon : null
  const receipt = line ? (
    <span
      role="status"
      className={cn('flex items-center gap-1.5 text-caption', RECEIPT_STYLE[line.phase].tone)}
      data-v4-block="generation-receipt-line"
      data-receipt-phase={line.phase}
    >
      {Icon === NomiLoadingMark ? (
        <span className="inline-flex shrink-0"><NomiLoadingMark size={ICON_TIERS.corner.size} decorative /></span>
      ) : Icon ? (
        <Icon {...ICON_TIERS.corner} aria-hidden="true" className="shrink-0" />
      ) : null}
      {t(RECEIPT_COPY[line.unit][line.phase], { count: line.total, completed: line.completed, failed: line.failed })}
    </span>
  ) : null
  return (
    <div className="flex flex-col gap-1.5" data-v4-block="generation-receipt-pointers" data-operation-id={operationId} data-offer-open={offer ? 'true' : undefined}>
      <ShotLineRows subjects={subjects} sent={!offer} rowAccessory={index => (offer ? exclusionAccessory(offer.pointers[index], offer) : null)} sentence={sentence}>{receipt}</ShotLineRows>
    </div>
  )
}
