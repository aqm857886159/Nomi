// 进度的唯一合并（2026-12-18 进度按来源分栏）：每一报只换自己那一栏，谁也盖不掉谁；换了运行号整份不要。
import { describe, expect, it } from 'vitest'
import { mergeProgress } from './runRecordHelpers'
import { progressView } from '../model/progressView'

describe('mergeProgress：心跳和报数各写各的栏', () => {
  it('心跳一报不动报数栏：上游报过的 40% 留着，读出来仍是 40', () => {
    const withPercent = mergeProgress(undefined, { runId: 'r1', report: { phase: 'comfyui-node', percent: 40 }, updatedAt: 1 })
    const afterHeartbeat = mergeProgress(withPercent, { runId: 'r1', heartbeat: { phase: 'generating', message: '生成中' }, updatedAt: 2 })
    expect(afterHeartbeat.report).toEqual({ phase: 'comfyui-node', percent: 40, updatedAt: 1 })
    expect(afterHeartbeat.heartbeat).toEqual({ phase: 'generating', message: '生成中', updatedAt: 2 })
    expect(progressView(afterHeartbeat)).toMatchObject({ phase: 'comfyui-node', percent: 40 })
  })

  it('报数一报不动心跳栏', () => {
    const beat = mergeProgress(undefined, { runId: 'r1', heartbeat: { phase: 'still-generating' }, updatedAt: 1 })
    const reported = mergeProgress(beat, { runId: 'r1', report: { percent: 70 }, updatedAt: 2 })
    expect(reported.heartbeat).toEqual({ phase: 'still-generating', updatedAt: 1 })
    expect(reported.report).toEqual({ percent: 70, updatedAt: 2 })
  })

  it('换了运行号：上一次的两栏、任务号、停的路整份不要', () => {
    const old = mergeProgress(undefined, {
      runId: 'r1', taskId: 't1', cancel: { via: 'comfyui-interrupt', promptId: 'p1' }, report: { percent: 90 }, updatedAt: 1,
    })
    const next = mergeProgress(old, { runId: 'r2', heartbeat: { phase: 'requesting' }, updatedAt: 2 })
    expect(next).toEqual({ runId: 'r2', heartbeat: { phase: 'requesting', updatedAt: 2 }, updatedAt: 2 })
  })

  it('停的路：不带 = 留着；给 null = 收回', () => {
    const declared = mergeProgress(undefined, { runId: 'r1', cancel: { via: 'local-job', jobId: 'local-x' }, heartbeat: { phase: 'waiting' }, updatedAt: 1 })
    const polled = mergeProgress(declared, { runId: 'r1', heartbeat: { phase: 'generating' }, updatedAt: 2 })
    expect(polled.cancel).toEqual({ via: 'local-job', jobId: 'local-x' })
    const landing = mergeProgress(polled, { runId: 'r1', cancel: null, heartbeat: { phase: 'finalizing' }, updatedAt: 3 })
    expect(landing.cancel).toBeUndefined()
  })

  it('不在 0–100 的百分比丢掉，不显示假数', () => {
    for (const percent of [-1, 101, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(mergeProgress(undefined, { runId: 'r1', report: { percent }, updatedAt: 1 }).report?.percent).toBeUndefined()
    }
  })
})
