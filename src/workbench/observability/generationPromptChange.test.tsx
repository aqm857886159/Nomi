// @vitest-environment jsdom
// #80 回归测试：
// 1. 余额不足失败卡（画布 NodeErrorReport / NodeStageSurface）显示「去充值」而非「检查模型」，
//    并复用与发送键「去充值」相同的官方充值页 / 缓存 topUpUrl；
// 2. 提示词在批准后改动时，排队中 / 生成中 / 已完成三态均显示「这次用的是改之前的词」（中英文一致），
//    未改动时不显示任何额外提示，且零新增存储字段。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { APIMART_TOP_UP_URL, METASO_TOP_UP_URL } from '../../../electron/shared/vendorDomains'
import { createGenerationNode } from '../generationCanvas/model/graphOps'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import { useProductionCanvasLandingStore } from '../production/productionCanvasLandingStore'
import { NodeErrorReport } from '../generationCanvas/nodes/NodeErrorReport'
import { NodeGenerationStatus } from '../generationCanvas/nodes/NodeGenerationStatus'
import { NodeStageSurface } from '../generationCanvas/nodes/NodeStageSurface'
import { buildTaskCenterView } from '../taskCenter/taskCenterEntries'
import { TaskRow } from '../taskCenter/TaskCenterRow'
import { encodeMention } from '../../../electron/shared/storyboard/promptMentions'
import { approvedPromptForNode, hasPromptChangedSinceApproval, type ApprovedRequestPromptSource } from './generationPromptChange'

let host: HTMLDivElement
let root: Root

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  Element.prototype.scrollIntoView = function scrollIntoView() {}
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  useProductionCanvasLandingStore.getState().reset()
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  useProductionCanvasLandingStore.getState().reset()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await i18n.changeLanguage('zh-CN')
})

async function renderNode(element: React.ReactElement) {
  await act(async () => root.render(<MantineProvider env="test">{element}</MantineProvider>))
}

describe('#80 余额不足失败卡「去充值」', () => {
  it.each([
    ['zh-CN', 'apimart', APIMART_TOP_UP_URL],
    ['en', 'metaso', METASO_TOP_UP_URL],
  ] as const)('NodeErrorReport (%s · %s) 显示充值主动作而非模型接入，点击打开发送键同款充值页', async (locale, vendorKey, expectedUrl) => {
    await i18n.changeLanguage(locale)
    const topUpLabel = i18n.t('generationCommon.observability.action.topUp.main')
    const staleLabel = i18n.t('generationCommon.observability.action.modelAccess.main')
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    await renderNode(
      <NodeErrorReport
        message="HTTP 402 insufficient balance"
        meta={{ modelVendor: vendorKey, modelKey: 'seedance-2' }}
        onRetry={() => undefined}
      />,
    )
    const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
    const topUpButton = buttons.find((button) => (button.getAttribute('aria-label') || button.textContent || '').trim() === topUpLabel)
    expect(topUpButton, 'canvas failure card shows top-up button').toBeTruthy()
    expect(buttons.some((button) => (button.getAttribute('aria-label') || button.textContent || '').trim() === staleLabel)).toBe(false)

    await act(async () => topUpButton!.click())
    expect(openSpy).toHaveBeenCalledWith(expectedUrl, '_blank', 'noopener,noreferrer')
  })

  it('NodeStageSurface (canvas) 对余额不足同样显示充值主动作并带出失败运行记录的供应商充值页', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const topUpLabel = i18n.t('generationCommon.observability.action.topUp.main')
    const failedNode: GenerationCanvasNode = {
      ...createGenerationNode({ id: 'balance-stage', kind: 'image', title: 'Shot 1' }),
      status: 'error',
      error: '您的账户余额不足，请充值。',
      // 即使节点当前切成了别家，失败记录里原本的供应商 apimart 仍决定充值页。
      meta: { modelVendor: 'custom-relay', modelKey: 'other' },
      runs: [{ id: 'r1', status: 'error', error: '您的账户余额不足，请充值。', startedAt: 1, updatedAt: 2, attempt: { vendorKey: 'apimart', modelKey: 'gpt-image-1' } }],
    }
    await renderNode(<NodeStageSurface host="canvas" node={failedNode} onFeedback={() => undefined} />)
    const topUpButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => (button.getAttribute('aria-label') || button.textContent || '').trim() === topUpLabel)
    expect(topUpButton).toBeTruthy()
    await act(async () => topUpButton!.click())
    expect(openSpy).toHaveBeenCalledWith(APIMART_TOP_UP_URL, '_blank', 'noopener,noreferrer')
  })
})

