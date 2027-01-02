import React, { type JSX } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { lazyWithChunkBoundary } from '../../../ui/chunkBoundary'
import { useShownForm } from '../../../ui/app-shell/shell/agentFormStore'
import { useWorkbenchStore } from '../../workbenchStore'
import type { V4ComposerReference, V4PanelCard } from '../v4/agentPanelV4Types'
import { computeTimelineDuration } from '../../timeline/timelineMath'
import { timelineSeconds } from '../../timeline/timelineTimecode'
import { useTimelineClipName } from '../../timeline/useTimelineClipName'
import type { TimelineState } from '../../timeline/timelineTypes'
import { residentSelectionInput, resolveResidentSelectionMembers, type ResidentSelectionSources } from './residentContextSnapshot'
import type { ResidentSurface } from './residentShellDisplay'
import { TimelinePlanPreviewLayer } from '../../timeline/agent/TimelinePlanPreviewLayer'
import { timelineEditBands } from '../../timeline/agent/timelinePlanPreview'
import { useLiveTimelineAgentStep } from '../../timeline/agent/timelineAgentEdits'
import { shownTimeline } from '../../timeline/timelineCommit'
import { versionMarks } from '../../timeline/versions/versionFacts'
import { showingVersions } from '../../timeline/versions/timelineVersionViewSlice'
import TimelineVersionList from '../../timeline/versions/timelineVersionList'

/**
 * Marks what the last Agent turn changed, as a read-only overlay inside the
 * timeline's own scroll container. It lasts exactly as long as that step can
 * still be undone in one click: any later edit, or the undo itself, removes it.
 * 在看留过的一版时换成标那一版和现在不一样的地方。
 */
export function useTimelineAgentEditHighlight(surface: string, label: string): JSX.Element | null {
  const { t } = useTranslation()
  const step = useLiveTimelineAgentStep()
  const now = useWorkbenchStore((state) => state.timeline)
  const viewed = useWorkbenchStore((state) => state.timelineVersionsOpen?.viewed?.timeline)
  const scale = useWorkbenchStore((state) => shownTimeline(state).scale)
  const bands = React.useMemo(() => viewed ? versionMarks(now, viewed) : timelineEditBands(step?.changes ?? []), [now, step, viewed])
  const [host, setHost] = React.useState<HTMLElement | null>(null)
  const wanted = surface === 'preview' && bands.length > 0
  React.useEffect(() => {
    // 必须限定在**剪辑面**那棵树里找宿主。WorkbenchShell 把去过的工作区都留在 DOM 里
    // （WorkspaceSlot 只是 `hidden`，为的是切回去时状态还在），所以生成画布那条时间轴
    // 同时也挂着 `[data-timeline-content]`——而且它排在剪辑面前面。
    // 裸 `document.querySelector` 于是稳稳地拿到那条**隐藏的**（0×0）内容层，
    // 色带被 Portal 进一个看不见的宿主里：功能"跑通了"，用户什么都看不到。
    setHost(wanted ? document.querySelector<HTMLElement>('.workbench-preview [data-timeline-content]') : null)
  }, [wanted])
  return host && wanted
    ? createPortal(<TimelinePlanPreviewLayer bands={bands} scale={scale} label={viewed ? t('timelineVersions.differs') : label} />, host)
    : null
}

const NO_CANVAS = Object.freeze({ persistRevision: '', nodes: Object.freeze([]), selectedNodeIds: Object.freeze([]) })

/** 剪辑页此刻选中的那几段：已经不在的、重复的不算，和芯片、发送同一份算法。 */
function selectedTimelineIds(workbench: ResidentSelectionSources['workbench']): readonly string[] {
  if (!workbench.selectedTimelineClipIds.length) return []
  return resolveResidentSelectionMembers(residentSelectionInput('preview', { workbench, canvas: NO_CANVAS, readTimelineRevision: () => '' }))
    .timelineMembers.map((member) => member.id)
}

/**
 * Live view of what the composer chips point at. It subscribes to the timeline
 * slice only (today only the preview surface shows selection chips); subscribing
 * to the canvas nodes here would re-render the whole panel on every node drag.
 * Members and names come from the same resolver the send path uses.
 */
function useResidentTimelineMembers(surface: ResidentSurface) {
  const timeline = useWorkbenchStore((state) => state.timeline)
  const selectedTimelineClipIds = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  return React.useMemo(() => {
    const selection = resolveResidentSelectionMembers(residentSelectionInput(surface, {
      workbench: { timeline, selectedTimelineClipIds },
      canvas: NO_CANVAS,
      readTimelineRevision: () => '',
    })).timelineMembers
    if (!selection.length) return []
    // 同一份时间轴快照按片段 ID 取版本。字幕没有媒体，切开的两段也能独立撤选。
    const media = new Map(timeline.tracks.flatMap(track => track.clips.map(clip => [clip.id.trim(), clip] as const)))
    return selection.map(member => ({ ...member, timelineClip: media.get(member.id) }))
  }, [surface, timeline, selectedTimelineClipIds])
}

