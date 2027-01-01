import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { createReactTestRenderer } from './testReactRenderer'
import { useNextStepCard } from './useNextStepCard'
import type { NextStepCardProps } from './AgentPanelV4NextStep'
import { useWorkbenchStore } from '../../workbenchStore'
import { useGenerationQueueStore } from '../../generationCanvas/runner/generationQueueStore'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'

// 「直接生成」档下这颗钮点下去就开跑：钮上先看得见价、连点两下只发一次、已经在拍就不再给这一步。
const price = vi.hoisted(() => ({ amount: 3.5 }))
vi.mock('../../creation/storyboard/exec/storyboardReceiptCosts', () => ({ readStoryboardRestCost: async () => '约 9 积分' }))
vi.mock('../../assets/useAssetPool', () => ({ useAssetPool: () => ({ projectAssets: [] }) }))
vi.mock('../lane/laneClient', () => ({ laneClient: { conversation: () => ({ laneName: 'main' }) } }))
vi.mock('../../generationCanvas/spend/useNodePricePreview', () => ({
  useNodesPricePreview: (ids: readonly string[]) => ({
    items: ids.map(() => ({ vendorKey: 'apimart', price: { kind: 'estimate', unit: 'credits', credits: price.amount } })),
  }),
}))

const shot = (id: string, status: GenerationCanvasNode['status']): GenerationCanvasNode => ({
  id, kind: 'video', title: id, prompt: '雪夜车站长椅', position: { x: 0, y: 0 }, categoryId: 'shots', status,
})

function mount(send: (text: string) => Promise<boolean>): () => NextStepCardProps | null {
  let card: NextStepCardProps | null = null
  function Probe(): null {
    card = useNextStepCard({
      projectId: 'p1', send, addAsset: async () => null, attachedCount: 0, hasTextModel: true, blindModel: false,
      switchModel: () => undefined, blocked: false, refuse: () => undefined, directSpend: true,
    }).card
    return null
  }
  const renderer = createReactTestRenderer()
  renderer.render(React.createElement(Probe))
  renderer.flushPassiveEffects()
  return () => card
}

describe('下一步卡 · 直接生成档', () => {
  afterEach(() => {
    useGenerationCanvasStore.setState({ nodes: [] })
    useWorkbenchStore.setState({ storyboardDesignsByDocumentId: {}, activeStoryboardId: null })
  })

  it('钮上带价，连点两下只发一次；中英都写「还差的」几镜', async () => {
    // 第一镜拍过了：钮上是「还差的」，镜数和价都只算剩下两镜。
    const done = { ...shot('a', 'success'), result: { id: 'r', type: 'video' as const, url: 'nomi-local://a.mp4', createdAt: 0 } }
    useGenerationCanvasStore.setState({ nodes: [done, shot('b', 'idle'), shot('c', 'idle')] })
    const send = vi.fn(async () => true)
    const card = mount(send)
    expect(card()?.primary.label).toMatch(/把还差的 2 镜拍完 · .*7 积分/)
    const click = card()!.primary.onClick
    click()
    click()
    await vi.waitFor(() => expect(send).toHaveBeenCalled())
    expect(send).toHaveBeenCalledTimes(1)

    await i18n.changeLanguage('en')
    expect(mount(send)()?.primary.label).toMatch(/^Shoot the remaining 2 · .*7 credits/)
    await i18n.changeLanguage('zh-CN')
  })

  it('镜头还只在分镜里、没上画布，钮上也有价，价回来之前点不动', async () => {
    useWorkbenchStore.setState({ activeStoryboardId: 'd1', storyboardDesignsByDocumentId: { doc: [{
      id: 'd1', documentId: 'doc', title: '雪夜', createdAt: 0, updatedAt: 0,
      plan: { title: '雪夜', anchors: [], shots: [{ index: 1, prompt: '雪夜车站长椅', durationSec: 5 }] },
    }] } } as never)
    const card = mount(vi.fn(async () => true))
    expect(card()?.busy).toBe(true)
    await vi.waitFor(() => expect(card()?.primary.label).toMatch(/拍出来 · 约 9 积分/))
    expect(card()?.busy).toBe(false)
  })

  it('拍到一半坏了一镜：拍的时候卡不出来，停下来才出「还差的 1 镜」；一镜没成就不再冒', async () => {
    const land = (id: string, status: GenerationCanvasNode['status']): GenerationCanvasNode => (status === 'success'
      ? { ...shot(id, status), result: { id, type: 'video', url: `nomi-local://${id}.mp4`, createdAt: 0 } }
      : shot(id, status))
    const show = (...statuses: GenerationCanvasNode['status'][]): void => {
      useGenerationCanvasStore.setState({ nodes: statuses.map((status, at) => land('abc'[at], status)) })
    }
    for (const [ending, expected] of [
      [['success', 'success', 'error'], /把还差的 1 镜拍完 · .*3\.5 积分/],
      [['error', 'error', 'error'], null],
    ] as const) {
      show('idle', 'idle', 'idle')
      const send = vi.fn(async () => true)
      const card = mount(send)
      card()!.primary.onClick()
      await vi.waitFor(() => expect(card()).toBeNull()) // 发出去了、还没开拍
      show('running', 'idle', 'idle')
      await vi.waitFor(() => expect(card()).toBeNull())
      show('success', 'running', 'idle') // 边拍边好
      await vi.waitFor(() => expect(card()).toBeNull())
      const quiet = useGenerationQueueStore.getState()
      quiet.enqueueBatch([['b', 'c']], 'p1') // 一镜刚好、下两镜还排着
      show('success', 'idle', 'idle')
      await vi.waitFor(() => expect(card()).toBeNull())
      useGenerationQueueStore.setState(quiet, true)
      show(...ending)
      await new Promise((resolve) => setTimeout(resolve, 20))
      if (expected) expect(card()?.primary.label).toMatch(expected)
      else expect(card()).toBeNull()
      expect(send).toHaveBeenCalledTimes(1)
    }
  })

  it('差的镜头里有正在拍的，不再给「拍完」那一步', () => {
    useGenerationCanvasStore.setState({ nodes: [shot('a', 'running'), shot('b', 'idle')] })
    expect(mount(vi.fn(async () => true))()).toBeNull()
  })
})
