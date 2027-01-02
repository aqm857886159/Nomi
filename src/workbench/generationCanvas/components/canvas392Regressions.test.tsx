// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { useToastStore } from '../../../ui/toast'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { clearHistory as resetCanvasHistory } from '../events/canvasPatchHistory'
import { registerCanvasViewMeasure } from '../store/canvasVisibleArea'
import { useCanvasFrameActions } from './useCanvasFrameActions'
import { buildCanvasMenuActions } from './useCanvasMenuActions'
import { edgeTypes } from '../reactFlow/GenerationCanvasReactFlowNodes'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { NodeStageSurface } from '../nodes/NodeStageSurface'
import NodeVideoFrameToolbar from '../nodes/NodeVideoFrameToolbar'
import { NodeVideoSessionProvider } from '../nodes/NodeVideoSession'
import { NodeStageHostContext } from '../nodes/nodeStageHostContext'
import { buildContactSheetNode } from '../nodes/buildContactSheetNode'
import StoryboardShotTable from '../../creation/storyboard/StoryboardShotTable'
import { StoryboardPlanEditorFooter } from '../../creation/storyboard/StoryboardPlanEditorFooter'
import { isShotRowCompleted, type StoryboardRowRuntime } from '../../creation/storyboard/exec/storyboardRowStatus'
import type { StoryboardPlan } from '../../../../electron/shared/storyboard/storyboardPlan'

const mocks = vi.hoisted(() => ({
  trim: vi.fn(),
  persistNodeImageBlob: vi.fn(),
}))

vi.mock('../adapters/persistNodeImage', () => ({
  persistNodeImageBlob: mocks.persistNodeImageBlob,
}))

vi.mock('../../project/projectCanvasReadSurface', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../project/projectCanvasReadSurface')>()),
  withProjectAction: (run: (project: { binding: { projectId: string }; assertCurrent: () => void; signal: AbortSignal }) => unknown) =>
    run({ binding: { projectId: 'p-392' }, assertCurrent() {}, signal: new AbortController().signal }),
}))

vi.mock('@xyflow/react', async (importOriginal) => {
  const original = await importOriginal<typeof import('@xyflow/react')>()
  return {
    ...original,
    BaseEdge: ({ path }: { path: string }) => React.createElement('path', { d: path, 'data-testid': 'base-edge' }),
    EdgeLabelRenderer: ({ children }: { children: React.ReactNode }) => React.createElement('div', { 'data-testid': 'edge-label-renderer' }, children),
    getBezierPath: () => ['M 0 0 L 100 0', 50, 0, 0, 0] as [string, number, number, number, number],
    useViewportStore: () => 1,
    useNodesStore: () => false,
    useConnectionStore: () => false,
    useOptionsStore: () => false,
    useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  }
})

const makeImageNode = (id: string, x = 0, y = 0, groupId?: string): GenerationCanvasNode => ({
  id,
  kind: 'image',
  title: `shot-${id}`,
  prompt: 'scene',
  categoryId: 'shots',
  position: { x, y },
  size: { width: 320, height: 180 },
  status: 'success',
  result: { id: `res-${id}`, type: 'image', url: `nomi-local://asset/p/${id}.png`, createdAt: 1 },
  ...(groupId ? { groupId } : {}),
})

