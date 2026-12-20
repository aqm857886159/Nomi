import type { LaneBridge } from '../workbench/ai/lane/laneClient'
import type { BlockedAction, Locale } from './tour'

type Projection = Parameters<Parameters<LaneBridge['onProjection']>[0]>[0]
type Scene = 'split' | 'agent'

// Sanitized captures only. Each frame is a full projection, never a command to execute.
// A recorded answer selects the next frame. No visitor text is stored or interpolated.
export type Recording = {
  version: 1
  locale: Locale
  scenes: Partial<Record<Scene, readonly {
    projection: Projection
    advance?: 'answer' | 'deny'
  }[]>>
}

export function createReplay(
  empty: Projection, locale: Locale, block: (action: BlockedAction) => void, recording?: Recording,
) {
  const listeners = new Set<Parameters<LaneBridge['onProjection']>[0]>()
  const workspaceId = 'demo-replay'
  let frames: Recording['scenes'][Scene]
  let index = 0
  let opened = false

  function emit() {
    if (!opened) return
    const projection = frames?.[index]?.projection ?? empty
    for (const listener of listeners) listener({ ...structuredClone(projection), workspaceId })
  }

  function play(scene: Scene) {
    frames = recording?.version === 1 && recording.locale === locale ? recording.scenes[scene] : undefined
    index = 0
    emit()
    return Boolean(frames?.length)
  }

  const bridge: LaneBridge = {
    onProjection(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    async send(command) {
      if (command.kind === 'workspace-open') {
        opened = true
        emit()
        return { ok: true, workspaceId }
      }
      if (command.kind === 'workspace-close') {
        opened = false
        frames = undefined
        return { ok: true }
      }
      if (!opened || command.workspaceId !== workspaceId) {
        return { ok: false, code: 'agent_lane_closed', diagnostic: 'Inactive replay' }
      }
      if (command.kind === 'workspace-policy' || command.kind === 'workspace-model' || command.kind === 'thinking-level') {
        return { ok: true }
      }
      const current = frames?.[index]
      const pending = current?.projection.active.pending
      if (command.kind === 'approval' && pending && pending.toolCallId === command.toolCallId) {
        if (command.action === 'allow-once' || command.action === 'allow-session') {
          block('generate')
          return { ok: false, code: 'agent_lane_invalid_command', diagnostic: 'Replay cannot grant approval' }
        }
        if (current?.advance === command.action && frames?.[index + 1]) {
          index++
          emit()
          return { ok: true }
        }
      }
      block('agent')
      return { ok: false, code: 'agent_lane_invalid_command', diagnostic: 'Replay only' }
    },
  }
  return { bridge, play }
}
