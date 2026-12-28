// @vitest-environment jsdom
// #107: 点完图片卡 / 视频卡的生成（或失败卡重试 / 关闭）后键盘留在提示词框里，顺手按退格 / 删除不删卡；
// 视频卡出结果或换结果时不重挂生成框、不丢焦点；点标题栏 / 卡身失焦后再按退格 / 删除照样删得掉（不加删除锁）。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCanvasKeydownHandler } from '../components/useCanvasShortcuts'
import { resetShortcutSurfaceForTest } from '../../shortcutSurface'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import BaseGenerationNode from './BaseGenerationNode'
import { clearNodePromptFocus } from './nodePromptFocus'

const mocks = vi.hoisted(() => ({
  startGeneration: vi.fn(async () => undefined),
  confirmAndRunNode: vi.fn(async () => 'started' as const),
  productionRetry: vi.fn<() => (() => void) | null>(() => null),
  localRetry: vi.fn<() => (() => void) | null>(() => null),
}))

vi.mock('./useProductionNodeRetry', () => ({
  useProductionNodeRetry: () => mocks.productionRetry(),
}))
vi.mock('./localStepRedo', () => ({
  localStepRedoOf: () => mocks.localRetry(),
}))

vi.mock('./composerRun', () => ({
  startGenerationFromComposer: mocks.startGeneration,
}))
vi.mock('../runner/generationRunController', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runner/generationRunController')>()),
  canRunGenerationNode: () => true,
  unmetReferenceDependencyForNode: () => null,
  confirmAndRunNode: mocks.confirmAndRunNode,
}))
vi.mock('../runner/generationScopeFacts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runner/generationScopeFacts')>()),
  collectUngeneratedReferenceAncestors: () => [],
}))
vi.mock('../adapters/modelOptionsAdapter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../adapters/modelOptionsAdapter')>()),
  useGenerationModelOptionsState: () => ({ status: 'ready', options: [] }),
}))
vi.mock('./controls/useChannelCreateBody', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./controls/useChannelCreateBody')>()),
  useVendorMappingsReader: () => () => undefined,
}))
vi.mock('../spend/useSendCost', () => ({
  useSendCost: () => ({}),
}))
vi.mock('../spend/useSendCostLowBalance', () => ({
  useSendCostLowBalance: () => undefined,
}))
vi.mock('./LazyNodeGenerationComposer', async () => ({
  default: (await import('./NodeGenerationComposer')).default,
}))
vi.mock('./NodeParameterControls', () => ({
  default: ({ footer }: { footer?: { send?: { onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void; disabled?: boolean; busy?: boolean; ariaLabel?: string } } }) =>
    footer?.send ? (
      <button
        type="button"
        data-bar-segment="generate"
        aria-label={footer.send.ariaLabel}
        aria-busy={footer.send.busy}
        disabled={footer.send.disabled}
        onClick={footer.send.onClick}
      >
        ↑
      </button>
    ) : null,
}))
vi.mock('@xyflow/react', () => ({
  useViewportStore: (selector?: (state: { transform: [number, number, number] }) => unknown) =>
    selector ? selector({ transform: [0, 0, 1] }) : { transform: [0, 0, 1] },
  useNodesStore: () => false,
  useConnectionStore: () => false,
  useOptionsStore: () => false,
  useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
}))

let root: ReturnType<typeof createRoot>
let stage: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  mocks.startGeneration.mockReset().mockResolvedValue(undefined)
  mocks.confirmAndRunNode.mockReset().mockResolvedValue('started')
  mocks.productionRetry.mockReset().mockReturnValue(null)
  mocks.localRetry.mockReset().mockReturnValue(null)
  resetShortcutSurfaceForTest()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  stage = document.body.appendChild(document.createElement('div'))
  stage.setAttribute('data-shortcut-surface', 'canvas')
  stage.setAttribute('data-workspace-input-active', 'true')
  Object.defineProperty(stage, 'getClientRects', { value: () => [{ width: 1200, height: 800 }] })
  root = createRoot(stage)
})

afterEach(async () => {
  await act(async () => root.unmount())
  stage.remove()
  vi.unstubAllGlobals()
})

