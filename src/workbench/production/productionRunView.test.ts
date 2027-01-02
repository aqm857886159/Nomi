import { describe, expect, it } from 'vitest'

import type { ProductionRun, ProductionRunStatus } from '../../../electron/shared/contracts/productionRunTypes'
import { MISSING_TASK_ID_MESSAGE, RETRIEVAL_UNAVAILABLE_MESSAGE, tagNomiError } from '../../../electron/shared/nomiErrorCodes'
import type { TaskCenterGroup } from '../taskCenter/taskCenterProjection'
import { buildProductionRunView, isProductionRunTask, productionRunStatusGroup, type ProductionRunTone } from './productionRunView'
import { transitionRun } from '../../../electron/productionRun/productionRunState'
import { applyProductionCommand } from '../../../electron/productionRun/productionRunReducer'

/** 每一组允许的色调：状态签说「进行中」，颜色就不能是「等你确认」的琥珀色（排队组不会出现制作卡）。 */
const VIEW_TONES_BY_GROUP: Readonly<Record<Exclude<TaskCenterGroup, 'queued'>, readonly ProductionRunTone[]>> = {
  running: ['working'],
  attention: ['attention', 'danger', 'neutral'],
  done: ['success', 'neutral'],
}

const now = Date.parse('2026-08-08T08:10:00.000Z')

function run(patch: Partial<ProductionRun> = {}): ProductionRun {
  return {
    schemaVersion: 1,
    runId: 'run-1',
    projectId: 'project-1',
    revision: 1,
    status: 'running',
    stageId: 'production',
    playbook: { name: 'brand.promo', version: '1.0.0' },
    origin: { host: 'codex' },
    policy: {
      trustedHosts: ['codex'],
      allowedProviders: ['tapcanvas'],
      allowedModels: ['seedance'],
      maxSpend: 20,
      maxAttemptsPerJob: 2,
      minimizeUploads: true,
    },
    budget: { currency: 'CNY', authorized: 20, reserved: 5, actual: 3, unsettled: 0, unknownInFlight: 0 },
    planVersion: 1,
    snapshotCursor: 2,
    stages: [{ stageId: 'production', title: 'Production', status: 'running', order: 1 }],
    gates: [],
    jobs: [{
      jobId: 'job-1',
      stageId: 'production',
      status: 'polling',
      attempt: 1,
      provider: 'tapcanvas',
      model: 'seedance',
      idempotencyKey: 'run-1:job-1:1',
      progressPercent: 42,
      lastVendorStateChangeAt: '2026-08-08T08:09:30.000Z',
      createdAt: '2026-08-08T08:00:00.000Z',
      updatedAt: '2026-08-08T08:09:30.000Z',
    }],
    artifacts: [],
    createdAt: '2026-08-08T08:00:00.000Z',
    updatedAt: '2026-08-08T08:09:30.000Z',
    ...patch,
  }
}

