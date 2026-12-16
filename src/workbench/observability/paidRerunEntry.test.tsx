// @vitest-environment jsdom
// 付费重跑入口不变（「失败动作只读一张表」§四）：五种失败 × 各失败面，「能不能一键付费重跑」与今天逐项相等。
// 守卫 / 400 / 429 断言的是「没有被偷偷踢出去」，结果不明断言的是「没有被偷偷加进来」；余额不足今天就在里面（动作表 ACCESS_FIRST）。
// 期望写死在 PAID_RERUN_EXPECTED，改前改后跑同一份；整组通知那一面在 batchPlanPreview.retryable.test.ts。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { buildTaskCenterView } from '../taskCenter/taskCenterEntries'
import { StoryboardFailureActions } from '../creation/storyboard/shotRow/StoryboardFrameActions'
import type { GenerationQueueBatch, GenerationQueueEntry } from '../generationCanvas/runner/generationQueueStore'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { FIVE_FAILURE_KINDS, PAID_RERUN_EXPECTED, fiveFailureRaws, type FiveFailureKind } from './testSupport/fiveFailures'

vi.mock('../generationCanvas/runner/generationRunController', () => ({ confirmAndRunNode: vi.fn(async () => undefined) }))

let raws: Record<FiveFailureKind, string>
beforeAll(async () => { raws = await fiveFailureRaws() })

const expectedRerunKinds = FIVE_FAILURE_KINDS.filter((kind) => PAID_RERUN_EXPECTED[kind])

const batches: Record<string, GenerationQueueBatch> = {
  b1: { id: 'b1', projectId: 'project-test', createdAt: 0, total: 5, cancelRequested: false, paused: false, consecutiveFailures: 0 },
}
const failedNode = (kind: FiveFailureKind, patch: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode =>
  ({ id: kind, kind: 'image', title: kind, status: 'error', error: raws[kind], position: { x: 0, y: 0 }, ...patch }) as GenerationCanvasNode

describe('任务中心：行动作（retry_generation 只给能付费重跑的那几行）', () => {
  it('队列里的失败行', () => {
    const entries = FIVE_FAILURE_KINDS.map((kind, index) => ({
      id: `b1:${kind}`, batchId: 'b1', waveIndex: 0, state: 'error', enqueuedAt: 1000 + index, nodeId: kind, error: raws[kind],
    }) as GenerationQueueEntry)
    const view = buildTaskCenterView({ entries, batches, nodes: FIVE_FAILURE_KINDS.map((kind) => failedNode(kind)), fallbackTitle: 'Shot', now: 9000 })
    const byNode = Object.fromEntries(view.rows.map((row) => [row.kind === 'generation' ? row.nodeId : row.id, row.action?.kind ?? null]))
    expect(byNode).toEqual(Object.fromEntries(FIVE_FAILURE_KINDS.map((kind) => [kind, PAID_RERUN_EXPECTED[kind] ? 'retry_generation' : null])))
  })

  it('磁盘上的运行记录（重开项目后）', () => {
    const nodes = FIVE_FAILURE_KINDS.map((kind, index) => failedNode(kind, {
      runs: [{ id: `run-${kind}`, status: 'error', error: raws[kind], startedAt: 1000 + index, completedAt: 2000 + index }],
    } as Partial<GenerationCanvasNode>))
    const view = buildTaskCenterView({ entries: [], batches: {}, nodes, fallbackTitle: 'Shot', now: 9000 })
    const rerun = view.rows.filter((row) => row.action?.kind === 'retry_generation').map((row) => (row.kind === 'generation' ? row.nodeId : row.id))
    expect([...rerun].sort()).toEqual([...expectedRerunKinds].sort())
    // 其余行动作的种类集合也不变：结果不明那一行不给任何动作
    expect(view.rows.filter((row) => row.kind === 'generation' && row.nodeId === 'unknown-result').map((row) => row.action)).toEqual([null])
  })
})

describe('分镜镜头行 / 参考卡（同一个 StoryboardFailureActions）：点得到的付费重跑只有一颗，点一下调一次 onGenerate', () => {
  let host: HTMLDivElement
  let root: Root
  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN')
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  })

  for (const kind of FIVE_FAILURE_KINDS) {
    it(kind, async () => {
      const onRetry = vi.fn()
      await act(async () => root.render(<StoryboardFailureActions message={raws[kind]} node={failedNode(kind)} onRetry={onRetry} />))
      const rerun = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-storyboard-retry-state]'))
      expect(rerun.length).toBe(PAID_RERUN_EXPECTED[kind] ? 1 : 0)
      for (const button of rerun) await act(async () => button.click())
      expect(onRetry).toHaveBeenCalledTimes(PAID_RERUN_EXPECTED[kind] ? 1 : 0)
    })
  }
})
