import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createRunObservationDrivers, reconcileOpenProjectRuns } from './appIntegrationRunObservation'
import { ProductionRunLockBusyError } from '../productionRun/productionRunLock'
import type { ProductionRun } from '../productionRun/productionRunTypes'

// 2026-09-25 用户报「Agent 付费卡生成的视频早就出好了，节点一直转圈」。复现到的机制之一：
// 单镜观察者的观察窗（NOMI_POLL_TIMEOUT_MS，默认 300s）一过就静静退出，没有人再去问供应商；
// 一段要跑好几分钟的视频在供应商那边早就出片了，Run 还停在 polling。多镜那一半早就会「歇一歇再问」，
// 单镜这一半没有——同一条规则只写了一半。

const HORIZON_MS = 5_000

function pollingRun(status: 'polling' | 'ready' = 'polling'): ProductionRun {
  return {
    schemaVersion: 1, runId: 'run-1', projectId: 'proj-1', revision: 3, status: 'running', stageId: 'generate',
    playbook: { name: 'generation.single-shot', version: '1.0.0' }, origin: { host: 'nomi' },
    policy: { trustedHosts: [], allowedProviders: [], allowedModels: [], maxSpend: null, maxAttemptsPerJob: 1, minimizeUploads: true },
    budget: { currency: 'CNY', authorized: 0, reserved: 0, actual: 0, unsettled: 0, unknownInFlight: 1 },
    planVersion: 1, snapshotCursor: 0, stages: [], gates: [], artifacts: [],
    jobs: [{ jobId: 'job-1', stageId: 'generate', status, attempt: 1, provider: 'apimart', model: 'kling-v3', idempotencyKey: 'k', providerTaskId: 'task-1', createdAt: '2026-09-25T00:00:00.000Z', updatedAt: '2026-09-25T00:00:00.000Z' }],
    createdAt: '2026-09-25T00:00:00.000Z', updatedAt: '2026-09-25T00:00:00.000Z',
  }
}

