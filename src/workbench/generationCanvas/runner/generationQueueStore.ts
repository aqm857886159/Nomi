import type { ReadApproval } from './runProjectDelivery'
import { declareStoreLifetime } from '../../project/storeLifetime'
// 生成任务队列（调度真相源）。方案：docs/plan/2026-08-02-task-center-queue.md
//
// 存在的理由：在此之前「队列」只是 runGenerationNodesBatch 里的闭包变量（const queue + let cursor），
// 跑完即蒸发 —— 于是「谁在排队」没有对象可读、「取消」没有对象可拦、后续波次的节点在 store 里还是 idle
// （看着像压根没被选中）。本 store 把调度状态外化成常驻对象，任务中心面板是它的视图。
//
// ⚠️ 与 node.status 零重叠（P1，别让它们表达同一件事）：
//   本 store  = 「已调度但还没跑起来」：queued / cancelled / 波次 / 刹车
//   node.status = 「跑起来之后」：running / success / error / recoverable
// 特别地**不**给排队节点写 node.status='queued'——setNodeStatus 会把非终态的 runs[0] 一并 merge
// （canvasRunActions.ts:44-45），而 'recoverable' 不在终态白名单里，取消动作会把一条「可找回」的旧 run
// clobber 成 cancelled、丢掉续查用的 taskId。零重叠连这个 edge case 都不存在。
//
// 内存态不持久化：进行中的调度天然瞬态（重启本就在终态收敛，见 canvasRunActions.ts 头注释），
// 历史留痕已在 node.runs[] 里持久化 —— 不另立第二份历史真相源。
import { create } from 'zustand'
import { withdrawCanvasShots } from '../../api/taskApi'
import { notify, revealNotificationTarget } from '../../../ui/notificationPolicy'
import i18n from '../../../i18n'
import type { RegionEditRequest } from '../regionEdit/regionEdit'

type QueueEntryState = 'queued' | 'running' | 'success' | 'error' | 'cancelled'

export type GenerationQueueEntry = {
  /** 复合主键：同一节点可跨批次出现（重试/变体），单靠 nodeId 会撞。 */
  id: string
  batchId: string
  nodeId: string
  /** 0-based 波次序号，驱动「第 2 波 · 等上游参考」文案。 */
  waveIndex: number
  state: QueueEntryState
  enqueuedAt: number
  /** 真正开跑的时刻。排队时长 = startedAt - enqueuedAt（此前全仓算不出来）。 */
  startedAt?: number
  endedAt?: number
  error?: string
  /**
   * 这一行是从这条样片出高清（样片号；和运行记录 attempt.draftTaskId、进度 draftTaskId 同一个值，同一处写下）。
   * 任务中心据此认「这一行是不是出高清」、重试时带样片号和当时选的清晰度；普通生成不带。
   */
  draftTaskId?: string
  sampleFinalResolution?: string
  /** 这一行是「改一块」：点下去那一刻冻住的整份请求。重试再发同一份；重开之后没有这一行，就没有重试（不退成整张重画）。 */
  regionEdit?: RegionEditRequest
}

/** 这一行是哪一种一次性的跑法；普通生成两样都没有。 */
export type OneOffRun = Pick<GenerationQueueEntry, 'draftTaskId' | 'sampleFinalResolution' | 'regionEdit'>

export type GenerationQueueBatch = {
  id: string
  projectId: string
  createdAt: number
  total: number
  /** 用户点了「取消排队」：worker 取任务前据此跳出，已提交的不动。 */
  cancelRequested: boolean
  /** 断网或连续失败暂停后等用户决定继续 / 全部取消。 */
  paused: boolean
  pauseReason?: 'consecutive-failures' | 'network'
  consecutiveFailures: number
  finishedAt?: number
  /**
   * 批量卡上点了确认之后主进程为要花钱的节点开好的出价（节点 → 运行记录号）。排队的那一镜被取消 / 整批取消时
   * 把它的出价收回——主进程那一侧从此拒交，不只是这里不交。
   */
  canvasRunRecordIds?: Readonly<Record<string, string>>
  /** Ephemeral, released with the batch. Never calls the dispatch or accounting path. */
  inspectApproval?: ReadApproval
}

function clearBrakeNotification(batch: GenerationQueueBatch | undefined): void {
  if (!batch?.pauseReason) return
  notify({ identity: `queue:${batch.projectId}:${batch.id}`, reason: batch.pauseReason, level: 'status', message: '' })
}

