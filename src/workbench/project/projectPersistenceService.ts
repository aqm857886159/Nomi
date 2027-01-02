import { openLocalProject, renameLocalProject, saveLocalProject, type LocalProjectSummary } from '../library/localProjectStore'
import { backfillCanvasMediaDimensions, upgradeWorkbenchProjectMediaUrls, normalizeLegacyImageAssetKinds } from './projectMediaMigration'
import {
  clearActiveWorkbenchProjectSaveTarget,
  readCanvasRecoveryTail,
  replayCanvasRecoveryTail,
  releaseRecoveredProjectWrites,
  restoreWorkbenchProjectPayload,
  takeUnsavedDraft,
  subscribeWorkbenchProjectPersistence,
  type WorkbenchProjectSaveBaseline,
} from './workbenchProjectSession'
import { assertProjectAgentBinding, type ProjectBinding } from '../../../electron/shared/projectBinding'
import type { ProjectRenameCommand, ProjectRenameReceipt } from '../../../electron/shared/contracts/projectSave'
import { IpcResultError } from '../../../electron/shared/contracts/ipcResult'
import { applyRenameReceipt, openedProjectBinding, sameProjectInstance } from './projectRename'
import type { WorkbenchProjectRecordV1 } from './projectRecordSchema'
import { retireStoryboardTableViews } from './storyboardTableRetirement'
import { migrateProjectRecord, type CategoryMigrationDiagnostic } from './projectCategoryMigration'
import { migrateProjectV51ToV60 } from './projectV51ToV60Migration'
import { backfillShotIndexes } from '../generationCanvas/model/shotNumbering'
import { backfillNodeResultVersionNumbers } from '../generationCanvas/model/nodeResultLifecycle'
import { useShotVerifyStore } from '../generationCanvas/agent/shotVerifyStore'
import type { ProjectHydrationGuard, ProjectOpening } from './projectCanvasReadSurface'
import { measureProjectOpenStage, measureProjectOpenStageSync } from './projectOpenTimeline'
import { sweepPersistedAssetDeletions } from '../assets/pendingAssetDeletions'
import { logRendererError } from '../../desktop/rendererLog'
import { announceQuarantine } from './projectQuarantineAnnounce'
import { announceLostText } from './lostTextNotice'
import { hasUnknownAddress } from '../../../electron/shared/canvas/canvasLogDamage'
import { startKeepingVersions, stopKeepingVersions } from '../timeline/versions/timelineVersionKeeper'
import { timelineVersionsListed } from '../timeline/versions/timelineVersionStore'
import { useWorkbenchStore } from '../workbenchStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'

function isGuardCurrent(guard: ProjectHydrationGuard): boolean {
  try {
    guard.assertCurrent()
    return true
  } catch {
    return false
  }
}

const categoryMigrationDiagnostics = new WeakMap<object, CategoryMigrationDiagnostic>()
/** 这次打开移除了几张已退役的分镜表节点（要给用户一句可见提示）。 */
const retiredTableCounts = new WeakMap<object, number>()

function abandonHydratingProjectOwnership(): void {
  // 换上来的是另一条片子，不能当成创作者剪出来的一版。
  stopKeepingVersions()
  // Hydration replaces the whole project snapshot. Invalidate review work here,
  // not when the persistence subscription merely rebinds after an ordinary save.
  useShotVerifyStore.getState().activateProject(null)
}

/** 这次打开移除了几张分镜表节点；取走即清（只认这一轮 hydration 的 guard）。 */
export function consumeRetiredStoryboardTableCount(guard: ProjectHydrationGuard): number {
  const value = retiredTableCounts.get(guard) ?? 0
  retiredTableCounts.delete(guard)
  return value
}

/** Returns + clears only the diagnostic owned by this exact hydration epoch. */
export function consumeCategoryMigrationDiagnostic(guard: ProjectHydrationGuard): CategoryMigrationDiagnostic | null {
  const value = categoryMigrationDiagnostics.get(guard) ?? null
  categoryMigrationDiagnostics.delete(guard)
  return value
}

