import { getActiveCanvasGestureContext } from './canvasGestureContext'
import { interruptPendingCanvasWrite } from './canvasWriteBoundary'
import { emptyCanvasProjection, type CanvasProjection } from './canvasEventReducer'
import { applyCanvasDocumentPatches, diffCanvasDocument, type CanvasPatchBatch, type PatchDirection } from './canvasDocumentPatches'
import { withPriorResultMediaMeta } from '../../../../electron/shared/canvas/landedNodeFields'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'
import type { ProductionCanvasSignal } from '../../production/productionCanvasSignals'

export type CanvasChangeConflict = Readonly<{
  changeId: string
  objectIds: readonly string[]
  conflictingEventTypes: readonly string[]
  conflictingObjectIds: readonly string[]
}>
type Change = { since: number; txnId?: string; objectIds: string[]; types: Set<string>; conflicts: Set<string> }
type HistoryEvent = { type: string; payload: Record<string, unknown>; source?: string; txnId?: string }
type Landing = { nodeId: string; landed: Readonly<Record<string, unknown>> }
export type ProductionCanvasHistoryIntent = { kind: 'none' } | { kind: 'signals'; signals: readonly ProductionCanvasSignal[] }
export type UndoRestore = {
  projection: CanvasProjection
  landingsAfter: readonly Landing[]
  createdNodeIds: ReadonlySet<string>
  productionCanvasIntent: ProductionCanvasHistoryIntent
}
type Step = {
  position: number
  batches: CanvasPatchBatch[]
  touched: Set<string>
  created: Set<string>
  landings: Landing[]
  signals: ProductionCanvasSignal[]
  receipts: string[]
  undone?: boolean
}

const undo: Step[] = []
const redo: Step[] = []
const changes = new Map<string, Change>()
const changesByObject = new Map<string, Set<string>>()
let lastRestore = -1
// A landing is shared with just the reachable steps which can replace that node.
const affectedSteps = new Map<string, Set<Step>>()
let generation = 0
let position = 0
let active: Step | undefined
let previous: CanvasProjection | undefined
let read = emptyCanvasProjection
let settleReachable: (restore: UndoRestore, live: CanvasProjection) => CanvasProjection = restore => restore.projection
export function bindCanvasHistoryDocument(reader: () => CanvasProjection, settle: typeof settleReachable) {
  read = reader
  settleReachable = settle
}

export type UndoHistoryEviction = { generation: number; oldestReachablePosition: number; discardedPositions?: readonly number[] }
const evictionHandlers = new Set<(eviction: UndoHistoryEviction) => void | Promise<void>>()
export function registerUndoHistoryEvictionHandler(handler: (eviction: UndoHistoryEviction) => void | Promise<void>) {
  evictionHandlers.add(handler)
  return () => evictionHandlers.delete(handler)
}

// 撤销记录的头（generation + position）真挪了才通知。画布 store 的通知发生在记账之前，订它问到的还是旧头。
const headListeners = new Set<() => void>()
export function subscribeUndoHead(listener: () => void): () => void {
  headListeners.add(listener)
  return () => { headListeners.delete(listener) }
}
function headMoved() { for (const listener of headListeners) listener() }

function discard(steps: Step[]) {
  if (!steps.length) return
  for (const step of steps) {
    for (const id of step.touched) {
      const owners = affectedSteps.get(id)
      owners?.delete(step)
      if (!owners?.size) affectedSteps.delete(id)
    }
    for (const id of step.receipts) {
      for (const objectId of changes.get(id)?.objectIds ?? []) {
        const receipts = changesByObject.get(objectId)
        receipts?.delete(id)
        if (!receipts?.size) changesByObject.delete(objectId)
      }
      changes.delete(id)
    }
  }
  const eviction = { generation, oldestReachablePosition: getOldestReachableUndoPosition(), discardedPositions: steps.map(step => step.position) }
  for (const handler of evictionHandlers) void handler(eviction)
}

export function pushUndoSnapshot(state?: CanvasProjection): object | undefined {
  interruptPendingCanvasWrite()
  if (getActiveCanvasGestureContext()?.suppressUndoBarriers) return
  previous = state ?? read()
  active = { position: position++, batches: [], touched: new Set(), created: new Set(), landings: [], signals: [], receipts: [] }
  undo.push(active)
  const discarded = redo.splice(0)
  if (undo.length > 80) discarded.push(undo.shift()!)
  discard(discarded)
  headMoved()
  return active
}

/** Resume a progressive user action. Its next patch starts from the live graph after intervening edits. */
export function continueCanvasUndoStep(token: object): boolean {
  const step = token as Step
  if (!undo.includes(step)) return false
  active = step
  previous = read()
  return true
}