/** 连续失败几个就刹车。用户 2026-08-02 拍板：3 个。 */
export const QUEUE_BRAKE_THRESHOLD = 3

/** 已结算条目的保留上限（内存有界；进行中/排队中的永不丢）。 */
const SETTLED_KEEP = 60

const SETTLED_STATES: readonly QueueEntryState[] = ['success', 'error', 'cancelled']

function isSettledState(state: QueueEntryState): boolean {
  return SETTLED_STATES.includes(state)
}

function entryId(batchId: string, nodeId: string): string {
  return `${batchId}:${nodeId}`
}

let batchSeq = 0

function createBatchId(): string {
  batchSeq += 1
  return `batch-${Date.now().toString(36)}-${batchSeq}`
}

type GenerationQueueState = {
  entries: GenerationQueueEntry[]
  batches: Record<string, GenerationQueueBatch>
  /** 登记整个计划（含后续波次）→ 这就是「排队可见」的全部秘密。返回 batchId。 */
  /** projectId：这批运行所属的项目（提交那一刻签发），不在登记时去读「当前项目」。 */
  enqueueBatch: (waves: readonly (readonly string[])[], projectId: string, extra?: OneOffRun) => string
  markRunning: (batchId: string, nodeId: string) => void
  /** countsTowardBrake=false 用于「上游本批失败 → 下游连带失败」：那不是模型挂了，不该触发刹车。 */
  markSettled: (
    batchId: string,
    nodeId: string,
    state: Extract<QueueEntryState, 'success' | 'error' | 'cancelled'>,
    options?: { error?: string; countsTowardBrake?: boolean; pauseReason?: 'network' },
  ) => void
  /** 记下这一批要花钱的节点在主进程开好的出价（批量卡确认之后、开跑之前）。 */
  attachCanvasConsent: (batchId: string, runRecordIds?: ReadonlyMap<string, string>, inspectApproval?: ReadApproval) => void
  /** 取消单个排队条目（只对 queued 生效；running 的不碰——已提交的停不下来）。 */
  cancelEntry: (batchId: string, nodeId: string) => void
  /** 取消该批次所有还没提交的；返回真正被取消的个数。 */
  cancelBatchRemaining: (batchId: string) => number
  resumeBatch: (batchId: string) => void
  finishBatch: (batchId: string) => void
  clearSettled: () => void
}

