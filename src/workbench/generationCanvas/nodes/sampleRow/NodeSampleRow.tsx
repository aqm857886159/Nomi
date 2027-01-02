// 节点下方那一行（板 docs/design/boards/2026-11-26-sample-mode/：sample.below-row 及其各态）。
// 只在当前这一版是样片时出现：左边有效期小标，右边「出高清 · 价」（过期换「重拍样片 · 价」，在路上写「高清生成中」），
// 出高清没成时下面多一行原因。高清版、普通视频、老项目节点读不出样片事实 → 这一行不存在。
import { useGenerationNodeActivity } from '../../components/canvasProductionScope'
import { userFailureText } from '../../../observability/userText'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { TranslationKey } from '../../../../i18n/translationKey'
import { IconAlertCircle, IconClock, IconX } from '../../../../vendor/tablerIcons'
import { ICON_TIERS, NomiSegmented, WorkbenchButton, WorkbenchIconButton } from '../../../../design'
import { TEXT_BUTTON_PRESS } from '../../../../design/motion'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../../../design/tooltip'
import { cn } from '../../../../utils/cn'
import { getCatalogStoreState, isCatalogRowPaused, subscribeCatalogStore } from '../../../../config/modelCatalogCache'
import { sampleFinalResolution } from '../../../../../electron/shared/videoCapabilities/sampleMode'
import { describeOpaqueFailure } from '../../../observability/opaqueFailure'
import { classifyGenerationError } from '../../../observability/classifyError'
import { generationFailureActions } from '../../../observability/generationFailureActions'
import { failureVendorKeyOf, openModelAccess, openVendorTopUp } from '../../../observability/failureActionPorts'
import { narrateErrorActionLabel } from '../../../observability/narrate'
import { ErrorDetailsDisclosure, SurfaceFailure } from '../../../observability/ErrorDetailsDisclosure'
import { useGenerationFeedbackClockValue } from '../../../observability/useGenerationFeedback'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { sampleExpiry, sampleRowOf, type SampleExpiry, type SampleFacts, type SampleRowFacts } from '../../model/sampleFacts'
import { confirmAndRunNode } from '../../runner/generationRunController'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { BoundNodeRecoverableReport, NodeErrorReport } from '../NodeErrorReport'
import { requestNodePromptFocus } from '../nodePromptFocus'
import { nodePreservedResultFailure } from '../../store/nodeRunOutcome'
import type { NodeInlineFailure } from '../useNodeImageEditing'
import { useSampleFinalCost, useSendCost, type SendCost } from '../../spend/useSendCost'
import { useComposerGraph } from '../composerGraphSnapshot'
import { startGenerationFromComposer } from '../composerRun'
import { nodeSelectedModelAddress } from '../controls/parameterControlModel'
import { NODE_BELOW_ROW_GAP } from '../nodeSizing'
import { useNodeOutsideRowsHidden } from '../nodeOutsideRows'
import { retiredVoiceSuccessor } from '../sameCapabilityAlternative'
import { useRetiredSuccessor } from '../useSameCapabilityAlternative'

type NodeSampleRowProps = {
  node: GenerationCanvasNode
  onFeedback: (message: string) => void
  /** 列表详情里：放在内容流里（和大预览同宽、居中），不钉在节点下沿。不给 = 画布节点下沿。 */
  flowWidth?: number
  /** 只读画布：只说还剩多久，不摆要花钱的按钮。 */
  readOnly?: boolean
  /** 画布宿主：这一行占了节点下方多高（画布单位，含和节点之间的缝）；生成框据此往下让。没有这一行 = 0。 */
  onSpace?: (space: number) => void
}

export function NodeSampleRow({ node, onFeedback, flowWidth, readOnly = false, onSpace }: NodeSampleRowProps): JSX.Element | null {
  const facts = React.useMemo(() => sampleRowOf(node), [node])
  return facts ? <SampleRowBody key={JSON.stringify([facts.sample.vendorKey, facts.sample.modelKey, facts.sample.draftTaskId])} node={node} facts={facts} onFeedback={onFeedback} flowWidth={flowWidth} readOnly={readOnly} onSpace={onSpace} /> : null
}

