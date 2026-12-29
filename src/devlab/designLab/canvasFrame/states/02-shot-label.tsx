import React, { type JSX } from 'react'
import type { LabState } from '../../labScreen'
import { LabCanvasViewport } from '../../labCanvasViewport'
import BaseGenerationNode from '../../../../workbench/generationCanvas/nodes/BaseGenerationNode'
import { useGenerationCanvasStore } from '../../../../workbench/generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../../../workbench/workbenchStore'
import type { GenerationCanvasNode } from '../../../../workbench/generationCanvas/model/generationCanvasTypes'

function ShotLabelStage(): JSX.Element {
  const [ready, setReady] = React.useState(false)
  const node = useGenerationCanvasStore((s) => s.nodes.find((n) => n.id === 'label-shot'))
  const selected = useGenerationCanvasStore((s) => s.selectedNodeIds.includes('label-shot'))
  const zoom = useWorkbenchStore((s) => s.categoryViewports.shots?.zoom ?? 1)
  React.useLayoutEffect(() => {
    const shot: GenerationCanvasNode = {
      id: 'label-shot', kind: 'image', categoryId: 'shots', title: '雨夜街口', shotIndex: 2,
      position: { x: 0, y: 0 }, size: { width: 340, height: 240 }, status: 'idle',
    }
    useWorkbenchStore.setState({ activeCategoryId: 'shots' })
    useWorkbenchStore.getState().rememberCategoryViewport('shots', { zoom: 1, offset: { x: 0, y: 0 } })
    useGenerationCanvasStore.setState({ nodes: [shot], edges: [], selectedNodeIds: [] })
    setReady(true)
  }, [])
  return <div data-label-stage className="workbench-generation__canvas relative bg-nomi-paper" style={{ width: 800, height: 560 }}>
    {ready && node ? <div className="absolute" style={{ left: 160, top: 160, transform: `scale(${zoom})`, transformOrigin: 'top left' }}>
      {/* 外框 scale(zoom) 冒充视口缩放；浮条 / 浮框的反向缩放读 React Flow 的 transform，这里报同一个数。 */}
      <LabCanvasViewport zoom={zoom}><BaseGenerationNode node={node} selected={selected} /></LabCanvasViewport>
    </div> : null}
  </div>
}

export const SHOT_LABEL_STATES: readonly LabState[] = [
  {
    id: 'canvas-frame-shot-label-outside',
    name: '镜头标签 · 框外左上',
    source: 'docs/plan/2026-09-09-node-label-outside.md',
    coverage: 'shell',
    render: () => <ShotLabelStage />,
  },
]