function MountedCard({ id }: { id: string }) {
  const node = useGenerationCanvasStore((state) => state.nodes.find((candidate) => candidate.id === id))
  const selected = useGenerationCanvasStore((state) => state.selectedNodeIds.includes(id))
  if (!node) return null
  return (
    <MantineProvider env="test">
      <BaseGenerationNode node={node} selected={selected} />
    </MantineProvider>
  )
}

function pressCanvasKey(key: 'Backspace' | 'Delete', target: EventTarget | null = document.activeElement) {
  const handler = createCanvasKeydownHandler({
    stageRef: { current: stage },
    selectedNodeCount: useGenerationCanvasStore.getState().selectedNodeIds.length,
    selectedGroupCount: 0,
    activeCategoryId: 'shots',
    setActiveEdge: () => {},
    cancelConnection: () => {},
    deleteSelectedNodes: () => useGenerationCanvasStore.getState().deleteSelectedNodes(),
    groupSelectedNodes: () => {},
    ungroupSelectedNodes: () => {},
    copySelectedNodes: () => {},
    cutSelectedNodes: () => {},
    pasteNodes: () => {},
    zoomByStep: () => {},
    undo: () => useGenerationCanvasStore.getState().undo(),
    redo: () => useGenerationCanvasStore.getState().redo(),
    duplicateSelectedNodes: () => {},
    connectSelectedNodes: () => {},
    openAddNodeMenu: () => {},
    tidyCanvas: () => {},
  })
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  Object.defineProperty(event, 'target', { value: target ?? document.body })
  handler(event)
}

