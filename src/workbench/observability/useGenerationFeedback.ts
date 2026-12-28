import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationQueueStore, type GenerationQueueEntry } from '../generationCanvas/runner/generationQueueStore'
import { generationFeedback } from './generationFeedback'

// One local clock for all visible surfaces; no per-node persistence writes or competing timers.
let now = Date.now()
let timer: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()
const snapshot = () => now
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!timer) {
    now = Date.now()
    timer = setInterval(() => { now = Date.now(); listeners.forEach((notify) => notify()) }, 1000)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) { clearInterval(timer); timer = undefined }
  }
}
const inactiveSubscribe = () => () => {}

/**
 * 这一格时钟此刻的读数。
 *
 * 为什么要把它读出来：`useSyncExternalStore` 在**服务端渲染**（`renderToStaticMarkup`，
 * 也就是本仓结构测试渲染组件的方式）走的是 getServerSnapshot，拿到的是这个模块被 import
 * 那一刻的 `now`——秒针不会走，因为没有订阅、`setInterval` 根本没起。
 * 于是「这条落地回执还在不在 4 秒窗口里」这个判断，锚的是**本模块的 import 时刻**，
 * 而不是调用方以为的「现在」。夹具若用自己那边的 `Date.now()` 当 `completedAt`，
 * 两个时刻谁先谁后由**模块加载顺序**决定：早一点则窗口内、晚一点则 elapsed 为负当作没落地，
 * 同一条断言随机绿红（2026-09-12 全量套件里实测到一次）。
 * 要判窗口就得锚同一份时钟——这个函数就是那份时钟的读口。
 * @internal 只给测试用
 */
export function generationFeedbackClockNow(): number {
  return now
}

export function useGenerationFeedbackClock(active = true): number {
  return useSyncExternalStore(active ? subscribe : inactiveSubscribe, snapshot, snapshot)
}

/**
 * 同一格时钟算出来的一个值：每秒算一次，只在值变了才重渲（例：样片「剩 N 天」一天才变一次，
 * 画布上几十个样片不该每秒各重渲一遍）。`read` 必须只依赖传进来的时刻，返回可按 `Object.is` 比较的值。
 */
export function useGenerationFeedbackClockValue<T extends string | number | boolean | null>(read: (now: number) => T, active = true): T {
  const value = () => read(now)
  return useSyncExternalStore(active ? subscribe : inactiveSubscribe, value, value)
}

type NodeQueueSnapshot = {
  readonly queuedNodeId: string | null
  readonly queueAhead: number | undefined
}

const NOT_QUEUED: NodeQueueSnapshot = Object.freeze({ queuedNodeId: null, queueAhead: undefined })

function selectNodeQueueSnapshot(
  entries: readonly GenerationQueueEntry[],
  nodeId: string | undefined,
  keyframeId: string | undefined,
): NodeQueueSnapshot {
  if (!nodeId && !keyframeId) return NOT_QUEUED
  const queuedEntry = entries.find(
    (entry) => entry.state === 'queued' && ((nodeId !== undefined && entry.nodeId === nodeId) || (keyframeId !== undefined && entry.nodeId === keyframeId)),
  )
  if (!queuedEntry) return NOT_QUEUED
  let queueAhead = 0
  for (const entry of entries) {
    if (entry.batchId !== queuedEntry.batchId || entry.state !== 'queued') continue
    if (entry.id === queuedEntry.id) break
    queueAhead += 1
  }
  return { queuedNodeId: queuedEntry.nodeId, queueAhead }
}

function resolveGenerationFeedbackNode(
  node: GenerationCanvasNode | null | undefined,
  keyframeNode: GenerationCanvasNode | null | undefined,
  queue: NodeQueueSnapshot,
) {
  const candidates = [node, keyframeNode].filter((candidate): candidate is GenerationCanvasNode => Boolean(candidate))
  const current = candidates.find((candidate) => candidate.status === 'running')
    ?? (queue.queuedNodeId ? candidates.find((candidate) => candidate.id === queue.queuedNodeId) : undefined)
    ?? candidates.find((candidate) => candidate.status === 'queued')
    ?? candidates.find((candidate) => candidate.status === 'error')
    ?? candidates.find((candidate) => candidate.status === 'recoverable')
    ?? node ?? keyframeNode
  const queued = Boolean(queue.queuedNodeId && queue.queuedNodeId === current?.id)
  const queueAhead = queued ? queue.queueAhead : undefined
  const active = queued || current?.status === 'queued' || current?.status === 'running'
  return { current, queued, queueAhead, active }
}

/** Both the shot and its prerequisite keyframe may own the current operation. */
export function selectGenerationFeedbackNode(node: GenerationCanvasNode | null | undefined, keyframeNode: GenerationCanvasNode | null | undefined, entries: readonly GenerationQueueEntry[]) {
  return resolveGenerationFeedbackNode(node, keyframeNode, selectNodeQueueSnapshot(entries, node?.id, keyframeNode?.id))
}

export function useGenerationFeedback(node: GenerationCanvasNode | null | undefined, keyframeNode?: GenerationCanvasNode | null) {
  useTranslation()
  const nodeId = node?.id
  const keyframeId = keyframeNode?.id
  const queue = useGenerationQueueStore(
    useShallow((state) => selectNodeQueueSnapshot(state.entries, nodeId, keyframeId)),
  )
  const { current, queued, queueAhead, active } = resolveGenerationFeedbackNode(node, keyframeNode, queue)
  const timestamp = useGenerationFeedbackClock(active)
  return current ? generationFeedback(current, timestamp, queued, queueAhead) : null
}
