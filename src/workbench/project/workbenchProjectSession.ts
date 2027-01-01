import equal from 'fast-deep-equal'
import { projectSaveFailure, projectSaveReason } from '../../../electron/shared/contracts/projectSaveFailure'
import { replayCanvasEvents } from '../generationCanvas/events/canvasEventReducer'
import { sameProjectInstance } from './projectRename'
import { persistableCategoryViewports } from '../../../electron/shared/canvas/canvasViewports'
import { logRendererWarn } from '../../desktop/rendererLog'
import type { SaveProjectRecordOptions } from './projectRepository'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { readCanvasScopeStamp } from '../generationCanvas/store/canvasGuards'
import { useShotVerifyStore } from '../generationCanvas/agent/shotVerifyStore'
import { createTimelineHistory } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import { beginCanvasEventSession, captureCanvasEventCursor, onAfterCanvasGesture, settleCanvasEventAppends } from '../generationCanvas/events/canvasEventEmitter'
import { getDesktopBridge } from '../../desktop/bridge'
import { logRendererError } from '../../desktop/rendererLog'
import type { CanvasRecoveryEvent } from '../../../electron/shared/canvas/canvasRecoveryEvent'
import type { WorkbenchProjectPayload, WorkbenchProjectRecordV1 } from './projectRecordSchema'
import { listPersistedAssetDeletions } from '../assets/pendingAssetDeletions'
import { readCurrentWorkbenchProjectContent } from './workbenchProjectContent'

export function readCurrentWorkbenchProjectPayload(): WorkbenchProjectPayload {
  return {
    ...readCurrentWorkbenchProjectContent(),
    generationCanvasScopeStamp: readCanvasScopeStamp(),
    // 删掉的版本、文件还在等撤销窗口过去：跟项目一起存，App 直接退出时下次打开再删。
    pendingAssetDeletions: listPersistedAssetDeletions(),
  }
}

export function restoreWorkbenchProjectPayload(payload: WorkbenchProjectPayload, projectId?: string): void {
  useWorkbenchStore.getState().hydrateWorkbenchDocuments(
    payload.workbenchDocuments ?? (payload.workbenchDocument ? [payload.workbenchDocument] : []),
    payload.activeDocumentId ?? null,
  )
  useWorkbenchStore.setState({
    timelineHistory: createTimelineHistory(), detachedTimelineClips: {}, timelineClipboard: null,
    categoryViewports: payload.categoryViewports ?? {},
  })
  useWorkbenchStore.getState().setTimeline(payload.timeline)
  useWorkbenchStore.getState().setCategories(payload.categories)
  // P4：恢复整套分镜方案映射。用 hydrateStoryboardDesigns（非 setStoryboardPlan）载入不标脏。
  const store = useWorkbenchStore.getState()
  store.hydrateStoryboardDesigns(payload.storyboardDesignsByDocumentId ?? {})
  if (payload.editingPanelLayout) store.restoreEditingPanelLayout(payload.editingPanelLayout)
  useGenerationCanvasStore.getState().restoreSnapshot(payload.generationCanvas, projectId)
}

/**
 * 从日志的哪一条之后接画布。没有日志位置（或是 0）= 盘上这份画布从没带着位置存过：
 * 盘上是空的（新项目，卡只在日志里）就从头接；盘上有卡的是加这个数以前的老项目，从头重放会把卡盖回旧样子，不接。
 */
function canvasRecoveryStart({ generationCanvasLastSeq: seq, generationCanvas: canvas }: WorkbenchProjectPayload): number | null {
  if (seq) return seq
  return canvas.nodes.length || canvas.edges.length || canvas.groups?.length ? null : 0
}

/**
 * 上次离开时还没存进项目文件的那几笔。先读好、再换画布：装上存盘内容和接上尾巴是同一拍，
 * 中间没有空子让别的写入（付费结果先到）落进来又被尾巴盖掉。哪几条能用由主进程判，这里拿到就用。
 */