const LAST_ACTIVE_PROJECT_KEY = 'nomi-workbench-last-active-project-v1'

type Dependencies = {
  setActiveProject: (project: LocalProjectSummary | null) => void
  isActiveProject: (projectId: string) => boolean
}


function writeLastActiveProjectId(projectId: string): void {
  if (typeof window === 'undefined') return
  const id = projectId.trim()
  if (!id) return
  window.localStorage.setItem(LAST_ACTIVE_PROJECT_KEY, id)
}

export type WorkbenchProjectPersistenceService = {
  hydrateProject: (projectId: string, guard: ProjectOpening) => Promise<WorkbenchProjectRecordV1 | null>
  adoptCommittedBinding: (hydrated: LocalProjectSummary, binding: ProjectBinding) => LocalProjectSummary
  /** 改名没有正文写权限。撤销也只提交一个改名意图。 */
  renameInSession: (project: LocalProjectSummary, nextName: string, undoOf?: ProjectRenameCommand['undoOf']) => Promise<ProjectRenameReceipt | null>
  bindProjectPersistence: (input: {
    project: LocalProjectSummary
    isHydrating: () => boolean
    canPersist: () => boolean
    onSaved: (record: WorkbenchProjectRecordV1) => void
    onSaveError: (error: unknown) => void
  }) => () => Promise<void>
}

type Opening = WorkbenchProjectSaveBaseline & {
  readonly expectedRootPath?: string
  pending?: Promise<unknown>
}

// 同一次打开中，让改名和正文依次接收彼此的回执。空闲时同步发出，保留 pagehide 的最后一次 IPC。
function writeInOpening<T>(owner: Opening | undefined, write: () => Promise<T>): Promise<T> {
  if (!owner) return write()
  const pending = owner.pending ? owner.pending.then(write, write) : write()
  owner.pending = pending
  return pending.finally(() => {
    if (owner.pending === pending) owner.pending = undefined
  })
}

