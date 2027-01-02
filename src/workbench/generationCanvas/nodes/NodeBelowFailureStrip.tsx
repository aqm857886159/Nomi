import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertCircle, IconX } from '../../../vendor/tablerIcons'
import { ICON_TIERS, WorkbenchButton, WorkbenchIconButton } from '../../../design'
import { cn } from '../../../utils/cn'
import { generationFailureActions } from '../../observability/generationFailureActions'
import { openModelAccess } from '../../observability/failureActionPorts'
import { narrateErrorActionLabel } from '../../observability/narrate'
import { ErrorDetailsDisclosure } from '../../observability/ErrorDetailsDisclosure'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { confirmAndRunNode } from '../runner/generationRunController'
import { guardConfirmButtonKey } from '../spend/confirmEnter'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { nodePreservedResultFailure } from '../store/nodeRunOutcome'
import { BoundNodeRecoverableReport, NodeErrorReport } from './NodeErrorReport'
import { requestNodePromptFocus } from './nodePromptFocus'
import type { NodeInlineFailure } from './useNodeImageEditing'
import { NODE_BELOW_ROW_GAP } from './nodeSizing'
import { useBelowRowSpace } from './useNodeMediaMeasurement'
import { useNodeOutsideRowsHidden } from './nodeOutsideRows'
import { retiredVoiceSuccessor } from './sameCapabilityAlternative'
import { useRetiredSuccessor } from './useSameCapabilityAlternative'

type BelowStripAction = { label: string; onClick: () => void; onKeyDown?: React.KeyboardEventHandler<HTMLButtonElement>; boardAnchor: 'retired.fail-switch-successor' | undefined }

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
      ? { label: inlineFailure.retryLabel ?? t('generationCommon.observability.action.retry.main'), onClick: inlineFailure.onRetry, onKeyDown: guardConfirmButtonKey, boardAnchor: undefined }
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
      onKeyDown: guardConfirmButtonKey,
      boardAnchor: undefined,
    }
  }
  return null
}

/**
 * 卡下方共享可关闭失败条：承载「已有成品时重新生成失败 / 可找回」与「原地抠图/改图失败」，绝不铺粉红或磨砂层盖住原图。
 * 复用与 NodeSampleRow 同一套 `onSpace` 高度上报让生成框下移不重叠；独立建文件，列表网格卡引用时不牵连样片行。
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
  const liveMessage = useGenerationCanvasStore(() => inlineFailure?.currentMessage?.())
  const regenActions = !inlineFailure && regenFailure ? generationFailureActions(regenFailure) : null
  const retiredSuccessor = useRetiredSuccessor(regenActions?.kind === 'model-retired' ? node.id : undefined)
  const hasFailure = Boolean(inlineFailure || regenFailure || preservedRecoverable)
  const infoMessage = !hasFailure && info?.trim() ? info : null
  const active = hasFailure || Boolean(infoMessage)

  useBelowRowSpace(stripRef, active, onSpace)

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
  const message = liveMessage ?? inlineFailure?.message ?? retiredHint ?? regenActions?.reason ?? ''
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
          onKeyDown={action.onKeyDown}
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