export const useGenerationQueueStore = create<GenerationQueueState>()((set, get) => ({
  entries: [],
  batches: {},

  enqueueBatch: (waves, projectId, extra) => {
    const id = createBatchId()
    const now = Date.now()
    const fresh: GenerationQueueEntry[] = []
    waves.forEach((wave, waveIndex) => {
      wave.forEach((nodeId) => {
        const trimmed = String(nodeId || '').trim()
        if (!trimmed) return
        fresh.push({
          id: entryId(id, trimmed),
          batchId: id,
          nodeId: trimmed,
          waveIndex,
          state: 'queued',
          enqueuedAt: now,
          ...(extra?.draftTaskId ? { draftTaskId: extra.draftTaskId } : {}),
          ...(extra?.draftTaskId && extra.sampleFinalResolution ? { sampleFinalResolution: extra.sampleFinalResolution } : {}),
          ...(extra?.regionEdit ? { regionEdit: extra.regionEdit } : {}),
        })
      })
    })
    if (fresh.length === 0) return id
    set((state) => ({
      entries: [...state.entries, ...fresh],
      batches: {
        ...state.batches,
        [id]: { id, projectId, createdAt: now, total: fresh.length, cancelRequested: false, paused: false, consecutiveFailures: 0 },
      },
    }))
    return id
  },

  markRunning: (batchId, nodeId) => {
    set((state) => ({
      entries: state.entries.map((entry) =>
        entry.id === entryId(batchId, nodeId) && entry.state === 'queued'
          ? { ...entry, state: 'running', startedAt: Date.now() }
          : entry,
      ),
    }))
  },

  markSettled: (batchId, nodeId, nextState, options) => {
    const countsTowardBrake = options?.countsTowardBrake !== false && nextState === 'error'
    const wasPaused = get().batches[batchId]?.paused === true
    set((state) => {
      const target = entryId(batchId, nodeId)
      const entries = state.entries.map((entry) =>
        entry.id === target && !isSettledState(entry.state)
          ? { ...entry, state: nextState, endedAt: Date.now(), ...(options?.error ? { error: options.error } : {}) }
          : entry,
      )
      const batch = state.batches[batchId]
      if (!batch || batch.cancelRequested || batch.finishedAt) return { entries }
      // 已提交的并发任务仍会结算，保留首次暂停原因直到用户处理。
      const consecutiveFailures = nextState === 'success' ? 0 : countsTowardBrake ? batch.consecutiveFailures + 1 : batch.consecutiveFailures
      const networkPause = nextState === 'error' && options?.pauseReason === 'network'
        && entries.some(entry => entry.batchId === batchId && entry.state === 'queued')
      const pauseReason = batch.pauseReason ?? (networkPause ? 'network'
        : consecutiveFailures >= QUEUE_BRAKE_THRESHOLD ? 'consecutive-failures' : undefined)
      return { entries, batches: { ...state.batches, [batchId]: { ...batch, consecutiveFailures, paused: !!pauseReason, pauseReason } } }
    })
    // 刹车刚刚踩下 → 必须主动喊一声。否则 worker 静静挂起等用户决定，而用户没开面板压根不知道要去点，
    // 只会觉得「卡住了」。这条 toast 是那个悬停状态的唯一出口。
    const batch = get().batches[batchId]
    if (!wasPaused && batch?.pauseReason) {
      const { projectId, pauseReason } = batch
      const message = pauseReason === 'network' ? i18n.t('taskCenter.networkBrake.toast') : i18n.t('taskCenter.brake.toast')
      notify({ identity: `queue:${projectId}:${batchId}`, reason: pauseReason, level: 'background', type: 'warning', message, actionLabel: i18n.t('taskCenter.title'), onAction: () => { void revealNotificationTarget({ projectId, taskCenter: true }) } })
    }
  },

  attachCanvasConsent: (batchId, runRecordIds, inspectApproval) => {
    set((state) => {
      const batch = state.batches[batchId]
      return batch ? { batches: { ...state.batches, [batchId]: {
        ...batch, ...(runRecordIds ? { canvasRunRecordIds: Object.fromEntries(runRecordIds) } : {}), inspectApproval,
      } } } : {}
    })
  },

  cancelEntry: (batchId, nodeId) => {
    const queued = get().entries.some((entry) => entry.id === entryId(batchId, nodeId) && entry.state === 'queued')
    set((state) => ({
      entries: state.entries.map((entry) =>
        entry.id === entryId(batchId, nodeId) && entry.state === 'queued'
          ? { ...entry, state: 'cancelled', endedAt: Date.now() }
          : entry,
      ),
    }))
    // 卡上点过确认的这一镜还没交：收回它的出价（「去掉的不生成」由主进程那一侧守住）。
    const batch = get().batches[batchId]
    const runRecordId = batch?.canvasRunRecordIds?.[nodeId]
    if (queued && batch && runRecordId) withdrawCanvasShots({ projectId: batch.projectId, runRecordIds: [runRecordId], by: 'removed' })
  },

  cancelBatchRemaining: (batchId) => {
    clearBrakeNotification(get().batches[batchId])
    const pending = get().entries.filter((entry) => entry.batchId === batchId && entry.state === 'queued')
    // 整批 ×：还没交的那几镜收回出价；已经交了的照常跑完（中途点 × 只发出已经发出去的那几镜）。
    const consented = get().batches[batchId]
    if (consented?.canvasRunRecordIds) {
      const runRecordIds = pending.map((entry) => consented.canvasRunRecordIds![entry.nodeId]).filter((value): value is string => Boolean(value))
      withdrawCanvasShots({ projectId: consented.projectId, runRecordIds, by: 'user_closed' })
    }
    // 即使没有排队项也要清除暂停并标记取消，让等待中的 worker 退出。
    const now = Date.now()
    const cancelled = new Set(pending.map((entry) => entry.id))
    set((state) => {
      const batch = state.batches[batchId]
      return {
        entries: state.entries.map((entry) =>
          cancelled.has(entry.id) ? { ...entry, state: 'cancelled', endedAt: now } : entry,
        ),
        ...(batch
          ? { batches: { ...state.batches, [batchId]: { ...batch, cancelRequested: true, paused: false, pauseReason: undefined } } }
          : {}),
      }
    })
    return pending.length
  },

  resumeBatch: (batchId) => {
    clearBrakeNotification(get().batches[batchId])
    set((state) => {
      const batch = state.batches[batchId]
      if (!batch) return {}
      return { batches: { ...state.batches, [batchId]: { ...batch, paused: false, pauseReason: undefined, consecutiveFailures: 0 } } }
    })
  },

  finishBatch: (batchId) => {
    clearBrakeNotification(get().batches[batchId])
    set((state) => {
      const batch = state.batches[batchId]
      if (!batch) return {}
      // 结算完成后修剪历史条目，内存有界；进行中/排队中的一律留着。
      const live = state.entries.filter((entry) => !isSettledState(entry.state))
      const settled = state.entries.filter((entry) => isSettledState(entry.state)).slice(-SETTLED_KEEP)
      return {
        entries: [...settled, ...live],
        batches: { ...state.batches, [batchId]: { ...batch, inspectApproval: undefined, finishedAt: Date.now(), paused: false, pauseReason: undefined } },
      }
    })
  },

  clearSettled: () => {
    set((state) => ({ entries: state.entries.filter((entry) => !isSettledState(entry.state)) }))
  },
}))

