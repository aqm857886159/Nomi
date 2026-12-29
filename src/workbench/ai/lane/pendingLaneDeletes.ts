import type { LaneClient, LaneCommandResult } from './laneClient'

export const LANE_UNDO_MS = 5000
/** 列表上那一行要知道的两件事：几点真删、现在还撤得回来吗（没有 undo = 已经发出去删了）。 */
export type PendingLaneDelete = Readonly<{ deadline: number; undo?: () => void }>
type Pending = { commit: () => Promise<void>; replacement?: string; row: () => PendingLaneDelete }
const pending = new Map<string, Pending>()
const listeners = new Set<() => void>()
let rows: ReadonlyMap<string, PendingLaneDelete> = new Map()

export function subscribeLaneDeletes(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function pendingLaneDeletes() { return rows }

// A replacement for the last conversation can arrive first in the refreshed
// projection. Keep the original positions until the open menu is dismissed.
export function laneMenuOrder<T extends { sessionId: string }>(initial: readonly T[]) {
  const positions = new Map(initial.map((row, index) => [row.sessionId, index]))
  const position = (row: T) => positions.get(row.sessionId) ?? positions.size
  return (lanes: readonly T[]) => [...lanes].sort((a, b) => position(a) - position(b))
}

function publish() {
  rows = new Map(Array.from(pending, ([id, entry]) => [id, entry.row()]))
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
  checked: (command: Promise<LaneCommandResult>) => Promise<unknown>
  onError: (error: unknown) => void
}

/** 只记「这条在等着被删」，宿主给的列表原样不动；那一行在原地换成「已删 · 撤销」，由列表自己画。 */
export function deleteLaneWithUndo({ client, name, newLaneName, checked, onError }: DeleteRequest) {
  const workspace = client.context()?.subscriptionId
  const lane = client.lanes().find(row => row.laneName === name)
  if (!workspace || !lane || pending.has(lane.sessionId)) return
  const id = lane.sessionId
  const ownsLane = () => client.context()?.subscriptionId === workspace
    && client.lanes().some(row => row.sessionId === id && row.laneName === name)
  // The fallback may itself be deleted before its selection has been projected.
  const active = client.projection().lane === name || Array.from(pending.values()).some(row => row.replacement === name)
  const other = client.lanes().find(row => row.sessionId !== id && !pending.has(row.sessionId))
  const replacement = active ? other?.laneName ?? newLaneName() : undefined
  const deadline = Date.now() + LANE_UNDO_MS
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
  const isUndoable = () => isPending() && Date.now() < deadline && ownsLane()
  function undo() {
    if (!isUndoable()) return
    clear()
    if (!switched) return
    void switched.then(() => {
      if (ownsLane() && client.projection().lane === replacement && !pending.has(id)) {
        return checked(client.selectLane(name))
      }
    }, () => undefined).catch(onError)
  }
  const entry: Pending = { commit, replacement, row: () => (flight ? { deadline } : { deadline, undo }) }
  const timer = setTimeout(commit, LANE_UNDO_MS)
  pending.set(id, entry)
  const switched = replacement
    ? checked(other ? client.selectLane(replacement) : client.createLane(replacement))
    : undefined
  void switched?.then(
    () => { entry.replacement = undefined },
    error => { if (!flight) clear(); onError(error) },
  )
  publish()
}
