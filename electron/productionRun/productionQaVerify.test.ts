import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { createProductionRunRepository } from './productionRunRepository'
import { createProductionRunService } from './productionRunService'
import { approveLatestScript, approveLatestStoryboard, finishLegacyGenerationJobs, waitForProduction as waitFor } from './productionRunTestHelpers'
import { buildQaRetryPlans, buildQaStageOutcome, buildQaStagePatch, adoptedGenerationShotNodeIds } from './productionQaVerdict'
import { createDriverOps } from './productionRunDriverOps'
import type { ProductionRun } from './productionRunTypes'

// W1.5 · 把审片接进 production run 路径②的 qa 阶段。
// 方案：docs/plan/2026-08-19-w1-shot-verify-wiring.md §3「production run 路径②的对称落点」+ T10。
// 先红后绿：qa 阶段此前只 markComplete、零判分事件；接线后 qa 会发 production.verify-shots，
// 把 per-shot 判决落成 qa.verdict 事件 + qa 阶段摘要（判分失败/无镜头 → 诚实降级「审片跳过」，不阻断）。

/**
 * 走到「两镜已经生成、合同已批准」→ driver 进 qa、再进 assemble 的公共前置。旧剧本那台生成写手已退役（发动机收敛第一刀
 * 第 4 步），「生成完成」这一段由夹具直接落进 Run 账本（finishLegacyGenerationJobs），审片这一段走真实 driver。
 */
async function driveToRoughCut(
  service: ReturnType<typeof createProductionRunService>,
  runId: string,
): Promise<void> {
  service.createDraft({
    runId, projectId: 'project-1', playbook: { name: 'brand.promo', version: '1.0.0' },
    origin: { host: 'codex' }, brief: { goal: 'qa verify', durationSeconds: 30 },
  })
  await service.command('project-1', runId, {
    commandId: 'direction', expectedRevision: service.readFull('project-1', runId)!.revision, type: 'gate.decide', humanGesture: true,
    payload: { gateId: 'gate-direction-v1', status: 'approved' }, issuedAt: new Date().toISOString(),
  })
  await approveLatestScript(service, 'project-1', runId)
  await approveLatestStoryboard(service, 'project-1', runId)
  const planned = service.readFull('project-1', runId)!
  const storyboardId = planned.artifacts.find((a) => a.kind === 'storyboard')!.artifactId
  await service.command('project-1', runId, {
    commandId: 'attach', expectedRevision: planned.revision, type: 'plan.attach',
    payload: { artifactId: storyboardId, bindings: [
      { nodeId: 'shot-1', provider: 'local', model: 'demo-video', stageId: 'generate' },
      { nodeId: 'shot-2', provider: 'local', model: 'demo-video', stageId: 'generate' },
    ] },
    issuedAt: new Date().toISOString(),
  })
  finishLegacyGenerationJobs(service, 'project-1', runId)
  await service.command('project-1', runId, {
    commandId: 'contract', expectedRevision: service.readFull('project-1', runId)!.revision, type: 'gate.decide', humanGesture: true,
    payload: { gateId: 'gate-contract-v1', status: 'approved' }, issuedAt: new Date().toISOString(),
  })
}

function makeTwoShotService(root: string, verifyResponse: (shotNodeIds: string[]) => unknown, seen: string[]) {
  fs.mkdirSync(path.join(root, 'assets/generated'), { recursive: true })
  fs.writeFileSync(path.join(root, 'assets/generated/shot.mp4'), 'video', 'utf8')
  const requestRenderer = async (op: string, payload: unknown) => {
    seen.push(op)
    if (op === 'production.plan-directions') return { candidates: [{ key: 'a', title: '方向一', oneLiner: 'x' }, { key: 'b', title: '方向二', oneLiner: 'y' }] }
    if (op === 'production.plan-script') return { text: 'qa script' }
    if (op === 'production.plan-storyboard') return { plan: { title: 'promo', anchors: [], shots: [
      { index: 1, shotKind: 'video', prompt: 'shot one' },
      { index: 2, shotKind: 'video', prompt: 'shot two' },
    ] } }
    if (op === 'production.verify-shots') {
      const rawIds = (payload as Record<string, unknown>).shotNodeIds
      const ids = Array.isArray(rawIds) ? rawIds.filter((id): id is string => typeof id === 'string') : []
      return verifyResponse(ids)
    }
    if (op === 'production.arrange') return { arranged: 2, total: 2 }
    throw new Error(`unexpected renderer op: ${op}`)
  }
  const repository = createProductionRunRepository({ projectDirResolver: () => root })
  const service = createProductionRunService({
    repository,
    projectRootResolver: () => root,
    requestRenderer,
    policyResolver: () => ({ trustedHosts: ['codex'], allowedProviders: ['local'], allowedModels: ['demo-video'], maxSpend: 10, maxAttemptsPerJob: 1 }),
  })
  return service
}

