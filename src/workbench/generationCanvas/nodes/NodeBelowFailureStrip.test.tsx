// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { NodeStageSurface } from './NodeStageSurface'
import { NodeBelowFailureStrip } from './sampleRow/NodeSampleRow'

const openModelAccessMock = vi.hoisted(() => vi.fn())
vi.mock('../../observability/failureActionPorts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../observability/failureActionPorts')>()),
  openModelAccess: openModelAccessMock,
}))
vi.mock('@xyflow/react', () => ({
  useViewportStore: () => false,
  useNodesStore: () => false,
  useConnectionStore: () => false,
  useOptionsStore: () => false,
  useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
}))

import BaseGenerationNode from './BaseGenerationNode'

const goodImageNode = (overrides: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id: 'img-1',
  kind: 'image',
  title: '雨夜街口',
  prompt: 'rainy street',
  categoryId: 'shots',
  position: { x: 0, y: 0 },
  size: { width: 320, height: 180 },
  status: 'success',
  result: { id: 'r-1', type: 'image', url: 'nomi-local://asset/p/good.png', createdAt: 1 },
  ...overrides,
})

describe('Shared dismissible below-card failure strip & keeping good image uncovered (Items 41, u3-55, 38)', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN')
    vi.clearAllMocks()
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

  it('keeps good image uncovered (no pink overlay) on regenerate failure, renders dismissible below-card strip with Connect action, and dismisses on close', async () => {
    const failedRegen = goodImageNode({
      status: 'success',
      error: 'No model connected for image generation',
    })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [failedRegen], edges: [], groups: [], selectedNodeIds: [] })

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <BaseGenerationNode node={failedRegen} selected={false} />
        </MantineProvider>,
      )
    })

    // No opaque pink overlay covering the existing image.
    expect(container.querySelector('[role="alert"]')).toBeNull()
    const strip = container.querySelector<HTMLElement>('[data-node-below-failure-strip="true"]')
    expect(strip).not.toBeNull()
    expect(strip?.textContent).toBeTruthy()

    const dismissButton = strip!.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('generationCommon.error.dismiss')}"]`)
    expect(dismissButton).not.toBeNull()
    await act(async () => dismissButton!.click())

    const updated = useGenerationCanvasStore.getState().nodes[0]!
    expect(updated.status).toBe('success')
    expect(updated.error).toBeUndefined()
    expect(updated.result?.url).toBe('nomi-local://asset/p/good.png')

    // Re-rendering with dismissed node removes the strip cleanly.
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <BaseGenerationNode node={updated} selected={false} />
        </MantineProvider>,
      )
    })
    expect(container.querySelector('[data-node-below-failure-strip="true"]')).toBeNull()
  })

  it('never renders opaque pink error overlay over a good image even for legacy status=error snapshots, while still rendering it when no result exists', async () => {
    const legacyWithGoodImage = goodImageNode({ status: 'error', error: 'HTTP 500' })
    const blankFailed = goodImageNode({ id: 'img-blank', status: 'error', error: 'HTTP 500', result: undefined })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [legacyWithGoodImage, blankFailed], edges: [], groups: [], selectedNodeIds: [] })

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <NodeStageSurface host="canvas" node={legacyWithGoodImage} onFeedback={vi.fn()} />
        </MantineProvider>,
      )
    })
    expect(container.querySelector('[role="alert"]')).toBeNull()

    // Positive contrast: blank node with NO image still shows the full error card.
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <NodeStageSurface host="canvas" node={blankFailed} onFeedback={vi.fn()} />
        </MantineProvider>,
      )
    })
    expect(container.querySelector('[role="alert"]')).not.toBeNull()
  })

  it('shows inline cutout failure in the same below-card strip with close button and auto-clears on outgoing video action', async () => {
    const onDismiss = vi.fn()
    const node = goodImageNode()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [] })

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <NodeBelowFailureStrip
            node={node}
            feedback="抠图模型没下载下来"
            onDismissFeedback={onDismiss}
          />
        </MantineProvider>,
      )
    })
    const strip = container.querySelector<HTMLElement>('[data-node-below-failure-strip="true"]')
    expect(strip?.textContent).toContain('抠图模型没下载下来')
    const dismissButton = strip!.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('generationCommon.error.dismiss')}"]`)
    await act(async () => dismissButton!.click())
    expect(onDismiss).toHaveBeenCalledOnce()

    // Auto-clear when a new outgoing edge (e.g. "生成视频" / derived quick action) is created from the node.
    const failedRegen = goodImageNode({ status: 'success', error: 'HTTP 500' })
    const videoNode: GenerationCanvasNode = {
      id: 'vid-1', kind: 'video', title: 'v', prompt: '', categoryId: 'shots', position: { x: 400, y: 0 }, status: 'idle',
    }
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [failedRegen, videoNode], edges: [], groups: [], selectedNodeIds: [] })
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <BaseGenerationNode node={failedRegen} selected={false} />
        </MantineProvider>,
      )
    })
    expect(container.querySelector('[data-node-below-failure-strip="true"]')).not.toBeNull()

    await act(async () => {
      useGenerationCanvasStore.getState().connectNodes('img-1', 'vid-1', 'first_frame')
    })
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'img-1')?.error).toBeUndefined()
  })
})
