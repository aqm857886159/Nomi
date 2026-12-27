// @vitest-environment jsdom
// 「失败动作只读一张表」对照表 #15–#20（任务中心失败行）：断言照 Nomi-coord/tmp/failure-actions/mapping.md 抄。
// 只读「读回什么文字 / 出现几次 / 点了去哪」；五种失败用真实形状（fiveFailures.testkit），面板是真的 TaskCenterPanel。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import { FOCUS_GENERATION_NODE_EVENT } from '../generationCanvas/nodes/nodeSizing'
import { createGenerationNode } from '../generationCanvas/model/graphOps'
import { confirmAndRunNode } from '../generationCanvas/runner/generationRunController'
import { buildTaskCenterView } from './taskCenterEntries'
import { TaskCenterPanel } from './TaskCenterPanel'
import { openNodeModelPickerWhenReady } from '../observability/failureActionPorts'
import { APIMART_TOP_UP_URL, METASO_TOP_UP_URL } from '../../../electron/shared/vendorDomains'
import { FIVE_FAILURE_CASES, fiveFailureRaws, type FiveFailureCase } from '../observability/testSupport/fiveFailures'

vi.mock('../generationCanvas/runner/generationRunController', () => ({ confirmAndRunNode: vi.fn(async () => undefined) }))

let raws: Record<FiveFailureCase, string>
beforeAll(async () => { raws = await fiveFailureRaws() })

const tx = (key: string) => String(i18n.t(key))
const label = {
  switchModel: () => tx('generationCommon.observability.action.switchModel.main'),
  modelAccess: () => tx('generationCommon.observability.action.modelAccess.main'),
  topUp: () => tx('generationCommon.observability.action.topUp.main'),
  retryAnyway: () => tx('generationCommon.observability.action.retry.alt'),
  rowRetry: () => tx('taskCenter.row.retry'),
}
const T1 = () => tx('generationCommon.observability.error.submissionNotSent.reason')
const T2 = () => tx('generationCommon.observability.error.requestRejected.reason')
const MODEL_PICKER = () => `[aria-label="${tx('generationCommon.parameters.model')}"]`

let host: HTMLDivElement
let root: Root
let onClose: ReturnType<typeof vi.fn<() => void>>
let onRevealNode: ReturnType<typeof vi.fn<(nodeId: string) => void>>
beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  Element.prototype.scrollIntoView = function scrollIntoView() {}
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  vi.mocked(confirmAndRunNode).mockClear()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  onClose = vi.fn<() => void>()
  onRevealNode = vi.fn<(nodeId: string) => void>()
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  document.querySelectorAll('[data-fixture-canvas-node]').forEach((node) => node.remove())
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  vi.unstubAllGlobals()
  await i18n.changeLanguage('zh-CN')
})

/** 一镜按 `kind` 失败、落在队列里（「刚跑完」那一行）。 */
async function mountFailedRow(kind: FiveFailureCase, vendorKey?: string) {
  const now = Date.now()
  const node = {
    ...createGenerationNode({ id: `shot-${kind}`, kind: 'image', title: `Shot ${kind}` }),
    status: 'error' as const,
    error: raws[kind],
    ...(vendorKey ? { meta: { modelVendor: vendorKey, modelKey: 'seedance-2' } } : {}),
  }
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.setState({
    batches: { b1: { id: 'b1', projectId: 'proj-1', createdAt: now - 60_000, total: 1, cancelRequested: false, paused: false, consecutiveFailures: 1 } },
    entries: [{ id: 'e1', batchId: 'b1', nodeId: node.id, waveIndex: 0, state: 'error', error: raws[kind], enqueuedAt: now - 50_000, startedAt: now - 49_000, endedAt: now - 40_000 }],
  })
  await act(async () => root.render(
    <MantineProvider env="test">
      <TaskCenterPanel projectId="proj-1" opened onClose={onClose} productionRuns={[]} exportJobs={[]} onRevealNode={onRevealNode} />
    </MantineProvider>,
  ))
  const row = document.querySelector<HTMLElement>(`[data-task-node-id="${node.id}"]`)
  expect(row, 'the failed row is on screen').not.toBeNull()
  return { row: row!, nodeId: node.id }
}