describe('single-shot observation outlives the provider', () => {
  const previousHorizon = process.env.NOMI_POLL_TIMEOUT_MS
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubEnv("NOMI_POLL_TIMEOUT_MS", String(HORIZON_MS))
  })
  afterEach(() => {
    vi.useRealTimers()
    if (previousHorizon === undefined) vi.stubEnv("NOMI_POLL_TIMEOUT_MS", undefined)
    else vi.stubEnv("NOMI_POLL_TIMEOUT_MS", previousHorizon)
  })

  function setup(status: ProductionRun['status'] = 'running') {
    let providerDone = false
    let current: ProductionRun = { ...pollingRun(), status }
    const submission = {
      start: vi.fn(),
      poll: vi.fn(async () => ({ operationId: 'run-1', runId: 'run-1', jobId: 'job-1', providerTaskId: 'task-1', providerStatus: providerDone ? 'completed' : 'processing', nextAction: providerDone ? 'materialize' as const : 'poll' as const })),
      materialize: vi.fn(async () => {
        current = { ...pollingRun('ready'), status }
        return { operationId: 'run-1', runId: 'run-1', jobId: 'job-1', providerTaskId: 'task-1', artifactId: 'art-1', contentHash: 'h', nextAction: 'completed' as const }
      }),
      resume: vi.fn(),
    }
    const drivers = createRunObservationDrivers({
      repository: { read: () => current, execute: vi.fn(() => { throw new Error('not under test') }) } as never,
      buildSchedulerForRun: () => null,
    })
    return { submission, drivers, finishAtProvider: () => { providerDone = true }, settleElsewhere: () => { current = pollingRun('ready') } }
  }

  it('撞上别的观察者（锁忙）不判这一笔失败：什么都不写，歇一会儿接着问', async () => {
    const { submission, drivers, finishAtProvider } = setup()
    const execute = vi.fn()
    const contended = createRunObservationDrivers({
      repository: { read: () => pollingRun(), execute } as never,
      buildSchedulerForRun: () => null,
    })
    submission.poll.mockRejectedValueOnce(new ProductionRunLockBusyError())
    finishAtProvider()
    contended.observeSingleShotRun(submission as never, 'proj-1', 'run-1')
    await vi.advanceTimersByTimeAsync(0)
    expect(execute).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(submission.materialize).toHaveBeenCalledTimes(1)
    expect(submission.start).not.toHaveBeenCalled()
    contended.stop()
    drivers.stop()
  })

  it('主进程观察里查询连续查不到三次再恢复 → 作业不落 needs_attention 也不写 retry_wait、恢复后拿回成片、提交次数恰好 1', async () => {
    // 生产默认观察窗 300s；本套件 beforeEach 为慢视频测试压到 5s，这里给足 60s 让 3 次退避重试（0/3s/9s → 21s 恢复）落在同一在线预算内。
    vi.stubEnv('NOMI_POLL_TIMEOUT_MS', '60000')
    let current: ProductionRun = {
      ...pollingRun('polling'),
      generationPlan: {
        operationId: 'run-1',
        state: 'submitted',
        candidate: { candidateId: 'c1', revision: 1, moduleId: 'm', providerId: 'apimart', modelId: 'kling-v3', mode: 'i2v', prompt: '', parameters: {}, references: [] },
        updatedAt: '2026-09-25T00:00:00.000Z',
      },
    }
    const seenJobStatuses: string[] = []
    const seenRunStatuses: string[] = []
    const repository = {
      read: () => current,
      execute: vi.fn((_projectId: string, _runId: string, command: { type: string; payload: Record<string, unknown> }) => {
        if (command.type === 'job.status') {
          const nextStatus = command.payload.status as ProductionRun['jobs'][number]['status']
          seenJobStatuses.push(nextStatus)
          current = {
            ...current,
            revision: current.revision + 1,
            jobs: current.jobs.map((job) => job.jobId === command.payload.jobId ? { ...job, status: nextStatus } : job),
          }
        } else if (command.type === 'run.status') {
          const nextStatus = command.payload.status as ProductionRun['status']
          seenRunStatuses.push(nextStatus)
          current = { ...current, revision: current.revision + 1, status: nextStatus }
        }
        return { run: current }
      }),
    }
    let pollAttempts = 0
    const submission = {
      start: vi.fn(),
      poll: vi.fn(async () => {
        pollAttempts += 1
        if (pollAttempts <= 3) {
          throw Object.assign(new TypeError('fetch failed'), {
            cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:443'), { code: 'ECONNREFUSED', syscall: 'connect' }),
          })
        }
        return {
          operationId: 'run-1', runId: 'run-1', jobId: 'job-1', providerTaskId: 'task-1',
          providerStatus: 'completed', nextAction: 'materialize' as const,
        }
      }),
      materialize: vi.fn(async () => {
        current = {
          ...current,
          jobs: current.jobs.map((job) => ({ ...job, status: 'ready' as const })),
          artifacts: [{ artifactId: 'art-1', stageId: 'generate', kind: 'video', jobId: 'job-1', status: 'ready', contentHash: 'h', projectRelativePath: 'assets/v.mp4', createdAt: '2026-09-25T00:01:00.000Z' }],
        }
        return {
          operationId: 'run-1', runId: 'run-1', jobId: 'job-1', providerTaskId: 'task-1',
          artifactId: 'art-1', contentHash: 'h', nextAction: 'completed' as const,
        }
      }),
    }
    const drivers = createRunObservationDrivers({
      repository: repository as never,
      buildSchedulerForRun: () => null,
    })
    drivers.observeSingleShotRun(submission as never, 'proj-1', 'run-1')
    await vi.advanceTimersByTimeAsync(90_000)
    expect(pollAttempts).toBe(4)
    expect(seenJobStatuses).not.toContain('retry_wait')
    expect(seenJobStatuses).not.toContain('needs_attention')
    expect(seenRunStatuses).not.toContain('needs_attention')
    expect(current.status).toBe('completed')
    expect(submission.materialize).toHaveBeenCalledTimes(1)
    expect(submission.start).not.toHaveBeenCalled()
    drivers.stop()
  })

  it('系统有网但供应商整个观察窗持续连不上 → 重试走满预算后落待取回（needs_attention），不再无限转圈且绝不重发', async () => {
    let current: ProductionRun = {
      ...pollingRun('polling'),
      generationPlan: {
        operationId: 'run-1',
        state: 'submitted',
        candidate: { candidateId: 'c1', revision: 1, moduleId: 'm', providerId: 'apimart', modelId: 'kling-v3', mode: 'i2v', prompt: '', parameters: {}, references: [] },
        updatedAt: '2026-09-25T00:00:00.000Z',
      },
    }
    const repository = {
      read: () => current,
      execute: vi.fn((_projectId: string, _runId: string, command: { type: string; payload: Record<string, unknown> }) => {
        if (command.type === 'job.status') {
          const patch = (command.payload.patch ?? {}) as Record<string, unknown>
          current = {
            ...current,
            revision: current.revision + 1,
            jobs: current.jobs.map((job) => job.jobId === command.payload.jobId
              ? { ...job, status: command.payload.status as ProductionRun['jobs'][number]['status'], ...patch }
              : job),
          }
        } else if (command.type === 'run.status') {
          current = { ...current, revision: current.revision + 1, status: command.payload.status as ProductionRun['status'] }
        }
        return { run: current }
      }),
    }
    const submission = {
      start: vi.fn(),
      poll: vi.fn(async () => {
        throw Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:443'), { code: 'ECONNREFUSED', syscall: 'connect' }),
        })
      }),
      materialize: vi.fn(),
    }
    const drivers = createRunObservationDrivers({
      repository: repository as never,
      buildSchedulerForRun: () => null,
    })
    drivers.observeSingleShotRun(submission as never, 'proj-1', 'run-1')
    await vi.advanceTimersByTimeAsync(HORIZON_MS + 1_000)
    expect(submission.poll.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(current.jobs[0].status).toBe('needs_attention')
    expect(current.jobs[0].errorCode).toBe('output_retrieval_failed')
    expect(current.status).toBe('needs_attention')
    expect(submission.start).not.toHaveBeenCalled()
    drivers.stop()
  })

  it('观察窗到了供应商还没给结论 → 歇一会儿接着问；供应商一出片就物化（只查不交，绝不再 start）', async () => {
    const { submission, drivers, finishAtProvider } = setup()
    drivers.observeSingleShotRun(submission as never, 'proj-1', 'run-1')
    await vi.advanceTimersByTimeAsync(HORIZON_MS + 1_000)
    const pollsInFirstWindow = submission.poll.mock.calls.length
    expect(pollsInFirstWindow).toBeGreaterThan(0)
    expect(submission.materialize).not.toHaveBeenCalled()

    finishAtProvider() // 供应商那边出片了——在第一次观察窗之后
    await vi.advanceTimersByTimeAsync(60_000)
    expect(submission.poll.mock.calls.length).toBeGreaterThan(pollsInFirstWindow)
    expect(submission.materialize).toHaveBeenCalledTimes(1)
    expect(submission.start).not.toHaveBeenCalled()
    drivers.stop()
  })

  it('Run 已取消、那一镜还在供应商那边（钱已花出）→ 照样歇一会儿接着问，出片落进项目（以前取消了就没人再问）', async () => {
    const { submission, drivers, finishAtProvider } = setup('cancelled')
    drivers.observeSingleShotRun(submission as never, 'proj-1', 'run-1')
    await vi.advanceTimersByTimeAsync(HORIZON_MS + 1_000)
    const pollsInFirstWindow = submission.poll.mock.calls.length
    finishAtProvider()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(submission.poll.mock.calls.length).toBeGreaterThan(pollsInFirstWindow)
    expect(submission.materialize).toHaveBeenCalledTimes(1)
    expect(submission.start).not.toHaveBeenCalled()
    drivers.stop()
  })

  it('Run 已经没有在等供应商的任务（别处已经落了结论）→ 不再去问', async () => {
    const { submission, drivers, settleElsewhere } = setup()
    drivers.observeSingleShotRun(submission as never, 'proj-1', 'run-1')
    await vi.advanceTimersByTimeAsync(HORIZON_MS + 1_000)
    const polls = submission.poll.mock.calls.length
    settleElsewhere()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(submission.poll.mock.calls.length).toBe(polls)
    drivers.stop()
  })

  it('核重启 / 替换（stop）：还没触发的「再问一次」一并作废', async () => {
    const { submission, drivers } = setup()
    drivers.observeSingleShotRun(submission as never, 'proj-1', 'run-1')
    await vi.advanceTimersByTimeAsync(HORIZON_MS + 1_000)
    const polls = submission.poll.mock.calls.length
    drivers.stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(submission.poll.mock.calls.length).toBe(polls)
  })
})