describe('Issue #392 regressions: undo toasts, edge disconnect safety, variant placement, Esc cancel, and completed counts', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  let unregisterView: (() => void) | null = null
  let pushedToasts: Array<{ message?: unknown; actionLabel?: string; onAction?: () => void }>

  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN')
    vi.clearAllMocks()
    resetCanvasHistory()
    pushedToasts = []
    vi.spyOn(useToastStore.getState(), 'push').mockImplementation((input) => {
      pushedToasts.push(input as { message?: unknown; actionLabel?: string; onAction?: () => void })
      return input.id ?? 'mock-toast'
    })
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('CSS', { escape: (value: string) => value })
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
    ;(window as unknown as { nomiDesktop?: unknown }).nomiDesktop = {
      video: { trim: mocks.trim, cancelTrim: vi.fn(), onTrimProgress: () => () => {} },
    }
    container = document.createElement('div')
    container.setAttribute('data-workspace-input-active', 'true')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    unregisterView?.()
    unregisterView = null
    if (root) await act(async () => root.unmount())
    container?.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('Item 34: deleting a 9-node group via group toolbar/frame menu shows an Undo toast and clicking Undo restores all 9 nodes', async () => {
    const nineNodes = Array.from({ length: 9 }, (_, i) => makeImageNode(`n-${i + 1}`, (i % 3) * 340, Math.floor(i / 3) * 200, 'grp-9'))
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: nineNodes,
      edges: [],
      groups: [{ id: 'grp-9', name: '九宫格', categoryId: 'shots', nodeIds: nineNodes.map((n) => n.id), colorToken: 'ocean', createdAt: 1, updatedAt: 1 }],
      selectedNodeIds: [],
    })

    let triggerDelete!: () => void
    function Harness() {
      const stageRef = React.useRef<HTMLDivElement>(null)
      const actions = useCanvasFrameActions({ readOnly: false, stageRef })
      triggerDelete = () => actions.runFrameAction('grp-9', 'delete')
      return <div ref={stageRef} />
    }

    await act(async () => {
      root.render(<MantineProvider env="test"><Harness /></MantineProvider>)
    })

    await act(async () => { triggerDelete() })
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)

    const undoToast = pushedToasts.find((item) => item.message === i18n.t('generationCommon.canvas.deletedNodesUndo', { count: 9 }))
    expect(undoToast).toBeDefined()
    expect(undoToast?.actionLabel).toBe(i18n.t('common.undo'))

    await act(async () => { undoToast?.onAction?.() })
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(9)
    expect(useGenerationCanvasStore.getState().groups).toHaveLength(1)
  })

  it('Item 34: deleting 9 selected nodes via node context menu shows an Undo toast and restores all 9 nodes', () => {
    const nineNodes = Array.from({ length: 9 }, (_, i) => makeImageNode(`m-${i + 1}`, i * 40, 0))
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: nineNodes,
      edges: [],
      groups: [],
      selectedNodeIds: [],
    })
    useGenerationCanvasStore.getState().selectNodes(nineNodes.map((n) => n.id))

    const actions = buildCanvasMenuActions({
      activeCategoryId: 'shots',
      contextNodeMenu: { target: 'node', nodeId: 'm-1', frameId: null, clientX: 100, clientY: 100, canvasX: 100, canvasY: 100 },
      setContextNodeMenu: vi.fn(),
      connectionCreateMenu: null,
      setConnectionCreateMenu: vi.fn(),
      addNode: () => ({ id: 'x' }),
      copySelectedNodes: vi.fn(),
      cutSelectedNodes: vi.fn(),
      pasteAtClientPoint: vi.fn(),
      groupSelectedNodes: vi.fn(),
      deleteSelectedNodes: () => useGenerationCanvasStore.getState().deleteSelectedNodes(),
    })

    actions.handleNodeContextAction('delete')
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)

    const undoToast = pushedToasts.find(
      (item) => item.message === i18n.t('generationCommon.canvas.deletedNodesUndo', { count: 9 }),
    )
    expect(undoToast).toBeDefined()
    undoToast?.onAction?.()
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(9)
  })

  it('Item 43: edge × button offsets above the midpoint, ignores accidental double-click, and single-click disconnects with Undo toast', async () => {
    const src = makeImageNode('src', 0, 0)
    const dst = makeImageNode('dst', 500, 0)
    const edge = { id: 'edge-1', source: 'src', target: 'dst', mode: 'reference' as const }
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [src, dst], edges: [edge], groups: [], selectedNodeIds: [] })

    const EdgeComponent = edgeTypes.generation
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <svg>
            <EdgeComponent
              id="edge-1"
              source="src"
              target="dst"
              sourceX={320}
              sourceY={90}
              targetX={500}
              targetY={90}
              sourcePosition={'right' as never}
              targetPosition={'left' as never}
              selected
              data={{ generationEdge: edge, sourceNode: src, targetNode: dst, readOnly: false, incident: false } as never}
            />
          </svg>
        </MantineProvider>,
      )
    })

    const btn = container.querySelector<HTMLButtonElement>('button[data-edge-disconnect]')
    expect(btn).not.toBeNull()
    expect(btn!.getAttribute('class')).toContain('-translate-y-4')

    // Fast double-click (detail: 2) on edge must NOT accidentally disconnect.
    await act(async () => {
      btn!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }))
    })
    expect(useGenerationCanvasStore.getState().edges).toHaveLength(1)

    // Deliberate single click (detail: 1) disconnects and pushes an Undo toast.
    await act(async () => {
      btn!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
    })
    expect(useGenerationCanvasStore.getState().edges).toHaveLength(0)

    const undoToast = pushedToasts.find(
      (item) => item.message === i18n.t('generationCommon.canvas.edge.disconnectedUndo'),
    )
    expect(undoToast).toBeDefined()
    expect(undoToast?.actionLabel).toBe(i18n.t('common.undo'))

    await act(async () => { undoToast?.onAction?.() })
    expect(useGenerationCanvasStore.getState().edges).toHaveLength(1)
  })

  it('Item 15: duplicateNodeForRegeneration keeps the new variant inside the visible free area above bottom docks', () => {
    unregisterView = registerCanvasViewMeasure(() => ({
      stage: { width: 1280, height: 800 },
      free: { left: 40, top: 60, width: 1180, height: 620 },
      viewport: { categoryId: 'shots', zoom: 1, offset: { x: 0, y: 0 } },
    }))
    // Source card sits near the bottom edge of the free area, and another card blocks +40,+40.
    const src = makeImageNode('src', 100, 480)
    const blocker = makeImageNode('blk', 140, 520)
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [src, blocker], edges: [], groups: [], selectedNodeIds: ['src'] })

    const dup = useGenerationCanvasStore.getState().duplicateNodeForRegeneration('src')
    expect(dup).not.toBeNull()
    // Must stay inside the visible free rect (x >= 40, y >= 60, bottom <= 680).
    expect(dup!.position.x).toBeGreaterThanOrEqual(40)
    expect(dup!.position.y).toBeGreaterThanOrEqual(60)
    expect(dup!.position.y + (dup!.size?.height ?? 180)).toBeLessThanOrEqual(680)
  })

  it('Bottom-line 1: Crop overlay Esc cancels without modifying the original image', async () => {
    const img = makeImageNode('crop-1', 0, 0)
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [img], edges: [], groups: [], selectedNodeIds: ['crop-1'] })

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <NodeStageSurface
            host="list-detail"
            node={img}
            selected
            onFeedback={vi.fn()}
            renderLayout={({ stage, actions }) => <>{stage}{actions}</>}
          />
        </MantineProvider>,
      )
    })

    // Open Refine menu -> Crop, or open edit directly via stage toolbar button.
    // In list-detail, ImageStageActionRow has Refine menu; open it and trigger Crop.
    const buttons = Array.from(container.querySelectorAll('button'))
    const refineTrigger = buttons.find((b) => b.textContent?.includes(i18n.t('generationCommon.quickActions.refine')))
    expect(refineTrigger).toBeDefined()
    await act(async () => {
      refineTrigger!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
      refineTrigger!.click()
    })
    const cropItem = Array.from(document.querySelectorAll('[role="menuitem"]')).find(
      (item) => item.textContent?.includes(i18n.t('generationCommon.imageToolbar.crop')),
    ) as HTMLElement | undefined
    expect(cropItem).toBeDefined()
    await act(async () => { cropItem!.click() })
    expect(container.querySelector('[data-crop-stage="true"]')).not.toBeNull()

    // Press Escape -> crop overlay closes and original image is untouched.
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(container.querySelector('[data-crop-stage="true"]')).toBeNull()
    expect(useGenerationCanvasStore.getState().nodes[0]?.result?.url).toBe(img.result?.url)
    expect(useGenerationCanvasStore.getState().nodes[0]?.history).toEqual(img.history)
  })

  it('Bottom-line 1: Video trim Esc cancels after range drag without invoking trim or touching original video', async () => {
    const vid: GenerationCanvasNode = {
      id: 'vid-1',
      kind: 'video',
      title: 'Clip 1',
      prompt: 'rain',
      categoryId: 'shots',
      position: { x: 0, y: 0 },
      size: { width: 320, height: 180 },
      status: 'success',
      result: { id: 'v-1', type: 'video', url: 'nomi-local://asset/p/v1.mp4', createdAt: 1, durationSeconds: 10 },
    }
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [vid], edges: [], groups: [], selectedNodeIds: ['vid-1'] })

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <NodeStageHostContext.Provider value="list-detail">
            <NodeVideoSessionProvider node={vid} writable>
              <NodeVideoFrameToolbar
                reportFeedback={vi.fn()}
                node={vid}
                downloading={false}
                onDownload={vi.fn()}
                onPreview={vi.fn()}
                onOpenProvenance={vi.fn()}
              />
            </NodeVideoSessionProvider>
          </NodeStageHostContext.Provider>
        </MantineProvider>,
      )
    })

    const trimBtn = container.querySelector<HTMLButtonElement>('[data-toolbar-action="trim"]')
    expect(trimBtn).not.toBeNull()
    await act(async () => { trimBtn!.click() })
    expect(container.querySelector('[data-video-clip-panel]')).not.toBeNull()

    // Focus range slider inside trim filmstrip and press Escape.
    const startHandle = container.querySelector<HTMLInputElement>('[data-trim-handle="start"]')
    expect(startHandle).not.toBeNull()
    startHandle!.focus()
    await act(async () => {
      startHandle!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })

    expect(container.querySelector('[data-video-clip-panel]')).toBeNull()
    expect(mocks.trim).not.toHaveBeenCalled()
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
    expect(useGenerationCanvasStore.getState().nodes[0]?.result?.url).toBe('nomi-local://asset/p/v1.mp4')
  })

  it('Item 35: undoing a newly created contact-sheet overview removes the whole node in one Cmd+Z with no blank card left behind', async () => {
    const a = makeImageNode('a', 0, 0)
    const b = makeImageNode('b', 400, 0)
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [a, b], edges: [], groups: [], selectedNodeIds: ['a', 'b'] })

    const fakeCtx = { fillStyle: '', font: '', textAlign: '', textBaseline: '', fillRect: vi.fn(), drawImage: vi.fn(), fillText: vi.fn() }
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() { return fakeCtx }
      async convertToBlob() { return new Blob(['png'], { type: 'image/png' }) }
    })
    vi.stubGlobal('Image', class {
      onload: (() => void) | null = null
      naturalWidth = 320
      naturalHeight = 180
      set src(_v: string) { queueMicrotask(() => this.onload?.()) }
    })
    mocks.persistNodeImageBlob.mockResolvedValue({ media: { url: 'nomi-local://asset/p/sheet.png' }, localOnly: true })

    const ok = await buildContactSheetNode(['a', 'b'], vi.fn())
    expect(ok).toBe(true)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(3)

    // Single undo must remove the contact sheet completely — no blank card left behind.
    useGenerationCanvasStore.getState().undo()
    expect(useGenerationCanvasStore.getState().nodes.map((n) => n.id)).toEqual(['a', 'b'])
  })

  it('Bottom-line 3: StoryboardShotTable scene header keeps doneCount when a shot with a good image fails re-generation', async () => {
    const plan: StoryboardPlan = {
      title: 'Ad',
      aspectRatio: '16:9',
      anchors: [],
      scenes: [{ id: 'sc-1', title: 'Scene 1' }],
      shots: [
        { shotId: 's1', index: 1, sceneId: 'sc-1', shotKind: 'image', prompt: 'one', durationSec: 3, anchorIds: [] },
        { shotId: 's2', index: 2, sceneId: 'sc-1', shotKind: 'image', prompt: 'two', durationSec: 3, anchorIds: [] },
      ],
    }
    const rows: StoryboardRowRuntime[] = [
      {
        shot: plan.shots[0]!,
        exec: {
          status: 'done', node: makeImageNode('n1'), keyframeNode: null, recoverableNode: null, failedNode: null,
          ignoredAnchors: [], missingSlots: [], changedRefs: [], displayUrl: 'nomi-local://asset/p/n1.png',
          progressPercent: null, progressMessage: null, errorMessage: null, locked: false,
        },
        mode: null,
      },
      {
        shot: plan.shots[1]!,
        exec: {
          status: 'failed', node: makeImageNode('n2'), keyframeNode: null, recoverableNode: null, failedNode: makeImageNode('n2'),
          ignoredAnchors: [], missingSlots: [], changedRefs: [], displayUrl: 'nomi-local://asset/p/n2.png',
          progressPercent: null, progressMessage: null, errorMessage: 'HTTP 500', locked: false,
        },
        mode: null,
      },
    ]

    const completedCount = rows.filter((row) => isShotRowCompleted(row.exec)).length
    expect(completedCount).toBe(2)

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <>
            <StoryboardShotTable
              plan={plan}
              planSource={{ subscribe: () => () => {}, getSnapshot: () => plan }}
              rows={rows}
              anchorCards={[]}
              emptyPromptShots={new Set()}
              imageModelOptions={[]}
              videoModelOptions={[]}
              onChange={vi.fn()}
              onGenerateRow={vi.fn()}
              onRegenerateRow={vi.fn()}
              onToggleFrozenRow={vi.fn()}
              onOpenPreviewRow={vi.fn()}
              onRerunFreshRefsRow={vi.fn()}
              onDeleteSelected={vi.fn()}
            />
            <StoryboardPlanEditorFooter progress="" done={completedCount} failed={1} />
          </>
        </MantineProvider>,
      )
    })

    expect(container.textContent).toContain(i18n.t('storyboardEditor.sceneGroup.doneCount', { count: 2 }))
    expect(container.textContent).toContain(i18n.t('generationCommon.batchPlan.doneCount', { count: 2 }))
  })
})
