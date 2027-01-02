// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { tagNomiError } from '../../../../electron/shared/nomiErrorCodes'
import { categorizeVendorFailure, encodeStructuredErrorMessage } from '../../../../electron/shared/vendorFailure'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useWhiteboardSession } from './whiteboard/whiteboardSession'
import { NodeStageSurface } from './NodeStageSurface'
import { NodeBelowFailureStrip } from './sampleRow/NodeSampleRow'
import { userFailureText } from '../../observability/userText'
import { copyFailureDetails } from './copyFailureDetails'

vi.mock('./copyFailureDetails', () => ({ copyFailureDetails: vi.fn(async () => false) }))

const openModelAccessMock = vi.hoisted(() => vi.fn())
const removeBackgroundBlobMock = vi.hoisted(() => vi.fn())
const persistNodeImageBlobMock = vi.hoisted(() => vi.fn())
const confirmAndRunNodeMock = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../runner/generationRunController', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runner/generationRunController')>()),
  confirmAndRunNode: confirmAndRunNodeMock,
}))
vi.mock('../../observability/failureActionPorts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../observability/failureActionPorts')>()),
  openModelAccess: openModelAccessMock,
}))
vi.mock('../../../lib/removeBackground', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/removeBackground')>()),
  removeBackgroundBlob: removeBackgroundBlobMock,
}))
vi.mock('../adapters/persistNodeImage', () => ({
  persistNodeImageBlob: persistNodeImageBlobMock,
}))
vi.mock('../../project/projectCanvasReadSurface', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../project/projectCanvasReadSurface')>()),
  withProjectAction: (run: (project: { binding: { projectId: string }; assertCurrent: () => void; signal: AbortSignal }) => unknown) =>
    run({ binding: { projectId: 'p-1' }, assertCurrent() {}, signal: new AbortController().signal }),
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
import { useNodeImageEditing, type NodeInlineFailure } from './useNodeImageEditing'
import { GenerationListDetail } from '../../generation/list/GenerationListDetail'
import type { GenerationListCard } from '../../generation/list/generationListModel'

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
    removeBackgroundBlobMock.mockReset()
    persistNodeImageBlobMock.mockReset()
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

  it.each(['zh-CN', 'en'])('keeps the unknown submission actions below an earlier result (%s)', async locale => {
    await i18n.changeLanguage(locale)
    const node = goodImageNode({ status: 'error', error: tagNomiError('submission-unknown', 'Connection reset after submission') })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [] })
    await act(async () => {
      root.render(<MantineProvider env="test"><BaseGenerationNode node={node} selected={false} /></MantineProvider>)
    })
    const notice = container.querySelector<HTMLElement>('[data-node-below-failure-strip] [role="status"]')
    expect(notice?.getAttribute('aria-label')).toBe(i18n.t('generationCommon.observability.error.submissionUnknown.reason'))
    expect(notice?.closest('.generation-canvas-v2-node__preview')).toBeNull()
    const actions = Array.from(notice!.querySelectorAll('button'), button => button.textContent?.trim())
    expect(actions).toContain(i18n.t('generationCommon.observability.action.releaseRegenerate.main'))
    expect(actions).not.toContain(i18n.t('generationCommon.observability.action.retry.main'))
  })

  it('keeps good image uncovered (no pink overlay) on regenerate failure, renders Connect Model action + dismiss button', async () => {
    const failedRegen = goodImageNode({
      status: 'error',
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

    // No opaque pink overlay covering the existing image, and no duplicate top failure banner above the card.
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.querySelector('[data-node-inline-status] [data-generation-status]')).toBeNull()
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

  it.each(['zh-CN', 'en'])('discloses an unclassified provider reply below a retained image in %s', async locale => {
    await i18n.changeLanguage(locale)
    const upstreamMsg = 'The render farm returned an unrecognised state after the third checkpoint.'
    const upstreamCode = 'render_farm_state'
    const reply = upstreamMsg + ' team@example.invalid https://example.invalid/job?sig=fixture-only'
    const encoded = encodeStructuredErrorMessage({
      vendorKey: 'fixture', httpStatus: 404, upstreamMsg: reply, upstreamCode,
      ...categorizeVendorFailure(404, undefined, { code: upstreamCode, message: reply }),
    }, 'Provider request failed (HTTP 404) at fixture POST http://127.0.0.1:1234/v1/chat/completions: ' + reply)
    const error = `Error invoking remote method 'nomi:tasks:canvas-submit': Error: ${encoded}`
    const node = goodImageNode({ status: 'error', error })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [] })
    await act(async () => {
      root.render(<MantineProvider env="test"><BaseGenerationNode node={node} selected={false} /></MantineProvider>)
    })
    expect(container.querySelector('[role="alert"]')).toBeNull()
    const strip = container.querySelector<HTMLElement>('[data-node-below-failure-strip]')!
    expect(strip.textContent).toContain(locale === 'en' ? upstreamMsg : i18n.t('generationCommon.observability.error.unknown.reason'))
    expect(strip.textContent).toContain(upstreamCode)
    const toggle = Array.from(strip.querySelectorAll('button')).find(
      button => button.textContent?.trim() === i18n.t('generationCommon.error.technicalDetails'),
    )!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(strip.querySelector('pre')).toBeNull()
    await act(async () => toggle.click())
    const details = strip.querySelector('pre')!.textContent
    expect(details).toContain(i18n.t('generationCommon.error.providerMessage') + upstreamMsg)
    expect(details).toContain(upstreamCode)
    const transportOrSecret = /Error invoking|nomi:tasks:|Provider request failed|127\.0\.0\.1|example\.invalid|fixture-only/
    expect(strip.textContent).not.toMatch(transportOrSecret)
    const copy = Array.from(strip.querySelectorAll('button')).find(
      button => button.textContent?.trim() === i18n.t('generationCommon.error.copyDetails'),
    )!
    await act(async () => copy.click())
    expect(copyFailureDetails).toHaveBeenCalledOnce()
    const copied = vi.mocked(copyFailureDetails).mock.calls[0]![0]
    expect(copied).toContain(upstreamMsg)
    expect(copied).toContain(upstreamCode)
    expect(copied).not.toMatch(transportOrSecret)
    expect(useGenerationCanvasStore.getState().nodes[0]?.result?.url).toBe(node.result?.url)
    await act(async () => toggle.click())
    expect(strip.querySelector('pre')).toBeNull()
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
    const failedRegen = goodImageNode({ status: 'error', error: 'HTTP 500' })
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

    // Opening whiteboard clears retained node.error and restores status='success'.
    await act(async () => {
      useWhiteboardSession.setState({ nodeId: 'img-1' })
    })
    const afterWhiteboard = useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'img-1')
    expect(afterWhiteboard?.status).toBe('success')
    expect(afterWhiteboard?.error).toBeUndefined()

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
    const afterConnect = useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'img-1')
    expect(afterConnect?.status).toBe('success')
    expect(afterConnect?.error).toBeUndefined()
  })

  it('real useNodeImageEditing cutout failure renders Retry in below-card strip and Retry re-runs cutout to success', async () => {
    const node = goodImageNode()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [] })
    removeBackgroundBlobMock
      .mockRejectedValueOnce(new Error('network timeout'))
      .mockResolvedValueOnce(new Blob(['png'], { type: 'image/png' }))
    persistNodeImageBlobMock.mockResolvedValue({ media: { url: 'nomi-local://asset/p/cutout.png' }, localOnly: true })

    function Harness() {
      const liveNode = useGenerationCanvasStore((s) => s.nodes.find((n) => n.id === 'img-1')!)
      const [feedback, setFeedback] = React.useState<string | null>(null)
      const [inlineFailure, setInlineFailure] = React.useState<NodeInlineFailure | null>(null)
      const editing = useNodeImageEditing(
        liveNode,
        { width: 320, height: 180 },
        setFeedback,
        () => setFeedback(null),
        setInlineFailure,
      )
      return (
        <div>
          <button type="button" data-testid="trigger-cutout" onClick={() => void editing.handleRemoveBackground()}>cutout</button>
          <NodeBelowFailureStrip
            node={liveNode}
            failure={inlineFailure}
            onDismissFailure={() => setInlineFailure(null)}
            info={feedback}
            onDismissInfo={() => setFeedback(null)}
          />
        </div>
      )
    }

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <Harness />
        </MantineProvider>,
      )
    })

    // First cutout fails -> red below-card failure strip with real Retry button.
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="trigger-cutout"]')!.click()
    })
    expect(removeBackgroundBlobMock).toHaveBeenCalledTimes(1)
    const strip = container.querySelector<HTMLElement>('[data-node-below-failure-strip="true"]')
    expect(strip).not.toBeNull()
    const retryBtn = Array.from(strip!.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === i18n.t('generationCommon.observability.action.retry.main'),
    )
    expect(retryBtn).toBeDefined()

    // Clicking Retry re-invokes removeBackgroundBlob, clears the failure strip, and appends the cutout version!
    await act(async () => {
      retryBtn!.click()
    })
    expect(removeBackgroundBlobMock).toHaveBeenCalledTimes(2)
    expect(container.querySelector('[data-node-below-failure-strip="true"]')).toBeNull()
    expect(useGenerationCanvasStore.getState().nodes[0]?.result?.url).toBe('nomi-local://asset/p/cutout.png')
  })

  it('renders benign info feedback outside the red failure strip and reports its height via onSpace so composer never overlaps it', async () => {
    const node = goodImageNode()
    const onSpace = vi.fn()
    const onDismissInfo = vi.fn()
    const originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 28 })
    try {
      await act(async () => {
        root.render(
          <MantineProvider env="test">
            <NodeBelowFailureStrip
              node={node}
              failure={null}
              info={i18n.t('generationCommon.resultDownload.saved')}
              onDismissInfo={onDismissInfo}
              onSpace={onSpace}
            />
          </MantineProvider>,
        )
      })
      expect(container.querySelector('[data-node-below-failure-strip="true"]')).toBeNull()
      const infoStrip = container.querySelector<HTMLElement>('[data-node-below-info-strip="true"]')
      expect(infoStrip).not.toBeNull()
      expect(infoStrip!.className).not.toContain('text-nomi-danger-ink')
      expect(infoStrip!.textContent).toContain(i18n.t('generationCommon.resultDownload.saved'))
      // Reported space includes gap + measured strip height (28px).
      expect(onSpace).toHaveBeenCalledWith(expect.any(Number))
      expect(onSpace.mock.calls.at(-1)?.[0]).toBeGreaterThan(28)

      const closeBtn = infoStrip!.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('common.close')}"]`)
      expect(closeBtn).not.toBeNull()
      await act(async () => closeBtn!.click())
      expect(onDismissInfo).toHaveBeenCalledOnce()
    } finally {
      if (originalOffsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight)
      else delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight
    }
  })

  it('GenerationListDetail clears version A inline failure strip immediately when switching to version B', async () => {
    const v1 = { id: 'r-1', type: 'image' as const, url: 'nomi-local://asset/p/v1.png', createdAt: 1 }
    const v2 = { id: 'r-2', type: 'image' as const, url: 'nomi-local://asset/p/v2.png', createdAt: 2 }
    const node = goodImageNode({ result: v2, history: [v2, v1] })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [] })
    removeBackgroundBlobMock.mockRejectedValueOnce(new Error('cutout boom'))

    const card: GenerationListCard = {
      key: node.id,
      nodeId: node.id,
      variant: 'generation',
      storyboardShotNumber: null,
      storyboardScope: null,
      title: node.title,
      status: 'done',
      referenceNodeIds: [],
    }
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <GenerationListDetail card={card} onBack={vi.fn()} />
        </MantineProvider>,
      )
    })

    // Trigger real cutout action in GenerationListDetail's shared stage toolbar.
    const removeBgBtn = container.querySelector<HTMLButtonElement>(
      `button[aria-label="${i18n.t('generationCommon.imageToolbar.removeBackground')}"]`,
    )
    expect(removeBgBtn).not.toBeNull()
    await act(async () => {
      removeBgBtn!.click()
    })
    expect(container.querySelector('[data-node-below-failure-strip="true"]')).not.toBeNull()

    // Switch active version from v2 to v1 -> version v2's failure strip must vanish immediately!
    await act(async () => {
      useGenerationCanvasStore.getState().setNodeMainResult(node.id, 'r-1')
    })
    expect(container.querySelector('[data-node-below-failure-strip="true"]')).toBeNull()
  })

  it('ignores stale late cutout failure from version A when user switches to version B while cutout is pending', async () => {
    const v1 = { id: 'r-1', type: 'image' as const, url: 'nomi-local://asset/p/v1.png', createdAt: 1 }
    const v2 = { id: 'r-2', type: 'image' as const, url: 'nomi-local://asset/p/v2.png', createdAt: 2 }
    const node = goodImageNode({ result: v2, history: [v2, v1] })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [] })

    let rejectCutout!: (error: Error) => void
    removeBackgroundBlobMock.mockImplementationOnce(
      () => new Promise<Blob>((_resolve, reject) => { rejectCutout = reject }),
    )

    const card: GenerationListCard = {
      key: node.id,
      nodeId: node.id,
      variant: 'generation',
      storyboardShotNumber: null,
      storyboardScope: null,
      title: node.title,
      status: 'done',
      referenceNodeIds: [],
    }
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <GenerationListDetail card={card} onBack={vi.fn()} />
        </MantineProvider>,
      )
    })

    // Start cutout on version v2 (stays pending).
    const removeBgBtn = container.querySelector<HTMLButtonElement>(
      `button[aria-label="${i18n.t('generationCommon.imageToolbar.removeBackground')}"]`,
    )
    expect(removeBgBtn).not.toBeNull()
    await act(async () => {
      removeBgBtn!.click()
    })
    expect(removeBackgroundBlobMock).toHaveBeenCalledTimes(1)

    // While v2's cutout is still pending, switch main version to v1.
    await act(async () => {
      useGenerationCanvasStore.getState().setNodeMainResult(node.id, 'r-1')
    })

    // Now v2's cutout fails late -> must NOT display a failure strip on v1 (nor allow retrying cutout on v1)!
    await act(async () => {
      rejectCutout(new Error('late timeout on v2'))
    })
    expect(container.querySelector('[data-node-below-failure-strip="true"]')).toBeNull()
    expect(useGenerationCanvasStore.getState().nodes[0]?.result?.id).toBe('r-1')
    expect(useGenerationCanvasStore.getState().nodes[0]?.status).toBe('success')
    expect(removeBackgroundBlobMock).toHaveBeenCalledTimes(1)
  })

  it('stale cutout progress and late failure from version A never clobber an active running generation on switched version B', async () => {
    const v1 = { id: 'r-1', type: 'image' as const, url: 'nomi-local://asset/p/v1.png', createdAt: 1 }
    const v2 = { id: 'r-2', type: 'image' as const, url: 'nomi-local://asset/p/v2.png', createdAt: 2 }
    const node = goodImageNode({ result: v2, history: [v2, v1] })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [] })

    let emitProgress!: (p: { key: string; current: number; total: number }) => void
    let rejectCutout!: (error: Error) => void
    removeBackgroundBlobMock.mockImplementationOnce(
      (_url: string, onProgress: (p: { key: string; current: number; total: number }) => void) =>
        new Promise<Blob>((_resolve, reject) => {
          emitProgress = onProgress
          rejectCutout = reject
        }),
    )

    const card: GenerationListCard = {
      key: node.id,
      nodeId: node.id,
      variant: 'generation',
      storyboardShotNumber: null,
      storyboardScope: null,
      title: node.title,
      status: 'done',
      referenceNodeIds: [],
    }
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <GenerationListDetail card={card} onBack={vi.fn()} />
        </MantineProvider>,
      )
    })

    // 1. Start cutout on version v2.
    const removeBgBtn = container.querySelector<HTMLButtonElement>(
      `button[aria-label="${i18n.t('generationCommon.imageToolbar.removeBackground')}"]`,
    )
    expect(removeBgBtn).not.toBeNull()
    await act(async () => {
      removeBgBtn!.click()
    })
    expect(removeBackgroundBlobMock).toHaveBeenCalledTimes(1)

    // 2. Switch main version to v1 and start a new running generation on v1.
    await act(async () => {
      useGenerationCanvasStore.getState().setNodeMainResult(node.id, 'r-1')
      useGenerationCanvasStore.getState().updateNode(node.id, {
        status: 'running',
        progress: {
          runId: 'gen-v1',
          taskKind: 'image',
          report: { phase: 'generating', message: '生成中', percent: 42, updatedAt: Date.now() },
          updatedAt: Date.now(),
        },
      })
    })

    // 3. Stale cutout emits progress, then rejects late -> must NOT overwrite v1's running status or progress.runId, and show zero failure strip.
    await act(async () => {
      emitProgress({ key: 'compute:inference', current: 1, total: 2 })
      rejectCutout(new Error('late timeout on v2'))
    })

    const liveNode = useGenerationCanvasStore.getState().nodes[0]!
    expect(liveNode.result?.id).toBe('r-1')
    expect(liveNode.status).toBe('running')
    expect(liveNode.progress?.runId).toBe('gen-v1')
    expect(liveNode.progress?.report?.percent).toBe(42)
    expect(container.querySelector('[data-node-below-failure-strip="true"]')).toBeNull()
  })

  it('keeps good image uncovered when re-generation enters recoverable state, rendering recoverable actions below the card', async () => {
    const recoverableWithGoodImage = goodImageNode({
      status: 'recoverable',
      error: 'Polling timed out',
      runs: [{ id: 'run-2', taskId: 'provider-task-42', status: 'recoverable', startedAt: 2, updatedAt: 3 }],
    })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [recoverableWithGoodImage], edges: [], groups: [], selectedNodeIds: [] })

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <BaseGenerationNode node={recoverableWithGoodImage} selected={false} />
        </MantineProvider>,
      )
    })

    // Preview must NOT be covered by an absolute inset-0 recoverable overlay.
    expect(container.querySelector('.generation-canvas-v2-node__preview [role="status"]')).toBeNull()
    const belowStrip = container.querySelector<HTMLElement>('[data-node-below-failure-strip="true"]')
    expect(belowStrip).not.toBeNull()
    expect(belowStrip!.textContent).toContain(i18n.t('generationCommon.production.runAction.retry-retrieval'))
    expect(belowStrip!.textContent).toContain(i18n.t('generationCommon.observability.action.releaseRegenerate.main'))
    // The overlay itself inside below-strip must NOT use absolute inset-0.
    const recoverableCard = belowStrip!.querySelector<HTMLElement>('[role="status"]')
    expect(recoverableCard?.className).not.toContain('inset-0')
  })

  it('shows runFailed feedback when clicking release-regenerate on a preserved-result recoverable card fails', async () => {
    const boom = new Error('gateway 503')
    confirmAndRunNodeMock.mockRejectedValueOnce(boom)
    const recoverableWithGoodImage = goodImageNode({
      status: 'recoverable',
      error: 'Polling timed out',
      runs: [{ id: 'run-2', taskId: 'provider-task-42', status: 'recoverable', startedAt: 2, updatedAt: 3 }],
    })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [recoverableWithGoodImage], edges: [], groups: [], selectedNodeIds: [] })

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <BaseGenerationNode node={recoverableWithGoodImage} selected={false} />
        </MantineProvider>,
      )
    })

    const resendLabel = i18n.t('generationCommon.observability.action.releaseRegenerate.main')
    const resendBtn = [...container.querySelectorAll<HTMLButtonElement>('[data-node-below-failure-strip="true"] button')]
      .find((btn) => btn.textContent?.includes(resendLabel))
    expect(resendBtn).toBeDefined()

    await act(async () => {
      resendBtn!.click()
      await Promise.resolve()
    })

    expect(confirmAndRunNodeMock).toHaveBeenCalledWith(recoverableWithGoodImage.id, { initiator: 'user', resend: true })
    expect(container.textContent).toContain(userFailureText('generationCommon.batchPlan.runFailed', boom))
  })
})