export async function readCanvasRecoveryTail(projectId: string, saved: WorkbenchProjectPayload): Promise<readonly CanvasRecoveryEvent[]> {
  const api = getDesktopBridge()?.events
  const after = canvasRecoveryStart(saved)
  if (!api || !projectId || after === null) return []
  try {
    await settleCanvasEventAppends(projectId)
    return await api.recoveryTail(projectId, after)
  } catch (error) {
    // 尾巴读不到，项目照样用存盘的那份打开。
    logRendererError('canvas-recovery-tail-unreadable', error)
    return []
  }
}

/** 紧跟 restoreWorkbenchProjectPayload：接上尾巴，再把这一刻的整张画布封好，第一笔改动记日志时插在它前面。 */
export function replayCanvasRecoveryTail(projectId: string, payload: WorkbenchProjectPayload, tail: readonly CanvasRecoveryEvent[]): void {
  useGenerationCanvasStore.getState().applyEventTail(tail)
  const { nodes, edges, groups } = useGenerationCanvasStore.getState()
  beginCanvasEventSession(projectId, tail[tail.length - 1]?.seq ?? payload.generationCanvasLastSeq ?? 0, { nodes, edges, groups })
}

export type WorkbenchProjectSaveOptions = SaveProjectRecordOptions

export type WorkbenchProjectSaveFn = (
  projectId: string,
  payload: WorkbenchProjectPayload,
  options?: WorkbenchProjectSaveOptions,
) => Promise<WorkbenchProjectRecordV1>

type ActiveWorkbenchProjectSaveTarget = {
  projectId: string
  canPersist: () => boolean
  persist: (reason?: 'close') => Promise<WorkbenchProjectRecordV1 | null>
  rejectedDraft?: (reopened: WorkbenchProjectRecordV1) => WorkbenchProjectPayload | undefined
}

let activeWorkbenchProjectSaveTarget: ActiveWorkbenchProjectSaveTarget | null = null
const projectSaveOwners = new Map<ActiveWorkbenchProjectSaveTarget, ActiveWorkbenchProjectSaveTarget['persist']>()
// 在恢复后的第一笔新输入前交接。只认同一目录、同一实例、同一条已落盘的末事件。
// 新图可以在合入时替换旧快照里的图，所以用原始事件重放核对旧稿，文稿和时间轴等则必须与重开的内容相同。
export function releaseRecoveredProjectWrites(reopened: WorkbenchProjectRecordV1, tail: readonly CanvasRecoveryEvent[]): void {
  if (tail[0]?.type !== 'canvas.snapshot.restored') return
  for (const owner of projectSaveOwners.keys()) {
    if (owner.projectId !== reopened.id) continue
    const draft = owner.rejectedDraft?.(reopened)
    if (!draft || draft.generationCanvasLastSeq !== tail.at(-1)?.seq) continue
    const recovered = readCurrentWorkbenchProjectPayload()
    // 游标和运行期身份不属于正文。对比与日志相同的 JSON 表示，忽略保存时会省略的 undefined。
    const expected = {
      ...recovered,
      generationCanvas: { ...recovered.generationCanvas, ...replayCanvasEvents(tail) },
      generationCanvasLastSeq: draft.generationCanvasLastSeq,
      generationCanvasScopeStamp: draft.generationCanvasScopeStamp,
      categoryViewports: draft.categoryViewports,
    }
    try {
      if (equal(JSON.parse(JSON.stringify(expected)), JSON.parse(JSON.stringify(draft)))) projectSaveOwners.delete(owner)
    } catch (error) {
      // 无法证明已恢复，就保留旧稿和退出保护，不妨碍本次打开。
      logRendererWarn('project-recovery-comparison-failed', { projectId: reopened.id }, error)
    }
  }
}

const activeWorkbenchProjectSaveTargetListeners = new Set<() => void>()
const ACTIVE_PROJECT_SAVE_TARGET_WAIT_MS = 5_000

