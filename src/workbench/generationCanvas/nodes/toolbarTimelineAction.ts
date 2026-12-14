import type React from 'react'
import { useTranslation } from 'react-i18next'
import { selectCanvasNodeById } from '../store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { canDragGenerationNodeToTimeline } from '../model/timelineDragAffordance'
import { addGenerationNodeToTimelineEnd } from '../../timeline/addNodeToTimelineEnd'
import { encodeTimelineGenerationNodeDragPayload, TIMELINE_GENERATION_NODE_DRAG_MIME } from '../../timeline/timelineDragPayload'

/**
 * 「加到时间轴」的唯一动作定义（点击贴尾 + 拖拽载荷）：浮条上的 `ToolbarTimelineButton` 与列表大详情顶栏的图标钮都从这里取，
 * 不各写一份。节点此刻不能上时间轴（没结果 / 只读）→ null。动作触发时重读主结果，不沿用渲染时的旧版本。
 */
export function useToolbarTimelineAction(nodeId: string, readOnly = false): {
  label: string
  onClick: (event: React.MouseEvent) => void
  onDragStart: (event: React.DragEvent<HTMLButtonElement>) => void
} | null {
  const { t } = useTranslation()
  const node = useGenerationCanvasStore((state) => selectCanvasNodeById(state, nodeId))
  if (!node || !canDragGenerationNodeToTimeline(node, { readOnly })) return null
  const liveNode = () => {
    const current = selectCanvasNodeById(useGenerationCanvasStore.getState(), nodeId)
    return current && canDragGenerationNodeToTimeline(current, { readOnly }) ? current : null
  }
  return {
    label: t('timelineEditor.dragToTimeline'),
    onClick: (event) => {
      event.preventDefault()
      event.stopPropagation()
      const current = liveNode()
      if (current) void addGenerationNodeToTimelineEnd(current)
    },
    onDragStart: (event) => {
      event.stopPropagation()
      const current = liveNode()
      if (!current) { event.preventDefault(); return }
      event.dataTransfer.effectAllowed = 'copy'
      event.dataTransfer.setData(TIMELINE_GENERATION_NODE_DRAG_MIME, encodeTimelineGenerationNodeDragPayload(current))
    },
  }
}

