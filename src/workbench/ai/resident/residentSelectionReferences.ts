import React from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { canvasNodeToAssetRefs, type AssetRef } from '../../assets/assetTypes'
import { getGenerationNodeLabel } from '../../generationCanvas/model/generationNodeKinds'
import { getGenerationNodeIcon } from '../../generationCanvas/nodes/renderRegistry'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import type { V4ComposerReference } from '../v4/agentPanelV4Types'
import { residentSelectionInput, resolveResidentSelectionMembers, type ResidentSelectionSources } from './residentContextSnapshot'
import type { ResidentSurface } from './residentShellDisplay'

/** 逐个摆得下的数；再多就并成一颗，不把输入框顶高。 */
const SHOWN_ONE_BY_ONE = 3
const NOTHING: readonly unknown[] = Object.freeze([])

/** 选中的一样东西：发送那条路认的名字，加上它此刻长什么样。 */
type SelectedThing = Pick<V4ComposerReference, 'id' | 'label' | 'pictures' | 'icon' | 'timelineClip' | 'onRemove'>

/**
 * 画布上选中的。只跟着「选了谁、叫什么、画面是哪张」变：拖节点时每一帧都在改的是位置，
 * 直接订阅节点会让整个面板跟着重画。
 */
function useSelectedNodes(surface: ResidentSurface): SelectedThing[] {
  const facts = useGenerationCanvasStore(useShallow((state) => surface === 'generation' && state.selectedNodeIds.length
    ? [state.selectedNodeIds, ...state.selectedNodeIds.slice(0, SHOWN_ONE_BY_ONE).flatMap((id) => {
        const node = state.nodes.find((candidate) => candidate.id === id)
        return [node?.title, node?.result]
      })]
    : NOTHING))
  return React.useMemo(() => {
    if (!facts.length) return []
    const canvas = useGenerationCanvasStore.getState()
    const { canvasMembers } = resolveResidentSelectionMembers(residentSelectionInput(surface, { ...NO_TIMELINE, canvas }))
    return canvasMembers.map(({ id, title }) => {
      const node = canvas.nodes.find((candidate) => candidate.id === id)!
      return {
        id,
        label: title === id ? getGenerationNodeLabel(node.kind) : title,
        pictures: canvasNodeToAssetRefs(node).slice(0, 1),
        icon: getGenerationNodeIcon(node.kind),
        onRemove: () => canvas.selectNodes(useGenerationCanvasStore.getState().selectedNodeIds.filter((selected) => selected !== id)),
      }
    })
  }, [facts, surface])
}

const NO_TIMELINE = {
  workbench: { timeline: { fps: 30, tracks: [], textClips: [] }, selectedTimelineClipIds: [] },
  readTimelineRevision: () => '',
}
const NO_CANVAS = { persistRevision: '', nodes: [], selectedNodeIds: [] }

/** 剪辑页此刻选中的那几段：已经不在的、重复的不算，和芯片、发送同一份算法。 */
export function selectedTimelineIds(workbench: ResidentSelectionSources['workbench']): readonly string[] {
  if (!workbench.selectedTimelineClipIds.length) return []
  return resolveResidentSelectionMembers(residentSelectionInput('preview', { workbench, canvas: NO_CANVAS, readTimelineRevision: () => '' }))
    .timelineMembers.map((member) => member.id)
}

/** 时间轴上选中的（只有剪辑页算）。 */
function useSelectedClips(surface: ResidentSurface, isCurrent: () => boolean): SelectedThing[] {
  const timeline = useWorkbenchStore((state) => state.timeline)
  const selectedTimelineClipIds = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  const deselect = useWorkbenchStore((state) => state.deselectTimelineItem)
  const members = React.useMemo(() => {
    const { timelineMembers } = resolveResidentSelectionMembers(residentSelectionInput(surface, {
      workbench: { timeline, selectedTimelineClipIds }, canvas: NO_CANVAS, readTimelineRevision: () => '',
    }))
    const clips = timeline.tracks.flatMap((track) => track.clips)
    return timelineMembers.map(({ id, title }) => {
      const clip = clips.find((candidate) => candidate.id.trim() === id)
      const picture: AssetRef[] = clip?.url || clip?.thumbnailUrl
        ? [{ id, kind: clip.type, name: title, renderUrl: clip.url || clip.thumbnailUrl!, thumbUrl: clip.thumbnailUrl,
            source: 'canvas', origin: { source: 'canvas', nodeId: clip.sourceNodeId } }]
        : []
      return { id, label: title, pictures: picture, icon: getGenerationNodeIcon(clip ? clip.type : 'text'), timelineClip: clip }
    })
  }, [surface, timeline, selectedTimelineClipIds])
  return members.map((member) => ({ ...member, onRemove: () => deselect(member.id, isCurrent) }))
}

/**
 * 输入框里那几颗「这一句说的是它」：画布或时间轴上选中什么，这里就摆什么，长相和原处一样。
 * 选中的人和名字与发送那条路同一个来源；撤掉一颗 = 在原处取消选中它。
 */
export function useResidentSelectionReferences(surface: ResidentSurface, isCurrent: () => boolean): readonly V4ComposerReference[] {
  const { t } = useTranslation()
  const things = [...useSelectedNodes(surface), ...useSelectedClips(surface, isCurrent)]
  if (things.length <= SHOWN_ONE_BY_ONE) {
    return things.map((thing) => ({ ...thing, kind: 'selection', onRemove: () => { if (isCurrent()) thing.onRemove() } }))
  }
  return [{
    id: 'selection', kind: 'selection',
    label: t('agentPanelV4.selectedCount', { count: things.length }),
    pictures: things.flatMap((thing) => thing.pictures ?? []).slice(0, SHOWN_ONE_BY_ONE),
    icon: things[0].icon,
    onRemove: () => {
      if (!isCurrent()) return
      if (surface === 'preview') useWorkbenchStore.getState().setTimelineSelection([])
      else useGenerationCanvasStore.getState().clearSelection()
    },
  }]
}
