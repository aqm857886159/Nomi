// job.reconcile 单一收口（从 productionRunService 抽出，按职责拆分，同 productionRunControl.ts）。
// 覆盖三条人工核对路径：user_checked_abandon（兼容 submission_unknown 与 reconciling，原子释放 unsettled/reserved 预留）、
// not_found（仅 submission_unknown）与 found（仅 submission_unknown，切 reconciling 并触发后台查单）。

import { dispatchConsentOpen, dispatchConsentRenewalGateIds } from '../shared/productionDispatchConsent'
import { desktopT } from '../desktopStrings'
import { productionJobOpenAs } from '../shared/productionJobOpenAs'
import type { ProductionRunRepository } from './productionRunRepository'
import type { ProductionRun, RunCommand, RunCommandResult } from './productionRunTypes'

export function applyJobReconcile(
  repository: Pick<ProductionRunRepository, 'execute' | 'executeBatch' | 'readBudgetLedger'>,
  projectId: string,
  runId: string,
  current: ProductionRun,
  runCommand: RunCommand,
  onDriveReconciliation: (projectId: string, runId: string, jobId: string) => Promise<void> | void,
): RunCommandResult {
  const jobId = typeof runCommand.payload.jobId === 'string' ? runCommand.payload.jobId.trim() : ''
  const outcome = runCommand.payload.outcome
  const job = current.jobs.find((candidate) => candidate.jobId === jobId)
  if (!job) throw new Error('Production job is not awaiting reconciliation')
  if (outcome === 'user_checked_abandon') {
    // 「我去服务商后台核对过了，没有这一笔」：把那次结果未知或核对中的尝试记成「用户核对后放弃」，释放这一镜的占用
    // （job → needs_attention，画布重新可以生成），预留（含未落 unsettled 的 reserved 中间态）按用户核对过的事实原子释放。
    // 只认来自 Nomi 自己窗口的真人手势（productionRunIpc 盖章 + resendDecisionCovers）；不开拍——重新生成仍要在正常的付费确认卡上点。
    if (productionJobOpenAs(job.status) !== 'needs_reconcile') throw new Error('Production job is not awaiting reconciliation')
    if (runCommand.humanGesture !== true) throw new Error('A user gesture is required to release an unconfirmed submission')
    const { expectedRevision, ...baseCommand } = runCommand
    const abandonCommand: Omit<RunCommand, 'expectedRevision'> = {
      ...baseCommand,
      type: 'job.status',
      payload: {
        jobId,
        status: 'needs_attention',
        patch: { errorCode: 'user_checked_abandoned', errorMessage: `User checked the provider and abandoned this unconfirmed attempt at ${runCommand.issuedAt}` },
      },
    }
    const reservationId = `${runId}:${jobId}:${job.attempt}`
    const reservationStatus = repository.readBudgetLedger(projectId, runId).reservations[reservationId]?.status
    const hasActiveHold = reservationStatus === 'unsettled' || reservationStatus === 'reserved'
    const batch: Array<Omit<RunCommand, 'expectedRevision'>> = hasActiveHold
      ? [
          abandonCommand,
          {
            commandId: `${runCommand.commandId}:release`,
            type: 'budget.entry',
            payload: { entry: { billingEntryId: `${reservationId}:release-user-checked`, kind: 'release', reservationId, providerSafe: true, occurredAt: runCommand.issuedAt } },
            issuedAt: runCommand.issuedAt,
          },
        ]
      : [abandonCommand]
    const results = repository.executeBatch(projectId, runId, expectedRevision, batch)
    return { run: results[results.length - 1].run, events: results.flatMap((entry) => entry.events) }
  }
  if (job.status !== 'submission_unknown') throw new Error('Production job is not awaiting reconciliation')
  if (outcome === 'not_found') {
    return repository.execute(projectId, runId, {
      ...runCommand,
      type: 'job.status',
      payload: { jobId, status: 'needs_attention', patch: { errorCode: 'provider_task_not_found', errorMessage: '已核对供应商：没有找到原任务；Nomi 未自动重新提交' } },
    })
  }
  if (outcome !== 'found') throw new Error('Invalid production reconciliation outcome')
  if (!job.providerTaskId) throw new Error(desktopT('production.resume.noTaskId'))
  const result = repository.execute(projectId, runId, {
    ...runCommand,
    type: 'job.status',
    payload: { jobId, status: 'reconciling' },
  })
  void onDriveReconciliation(projectId, runId, jobId)
  return result
}

export function canResumeAfterReconcile(run: ProductionRun, job: ProductionRun['jobs'][number], now: string): boolean {
  if (job.status !== 'reconciling' || run.status !== 'needs_attention' || run.stageId !== job.stageId
    || run.stop?.reason !== 'restart_recovery' || run.stop.detail) return false
  if (run.jobs.some(other => other.jobId !== job.jobId &&
    ['submission_unknown', 'reconciling', 'needs_attention'].includes(other.status))) return false
  if (run.stages.some(stage => stage.status === 'needs_attention') || run.gates.some(gate => gate.status === 'waiting')) return false
  const pending = new Set(dispatchConsentRenewalGateIds(run))
  return run.gates.every(gate => !pending.has(gate.gateId) || dispatchConsentOpen(gate, now))
}