type BelowStripAction = { label: string; onClick: () => void; boardAnchor: 'retired.fail-switch-successor' | undefined }

function resolveBelowFailureAction(args: {
  readOnly: boolean
  nodeId: string
  inlineFailure: NodeInlineFailure | null
  retiredSuccessor: ReturnType<typeof useRetiredSuccessor>
  regenPrimary: ReturnType<typeof generationFailureActions>['primary'] | undefined
  t: (key: string) => string
}): BelowStripAction | null {
  const { readOnly, nodeId, inlineFailure, retiredSuccessor, regenPrimary, t } = args
  if (readOnly) return null
  if (inlineFailure) {
    return inlineFailure.onRetry
      ? { label: t('generationCommon.observability.action.retry.main'), onClick: inlineFailure.onRetry, boardAnchor: undefined }
      : null
  }
  if (retiredSuccessor) {
    return {
      label: narrateErrorActionLabel('switch-same-capability', 'primary', { model: retiredSuccessor.option.label }),
      onClick: retiredSuccessor.apply,
      boardAnchor: 'retired.fail-switch-successor',
    }
  }
  if (regenPrimary === 'open-model-access') {
    return { label: t('onboardingProviders.entries.connectModel'), onClick: () => openModelAccess(), boardAnchor: undefined }
  }
  if (regenPrimary === 'retry') {
    return {
      label: t('generationCommon.observability.action.retry.main'),
      onClick: () => { void confirmAndRunNode(nodeId, { initiator: 'user' }) },
      boardAnchor: undefined,
    }
  }
  return null
}

/**
 * 卡下方共享可关闭失败条：承载「已有成品时重新生成失败」与「原地抠图/改图失败」，绝不铺粉红或白底条盖住原图。
 * 住在与 NodeSampleRow 同一个下方行模块里，复用同一套 `onSpace` 高度上报让生成框下移不重叠。
 */