/** 主进程替那一次出价收回了排队的同意（Agent 停了生成）：这几行当场记成取消，不等 worker 轮到它。 */
export function settleWithdrawnShots(notice: { projectId: string; runRecordIds: readonly string[] }): void {
  const withdrawn = new Set(notice.runRecordIds)
  const { entries, batches, markSettled } = useGenerationQueueStore.getState()
  for (const entry of entries) {
    const batch = batches[entry.batchId]
    const runRecordId = batch?.canvasRunRecordIds?.[entry.nodeId]
    if (entry.state !== 'queued' || batch?.projectId !== notice.projectId || !runRecordId) continue
    if (withdrawn.has(runRecordId)) markSettled(entry.batchId, entry.nodeId, 'cancelled', { countsTowardBrake: false })
  }
}

/** 该条目是否已被用户取消（worker 取任务前查一次，命中即零 vendor 调用）。 */
export function isEntryCancelled(batchId: string | undefined, nodeId: string): boolean {
  if (!batchId) return false
  const entry = useGenerationQueueStore.getState().entries.find((candidate) => candidate.id === entryId(batchId, nodeId))
  return entry?.state === 'cancelled'
}

export type QueueGate = 'go' | 'stop'

export function readQueueGate(batchId?: string): QueueGate | 'pause' {
  if (!batchId) return 'go'
  const batch = useGenerationQueueStore.getState().batches[batchId]
  if (!batch) return 'go'
  if (batch.cancelRequested) return 'stop'
  return batch.paused ? 'pause' : 'go'
}

/**
 * worker 取下一个任务前的闸：批次被整体取消 → 'stop'（跳出循环）；被刹车暂停 → 挂起直到
 * 用户点「继续」或「全部取消」。不传 batchId（单发/测试路径）恒 'go'，退化回接队列前的行为。
 */
export async function waitForQueueGate(batchId?: string): Promise<QueueGate> {
  const immediate = readQueueGate(batchId)
  if (immediate !== 'pause') return immediate
  return new Promise<QueueGate>((resolve) => {
    const unsubscribe = useGenerationQueueStore.subscribe(() => {
      const next = readQueueGate(batchId)
      if (next === 'pause') return
      unsubscribe()
      resolve(next)
    })
  })
}

/** 单发生成（非批量）也进面板：自建 1 个节点的批次，否则面板对单发是瞎的。出高清带上样片号和清晰度、改一块带上那份请求（都只走单发）。 */
export function beginSingletonBatch(nodeId: string, projectId: string, run?: OneOffRun): string {
  return useGenerationQueueStore.getState().enqueueBatch([[nodeId]], projectId, run)
}

/** 该节点当前是否「已排队但还没开跑」——画布节点据此显示「排队中」。 */
export function selectIsNodeQueued(state: GenerationQueueState, nodeId: string): boolean {
  return state.entries.some((entry) => entry.nodeId === nodeId && entry.state === 'queued')
}

/**
 * C1 寿命声明。**刻意 `process`**：每条 entry 在提交那一刻就签了 `projectId`
 * （审计 §1.1 把它列为「身份随创建签发」的正例），读侧按 id 自校，所以它不串项目。
 *
 * 而且切项目**不能**清它：用户离开项目 A 去项目 B 的时候，A 那边在途的生成还在跑——
 * 清空队列等于把它们从界面上抹掉，任务却还在花钱。身份轴已经解决了串扰，
 * 寿命轴在这里的正确答案就是「活到进程结束」。
 */
declareStoreLifetime({
  store: 'useGenerationQueueStore',
  fields: { entries: 'process', batches: 'process' },
})
