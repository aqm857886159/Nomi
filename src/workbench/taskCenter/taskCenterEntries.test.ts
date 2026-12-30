// 面板展示派生的纯函数测试。重点是**可取消性**——那是「不给用户假按钮」的判据。
import { describe, expect, it } from 'vitest'
import i18n from '../../i18n'
import { buildTaskCenterView, formatElapsed, resolveTaskButtonTone, summarizeTaskCenterGeneration } from './taskCenterEntries'
import { TASK_CENTER_GROUPS } from './taskCenterProjection'
import { encodeStructuredErrorMessage } from '../../../electron/vendor/vendorHttp'
import type { GenerationQueueBatch, GenerationQueueEntry } from '../generationCanvas/runner/generationQueueStore'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'

function entry(patch: Partial<GenerationQueueEntry> & { nodeId: string }): GenerationQueueEntry {
  return {
    id: `b1:${patch.nodeId}`,
    batchId: 'b1',
    waveIndex: 0,
    state: 'queued',
    enqueuedAt: 1000,
    ...patch,
  } as GenerationQueueEntry
}

function node(id: string, patch: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode {
  return { id, kind: 'image', title: `镜头 ${id}`, status: 'idle', ...patch } as GenerationCanvasNode
}

const batches: Record<string, GenerationQueueBatch> = {
  b1: { id: 'b1', projectId: 'project-test', createdAt: 0, total: 3, cancelRequested: false, paused: false, consecutiveFailures: 0 },
}

it('unknown/in-flight history rows cannot offer ordinary retry; bulk retry reads the same action decision', () => {
  const unknown = 'NOMI_ERR::submission-unknown::The provider did not confirm this submission'
  const inFlight = encodeStructuredErrorMessage({ code: 'node_generation_in_flight' }, 'node_generation_in_flight')
  const view = buildTaskCenterView({ entries: [
    entry({ id: 'old-quota', nodeId: 'unknown', state: 'error', error: '429 concurrency limit exceeded' }),
    entry({ nodeId: 'unknown', state: 'error', error: unknown }),
    entry({ nodeId: 'flight', state: 'error', error: inFlight }),
    entry({ nodeId: 'quota', state: 'error', error: '429 concurrency limit exceeded' }),
  ], batches, nodes: [node('unknown', { status: 'error', error: unknown }), node('flight', { status: 'error', error: inFlight }), node('quota', { status: 'error', error: '429 concurrency limit exceeded' })], fallbackTitle: 'Shot', now: 2000 })
  expect(view.rows.filter(row => row.nodeId !== 'quota').every(row => row.action === null)).toBe(true)
  expect(view.rows.find(row => row.nodeId === 'unknown')?.historyAttempts?.every(attempt => attempt.action === null)).toBe(true)
  expect(view.rows.filter(row => row.action?.kind === 'retry_generation').map(row => row.nodeId)).toEqual(['quota'])
  expect(view.summary.failed).toBe(3)
})

const LOCAL_JOB = 'local-00000000-0000-4000-8000-000000000123'

describe('buildTaskCenterView', () => {
  it('offers the same local-process cancel action as the canvas after receipt', () => {
    const view = buildTaskCenterView({ entries: [entry({nodeId:'agy',state:'running'})], batches,
      nodes: [node('agy', {status:'running', progress:{ taskId: LOCAL_JOB, cancel: { via: 'local-job', jobId: LOCAL_JOB }, heartbeat: { phase: 'generating', updatedAt: 0 }, updatedAt: 0 }})], fallbackTitle:'untitled', now:2000 })
    expect(view.rows[0]).toMatchObject({cancel:'interrupt',action:{kind:'interrupt_generation',nodeId:'agy'}})
  })
  it('排队中 = 可免费取消；云端进行中 = 不给取消按钮（提交后停不下来，钱已花）', () => {
    const view = buildTaskCenterView({
      entries: [
        entry({ nodeId: 'q', state: 'queued' }),
        entry({ nodeId: 'cloud', state: 'running', startedAt: 1000 }),
      ],
      batches,
      nodes: [node('q'), node('cloud', { status: 'running', progress: { heartbeat: { phase: 'generating', updatedAt: 0 }, updatedAt: 0 } as never })],
      fallbackTitle: '未命名',
      now: 2000,
    })
    expect(view.rows.find((row) => row.nodeId === 'q')?.cancel).toBe('free')
    expect(view.rows.find((row) => row.nodeId === 'cloud')?.cancel).toBe('none')
  })

  it('ComfyUI 本地进行中 = 可真中断（判据与 NodeGeneratingOverlay 同源：comfyui-* phase）', () => {
    const view = buildTaskCenterView({
      entries: [entry({ nodeId: 'local', state: 'running', startedAt: 1000 })],
      batches,
      nodes: [node('local', { status: 'running', progress: { cancel: { via: 'comfyui-interrupt', promptId: 'prompt-local' }, report: { phase: 'comfyui-node', updatedAt: 0 }, updatedAt: 0 } })],
      fallbackTitle: '未命名',
      now: 2000,
    })
    expect(view.rows[0]?.cancel).toBe('interrupt')
  })

  it('「可找回」不当成失败：不进 failed 计数，行文案走另一支', () => {
    const view = buildTaskCenterView({
      entries: [
        entry({ nodeId: 'recov', state: 'error', startedAt: 1000, endedAt: 1500 }),
        entry({ nodeId: 'dead', state: 'error', startedAt: 1000, endedAt: 1200 }),
      ],
      batches,
      nodes: [node('recov', { status: 'recoverable' }), node('dead', { status: 'error' })],
      fallbackTitle: '未命名',
      now: 2000,
    })
    expect(view.rows.find((row) => row.nodeId === 'recov')?.recoverable).toBe(true)
    expect(view.summary.failed).toBe(1)
  })

  // 2026-09-25 用户截图：「小鹿 等待超时 · 上游可能仍在跑，可重新拉取」被放在「已完成 5」下面。
  it('等待超时（可重新拉取）不算已完成：进「等你处理」组，行上摆出「重新拉取」（查询），不挂付费重试', () => {
    const view = buildTaskCenterView({
      entries: [entry({ nodeId: 'deer', state: 'error', startedAt: 1000, endedAt: 1500 })],
      batches,
      nodes: [node('deer', { status: 'recoverable' })],
      fallbackTitle: '未命名',
      now: 2000,
    })
    expect(view.rows[0]).toMatchObject({ group: 'attention', recoverable: true, action: { kind: 'recover_generation', nodeId: 'deer' } })
    expect(view.summary).toMatchObject({ attention: 1, failed: 0 })
  })

  it('分组顺序：等你处理排最上面，然后进行中、排队中、已完成（样张 2026-09-25 D1-A）', () => {
    expect(TASK_CENTER_GROUPS).toEqual(['attention', 'running', 'queued', 'done'])
    const view = buildTaskCenterView({
      entries: [
        entry({ nodeId: 'run', state: 'running', startedAt: 1000 }),
        entry({ nodeId: 'deer', state: 'error', startedAt: 1, endedAt: 2 }),
      ],
      batches,
      nodes: [node('run', { status: 'running' }), node('deer', { status: 'recoverable' })],
      fallbackTitle: '未命名',
      now: 2000,
    })
    expect(view.rows.map((row) => row.group)).toEqual(['attention', 'running'])
  })

  it('调度结束后以节点为准：重新拉取中 = 进行中；拉到了 = 成功；都不会翻成「生成失败 + 重试」', () => {
    const fetching = buildTaskCenterView({
      entries: [entry({ nodeId: 'deer', state: 'error', startedAt: 1000, endedAt: 1500 })],
      batches,
      nodes: [node('deer', { status: 'running', progress: { heartbeat: { phase: 'still-generating', updatedAt: 0 }, updatedAt: 0 } as never })],
      fallbackTitle: '未命名',
      now: 2000,
    })
    expect(fetching.rows[0]).toMatchObject({ group: 'running' })
    expect(fetching.rows[0]?.action?.kind).not.toBe('retry_generation')
    const recovered = buildTaskCenterView({
      entries: [entry({ nodeId: 'deer', state: 'error', startedAt: 1000, endedAt: 1500 })],
      batches,
      nodes: [node('deer', { status: 'success' })],
      fallbackTitle: '未命名',
      now: 2000,
    })
    expect(recovered.rows[0]).toMatchObject({ group: 'done', outcome: 'success', action: null })
    expect(recovered.summary.failed).toBe(0)
  })

  it('同一节点更早的那条折叠进 historyAttempts 且按它自己的结局记（只有最新一条以节点为准）', () => {
    const view = buildTaskCenterView({
      entries: [
        entry({ id: 'b1:old', nodeId: 'n', state: 'error', startedAt: 1, endedAt: 2 }),
        entry({ id: 'b2:new', batchId: 'b2', nodeId: 'n', state: 'success', startedAt: 3, endedAt: 4 }),
      ],
      batches,
      nodes: [node('n', { status: 'success' })],
      fallbackTitle: '未命名',
      now: 2000,
    })
    expect(view.rows).toHaveLength(1)
    expect(view.rows[0]).toMatchObject({ id: 'b2:new', group: 'done', outcome: 'success', attemptCount: 2 })
    expect(view.rows[0]?.historyAttempts).toEqual([
      expect.objectContaining({ id: 'b1:old', attemptIndex: 1, outcome: 'error' }),
    ])
  })

  it('分组排序：进行中 → 排队中（按波次）→ 已完成（新的在前）', () => {
    const view = buildTaskCenterView({
      entries: [
        entry({ nodeId: 'done1', state: 'success', startedAt: 1, endedAt: 2 }),
        entry({ nodeId: 'wave2', state: 'queued', waveIndex: 1 }),
        entry({ nodeId: 'run', state: 'running', startedAt: 1000 }),
        entry({ nodeId: 'wave1', state: 'queued', waveIndex: 0 }),
        entry({ nodeId: 'done2', state: 'success', startedAt: 3, endedAt: 4 }),
      ],
      batches,
      nodes: ['done1', 'wave2', 'run', 'wave1', 'done2'].map((id) => node(id)),
      fallbackTitle: '未命名',
      now: 2000,
    })
    expect(view.rows.map((row) => row.nodeId)).toEqual(['run', 'wave1', 'wave2', 'done2', 'done1'])
  })

  it('汇总统计与「可取消个数」', () => {
    const view = buildTaskCenterView({
      entries: [
        entry({ nodeId: 'a', state: 'running', startedAt: 1000 }),
        entry({ nodeId: 'b', state: 'queued' }),
        entry({ nodeId: 'c', state: 'queued' }),
        entry({ nodeId: 'd', state: 'error', startedAt: 1, endedAt: 2 }),
      ],
      batches,
      nodes: ['a', 'b', 'c', 'd'].map((id) => node(id, id === 'd' ? { status: 'error' } : {})),
      fallbackTitle: '未命名',
      now: 2000,
    })
    expect(view.summary).toMatchObject({ running: 1, queued: 2, failed: 1, cancellable: 2 })
  })

  it('刹车中的批次会被面板顶到横幅（pausedBatchId）', () => {
    const view = buildTaskCenterView({
      entries: [entry({ nodeId: 'a', state: 'queued' })],
      batches: { b1: { ...batches.b1, paused: true, consecutiveFailures: 3 } },
      nodes: [node('a')],
      fallbackTitle: '未命名',
      now: 2000,
    })
    expect(view.summary.pausedBatchId).toBe('b1')
  })

  it('节点没标题时回落到占位，不出现空白行', () => {
    const view = buildTaskCenterView({
      entries: [entry({ nodeId: 'x', state: 'queued' })],
      batches,
      nodes: [node('x', { title: '   ' })],
      fallbackTitle: '未命名镜头',
      now: 2000,
    })
    expect(view.rows[0]?.title).toBe('未命名镜头')
  })
})

it.each([
  ['NOMI_ERR::custom-script-failed?%7B%22subject%22%3A%22boom%22%7D:: boom', { kind: 'retry_generation', nodeId: 'n', lead: 'open-script', leadContext: 'fixElsewhere' }],
  ['NOMI_ERR::api-key-missing?%7B%22subject%22%3A%22Acme%22%7D:: no key', { kind: 'retry_generation', nodeId: 'n', lead: 'open-model-access', leadContext: 'apiKey' }],
  ['NOMI_ERR::reference-limit-exceeded?%7B%22max%22%3A1%2C%22count%22%3A2%7D:: too many', { kind: 'fix_failure', nodeId: 'n', lead: 'edit-references' }],
])('发送前拦下的行：能去别处修好的带重试，要改参考的只摆领头动作（%s）', (error, action) => {
  const queued = entry({ nodeId: 'n', state: 'error', error })
  const persisted = node('n', { status: 'error', error, runs: [{ id: 'failed', status: 'error', error, startedAt: 1000, updatedAt: 1500 }] })
  for (const view of [
    buildTaskCenterView({ entries: [queued], batches, nodes: [node('n', { status: 'error', error })], fallbackTitle: 'Shot', now: 2000 }),
    buildTaskCenterView({ entries: [], batches, nodes: [persisted], fallbackTitle: 'Shot', now: 2000 }),
  ]) {
    expect(view.rows[0]?.action).toEqual(action)
    expect(view.rows[0]?.attemptCount).toBe(0)
  }
})

it('本机拦下的旧记录仍可查，不增加后来那次生成的尝试次数', () => {
  const error = 'NOMI_ERR::api-key-missing:: no key'
  const view = buildTaskCenterView({
    entries: [
      entry({ id: 'local', nodeId: 'n', state: 'error', error, endedAt: 1200 }),
      entry({ id: 'later', nodeId: 'n', state: 'running', enqueuedAt: 1300 }),
    ],
    batches, nodes: [node('n', { status: 'running' })], fallbackTitle: 'Shot', now: 2000,
  })
  expect(view.rows[0]).toMatchObject({ id: 'later', attemptCount: 1, historyAttempts: [{ id: 'local', outcome: 'error' }] })
  expect(view.rows[0].historyAttempts?.[0].attemptIndex).toBeUndefined()
})

it('服务商已发回任务号，后续读结果缺连接仍记为一次真实尝试', () => {
  const view = buildTaskCenterView({
    entries: [entry({ id: 'later', nodeId: 'n', state: 'running', enqueuedAt: 1500 })],
    nodes: [node('n', { status: 'running', runs: [{
      id: 'submitted', status: 'error', taskId: 'accepted', error: 'NOMI_ERR::api-key-missing:: no key',
      startedAt: 1000, updatedAt: 1200,
    }] })],
    batches, fallbackTitle: 'Shot', now: 2000,
  })
  expect(view.rows[0]).toMatchObject({ id: 'later', attemptCount: 2, historyAttempts: [{ attemptIndex: 1 }] })
})

it('原卡已删，队列旧失败仍有记录，但不能成为重试目标', () => {
  const view = buildTaskCenterView({ entries: [entry({ nodeId: 'gone', state: 'error', error: 'HTTP 500 upstream' })],
    batches, nodes: [], fallbackTitle: 'Shot', now: 2000 })
  expect(view.rows[0]).toMatchObject({ nodeId: 'gone', outcome: 'error', action: null })
})

describe('resolveTaskButtonTone', () => {
  it('没结束的（在跑 / 排队 / 等你处理）→ busy；都结束了有失败 → failed；否则安静', () => {
    expect(resolveTaskButtonTone({ running: 1, queued: 0, attention: 0, failed: 0, cancellable: 0 })).toBe('busy')
    expect(resolveTaskButtonTone({ running: 0, queued: 2, attention: 0, failed: 3, cancellable: 2 })).toBe('busy')
    expect(resolveTaskButtonTone({ running: 0, queued: 0, attention: 1, failed: 0, cancellable: 0 })).toBe('busy')
    expect(resolveTaskButtonTone({ running: 0, queued: 0, attention: 0, failed: 2, cancellable: 0 })).toBe('failed')
    expect(resolveTaskButtonTone({ running: 0, queued: 0, attention: 0, failed: 0, cancellable: 0 })).toBe('idle')
  })
})

describe('formatElapsed', () => {
  it('分:秒，秒补零；非法值给空串', () => {
    expect(formatElapsed(84_000)).toBe('1:24')
    expect(formatElapsed(9_000)).toBe('0:09')
    expect(formatElapsed(undefined)).toBe('')
    expect(formatElapsed(-1)).toBe('')
  })
})

describe('settled attempts retain their own outcome during regeneration', () => {
  it.each(['success', 'error', 'cancelled'] as const)('%s never borrows the newer attempt narration', (state) => {
    const view = buildTaskCenterView({
      entries: [entry({ nodeId: 'n1', state, id: 'old', endedAt: 1500 }), entry({ nodeId: 'n1', state: 'running', id: 'new', enqueuedAt: 2000 })],
      batches, nodes: [node('n1', { status: 'running', progress: { heartbeat: { phase: 'generating', updatedAt: 2000 }, updatedAt: 2000 } })],
      fallbackTitle: '图片', now: 22000,
    })
    expect(view.rows).toHaveLength(1)
    expect(view.rows[0]).toMatchObject({ id: 'new', attemptCount: 2 })
    expect(view.rows[0]?.phaseText).toBe('还在出')
    expect(view.rows[0]?.historyAttempts?.[0]?.id).toBe('old')
    expect(view.rows[0]?.historyAttempts?.[0]?.phaseText).not.toContain('生成中')
  })
})

describe('出高清那一行按样片号认（D-1126-sd-hd-retry-route）', () => {
  const HOUR = 3_600_000
  const T0 = 1_800_000_000_000

  it('同一笔运行从队列切到持久化记录后，仍以运行进度为准，且只有最新一笔能中断', () => {
    const nodes = [node('local', {
      status: 'running',
      progress: { taskId: LOCAL_JOB, cancel: { via: 'local-job', jobId: LOCAL_JOB }, report: { percent: 80, updatedAt: T0 }, updatedAt: T0 },
      runs: [
        { id: 'current', status: 'running', startedAt: T0, updatedAt: T0, progress: { report: { percent: 40, updatedAt: T0 }, updatedAt: T0 } },
        { id: 'older', status: 'running', startedAt: T0 - 500, updatedAt: T0 - 500 },
      ],
    })]
    const live = entry({ nodeId: 'local', state: 'running', startedAt: T0 })
    for (const entries of [[live], []]) {
      const view = buildTaskCenterView({ entries, batches, nodes, fallbackTitle: 'Shot', now: T0 + 1000 })
      expect(view.rows).toHaveLength(1)
      expect(view.rows[0]).toMatchObject({
        id: entries.length ? live.id : 'run:current', percent: 40, elapsedMs: 1000, cancel: 'interrupt',
        action: { kind: 'interrupt_generation', nodeId: 'local' }, attemptCount: 2,
        historyAttempts: [{ id: 'run:older', action: null }],
      })
      expect(view.summary.running).toBe(1)
      expect(view.summary).not.toHaveProperty('overallProgressPercent')
    }
  })
  const sample = {
    id: 's1', type: 'video', url: 'nomi-local://asset/p/s1.mp4', taskId: 'draft-1', model: 'doubao-seedance-2.5-sample', createdAt: T0,
    provenance: { provider: 'apimart', timestamp: T0, params: { extras: { archetype: { id: 'seedance-2.5-apimart-sample', modeId: 'text_to_video' }, modelKey: 'doubao-seedance-2.5-sample', modelVendor: 'apimart' } } },
  }
  const finalAt = (createdAt: number) => ({
    id: `f-${createdAt}`, type: 'video', url: 'nomi-local://asset/p/f.mp4', taskId: 'final-task', createdAt,
    provenance: { provider: 'apimart', timestamp: createdAt, params: { extras: { archetype: { id: 'seedance-2.5-apimart-sample', modeId: 'sample-final' }, draft_task_id: 'draft-1', resolution: '1080p' } } },
  })
  const sampleNode = (patch: Partial<GenerationCanvasNode> = {}) => node('v', { kind: 'video', status: 'success', result: sample, history: [], ...patch } as Partial<GenerationCanvasNode>)
  const hdRow = (patch: Partial<GenerationQueueEntry> = {}) => entry({ id: 'hd', batchId: 'b1', nodeId: 'v', state: 'error', error: 'HTTP 500 upstream', enqueuedAt: T0 + HOUR, draftTaskId: 'draft-1', ...patch })

  it('节点照成功画，这一行仍是失败；「重试」只带样片号和清晰度', () => {
    const view = buildTaskCenterView({ entries: [hdRow()], batches, nodes: [sampleNode()], fallbackTitle: 'Shot', now: T0 + 2 * HOUR })
    expect(view.rows[0]).toMatchObject({ group: 'done', outcome: 'error' })
    expect(view.rows[0].action).toEqual({ kind: 'retry_one_off', nodeId: 'v', run: { sampleFinal: { draftTaskId: 'draft-1', resolution: '1080p' } } })
    expect(view.summary.failed).toBe(1)
  })

  it('同一样片的 4k 失败按原档重试，非法档不能偷偷改成默认档', () => {
    const retry = (sampleFinalResolution: string) => {
      const row = { ...hdRow(), sampleFinalResolution }
      return buildTaskCenterView({ entries: [row], batches, nodes: [sampleNode()], fallbackTitle: 'Shot', now: T0 + 2 * HOUR }).rows[0].action
    }
    expect(retry('4k')).toEqual({ kind: 'retry_one_off', nodeId: 'v', run: { sampleFinal: { draftTaskId: 'draft-1', resolution: '4k' } } })
    expect(retry('2160p')).toBeNull()
  })

  it('同号 1080p 找回不能冲掉 4k 失败，队列与重开仍认同一档', () => {
    const start = T0 + HOUR
    const failed = (id: string, startedAt: number, completedAt: number) => ({
      id, status: 'error' as const, startedAt, updatedAt: completedAt, completedAt, error: 'HTTP 500 upstream',
      attempt: { vendorKey: 'apimart', modelKey: sample.model, draftTaskId: sample.taskId, sampleFinalResolution: id },
    })
    // 离入队时间最近的是另一档。不能把那次运行配给 4k 队列行。
    const runs = [failed('4k', start + 500, start + 1000), failed('1080p', start, start + 200)]
    const source = sampleNode({ history: [finalAt(T0 + 2 * HOUR)], runs } as Partial<GenerationCanvasNode>)
    for (const entries of [[hdRow({ sampleFinalResolution: '4k' })], []]) {
      const view = buildTaskCenterView({ entries, batches, nodes: [source], fallbackTitle: 'Shot', now: T0 + 3 * HOUR })
      expect(view.rows).toHaveLength(1)
      expect(view.rows[0]).toMatchObject({
        id: entries.length ? 'hd' : 'run:4k', outcome: 'error',
        action: { kind: 'retry_one_off', nodeId: 'v', run: { sampleFinal: { draftTaskId: 'draft-1', resolution: '4k' } } },
        historyAttempts: [{ id: 'run:1080p', outcome: 'success', action: null }],
      })
      expect(view.summary.failed).toBe(entries.length ? 1 : 0)
      expect(summarizeTaskCenterGeneration({ entries, batches, nodes: [source] }).failed).toBe(view.summary.failed)
    }
  })

  it('旧高清因缺密钥被拦，不能借后来的普通失败生成一颗高清重试按钮', () => {
    const blocked = hdRow({ error: 'NOMI_ERR::api-key-missing:: no key' })
    const error = '429 concurrency limit exceeded'
    const later = entry({ id: 'later', nodeId: 'v', state: 'error', error, enqueuedAt: T0 + 3 * HOUR })
    const view = buildTaskCenterView({ entries: [blocked, later], batches, nodes: [sampleNode({ status: 'error', error })], fallbackTitle: 'Shot', now: T0 + 4 * HOUR })
    expect(view.rows[0].action).toEqual({ kind: 'retry_generation', nodeId: 'v' })
    expect(view.rows[0].historyAttempts?.[0]).toMatchObject({ id: 'hd', action: null })
  })

  it('更早的出高清失败行（之后又照常生成过）折叠进历史记录但仍保留只走再出高清，不走普通重试', () => {
    const later = entry({ id: 'later', batchId: 'b1', nodeId: 'v', state: 'success', enqueuedAt: T0 + 3 * HOUR })
    const view = buildTaskCenterView({ entries: [hdRow(), later], batches, nodes: [sampleNode()], fallbackTitle: 'Shot', now: T0 + 4 * HOUR })
    expect(view.rows).toHaveLength(1)
    expect(view.rows[0]?.historyAttempts?.find((attempt) => attempt.id === 'hd')?.action).toEqual({
      kind: 'retry_one_off',
      nodeId: 'v',
      run: { sampleFinal: { draftTaskId: 'draft-1', resolution: '1080p' } },
    })
  })

  it('样片过期 / 不在了：如实留着失败，不给任何重试（不退回重新出样片）', () => {
    const expired = buildTaskCenterView({ entries: [hdRow()], batches, nodes: [sampleNode()], fallbackTitle: 'Shot', now: T0 + 168 * HOUR })
    expect(expired.rows[0]).toMatchObject({ outcome: 'error', action: null })
    const gone = buildTaskCenterView({ entries: [hdRow()], batches, nodes: [sampleNode({ result: undefined })], fallbackTitle: 'Shot', now: T0 + 2 * HOUR })
    expect(gone.rows[0]).toMatchObject({ outcome: 'error', action: null })
  })

  it('这次的高清版后来到了（找回）→ 这一行算成；更早出过的高清版不算', () => {
    const landed = buildTaskCenterView({ entries: [hdRow()], batches, nodes: [sampleNode({ history: [finalAt(T0 + 2 * HOUR)] } as Partial<GenerationCanvasNode>)], fallbackTitle: 'Shot', now: T0 + 3 * HOUR })
    expect(landed.rows[0]).toMatchObject({ group: 'done', outcome: 'success' })
    const older = buildTaskCenterView({ entries: [hdRow()], batches, nodes: [sampleNode({ history: [finalAt(T0 + HOUR / 2)] } as Partial<GenerationCanvasNode>)], fallbackTitle: 'Shot', now: T0 + 3 * HOUR })
    expect(older.rows[0]).toMatchObject({ outcome: 'error' })
  })

  it('FLUX 历史失败按原 hd 重试，不能交给现在的另一个连接', () => {
    const key = 'flux-3-video-sample'
    const result = {
      ...sample, model: key,
      provenance: { provider: 'apimart', timestamp: T0, params: { extras: { modelKey: key, archetype: { id: key, modeId: 't2v' } } } },
    }
    const action = (vendorKey: string) => {
      const attempt = { vendorKey, modelKey: key, draftTaskId: sample.taskId, sampleFinalResolution: 'hd' }
      const runs = [{ id: 'hd', status: 'error' as const, startedAt: T0 + HOUR, updatedAt: T0 + HOUR, error: 'HTTP 500 upstream', attempt }]
      const source = sampleNode({ result, runs } as Partial<GenerationCanvasNode>)
      return buildTaskCenterView({ entries: [], batches, nodes: [source], fallbackTitle: 'Shot', now: T0 + 2 * HOUR }).rows[0].action
    }
    expect(action('apimart')).toEqual({ kind: 'retry_one_off', nodeId: 'v', run: { sampleFinal: { draftTaskId: 'draft-1', resolution: 'hd' } } })
    expect(action('apimart--other')).toBeNull()
  })

  it('改一块没成：再发同一份；重开以后那一份不在了就不给重试，不退成整张重画', () => {
    const regionEdit = { source: { resultId: 'v1', url: 'nomi-local://asset/p/v1.png', width: 4, height: 4 } } as unknown as GenerationQueueEntry['regionEdit']
    const run = { id: 'r', status: 'error', startedAt: T0, updatedAt: T0, error: 'HTTP 500 upstream', attempt: { editedFrom: 'v1' } }
    const edited = (status: GenerationCanvasNode['status']) => node('p', { kind: 'image', status, runs: [run] } as Partial<GenerationCanvasNode>)
    const live = buildTaskCenterView({ entries: [entry({ nodeId: 'p', state: 'error', error: 'HTTP 500 upstream', regionEdit })], batches, nodes: [edited('success')], fallbackTitle: 'Shot', now: T0 })
    expect(live.rows[0].action).toEqual({ kind: 'retry_one_off', nodeId: 'p', run: { regionEdit } })
    const reopened = buildTaskCenterView({ entries: [], batches, nodes: [edited('error')], fallbackTitle: 'Shot', now: T0 })
    expect(reopened.rows[0]).toMatchObject({ outcome: 'error', action: null })
  })

  it('反例：普通失败行照旧是普通重试', () => {
    const view = buildTaskCenterView({ entries: [entry({ nodeId: 'p', state: 'error', error: 'HTTP 500 upstream' })], batches, nodes: [node('p', { status: 'error', error: 'HTTP 500 upstream' })], fallbackTitle: 'Shot', now: T0 })
    expect(view.rows[0].action).toEqual({ kind: 'retry_generation', nodeId: 'p' })
  })
})

describe('持久化 node.runs[] 合流去重与重开项目不失忆', () => {
  const HOUR = 3_600_000
  const T0 = 1_800_000_000_000

  it('关窗重开或切回项目（entries 为空）时，从 node.runs[] 完整恢复待找回、已完成实扣积分、失败 0 积分与样片有效期', () => {
    const sampleDraft = {
      id: 'res-sample',
      type: 'video' as const,
      url: 'nomi-local://asset/p/sample.mp4',
      taskId: 'task-sample-1',
      model: 'doubao-seedance-2.5-sample',
      createdAt: T0,
      remoteExpiresAt: T0 + 6 * HOUR,
      settledCredits: 1.5,
      provenance: {
        provider: 'apimart',
        timestamp: T0,
        cost: { amount: 1.5, currency: 'credits', unit: 'actual' as const },
        params: { extras: { archetype: { id: 'seedance-2.5-apimart-sample', modeId: 'text_to_video' }, modelKey: 'doubao-seedance-2.5-sample', modelVendor: 'apimart' } },
      },
    }
    const view = buildTaskCenterView({
      projectId: 'project-test',
      entries: [],
      batches: {},
      nodes: [
        node('n-recov', {
          status: 'recoverable',
          runs: [{ id: 'run-recov', status: 'recoverable', taskId: 'task-r1', startedAt: T0 + 1000, updatedAt: T0 + 5000 }],
        }),
        node('n-sample-ok', {
          kind: 'video',
          status: 'success',
          result: sampleDraft,
          runs: [{ id: 'run-ok', status: 'success', taskId: 'task-sample-1', resultId: 'res-sample', settledCredits: 1.5, remoteExpiresAt: T0 + 6 * HOUR, startedAt: T0, updatedAt: T0 + 3000, completedAt: T0 + 3000 }],
        }),
        node('n-refund', {
          status: 'error',
          error: 'HTTP 500 upstream',
          runs: [{ id: 'run-err', status: 'error', taskId: 'task-err-1', error: 'HTTP 500 upstream', settledCredits: 0, startedAt: T0 + 2000, updatedAt: T0 + 4000, completedAt: T0 + 4000 }],
        }),
      ],
      fallbackTitle: 'Shot',
      now: T0 + HOUR,
    })

    expect(view.rows.map((r) => [r.nodeId, r.group, r.outcome ?? null])).toEqual([
      ['n-recov', 'attention', 'error'],
      ['n-refund', 'done', 'error'],
      ['n-sample-ok', 'done', 'success'],
    ])
    expect(view.rows.find((r) => r.nodeId === 'n-recov')?.action).toEqual({ kind: 'recover_generation', nodeId: 'n-recov' })
    expect(view.rows.find((r) => r.nodeId === 'n-sample-ok')).toMatchObject({
      settledCredits: 1.5,
      sampleExpiry: { kind: 'days', count: 6, warning: false },
    })
    expect(view.rows.find((r) => r.nodeId === 'n-refund')).toMatchObject({
      settledCredits: 0,
      action: { kind: 'retry_generation', nodeId: 'n-refund' },
    })
  })

  it('会话内活跃队列条目与 node.runs[] 合流不重行，且按 projectId 隔离其它项目的排队与刹车', () => {
    const view = buildTaskCenterView({
      projectId: 'project-a',
      entries: [
        entry({ id: 'ba:n1', batchId: 'ba', nodeId: 'n1', state: 'success', enqueuedAt: 1000, startedAt: 1010, endedAt: 2000 }),
        entry({ id: 'bb:other', batchId: 'bb', nodeId: 'other-proj-node', state: 'queued', enqueuedAt: 1200 }),
      ],
      batches: {
        ba: { id: 'ba', projectId: 'project-a', createdAt: 1000, total: 1, cancelRequested: false, paused: false, consecutiveFailures: 0, canvasRunRecordIds: { n1: 'run-live-1' } },
        bb: { id: 'bb', projectId: 'project-b', createdAt: 1200, total: 1, cancelRequested: false, paused: true, consecutiveFailures: 3 },
      },
      nodes: [
        node('n1', {
          status: 'success',
          runs: [
            { id: 'run-live-1', status: 'success', taskId: 't-live', settledCredits: 0.8, startedAt: 1015, updatedAt: 2000, completedAt: 2000 },
            { id: 'run-history-0', status: 'error', taskId: 't-old', error: 'HTTP 500', settledCredits: 0, startedAt: 100, updatedAt: 200, completedAt: 200 },
          ],
        }),
      ],
      fallbackTitle: 'Shot',
      now: 3000,
    })

    expect(view.rows.some((r) => r.nodeId === 'other-proj-node')).toBe(false)
    expect(view.summary.pausedBatchId).toBeUndefined()
    expect(view.rows.filter((r) => r.nodeId === 'n1')).toHaveLength(1)
    expect(view.rows[0]).toMatchObject({ id: 'ba:n1', outcome: 'success', settledCredits: 0.8, attemptCount: 2 })
    expect(view.rows[0]?.historyAttempts).toEqual([
      expect.objectContaining({ id: 'run:run-history-0', attemptIndex: 1, outcome: 'error', settledCredits: 0, action: null }),
    ])
    expect(view.summary.failed).toBe(0)
    expect(resolveTaskButtonTone(view.summary)).toBe('idle')
  })

  it('节点先失败（0 积分退回）后重试成功（1.5 积分）：一镜一行折叠历史两笔账目，summary.failed === 0，顶栏安静且旧失败不挂重试', () => {
    const nodes = [
      node('n-retried', {
        status: 'success',
        runs: [
          { id: 'run-2-ok', status: 'success', taskId: 't-ok', settledCredits: 1.5, startedAt: T0 + 2000, updatedAt: T0 + 4000, completedAt: T0 + 4000 },
          { id: 'run-1-fail', status: 'error', taskId: 't-fail', error: 'HTTP 500 upstream', settledCredits: 0, startedAt: T0 + 1000, updatedAt: T0 + 1500, completedAt: T0 + 1500 },
        ],
      }),
    ]
    const sessionEntries = [
      entry({ id: 'b1:n-retried', batchId: 'b1', nodeId: 'n-retried', state: 'error', error: 'HTTP 500 upstream', enqueuedAt: T0 + 900, startedAt: T0 + 1000, endedAt: T0 + 1500 }),
      entry({ id: 'b2:n-retried', batchId: 'b2', nodeId: 'n-retried', state: 'success', enqueuedAt: T0 + 1900, startedAt: T0 + 2000, endedAt: T0 + 4000 }),
    ]
    const sessionBatches: Record<string, GenerationQueueBatch> = {
      b1: { id: 'b1', projectId: 'project-test', createdAt: T0 + 900, total: 1, cancelRequested: false, paused: false, consecutiveFailures: 1, canvasRunRecordIds: { 'n-retried': 'run-1-fail' } },
      b2: { id: 'b2', projectId: 'project-test', createdAt: T0 + 1900, total: 1, cancelRequested: false, paused: false, consecutiveFailures: 0, canvasRunRecordIds: { 'n-retried': 'run-2-ok' } },
    }
    const inSession = buildTaskCenterView({ projectId: 'project-test', entries: sessionEntries, batches: sessionBatches, nodes, fallbackTitle: 'Shot', now: T0 + 5000 })
    const fastInSession = summarizeTaskCenterGeneration({ projectId: 'project-test', entries: sessionEntries, batches: sessionBatches, nodes })
    expect(inSession.summary).toEqual(fastInSession)
    expect(inSession.summary.failed).toBe(0)
    expect(resolveTaskButtonTone(inSession.summary)).toBe('idle')
    expect(inSession.rows).toHaveLength(1)
    expect(inSession.rows[0]).toMatchObject({ outcome: 'success', settledCredits: 1.5, attemptCount: 2 })
    expect(inSession.rows[0]?.historyAttempts).toEqual([
      expect.objectContaining({ attemptIndex: 1, outcome: 'error', settledCredits: 0, action: null }),
    ])
    expect(inSession.todayLedger).toEqual({ spentCredits: 1.5, refundedCount: 1, hasReceipts: true })

    // 关窗重开（entries 为空）：同样折叠保留两笔账目，不把顶栏锁成红灯，旧失败不挂重试按钮
    const reopened = buildTaskCenterView({ projectId: 'project-test', entries: [], batches: {}, nodes, fallbackTitle: 'Shot', now: T0 + 6000 })
    const fastReopened = summarizeTaskCenterGeneration({ projectId: 'project-test', entries: [], batches: {}, nodes })
    expect(reopened.summary).toEqual(fastReopened)
    expect(reopened.summary.failed).toBe(0)
    expect(resolveTaskButtonTone(reopened.summary)).toBe('idle')
    expect(reopened.rows).toHaveLength(1)
    expect(reopened.rows[0]?.historyAttempts).toEqual([
      expect.objectContaining({ id: 'run:run-1-fail', attemptIndex: 1, outcome: 'error', settledCredits: 0, action: null }),
    ])
  })

  it('已完成未过期样片提供「出高清」动作、已过期不给；活跃批次保留单镜进度与今日账单', () => {
    const sampleDraft = {
      id: 'res-sample-hd',
      type: 'video' as const,
      url: 'nomi-local://asset/p/sample.mp4',
      thumbnailUrl: 'nomi-local://asset/p/sample-poster.jpg',
      taskId: 'task-sample-hd-1',
      model: 'doubao-seedance-2.5-sample',
      createdAt: T0,
      remoteExpiresAt: T0 + 6 * HOUR,
      settledCredits: 0.8,
      provenance: {
        provider: 'apimart',
        timestamp: T0,
        cost: { amount: 0.8, currency: 'credits', unit: 'actual' as const },
        params: { extras: { archetype: { id: 'seedance-2.5-apimart-sample', modeId: 'text_to_video' }, modelKey: 'doubao-seedance-2.5-sample', modelVendor: 'apimart' } },
      },
    }
    const batchMap: Record<string, GenerationQueueBatch> = {
      b6: { id: 'b6', projectId: 'project-test', createdAt: T0, total: 3, cancelRequested: false, paused: false, consecutiveFailures: 0 },
    }
    const nodes = [
      node('s-sample', {
        kind: 'video',
        status: 'success',
        result: sampleDraft,
        runs: [{ id: 'run-s1', status: 'success', taskId: 'task-sample-hd-1', resultId: 'res-sample-hd', settledCredits: 0.8, remoteExpiresAt: T0 + 6 * HOUR, startedAt: T0, updatedAt: T0 + 2000, completedAt: T0 + 2000 }],
      }),
      node('s-running', {
        kind: 'image',
        status: 'running',
        progress: { heartbeat: { phase: 'generating', updatedAt: T0 + 5000 }, report: { percent: 60, updatedAt: T0 + 5000 }, updatedAt: T0 + 5000 },
      }),
      node('s-queued', { kind: 'image', status: 'idle' }),
      node('s-yesterday', {
        kind: 'image',
        status: 'success',
        runs: [{ id: 'run-yday', status: 'success', taskId: 't-old', settledCredits: 9.9, startedAt: T0 - 30 * HOUR, updatedAt: T0 - 30 * HOUR, completedAt: T0 - 30 * HOUR }],
      }),
    ]
    const liveEntries = [
      entry({ id: 'b6:s-sample', batchId: 'b6', nodeId: 's-sample', state: 'success', enqueuedAt: T0, startedAt: T0, endedAt: T0 + 2000 }),
      entry({ id: 'b6:s-running', batchId: 'b6', nodeId: 's-running', state: 'running', enqueuedAt: T0, startedAt: T0 + 1000 }),
      entry({ id: 'b6:s-queued', batchId: 'b6', nodeId: 's-queued', state: 'queued', enqueuedAt: T0 }),
    ]
    const view = buildTaskCenterView({ projectId: 'project-test', entries: liveEntries, batches: batchMap, nodes, fallbackTitle: 'Shot', now: T0 + HOUR })
    const fast = summarizeTaskCenterGeneration({ projectId: 'project-test', entries: liveEntries, batches: batchMap, nodes })
    expect(view.summary).toEqual(fast)
    expect(view.summary).toMatchObject({ running: 1, queued: 1 })
    expect(view.summary).not.toHaveProperty('overallProgressPercent')
    expect(view.rows.find((row) => row.nodeId === 's-running')?.percent).toBe(60)
    expect(view.rows.find((r) => r.nodeId === 's-sample')).toMatchObject({
      isBatchMember: true,
      batchTotal: 3,
      thumbnailUrl: 'nomi-local://asset/p/sample-poster.jpg',
      action: { kind: 'make_sample_hd', nodeId: 's-sample', sampleFinal: { draftTaskId: 'task-sample-hd-1', resolution: '1080p' } },
    })
    // 今日账单只计今天（0.8），绝不混入昨天的 9.9
    expect(view.todayLedger).toEqual({ spentCredits: 0.8, refundedCount: 0, hasReceipts: true })

    // 重开后，下载链接已过期仍可凭样片号出高清，直到任务到期。
    const reopened = (now: number) => buildTaskCenterView({ projectId: 'project-test', entries: [], batches: {}, nodes: [nodes[0]!], fallbackTitle: 'Shot', now })
    expect(reopened(T0 + 73 * HOUR).rows[0]?.action).toEqual(view.rows.find((r) => r.nodeId === 's-sample')?.action)
    expect(reopened(T0 + 168 * HOUR).rows[0]?.action).toBeNull()
  })

  it('同镜头 60 秒内先失败再重试在跑：失败条目绝不误匹配新在跑 run，折叠历史恰好 1 条不重复', () => {
    const quickNodes = [
      node('n-quick', {
        status: 'running',
        progress: { heartbeat: { phase: 'generating', updatedAt: T0 + 12_000 }, report: { percent: 80, updatedAt: T0 + 12_000 }, updatedAt: T0 + 12_000 },
        runs: [
          { id: 'run-2-running', status: 'running', taskId: 't-2', progress: { heartbeat: { phase: 'generating', updatedAt: T0 + 12_000 }, report: { percent: 80, updatedAt: T0 + 12_000 }, updatedAt: T0 + 12_000 }, startedAt: T0 + 10_000, updatedAt: T0 + 12_000 },
          { id: 'run-1-failed', status: 'error', taskId: 't-1', error: '提示词未通过安全审核 (content_policy_violation)', settledCredits: 0, startedAt: T0 + 1_000, updatedAt: T0 + 3_000, completedAt: T0 + 3_000 },
        ],
      }),
    ]
    const quickEntries = [
      entry({ id: 'b1:n-quick', batchId: 'b1', nodeId: 'n-quick', state: 'error', error: '提示词未通过安全审核 (content_policy_violation)', enqueuedAt: T0 + 900, startedAt: T0 + 1_000, endedAt: T0 + 3_000 }),
      entry({ id: 'b2:n-quick', batchId: 'b2', nodeId: 'n-quick', state: 'running', enqueuedAt: T0 + 9_900, startedAt: T0 + 10_000 }),
    ]
    const quickBatches: Record<string, GenerationQueueBatch> = {
      b1: { id: 'b1', projectId: 'project-test', createdAt: T0 + 900, total: 1, cancelRequested: false, paused: false, consecutiveFailures: 1 },
      b2: { id: 'b2', projectId: 'project-test', createdAt: T0 + 9_900, total: 1, cancelRequested: false, paused: false, consecutiveFailures: 0 },
    }
    const view = buildTaskCenterView({ projectId: 'project-test', entries: quickEntries, batches: quickBatches, nodes: quickNodes, fallbackTitle: 'Shot', now: T0 + 12_000 })
    const fast = summarizeTaskCenterGeneration({ projectId: 'project-test', entries: quickEntries, batches: quickBatches, nodes: quickNodes })
    expect(view.summary).toEqual(fast)
    expect(view.rows).toHaveLength(1)
    expect(view.rows[0]).toMatchObject({ id: 'b2:n-quick', group: 'running', percent: 80, attemptCount: 2 })
    expect(view.rows[0]?.historyAttempts).toHaveLength(1)
    expect(view.rows[0]?.historyAttempts?.[0]).toMatchObject({ attemptIndex: 1, outcome: 'error', settledCredits: 0 })
  })

  it('重开项目时仅存在遗留失败历史：面板保留 0 积分已退回与单行重试，但不永久把全局顶栏锁红', () => {
    const nodes = [
      node('n-legacy-err', {
        status: 'error',
        error: '提示词未通过安全审核 (content_policy_violation)',
        runs: [{ id: 'run-legacy-err', status: 'error', taskId: 't-err', error: '提示词未通过安全审核 (content_policy_violation)', settledCredits: 0, startedAt: T0 + 1000, updatedAt: T0 + 2000, completedAt: T0 + 2000 }],
      }),
    ]
    const reopened = buildTaskCenterView({ projectId: 'project-test', entries: [], batches: {}, nodes, fallbackTitle: 'Shot', now: T0 + 3000 })
    const fastReopened = summarizeTaskCenterGeneration({ projectId: 'project-test', entries: [], batches: {}, nodes })
    expect(reopened.summary).toEqual(fastReopened)
    expect(reopened.summary.failed).toBe(0)
    expect(resolveTaskButtonTone(reopened.summary)).toBe('idle')
    expect(reopened.rows[0]).toMatchObject({ id: 'run:run-legacy-err', outcome: 'error', settledCredits: 0, historical: true })
  })

  it('紧凑行对未分类英文生肉 unknown 报错显示本地化短句，对已分类结构化错误显示本地化分类原因', async () => {
    const prevLang = i18n.language
    try {
      await i18n.changeLanguage('en')
      const enView = buildTaskCenterView({
        projectId: 'project-test',
        entries: [
          entry({ id: 'e-raw', nodeId: 'n-raw', state: 'error', error: 'generation failed upstream (taskId=t1, kind=text_to_image)' }),
          entry({ id: 'e-mod', nodeId: 'n-mod', state: 'error', error: 'Prompt rejected by safety policy (content_policy_violation) (taskId=t2, kind=text_to_image)' }),
        ],
        batches,
        nodes: [
          node('n-raw', { status: 'error', error: 'generation failed upstream (taskId=t1, kind=text_to_image)' }),
          node('n-mod', { status: 'error', error: 'Prompt rejected by safety policy (content_policy_violation) (taskId=t2, kind=text_to_image)' }),
        ],
        fallbackTitle: 'Shot',
        now: T0 + 2000,
      })
      expect(enView.rows.find((r) => r.id === 'e-raw')?.phaseText).toBe(i18n.t('taskCenter.row.failed'))
      expect(enView.rows.find((r) => r.id === 'e-raw')?.phaseText).not.toContain('generation failed upstream')
      expect(enView.rows.find((r) => r.id === 'e-mod')?.phaseText).not.toContain('content_policy_violation')

      await i18n.changeLanguage('zh-CN')
      const zhView = buildTaskCenterView({
        projectId: 'project-test',
        entries: [entry({ id: 'e-raw', nodeId: 'n-raw', state: 'error', error: 'generation failed upstream (taskId=t1, kind=text_to_image)' })],
        batches,
        nodes: [node('n-raw', { status: 'error', error: 'generation failed upstream (taskId=t1, kind=text_to_image)' })],
        fallbackTitle: 'Shot',
        now: T0 + 2000,
      })
      expect(zhView.rows[0]?.phaseText).toBe(i18n.t('taskCenter.row.failed'))
    } finally {
      await i18n.changeLanguage(prevLang)
    }
  })
})
