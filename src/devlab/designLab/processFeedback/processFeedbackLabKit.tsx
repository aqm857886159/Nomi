import React, { type JSX } from 'react'
import { TooltipProvider } from '../../../design/tooltip'
import BaseGenerationNode from '../../../workbench/generationCanvas/nodes/BaseGenerationNode'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import { useGenerationQueueStore } from '../../../workbench/generationCanvas/runner/generationQueueStore'
import { useNodeLivePreviewStore } from '../../../workbench/generationCanvas/store/nodeLivePreviewStore'
import { useAssetImportProgressStore } from '../../../workbench/generationCanvas/store/assetImportProgressStore'
import type { GenerationCanvasNode } from '../../../workbench/generationCanvas/model/generationCanvasTypes'
import { TaskRow } from '../../../workbench/taskCenter/TaskCenterPanel'
import { buildTaskCenterView } from '../../../workbench/taskCenter/taskCenterEntries'
import TimelineClip from '../../../workbench/timeline/TimelineClip'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { useGenerationFeedbackClock } from '../../../workbench/observability/useGenerationFeedback'
import type { GenerationProgressPhase, ProgressNarrationContext, VendorProgressPhase } from '../../../workbench/observability/narrate'
import type { TimelineClip as Clip } from '../../../workbench/timeline/timelineTypes'

const PF_NODE_ID = 'process-feedback-node'
const FRAME = '/fixtures/process-feedback-frame.svg'
// Keep elapsed copy in process-feedback captures stable across runs. This is a devlab-only
// clock; the production observability clock remains untouched.
const PROCESS_FEEDBACK_FIXTURE_NOW = Date.parse('2026-09-08T12:00:00.000Z')
const PROCESS_FEEDBACK_RAF_STEP_MS = 16

type ProcessFeedbackClockRestore = () => void

/** Keep elapsed copy and frame sampling repeatable in the lab. */
function installProcessFeedbackFixtureClock(): ProcessFeedbackClockRestore {
  const realDateNow = Date.now
  const realRaf = window.requestAnimationFrame.bind(window)
  const realPerformanceNow = window.performance.now.bind(window.performance)
  const performanceNowDescriptor = Object.getOwnPropertyDescriptor(window.performance, 'now')
  let frameNow = realPerformanceNow()
  Date.now = () => PROCESS_FEEDBACK_FIXTURE_NOW
  Object.defineProperty(window.performance, 'now', { configurable: true, value: () => frameNow })
  window.requestAnimationFrame = (callback) => realRaf(() => {
    frameNow += PROCESS_FEEDBACK_RAF_STEP_MS
    callback(frameNow)
  })
  return () => {
    Date.now = realDateNow
    window.requestAnimationFrame = realRaf
    if (performanceNowDescriptor) Object.defineProperty(window.performance, 'now', performanceNowDescriptor)
    else delete (window.performance as unknown as { now?: () => number }).now
  }
}
export type ProcessFixture = { kind: 'image' | 'video' | 'audio'; stage: GenerationProgressPhase | 'failed' | 'saved'; preview?: boolean; percent?: number; zoom?: number }

/** Laboratory automation drives the same mounted host without creating a second store instance. */
/** 样张里的阶段写进它真实的那一栏：comfyui-* 是供应商报的（报数栏），其余是运行器心跳；百分比只归报数栏。 */
const isVendorStage = (stage: GenerationProgressPhase): stage is VendorProgressPhase => stage === 'comfyui-node' || stage === 'comfyui-queued'
/** ComfyUI 那几格照真运行的身份写：拿到回执时运行器声明按 prompt 打断（runner/catalogTaskActions 的 report('waiting', { taskId, cancel })），停止钮只读这份声明。 */
const PF_COMFYUI_PROMPT_ID = 'pf-prompt'
function fixtureProgress(stage: GenerationProgressPhase, percent: number | undefined, narrationContext: ProgressNarrationContext | undefined, at: number) {
  const vendor = isVendorStage(stage)
  return {
    ...(vendor ? { taskId: PF_COMFYUI_PROMPT_ID, cancel: { via: 'comfyui-interrupt' as const, promptId: PF_COMFYUI_PROMPT_ID } } : {}),
    ...(isVendorStage(stage) ? {} : { heartbeat: { phase: stage, updatedAt: at } }),
    ...(vendor || percent !== undefined || narrationContext ? { report: { ...(vendor ? { phase: stage } : {}), percent, narrationContext, updatedAt: at } } : {}),
  }
}

export function advanceProcessFeedback(stage: ProcessFixture['stage']): void {
  window.dispatchEvent(new CustomEvent('nomi-pf-stage', { detail: stage }))
}

function setProcessFeedbackZoom(zoom: number): void {
  window.dispatchEvent(new CustomEvent('nomi-pf-zoom', { detail: zoom }))
}

