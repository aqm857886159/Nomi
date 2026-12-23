import type { UndoToastOptions } from '../../../utils/showUndoToast'
import type { LaneClient, LaneCommandResult } from './laneClient'

const UNDO_MS = 5000
type Pending = { commit: () => Promise<void>; replacement?: string }
const pending = new Map<string, Pending>()
const listeners = new Set<() => void>()
let hidden: ReadonlySet<string> = new Set()

export function subscribeLaneDeletes(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function hiddenLaneIds() { return hidden }

// A replacement for the last conversation can arrive first in the refreshed
// projection. Keep the original positions until the open menu is dismissed.
export function laneMenuOrder<T extends { sessionId: string }>(initial: readonly T[]) {
  const positions = new Map(initial.map((row, index) => [row.sessionId, index]))
  const position = (row: T) => positions.get(row.sessionId) ?? positions.size
  return (lanes: readonly T[], excluded: ReadonlySet<string>) =>
    lanes.filter(row => !excluded.has(row.sessionId)).sort((a, b) => position(a) - position(b))
}

function publish() {
  hidden = new Set(pending.keys())
  for (const listener of listeners) listener()
}

// Dispatch on the caller's stack. A second boundary also waits for IPC already
// started by the timer, before the project authority or renderer goes away.
export async function flushLaneDeletes(): Promise<void> {
  await Promise.all(Array.from(pending.values(), entry => entry.commit()))
}

type DeleteRequest = {
  client: Pick<LaneClient, 'context' | 'lanes' | 'projection' | 'selectLane' | 'createLane' | 'deleteLane'>
  name: string
  newLaneName: () => string
  message: string
  showUndoToast: (options: UndoToastOptions) => void
  checked: (command: Promise<LaneCommandResult>) => Promise<unknown>
  onError: (error: unknown) => void
}

/** Only mask session IDs. The ordered host projection stays intact across refreshes and Undo. */
export function deleteLaneWithUndo({ client, name, newLaneName, message, showUndoToast, checked, onError }: DeleteRequest) {
  const workspace = client.context()?.subscriptionId
  const lane = client.lanes().find(row => row.laneName === name)
  if (!workspace || !lane || pending.has(lane.sessionId)) return
  const id = lane.sessionId
  const ownsLane = () => client.context()?.subscriptionId === workspace
    && client.lanes().some(row => row.sessionId === id && row.laneName === name)
  // The fallback may itself be deleted before its selection has been projected.
  const active = client.projection().lane === name || Array.from(pending.values()).some(row => row.replacement === name)
  const other = client.lanes().find(row => row.sessionId !== id && !hidden.has(row.sessionId))
  const replacement = active ? other?.laneName ?? newLaneName() : undefined
  const deadline = Date.now() + UNDO_MS
  let flight: Promise<void> | undefined
  const isPending = () => pending.get(id) === entry && !flight
  function clear() {
    clearTimeout(timer)
    if (pending.get(id) !== entry) return
    pending.delete(id)
    publish()
  }
  function commit(): Promise<void> {
    if (flight) return flight
    if (!isPending() || !ownsLane()) { clear(); return Promise.resolve() }
    clearTimeout(timer)
    // Lane structural commands execute in submission order, including a
    // selection just issued in this same turn. Never defer dispatch to unload.
    flight = checked(client.deleteLane(name)).then(() => undefined).finally(clear)
    void flight.catch(onError)
    publish()
    return flight
  }
  const entry = { commit, replacement }
  const timer = setTimeout(commit, UNDO_MS)
  pending.set(id, entry)
  const switched = replacement
    ? checked(other ? client.selectLane(replacement) : client.createLane(replacement))
    : undefined
  void switched?.then(
    () => { entry.replacement = undefined },
    error => { if (!flight) clear(); onError(error) },
  )
  publish()
  const isUndoable = () => isPending() && Date.now() < deadline && ownsLane()
  showUndoToast({
    message, durationMs: UNDO_MS, countdownUntil: deadline,
    isUndoable, watchUndoable: subscribeLaneDeletes,
    onUndo: () => {
      if (!isUndoable()) return
      clear()
      if (!switched) return
      void switched.then(() => {
        if (ownsLane() && client.projection().lane === replacement && !hidden.has(id)) {
          return checked(client.selectLane(name))
        }
      }, () => undefined).catch(onError)
    },
  })
}