export function createWorkbenchProjectPersistenceService(deps: Dependencies): WorkbenchProjectPersistenceService {
  let baseline: Opening | undefined

  // 老项目在这次打开提交时才获得 UUID。标题与写队列必须同时改用主进程核过的同一份身份。
  const adoptCommittedBinding: WorkbenchProjectPersistenceService['adoptCommittedBinding'] = (hydrated, binding) => {
    assertProjectAgentBinding(binding)
    const record = baseline?.savedRecord
    if (!baseline || !record || binding.projectId !== hydrated.id || !sameProjectInstance(record, hydrated)) {
      throw new IpcResultError('project_binding_stale', { kind: 'binding-stale' })
    }
    const { immutableProjectUuid, projectGeneration } = binding
    const identity = { immutableProjectUuid, projectGeneration }
    if (record.immutableProjectUuid) {
      if (sameProjectInstance(record, { ...hydrated, ...identity })) return hydrated
      throw new IpcResultError('project_binding_stale', { kind: 'binding-stale' })
    }
    baseline.savedRecord = { ...record, ...identity }
    return { ...hydrated, ...identity }
  }

  const renameInSession: WorkbenchProjectPersistenceService['renameInSession'] = (target, nextName, undoOf) => {
    const owner = baseline && sameProjectInstance(baseline.savedRecord, target) ? baseline : undefined
    return writeInOpening(owner, async () => {
      if (owner && (owner !== baseline || !deps.isActiveProject(target.id))) return null
      const receipt = await renameLocalProject(target, nextName, undoOf)
      // r1 编辑 → 后台交图 r2 → 改名 r3：显示可以跟到 r3，旧稿仍只基于 r1。
      if (owner && receipt && !receipt.registrationPending && owner.savedRecord.revision === receipt.parentRevision) {
        const summary = applyRenameReceipt(owner.savedRecord, receipt)
        if (summary) owner.savedRecord = { ...owner.savedRecord, ...summary }
      }
      return receipt
    })
  }

  const bindProjectPersistence = (input: {
    project: LocalProjectSummary
    isHydrating: () => boolean
    canPersist: () => boolean
    onSaved: (record: WorkbenchProjectRecordV1) => void
    onSaveError: (error: unknown) => void
  }): (() => Promise<void>) => {
    const opened = baseline
    // 摘要没有上一次正文，不能接管当前编辑器，也不能拿待存内容充当旧稿。
    if (!opened || opened.savedRecord.id !== input.project.id) {
      input.onSaveError(new IpcResultError('project_binding_stale', { kind: 'binding-stale' }))
      return () => Promise.resolve()
    }
    return subscribeWorkbenchProjectPersistence({
      projectId: input.project.id,
      baseline: opened,
      isHydrating: input.isHydrating,
      canPersist: () => baseline === opened && input.canPersist(),
      saveProject: (_projectId, payload, saveOptions) => writeInOpening(opened, async () => {
        const expectedRootPath = opened.expectedRootPath ?? input.project.rootPath
        const options = saveOptions?.viewportsOnly ? saveOptions : { previousRecord: opened.savedRecord }
        const binding = saveOptions?.viewportsOnly ? undefined : openedProjectBinding(opened.savedRecord)
        const localSaved = await saveLocalProject(input.project.id, payload, binding, {
          ...options, ...(expectedRootPath === undefined ? {} : { expectedRootPath }),
        })
        if (!saveOptions?.viewportsOnly) {
          // 保存返回的清单不一定带本机目录身份，必须沿用本轮实际打开的目录。
          const { rootPath, nativeDirectoryInstance } = opened.savedRecord
          opened.savedRecord = { ...localSaved, rootPath, nativeDirectoryInstance }
        }
        if (input.canPersist()) writeLastActiveProjectId(localSaved.id)
        return saveOptions?.viewportsOnly ? localSaved : opened.savedRecord
      }),
      onSaved: (record) => {
        input.onSaved(record)
        announceQuarantine(record.id) // 这次保存另存了被隔离的项 → 提醒一次
      },
      onSaveError: input.onSaveError,
    })
  }

  const hydrateProject = async (
    projectId: string,
    guard: ProjectOpening,
  ): Promise<WorkbenchProjectRecordV1 | null> => {
    baseline = undefined
    abandonHydratingProjectOwnership()
    clearActiveWorkbenchProjectSaveTarget()
    guard.assertCurrent()
    let expectedRootPath: string | undefined
    const project = await measureProjectOpenStage('read-project', () =>
      openLocalProject(projectId, guard, root => { expectedRootPath = root }))
    guard.assertCurrent()
    if (!project) return null
    const { diagnostic, mediaDimensionsUpgraded, retiredTables } = await measureProjectOpenStage('migrate', async () => {
      const mediaUpgraded = await upgradeWorkbenchProjectMediaUrls(project)
      guard.assertCurrent()
      const { record: catUpgraded, diagnostic } = migrateProjectRecord(mediaUpgraded)
      const { record: v60Upgraded0 } = migrateProjectV51ToV60(catUpgraded)
      const { record: v60Upgraded, retired: retiredTables } = retireStoryboardTableViews(v60Upgraded0)
      // A1.5：历史导入/切图/裁剪/截图的 image 节点改判为 asset（素材卡）。
      const assetUpgraded = normalizeLegacyImageAssetKinds(v60Upgraded)
      const mediaDimensionsUpgraded = await backfillCanvasMediaDimensions(assetUpgraded)
      return { diagnostic, mediaDimensionsUpgraded, retiredTables }
    })
    // 镜头编号存储身份化（审计 A2）：存量项目缺 shotIndex 的镜头节点按
    // (y, x, id) 确定性回填一次；此后编号不再随布局/添加节点漂移。
    const shotBackfill = backfillShotIndexes(mediaDimensionsUpgraded.payload.generationCanvas.nodes)
    // 「第 N 版」同理：旧项目的版本没有号，按持久顺序（最早 = 1）在内存补齐，之后号跟着版本走。
    const versionBackfill = backfillNodeResultVersionNumbers(shotBackfill.nodes)
    const upgraded = shotBackfill.changed || versionBackfill.changed
      ? {
          ...mediaDimensionsUpgraded,
          payload: {
            ...mediaDimensionsUpgraded.payload,
            generationCanvas: {
              ...mediaDimensionsUpgraded.payload.generationCanvas,
              nodes: versionBackfill.nodes,
            },
          },
        }
      : mediaDimensionsUpgraded
    if (!diagnostic.alreadyMigrated && (diagnostic.migratedNodes > 0 || diagnostic.removedNodes > 0 || diagnostic.categoriesSeeded)) {
      categoryMigrationDiagnostics.set(guard, diagnostic)
    }
    if (retiredTables > 0) retiredTableCounts.set(guard, retiredTables)
    // S5-b-1:上次离开时没存进项目文件的那几笔(强退恢复)。先读好,下面换画布时同一拍接上。
    // 上次没存上就离开的那份还在内存里：给人看它，不看盘上的旧内容。
    const carried = takeUnsavedDraft(project)
    const content = carried?.payload ?? upgraded.payload
    const tail = await measureProjectOpenStage('replay-events', () => readCanvasRecoveryTail(upgraded.id, carried?.payload ?? project.payload))
    // A turn begun while the reads were pending still targets the outgoing project.
    abandonHydratingProjectOwnership()
    guard.assertCurrent()
    measureProjectOpenStageSync('restore-store', () => {
      restoreWorkbenchProjectPayload(content, upgraded.id)
      replayCanvasRecoveryTail(upgraded.id, content, tail)
      releaseRecoveredProjectWrites(project, tail)
    })
    if (useGenerationCanvasStore.getState().nodes?.some((node) => node.meta?.interruptedImport === true)) {
      const { restoreInterruptedLocalImports } = await import('../generationCanvas/adapters/assetImportAdapter')
      guard.assertCurrent()
      await restoreInterruptedLocalImports(upgraded.id, () => guard.assertCurrent(), undefined, tail.length ? undefined : project.payload)
      guard.assertCurrent()
    }
    baseline = {
      savedRecord: carried?.savedRecord ?? project,
      expectedRootPath,
      // -1：接手的那份还没进盘，订阅一装好就去存它。
      workbenchRevision: carried ? -1 : useWorkbenchStore.getState().persistRevision,
      canvasRevision: useGenerationCanvasStore.getState().persistRevision,
      takenOver: carried?.takenOver,
    }
    writeLastActiveProjectId(upgraded.id)
    guard.assertCurrent()
    startKeepingVersions(upgraded.id, project.savedAt ?? project.updatedAt)
    // 上次删掉的版本、App 直接退出没来得及删的文件：现在撤销日志是空的，没有哪一步能退回去了。
    // 不挡打开（清扫在后台走），判定读的是刚载入、含事件尾巴的整份项目内容（读不全就全部保留）。
    // 画布上还有没补回来的坏地址 = 说不准哪个文件还在用，这次不清扫（0.30.0 起跟着 canvasLogDamage 一起删）。
    if (upgraded.payload.pendingAssetDeletions?.length && !hasUnknownAddress(useGenerationCanvasStore.getState().nodes)) {
      // 等历史版本读完：没读完时一律当「有人用」，这几笔就白扫了。
      void timelineVersionsListed().then(() => isGuardCurrent(guard) ? sweepPersistedAssetDeletions(upgraded.id, upgraded.payload.pendingAssetDeletions, () => {
        // 还是这个项目开着才存（清扫期间换了项目就不碰下一个项目的盘；那一笔下次打开再扫）。
        if (isGuardCurrent(guard)) useGenerationCanvasStore.getState().commitPersistedChange()
      }) : undefined)
        .catch((error: unknown) => logRendererError('pending-asset-deletion-sweep-failed', error))
    }
    announceQuarantine(upgraded.id) // 打开时有项被隔离（读盘逐项判出来的）→ 提醒一次
    announceLostText(upgraded.id)
    return upgraded
  }

  return {
    hydrateProject,
    adoptCommittedBinding,
    renameInSession,
    bindProjectPersistence,
  }
}
