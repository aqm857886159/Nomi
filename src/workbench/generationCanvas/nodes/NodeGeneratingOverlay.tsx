import React, { type JSX } from 'react'
import { useViewportStore } from '@xyflow/react'
import { selectFlowZoom } from '../reactFlow/canvasViewportScale'
import { useGenerationFlowNodeManagedDrag } from '../reactFlow/generationFlowNodeContext'
import { useNodeStageHost } from './nodeStageHostContext'
import { GenerationTimingHint } from './GenerationTimingHint'
import { GeneratingOverlay, GeneratingCancelButton } from './render/CardCommon'
import { GenerationWaitingSurface } from './GenerationWaitingSurface'
import { useGenerationFeedback } from '../../observability/useGenerationFeedback'
import { useNodeLivePreviewStore } from '../store/nodeLivePreviewStore'
import { selectIsNodeQueued, useGenerationQueueStore } from '../runner/generationQueueStore'
import { requestTaskCancel } from '../runner/localTaskControl'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { taskCancelRoute } from '../model/taskCancelRoute'
import { progressViewOf, type ProgressView } from '../model/progressView'
import { isLocalProcessingProgressPhase } from '../model/localProcessingPhase'
import { NodeImportingOverlay } from './NodeImportingOverlay'
import { useDeferredNodeMediaVisibility } from './deferredNodeMediaQueue'
import { sampleRowOwnsProgress } from '../model/sampleFacts'
import { useRegionEditOwnsProgress } from '../regionEdit/regionEditSession'

export function NodeGeneratingOverlay({ node, reportFeedback }: { reportFeedback: (message: string) => void; node: GenerationCanvasNode }): JSX.Element | null {
  const progress = progressViewOf(node)
  const isLocalOp = isLocalProcessingProgressPhase(progress?.phase)
  const isUploading = node.meta?.uploadStatus === 'uploading'
  // 出高清在路上归节点下方那一行（「高清生成中」）：样片照常能看能播，不盖等待面，落地也不放收尾动画。
  // 改一块开着时归图上那个框和小条：图照常看得见，不盖等待面。
  const regionEditOwns = useRegionEditOwnsProgress(node)
  const saidElsewhere = sampleRowOwnsProgress(node) || regionEditOwns
  const queuedInStore = useGenerationQueueStore((state) => selectIsNodeQueued(state, node.id))
  const isGenerating = !isLocalOp && !isUploading && !saidElsewhere
    && (queuedInStore || node.status === 'queued' || node.status === 'running')
  const [waiting, setWaiting] = React.useState(isGenerating)
  const finish = React.useCallback(() => setWaiting(false), [])
  React.useEffect(() => {
    if (isGenerating) setWaiting(true)
    else if (node.status !== 'success') setWaiting(false)
  }, [isGenerating, node.status])
  // Local depth processing has its separately approved top bar; it is not a model generation stage.
  if (isLocalOp) {
    return <LocalProcessingGeneratingOverlay node={node} progress={progress} reportFeedback={reportFeedback} />
  }
  // 导入不是生成：正在拷文件的节点交给 NodeImportingOverlay（同一个等待层组件的进度驱动形态），
  // 不套生成等待层——它会连带把生成的状态语义一起带上来。
  if (isUploading) return <NodeImportingOverlay node={node} />
  const completed = !isGenerating && node.status === 'success'
  if (saidElsewhere || (!isGenerating && !(waiting && completed))) return null
  return <ActiveGeneratingOverlayHost node={node} reportFeedback={reportFeedback} completed={completed} onComplete={finish} />
}

function LocalProcessingGeneratingOverlay({
  node,
  progress,
  reportFeedback,
}: {
  node: GenerationCanvasNode
  progress: ProgressView | undefined
  reportFeedback: (message: string) => void
}): JSX.Element {
  const previewUrl = useNodeLivePreviewStore((state) => state.byNode[node.id])
  const handleCancel = React.useCallback(() => requestTaskCancel(node, reportFeedback), [node, reportFeedback])
  const canCancel = taskCancelRoute(node) !== null
  return <GeneratingOverlay
    percent={progress?.percent} message={progress?.message} previewUrl={previewUrl} onCancel={canCancel ? handleCancel : undefined} />
}

function ActiveGeneratingOverlayHost(props: {
  node: GenerationCanvasNode
  reportFeedback: (message: string) => void
  completed: boolean
  onComplete: () => void
}): JSX.Element | null {
  const host = useNodeStageHost()
  const managed = useGenerationFlowNodeManagedDrag()
  return host !== 'list-detail' && managed
    ? <CanvasActiveGeneratingOverlay {...props} />
    : <ActiveGeneratingOverlayBody {...props} zoom={1} />
}

function CanvasActiveGeneratingOverlay(props: {
  node: GenerationCanvasNode
  reportFeedback: (message: string) => void
  completed: boolean
  onComplete: () => void
}): JSX.Element | null {
  const zoom = useViewportStore(selectFlowZoom)
  return <ActiveGeneratingOverlayBody {...props} zoom={zoom} />
}

function ActiveGeneratingOverlayBody({
  node,
  reportFeedback,
  completed,
  onComplete,
  zoom,
}: {
  node: GenerationCanvasNode
  reportFeedback: (message: string) => void
  completed: boolean
  onComplete: () => void
  zoom: number
}): JSX.Element {
  const feedback = useGenerationFeedback(node)
  const previewUrl = useNodeLivePreviewStore((state) => state.byNode[node.id])
  // 「视口外不跑 WebGL」那道准入门此前恒 true（这个参数从没传过）；复用媒体队列的可见性观察器接上真值。
  const viewport = useDeferredNodeMediaVisibility()
  const finalUrl = node.result?.type === 'image' ? node.result.url : node.result?.thumbnailUrl || previewUrl
  const handleCancel = React.useCallback(() => requestTaskCancel(node, reportFeedback), [node, reportFeedback])
  const canCancel = taskCancelRoute(node) !== null
  const archetypeMeta = (node.meta as Record<string, unknown> | undefined)?.archetype as { modeId?: unknown } | undefined
  const boardAnchor = archetypeMeta?.modeId === 'layers' ? 'layers.running' : undefined
  return <div ref={viewport.ref} className="absolute inset-0 z-[3] pointer-events-none" data-generating-placement="surface">
    <GenerationWaitingSurface audio={node.kind === 'audio'} previewUrl={previewUrl} previewLabel={feedback?.previewLabel ?? ''} statusLabel={feedback?.message} percent={feedback?.percent} finalUrl={finalUrl} completed={completed} onComplete={onComplete} zoom={zoom} inViewport={viewport.visible} boardAnchor={boardAnchor} />
    {feedback?.active && feedback.phase === 'generating' && !feedback.late && node.kind === 'video' && !previewUrl ? <GenerationTimingHint node={node} /> : null}
    {feedback?.active && canCancel ? <div className="absolute right-3 bottom-3"><GeneratingCancelButton onCancel={handleCancel} /></div> : null}
  </div>
}