function recordEdit(step: Step, before: CanvasProjection, after: CanvasProjection) {
  const batch = diffCanvasDocument(before, after)
  if (!batch.length) return
  step.batches.push(batch)
  for (const change of batch) {
    if (change.domain !== 'nodes') continue
    for (const item of change.added) step.created.add(item.entity.id)
    const ids = [...change.added, ...change.removed].map(item => item.entity.id).concat(change.updates.map(item => item.id))
    for (const id of ids) {
      if (step.touched.has(id)) continue
      step.touched.add(id)
      const owners = affectedSteps.get(id) ?? new Set()
      owners.add(step)
      affectedSteps.set(id, owners)
    }
  }
}

function observeReceipt(event: HistoryEvent) {
  const { changeId, objectIds } = event.payload
  if (event.type === 'agent.txn.committed' && typeof changeId === 'string' && active) {
    const ids = Array.isArray(objectIds) ? objectIds.filter((id): id is string => typeof id === 'string') : []
    changes.set(changeId, { since: position, txnId: event.txnId, objectIds: ids, types: new Set(), conflicts: new Set() })
    active.receipts.push(changeId)
    for (const objectId of ids) {
      const owners = changesByObject.get(objectId) ?? new Set()
      owners.add(changeId)
      changesByObject.set(objectId, owners)
    }
  }
  if (event.type === 'canvas.snapshot.restored') lastRestore = position
  if (!changes.size) return
  const ids = new Set(Object.values(event.payload).flatMap(value =>
    typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).filter((id): id is string => typeof id === 'string') : []))
  for (const objectId of ids) {
    for (const id of changesByObject.get(objectId) ?? []) {
      const change = changes.get(id)!
      if (id === changeId || change.txnId === event.txnId) continue
      change.types.add(event.type)
      if (event.source !== 'runtime') change.conflicts.add(objectId)
    }
  }
}

/** Durable gesture completion supplies provenance. Patch values come from the immutable store. */
export function observeCanvasHistoryGesture(events: readonly HistoryEvent[]): void {
  const live = read()
  if (active && previous && events.some(event => event.type !== 'canvas.node.run-updated')) recordEdit(active, previous, live)
  previous = active ? live : undefined
  for (const event of events) {
    position++
    observeReceipt(event)
    if (event.type !== 'canvas.node.run-updated') continue
    const id = (event.payload.node as { id?: string } | undefined)?.id
    const landed = event.payload.landed
    if (!id || !landed || typeof landed !== 'object') continue
    const landing = { nodeId: id, landed: landed as Record<string, unknown> }
    for (const step of affectedSteps.get(id) ?? []) step.landings.push(landing)
  }
  if (events.length) headMoved()
}

/** 系统挪的东西（结果长高后让位）不算任何一步：同步进「上一步之后」的基准，下一次记账就看不到它。 */
export function absorbIntoCanvasHistory(apply: (projection: CanvasProjection) => CanvasProjection) {
  if (previous) previous = apply(previous)
}

// 一步走下来画布一点不变（他在提示词框里把那段字撤干净了）：这一步不占一次按键，顺路挪过去。
let boxReplayed = false // 只有框里撤过字，历史里才可能有「走一步什么都不变」的步；没撤过就不去翻别的步。
function isIdle(live: CanvasProjection, step: Step, direction: PatchDirection): boolean {
  return !step.signals.length && !diffCanvasDocument(live, applyCanvasDocumentPatches(live, step.batches, direction)).length
}
export function canvasHistoryHead(direction: 'undo' | 'redo'): object | undefined {
  const stack = direction === 'undo' ? undo : redo
  if (!boxReplayed) return stack.at(-1)
  const live = read()
  for (let i = stack.length - 1; i >= 0; i--) if (!isIdle(live, stack[i], direction === 'undo' ? 'inverse' : 'forward')) return stack[i]
}
/** 这一刻起的改动不再并进上一步（框里撤字写回来的那一笔不属于任何一步）。 */
export function closeUndoStep(): void { active = previous = undefined; boxReplayed = true }
// 撤销 / 重做改过几次这张卡的提示词：提示词框靠它知道「这版字是画布退回来的」，不记进自己的撤销。
const promptRestores = new Map<string, number>()
export const canvasPromptRestores = (nodeId: string): number => promptRestores.get(nodeId) ?? 0
export function sealUndoStep(step: object | undefined): void { if (step && active === step) active = previous = undefined }
/** 生成已经落账。撤销只切回先前的主图与媒体元数据，版本历史和这次运行都留在节点上。 */
export function recordPrimaryChange(nodeId: string, result: GenerationNodeResult, priorMeta?: Readonly<Record<string, unknown>>): object | undefined {
  const live = read(), before = { ...live, nodes: live.nodes.map(node => node.id === nodeId ? withPriorResultMediaMeta({ ...node, result }, priorMeta, node.result?.type === 'audio' ? 'audio' : result.type) : node) }
  const step = pushUndoSnapshot(before)
  if (!active || active !== step) return
  recordEdit(active, before, live); sealUndoStep(step)
  return step
}

