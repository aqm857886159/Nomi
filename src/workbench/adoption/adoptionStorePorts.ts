import { mergeAgentTurn } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import { withTimelineProfile } from '../timeline/kernel/timelineKernel'
import type { KernelTimeline } from '../timeline/kernel/timelineSavedForm'
import type { AdoptionApplyPorts } from './adoptionTypes'
import { resolveCompositionAspect } from '../timeline/composition'
import { liveTimeline } from '../timeline/timelineCommit'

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
      const timeline = withTimelineProfile(next, resolveCompositionAspect({ kind: 'visual-commit', previous: base, next }))
      const rollback = history.checkpoint(base)
      const merged = metadata && mergeAgentTurn(history.entries.pastStates.at(-1)?.metadata, metadata)
      if (merged) history.amend(timeline, merged)
      else history.record(base, timeline, { metadata, target: !metadata })
      const head = history.entries.pastStates.at(-1)
      compensate = expected => {
        const state = useWorkbenchStore.getState()
        if (base !== expected || state.timelineHistory !== history || history.entries.pastStates.at(-1) !== head) return false
        compensate = undefined
        rollback()
        useWorkbenchStore.setState({ timeline: base })
        return readWorkbenchTimeline() === base
      }
      useWorkbenchStore.setState(state => ({ timeline, persistRevision: state.persistRevision + 1 }))
    },
    restoreTimeline: base => compensate?.(base) ?? false,
  }
}
