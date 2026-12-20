// @vitest-environment jsdom
import React, { act, Profiler } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import ClipNode from './ClipNode'

// UXC-048：画布上另一个节点变化时，不相干的 ClipNode 不重渲（之前订阅整个 nodes 数组 + 每次新数组的上游选择器）。
vi.mock('../reactFlow/canvasViewportScale', async (original) => ({ ...(await original<Record<string, unknown>>()), useCanvasLiveZoom: () => 1 }))

describe('ClipNode 订阅范围', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('改另一个无关节点：ClipNode 渲染次数不变；改它自己的上游：会重渲', async () => {
    const store = useGenerationCanvasStore.getState()
    const clip = store.addNode({ kind: 'clip', title: 'clip', prompt: '', position: { x: 0, y: 0 } })
    const other = store.addNode({ kind: 'text', title: 'other', prompt: '', position: { x: 400, y: 0 } })
    const upstream = store.addNode({ kind: 'asset', title: 'up', prompt: '', position: { x: -400, y: 0 } })
    store.connectNodes?.(upstream.id, clip.id)
    let renders = 0
    const node = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === clip.id)!
    await act(async () => root.render(
      <MantineProvider><Profiler id="clip" onRender={() => { renders += 1 }}><ClipNode node={node} selected={false} /></Profiler></MantineProvider>,
    ))
    const settled = renders
    expect(settled).toBeGreaterThan(0)
    await act(async () => { useGenerationCanvasStore.getState().updateNode(other.id, { title: 'other 2' }) })
    await act(async () => { useGenerationCanvasStore.getState().updateNode(other.id, { title: 'other 3' }) })
    expect(renders).toBe(settled)
    // 反向：它自己的上游出了结果，ClipNode 必须跟着更新（不能为了少渲而漏更新）。
    await act(async () => {
      useGenerationCanvasStore.getState().updateNode(upstream.id, { result: { id: 'r1', type: 'image', url: 'nomi-local://x.png', createdAt: 1 }, status: 'success' })
    })
    expect(renders).toBeGreaterThan(settled)
  })
})
