import { extractTextTaskOutput } from '../../../electron/shared/generationTextTaskResult'
import i18n from '../../i18n'
import { getAssistantModelPref, type AssistantModelPref } from '../ai/assistantModelPref'
import { getTextBrain } from '../api/promptLibraryApi'
import { runWorkbenchTextTaskStream } from '../api/taskApi'
import { rewriteTaskRequest } from '../creation/aiRewrite/rewritePrompt'
import { getSendCostUnit } from '../generationCanvas/spend/sendCostUnitStore'
import { readPricePreviewOnce } from '../generationCanvas/spend/useNodePricePreview'
import { printedSendCost, resolveQuoteVendorDisplayName } from '../generationCanvas/spend/useSendCost'
import { isProjectExecutionContextCurrent, type ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { buildTranslatePrompt, cleanTranslationOutput } from './promptTranslate'

export type TranslationReason = 'project' | 'model' | 'price' | 'changed' | 'failed' | 'uncertain'
type Failure = { reason: TranslationReason }
export type TranslationOffer = {
  model: string
  price: () => string
  confirm(onDispatch: () => void): Promise<{ word: string } | Failure>
}

/** Only a deliberate preview loads the model and canvas price readers. No send until confirm. */
export async function prepareTranslation(
  source: string, selected: NonNullable<AssistantModelPref>, project: ProjectExecutionContext, signal: AbortSignal,
): Promise<TranslationOffer | Failure> {
  const { vendorKey, modelKey } = selected
  const current = () => {
    const pref = getAssistantModelPref()
    return !signal.aborted && isProjectExecutionContextCurrent(project)
      && pref?.vendorKey === vendorKey && pref.modelKey === modelKey
  }
  const prompt = buildTranslatePrompt(source, 'zh-to-en', 0)
  const request = rewriteTaskRequest(prompt, { vendor: vendorKey, modelKey })
  type Preview = Pick<TranslationOffer, 'model' | 'price'> & { snapshot: string }
  const preview = async (): Promise<Preview | Failure> => {
    if (!current()) return { reason: 'changed' }
    const brain = await getTextBrain({ strict: true }).catch(() => null)
    if (!brain) return { reason: 'model' }
    if (!current() || brain.vendor !== vendorKey || brain.modelKey !== modelKey) return { reason: 'changed' }
    const quote = await readPricePreviewOnce({ vendorKey, request })
    if (!current()) return { reason: 'changed' }
    const unit = getSendCostUnit()
    const formatQuote = () => printedSendCost({ vendorKey, quote, pending: false }, { idle: true },
      i18n.t.bind(i18n), i18n.language, unit)
    const printed = formatQuote()
    if (!printed?.price || !printed.text) return { reason: 'price' }
    const vendor = resolveQuoteVendorDisplayName(vendorKey, printed.price.vendorName) || vendorKey
    // A rough token estimate stays display-only. Compare the unrounded rate too, never bill from it.
    return {
      model: vendor + ' / ' + modelKey,
      price: () => formatQuote()?.text ?? printed.text,
      snapshot: JSON.stringify([printed.unit, printed.price]),
    }
  }

  const offer = await preview()
  if ('reason' in offer) return offer
  return {
    model: offer.model,
    price: offer.price,
    async confirm(onDispatch) {
      const next = await preview()
      if ('reason' in next) return next
      // Both price reads and dispatch use the same request. A locale switch only changes display text.
      if (!current() || offer.snapshot !== next.snapshot) return { reason: 'changed' }

      // runWorkbenchTextTaskStream starts IPC before observing cancellation. No await after the guard.
      onDispatch()
      const result = await runWorkbenchTextTaskStream(vendorKey, request, project.binding.projectId, { signal })
      if (!current() || result?.status !== 'succeeded') return { reason: 'uncertain' }
      if ('finishReason' in result && result.finishReason === 'length') return { reason: 'failed' }
      return { word: cleanTranslationOutput(extractTextTaskOutput(result.raw)) }
    },
  }
}