describe('#80 「这次用的是改之前的词」三态与未改反例', () => {
  const approvedPrompt = '雨夜巷口，蓝伞背影'
  const editedPrompt = '晴天海边，红伞正面'
  const approvedRequest: ApprovedRequestPromptSource = {
    requests: [{ prompt: approvedPrompt }],
  }

  it.each(['queued', 'running', 'success'] as const)('纯函数比对 ApprovedRequest 形状：状态=%s 改词返回 true、未改返回 false', (status) => {
    const base: GenerationCanvasNode = {
      ...createGenerationNode({ id: `shot-${status}`, kind: 'image', title: 'Shot' }),
      status,
      ...(status === 'success' ? { result: { id: 'res-1', type: 'image', url: 'nomi-local://asset/p/1.png', createdAt: 1 } } : {}),
    }
    expect(approvedPromptForNode({ ...base, prompt: editedPrompt }, { approvedRequest })).toBe(approvedPrompt)
    expect(hasPromptChangedSinceApproval({ ...base, prompt: editedPrompt }, { approvedRequest })).toBe(true)
    expect(hasPromptChangedSinceApproval({ ...base, prompt: approvedPrompt }, { approvedRequest })).toBe(false)
    expect(hasPromptChangedSinceApproval({ ...base, prompt: `  ${approvedPrompt}  ` }, { approvedRequest })).toBe(false)
  })

  it('没改词就不说改过：首帧占了第 1 张、参考图改号，末尾补的话，@ 换了张图都不算；改了词照说', () => {
    const umbrella = encodeMention('nomi-local://asset/p/umbrella.png')
    const authored = `墨绿折伞 ${umbrella}，缓缓撑开`
    const sent = (prompt: string, current = authored): GenerationCanvasNode => ({
      ...createGenerationNode({ id: 'shot-ref', kind: 'video', title: 'Shot' }),
      status: 'success',
      prompt: current,
      meta: { referenceImageUrls: ['nomi-local://asset/p/umbrella.png'] },
      result: { id: 'res-ref', type: 'video', url: 'nomi-local://asset/p/1.mp4', createdAt: 1, provenance: { timestamp: 1, prompt } },
    })
    expect(hasPromptChangedSinceApproval(sent('墨绿折伞 @image2，缓缓撑开'))).toBe(false)
    expect(hasPromptChangedSinceApproval(sent('墨绿折伞，缓缓撑开'))).toBe(false)
    expect(hasPromptChangedSinceApproval(sent('墨绿折伞 @image2，缓缓撑开\n\n（构图参考仅用于确定人物站位）'))).toBe(false)
    expect(hasPromptChangedSinceApproval(sent('墨绿折伞 @image2，缓缓撑开', `墨绿折伞 ${encodeMention('nomi-local://asset/p/other.png')}，缓缓撑开`))).toBe(false)
    expect(hasPromptChangedSinceApproval(sent('墨绿折伞 @image2，缓缓撑开', `墨绿折伞 ${umbrella}，猛地撑开`))).toBe(true)
    expect(hasPromptChangedSinceApproval(sent('墨绿折伞 @image2，缓缓撑开', `${authored}\n\n雨水滑落`))).toBe(true)
  })

  it('idle / error 状态即使提示词不同也不误报', () => {
    const idleNode: GenerationCanvasNode = {
      ...createGenerationNode({ id: 'idle-node', kind: 'image', title: 'Idle' }),
      status: 'idle',
      prompt: editedPrompt,
    }
    const errorNode: GenerationCanvasNode = { ...idleNode, status: 'error', error: 'boom' }
    expect(hasPromptChangedSinceApproval(idleNode, { approvedRequest })).toBe(false)
    expect(hasPromptChangedSinceApproval(errorNode, { approvedRequest })).toBe(false)
  })

  it.each(['zh-CN', 'en'] as const)('画布 NodeGenerationStatus + 任务中心 TaskRow 覆盖 queued / generating / finished 三态与未改反例 (%s)', async (locale) => {
    await i18n.changeLanguage(locale)
    const expectedCopy = String(i18n.t('generationCommon.observability.progress.promptChangedSinceApproval'))
    expect(expectedCopy.length).toBeGreaterThan(0)
    const now = Date.now()
    const batchId = 'batch-prompt-diff'
    const inspectApproval = Object.assign(() => 'ok' as const, {
      approvedPrompt: (id: string) => (id === 'n-queued' || id === 'n-running' ? approvedPrompt : undefined),
    })

    // 1. Queued（排队中）— 改词 vs 未改
    const queuedChanged: GenerationCanvasNode = {
      ...createGenerationNode({ id: 'n-queued', kind: 'image', title: 'Queued' }),
      status: 'idle',
      prompt: editedPrompt,
    }
    const queuedUnchanged: GenerationCanvasNode = { ...queuedChanged, prompt: approvedPrompt }
    useGenerationQueueStore.setState({
      batches: { [batchId]: { id: batchId, projectId: 'p1', createdAt: now, total: 2, cancelRequested: false, paused: false, consecutiveFailures: 0, inspectApproval } },
      entries: [
        { id: `${batchId}:n-queued`, batchId, nodeId: 'n-queued', waveIndex: 0, state: 'queued', enqueuedAt: now },
        { id: `${batchId}:n-running`, batchId, nodeId: 'n-running', waveIndex: 0, state: 'running', enqueuedAt: now, startedAt: now },
      ],
    })

    await renderNode(<NodeGenerationStatus node={queuedChanged} />)
    expect(host.querySelector('[data-prompt-changed-notice="true"]')?.textContent).toBe(expectedCopy)
    await renderNode(<NodeGenerationStatus node={queuedUnchanged} />)
    expect(host.querySelector('[data-prompt-changed-notice]')).toBeNull()
    expect(host.textContent).not.toContain(expectedCopy)

    // 2. Generating（生成中）— 改词 vs 未改
    const runningChanged: GenerationCanvasNode = {
      ...createGenerationNode({ id: 'n-running', kind: 'image', title: 'Running' }),
      status: 'running',
      prompt: editedPrompt,
      runs: [{ id: 'r-run', status: 'running', startedAt: now - 5000, updatedAt: now }],
    }
    const runningUnchanged: GenerationCanvasNode = { ...runningChanged, prompt: approvedPrompt }
    await renderNode(<NodeGenerationStatus node={runningChanged} />)
    expect(host.querySelector('[data-prompt-changed-notice="true"]')?.textContent).toBe(expectedCopy)
    await renderNode(<NodeGenerationStatus node={runningUnchanged} />)
    expect(host.querySelector('[data-prompt-changed-notice]')).toBeNull()
    expect(host.textContent).not.toContain(expectedCopy)

    // 3. Finished（已完成，读 node.result.provenance.prompt，不增字段）— 改词 vs 未改
    const finishedChanged: GenerationCanvasNode = {
      ...createGenerationNode({ id: 'n-done', kind: 'image', title: 'Done' }),
      status: 'success',
      prompt: editedPrompt,
      result: {
        id: 'res-done', type: 'image', url: 'nomi-local://asset/p1/done.png', createdAt: now,
        provenance: { timestamp: now, prompt: approvedPrompt },
      },
      runs: [{ id: 'r-done', status: 'success', resultId: 'res-done', startedAt: now - 10_000, updatedAt: now, completedAt: now }],
    }
    const finishedUnchanged: GenerationCanvasNode = { ...finishedChanged, prompt: approvedPrompt }
    await renderNode(<NodeGenerationStatus node={finishedChanged} />)
    expect(host.querySelector('[data-prompt-changed-notice="true"]')?.textContent).toBe(expectedCopy)
    await renderNode(<NodeGenerationStatus node={finishedUnchanged} />)
    expect(host.querySelector('[data-prompt-changed-notice]')).toBeNull()
    expect(host.textContent).not.toContain(expectedCopy)

    // TaskCenterView + TaskRow 同步三态与未改反例
    const changedView = buildTaskCenterView({
      projectId: 'p1',
      entries: useGenerationQueueStore.getState().entries,
      batches: useGenerationQueueStore.getState().batches,
      nodes: [queuedChanged, runningChanged, finishedChanged],
      fallbackTitle: 'Shot',
      now,
    })
    for (const nodeId of ['n-queued', 'n-running', 'n-done']) {
      const row = changedView.rows.find((candidate) => candidate.nodeId === nodeId)!
      expect(row.promptChanged, `${nodeId} promptChanged`).toBe(true)
      await renderNode(<TaskRow row={row} now={now} />)
      expect(host.querySelector('[data-task-prompt-changed="true"]')?.textContent).toBe(expectedCopy)
    }

    const unchangedView = buildTaskCenterView({
      projectId: 'p1',
      entries: useGenerationQueueStore.getState().entries,
      batches: useGenerationQueueStore.getState().batches,
      nodes: [queuedUnchanged, runningUnchanged, finishedUnchanged],
      fallbackTitle: 'Shot',
      now,
    })
    for (const nodeId of ['n-queued', 'n-running', 'n-done']) {
      const row = unchangedView.rows.find((candidate) => candidate.nodeId === nodeId)!
      expect(row.promptChanged, `${nodeId} unchanged`).toBeUndefined()
      await renderNode(<TaskRow row={row} now={now} />)
      expect(host.querySelector('[data-task-prompt-changed]')).toBeNull()
      expect(host.textContent).not.toContain(expectedCopy)
    }
  })
})
