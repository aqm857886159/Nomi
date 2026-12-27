import React from 'react'
import { useTranslation } from 'react-i18next'
import { storyboardLabelSource, timelineClipName, type TimelineClipName } from '../generation/list/storyboardLabels'
import { selectFrameOwner } from '../generation/list/useDisplayShotLabel'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { selectCanvasNodeById } from '../generationCanvas/store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { clipSource } from './clipSource'
import { fullClipName } from './timelineClipFace'
import type { TimelineClip } from './timelineTypes'

/** 这一段背后的画布节点。按编号直接取：一百多段各扫一遍整张画布，拖一下节点就卡。 */
export function useClipSourceNode(clip: TimelineClip | undefined): GenerationCanvasNode | undefined {
  const source = clip && clipSource(clip)
  return useGenerationCanvasStore((state) => selectCanvasNodeById(state, source?.kind === 'canvas-node' ? source.nodeId : ''))
}

/** 这一段叫什么：来自分镜镜头的叫分镜号（「镜 03」/「<分镜名> · 镜 03」），与画布、列表、Agent 同一个名字。 */
export function useTimelineClipName(clip: TimelineClip | undefined): TimelineClipName {
  const { t } = useTranslation()
  const sourceNode = useClipSourceNode(clip)
  const frameOwner = useGenerationCanvasStore(state => selectFrameOwner(state, sourceNode))
  const designs = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  return React.useMemo(() => timelineClipName(clip ?? {}, sourceNode, storyboardLabelSource(designs), t, frameOwner), [clip, sourceNode, designs, t, frameOwner])
}

/** 句子里怎么称呼这一段：镜头叫「镜 04」，别的写它的名字。`short` 不带是哪份分镜的。 */
export function useSpokenClipName(): (name: TimelineClipName, short?: boolean) => string {
  const { t } = useTranslation()
  return (name, short) => {
    if (name.shot) return short ? name.shot : fullClipName({ ...name, title: '' })
    return name.title ? t('timelineEditor.toolbar.quoted', { name: name.title }) : t('timelineEditor.toolbar.thisClip')
  }
}