function notifyActiveWorkbenchProjectSaveTarget(): void {
  activeWorkbenchProjectSaveTargetListeners.forEach((listener) => listener())
}

export function setActiveWorkbenchProjectSaveTarget(target: ActiveWorkbenchProjectSaveTarget | null): void {
  activeWorkbenchProjectSaveTarget = target
  // 当前工作台项目是审片结果的所有权边界。绑定新项目时同步切换 shot verify scope；
  // activateProject 对同 id 幂等，不会因保存订阅重绑而误清本项目预算。
  useShotVerifyStore.getState().activateProject(target?.projectId)
  notifyActiveWorkbenchProjectSaveTarget()
}

export function clearActiveWorkbenchProjectSaveTarget(projectId?: string): void {
  if (projectId && activeWorkbenchProjectSaveTarget?.projectId !== projectId) return
  activeWorkbenchProjectSaveTarget = null
  notifyActiveWorkbenchProjectSaveTarget()
}

/**
 * 此刻往这个项目的画布 / 文稿里写，写进去有没有人存。刚打开还没接手完、正在离开的那一小段都没有：
 * 那时写进 store 的东西不会到盘上，外部的写必须被如实拒掉（主进程等登记变了再决定走哪条路）。
 */
export function savesEditsToProject(projectId: string): boolean {
  const target = activeWorkbenchProjectSaveTarget
  return target?.projectId === projectId && target.canPersist()
}

/**
 * Wait for the single active project save owner to be installed.  Hydration
 * publishes the project before React's persistence effect binds its target;
 * canonical MCP writes may therefore reach the renderer in that short window.
 * Waiting on the owner signal keeps the receipt barrier fail-closed without
 * creating a second writer or relying on a runner sleep.
 */
export function waitForActiveWorkbenchProjectSaveTarget(projectId: string): boolean | Promise<boolean> {
  if (savesEditsToProject(projectId)) return true
  return new Promise((resolve) => {
    let settled = false
    const finish = (ready: boolean): void => {
      if (settled) return
      settled = true
      activeWorkbenchProjectSaveTargetListeners.delete(listener)
      if (timer) clearTimeout(timer)
      resolve(ready)
    }
    const listener = (): void => {
      const target = activeWorkbenchProjectSaveTarget
      // A project cutover clears the owner before installing the replacement.
      // Resolve that waiter as stale instead of leaving a caller pending until
      // the timeout while another project owns the surface.
      if (!target || target.projectId !== projectId) {
        finish(false)
        return
      }
      if (!target.canPersist()) return
      finish(true)
    }
    activeWorkbenchProjectSaveTargetListeners.add(listener)
    const timer = setTimeout(() => finish(false), ACTIVE_PROJECT_SAVE_TARGET_WAIT_MS)
  })
}

export async function persistActiveWorkbenchProjectNow(reason?: 'close'): Promise<WorkbenchProjectRecordV1 | null> {
  const current = activeWorkbenchProjectSaveTarget
  const target = current?.canPersist() ? current : null
  // UI hydration may clear activeProject before the outgoing subscription is
  // disposed. Its captured writes still own a receipt and must finish on exit.
  const previous = [...projectSaveOwners].filter(([owner]) => owner !== target)
  if (previous.length) await Promise.all(previous.map(([, flush]) => flush()))
  if (!target) return null
  if (activeWorkbenchProjectSaveTarget === target && target.canPersist()) return target.persist(reason)
  return projectSaveOwners.get(target)?.() ?? null
}

/** OS shutdown drains every owner, including failed writes from outgoing projects. */
export async function flushPendingWorkbenchProjectSaves(): Promise<void> {
  const results = await Promise.allSettled([...projectSaveOwners.values()].map((flush) => flush('close')))
  const failed = results.find((result) => result.status === 'rejected')
  if (failed) throw (failed as PromiseRejectedResult).reason
}