// 2026-09-29 用户实见「暂停后还一直在转」：多镜批次急停后停在 pausing，而踢调度器的那一步把 pausing 也跳过了——
// 没人盯着在跑的那一镜收尾，也就没人把它落成 paused，「继续剩余」永远按不动。
describe('batch scheduler kicks', () => {
  function batchRun(status: ProductionRun['status']): ProductionRun {
    return {
      ...pollingRun(),
      status,
      generationPlan: { operationId: 'run-1', state: 'submitted', candidate: { candidateId: 'c1', revision: 1, moduleId: 'm', providerId: 'apimart', modelId: 'v', mode: 'i2v', prompt: '', parameters: {}, references: [] }, shots: [{ shotId: 's1', candidate: { candidateId: 's1', revision: 1, moduleId: 'm', providerId: 'apimart', modelId: 'v', mode: 'i2v', prompt: '', parameters: {}, references: [] }, updatedAt: '2026-09-29T00:00:00.000Z' }], updatedAt: '2026-09-29T00:00:00.000Z' },
    }
  }

  function drivers(current: () => ProductionRun) {
    const drives: Array<() => void> = []
    const runToQuiescence = vi.fn(() => new Promise<{ progress: { total: number; completed: number; inFlight: number; pending: number }; checkpoint: { status: 'not_required'; readyAnchorJobIds: string[] }; quiescent: boolean }>((resolve) => {
      drives.push(() => resolve({ progress: { total: 1, completed: 0, inFlight: 0, pending: 1 }, checkpoint: { status: 'not_required', readyAnchorJobIds: [] }, quiescent: true }))
    }))
    const built = createRunObservationDrivers({
      repository: { read: () => current(), execute: vi.fn() } as never,
      buildSchedulerForRun: () => ({ runToQuiescence }) as never,
    })
    return { built, runToQuiescence, finishDrive: () => drives.shift()?.() }
  }

  it('急停中（pausing）的批次照样被驱动：在跑的那一镜收尾后才能落到 paused', () => {
    const { built, runToQuiescence } = drivers(() => batchRun('pausing'))
    built.kickSchedulerForRun('proj-1', 'run-1')
    expect(runToQuiescence).toHaveBeenCalledTimes(1)
    built.stop()
  })

  it.each(['paused', 'completed', 'cancelled'] as const)('%s 的批次、手上没有在供应商那边的活：不自动续', (status) => {
    const { built, runToQuiescence } = drivers(() => ({ ...batchRun(status), jobs: batchRun(status).jobs.map((job) => ({ ...job, status: 'adopted' as const })) }))
    built.kickSchedulerForRun('proj-1', 'run-1')
    expect(runToQuiescence).not.toHaveBeenCalled()
    built.stop()
  })

  // 停着只是不派新的；已经交给供应商、钱已花出的那几件要有人盯到收尾（取消后的慢镜头、已暂停里点「重新取回」的那一镜）。
  it.each(['paused', 'cancelled'] as const)('%s 的批次、手上还有在供应商那边的活：照样驱动（只盯不派，派不派由调度派生判）', (status) => {
    const { built, runToQuiescence } = drivers(() => batchRun(status))
    built.kickSchedulerForRun('proj-1', 'run-1')
    expect(runToQuiescence).toHaveBeenCalledTimes(1)
    built.stop()
  })

  // 「一趟驱动在跑时又被踢，不丢这一下」搬进了调度器本身（drivesInFlight，#1139）：见 landFirstMultiShot.test.ts 的 one drive 两条。
})