function fixtureNode(fixture: ProcessFixture): GenerationCanvasNode {
  const startedAt = PROCESS_FEEDBACK_FIXTURE_NOW - (fixture.stage === 'still-generating' ? 360000 : 18000)
  return {
    id: PF_NODE_ID, kind: fixture.kind, title: '镜 1', categoryId: fixture.kind === 'audio' ? 'audio' : 'shots',
    position: { x: 0, y: 0 }, size: { width: 340, height: 240 },
    status: fixture.stage === 'failed' ? 'error' : fixture.stage === 'saved' ? 'success' : fixture.stage === 'queued' ? 'queued' : 'running',
    error: fixture.stage === 'failed' ? 'model not enabled' : undefined,
    meta: { modelKey: 'fixture-model', modelVendor: 'fixture-provider' },
    progress: fixture.stage === 'saved' || fixture.stage === 'failed' ? undefined : {
      ...fixtureProgress(fixture.stage, fixture.percent, fixture.preview ? { startedNodes: 12, totalNodes: 20 } : undefined, startedAt),
      updatedAt: startedAt,
    },
    runs: [{ id: 'pf-run', status: fixture.stage === 'failed' ? 'error' : 'running', startedAt, updatedAt: startedAt }],
    ...(fixture.stage === 'saved' ? { result: { id: 'pf-result', type: 'image' as const, url: FRAME, createdAt: Date.now() } } : {}),
  }
}
const clip: Clip = { id: 'pf-clip', type: 'image', sourceNodeId: PF_NODE_ID, label: '镜 1', startFrame: 0, endFrame: 150, frameCount: 150, offsetStartFrame: 0, offsetEndFrame: 0 }

function Surfaces({ zoom }: { zoom: number }): JSX.Element | null {
  const node = useGenerationCanvasStore((state) => state.nodes.find((item) => item.id === PF_NODE_ID))
  const entries = useGenerationQueueStore((state) => state.entries)
  const now = useGenerationFeedbackClock()
  if (!node) return null
  const row = buildTaskCenterView({ nodes: [node], entries, batches: {}, now, fallbackTitle: '镜 1' }).rows[0]
  return <div data-process-lab-ready className="grid gap-6 p-6 pt-24" style={{ width: 800, height: 632, gridTemplateRows: '240px 104px 64px' }}>
    <div className="relative" style={{ width: 340, height: 240, transform: `scale(${zoom})`, transformOrigin: 'top left' }}>
      <BaseGenerationNode node={node} selected={false} readOnly />
    </div>
    <div data-process-task className="w-full rounded-nomi border border-nomi-line bg-nomi-paper">{row ? <TaskRow row={row} /> : null}</div>
    <div data-process-timeline className="relative h-16"><TooltipProvider><TimelineClip clip={clip} role="main" /></TooltipProvider></div>
  </div>
}

/** Host stores drive the real node, task row and timeline clip; no imitation status markup. */
export function ProcessFeedbackStage(fixture: ProcessFixture): JSX.Element {
  const fixtureClock = React.useRef<ProcessFeedbackClockRestore | null>(null)
  if (!fixtureClock.current) fixtureClock.current = installProcessFeedbackFixtureClock()
  const [ready, setReady] = React.useState(false)
  const batchId = React.useRef('')
  React.useEffect(() => {
    const update = (event: Event) => {
      const stage = (event as CustomEvent<ProcessFixture['stage']>).detail
      const store = useGenerationCanvasStore.getState()
      if (stage === 'saved') {
        // 和生产控制器一样带上这一次运行的号（generationRunController 落结果一律带 run.id）。
        // 根相对路径缺少站点信息，时间轴的 asUrl() 会将它判为空。
        store.addNodeResult(PF_NODE_ID, { id: 'pf-completed', type: 'image', url: new URL('/fixtures/process-feedback-result.svg', window.location.href).href, createdAt: Date.now() }, undefined, 'pf-run')
        useGenerationQueueStore.getState().markSettled(batchId.current, PF_NODE_ID, 'success')
      }
      else if (stage === 'failed') {
        store.setNodeStatus(PF_NODE_ID, 'error', 'model not enabled')
        useGenerationQueueStore.getState().markSettled(batchId.current, PF_NODE_ID, 'error', { error: 'model not enabled' })
      }
      else {
        if (stage !== 'queued') useGenerationQueueStore.getState().markRunning(batchId.current, PF_NODE_ID)
        store.setNodeProgress(PF_NODE_ID, isVendorStage(stage) ? { report: { phase: stage } } : { heartbeat: { phase: stage } })
      }
    }
    const zoom = (event: Event) => {
      const s = useWorkbenchStore.getState()
      s.rememberCategoryViewport(s.activeCategoryId, { zoom: (event as CustomEvent<number>).detail, offset: { x: 0, y: 0 } })
    }
    window.addEventListener('nomi-pf-stage', update)
    window.addEventListener('nomi-pf-zoom', zoom)
    return () => { window.removeEventListener('nomi-pf-stage', update); window.removeEventListener('nomi-pf-zoom', zoom) }
  }, [])
  React.useLayoutEffect(() => {
    useWorkbenchStore.setState({ activeCategoryId: fixture.kind === 'audio' ? 'audio' : 'shots' })
    const workbench = useWorkbenchStore.getState()
    workbench.rememberCategoryViewport(workbench.activeCategoryId, { zoom: fixture.zoom ?? 1, offset: { x: 0, y: 0 } })
    const node = fixtureNode(fixture)
    useGenerationCanvasStore.setState({ nodes: [node], edges: [], selectedNodeIds: [] })
    useGenerationQueueStore.setState({ entries: [], batches: {} })
    const queue = useGenerationQueueStore.getState()
    batchId.current = queue.enqueueBatch([[PF_NODE_ID]], 'process-feedback-lab')
    if (fixture.stage !== 'queued') queue.markRunning(batchId.current, PF_NODE_ID)
    if (fixture.stage === 'failed' || fixture.stage === 'saved') queue.markSettled(batchId.current, PF_NODE_ID, fixture.stage === 'saved' ? 'success' : 'error', { error: node.error })
    useWorkbenchStore.getState().setTimeline({ version: 1, fps: 30, scale: 4, playheadFrame: 0, tracks: [{ id: 'pf-track', type: 'image', label: '', clips: [clip] }], textClips: [] })
    if (fixture.preview) useNodeLivePreviewStore.getState().setPreview(PF_NODE_ID, FRAME)
    else useNodeLivePreviewStore.getState().clearPreview(PF_NODE_ID)
    setReady(true)
  }, [fixture.kind, fixture.stage, fixture.percent, fixture.preview, fixture.zoom])
  React.useEffect(() => () => { fixtureClock.current?.(); fixtureClock.current = null }, [])
  return ready ? <Surfaces zoom={fixture.zoom ?? 1} /> : <div />
}

