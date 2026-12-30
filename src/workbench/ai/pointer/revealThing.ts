// 点标签 = 去那样东西那里，那边闪一下。画布上的走现役那一条（revealNodeFromChat）；时间轴的只多一件事：先让时间轴看得见。
import { useWorkbenchStore } from '../../workbenchStore'
import { showingVersions } from '../../timeline/versions/timelineVersionViewSlice'
import { flashThing } from './pointedThings'
import { revealNodeFromChat } from './revealNodeFromChat'
import type { Thing } from './thingLink'

/** 正开着的这一页就有时间轴：留在这一页，收着的话展开。没有时间轴的页才换到剪辑页。 */
function showTimeline(): void {
  const store = useWorkbenchStore.getState()
  if (store.workspaceMode === 'generation') store.setTimelinePanelCollapsed(false)
  else if (store.workspaceMode !== 'preview') store.setWorkspaceMode('preview')
}

export async function revealThing(thing: Thing, label: string): Promise<void> {
  if (thing.kind === 'node' || thing.kind === 'area') {
    await revealNodeFromChat({ nodeId: thing.nodeId, label, select: false })
    flashThing(thing)
    return
  }
  showTimeline()
  const { timeline, setTimelinePlayhead } = useWorkbenchStore.getState()
  const clips = timeline.tracks.flatMap((track) => track.clips)
  const frame = thing.kind === 'time' ? Math.round(thing.seconds * (timeline.fps || 30)) : clips.find((clip) => clip.id === thing.clipId)?.startFrame
  if (frame === undefined) return
  // 播放头过去，时间轴自己会跟着翻到那里。
  setTimelinePlayhead(frame)
  flashThing(thing)
}
