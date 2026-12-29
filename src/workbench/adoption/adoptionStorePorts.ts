import { mergeAgentTurn } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import type { KernelTimeline } from '../timeline/kernel/timelineSavedForm'
import type { AdoptionApplyPorts } from './adoptionTypes'
import { liveTimeline, timelineEditView } from '../timeline/timelineCommit'

export const readWorkbenchTimeline = () => useWorkbenchStore.getState().timeline

export const readWorkbenchTimelineSnapshot = () => liveTimeline(useWorkbenchStore.getState())

// The checkpoint belongs to one apply attempt, including when a store
// subscriber synchronously starts another edit during post-write verification.
export function createWorkbenchAdoptionPorts(): AdoptionApplyPorts {
  const history = useWorkbenchStore.getState().timelineHistory
  let compensate: ((base: KernelTimeline) => boolean) | undefined
  return {
    readTimeline: readWorkbenchTimeline,
    commitTimeline(next, base, metadata) {
      const current = useWorkbenchStore.getState()
      if (current.timelineHistory !== history || current.timeline !== base) throw new Error('Timeline session changed')
      const before = liveTimeline(current)
      const view = timelineEditView(current, next)
      const rollback = history.checkpoint(before)
      const merged = metadata && mergeAgentTurn(history.entries.pastStates.at(-1)?.metadata, metadata)
      if (merged) history.amend(view.timeline, merged)
      else history.record(before, view.timeline, { metadata, target: !metadata, beforeUnread: current.unreadTimelineContent })
      const head = history.entries.pastStates.at(-1)
      compensate = expected => {
        const state = useWorkbenchStore.getState()
        if (base !== expected || state.timelineHistory !== history || history.entries.pastStates.at(-1) !== head) return false
        compensate = undefined
        rollback()
        useWorkbenchStore.setState({ ...timelineEditView(state, before, before.playheadFrame), timeline: base })
        return readWorkbenchTimeline() === base
      }
      useWorkbenchStore.setState(state => ({ ...view, persistRevision: state.persistRevision + 1 }))
    },
    restoreTimeline: base => compensate?.(base) ?? false,
  }
}
