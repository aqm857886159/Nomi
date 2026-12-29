import { isProductionRunRecord } from '../../../electron/shared/productionShotPhase'
import { actionsOfKind, decideProblem } from '../../../electron/shared/observability/errorTaxonomy'
import { failureActionsFor } from '../../../electron/shared/generationFailureCopy'
import { readGenerationFailureEvidence, truncateLine } from '../../../electron/shared/generationFailureDetect'
import { redactKernel } from '../../../electron/shared/redaction/redactKernel'
import { projectGenerationFailure, uiFailureLocale } from './classifyError'
import { narrateFailureText } from './narrate'

export type FailureRun = Readonly<{ id?: string; taskId?: string; productionRunId?: string }>

/** The three production pages read the same task provenance and retry decision. */
export function generationFailureActions(message: string, run?: FailureRun) {
  const evidence = readGenerationFailureEvidence({ message, locale: uiFailureLocale() })
  const decision = decideProblem(evidence)
  const report = projectGenerationFailure(decision)
  // 标题与上游同语时，决定里只剩短标题。详情仍取同一份证据的原话，不把本地 IPC 信封当回包。
  const reply = report.kind === 'unknown' && report.vendorSide
    ? { quote: redactKernel(evidence.providerMessage), raw: redactKernel(evidence.unknownParams?.code ?? '') }
    : null
  // 任务来源（有没有可再查的任务、是不是制作 Run）是输入事实；用哪一版动作 / 说明由共享判定处决定。
  const actions = failureActionsFor(decision, { taskId: run?.taskId, productionRunId: run?.productionRunId, isProductionRecord: isProductionRunRecord({ id: run?.id }) })
  return {
    ...report,
    ...(reply && (reply.quote || reply.raw) ? { providerReply: reply } : {}),
    reason: reply?.quote && 'text' in decision.reason ? truncateLine(reply.quote) : report.reason,
    hint: actions.hintKey ? narrateFailureText({ key: actions.hintKey }) : reply ? redactKernel(report.hint) : report.hint,
    primary: actions.primary,
    secondary: actions.secondary,
    unchangedResend: actions.unchangedResend,
    // 同一个动作按原因换一个更准的按钮字（i18n context）。
    actionContext: actionsOfKind(report.kind).actionContext,
  }
}