/** 选区身份、名字与取消动作在主人旁绑定，样式 kind 不参与写口路由。 */
export function useResidentTimelineReferences(surface: ResidentSurface, isCurrent: () => boolean): readonly V4ComposerReference[] {
  const members = useResidentTimelineMembers(surface)
  const deselect = useWorkbenchStore(state => state.deselectTimelineItem)
  return members.map(member => ({
    id: member.id, kind: 'clip', label: member.title, timelineClip: member.timelineClip,
    onRemove: () => deselect(member.id, isCurrent),
  }))
}

/** 剪辑页右边那张卡此刻是什么：选中一段或接缝 = 对应属性；什么都没选、选了好几段 = 和 Nomi 的对话；点开了历史版本、又没选中哪一段 = 那张列表。 */
export type EditingSide = 'clip' | 'text' | 'music' | 'seam' | 'many' | 'chat' | 'versions'

export function editingSide(timeline: Pick<TimelineState, 'tracks' | 'textClips'>, ids: readonly string[]): EditingSide {
  if (ids.length === 0) return 'chat'
  if (ids.length > 1) return 'many'
  if (timeline.textClips.some((clip) => clip.id === ids[0])) return 'text'
  const clip = timeline.tracks.flatMap((track) => track.clips).find((entry) => entry.id === ids[0])
  return !clip ? 'chat' : clip.type === 'audio' ? 'music' : 'clip'
}

function hasSelectedSeam(state: Pick<ReturnType<typeof useWorkbenchStore.getState>, 'timeline' | 'selectedTimelineSeam'>): boolean {
  const seam = state.selectedTimelineSeam
  if (!seam) return false
  const ids = new Set(state.timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.id)))
  const hasTransition = (state.timeline.transitions ?? []).some((item) => item.fromClipId === seam.fromClipId && item.toClipId === seam.toClipId)
  return (ids.has(seam.fromClipId) && ids.has(seam.toClipId)) || hasTransition
}

const sideOf = (state: ReturnType<typeof useWorkbenchStore.getState>): EditingSide =>
  showingVersions(state) ? 'versions' : hasSelectedSeam(state) ? 'seam' : editingSide(state.timeline, selectedTimelineIds(state))
export const useEditingSide = (): EditingSide => useWorkbenchStore(sideOf)
export const editingSideNow = (): EditingSide => sideOf(useWorkbenchStore.getState())

const SelectionFields = lazyWithChunkBoundary('PreviewInspector', () => import('../../preview/inspector/PreviewInspector'))
const inspector = <React.Suspense fallback={<div className="min-h-0 flex-1" />}><SelectionFields /></React.Suspense>

/** 剪辑页那张卡的头、属性和占位字；别的页、对话放在小窗里时没有。 */
export function useEditingCard(surface: ResidentSurface, running: boolean): V4PanelCard | undefined {
  const { t } = useTranslation()
  const docked = useShownForm('preview') !== 'float'
  const side = useEditingSide()
  const timeline = useWorkbenchStore((state) => state.timeline)
  const ids = useWorkbenchStore(useShallow(selectedTimelineIds))
  const clip = React.useMemo(() => side === 'clip' ? timeline.tracks.flatMap((track) => track.clips).find((entry) => entry.id === ids[0]) : undefined, [ids, side, timeline.tracks])
  const { shot } = useTimelineClipName(clip)
  if (surface !== 'preview' || !docked) return undefined
  const placeholder = running ? t('timelinePreview.rightCard.askRunning')
    : side === 'seam' ? t('timelinePreview.rightCard.askSeam')
      : side === 'clip' ? shot ? t('timelinePreview.rightCard.askShot', { name: shot }) : t('timelinePreview.rightCard.askThisShot')
        : t(side === 'text' ? 'timelinePreview.rightCard.askCaption' : side === 'music' ? 'timelinePreview.rightCard.askMusic' : 'timelinePreview.rightCard.askFilm')
  if (side === 'many') return {
    title: t('timelinePreview.rightCard.many', { count: ids.length }), placeholder,
    close: { label: t('timelinePreview.previewInspector.close'), onClose: () => useWorkbenchStore.getState().setTimelineSelection([]) },
  }
  const frames = computeTimelineDuration(timeline)
  return {
    title: t('timelinePreview.rightCard.wholeFilm'), placeholder,
    ...(frames ? { detail: t('timelinePreview.seconds', { value: timelineSeconds(frames, timeline.fps) }) } : {}),
    ...(side === 'chat' ? {} : side === 'versions' ? { side: <TimelineVersionList />, onlyNewTalk: true } : { side: inspector }),
  }
}