describe('image and video cards keep prompt focus after clicking generate (#107)', () => {
  it.each([
    ['image', { id: 'img-1', type: 'image' as const, url: 'nomi-local://a.png', createdAt: 1 }, null],
    ['video', { id: 'vid-1', type: 'video' as const, url: 'nomi-local://v1.mp4', createdAt: 1 }, { id: 'vid-2', type: 'video' as const, url: 'nomi-local://v2.mp4', createdAt: 2 }],
  ] as const)('%s card: Backspace/Delete right after clicking Generate and after result arrives does not delete; selecting card frame still deletes', async (kind, firstResult, secondResult) => {
    const added = useGenerationCanvasStore.getState().addNode({ kind, prompt: 'storm over harbor', meta: {} })
    useGenerationCanvasStore.getState().selectNodes([added.id])
    clearNodePromptFocus(added.id)
    await act(async () => root.render(<MountedCard id={added.id} />))

    const promptBox = () => stage.querySelector<HTMLElement>('[data-node-composer-prompt] .ProseMirror')
    await vi.waitFor(() => expect(promptBox()).not.toBeNull())
    const initialEditorEl = promptBox()!
    const sendButton = stage.querySelector<HTMLButtonElement>('button[data-bar-segment="generate"]')!
    expect(sendButton).not.toBeNull()

    // Simulate clicking the generate button: browser moves focus to the button before firing click.
    await act(async () => {
      sendButton.focus()
      expect(document.activeElement).toBe(sendButton)
      sendButton.click()
      useGenerationCanvasStore.getState().updateNode(added.id, { status: 'running' })
    })

    expect(mocks.startGeneration).toHaveBeenCalledTimes(1)
    expect(initialEditorEl.contains(document.activeElement)).toBe(true)

    // Immediately pressing Backspace and Delete while generating must NOT delete the card.
    await act(async () => {
      pressCanvasKey('Backspace')
      pressCanvasKey('Delete')
    })
    expect(useGenerationCanvasStore.getState().nodes.some((n) => n.id === added.id)).toBe(true)

    // Landing the result (including video result switching on NodeVideoSessionProvider) must keep the same prompt editor mounted & focused.
    await act(async () => {
      useGenerationCanvasStore.getState().updateNode(added.id, { status: 'success', result: firstResult })
    })
    expect(promptBox()).toBe(initialEditorEl)
    expect(initialEditorEl.contains(document.activeElement)).toBe(true)

    await act(async () => {
      pressCanvasKey('Backspace')
      pressCanvasKey('Delete')
    })
    expect(useGenerationCanvasStore.getState().nodes.some((n) => n.id === added.id)).toBe(true)

    if (secondResult) {
      await act(async () => {
        useGenerationCanvasStore.getState().updateNode(added.id, { status: 'success', result: secondResult })
      })
      expect(promptBox()).toBe(initialEditorEl)
      expect(initialEditorEl.contains(document.activeElement)).toBe(true)
    }

    // Explicitly blurring the prompt (clicking the card title bar / card surface) while generating still allows deletion.
    await act(async () => {
      useGenerationCanvasStore.getState().updateNode(added.id, { status: 'running' })
      ;(document.activeElement as HTMLElement | null)?.blur()
      pressCanvasKey('Backspace', stage.querySelector('[data-node-label-row="true"]'))
    })
    expect(useGenerationCanvasStore.getState().nodes.some((n) => n.id === added.id)).toBe(false)
  })

  it('clicking retry on a failed image card returns focus to the prompt editor so Backspace does not delete the card', async () => {
    const added = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'neon alley', meta: {} })
    useGenerationCanvasStore.getState().updateNode(added.id, { status: 'error', error: 'request timeout' })
    useGenerationCanvasStore.getState().selectNodes([added.id])
    await act(async () => root.render(<MountedCard id={added.id} />))

    const promptEl = await vi.waitFor(() => {
      const el = stage.querySelector<HTMLElement>('[data-node-composer-prompt] .ProseMirror')
      expect(el).not.toBeNull()
      return el!
    })
    const retryButton = stage.querySelector<HTMLButtonElement>('[data-board="retired.fail-footer-overflow"] [data-decision-group] > :last-child button')
    expect(retryButton).not.toBeNull()

    await act(async () => {
      retryButton!.focus()
      retryButton!.click()
    })

    expect(mocks.confirmAndRunNode).toHaveBeenCalledWith(added.id, { initiator: 'user' })
    expect(promptEl.contains(document.activeElement)).toBe(true)
    await act(async () => pressCanvasKey('Backspace'))
    expect(useGenerationCanvasStore.getState().nodes.some((n) => n.id === added.id)).toBe(true)
  })

  it('clicking result-unknown resend, production rework, or local retry returns focus to the prompt editor', async () => {
    const cases = [
      {
        name: 'result-unknown resend',
        error: 'NOMI_ERR::submission-unknown::Previous submission result was not received',
        setup: () => ({ trigger: mocks.confirmAndRunNode, assert: (id: string) => expect(mocks.confirmAndRunNode).toHaveBeenCalledWith(id, { initiator: 'user', resend: true }) }),
      },
      {
        name: 'production rework',
        error: 'request timeout',
        setup: () => {
          const rework = vi.fn()
          mocks.productionRetry.mockReturnValue(rework)
          return { trigger: rework, assert: () => expect(rework).toHaveBeenCalledTimes(1) }
        },
      },
      {
        name: 'local retry',
        error: 'request timeout',
        setup: () => {
          const redo = vi.fn()
          mocks.localRetry.mockReturnValue(redo)
          return { trigger: redo, assert: () => expect(redo).toHaveBeenCalledTimes(1) }
        },
      },
    ] as const

    for (const item of cases) {
      mocks.confirmAndRunNode.mockClear()
      mocks.productionRetry.mockReset().mockReturnValue(null)
      mocks.localRetry.mockReset().mockReturnValue(null)
      const { assert } = item.setup()
      const added = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: item.name, meta: {} })
      useGenerationCanvasStore.getState().updateNode(added.id, { status: 'error', error: item.error })
      useGenerationCanvasStore.getState().selectNodes([added.id])
      await act(async () => root.render(<MountedCard id={added.id} />))

      const promptEl = await vi.waitFor(() => {
        const el = stage.querySelector<HTMLElement>('[data-node-composer-prompt] .ProseMirror')
        expect(el).not.toBeNull()
        return el!
      })
      const primaryButton = stage.querySelector<HTMLButtonElement>('[data-board="retired.fail-footer-overflow"] [data-decision-group] > :last-child button')
      expect(primaryButton, item.name).not.toBeNull()

      await act(async () => {
        primaryButton!.focus()
        primaryButton!.click()
      })

      assert(added.id)
      expect(promptEl.contains(document.activeElement), item.name).toBe(true)
      await act(async () => pressCanvasKey('Backspace'))
      expect(useGenerationCanvasStore.getState().nodes.some((n) => n.id === added.id), item.name).toBe(true)
    }
  })
})
