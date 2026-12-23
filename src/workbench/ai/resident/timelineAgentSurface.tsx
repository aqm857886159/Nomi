import React, { type JSX } from 'react'
import { createPortal } from 'react-dom'
import { useWorkbenchStore } from '../../workbenchStore'
import { residentSelectionInput, resolveResidentSelectionMembers, type ResidentSelectionMember } from './residentContextSnapshot'
import type { V4ComposerReference } from '../v4/agentPanelV4Types'
import type { ResidentSurface } from './residentShellDisplay'
import { TimelinePlanPreviewLayer } from '../../timeline/agent/TimelinePlanPreviewLayer'
import { timelineEditBands } from '../../timeline/agent/timelinePlanPreview'
import { useLiveTimelineAgentStep } from '../../timeline/agent/timelineAgentEdits'

/**
 * Marks what the last Agent turn changed, as a read-only overlay inside the
 * timeline's own scroll container. It lasts exactly as long as that step can
 * still be undone in one click: any later edit, or the undo itself, removes it.
 */
export function useTimelineAgentEditHighlight(surface: string, label: string): JSX.Element | null {
  const step = useLiveTimelineAgentStep()
  const scale = useWorkbenchStore((state) => state.timeline.scale)
  const bands = React.useMemo(
    () => step ? timelineEditBands(step.before, useWorkbenchStore.getState().timeline, step.operations) : [],
    [step],
  )
  const [host, setHost] = React.useState<HTMLElement | null>(null)
  const wanted = surface === 'preview' && bands.length > 0
  React.useEffect(() => {
    // 必须限定在**剪辑面**那棵树里找宿主。WorkbenchShell 把去过的工作区都留在 DOM 里
    // （WorkspaceSlot 只是 `hidden`，为的是切回去时状态还在），所以生成画布那条时间轴
    // 同时也挂着 `.workbench-timeline__tracks`——而且它排在剪辑面前面。
    // 裸 `document.querySelector` 于是稳稳地拿到那条**隐藏的**（0×0）轨道区，
    // 色带被 Portal 进一个看不见的宿主里：功能"跑通了"，用户什么都看不到。
    setHost(wanted ? document.querySelector<HTMLElement>('.workbench-preview .workbench-timeline__tracks') : null)
  }, [wanted])
  return host && wanted
    ? createPortal(<TimelinePlanPreviewLayer bands={bands} scale={scale} label={label} />, host)
    : null
}

const NO_CANVAS = Object.freeze({ persistRevision: '', nodes: Object.freeze([]), selectedNodeIds: Object.freeze([]) })

/**
 * Live view of what the composer chips point at. It subscribes to the timeline
 * slice only (today only the preview surface shows selection chips); subscribing
 * to the canvas nodes here would re-render the whole panel on every node drag.
 * Members and names come from the same resolver the send path uses.
 */
function useResidentTimelineMembers(surface: ResidentSurface): readonly ResidentSelectionMember[] {
  const timeline = useWorkbenchStore((state) => state.timeline)
  const selectedTimelineClipIds = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  const selectedTextClipId = useWorkbenchStore((state) => state.selectedTextClipId)
  return React.useMemo(
    () => resolveResidentSelectionMembers(residentSelectionInput(surface, {
      workbench: { timeline, selectedTimelineClipIds, selectedTextClipId },
      canvas: NO_CANVAS,
      readTimelineRevision: () => '',
    })).timelineMembers,
    [surface, timeline, selectedTimelineClipIds, selectedTextClipId],
  )
}

/** 选区身份、名字与取消动作在主人旁绑定，样式 kind 不参与写口路由。 */
export function useResidentTimelineReferences(surface: ResidentSurface, isCurrent: () => boolean): readonly V4ComposerReference[] {
  const members = useResidentTimelineMembers(surface)
  const selectedTextClipId = useWorkbenchStore(state => state.selectedTextClipId)
  const deselect = useWorkbenchStore(state => state.deselectTimelineItem)
  return members.map(member => ({
    id: member.id, kind: 'clip', label: member.title,
    onRemove: () => deselect(member.id, member.id === selectedTextClipId ? 'text' : 'media', isCurrent),
  }))
}