describe('production qa 审片接线（W1.5 · 路径②）', () => {
  it('qa 阶段对已生成镜头调 production.verify-shots，并把 per-shot 判决落成 qa.verdict 事件 + qa 摘要', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-qa-verdict-'))
    const seen: string[] = []
    // 一镜过检、一镜身份红标（第 2 档）——证明「过检 / 红标 + 维度理由」都进事件。
    const service = makeTwoShotService(root, (ids) => ({
      reviewedShotIds: ids,
      verdicts: ids.map((shotNodeId, index) => index === 1
        ? { shotNodeId, passed: false, shotTitle: `镜 ${index + 1}`, flagged: [{ dimension: 'identity', dimensionName: '身份', score: 2, reason: '主体换脸了' }] }
        : { shotNodeId, passed: true, shotTitle: `镜 ${index + 1}` }),
    }), seen)
    const runId = 'run-qa-1'
    await driveToRoughCut(service, runId)
    // 红标的那一镜排了定向重滚；旧剧本的生成写手已退役，那一笔重滚停成「需要处理」，不发给渲染层、不进粗剪。
    await waitFor(() => service.readFull('project-1', runId)!.status === 'needs_attention')

    // 确实走了审片 IPC，没有任何一笔生成发给渲染层。
    expect(seen).toContain('production.verify-shots')
    expect(seen).not.toContain('production.generate-node')

    // qa.verdict 事件：两镜各一条，过检/红标可辨、红标带维度与理由。
    const events = await service.readEvents('project-1', runId, 0, 0)
    const verdictEvents = events.events.filter((e) => (e as { type?: string }).type === 'qa.verdict')
    // First pass + one bounded targeted retry for the red-marked shot.
    expect(verdictEvents.length).toBeGreaterThanOrEqual(2)
    const messages = verdictEvents.map((e) => (e as { message: string }).message)
    expect(messages.some((m) => m.includes('审片通过'))).toBe(true)
    expect(messages.some((m) => m.includes('审片红标') && m.includes('身份') && m.includes('主体换脸了'))).toBe(true)
    expect(messages.some((m) => m.includes('已安排定向重滚'))).toBe(true)

    // qa 阶段摘要进投影（nomi_get_run 读得到）；重滚那一笔带着原因，停在「旧写手已退役」。
    const projection = service.readProjection('project-1', runId)
    const qaStage = projection.stages.find((s) => s.stageId === 'qa')
    expect((qaStage as { qaSummary?: string })?.qaSummary).toContain('红标')
    expect((qaStage as { qaSummary?: string })?.qaSummary).toContain('定向重滚')
    const retryJob = projection.jobs.find((job) => job.retryCount === 1)
    expect(retryJob).toMatchObject({ parentJobId: expect.stringContaining('shot-2'), retryReason: expect.stringContaining('身份'), status: 'needs_attention', errorCode: 'legacy_generation_writer_retired' })
    // 不新增门、不改花钱语义：qa 阶段没有新增任何 gate。
    expect(projection.gates.some((g) => g.gateId.startsWith('gate-qa'))).toBe(false)
  })

  it('审片失败（渲染层报错）→ 诚实降级：一条「审片跳过」事件 + 摘要，run 照常走到粗剪不阻断', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-qa-skip-'))
    const seen: string[] = []
    const service = makeTwoShotService(root, () => { throw new Error('renderer verify blew up') }, seen)
    const runId = 'run-qa-2'
    await driveToRoughCut(service, runId)
    // 判分抛错被吞 → qa 仍 completed → 照常进 assemble → 粗剪。
    await waitFor(() => service.readFull('project-1', runId)!.status === 'awaiting_rough_cut_review')

    const events = await service.readEvents('project-1', runId, 0, 0)
    const verdictEvents = events.events.filter((e) => (e as { type?: string }).type === 'qa.verdict')
    expect(verdictEvents).toHaveLength(1)
    expect((verdictEvents[0] as { message: string }).message).toContain('审片跳过')

    const qaStage = service.readProjection('project-1', runId).stages.find((s) => s.stageId === 'qa')
    expect(qaStage?.status).toBe('completed')
    expect((qaStage as { qaSummary?: string })?.qaSummary).toContain('审片跳过')
  })

  it('全部镜头返回 unverified（如模型不支持看图 / 请求失败）→ 绝不写「全部过检」也不触发花钱重滚', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-qa-unverified-'))
    const seen: string[] = []
    const service = makeTwoShotService(root, (ids) => ({
      reviewedShotIds: ids,
      verdicts: ids.map((shotNodeId, index) => ({
        shotNodeId,
        status: 'unverified' as const,
        passed: false,
        shotTitle: `镜 ${index + 1}`,
        unverifiedReason: 'vision_unavailable' as const,
      })),
    }), seen)
    const runId = 'run-qa-unverified'
    await driveToRoughCut(service, runId)
    await waitFor(() => service.readFull('project-1', runId)!.status === 'awaiting_rough_cut_review')

    const events = await service.readEvents('project-1', runId, 0, 0)
    const verdictEvents = events.events.filter((e) => (e as { type?: string }).type === 'qa.verdict')
    expect(verdictEvents).toHaveLength(2)
    for (const ev of verdictEvents) {
      const msg = (ev as { message: string }).message
      expect(msg).toContain('未校验')
      expect(msg).not.toContain('审片通过')
    }
    const projection = service.readProjection('project-1', runId)
    const qaStage = projection.stages.find((s) => s.stageId === 'qa') as { qaSummary?: string; qaReport?: Record<string, unknown> } | undefined
    expect(qaStage?.qaSummary).toContain('未校验')
    expect(qaStage?.qaSummary).not.toContain('全部过检')
    expect(qaStage?.qaReport).toMatchObject({ total: 2, passedCount: 0, flaggedCount: 0, unverifiedCount: 2 })
    expect(projection.jobs.some((job) => (job.retryCount ?? 0) > 0)).toBe(false)
  })
})

