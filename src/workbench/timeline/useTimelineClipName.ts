import React from 'react'
import { useTranslation } from 'react-i18next'
import { storyboardLabelSource, timelineClipName, type TimelineClipName } from '../generation/list/storyboardLabels'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { clipSourceNode } from './clipSource'
import type { TimelineClip } from './timelineTypes'

/** 这一段叫什么：来自分镜镜头的叫分镜号（「镜 03」/「<分镜名> · 镜 03」），与画布、列表、Agent 同一个名字。 */
export function useTimelineClipName(clip: TimelineClip): TimelineClipName {
  const { t } = useTranslation()
  const sourceNode = useGenerationCanvasStore((state) => clipSourceNode(clip, state.nodes))
  const designs = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  return React.useMemo(() => timelineClipName(clip, sourceNode, storyboardLabelSource(designs), t), [clip, sourceNode, designs, t])
}