export function NodeBelowFailureStrip({
  node,
  failure,
  onDismissFailure,
  info,
  onDismissInfo,
  onFeedback,
  inFlow = false,
  readOnly = false,
  offsetTop = 0,
  onSpace,
}: {
  node: GenerationCanvasNode
  failure?: NodeInlineFailure | null
  onDismissFailure?: () => void
  info?: string | null
  onDismissInfo?: () => void
  onFeedback?: (message: string) => void
  inFlow?: boolean
  readOnly?: boolean
  offsetTop?: number
  onSpace?: (space: number) => void
}): JSX.Element | null {
  const { t, i18n } = useTranslation()
  const hidden = useNodeOutsideRowsHidden() && !inFlow
  const stripRef = React.useRef<HTMLDivElement>(null)
  const [localFeedback, setLocalFeedback] = React.useState<string | null>(null)
  React.useEffect(() => { setLocalFeedback(null) }, [node.id, node.status])
  const reportBelowFeedback = React.useCallback((message: string) => {
    if (onFeedback) onFeedback(message)
    else setLocalFeedback(message)
  }, [onFeedback])
  const regenFailure = nodePreservedResultFailure(node)
  const preservedRecoverable = Boolean(node.status === 'recoverable' && node.result?.url)
  const inlineFailure = failure?.message.trim() ? failure : null
  const regenActions = !inlineFailure && regenFailure ? generationFailureActions(regenFailure) : null
  const retiredSuccessor = useRetiredSuccessor(regenActions?.kind === 'model-retired' ? node.id : undefined)
  const hasFailure = Boolean(inlineFailure || regenFailure || preservedRecoverable)
  const infoMessage = !hasFailure && info?.trim() ? info : null
  const active = hasFailure || Boolean(infoMessage)

  React.useLayoutEffect(() => {
    if (!onSpace) return
    const element = stripRef.current
    if (!active || !element) {
      onSpace(0)
      return
    }
    const report = () => onSpace(NODE_BELOW_ROW_GAP + element.offsetHeight)
    report()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(report)
    observer?.observe(element)
    return () => { observer?.disconnect(); onSpace(0) }
  }, [active, hasFailure, onSpace])

  if (!active) return null

  const position = inFlow ? 'mt-2 w-full' : 'absolute inset-x-0 z-[4]'
  const rowStyle: React.CSSProperties | undefined = inFlow ? undefined : { top: `calc(100% + ${NODE_BELOW_ROW_GAP + offsetTop}px)`, visibility: hidden ? 'hidden' : undefined }

  if (infoMessage) {
    return (
      <div
        ref={stripRef}
        role="status"
        data-node-below-info-strip="true"
        className={cn(
          'flex items-center gap-1.5 rounded-nomi-sm border border-nomi-line bg-nomi-paper px-2 py-1 text-caption text-nomi-ink-60 shadow-nomi-sm',
          position,
        )}
        style={rowStyle}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{infoMessage}</span>
        {onDismissInfo ? (
          <WorkbenchIconButton
            icon={<IconX aria-hidden />}
            iconTier="corner"
            size="sm"
            label={t('common.close')}
            onClick={(event) => { event.stopPropagation(); onDismissInfo() }}
            className="-mr-0.5 size-5 shrink-0 rounded-nomi-sm bg-transparent text-nomi-ink-40 hover:bg-nomi-ink-05 hover:text-nomi-ink"
          />
        ) : null}
      </div>
    )
  }

  // 已有成品时重生成进入「不知道成没成 / 出了没存下」（recoverable）：保留原图，在下方复用同一张可找回卡与同一套动作。
  if (!readOnly && !inlineFailure && preservedRecoverable) {
    const resendNotice = info?.trim() || localFeedback
    return (
      <div ref={stripRef} data-node-below-failure-strip="true" className={position} style={rowStyle} onPointerDown={(event) => event.stopPropagation()}>
        <BoundNodeRecoverableReport belowResult node={node} onFeedback={reportBelowFeedback} />
        {resendNotice ? (
          <p role="status" data-node-below-feedback="true" className="mt-1 rounded-nomi-sm border border-nomi-line bg-nomi-paper px-2 py-1 text-caption text-nomi-danger-ink shadow-nomi-sm [overflow-wrap:anywhere]">
            {resendNotice}
          </p>
        ) : null}
      </div>
    )
  }

  // 上一笔可能已扣费。保留成品，在其下复用原确认与查任务入口，不降为普通重试。
  if (!readOnly && regenFailure && regenActions?.primary === 'release-regenerate') {
    return (
      <div ref={stripRef} data-node-below-failure-strip="true" className={position} style={rowStyle} onPointerDown={(event) => event.stopPropagation()}>
        <NodeErrorReport
          belowResult message={regenFailure} nodeId={node.id} meta={node.meta} run={node.runs?.[0]}
          onDismiss={() => {
            useGenerationCanvasStore.getState().dismissNodeError(node.id)
            requestNodePromptFocus(node.id, 'caret')
          }}
        />
      </div>
    )
  }

  const successorVoice = retiredVoiceSuccessor(node.meta)?.[i18n.language.startsWith('en') ? 'en' : 'zh']
  const retiredHint = retiredSuccessor
    ? successorVoice
      ? t('generationCommon.observability.error.modelRetired.hintSuccessorVoice', { model: retiredSuccessor.option.label, voice: successorVoice })
      : t('generationCommon.observability.error.modelRetired.hintSuccessor', { model: retiredSuccessor.option.label })
    : null
  const message = inlineFailure?.message ?? retiredHint ?? regenActions?.reason ?? ''
  const action = resolveBelowFailureAction({
    readOnly,
    nodeId: node.id,
    inlineFailure,
    retiredSuccessor,
    regenPrimary: regenActions?.primary,
    t,
  })

  const handleDismiss = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (inlineFailure) onDismissFailure?.()
    if (regenFailure) useGenerationCanvasStore.getState().dismissNodeError(node.id)
  }

  return (
    <div
      ref={stripRef}
      role="status"
      data-node-below-failure-strip="true"
      className={cn(
        'flex items-start gap-1.5 rounded-nomi-sm border border-nomi-line bg-nomi-paper px-2 py-1 text-caption leading-snug text-nomi-danger-ink shadow-nomi-sm',
        position,
      )}
      style={rowStyle}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <IconAlertCircle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span>{message}</span>
        {regenActions?.providerReply ? (
          <>
            <p className="m-0 text-nomi-ink-60">{regenActions.hint}</p>
            <ErrorDetailsDisclosure {...regenActions.providerReply} />
          </>
        ) : null}
      </div>
      {action ? (
        <WorkbenchButton
          variant="text"
          size="sm"
          data-board={action.boardAnchor}
          onClick={(event) => { event.stopPropagation(); action.onClick() }}
          className="h-auto shrink-0 whitespace-nowrap bg-transparent px-1 py-0 text-caption font-medium text-nomi-accent hover:bg-transparent hover:underline"
        >
          {action.label}
        </WorkbenchButton>
      ) : null}
      <WorkbenchIconButton
        icon={<IconX aria-hidden />}
        iconTier="corner"
        size="sm"
        label={t('generationCommon.error.dismiss')}
        title={t('generationCommon.error.dismiss')}
        onClick={handleDismiss}
        className="-mr-0.5 size-5 shrink-0 rounded-nomi-sm bg-transparent text-nomi-ink-40 hover:bg-nomi-ink-05 hover:text-nomi-ink"
      />
    </div>
  )
}

