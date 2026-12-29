import type { WorkbenchProjectSummary } from '../project/projectRecordSchema'
import type { WorkspaceSyncInspection } from '../../../electron/shared/workspaceSyncContracts'

/**
 * 项目库卡片的「同步状态」后台检查的**唯一调度者**（P-library，2026-10-21）。
 *
 * 此前：页面挂载和每次窗口聚焦都对库里每个带文件夹的项目各发一次检查（41 个项目 = 41 次 IPC，
 * 聚焦一次又来一遍），回库的卡片一出来，主进程就被这一整批读盘排满。
 *
 * 现在：
 * - 从不在调用栈里同步发请求：`request` 只登记，真正发出去排在浏览器空闲时（首屏先画完）；
 * - 只查「需要查」的：项目的 revision / 保存时间变了，或上次结果超过 TTL；聚焦也只是重新登记，没变就什么都不发；
 * - 分批串行：一批最多 BATCH_SIZE 个项目、同一时刻只有一批在飞，主进程那边再限并发；
 * - 结果存在这里（模块级），离开项目库再回来卡片上的徽标不闪、不重查。
 *
 * 结果的语义（「失效的结果不能冒充当前状态」）：
 * - 有结果 = 对这一版项目（revision / 保存时间）、在 TTL 之内查到的状态；
 * - 没有结果 = unknown，卡片不显示徽标，也不参与「打开项目前要不要拦」的判断；
 * - 项目变了（revision / 保存时间不同）或结果超过 TTL，**登记那一刻**就把旧结果撤掉再重查；重查返回 null 或抛错，
 *   就停在 unknown，不会退回旧值。
 * 注意 TTL 不是定时器：没人再调 `request`（聚焦、列表变化、重新挂载），停在页面上不会自己到期刷新。
 */
export const SYNC_INSPECT_TTL_MS = 5 * 60 * 1000
export const SYNC_INSPECT_BATCH_SIZE = 6

export type SyncInspectTarget = Pick<WorkbenchProjectSummary, 'id'> & Partial<WorkbenchProjectSummary>

type InspectMany = (projectIds: string[]) => Promise<Record<string, WorkspaceSyncInspection | null>>
type Schedule = (task: () => void) => void

type Ticket = { id: string; key: string; checking: boolean }
type Entry = { at: number; inspection: WorkspaceSyncInspection }

// 同号同版也可能是换目录、换实例或不同的名字。版本倒退一样要撤下旧状态。
const keyOf = (t: SyncInspectTarget): string => JSON.stringify([
  t.rootPath, t.immutableProjectUuid, t.projectGeneration, t.nativeDirectoryInstance,
  t.revision, t.createdAt, t.savedAt, t.updatedAt, t.name, t.missing, t.unreadableReason,
])

export function createSyncInspectScheduler(options: {
  inspectMany: InspectMany
  /** 把任务排到「不挡首屏」的时刻；默认空闲回调（没有就退成宏任务）。 */
  schedule?: Schedule
  now?: () => number
}) {
  const now = options.now ?? Date.now
  const schedule: Schedule = options.schedule ?? defaultSchedule
  const entries = new Map<string, Entry>()
  const listeners = new Set<() => void>()
  const current = new Map<string, Ticket>()
  const pending = new Set<Ticket>()
  let running = false
  let scheduled = false
  let snapshot: Record<string, WorkspaceSyncInspection> = {}

  const publish = (): void => {
    snapshot = Object.fromEntries([...entries].map(([id, entry]) => [id, entry.inspection]))
    for (const listener of listeners) listener()
  }

  const revoke = (ticket: Ticket): boolean => {
    current.delete(ticket.id)
    pending.delete(ticket)
    return entries.delete(ticket.id)
  }

  const drain = async (): Promise<void> => {
    if (running) return
    running = true
    try {
      while (pending.size) {
        const batch: Ticket[] = []
        for (const ticket of pending) {
          pending.delete(ticket)
          batch.push(ticket)
          if (batch.length === SYNC_INSPECT_BATCH_SIZE) break
        }
        let result: Record<string, WorkspaceSyncInspection | null> | undefined
        try {
          result = await options.inspectMany(batch.map(({ id }) => id))
        } catch {
          // 后台探测失败停在 unknown。仍要释放本批登记，允许聚焦时重查。
          result = undefined
        }
        let changed = false
        const at = now()
        for (const ticket of batch) {
          // 删除再加回、A → B → A、手动检查抢先返回时，旧批次连一帧也不能发布。
          if (current.get(ticket.id) !== ticket) continue
          ticket.checking = false
          const inspection = result?.[ticket.id]
          if (!inspection) continue
          entries.set(ticket.id, { at, inspection })
          changed = true
        }
        if (changed) publish()
      }
    } finally {
      running = false
    }
  }

  const enqueue = (id: string, key: string): void => {
    const ticket = { id, key, checking: true }
    current.set(id, ticket)
    pending.add(ticket)
    if (scheduled || running) return
    scheduled = true
    schedule(() => {
      scheduled = false
      void drain()
    })
  }

  return {
    /** 调用方传项目库完整列表，不能传筛选后的可见子集。 */
    request(targets: readonly SyncInspectTarget[]): void {
      const wanted = new Map<string, string>()
      for (const target of targets) {
        if (target.rootPath) wanted.set(target.id, keyOf(target))
      }
      let revoked = false
      for (const ticket of current.values()) {
        if (wanted.get(ticket.id) !== ticket.key && revoke(ticket)) revoked = true
      }
      for (const [id, key] of wanted) {
        if (current.get(id)?.checking) continue
        const entry = entries.get(id)
        if (entry && now() - entry.at <= SYNC_INSPECT_TTL_MS) continue
        if (entries.delete(id)) revoked = true
        enqueue(id, key)
      }
      if (revoked) publish()
    },
    /** 同版但事实不明时，即使 SWR 重读结果相等，也需重查已登记的那一张。 */
    invalidate(target: SyncInspectTarget): void {
      const ticket = current.get(target.id)
      if (!ticket || ticket.key !== keyOf(target)) return
      const revoked = revoke(ticket)
      enqueue(ticket.id, ticket.key)
      if (revoked) publish()
    },
    /** 手动检查可以取代同一目标的后台批次，不能复活已删除的登记。 */
    set(target: SyncInspectTarget, inspection: WorkspaceSyncInspection): void {
      const ticket = current.get(target.id)
      if (!ticket || ticket.key !== keyOf(target)) return
      pending.delete(ticket)
      current.set(target.id, { ...ticket, checking: false })
      entries.set(target.id, { at: now(), inspection })
      publish()
    },
    snapshot: (): Record<string, WorkspaceSyncInspection> => snapshot,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

function defaultSchedule(task: () => void): void {
  const idle = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
  if (idle) idle(task, { timeout: 2000 })
  else setTimeout(task, 0)
}
