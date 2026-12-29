import i18n from '../../i18n'
import { progressViewOf } from '../generationCanvas/model/progressView'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { classifyGenerationError } from './classifyError'
import { GENERATION_PHASE, isGenerationProgressStage, narrateProgress, type GenerationFeedbackPhase } from './narrate'

export type GenerationFeedback = {
  phase: GenerationFeedbackPhase
  message: string
  percent?: number
  late: boolean
  active: boolean
  previewLabel: string
}

/** Cache the exact narration result, so all three surfaces consume one call per node/tick/locale. */
const cache = new WeakMap<object, { key: string; feedback: GenerationFeedback | null }>()

export function generationFeedback(node: GenerationCanvasNode, now: number, queued = false, queueAhead?: number): GenerationFeedback | null {
  const key = `${Math.floor(now / 1000)}:${queued}:${queueAhead}:${i18n.resolvedLanguage}`
  const identity = node
  const cached = cache.get(identity)
  if (cached?.key === key) return cached.feedback
  const feedback = deriveFeedback(node, now, queued, queueAhead)
  cache.set(identity, { key, feedback })
  return feedback
}

function deriveFeedback(node: GenerationCanvasNode, now: number, queued: boolean, queueAhead?: number): GenerationFeedback | null {
  const active = queued || node.status === 'queued' || node.status === 'running'
  const failed = !queued && node.status === 'error'
  if (!active && !failed) return null
  const progress = progressViewOf(node)
  const stage = queued ? 'queued' : isGenerationProgressStage(progress?.phase)
    ? progress.phase : node.status === 'queued' ? 'queued' : 'generating'
  const startedAt = node.runs?.[0]?.startedAt ?? progress?.updatedAt
  const elapsedMs = startedAt === undefined ? undefined : Math.max(0, now - startedAt)
  const late = active && stage !== 'queued' && (stage === 'still-generating' || Boolean(progress?.late))
  const phase = failed ? 'failed' : GENERATION_PHASE[stage]
  const percent = active && phase === 'generating' && typeof progress?.percent === 'number'
    && Number.isFinite(progress.percent) && progress.percent >= 0 && progress.percent <= 100
    ? progress.percent : undefined
  const context = progress?.narrationContext
  const step = context?.startedNodes
  const total = context?.totalNodes
  const previewLabel = Number.isInteger(step) && Number.isInteger(total) && step! > 0 && total! >= step!
    ? i18n.t('generationCommon.observability.progress.previewStep', { current: step, total })
    : i18n.t('generationCommon.observability.progress.preview')
  return {
    phase, active, percent, previewLabel,
    late,
    message: failed ? classifyGenerationError(node.error || '').reason
      : narrateProgress(late ? 'still-generating' : stage, { ...context, elapsedMs, ...(queueAhead === undefined || queueAhead === 0 ? {} : { queueAhead }) }),
  }
}
