import { openLocalProject, renameLocalProject, saveLocalProject, type LocalProjectSummary } from '../library/localProjectStore'
import { backfillCanvasMediaDimensions, upgradeWorkbenchProjectMediaUrls, normalizeLegacyImageAssetKinds } from './projectMediaMigration'
import {
  clearActiveWorkbenchProjectSaveTarget,
  readCanvasRecoveryTail,
  replayCanvasRecoveryTail,
  restoreWorkbenchProjectPayload,
  subscribeWorkbenchProjectPersistence,
  type WorkbenchProjectSaveBaseline,
} from './workbenchProjectSession'
import type { WorkbenchProjectPayload, WorkbenchProjectRecordV1 } from './projectRecordSchema'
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
  /** 改名 + 把当前内存内容落盘。项目名只在这里（和项目库改名）写；自动保存绝不写名字。 */
  renameProjectAndPersist: (project: LocalProjectSummary, payload: WorkbenchProjectPayload) => Promise<WorkbenchProjectRecordV1>
  bindProjectPersistence: (input: {
    project: LocalProjectSummary
    isHydrating: () => boolean
    canPersist: () => boolean
    onSaved: (record: WorkbenchProjectRecordV1) => void
    onSaveError: (error: unknown) => void
  }) => () => Promise<void>
}

export function createWorkbenchProjectPersistenceService(deps: Dependencies): WorkbenchProjectPersistenceService {
  let baseline: (WorkbenchProjectSaveBaseline & { readonly expectedRootPath?: string }) | undefined

  const renameProjectAndPersist = async (project: LocalProjectSummary, payload: WorkbenchProjectPayload): Promise<WorkbenchProjectRecordV1> => {
    const owner = baseline
    const expectedRootPath = owner?.savedRecord.id === project.id ? owner.expectedRootPath : undefined
    if (expectedRootPath === undefined) await renameLocalProject(project.id, project.name)
    else await renameLocalProject(project.id, project.name, expectedRootPath)
    const localSaved = expectedRootPath === undefined ? await saveLocalProject(project.id, payload)
      : await saveLocalProject(project.id, payload, undefined, { expectedRootPath })
    if (owner?.savedRecord.id === localSaved.id) owner.savedRecord = localSaved
    if (deps.isActiveProject(localSaved.id)) {
      writeLastActiveProjectId(localSaved.id)
      deps.setActiveProject(localSaved)
    }
    return localSaved
  }

  const bindProjectPersistence = (input: {
    project: LocalProjectSummary
    isHydrating: () => boolean
    canPersist: () => boolean
    onSaved: (record: WorkbenchProjectRecordV1) => void
    onSaveError: (error: unknown) => void
  }): (() => Promise<void>) => {
    const opened = baseline?.savedRecord.id === input.project.id ? baseline : undefined
    return subscribeWorkbenchProjectPersistence({
      projectId: input.project.id,
      baseline: opened,
      isHydrating: input.isHydrating,
      canPersist: () => (!opened || baseline === opened) && input.canPersist(),
      saveProject: async (_projectId, payload, saveOptions) => {
        // 只写内容。名字不是自动保存的字段：input.project 是「打开那一刻」的快照，名字可能早被别的路径改过。
        const expectedRootPath = opened?.expectedRootPath
        const localSaved = await saveLocalProject(input.project.id, payload, undefined,
          expectedRootPath === undefined ? saveOptions : { ...saveOptions, expectedRootPath })
        if (input.canPersist()) writeLastActiveProjectId(localSaved.id)
        return localSaved
      },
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
    const tail = await measureProjectOpenStage('replay-events', () => readCanvasRecoveryTail(upgraded.id, upgraded.payload))
    // A turn begun while the reads were pending still targets the outgoing project.
    abandonHydratingProjectOwnership()
    guard.assertCurrent()
    measureProjectOpenStageSync('restore-store', () => {
      restoreWorkbenchProjectPayload(upgraded.payload, upgraded.id)
      replayCanvasRecoveryTail(upgraded.id, upgraded.payload, tail)
    })
    if (useGenerationCanvasStore.getState().nodes?.some((node) => node.meta?.interruptedImport === true)) {
      const { restoreInterruptedLocalImports } = await import('../generationCanvas/adapters/assetImportAdapter')
      guard.assertCurrent()
      await restoreInterruptedLocalImports(upgraded.id, () => guard.assertCurrent())
      guard.assertCurrent()
    }
    baseline = {
      savedRecord: project,
      expectedRootPath,
      workbenchRevision: useWorkbenchStore.getState().persistRevision,
      canvasRevision: useGenerationCanvasStore.getState().persistRevision,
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
    renameProjectAndPersist,
    bindProjectPersistence,
  }
}
