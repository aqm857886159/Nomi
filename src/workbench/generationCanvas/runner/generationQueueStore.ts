import { QUEUE_BRAKE_THRESHOLD } from '../../../../electron/shared/canvas/canvasGenerationQueue'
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
  /** 开跑时要花钱的那一次在主进程账本里的运行记录号。供应商忙、还在排着时，靠它把这一笔停下来。 */
  runRecordId?: string
  /** 这一行不是被叫停的：他给这一镜单点了「生成」，它换到自己那一批里先跑了。整批收尾不算它「停了」。 */
  promoted?: boolean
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
export { QUEUE_BRAKE_THRESHOLD }

/** 已结算条目的保留上限（内存有界；进行中/排队中的永不丢）。 */
const SETTLED_KEEP = 60

const SETTLED_STATES: readonly QueueEntryState[] = ['success', 'error', 'cancelled']

function isSettledState(state: QueueEntryState): boolean {
  return SETTLED_STATES.includes(state)
}

function entryId(batchId: string, nodeId: string): string {
  return `${batchId}:${nodeId}`
}

/** 这一行在主进程账本里的运行记录号：点头时就开好出价的跟着批次，轮到才开的跟着这一行。不花钱的没有。 */
export function queueRunRecordId(batch: GenerationQueueBatch | undefined, entry: GenerationQueueEntry): string | undefined {
  return batch?.canvasRunRecordIds?.[entry.nodeId] ?? entry.runRecordId
}

let batchSeq = 0

function createBatchId(): string {
  batchSeq += 1
  return `batch-${Date.now().toString(36)}-${batchSeq}`
}