export type WorkbenchProjectSaveBaseline = {
  savedRecord: WorkbenchProjectRecordV1
  workbenchRevision: number
  canvasRevision: number
}

export type WorkbenchProjectPersistenceOptions = {
  baseline?: WorkbenchProjectSaveBaseline
  projectId: string
  isHydrating: () => boolean
  canPersist: () => boolean
  saveProject: WorkbenchProjectSaveFn
  onSaved: (record: WorkbenchProjectRecordV1) => void
  onSaveError?: (error: unknown) => void
}

type QueuedWorkbenchProjectSave = {
  projectId: string
  payload: WorkbenchProjectPayload
  useLatestReceipt?: boolean
} & (
  | { viewportsOnly: true; previousRecord: WorkbenchProjectRecordV1 }
  | { viewportsOnly?: false; cursor: ReturnType<typeof captureCanvasEventCursor>; canvasNodes?: readonly unknown[] }
)

const PROJECT_SAVE_DEBOUNCE_MS = 700

function createProjectSaveQueue(input: {
  receipt: { savedRecord: WorkbenchProjectRecordV1 | null }
  saveProject: WorkbenchProjectSaveFn
  onSaved: (record: WorkbenchProjectRecordV1) => void
  onSaveError?: (error: unknown) => void
  isActive: () => boolean
}) {
  let running = false
  let pending: QueuedWorkbenchProjectSave | null = null
  let completion = Promise.resolve()
  let failed: QueuedWorkbenchProjectSave | undefined
  let failure: unknown
  const idleWaiters: Array<() => void> = []

  const notifyIdle = () => {
    if (running || pending) return
    const waiters = idleWaiters.splice(0)
    waiters.forEach((resolve) => resolve())
  }

  const write = async (next: QueuedWorkbenchProjectSave) => {
    if (next.viewportsOnly) {
      // 退出只补写视角。失败不能占用内容失败状态，否则 dispose 还会重试并阻止退出。
      try {
        return await input.saveProject(next.projectId, next.payload, { viewportsOnly: true, previousRecord: next.previousRecord })
      } catch (error: unknown) {
        logRendererWarn('project-viewport-save-failed', { projectId: next.projectId }, error)
        return null
      }
    }
    const cursor = next.cursor()
    if (typeof cursor === 'number') next.payload.generationCanvasLastSeq = cursor
    else if (!next.useLatestReceipt) next.payload.generationCanvasLastSeq = await cursor
    return next.useLatestReceipt || input.receipt.savedRecord
      ? input.saveProject(next.projectId, next.payload, { previousRecord: input.receipt.savedRecord })
      : input.saveProject(next.projectId, next.payload)
  }

  const drain = async (): Promise<void> => {
    if (running) return
    running = true
    try {
      while (pending) {
        const next = pending
        pending = null
        try {
          const saved = await write(next)
          if (saved === null) continue
          if (next.viewportsOnly) {
            // 视角落盘不代表编辑器已经吸收盘上的其他改动，也不能解除正文写入失败。
            const prior = input.receipt.savedRecord ?? next.previousRecord
            input.receipt.savedRecord = {
              ...prior,
              payload: { ...prior.payload, categoryViewports: { ...prior.payload.categoryViewports, ...next.payload.categoryViewports } },
            }
            continue
          }
          input.receipt.savedRecord = saved
          failed = undefined
          if (input.isActive()) input.onSaved(saved)
        } catch (error: unknown) {
          failed = next
          failure = error
          if (input.isActive()) input.onSaveError?.(error)
        }
      }
    } finally {
      running = false
      notifyIdle()
    }
  }

  return {
    hasPending(): boolean { return running || pending !== null },
    hasFailed(): boolean { return !!failed },
    rejectedDraft() {
      if (!failed || running || pending || failed.viewportsOnly) return
      const reason = projectSaveReason(failure) ?? projectSaveFailure(failure, 'save-project').kind
      return reason === 'binding-stale' ? failed.payload : undefined
    },
    enqueue(save: QueuedWorkbenchProjectSave): void {
      pending = save
      if (!running) completion = drain()
    },
    async flush(): Promise<WorkbenchProjectRecordV1 | null> {
      await completion
      if (failed) throw failure
      return input.receipt.savedRecord
    },
    cancelPending(): void {
      pending = null
      notifyIdle()
    },
    whenIdle(): Promise<void> {
      if (!running && !pending) return Promise.resolve()
      return new Promise((resolve) => idleWaiters.push(resolve))
    },
  }
}

