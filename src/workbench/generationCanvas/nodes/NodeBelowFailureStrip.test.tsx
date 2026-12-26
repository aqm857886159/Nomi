// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useWhiteboardSession } from './whiteboard/whiteboardSession'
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
    useWhiteboardSession.setState({ nodeId: null })
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    useWhiteboardSession.setState({ nodeId: null })
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('keeps good image uncovered (no pink overlay) on regenerate failure, renders Connect Model action + dismiss button', async () => {
    const failedRegen = goodImageNode({
      status: 'success',
      error: 'NOMI_ERR::api-key-missing:: API key missing',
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

    // Connect Model action button is rendered and opens Model Access when clicked.
    const connectBtn = Array.from(strip!.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === i18n.t('onboardingProviders.entries.connectModel'),
    )
    expect(connectBtn).toBeDefined()
    await act(async () => connectBtn!.click())
    expect(openModelAccessMock).toHaveBeenCalledOnce()

    // Close button dismisses error while preserving good image and status='success'.
    const dismissButton = strip!.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('generationCommon.error.dismiss')}"]`)
    expect(dismissButton).not.toBeNull()
    await act(async () => dismissButton!.click())

    const updated = useGenerationCanvasStore.getState().nodes[0]!
    expect(updated.status).toBe('success')
    expect(updated.error).toBeUndefined()
    expect(updated.result?.url).toBe('nomi-local://asset/p/good.png')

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

  it('renders cutout failure with Retry + Close buttons in the below-card failure strip, and never renders benign feedback in the red strip', async () => {
    const onRetry = vi.fn()
    const onDismiss = vi.fn()
    const node = goodImageNode()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [] })

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <NodeBelowFailureStrip
            node={node}
            failure={{ message: '抠图模型没下载下来', onRetry }}
            onDismissFailure={onDismiss}
          />
        </MantineProvider>,
      )
    })
    const strip = container.querySelector<HTMLElement>('[data-node-below-failure-strip="true"]')
    expect(strip?.textContent).toContain('抠图模型没下载下来')
    const retryBtn = Array.from(strip!.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === i18n.t('generationCommon.observability.action.retry.main'),
    )
    expect(retryBtn).toBeDefined()
    await act(async () => retryBtn!.click())
    expect(onRetry).toHaveBeenCalledOnce()

    const dismissButton = strip!.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('generationCommon.error.dismiss')}"]`)
    await act(async () => dismissButton!.click())
    expect(onDismiss).toHaveBeenCalledOnce()

    // Contrast: when no failure is passed (only benign feedback elsewhere), failure strip does not mount at all.
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <NodeBelowFailureStrip node={node} failure={null} onDismissFailure={onDismiss} />
        </MantineProvider>,
      )
    })
    expect(container.querySelector('[data-node-below-failure-strip="true"]')).toBeNull()
  })

  it('auto-clears retained regenerate error when opening whiteboard or creating an outgoing video node', async () => {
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

    // Opening whiteboard clears retained node.error on status='success'.
    await act(async () => {
      useWhiteboardSession.setState({ nodeId: 'img-1' })
    })
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'img-1')?.error).toBeUndefined()

    // Restore failure and verify outgoing video edge also clears it.
    useWhiteboardSession.setState({ nodeId: null })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [failedRegen, videoNode], edges: [], groups: [], selectedNodeIds: [] })
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <BaseGenerationNode node={failedRegen} selected={false} />
        </MantineProvider>,
      )
    })
    await act(async () => {
      useGenerationCanvasStore.getState().connectNodes('img-1', 'vid-1', 'first_frame')
    })
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'img-1')?.error).toBeUndefined()
  })
})