/**
 * 导入中：同一个生产节点壳，进度来自真实的导入进度 store（不是画一张假卡）。
 * 和生成的区别只有一条——渐显的格子数由「已拷贝字节 / 总字节」决定，不按时间跑。
 */
export function ProcessFeedbackImportStage({ ratio }: { ratio: number }): JSX.Element {
  const [ready, setReady] = React.useState(false)
  React.useLayoutEffect(() => {
    const workbench = useWorkbenchStore.getState()
    useWorkbenchStore.setState({ activeCategoryId: 'shots' })
    workbench.rememberCategoryViewport('shots', { zoom: 1, offset: { x: 0, y: 0 } })
    const totalBytes = 1_482_559_488
    useGenerationCanvasStore.setState({
      nodes: [{
        id: PF_NODE_ID, kind: 'asset', title: '9月12日(1).mov', categoryId: 'shots',
        position: { x: 0, y: 0 }, size: { width: 340, height: 240 }, status: 'idle',
        meta: { source: 'local-drop', fileName: '9月12日(1).mov', uploadStatus: 'uploading' },
      } as GenerationCanvasNode],
      edges: [], selectedNodeIds: [],
    })
    useGenerationQueueStore.setState({ entries: [], batches: {} })
    useNodeLivePreviewStore.getState().clearPreview(PF_NODE_ID)
    useAssetImportProgressStore.getState().report(PF_NODE_ID, {
      copiedBytes: Math.round(totalBytes * ratio), totalBytes, previewUrl: FRAME,
    })
    setReady(true)
    return () => { useAssetImportProgressStore.getState().clear(PF_NODE_ID) }
  }, [ratio])
  return <div data-pf-import-state>
    {ready ? <ImportSurface /> : <div />}
  </div>
}

function ImportSurface(): JSX.Element | null {
  const node = useGenerationCanvasStore((state) => state.nodes.find((item) => item.id === PF_NODE_ID))
  if (!node) return null
  return <div data-process-lab-ready className="grid gap-6 p-6 pt-24" style={{ width: 800, height: 440, gridTemplateRows: '340px' }}>
    <div className="relative" style={{ width: 340, height: 240 }}>
      <BaseGenerationNode node={node} selected={false} readOnly />
    </div>
  </div>
}

/** Transition screenshots use the mounted production host and real preview/result stores. */
export function ProcessFeedbackFxStage({ transition }: { transition?: 'preview' | 'saved' }): JSX.Element {
  React.useEffect(() => {
    if (!transition) return
    let advanced = false
    const advance = () => {
      if (advanced || !document.querySelector('[data-generation-waiting]')) return
      advanced = true
      if (transition === 'preview') useNodeLivePreviewStore.getState().setPreview(PF_NODE_ID, FRAME)
      else advanceProcessFeedback('saved')
    }
    const observer = new MutationObserver(advance)
    observer.observe(document.body, { childList: true, subtree: true })
    advance()
    return () => observer.disconnect()
  }, [transition])
  return <div data-pf-fx-state><ProcessFeedbackStage kind="image" stage="generating" /></div>
}