describe('reconcileOpenProjectRuns startup recovery ordering', () => {
  function singleShotRun(overrides: Partial<ProductionRun> = {}): ProductionRun {
    const base = pollingRun('polling')
    return {
      ...base,
      generationPlan: {
        operationId: 'run-1',
        state: 'submitted',
        candidate: { candidateId: 'c1', revision: 1, moduleId: 'm', providerId: 'apimart', modelId: 'kling-v3', mode: 'i2v', prompt: '', parameters: {}, references: [] },
        updatedAt: '2026-09-25T00:00:00.000Z',
      },
      ...overrides,
    }
  }

  it('runs resumeUnfinishedRuns before listing, reconciling canvas, or observing runs', async () => {
    const order: string[] = []
    let current = singleShotRun()
    await reconcileOpenProjectRuns({
      projectId: 'proj-1',
      recoverOrphans: () => { order.push('recoverOrphans') },
      resumeUnfinishedRuns: async () => {
        order.push('resumeUnfinishedRuns')
        current = singleShotRun({
          status: 'needs_attention',
          jobs: [{ ...current.jobs[0], status: 'submission_unknown', providerTaskId: undefined }],
        })
      },
      listRuns: () => {
        order.push('listRuns')
        return [current]
      },
      readRun: () => current,
      withdrawStale: async () => {
        order.push('withdrawStale')
        return new Set()
      },
      reconcileExistingCanvas: async () => { order.push('reconcileExistingCanvas') },
      settleSingleShotCompleted: () => { order.push('settleCompleted') },
      settleSingleShotAttention: () => { order.push('settleAttention') },
      observeSingleShot: () => { order.push('observe') },
      kickSchedulerForRun: () => { order.push('kick') },
    })
    expect(order).toEqual([
      'recoverOrphans',
      'resumeUnfinishedRuns',
      'listRuns',
      'withdrawStale',
      'reconcileExistingCanvas',
      'settleAttention',
    ])
  })

  it('checks hasWorkToWatch before prior ready/needs_attention short-circuits', async () => {
    const runWithPriorReadyAndInFlight = singleShotRun({
      status: 'needs_attention',
      jobs: [
        { jobId: 'job-1', stageId: 'generate', status: 'ready', attempt: 1, provider: 'apimart', model: 'kling-v3', idempotencyKey: 'k1', createdAt: '2026-09-25T00:00:00.000Z', updatedAt: '2026-09-25T00:00:00.000Z' },
        { jobId: 'job-2', stageId: 'generate', status: 'needs_attention', attempt: 2, provider: 'apimart', model: 'kling-v3', idempotencyKey: 'k2', createdAt: '2026-09-25T00:01:00.000Z', updatedAt: '2026-09-25T00:01:00.000Z' },
        { jobId: 'job-3', stageId: 'generate', status: 'polling', attempt: 3, provider: 'apimart', model: 'kling-v3', idempotencyKey: 'k3', providerTaskId: 'task-3', createdAt: '2026-09-25T00:02:00.000Z', updatedAt: '2026-09-25T00:02:00.000Z' },
      ],
      artifacts: [
        { artifactId: 'art-1', stageId: 'generate', kind: 'video', jobId: 'job-1', status: 'ready', contentHash: 'hash-1', projectRelativePath: 'assets/v.mp4', createdAt: '2026-09-25T00:00:30.000Z' },
      ],
    })
    const settleSingleShotCompleted = vi.fn()
    const settleSingleShotAttention = vi.fn()
    const observeSingleShot = vi.fn()
    await reconcileOpenProjectRuns({
      projectId: 'proj-1',
      recoverOrphans: () => undefined,
      resumeUnfinishedRuns: async () => undefined,
      listRuns: () => [runWithPriorReadyAndInFlight],
      readRun: () => runWithPriorReadyAndInFlight,
      withdrawStale: async () => new Set(),
      reconcileExistingCanvas: async () => undefined,
      settleSingleShotCompleted,
      settleSingleShotAttention,
      observeSingleShot,
      kickSchedulerForRun: () => undefined,
    })
    expect(observeSingleShot).toHaveBeenCalledTimes(1)
    expect(settleSingleShotCompleted).not.toHaveBeenCalled()
    expect(settleSingleShotAttention).not.toHaveBeenCalled()
  })
})
