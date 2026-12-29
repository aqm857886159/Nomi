import { generationFailureActions } from '../../observability/generationFailureActions'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { isLocalProcessingProgressPhase } from '../model/localProcessingPhase'
import { progressViewOf } from '../model/progressView'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationFeedback } from '../../observability/useGenerationFeedback'
import { useNodePromptChanged } from '../../observability/generationPromptChange'
import { GenerationStatusBar } from './GenerationStatusBar'

/**
 * `errorInCard`：失败原因已经说在卡（格）里了，这条状态条就不再重复同一句（分镜镜头行常规档；紧凑档格子太小，原因照旧说在这条里）。
 * 结果不明那一类本来就只在卡里说。
 */
export function NodeGenerationStatus({ node, keyframeNode, summaryInCard, errorInCard = false }: { summaryInCard?: boolean; errorInCard?: boolean; node?: GenerationCanvasNode | null; keyframeNode?: GenerationCanvasNode | null }): JSX.Element | null {
  const { t } = useTranslation()
  const cardNode = keyframeNode?.status === 'error' ? keyframeNode : node
  const inCard = summaryInCard && (cardNode?.status === 'recoverable' || (cardNode?.status === 'error' && (errorInCard || generationFailureActions(cardNode.error ?? '').primary === 'release-regenerate')))
  const feedback = useGenerationFeedback(node, keyframeNode)
  const promptChanged = useNodePromptChanged(node, keyframeNode)
  if (inCard) return null
  if (isLocalProcessingProgressPhase(progressViewOf(node)?.phase)) return null
  if (!feedback && !promptChanged) return null
  const notice = promptChanged ? (
    <span data-prompt-changed-notice="true" className="inline-flex shrink-0 items-center rounded-full bg-nomi-paper/90 px-2 py-0.5 text-micro text-nomi-ink-60">
      {t('generationCommon.observability.progress.promptChangedSinceApproval')}
    </span>
  ) : null
  if (!feedback) return notice
  const shown = cardNode?.status === 'error' && cardNode.meta?.retryableImport === true
    ? { ...feedback, message: t('generationCommon.localProcessing.importIncomplete') } : feedback
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 [&_[data-generation-status]]:text-[length:inherit] [&_[data-generation-status]]:font-normal">
      <GenerationStatusBar feedback={shown} />
      {notice}
    </span>
  )
}