export function subscribeWorkbenchProjectPersistence(options: WorkbenchProjectPersistenceOptions): () => Promise<void> {
  let disposed = false
  let saveScheduled = false
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let ownedSave: QueuedWorkbenchProjectSave | null = null
  const ownsRuntime = () => !options.isHydrating() && options.canPersist()
  const { baseline } = options
  const receipt = baseline ?? { savedRecord: null }
  const saveQueue = createProjectSaveQueue({
    receipt,
    saveProject: options.saveProject,
    onSaved: options.onSaved,
    onSaveError: options.onSaveError,
    isActive: () => !disposed && ownsRuntime(),
  })
  // 只更新仍属本项目、尚未发出的快照。切项目后的清理绝不从新项目取值。
  const withLatestView = (save: QueuedWorkbenchProjectSave) => {
    const live = !disposed && ownsRuntime() ? useWorkbenchStore.getState().categoryViewports : save.payload.categoryViewports
    const categoryViewports = persistableCategoryViewports(live ?? {}, receipt.savedRecord?.payload?.categoryViewports)
    return { ...save, payload: { ...save.payload, categoryViewports } }
  }
  const flushOwned = async (reason?: 'close'): Promise<WorkbenchProjectRecordV1 | null> => {
    let record: WorkbenchProjectRecordV1 | null
    // An edit can land while the write is awaited (saveIfReady re-arms saveScheduled): catch up until
    // nothing is owed, otherwise the newest edit would only have a debounce timer left.
    do {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
      if ((saveScheduled || saveQueue.hasFailed()) && ownedSave) {
        saveQueue.enqueue(withLatestView(ownedSave))
      }
      saveScheduled = false
      record = await saveQueue.flush()
      // 仅在退出时补记用户留下的视角。等待在途内容保存后再比较，避免覆盖新回执或多写一次。
      if (reason === 'close' && record && !saveScheduled && !disposed && ownsRuntime()) {
        const views = persistableCategoryViewports(useWorkbenchStore.getState().categoryViewports)
        const stored = record.payload.categoryViewports
        // 只发用户改过的分类，其他分类以写锁内读到的盘上版本为准。
        const changed = Object.entries(views).filter(([id, view]) => !equal(view, stored?.[id]))
        if (changed.length) {
          saveQueue.enqueue({
            projectId: options.projectId, viewportsOnly: true, previousRecord: record,
            payload: { ...record.payload, categoryViewports: Object.fromEntries(changed) },
          })
          record = await saveQueue.flush()
        }
      }
    } while (saveScheduled && !disposed)
    if (disposed) projectSaveOwners.delete(target)
    return record
  }
  const flushSave = async () => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    saveScheduled = false
    if (disposed || !ownedSave) return
    saveQueue.enqueue(withLatestView(ownedSave))
  }
  const flushPendingSave = () => {
    if (!saveScheduled || disposed || !ownedSave) return
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    saveScheduled = false
    // 页面卸载/重载（pagehide/beforeunload）统一经 saveQueue 排队发 IPC：
    // 无在途写时 drain() 在事件同步栈内直接调用 saveProject；有在途写时等前写落盘并取最新
    // receipt.savedRecord 接续下发，失败经 onSaveError 报出，避免双发竞态与吞错。
    saveQueue.enqueue({ ...withLatestView(ownedSave), useLatestReceipt: true })
  }
  const saveIfReady = () => {
    // The restored stores can receive edits while React is still opening the Agent lane.
    // The service invalidates this opening's canPersist before the next restore starts.
    if (disposed || !options.canPersist() || (!baseline && options.isHydrating())) return
    ownedSave = {
      projectId: options.projectId,
      payload: readCurrentWorkbenchProjectPayload(),
      cursor: captureCanvasEventCursor(options.projectId),
      canvasNodes: useGenerationCanvasStore.getState().nodes,
    }
    if (baseline) {
      baseline.workbenchRevision = useWorkbenchStore.getState().persistRevision
      baseline.canvasRevision = useGenerationCanvasStore.getState().persistRevision
    }
    saveScheduled = true
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => { void flushSave() }, PROJECT_SAVE_DEBOUNCE_MS)
  }
  const unsubscribeWorkbench = useWorkbenchStore.subscribe((state) => state.persistRevision, saveIfReady)
  const unsubscribeGeneration = useGenerationCanvasStore.subscribe((state) => state.persistRevision, saveIfReady)
  // Store listeners run inside set(), before the action emits its gesture. Pair that
  // gesture only with the document it describes, even if a later write is transient.
  const unsubscribeGesture = onAfterCanvasGesture((projectId) => {
    if (projectId !== options.projectId || !ownedSave || ownedSave.viewportsOnly || !options.canPersist()) return
    const { nodes, edges, groups } = useGenerationCanvasStore.getState()
    const snapshot = ownedSave.payload.generationCanvas
    if ((ownedSave.canvasNodes ?? snapshot.nodes) === nodes && snapshot.edges === edges && snapshot.groups === groups) {
      ownedSave.cursor = captureCanvasEventCursor(options.projectId)
    }
  })
  window.addEventListener('pagehide', flushPendingSave)
  window.addEventListener('beforeunload', flushPendingSave)
  const target: ActiveWorkbenchProjectSaveTarget = {
    projectId: options.projectId,
    canPersist: () => !disposed && ownsRuntime(),
    persist: flushOwned,
    rejectedDraft(reopened) {
      const prior = receipt.savedRecord
      if (!disposed || !prior || !sameProjectInstance(prior, reopened)
        || prior.nativeDirectoryInstance !== reopened.nativeDirectoryInstance
        || prior.revision === undefined || reopened.revision === undefined || reopened.revision <= prior.revision) return
      return saveQueue.rejectedDraft()
    },
  }
  if (baseline && (baseline.workbenchRevision !== useWorkbenchStore.getState().persistRevision
    || baseline.canvasRevision !== useGenerationCanvasStore.getState().persistRevision)) saveIfReady()
  projectSaveOwners.set(target, flushOwned)
  setActiveWorkbenchProjectSaveTarget(target)
  const dispose = async () => {
    // Cancel the debounce timer so it doesn't fire after disposal
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    window.removeEventListener('pagehide', flushPendingSave)
    window.removeEventListener('beforeunload', flushPendingSave)
    unsubscribeWorkbench()
    unsubscribeGeneration()
    unsubscribeGesture()
    // Global stores may already belong to the next project. Only drain snapshots
    // captured while this subscription owned the runtime; never sample on cleanup.
    const needsReceipt = saveScheduled || saveQueue.hasPending() || saveQueue.hasFailed()
    disposed = true
    try {
      const record = await flushOwned()
      if (needsReceipt && record && ownsRuntime()) options.onSaved(record)
      if (activeWorkbenchProjectSaveTarget === target) clearActiveWorkbenchProjectSaveTarget(options.projectId)
    } catch (error: unknown) {
      options.onSaveError?.(error)
      throw error
    }
  }
  let disposal: Promise<void> | null = null
  return () => {
    if (disposal) return disposal
    disposal = dispose()
    return disposal
  }
}
