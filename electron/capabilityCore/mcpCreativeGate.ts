import { desktopT } from '../desktopStrings'
import type { ElicitationClient } from './mcpElicitation'
import type { ResultLocale } from './mcpToolResults'
import { isAnchorCheckpointGate } from '../productionRun/anchorCheckpoint'

export async function elicitCreativeGateDecision(
  { supportsForm, booleanConfirm: elicitBooleanConfirm }: ElicitationClient,
  locale: () => ResultLocale,
  args: Record<string, unknown>,
  invokeForRequest: (method: string, params: Record<string, unknown>) => Promise<unknown>,
  signal?: AbortSignal,
): ReturnType<ElicitationClient['booleanConfirm']> {
  if (!supportsForm()) return { supported: false }
  if (args.decision !== 'approved' && args.decision !== 'rejected') throw new Error('Invalid production gate decision')
  const projectId = typeof args.projectId === 'string' ? args.projectId : ''
  const runId = typeof args.runId === 'string' ? args.runId : ''
  const gateId = typeof args.gateId === 'string' ? args.gateId : ''
  const projection = await invokeForRequest('production.get', { projectId, leaseHandle: args.leaseHandle, runId }) as Record<string, unknown>
  const gates = Array.isArray(projection.gates) ? projection.gates as Array<Record<string, unknown>> : []
  const gate = gates.find((candidate) => candidate.gateId === gateId && candidate.status === 'waiting')
  if (!gate) throw new Error(`Production gate is not waiting: ${gateId}`)
  const creative = gate.scope === 'stage'
    && (gateId.startsWith('gate-direction-') || gateId.startsWith('gate-sample-') || gateId.startsWith('gate-freeze-'))
  // 锚定妆照检查点与创意门同权（免费质量门，不授权预算）——判定用共享谓词。
  const isCheckpoint = typeof gate.scope === 'string' && isAnchorCheckpointGate({ gateId, scope: gate.scope })
  if (!creative && !isCheckpoint) throw new Error('This decision must be completed in Nomi')
  const isFreeze = gateId.startsWith('gate-freeze-')
  const approved = args.decision === 'approved'
  const choiceKey = typeof args.choiceKey === 'string' ? args.choiceKey : ''
  const candidates = Array.isArray(gate.directionCandidates) ? gate.directionCandidates as Array<Record<string, unknown>> : []
  const choice = candidates.find((candidate) => candidate.key === choiceKey)
  if (approved && gateId.startsWith('gate-direction-') && candidates.length > 0 && !choice) {
    throw new Error('Choose one of the current direction candidates before approval')
  }
  const title = typeof gate.title === 'string' && gate.title.trim() ? gate.title.trim() : gateId
  const summary = typeof gate.summary === 'string' ? gate.summary.trim() : ''
  const choiceText = typeof choice?.title === 'string' ? choice.title.trim() : choiceKey
  const language = locale()
  const decisionText = approved ? desktopT('creative.approve', {}, language) : desktopT('creative.reject', {}, language)
  const details = [title, choiceText ? `${desktopT('creative.choice', {}, language)}: ${choiceText}` : '', summary].filter(Boolean).join('\n')
  return elicitBooleanConfirm({
    message: `${decisionText}?\n${details}`,
    title: isCheckpoint
      ? desktopT('creative.checkpointTitle', {}, language)
      : isFreeze
        ? desktopT('creative.freezeTitle', {}, language)
        : desktopT('creative.title', {}, language),
    description: isCheckpoint
      ? desktopT('creative.checkpointDetail', {}, language)
      : isFreeze
        ? desktopT('creative.freezeDetail', {}, language)
        : desktopT('creative.detail', {}, language),
  }, signal)
}