describe('production run view', () => {
  it('shows real progress when known and omits it when unknown', () => {
    expect(buildProductionRunView(run(), now)).toMatchObject({
      tone: 'working',
      titleKey: 'generationCommon.production.status.running',
      percent: 42,
      primaryAction: 'open-stage',
    })
    const unknown = run({ jobs: [{ ...run().jobs[0], progressPercent: undefined }] })
    expect(buildProductionRunView(unknown, now).percent).toBeUndefined()
  })

  it('A4 情境控制行：running→暂停+取消；paused→继续为主动作+取消；draft/completed→无', () => {
    expect(buildProductionRunView(run(), now).controls).toEqual(['pause', 'cancel'])
    expect(buildProductionRunView(run({ status: 'paused' }), now)).toMatchObject({
      tone: 'attention',
      titleKey: 'generationCommon.production.status.paused',
      primaryAction: 'resume-run',
      controls: ['cancel'],
    })
    expect(buildProductionRunView(run({ status: 'pausing' }), now)).toMatchObject({
      titleKey: 'generationCommon.production.status.pausing',
      primaryAction: null,
      controls: ['cancel'],
    })
    // draft 但阶段还在（历史 run）：没有可暂停的东西，也不催用户取消。
    expect(buildProductionRunView(run({ status: 'draft', jobs: [] }), now).controls).toEqual([])
    expect(buildProductionRunView(run({ status: 'completed', jobs: [] }), now).controls).toEqual([])
    // 参考卡提交前被删除停批：所有 needs_attention / anchor_detached 分支（含待审返工门、待取回、默认进入舞台）
    // 都必须保留原有主动作并暴露「取消」以匹配文案承诺，且 needs_attention → cancelled 合法。
    const anchorDetached = run({ status: 'needs_attention', stop: { reason: 'anchor_detached', at: '2026-08-08T08:09:30.000Z' } })
    expect(buildProductionRunView(anchorDetached, now)).toMatchObject({
      group: 'attention',
      tone: 'danger',
      primaryAction: 'open-stage',
      controls: ['cancel'],
    })
    expect(() => transitionRun(anchorDetached, 'cancelled', anchorDetached.updatedAt)).not.toThrow()
    const anchorDetachedWithPendingReworkGate = run({
      status: 'needs_attention',
      stop: { reason: 'anchor_detached', at: '2026-08-08T08:09:30.000Z' },
      gates: [{
        gateId: 'gate-rework-anchor-1',
        scope: 'budget_envelope',
        status: 'waiting',
        planHash: 'plan-rework',
        jobIds: ['job-2'],
        title: 'Confirm generation spend',
        summary: 'Approve rework',
        createdAt: '2026-08-08T08:09:00.000Z',
        expiresAt: '2026-08-08T08:19:00.000Z',
      }],
    })
    expect(buildProductionRunView(anchorDetachedWithPendingReworkGate, now)).toMatchObject({
      group: 'attention',
      primaryAction: 'open-gate',
      targetId: 'gate-rework-anchor-1',
      controls: ['cancel'],
    })
    const anchorDetachedWithUnretrieved = run({
      status: 'needs_attention',
      stop: { reason: 'anchor_detached', at: '2026-08-08T08:09:30.000Z' },
      jobs: [{
        ...run().jobs[0],
        jobId: 'job-anchor-1',
        status: 'needs_attention',
        providerTaskId: 'task-anchor-1',
        errorCode: 'output_retrieval_failed',
        errorMessage: 'NOMI_ERR::retrieval-query:: failed',
      }],
    })
    expect(buildProductionRunView(anchorDetachedWithUnretrieved, now)).toMatchObject({
      group: 'attention',
      primaryAction: 'retry-retrieval',
      targetId: 'job-anchor-1',
      controls: ['cancel'],
    })
    expect(buildProductionRunView(run({ status: 'needs_attention', stop: { reason: 'failed', at: '2026-08-08T08:09:30.000Z' } }), now).controls).toEqual([])
  })

  // 2026-10-07：暂停中任务卡只给「取消制作」，状态机却不认 pausing → cancelled，点了只回一句英文报错。
  // 卡上摆出来的每一个控制，在那个状态下都必须是状态机认的那一步（穷举 Run 状态：新加一个状态不表态，类型检查就红）。
  it('every control the card offers is a step the run state machine accepts from that status', () => {
    const statuses: Record<ProductionRunStatus, true> = {
      draft: true, awaiting_direction: true, awaiting_script_review: true, awaiting_storyboard_review: true, awaiting_contract: true,
      ready: true, running: true, pausing: true, paused: true, needs_attention: true, awaiting_rough_cut_review: true,
      awaiting_export: true, exporting: true, completed: true, cancelled: true,
    }
    const target = { pause: 'pausing', cancel: 'cancelled' } as const
    for (const status of Object.keys(statuses) as ProductionRunStatus[]) {
      for (const fixture of [run({ status }), run({ status, jobs: [], stages: [], gates: [] })]) {
        for (const control of buildProductionRunView(fixture, now).controls) {
          expect(() => transitionRun(fixture, target[control], fixture.updatedAt), `${status} offers ${control}`).not.toThrow()
        }
      }
    }
  })

  // 2026-08-18 的坑：未实现的 playbook 曾静默建出 draft + 空 stages/gates 的坏 Run。它不会自己往前走，
  // 卡片却挂着「查看当前阶段」——点了只切到一张空画布，还说「确认制作摘要后才会开始」（没有摘要可确认），
  // 且不给取消。现在必须是诚实终态：说清楚推不动 + 只留取消这一个出口。
  it('gives a stalled draft an honest dead-end and the cancel exit instead of a button that goes nowhere', () => {
    const view = buildProductionRunView(run({ status: 'draft', jobs: [], stages: [], gates: [] }), now)

    expect(view).toMatchObject({
      tone: 'danger',
      titleKey: 'generationCommon.production.status.stalledDraft',
      descriptionKey: 'generationCommon.production.description.stalledDraft',
      primaryAction: null,
      controls: ['cancel'],
    })
  })

  it('presents legacy terminal Runs as fully complete even if old stage bookkeeping was partial', () => {
    const view = buildProductionRunView(run({
      status: 'completed',
      jobs: [],
      stages: [
        { stageId: 'direction', title: 'Direction', status: 'awaiting_gate', order: 1 },
        { stageId: 'export', title: 'Export', status: 'completed', order: 2 },
      ],
    }), now)

    expect(view.details).toMatchObject({ completedStages: 2, totalStages: 2 })
    expect(view.details.stages.every((stage) => stage.status === 'completed')).toBe(true)
  })

  it('routes the script-first review pause to the script draft instead of pretending production is running', () => {
    const value = run({
      status: 'awaiting_script_review',
      jobs: [],
      artifacts: [{
        artifactId: 'script-v1',
        stageId: 'script',
        kind: 'script',
        status: 'candidate',
        version: 1,
        reviewStatus: 'waiting',
        projectRelativePath: '.nomi/runs/run-1/script-v1.json',
        createdAt: '2026-08-08T08:09:00.000Z',
      }],
    })

    expect(buildProductionRunView(value, now)).toMatchObject({
      tone: 'attention',
      titleKey: 'generationCommon.production.status.scriptReady',
      descriptionKey: 'generationCommon.production.description.scriptReady',
      primaryAction: 'review-script',
      targetId: 'script-v1',
    })
  })

  it('prioritizes a pending contextual gate with one approval action', () => {
    const value = run({
      status: 'awaiting_contract',
      gates: [{
        gateId: 'gate-1',
        scope: 'budget_envelope',
        status: 'waiting',
        planHash: 'plan-1',
        jobIds: ['job-1'],
        title: 'Production contract',
        summary: '5 shots',
        createdAt: '2026-08-08T08:00:00.000Z',
        expiresAt: '2026-08-08T09:00:00.000Z',
      }],
    })
    expect(buildProductionRunView(value, now)).toMatchObject({
      tone: 'attention',
      titleKey: 'generationCommon.production.status.approvalRequired',
      primaryAction: 'open-gate',
      targetId: 'gate-1',
    })
  })

  it('N3 门类分文案：方向/样片门不再说「支出边界」，各说各的一句话', () => {
    const gate = (gateId: string, scope: 'stage' | 'job_set' | 'budget_envelope' | 'export') => ({
      gateId, scope, status: 'waiting' as const, planHash: 'p', jobIds: [],
      title: 'gate', summary: 'summary',
      createdAt: '2026-08-08T08:00:00.000Z', expiresAt: '2026-08-08T09:00:00.000Z',
    })
    const direction = buildProductionRunView(run({ status: 'awaiting_direction', gates: [gate('gate-direction-v1', 'stage')] }), now)
    expect(direction).toMatchObject({
      titleKey: 'generationCommon.production.status.directionGate',
      descriptionKey: 'generationCommon.production.description.directionGate',
      gateKind: 'direction',
      decisionHome: 'origin', // fixture origin=codex → 门首选发起端，Nomi 只指路兜底
    })
    const sample = buildProductionRunView(run({ status: 'running', gates: [gate('gate-sample-v1', 'stage')] }), now)
    expect(sample).toMatchObject({ titleKey: 'generationCommon.production.status.sampleGate', gateKind: 'sample' })
    const contract = buildProductionRunView(run({ status: 'awaiting_contract', gates: [gate('gate-contract-v1', 'budget_envelope')] }), now)
    expect(contract).toMatchObject({ titleKey: 'generationCommon.production.status.approvalRequired', gateKind: 'contract', decisionHome: 'nomi' })
    const shot = buildProductionRunView(run({
      status: 'running',
      jobs: [{ ...run().jobs[0], nodeId: 'shot-1' }],
      gates: [{ ...gate('gate-shot-v1-job', 'job_set'), jobIds: ['job-1'] }],
    }), now)
    expect(shot).toMatchObject({
      titleKey: 'generationCommon.production.status.shotGate',
      descriptionKey: 'generationCommon.production.description.shotGate',
      gateKind: 'shot',
      decisionHome: 'nomi',
      gateJob: { index: 1, nodeId: 'shot-1', provider: 'tapcanvas', model: 'seedance' },
    })
    // origin=nomi（用户自主发起，没有 CLI 可用）→ 门在 Nomi 是主路径
    const own = buildProductionRunView(run({ status: 'awaiting_direction', origin: { host: 'nomi' }, gates: [gate('gate-direction-v1', 'stage')] }), now)
    expect(own.decisionHome).toBe('nomi')
  })

  it('requires rough-cut review before exposing the waiting export gate', () => {
    const exportGate = {
      gateId: 'gate-export-v1',
      scope: 'export' as const,
      status: 'waiting' as const,
      planHash: 'export-plan',
      jobIds: [],
      title: 'Export',
      summary: 'Review first',
      createdAt: '2026-08-08T08:00:00.000Z',
      expiresAt: '2026-08-08T09:00:00.000Z',
    }
    expect(buildProductionRunView(run({ status: 'awaiting_rough_cut_review', gates: [exportGate] }), now)).toMatchObject({
      titleKey: 'generationCommon.production.status.roughCutReady',
      primaryAction: 'review-rough-cut',
    })
    expect(buildProductionRunView(run({ status: 'awaiting_export', gates: [exportGate] }), now)).toMatchObject({
      titleKey: 'generationCommon.production.status.exportReady',
      primaryAction: 'open-gate',
      targetId: 'gate-export-v1',
    })
  })

  it('shows a durable contract refusal and states that no spend occurred', () => {
    const value = run({
      status: 'awaiting_contract',
      budget: { currency: 'CNY', authorized: 0, reserved: 0, actual: 0, unsettled: 0, unknownInFlight: 0 },
      gates: [{
        gateId: 'gate-contract-v1', scope: 'budget_envelope', status: 'rejected', planHash: 'plan-1', jobIds: ['job-1'],
        title: 'Production contract', summary: '5 shots', createdAt: '2026-08-08T08:00:00.000Z', expiresAt: '2026-08-08T09:00:00.000Z', decidedAt: '2026-08-08T08:05:00.000Z',
      }],
    })
    expect(buildProductionRunView(value, now)).toMatchObject({
      tone: 'neutral',
      titleKey: 'generationCommon.production.status.contractDeclined',
      descriptionKey: 'generationCommon.production.description.contractDeclined',
      primaryAction: null,
    })
  })

  it('says the provider gave no job ID when the job records that', () => {
    const value = run({ jobs: [{ ...run().jobs[0], status: 'submission_unknown', progressPercent: undefined,
      errorMessage: tagNomiError('submission-unknown', MISSING_TASK_ID_MESSAGE) }] })

    expect(buildProductionRunView(value, now).titleKey).toBe('generationCommon.observability.error.submissionUnknown.reason_noTaskId')
  })

  it('stops on submission_unknown and never suggests retry', () => {
    const value = run({ jobs: [{ ...run().jobs[0], status: 'submission_unknown', progressPercent: undefined }] })
    expect(buildProductionRunView(value, now)).toMatchObject({
      tone: 'danger',
      titleKey: 'generationCommon.production.status.submissionUnknown',
      // 没有任务号：Nomi 没法核对，用户确认可能再扣费后可再发一次；并给出时间 / 模型 / 服务商供比对。
      primaryAction: 'release-unknown',
      targetId: 'job-1',
      unknownJob: { provider: value.jobs[0].provider, model: value.jobs[0].model, at: value.jobs[0].updatedAt },
    })
    expect(JSON.stringify(buildProductionRunView(value, now))).not.toContain('retry')
    // 有任务号：仍走原来的对账（找到 / 没找到）。
    const withTask = run({ jobs: [{ ...run().jobs[0], status: 'submission_unknown', providerTaskId: 'task-9', progressPercent: undefined }] })
    expect(buildProductionRunView(withTask, now).primaryAction).toBe('reconcile')
    // 核对中（reconciling）与结果未知走同一份 needs_reconcile 判定；
    // reconciling 已进入对账阶段，任务中心提供放行重发（或删卡后提供「放弃记录」），且不伪装成正常进行中。
    const reconcilingWithTask = run({ jobs: [{ ...run().jobs[0], status: 'reconciling', providerTaskId: 'task-9', submissionUnknownAt: '2026-08-08T08:02:00.000Z', progressPercent: undefined }] })
    expect(buildProductionRunView(reconcilingWithTask, now)).toMatchObject({
      group: 'attention',
      tone: 'danger',
      titleKey: 'generationCommon.production.status.submissionUnknown',
      primaryAction: 'release-unknown',
      targetId: 'job-1',
      unknownJob: { at: '2026-08-08T08:02:00.000Z' },
    })
    const reconcilingNoTask = run({ jobs: [{ ...run().jobs[0], status: 'reconciling', progressPercent: undefined }] })
    expect(buildProductionRunView(reconcilingNoTask, now)).toMatchObject({
      group: 'attention',
      tone: 'danger',
      titleKey: 'generationCommon.production.status.submissionUnknown',
      primaryAction: 'release-unknown',
      targetId: 'job-1',
    })
    // 画布节点已删除时，不显示「再发一次」，而是诚实给出「放弃记录」及说明不会发起新请求。
    expect(buildProductionRunView(value, now, { targetNodeMissing: true })).toMatchObject({
      group: 'attention',
      tone: 'danger',
      titleKey: 'generationCommon.production.status.submissionUnknown',
      descriptionKey: 'generationCommon.production.description.submissionUnknownNodeDeleted',
      primaryAction: 'abandon-unknown',
      targetId: 'job-1',
    })
    expect(buildProductionRunView(reconcilingWithTask, now, { targetNodeMissing: true })).toMatchObject({
      primaryAction: 'abandon-unknown',
      descriptionKey: 'generationCommon.production.description.submissionUnknownNodeDeleted',
    })
    // 经真实 plan.detach-shot-nodes reducer 删除画布节点后（清除 nodeId 并记 canvasDetached: true），
    // 不依赖外部传 targetNodeMissing 也能直接投影成「放弃记录」，且保留原提交时间（不被删除时间覆盖）。
    const detachCandidate = {
      candidateId: 'shot-1', revision: 1, moduleId: 'generation.single-shot', providerId: 'tapcanvas',
      modelId: 'seedance', mode: 'text-to-image', prompt: 'p', parameters: {}, references: [],
    }
    const multiShotWithNode = run({
      generationPlan: {
        operationId: 'run-1',
        state: 'submitted' as const,
        updatedAt: '2026-08-08T08:01:00.000Z',
        candidate: detachCandidate,
        shots: [{ shotId: 'shot-1', candidate: detachCandidate, nodeId: 'node-shot-1', updatedAt: '2026-08-08T08:01:00.000Z' }],
      },
      jobs: [{ ...run().jobs[0], stageId: 'generate', status: 'submission_unknown', nodeId: 'node-shot-1', metadata: { shotId: 'shot-1' }, updatedAt: '2026-08-08T08:05:00.000Z', progressPercent: undefined }],
    })
    const detachedMulti = applyProductionCommand(multiShotWithNode, {
      commandId: 'detach-multi-1', expectedRevision: 1, type: 'plan.detach-shot-nodes',
      payload: { nodeIds: ['node-shot-1'] }, issuedAt: '2026-08-08T08:09:00.000Z',
    }, '2026-08-08T08:09:00.000Z').run
    expect(buildProductionRunView(detachedMulti, now)).toMatchObject({
      primaryAction: 'abandon-unknown',
      descriptionKey: 'generationCommon.production.description.submissionUnknownNodeDeleted',
      unknownJob: { at: '2026-08-08T08:05:00.000Z' },
    })
    const singleShotWithNode = run({
      generationPlan: {
        operationId: 'run-1',
        state: 'submitted' as const,
        nodeId: 'node-single-1',
        updatedAt: '2026-08-08T08:01:00.000Z',
        candidate: detachCandidate,
      },
      jobs: [{ ...run().jobs[0], stageId: 'generate', status: 'reconciling', nodeId: 'node-single-1', submissionUnknownAt: '2026-08-08T08:05:00.000Z', updatedAt: '2026-08-08T08:06:00.000Z', progressPercent: undefined }],
    })
    const detachedSingle = applyProductionCommand(singleShotWithNode, {
      commandId: 'detach-single-1', expectedRevision: 1, type: 'plan.detach-shot-nodes',
      payload: { nodeIds: ['node-single-1'] }, issuedAt: '2026-08-08T08:09:00.000Z',
    }, '2026-08-08T08:09:00.000Z').run
    expect(buildProductionRunView(detachedSingle, now)).toMatchObject({
      primaryAction: 'abandon-unknown',
      descriptionKey: 'generationCommon.production.description.submissionUnknownNodeDeleted',
      unknownJob: { at: '2026-08-08T08:05:00.000Z' },
    })
  })

  it('explains stale provider state without inventing failure or ETA', () => {
    const value = run({
      jobs: [{ ...run().jobs[0], progressPercent: undefined, lastVendorStateChangeAt: '2026-08-08T08:00:00.000Z' }],
    })
    const view = buildProductionRunView(value, now, { staleAfterMs: 60_000 })
    // 2026-09-25 用户截图：状态签「等待确认」+ 标题「供应商长时间没有返回新状态」互相打架。
    // 供应商慢时 Nomi 仍在查询、用户不用做任何事 → 进行中，不是「等你」。
    expect(view).toMatchObject({
      group: 'running',
      tone: 'working',
      titleKey: 'generationCommon.production.status.providerStale',
      primaryAction: 'open-stage',
    })
    expect(view.percent).toBeUndefined()
  })

  it('每一个分支的分组与色调都是允许的搭配（状态签 = 分组名，颜色不许说另一件事）', () => {
    const statuses: ProductionRunStatus[] = ['draft', 'awaiting_direction', 'awaiting_script_review', 'awaiting_storyboard_review',
      'awaiting_contract', 'ready', 'running', 'pausing', 'paused', 'needs_attention', 'awaiting_rough_cut_review',
      'awaiting_export', 'exporting', 'completed', 'cancelled']
    const job = run().jobs[0]
    const variants: ProductionRun[] = [
      ...statuses.map((status) => run({ status })),
      run({ jobs: [{ ...job, status: 'submission_unknown' }] }),
      run({ jobs: [{ ...job, lastVendorStateChangeAt: '2026-08-08T07:00:00.000Z' }] }),
      run({ jobs: [{ ...job, status: 'needs_attention' }] }),
      run({ status: 'draft', stages: [], gates: [], jobs: [] }),
      run({ gates: [{ gateId: 'gate-direction-1', scope: 'stage', status: 'waiting', title: 'Direction', summary: '', jobIds: [], createdAt: '2026-08-08T08:00:00.000Z' }] as never }),
    ]
    for (const value of variants) {
      const view = buildProductionRunView(value, now)
      expect(view.group, `${value.status} → ${view.titleKey}`).not.toBe('queued')
      expect(VIEW_TONES_BY_GROUP[view.group as Exclude<TaskCenterGroup, 'queued'>], `${value.status} → ${view.titleKey}`).toContain(view.tone)
    }
    for (const status of statuses) expect(productionRunStatusGroup(status)).not.toBe('queued')
  })

  it('只差取回：问不了时说真实原因，其余照旧；主动作都是重新取回', () => {
    const job = { ...run().jobs[0], status: 'needs_attention' as const, providerTaskId: 'task-1', errorCode: 'output_retrieval_failed' }
    expect(buildProductionRunView(run({ jobs: [{ ...job, errorMessage: RETRIEVAL_UNAVAILABLE_MESSAGE }] }), now)).toMatchObject({
      titleKey: 'generationCommon.recoverable.unavailableTitle',
      descriptionKey: 'generationCommon.recoverable.unavailableDescription',
      primaryAction: 'retry-retrieval',
    })
    expect(buildProductionRunView(run({ jobs: [{ ...job, errorMessage: 'NOMI_ERR::retrieval-query:: x' }] }), now)).toMatchObject({
      titleKey: 'generationCommon.production.status.outputRetrievalFailed',
      descriptionKey: 'generationCommon.production.description.outputRetrievalFailed',
      primaryAction: 'retry-retrieval',
    })
  })

  it('unretrieved 只看每镜最新尝试，且不抢占 completed / cancelled / awaiting_rough_cut_review / awaiting_export', () => {
    const candidate = {
      candidateId: 's1', revision: 1, moduleId: 'generation.single-shot', providerId: 'tapcanvas',
      modelId: 'seedance', mode: 'text-to-video', prompt: 'p', parameters: {}, references: [],
    }
    const supersededUnretrieved = {
      ...run().jobs[0], jobId: 'job-1', stageId: 'generate', attempt: 1, status: 'needs_attention' as const,
      providerTaskId: 'task-1', errorCode: 'output_retrieval_failed', metadata: { shotId: 's1' },
      createdAt: '2026-08-08T08:00:00.000Z', updatedAt: '2026-08-08T08:01:00.000Z',
    }
    const newerAdopted = {
      ...run().jobs[0], jobId: 'job-2', stageId: 'generate', attempt: 2, status: 'adopted' as const,
      providerTaskId: 'task-2', metadata: { shotId: 's1' },
      createdAt: '2026-08-08T08:02:00.000Z', updatedAt: '2026-08-08T08:03:00.000Z',
    }
    const plan = {
      operationId: 'run-1', state: 'submitted' as const, candidate,
      shots: [{ shotId: 's1', candidate, updatedAt: '2026-08-08T08:00:00.000Z' }],
      updatedAt: '2026-08-08T08:00:00.000Z',
    }
    expect(buildProductionRunView(run({ generationPlan: plan, jobs: [supersededUnretrieved, newerAdopted] }), now).primaryAction)
      .not.toBe('retry-retrieval')

    for (const [status, expectedAction] of [
      ['completed', null],
      ['cancelled', null],
      ['awaiting_rough_cut_review', 'review-rough-cut'],
      ['awaiting_export', 'open-export'],
    ] as const) {
      const view = buildProductionRunView(run({ status, generationPlan: plan, jobs: [supersededUnretrieved] }), now)
      expect(view.primaryAction, status).toBe(expectedAction)
    }
  })

  it('已取消的 Run 不再报「Nomi 正在继续制作」', () => {
    expect(buildProductionRunView(run({ status: 'cancelled' }), now)).toMatchObject({
      group: 'done', titleKey: 'generationCommon.production.status.cancelled', primaryAction: null,
    })
  })

  it('流程身份不上屏：卡上的流程名是翻译键，不是 playbook.name', () => {
    expect(buildProductionRunView(run({ playbook: { name: 'generation.single-shot', version: '1.0.0' } }), now).playbookLabelKey)
      .toBe('generationCommon.production.playbook.shotGeneration')
    expect(buildProductionRunView(run({ playbook: { name: 'someone.else', version: '1.0.0' } }), now).playbookLabelKey)
      .toBe('generationCommon.production.playbook.unknown')
  })

  it('Agent 没出价的草稿、丢掉的计划不是任务；摆出报价卡 / 已封存 / 已提交 / 老 Run 才是', () => {
    expect(isProductionRunTask({ generationPlan: { state: 'draft', cardHidden: true } })).toBe(false)
    expect(isProductionRunTask({ generationPlan: { state: 'cancelled' } })).toBe(false)
    expect(isProductionRunTask({ generationPlan: { state: 'draft' } })).toBe(true)
    expect(isProductionRunTask({ generationPlan: { state: 'sealed' } })).toBe(true)
    expect(isProductionRunTask({ generationPlan: { state: 'submitted', cardHidden: true } })).toBe(true)
    expect(isProductionRunTask({})).toBe(true)
  })

  it('selects only the latest safe artifact preview', () => {
    const value = run({
      artifacts: [
        { artifactId: 'safe-old', stageId: 'production', kind: 'image', status: 'ready', thumbnailRelativePath: 'assets/old.png', createdAt: '2026-08-08T08:01:00.000Z' },
        { artifactId: 'unsafe-new', stageId: 'production', kind: 'image', status: 'ready', thumbnailRelativePath: '/Users/private/new.png', createdAt: '2026-08-08T08:03:00.000Z' },
        { artifactId: 'safe-new', stageId: 'production', kind: 'video', status: 'ready', thumbnailRelativePath: 'assets/new.jpg', createdAt: '2026-08-08T08:02:00.000Z' },
      ],
    })
    expect(buildProductionRunView(value, now).preview).toEqual({
      artifactId: 'safe-new',
      kind: 'video',
      thumbnailRelativePath: 'assets/new.jpg',
    })
  })

  it('projects a playable video path and auditable stage, skill, and update details', () => {
    const value = run({
      updatedAt: '2026-08-08T08:09:30.000Z',
      stages: [
        { stageId: 'script', title: 'Script', status: 'completed', order: 1 },
        { stageId: 'generate', title: 'Generate', status: 'running', order: 2 },
      ],
      gates: [{
        gateId: 'gate-contract', scope: 'budget_envelope', status: 'approved', planHash: 'plan-1', jobIds: ['job-1'],
        title: 'Production contract', summary: 'One shot', createdAt: '2026-08-08T08:00:00.000Z', expiresAt: '2026-08-08T09:00:00.000Z',
        contract: { specs: {}, claims: [], evidence: [], skills: [{ name: 'director', version: '2.1.0' }] },
      }],
      artifacts: [{
        artifactId: 'video-1', stageId: 'generate', kind: 'video', status: 'ready',
        projectRelativePath: 'assets/generated/shot.mp4', createdAt: '2026-08-08T08:08:00.000Z',
      }],
    })

    expect(buildProductionRunView(value, now)).toMatchObject({
      preview: {
        artifactId: 'video-1',
        kind: 'video',
        projectRelativePath: 'assets/generated/shot.mp4',
      },
      details: {
        updatedAt: '2026-08-08T08:09:30.000Z',
        stages: [
          { stageId: 'script', title: 'Script', status: 'completed' },
          { stageId: 'generate', title: 'Generate', status: 'running' },
        ],
        skills: [{ name: 'director', version: '2.1.0' }],
      },
    })
  })

  it('does not inflate completedStages when the QA stage was skipped or all shots were unverified', () => {
    const baseStages: ProductionRun['stages'] = [
      { stageId: 'brief', title: 'Brief', status: 'completed', order: 1 },
      { stageId: 'direction', title: 'Direction', status: 'completed', order: 2 },
      { stageId: 'script', title: 'Script', status: 'completed', order: 3 },
      { stageId: 'storyboard', title: 'Storyboard', status: 'completed', order: 4 },
      { stageId: 'build', title: 'Canvas', status: 'awaiting_gate', order: 5 },
      { stageId: 'generate', title: 'Generate', status: 'completed', order: 6 },
      {
        stageId: 'qa',
        title: 'Review',
        status: 'completed',
        order: 7,
        qaReport: {
          total: 1,
          passedCount: 0,
          flaggedCount: 0,
          unverifiedCount: 1,
          unverifiedReasons: ['invalid_verdict_json'],
        },
      },
      { stageId: 'assemble', title: 'Rough cut', status: 'completed', order: 8 },
      { stageId: 'export', title: 'Export', status: 'awaiting_gate', order: 9 },
    ]

    const allUnverifiedView = buildProductionRunView(
      run({ status: 'awaiting_rough_cut_review', jobs: [], stages: baseStages }),
      now,
    )
    expect(allUnverifiedView.details).toMatchObject({ completedStages: 6, totalStages: 9 })

    const skippedStages = baseStages.map((s) =>
      s.stageId === 'qa'
        ? { ...s, qaReport: { total: 0, passedCount: 0, flaggedCount: 0, unverifiedCount: 0, skipped: true } }
        : s,
    )
    const skippedView = buildProductionRunView(
      run({ status: 'awaiting_rough_cut_review', jobs: [], stages: skippedStages }),
      now,
    )
    expect(skippedView.details).toMatchObject({ completedStages: 6, totalStages: 9 })

    const partialStages = baseStages.map((s) =>
      s.stageId === 'qa'
        ? {
            ...s,
            qaReport: {
              total: 12,
              passedCount: 7,
              flaggedCount: 0,
              unverifiedCount: 5,
              unverifiedReasons: ['invalid_verdict_json' as const],
            },
          }
        : s,
    )
    const partialView = buildProductionRunView(
      run({ status: 'awaiting_rough_cut_review', jobs: [], stages: partialStages }),
      now,
    )
    expect(partialView.details).toMatchObject({ completedStages: 6, totalStages: 9 })

    const allPassedStages = baseStages.map((s) =>
      s.stageId === 'qa'
        ? { ...s, qaReport: { total: 1, passedCount: 1, flaggedCount: 0, unverifiedCount: 0 } }
        : s,
    )
    const allPassedView = buildProductionRunView(
      run({ status: 'awaiting_rough_cut_review', jobs: [], stages: allPassedStages }),
      now,
    )
    expect(allPassedView.details).toMatchObject({ completedStages: 7, totalStages: 9 })
  })
})