export type GenerationQueueState = {
  entries: GenerationQueueEntry[]
  batches: Record<string, GenerationQueueBatch>
  /** 登记整个计划（含后续波次）→ 这就是「排队可见」的全部秘密。返回 batchId。 */
  /** projectId：这批运行所属的项目（提交那一刻签发），不在登记时去读「当前项目」。 */
  enqueueBatch: (waves: readonly (readonly string[])[], projectId: string, extra?: OneOffRun) => string
  markRunning: (batchId: string, nodeId: string, runRecordId?: string) => void
  /** countsTowardBrake=false 用于「上游本批失败 → 下游连带失败」：那不是模型挂了，不该触发刹车。 */
  markSettled: (
    batchId: string,
    nodeId: string,
    state: Extract<QueueEntryState, 'success' | 'error' | 'cancelled'>,
    options?: { error?: string; countsTowardBrake?: boolean; pauseReason?: 'network' },
  ) => void
  /** 记下这一批要花钱的节点在主进程开好的出价（批量卡确认之后、开跑之前）。 */
  attachCanvasConsent: (batchId: string, runRecordIds?: ReadonlyMap<string, string>, inspectApproval?: ReadApproval) => void
  /**
   * 取消一行。还没轮到的当场取消；已经轮到的只请主进程停——供应商忙、确定没收下的那一笔停得住，
   * 停住了主进程会说（withdrawnShots.ts），说之前这一行原样不动。已经收下的停不下来，照常跑完。
   */
  cancelEntry: (batchId: string, nodeId: string, options?: { promoted: true }) => void
  /** 取消该批次所有还没被供应商收下的（同上）；返回当场取消的个数。 */
  cancelBatchRemaining: (batchId: string) => number
  resumeBatch: (batchId: string) => void
  finishBatch: (batchId: string) => void
  /** 排队中的这一镜挪到它那一批、那一波还没发的最前面。派发和「前面 N 个」都按这个先后。 */
  moveToFront: (nodeId: string) => void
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

  markRunning: (batchId, nodeId, runRecordId) => {
    set((state) => ({
      entries: state.entries.map((entry) =>
        entry.id === entryId(batchId, nodeId) && entry.state === 'queued'
          ? { ...entry, state: 'running', startedAt: Date.now(), ...(runRecordId ? { runRecordId } : {}) }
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

  cancelEntry: (batchId, nodeId, options) => {
    const target = get().entries.find((entry) => entry.id === entryId(batchId, nodeId))
    set((state) => ({
      entries: state.entries.map((entry) =>
        entry.id === entryId(batchId, nodeId) && entry.state === 'queued'
          ? { ...entry, state: 'cancelled', endedAt: Date.now(), ...(options?.promoted ? { promoted: true } : {}) }
          : entry,
      ),
    }))
    // 这一镜的钱在主进程那本账上：没交的收回出价，供应商没收下的不再试（由主进程那一侧守住）。
    const batch = get().batches[batchId]
    const runRecordId = target && !isSettledState(target.state) ? queueRunRecordId(batch, target) : undefined
    if (batch && runRecordId) withdrawCanvasShots({ projectId: batch.projectId, runRecordIds: [runRecordId], by: 'removed' })
  },

  moveToFront: (nodeId) => {
    set((state) => {
      const entry = state.entries.find((each) => each.nodeId === nodeId && each.state === 'queued')
      if (!entry) return state
      const rest = state.entries.filter((each) => each !== entry)
      const first = rest.findIndex((each) => each.batchId === entry.batchId && each.waveIndex === entry.waveIndex && each.state === 'queued')
      if (first < 0) return state
      return { entries: [...rest.slice(0, first), entry, ...rest.slice(first)] }
    })
  },

  cancelBatchRemaining: (batchId) => {
    clearBrakeNotification(get().batches[batchId])
    const pending = get().entries.filter((entry) => entry.batchId === batchId && entry.state === 'queued')
    // 整批 ×：还没被供应商收下的都停；已经收下的照常跑完（中途点 × 只剩已经收下的那几镜）。
    const batchToStop = get().batches[batchId]
    const runRecordIds = get().entries
      .filter((entry) => entry.batchId === batchId && !isSettledState(entry.state))
      .map((entry) => queueRunRecordId(batchToStop, entry))
      .filter((value): value is string => Boolean(value))
    if (batchToStop && runRecordIds.length) withdrawCanvasShots({ projectId: batchToStop.projectId, runRecordIds, by: 'user_closed' })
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
}))


/** 该条目是否已被用户取消（worker 取任务前查一次，命中即零 vendor 调用）。 */
export function isEntryCancelled(batchId: string | undefined, nodeId: string): boolean {
  if (!batchId) return false
  const entry = useGenerationQueueStore.getState().entries.find((candidate) => candidate.id === entryId(batchId, nodeId))
  return entry?.state === 'cancelled'
}

/** 这一批里没轮到的这一镜为什么不发了：换到自己那一批先跑了（`promoted`），还是被叫停了。 */
export function droppedBecause(batchId: string | undefined, nodeId: string): 'promoted' | 'stopped' {
  const entry = batchId ? useGenerationQueueStore.getState().entries.find((candidate) => candidate.id === entryId(batchId, nodeId)) : undefined
  return entry?.promoted ? 'promoted' : 'stopped'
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

/** 这一条还没了结：在排队，或正在跑。 */
export function isUnsettledQueueEntry(entry: Pick<GenerationQueueEntry, 'state'>): boolean {
  return entry.state === 'queued' || entry.state === 'running'
}

/**
 * 「取下一个」只看队列的先后（他点过「先生成这镜」就排在前面）：把手里还没发的那几个（`queue` 从 `cursor` 起）
 * 里队列最靠前的挪到 `cursor`。队列里没有排队项的（已取消的）按原顺序走到。
 */
export function bringNextQueuedForward(batchId: string | undefined, queue: string[], cursor: number): void {
  const rest = queue.slice(cursor)
  const next = useGenerationQueueStore.getState().entries.find((entry) => entry.batchId === batchId && entry.state === 'queued' && rest.includes(entry.nodeId))
  if (next) queue.splice(cursor, 0, ...queue.splice(queue.indexOf(next.nodeId, cursor), 1))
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