const buttonsNamed = (scope: ParentNode, name: string) => Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).filter((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim() === name)
const reasonText = (row: HTMLElement) => row.querySelector<HTMLElement>('[data-generation-message]')

/** 画布那颗节点：reveal 之后才挂出来、里面有模型下拉；数它被点了几下。 */
function canvasNodeAppearsOnReveal(nodeId: string) {
  let clicks = 0
  onRevealNode.mockImplementation(() => {
    const node = document.body.appendChild(document.createElement('div'))
    node.setAttribute('data-node-id', nodeId)
    node.setAttribute('data-fixture-canvas-node', '')
    const trigger = node.appendChild(document.createElement('button'))
    trigger.setAttribute('aria-label', tx('generationCommon.parameters.model'))
    trigger.addEventListener('click', () => { clicks += 1 })
  })
  return () => clicks
}

describe('任务中心失败行 × 动作表（#15–#20）', () => {
  for (const lang of ['zh-CN', 'en'] as const) {
    it(`#15/#16/#17/#18 服务商拒绝 · ${lang}：主「换个模型」带到节点并打开模型下拉；次「仍要重试」在原因下一行，走同一个付费重跑`, async () => {
      await i18n.changeLanguage(lang)
      const { row, nodeId } = await mountFailedRow('rejected')
      const pickerClicks = canvasNodeAppearsOnReveal(nodeId)
      const lead = buttonsNamed(row, label.switchModel())
      expect(lead).toHaveLength(1)
      expect(buttonsNamed(row, label.rowRetry()), '服务商拒绝行没有「重试」').toHaveLength(0)
      const retryAnyway = buttonsNamed(row, label.retryAnyway())
      expect(retryAnyway, '「仍要重试」恰好一颗').toHaveLength(1)
      expect(retryAnyway[0].getAttribute('data-task-action')).toBe('retry_generation')
      // #18：原因以 T2 开头，行里读得全：不单行截断、不靠悬停 title 补
      expect(reasonText(row)?.textContent?.startsWith(T2())).toBe(true)
      expect(reasonText(row)?.hasAttribute('title')).toBe(false)
      expect(reasonText(row)?.className).not.toMatch(/\btruncate\b/)

      await act(async () => lead[0].click())
      expect(onRevealNode).toHaveBeenCalledWith(nodeId)
      expect(onClose).toHaveBeenCalled()
      await vi.waitFor(() => expect(pickerClicks(), '换个模型 = 打开那颗节点的模型下拉').toBe(1))
      expect(confirmAndRunNode, '换个模型不走付费口').not.toHaveBeenCalled()

      await act(async () => retryAnyway[0].click())
      expect(confirmAndRunNode).toHaveBeenCalledTimes(1)
      expect(confirmAndRunNode).toHaveBeenCalledWith(nodeId, { initiator: 'user' })
    })
  }

  it('waits for an offscreen task to finish panning before opening its model picker', async () => {
    const { row, nodeId } = await mountFailedRow('rejected')
    const stage = document.body.appendChild(document.createElement('section'))
    stage.className = 'generation-canvas-v2__stage'
    stage.setAttribute('data-fixture-canvas-node', '')
    stage.getBoundingClientRect = () => new DOMRect(0, 0, 900, 640)
    const card = stage.appendChild(document.createElement('article'))
    card.dataset.nodeId = nodeId
    let top = 3000
    card.getBoundingClientRect = () => new DOMRect(200, top, 300, 240)
    const button = card.appendChild(document.createElement('button'))
    button.setAttribute('aria-label', tx('generationCommon.parameters.model'))
    const opened = vi.fn()
    button.onclick = () => opened(top)
    const pan = vi.fn((event: Event) => {
      if ((event as CustomEvent).detail.nodeId !== nodeId) return
      stage.dataset.viewportAnimating = 'true'
      top = 500
      requestAnimationFrame(() => requestAnimationFrame(() => {
        top = 120
        delete stage.dataset.viewportAnimating
      }))
    })
    window.addEventListener(FOCUS_GENERATION_NODE_EVENT, pan)
    try {
      await act(async () => buttonsNamed(row, label.switchModel())[0].click())
      expect(pan).toHaveBeenCalledTimes(1)
      await vi.waitFor(() => expect(opened.mock.calls).toEqual([[120]]))
      expect(confirmAndRunNode).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener(FOCUS_GENERATION_NODE_EVENT, pan)
    }
  })

  it('未发出直接重试，不显示扣费或次级重试', async () => {
    const { row, nodeId } = await mountFailedRow('guard')
    // #18：原因以 T1 开头，行里读得全：不单行截断、不靠悬停 title 补
    expect(reasonText(row)?.textContent?.startsWith(T1())).toBe(true)
    expect(row.textContent).not.toMatch(/扣费|charge/i)
    expect(buttonsNamed(row, label.retryAnyway())).toHaveLength(0)
    await act(async () => buttonsNamed(row, label.rowRetry())[0].click())
    expect(confirmAndRunNode).toHaveBeenCalledWith(nodeId, { initiator: 'user' })
  })

  it('#19 429：保持「重试」（行动作 retry_generation），没有「仍要重试」与「换个模型」领头', async () => {
    const { row } = await mountFailedRow('ratelimit')
    const retry = buttonsNamed(row, label.rowRetry())
    expect(retry).toHaveLength(1)
    expect(retry[0].getAttribute('data-task-action')).toBe('retry_generation')
    expect(buttonsNamed(row, label.retryAnyway())).toHaveLength(0)
    expect(row.querySelectorAll('[data-task-lead]')).toHaveLength(0)
  })

  it('#20 拒：摘要 = T2，主「换个模型」、次「仍要重试」', async () => {
    const { row } = await mountFailedRow('rejected')
    expect(reasonText(row)?.textContent?.startsWith(T2())).toBe(true)
    expect(buttonsNamed(row, label.switchModel())).toHaveLength(1)
    expect(buttonsNamed(row, label.retryAnyway())).toHaveLength(1)
    expect(buttonsNamed(row, label.rowRetry())).toHaveLength(0)
  })

  it('#20 结果不明：没有「换个模型」，也没有付费重跑', async () => {
    const { row } = await mountFailedRow('unknown-result')
    expect(buttonsNamed(row, label.switchModel())).toHaveLength(0)
    expect(row.querySelectorAll('[data-task-action="retry_generation"]')).toHaveLength(0)
  })

  it.each([
    ['zh-CN', 'apimart', APIMART_TOP_UP_URL],
    ['en', 'metaso', METASO_TOP_UP_URL],
  ] as const)('#20 余额不足（%s · %s）：显示「去充值」而不是「检查模型」，打开与发送键同一充值地址', async (lang, vendorKey, expectedUrl) => {
    await i18n.changeLanguage(lang)
    const { row } = await mountFailedRow('insufficient-balance', vendorKey)
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    try {
      const lead = buttonsNamed(row, label.topUp())
      expect(lead).toHaveLength(1)
      expect(buttonsNamed(row, label.modelAccess())).toHaveLength(0)
      expect(buttonsNamed(row, label.retryAnyway())).toHaveLength(1)
      await act(async () => lead[0].click())
      expect(openSpy).toHaveBeenCalledWith(expectedUrl, '_blank', 'noopener,noreferrer')
      expect(onRevealNode, '去充值不离开当前页').not.toHaveBeenCalled()
    } finally {
      openSpy.mockRestore()
    }
  })

  it('#20 余额不足（无充值地址）：回退原地开设置 › 模型', async () => {
    const { row } = await mountFailedRow('insufficient-balance')
    const opened: unknown[] = []
    const listener = (event: Event) => opened.push((event as CustomEvent).detail)
    window.addEventListener('nomi-open-settings', listener)
    try {
      const lead = buttonsNamed(row, label.topUp())
      expect(lead).toHaveLength(1)
      await act(async () => lead[0].click())
      expect(opened).toEqual([{ tab: 'models' }])
    } finally {
      window.removeEventListener('nomi-open-settings', listener)
    }
  })
})

describe('行投影：领头只长在 retry_generation 上（row.action.kind 集合不变）', () => {
  it('五种失败的 action.kind 与 lead', () => {
    const nodes = FIVE_FAILURE_CASES.map((kind, index) => ({
      ...createGenerationNode({ id: kind, kind: 'image', title: kind }), status: 'error' as const, error: raws[kind],
      runs: [{ id: `run-${kind}`, status: 'error', error: raws[kind], startedAt: 1000 + index, completedAt: 2000 + index }],
    }))
    const view = buildTaskCenterView({ entries: [], batches: {}, nodes: nodes as never, fallbackTitle: 'Shot', now: 9000 })
    const byNode = Object.fromEntries(view.rows.flatMap((row) => row.kind === 'generation' ? [[row.nodeId, row.action]] : []))
    expect(byNode).toEqual({
      guard: { kind: 'retry_generation', nodeId: 'guard' },
      rejected: { kind: 'retry_generation', nodeId: 'rejected', lead: 'switch-model' },
      ratelimit: { kind: 'retry_generation', nodeId: 'ratelimit' },
      'unknown-result': null,
      'insufficient-balance': { kind: 'retry_generation', nodeId: 'insufficient-balance', lead: 'top-up' },
    })
  })
})

describe('openNodeModelPickerWhenReady：节点晚几帧才挂出来也点得开；一直不出现就停下、不报错', () => {
  it('第 3 帧出现 → 点开一次', async () => {
    let frame = 0
    let clicks = 0
    const waitFrame = async () => {
      frame += 1
      if (frame === 3) {
        const node = document.body.appendChild(document.createElement('div'))
        node.setAttribute('data-node-id', 'late')
        node.setAttribute('data-fixture-canvas-node', '')
        const trigger = node.appendChild(document.createElement('button'))
        trigger.setAttribute('aria-label', tx('generationCommon.parameters.model'))
        trigger.addEventListener('click', () => { clicks += 1 })
      }
    }
    const focus = vi.fn()
    await expect(openNodeModelPickerWhenReady('late', { focus, waitFrame })).resolves.toBe(true)
    expect(clicks).toBe(1)
    expect(document.activeElement?.getAttribute('aria-label'), '和真点一样，焦点落到触发钮上（Esc / 上下键才送得到下拉）').toBe(tx('generationCommon.parameters.model'))
    expect(focus, '节点没挂上屏之前先对焦一次').toHaveBeenCalledWith('late')
    expect(document.querySelectorAll(MODEL_PICKER())).toHaveLength(1)
  })
  it('一直不出现 → false；对焦按间隔重派、不每帧派', async () => {
    const focus = vi.fn()
    await expect(openNodeModelPickerWhenReady('never', { focus, waitFrame: async () => {}, maxAttempts: 61 })).resolves.toBe(false)
    expect(focus).toHaveBeenCalledTimes(3)
  })
})
