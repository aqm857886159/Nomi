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
  const projection = await invokeForRequest('production.get', { projectId, runId }) as Record<string, unknown>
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
  const isEnglish = locale() === 'en'
  const decisionText = approved ? (isEnglish ? 'Approve and continue' : '批准并继续') : (isEnglish ? 'Reject and stop here' : '否决并停在这里')
  const details = [title, choiceText ? `${isEnglish ? 'Choice' : '选择'}: ${choiceText}` : '', summary].filter(Boolean).join('\n')
  return elicitBooleanConfirm({
    message: `${decisionText}?\n${details}`,
    title: isCheckpoint
      ? (isEnglish ? 'Confirm you reviewed the stills — start the shots' : '确认定妆照已过目、可以开拍')
      : isFreeze
        ? (isEnglish ? 'Confirm you have reviewed and frozen these cards' : '确认这些卡已过目并冻结')
        : (isEnglish ? 'Confirm this creative decision' : '确认这次创意决定'),
    description: isCheckpoint
      ? (isEnglish
          ? 'Approve = the look is right; the remaining shots generate within the budget you already confirmed (no new authorization). Reject = stay at the checkpoint; the stills are kept and can be regenerated. Review the stills in Nomi (or have the assistant show them) first.'
          : '批准 = 认可这批定妆照，剩余镜头在你确认卡上已批的预算内继续生成（不新增授权）；否决 = 停在检查点，定妆照保留、可重出形象后再来。请先在 Nomi 画布过目定妆照，或让助手展示给你看。')
      : isFreeze
        ? (isEnglish
            ? 'Freezing locks these character/scene cards as the identity baseline for every shot. Review them in Nomi first. Spending and export approvals still happen in Nomi.'
            : '冻结会把这些角色/场景卡锁成每个镜头的身份基准，请先在 Nomi 里过目。支出与导出仍必须在 Nomi 中确认。')
        : (isEnglish
            ? 'Only this reversible creative gate will be decided. Spending and export approvals remain in Nomi.'
            : '只会决定这道可逆创意门；支出与导出仍必须在 Nomi 中确认。'),
  }, signal)
}