describe('buildQaStageOutcome / adoptedGenerationShotNodeIds（纯逻辑）', () => {
  it('无镜头 / 主动跳过 → 单条审片跳过事件，不误报为全过', () => {
    expect(buildQaStageOutcome(null)).toMatchObject({ events: [{ summary: expect.stringContaining('审片跳过') }] })
    expect(buildQaStageOutcome({ skipped: true, skipReason: '关了' }).stageSummary).toContain('关了')
    expect(buildQaStageOutcome({ reviewedShotIds: [], verdicts: [] }).events).toHaveLength(1)
  })

  it('反例 D：全部真过检 / 有红标 → 每镜一条事件 + 总览摘要', () => {
    const allPass = buildQaStageOutcome({ reviewedShotIds: ['a', 'b'], verdicts: [
      { shotNodeId: 'a', status: 'passed', passed: true }, { shotNodeId: 'b', status: 'passed', passed: true },
    ] })
    expect(allPass.events).toHaveLength(2)
    expect(allPass.stageSummary).toBe('审片完成：2 镜全部过检')

    const withFlag = buildQaStageOutcome({ reviewedShotIds: ['a', 'b'], verdicts: [
      { shotNodeId: 'a', status: 'passed', passed: true, shotTitle: '开场' },
      { shotNodeId: 'b', status: 'flagged', passed: false, shotTitle: '结尾', flagged: [{ dimensionName: '构图', score: 1, reason: '机位错' }] },
    ] })
    expect(withFlag.events.map((e) => e.summary)).toEqual([
      expect.stringContaining('开场：审片通过'),
      expect.stringMatching(/结尾：审片红标.*构图.*机位错/),
    ])
    expect(withFlag.stageSummary).toMatch(/1\/2 镜过检.*1 镜红标.*构图/)
  })

  it('三态诚实回报：全未校验 / 部分未校验 / 红标+未校验，绝不冒充全部过检', () => {
    const allUnverified = buildQaStageOutcome({
      reviewedShotIds: ['a', 'b'],
      verdicts: [
        { shotNodeId: 'a', status: 'unverified', passed: false, shotTitle: '开场', unverifiedReason: 'vision_unavailable' },
        { shotNodeId: 'b', status: 'unverified', passed: false, shotTitle: '结尾', unverifiedReason: 'judge_failed' },
      ],
    })
    expect(allUnverified.stageSummary).toContain('审片未完成：2 镜未校验')
    expect(allUnverified.stageSummary).not.toContain('全部过检')
    expect(allUnverified.events.map((e) => e.summary)).toEqual([
      '开场：未校验（当前模型不支持看图）',
      '结尾：未校验（审片请求失败）',
    ])

    const partial = buildQaStageOutcome({
      reviewedShotIds: ['a', 'b'],
      verdicts: [
        { shotNodeId: 'a', status: 'passed', passed: true, shotTitle: '开场' },
        { shotNodeId: 'b', status: 'unverified', passed: false, shotTitle: '结尾', unverifiedReason: 'frame_extract_failed' },
      ],
    })
    expect(partial.stageSummary).toContain('审片部分完成：1/2 镜过检，1 镜未校验（视频抽帧失败）')
    expect(partial.stageSummary).not.toContain('全部过检')
  })

  it('只收 adopted 的 generate 镜头、去重保序、丢空 nodeId', () => {
    const run = { jobs: [
      { stageId: 'generate', status: 'adopted', nodeId: 'shot-1' },
      { stageId: 'generate', status: 'adopted', nodeId: 'shot-1' }, // 重复
      { stageId: 'generate', status: 'submitting', nodeId: 'shot-2' }, // 未 adopted
      { stageId: 'assemble', status: 'adopted', nodeId: 'timeline' }, // 非 generate
      { stageId: 'generate', status: 'adopted', nodeId: '  ' }, // 空
      { stageId: 'generate', status: 'adopted', nodeId: 'shot-3' },
    ] } as unknown as Parameters<typeof adoptedGenerationShotNodeIds>[0]
    expect(adoptedGenerationShotNodeIds(run)).toEqual(['shot-1', 'shot-3'])
  })

  it('只为低分镜头生成定向重试计划，并受 attempt 与预算双重边界限制', () => {
    const run = {
      policy: { maxAttemptsPerJob: 1 },
      budget: { authorized: 1, reserved: 0, actual: 0, unsettled: 0 },
      jobs: [{ jobId: 'job:a', stageId: 'generate', nodeId: 'a', attempt: 0, updatedAt: '2026-01-01T00:00:00.000Z' },
        { jobId: 'job:b', stageId: 'generate', nodeId: 'b', attempt: 0, updatedAt: '2026-01-01T00:00:00.000Z' }],
    } as unknown as Parameters<typeof buildQaRetryPlans>[0]
    const plans = buildQaRetryPlans(run, [
      { shotNodeId: 'a', passed: false, flagged: [{ dimensionName: '身份', score: 2, reason: '换脸' }] },
      { shotNodeId: 'b', passed: false, flagged: [{ dimensionName: '构图', score: 0, reason: '无法判定' }] },
    ])
    expect(plans).toHaveLength(1)
    expect(plans[0]).toMatchObject({ shotNodeId: 'a', eligible: true, retryCount: 1, nextAttempt: 1 })
    expect(plans[0].retryDirective).toContain('身份')

    const exhausted = buildQaRetryPlans({ ...run, budget: { ...run.budget, reserved: 1 } }, [
      { shotNodeId: 'a', passed: false, flagged: [{ dimensionName: '身份', score: 2 }] },
    ])
    expect(exhausted[0]).toMatchObject({ eligible: false, blockedReason: 'budget_exhausted' })

    const atLimit = buildQaRetryPlans({ ...run, jobs: [{ ...run.jobs[0], attempt: 1 }] }, [
      { shotNodeId: 'a', passed: false, flagged: [{ dimensionName: '身份', score: 2 }] },
    ])
    expect(atLimit[0]).toMatchObject({ eligible: false, blockedReason: 'attempt_limit' })
  })

  it('缺失预期镜头时补 unverified，绝不假报全部过检；且每条事件自带 shotNodeId 并去重', () => {
    const outcome = buildQaStageOutcome(
      {
        reviewedShotIds: ['a'],
        verdicts: [
          { shotNodeId: 'a', status: 'passed', passed: true, shotTitle: '镜 A' },
          { shotNodeId: 'a', status: 'flagged', passed: false, shotTitle: '重复 A' },
        ],
      },
      ['a', 'b'],
    )
    expect(outcome.qaReport).toMatchObject({ total: 2, passedCount: 1, flaggedCount: 0, unverifiedCount: 1 })
    expect(outcome.stageSummary).not.toContain('全部过检')
    expect(outcome.stageSummary).toContain('未校验')
    expect(outcome.events.map((e) => e.shotNodeId)).toEqual(['a', 'b'])
    expect(outcome.events[1].summary).toContain('b：未校验')

    const retryPatch = buildQaStagePatch(outcome, [{
      shotNodeId: 'a', parentJobId: 'j1', retryCount: 1, retryReason: 'r', retryDirective: 'd', nextAttempt: 2, eligible: true,
    }])
    expect(retryPatch.status).toBe('running')
    expect(retryPatch).toHaveProperty('completedAt', undefined)
  })

  it('冲突重复判决（首条 passed/unverified、次条 flagged）不触发付费重滚且报告一致', () => {
    const run = {
      policy: { maxAttemptsPerJob: 2 },
      budget: { authorized: 2, reserved: 0, actual: 0, unsettled: 0 },
      jobs: [{ jobId: 'job:a', stageId: 'generate', nodeId: 'a', attempt: 1, updatedAt: '2026-01-01T00:00:00.000Z' }],
    } as unknown as Parameters<typeof buildQaRetryPlans>[0]

    for (const first of [
      { shotNodeId: ' a ', status: 'passed' as const, passed: true, shotTitle: '镜 A' },
      { shotNodeId: ' a ', status: 'unverified' as const, passed: false, shotTitle: '镜 A', unverifiedReason: 'judge_failed' as const },
    ]) {
      const verdicts = [
        first,
        { shotNodeId: 'a', status: 'flagged' as const, passed: false, shotTitle: '冲突 A', flagged: [{ dimensionName: '身份', score: 2, reason: '换脸' }] },
      ]
      const outcome = buildQaStageOutcome({ reviewedShotIds: ['a'], verdicts }, ['a'])
      const plans = buildQaRetryPlans(run, verdicts)
      expect(plans).toEqual([])
      expect(outcome.qaReport).toMatchObject({
        total: 1,
        passedCount: first.status === 'passed' ? 1 : 0,
        flaggedCount: 0,
        unverifiedCount: first.status === 'unverified' ? 1 : 0,
      })
      expect(outcome.events).toHaveLength(1)
      expect(outcome.events[0].shotNodeId).toBe('a')
    }
  })

  it('driver 按 shotNodeId 配对重试事件，且在失败/重跑时清掉旧 qaReport/completedAt/qaSummary', async () => {
    const makeRun = (qaStage: ProductionRun['stages'][number]): ProductionRun => ({
      schemaVersion: 1, runId: 'r-qa', projectId: 'p1', revision: 1, status: 'running', stageId: 'generate',
      playbook: { name: 'generation.single-shot', version: '1.0.0' }, origin: { host: 'codex' },
      policy: { trustedHosts: ['codex'], allowedProviders: ['local'], allowedModels: ['m'], maxSpend: 10, maxAttemptsPerJob: 2, minimizeUploads: true },
      budget: { currency: 'CNY', authorized: 10, reserved: 0, actual: 0, unsettled: 0, unknownInFlight: 0 },
      planVersion: 1, snapshotCursor: 0,
      stages: [
        { stageId: 'generate', title: 'Generate', status: 'running', order: 1 },
        qaStage,
        { stageId: 'assemble', title: 'Assemble', status: 'pending', order: 3 },
      ],
      gates: [],
      jobs: [
        { jobId: 'j1', stageId: 'generate', status: 'adopted', attempt: 1, nodeId: 'shot-1', provider: 'local', model: 'm', idempotencyKey: 'k1', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
        { jobId: 'j2', stageId: 'generate', status: 'adopted', attempt: 1, nodeId: 'shot-2', provider: 'local', model: 'm', idempotencyKey: 'k2', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
      ],
      artifacts: [
        { artifactId: 'a1', stageId: 'generate', jobId: 'j1', kind: 'video', status: 'adopted', projectRelativePath: 'a1.mp4', createdAt: '2026-01-01T00:00:00.000Z' },
        { artifactId: 'a2', stageId: 'generate', jobId: 'j2', kind: 'video', status: 'adopted', projectRelativePath: 'a2.mp4', createdAt: '2026-01-01T00:00:00.000Z' },
      ],
      generationPlan: {
        operationId: 'r-qa', state: 'submitted', updatedAt: '2026-01-01T00:00:00.000Z',
        candidate: { candidateId: 's1', revision: 1, moduleId: 'generation.single-shot', providerId: 'local', modelId: 'm', mode: 't2v', prompt: 'p', parameters: {}, references: [] },
        shots: [
          { shotId: 's1', nodeId: 'shot-1', candidate: { candidateId: 's1', revision: 1, moduleId: 'generation.single-shot', providerId: 'local', modelId: 'm', mode: 't2v', prompt: 'p', parameters: {}, references: [] }, updatedAt: '2026-01-01T00:00:00.000Z' },
          { shotId: 's2', nodeId: 'shot-2', candidate: { candidateId: 's2', revision: 1, moduleId: 'generation.single-shot', providerId: 'local', modelId: 'm', mode: 't2v', prompt: 'p', parameters: {}, references: [] }, updatedAt: '2026-01-01T00:00:00.000Z' },
        ],
      },
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    })

    const runDriver = async (initial: ProductionRun, failVerify: boolean) => {
      let state = initial
      const verdicts: string[] = []
      const stageSnapshots: ProductionRun['stages'][number][] = []
      const ops = createDriverOps({
        repository: { read: () => state, execute: () => ({ run: state, events: [] }) as never, executeBatch: () => ({ run: state, events: [] }) as never },
        sleep: async () => {},
        requireRun: () => state,
        executeInternal: (_p, _r, current, type, payload) => {
          if (type === 'qa.verdict') verdicts.push(String(payload.summary))
          if (type === 'stage.upsert') {
            const nextStage = payload.stage as ProductionRun['stages'][number]
            state = { ...current, revision: current.revision + 1, stages: current.stages.map((s) => s.stageId === nextStage.stageId ? nextStage : s) }
            if (nextStage.stageId === 'qa') stageSnapshots.push({ ...nextStage })
          } else if (type === 'run.status') {
            state = { ...current, revision: current.revision + 1, status: payload.status as ProductionRun['status'] }
          } else if (type === 'qa.retry.schedule') {
            state = { ...current, revision: current.revision + 1, jobs: [...current.jobs, payload.job as ProductionRun['jobs'][number]] }
          } else {
            state = { ...current, revision: current.revision + 1 }
          }
          return { run: state, events: [] }
        },
        requestRenderer: async (op) => {
          if (op === 'production.verify-shots') {
            if (failVerify) throw new Error('verify down')
            // Duplicate shot-1 shifts array indexes relative to deduplicated outcome.events!
            return {
              reviewedShotIds: ['shot-1', 'shot-2'],
              verdicts: [
                { shotNodeId: 'shot-1', status: 'passed', passed: true, shotTitle: '镜 1' },
                { shotNodeId: 'shot-1', status: 'passed', passed: true, shotTitle: '重复 1' },
                { shotNodeId: 'shot-2', status: 'flagged', passed: false, shotTitle: '镜 2', flagged: [{ dimensionName: '身份', score: 2, reason: '换脸' }] },
              ],
            }
          }
          return { arranged: 2, total: 2 }
        },
        executeProductionExport: async () => ({ relativePath: 'exports/a.mp4', size: 1 }),
        writeProjectJson: () => {},
        localAssetPath: () => undefined,
        projectRelativePath: (_p, raw) => String(raw),
        stageValue: (run, stageId, patch) => ({ ...run.stages.find((s) => s.stageId === stageId)!, ...patch, stageId }),
        reconcileProviderTask: async () => ({ status: 'failed' }),
        inFlight: new Set(), reconciliationInFlight: new Set(), directionsInFlight: new Set(),
      })
      await ops.driveGeneration(state)
      return { state, verdicts, stageSnapshots }
    }

    const staleStage: ProductionRun['stages'][number] = {
      stageId: 'qa', title: 'QA', status: 'needs_attention', order: 2,
      completedAt: '2026-01-01T00:00:00.000Z', qaSummary: '旧摘要',
      qaReport: { total: 2, passedCount: 2, flaggedCount: 0, unverifiedCount: 0 },
    }
    const failed = await runDriver(makeRun(staleStage), true)
    expect(failed.state.stages.find((s) => s.stageId === 'qa')).toMatchObject({ status: 'needs_attention', completedAt: undefined, qaReport: undefined })
    expect(failed.stageSnapshots[0]).toMatchObject({ status: 'running', completedAt: undefined, qaSummary: undefined, qaReport: undefined })

    const paired = await runDriver(makeRun(staleStage), false)
    expect(paired.verdicts.find((m) => m.startsWith('镜 1'))).not.toContain('定向重滚')
    expect(paired.verdicts.find((m) => m.startsWith('镜 2'))).toContain('已安排定向重滚')
    expect(paired.state.stages.find((s) => s.stageId === 'qa')).toMatchObject({ status: 'running', completedAt: undefined })
  })
})