function SampleRowBody({ node, facts, onFeedback, flowWidth, readOnly, onSpace }: NodeSampleRowProps & { facts: SampleRowFacts }): JSX.Element {
  const inFlow = flowWidth !== undefined
  const { t } = useTranslation()
  const { sample, run } = facts
  const [actionError, setActionError] = React.useState('')
  const reportActionError = (error: unknown) => {
    // 详情和充值入口继续用内部回执。短提示只展示已分类的文案。
    setActionError(describeOpaqueFailure(error))
    onFeedback(userFailureText('generationCommon.batchPlan.runFailed', error))
  }
  const failure = run?.phase === 'failed' && !actionError ? run.error : actionError
  const topUpPrimary = failure && generationFailureActions(failure).primary === 'top-up' ? (
    <WorkbenchButton
      type="button"
      variant="text"
      size="sm"
      data-sample-failure-top-up=""
      onClick={(event) => {
        event.stopPropagation()
        openVendorTopUp(failureVendorKeyOf({ message: failure, attemptVendorKey: sample.vendorKey, meta: node.meta }))
      }}
      className="h-auto min-h-0 px-0 py-0 text-caption font-semibold text-nomi-accent hover:bg-transparent hover:underline"
    >
      {narrateErrorActionLabel('top-up', 'primary')}
    </WorkbenchButton>
  ) : undefined
  const spec = sample.archetype.sampleOf.spec
  const previous = run?.phase === 'failed' ? node.runs?.[0]?.attempt?.sampleFinalResolution : undefined
  const [choice, setChoice] = React.useState(() => previous && spec.finalResolutions.includes(previous) ? previous : sampleFinalResolution(spec))
  const blocked = failure ? classifyGenerationError(failure).blockedSampleResolution : undefined
  // 通道明确拒绝时只改可选档位，不发新请求。按钮、约价和下一次手动提交读同一个值。
  const resolution = choice !== blocked && spec.finalResolutions.includes(choice) ? choice : sampleFinalResolution(spec)
  React.useEffect(() => { if (choice !== resolution) setChoice(resolution) }, [choice, resolution])
  // 每秒按同一格时钟算一次，只在小标要换字 / 换色时重渲。
  const expiryKey = useGenerationFeedbackClockValue((now) => JSON.stringify(sampleExpiry(sample.createdAt, spec.ttlHours, now)))
  const expiry = React.useMemo(() => JSON.parse(expiryKey) as SampleExpiry | null, [expiryKey])
  React.useEffect(() => { setActionError('') }, [node.id, node.status, sample.draftTaskId, run?.phase])
  const expired = expiry?.kind === 'expired'
  const hidden = useNodeOutsideRowsHidden() && !inFlow
  const activity = useGenerationNodeActivity(node)
  const busy = activity.busy || node.status === 'recoverable'
  // 重拍样片照节点现在的设置发：节点已经换成别的模型时，这颗按钮不是「重拍样片」，不画（发新的走生成框）。
  const onSampleRow = (node.meta?.archetype as { id?: unknown } | undefined)?.id === sample.archetype.id
  const rowRef = React.useRef<HTMLDivElement>(null)

  React.useLayoutEffect(() => {
    const element = rowRef.current
    if (!onSpace || !element) return
    const report = () => onSpace(NODE_BELOW_ROW_GAP + element.offsetHeight)
    report()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(report)
    observer?.observe(element)
    return () => { observer?.disconnect(); onSpace(0) }
  }, [onSpace])

  const state = run?.phase === 'active' ? 'final-active' : expired ? 'expired' : run?.phase === 'failed' ? 'final-failed' : 'ready'
  return (
    <div
      ref={rowRef}
      data-sample-row=""
      data-sample-state={state}
      className={cn('flex flex-col gap-2', inFlow ? 'mx-auto mt-2 w-full' : 'absolute inset-x-0 z-[4]')}
      style={inFlow ? { maxWidth: flowWidth } : { top: `calc(100% + ${NODE_BELOW_ROW_GAP}px)`, visibility: hidden ? 'hidden' : undefined }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex min-h-7 min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1.5">
        <ExpiryChip expiry={expiry} ttlHours={spec.ttlHours} />
        {run?.phase === 'active' ? (
          <span data-sample-final-progress="" role="status" className="inline-flex items-center gap-1.5 whitespace-nowrap pr-1 text-caption leading-4 text-nomi-ink-60">
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-nomi-accent" />
            {t('generationCommon.sample.finalInFlight')}
          </span>
        ) : readOnly ? null : expired ? (
          onSampleRow ? <RedraftButton node={node} onFeedback={reportActionError} /> : null
        ) : (
          <>
            {spec.finalResolutions.length > 1 ? (
              <NomiSegmented
                fit="content"
                density="row"
                ariaLabel={t('generationCommon.sample.finalResolution')}
                value={resolution}
                onChange={setChoice}
                options={spec.finalResolutions.map(value => ({
                  value, label: value, disabled: busy || value === blocked,
                  dataAttrs: { 'data-sample-resolution': value },
                }))}
              />
            ) : null}
            <MakeFinalButton node={node} sample={sample} resolution={resolution} disabled={busy || resolution === blocked} onFeedback={reportActionError}
              onDeclined={() => rowRef.current?.querySelector<HTMLButtonElement>('[data-sample-make-final]')?.focus({ preventScroll: true })} />
          </>
        )}
      </div>
      {failure && (!expired || actionError) ? (
        <div data-sample-final-failure="" role="status" className="m-0 flex gap-1.5 text-caption leading-[18px] text-nomi-danger-ink">
          <IconAlertCircle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="mt-0.5 shrink-0" aria-hidden />
          <SurfaceFailure raw={failure} primary={topUpPrimary} title={reason => t('generationCommon.sample.failed', { reason })} />
        </div>
      ) : null}
    </div>
  )
}



/** 剩多久三档各自的整键（不拼键：死键门岗按 satisfies 验每一格，复数后缀交给 i18next）。 */
const EXPIRY_LABEL_KEY = {
  days: 'generationCommon.sample.expiry.days',
  hours: 'generationCommon.sample.expiry.hours',
  minutes: 'generationCommon.sample.expiry.minutes',
} as const satisfies Record<'days' | 'hours' | 'minutes', TranslationKey>
const EXPIRY_TOOLTIP_KEY = {
  days: 'generationCommon.sample.tooltip.days',
  hours: 'generationCommon.sample.tooltip.hours',
  minutes: 'generationCommon.sample.tooltip.minutes',
} as const satisfies Record<'days' | 'hours' | 'minutes', TranslationKey>

function ExpiryChip({ expiry, ttlHours }: { expiry: SampleExpiry | null; ttlHours: number | undefined }): JSX.Element {
  const { t } = useTranslation()
  const label = !expiry
    ? t('generationCommon.sample.badge')
    : expiry.kind === 'expired'
      ? t('generationCommon.sample.expiry.expired')
      : t(EXPIRY_LABEL_KEY[expiry.kind], { count: expiry.count })
  const tooltip = !expiry
    ? null
    : expiry.kind === 'expired'
      ? t('generationCommon.sample.tooltip.expired', { ttl: ttlText(ttlHours ?? 0, t) })
      : t(EXPIRY_TOOLTIP_KEY[expiry.kind], { count: expiry.count })
  const chip = (
    <span
      data-sample-expiry={expiry?.kind ?? 'none'}
      data-sample-expiry-warning={expiry?.warning ? 'true' : undefined}
      tabIndex={tooltip ? 0 : undefined}
      className={cn(
        'mr-auto inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-pill px-2 text-caption leading-4 outline-none',
        'hover:ring-1 hover:ring-inset hover:ring-nomi-ink-40 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-nomi-ink-40',
        expiry?.kind === 'expired'
          ? 'bg-nomi-ink-05 text-nomi-ink-60'
          : expiry?.warning
            ? 'bg-nomi-warning-soft text-nomi-warning-ink ring-1 ring-inset ring-nomi-warning-edge'
            : 'bg-nomi-ink-10 text-nomi-ink-80',
      )}
    >
      <IconClock size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden />
      {label}
    </span>
  )
  if (!tooltip) return chip
  return (
    <TooltipProvider delayDuration={120}>
      <Tooltip delayDuration={120}>
        <TooltipTrigger asChild>{chip}</TooltipTrigger>
        <TooltipContent data-sample-expiry-hover="">{tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

function ttlText(hours: number, t: ReturnType<typeof useTranslation>['t']): string {
  return hours % 24 === 0
    ? t('generationCommon.sample.tooltip.ttlDays', { count: hours / 24 })
    : t('generationCommon.sample.tooltip.ttlHours', { count: hours })
}

const ROW_BUTTON_CLASS = cn(
  'inline-flex h-7 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-pill border-0 bg-nomi-paper px-3',
  'text-caption font-semibold leading-4 text-nomi-ink shadow-nomi-sm ring-1 ring-inset ring-nomi-line',
  'hover:enabled:ring-nomi-ink-40 focus-visible:outline-2 focus-visible:outline-nomi-ink focus-visible:outline-offset-2',
  'disabled:cursor-not-allowed disabled:opacity-50',
  TEXT_BUTTON_PRESS,
  'transition-[box-shadow,transform] duration-nomi-micro ease-nomi-out',
)

/** 钮上的价：和发送键同一句（「约 8.46 积分」）；估不出 / 忙着 = 不印数、不印 0。 */
function RowButton({ label, ariaLabel, cost, note, disabled, disabledReason, onClick, ...attrs }: {
  label: string
  ariaLabel: string
  cost: SendCost
  /** 只在悬停说明（读屏随悬停说明读到）里补的一句，不占行上的地方。 */
  note?: string
  disabled?: boolean
  disabledReason?: string
  onClick: () => void
} & Record<`data-${string}`, string>): JSX.Element {
  const button = (
    <button
      type="button"
      className={ROW_BUTTON_CLASS}
      aria-label={ariaLabel}
      aria-description={cost.description}
      title={disabledReason}
      disabled={disabled}
      onClick={(event) => { event.stopPropagation(); onClick() }}
      {...attrs}
    >
      {label}
      {cost.credits !== undefined ? (
        <span data-sample-cost="credits" data-sample-cost-unit={cost.unit ?? 'credits'} className="tabular-nums text-nomi-ink-60">
          {cost.credits}
        </span>
      ) : null}
    </button>
  )
  // 悬停：停用时先说停用原因；否则有数时说动作全名，估不出时说发送键那一句（原因 + 价目日期）。
  const hover = disabledReason ?? ((cost.credits === undefined || cost.unit === 'none') && cost.description ? cost.description : ariaLabel)
  return (
    <TooltipProvider delayDuration={120}>
      <Tooltip delayDuration={120}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent data-sample-button-hover="">
          {note ? `${hover}\n${note}` : hover}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

function MakeFinalButton({ node, sample, resolution, disabled, onFeedback, onDeclined }: {
  node: GenerationCanvasNode
  sample: SampleFacts
  resolution: string
  disabled: boolean
  onDeclined: () => void
  onFeedback: (error: unknown) => void
}): JSX.Element {
  const { t } = useTranslation()
  React.useSyncExternalStore(subscribeCatalogStore, getCatalogStoreState, getCatalogStoreState)
  const paused = isCatalogRowPaused(sample.vendorKey, sample.modelKey)
  const effectiveDisabled = disabled || paused
  const cost = useSampleFinalCost(sample, resolution, { idle: !effectiveDisabled })
  // 第一次按下就发；这条样片已出过高清 → 控制器先弹「再出高清」确认（取消什么都不发）。
  const makeFinal = async () => {
    if (paused) return
    try {
      const outcome = await confirmAndRunNode(node.id, { initiator: 'user', sampleFinal: { draftTaskId: sample.draftTaskId, resolution } })
      // 准入期间原按钮被「高清生成中」替换。等弹窗卸载和它自己的还焦点定时器走完再交回同一行的新按钮。
      if (outcome === 'declined') setTimeout(() => setTimeout(onDeclined, 0), 0)
    } catch (error) { onFeedback(error) }
  }
  return (
    <RowButton
      data-sample-make-final=""
      label={t('generationCommon.sample.makeFinal')}
      ariaLabel={t('generationCommon.sample.makeFinalAria', { resolution })}
      cost={cost}
      note={t('generationCommon.sample.fullPrice')}
      disabled={effectiveDisabled}
      disabledReason={paused ? t('common.modelPaused') : undefined}
      onClick={() => { void makeFinal() }}
    />
  )
}

/** 过期后：按节点现在的设置再出一条样片（和生成框 ↑ 同一个口），钮上印样片价。 */
function RedraftButton({ node, onFeedback }: { node: GenerationCanvasNode; onFeedback: (error: unknown) => void }): JSX.Element {
  const { t } = useTranslation()
  React.useSyncExternalStore(subscribeCatalogStore, getCatalogStoreState, getCatalogStoreState)
  const graph = useComposerGraph(node.id)
  const { busy } = useGenerationNodeActivity(node)
  const address = nodeSelectedModelAddress((node.meta || {}) as Record<string, unknown>)
  const paused = Boolean(address.vendorKey && address.modelKey && isCatalogRowPaused(address.vendorKey, address.modelKey))
  const effectiveDisabled = busy || paused
  const cost = useSendCost(node, graph, { idle: !effectiveDisabled })
  const redraft = async () => {
    if (paused) return
    try { await startGenerationFromComposer(node, true) }
    catch (error) { onFeedback(error) }
  }
  return (
    <RowButton
      data-sample-redraft=""
      label={t('generationCommon.sample.redraft')}
      ariaLabel={t('generationCommon.sample.redraft')}
      cost={cost}
      disabled={effectiveDisabled}
      disabledReason={paused ? t('common.modelPaused') : undefined}
      onClick={() => { void redraft() }}
    />
  )
}