export function recordProductionCanvasSignal(signal: ProductionCanvasSignal) { active?.signals.push(signal) }
/** 这一步此刻是被撤掉的（重做回来就不算）。撤掉后别的操作清了重做栈，答案仍是「撤掉过」。 */
export const isCanvasUndoStepUndone = (token: object): boolean => (token as Step).undone === true

export function getHistoryFlags() { return { canUndo: undo.length > 0, canRedo: redo.length > 0 } }

function travel(from: Step[], to: Step[], direction: PatchDirection): UndoRestore | undefined {
  interruptPendingCanvasWrite()
  const live = read()
  let step = from.pop()
  while (boxReplayed && step && isIdle(live, step, direction)) { to.push(step); step = from.pop() }
  if (!step) return
  active = previous = undefined
  step.undone = direction === 'inverse'
  to.push(step)
  for (const batch of step.batches) for (const change of batch) {
    if (change.domain !== 'nodes') continue
    for (const update of change.updates) {
      if (update.forward.some(op => op.path[0] === 'prompt')) promptRestores.set(update.id, canvasPromptRestores(update.id) + 1)
    }
  }
  const restore = restoreStep(live, step, direction, true)
  // 退完以后接下来那几步一点不变（框里撤干净的字）就一起挪过去，按钮不会亮着一下空按。
  while (boxReplayed && from.length && isIdle(restore.projection, from.at(-1)!, direction)) to.push(from.pop()!)
  return restore
}

function restoreStep(live: CanvasProjection, step: Step, direction: PatchDirection, refreshRecovery = false): UndoRestore {
  return {
    projection: applyCanvasDocumentPatches(live, step.batches, direction, refreshRecovery),
    createdNodeIds: direction === 'inverse' ? step.created : new Set(),
    landingsAfter: step.landings,
    productionCanvasIntent: step.signals.length ? { kind: 'signals', signals: step.signals } : { kind: 'none' },
  }
}
export const popUndo = () => travel(undo, redo, 'inverse')
export const popRedo = () => travel(redo, undo, 'forward')
export const getActiveCanvasEditPosition = () => active?.position
export const getUndoJournalPosition = () => position
export const getLatestUndoBarrierAbsolutePosition = () => undo.at(-1)?.position
export const getUndoHeadToken = () => `${generation}:${position}`
export const getOldestReachableUndoPosition = () => Math.min(position, ...undo.map(step => step.position), ...redo.map(step => step.position))
export const getUndoJournalGeneration = () => generation

/** Only the asset owner enumerates reachable states. Neither travel direction calls this. */
export function* readReachableUndoNodes() {
  for (const [stack, direction] of [[redo, 'forward'], [undo, 'inverse']] as const) {
    let projection = read()
    for (let i = stack.length - 1; i >= 0; i--) {
      const step = stack[i]
      projection = settleReachable(restoreStep(projection, step, direction), projection)
      yield { position: step.position, nodes: projection.nodes }
    }
  }
}

export function findCanvasChange(changeId: string): CanvasChangeConflict | null {
  const change = changes.get(changeId)
  if (change && lastRestore > change.since) change.types.add('canvas.snapshot.restored')
  return change ? { changeId, objectIds: change.objectIds, conflictingEventTypes: [...change.types], conflictingObjectIds: [...change.conflicts] } : null
}

export function dropUndoBarriersAfter(start: number) {
  active = previous = undefined
  const dropped: Step[] = []
  for (const stack of [undo, redo]) {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i].position >= start) dropped.push(...stack.splice(i, 1))
  }
  discard(dropped)
}

export function clearHistory() {
  generation++; position = 0; active = previous = undefined
  undo.length = redo.length = 0
  boxReplayed = false; affectedSteps.clear(); promptRestores.clear(); changes.clear(); changesByObject.clear(); lastRestore = -1
  headMoved()
}

/** Read-only view for byte accounting and access probes outside the input path. @internal 只给测试用 */
export function inspectCanvasPatchHistory() {
  return { undo: undo as readonly Readonly<Step>[], redo: redo as readonly Readonly<Step>[],
    indexedNodes: affectedSteps.size, receipts: changes.size, hasCapture: Boolean(previous) }
}
