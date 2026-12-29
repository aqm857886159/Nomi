import type { ProjectDeleteIntent } from '../../../electron/shared/projectDeleteIntent'
import type { ProjectRenameCommand, ProjectRenameReceipt } from '../../../electron/shared/contracts/projectSave'
import type { ProjectBinding } from '../../../electron/shared/projectBinding'
import { ignoreExpectedError } from '../../../electron/shared/expectedError'
import React from 'react'
import useSWR, { type Cache, type ScopedMutator, SWRConfig, useSWRConfig } from 'swr'
import useSWRSubscription from 'swr/subscription'
import { applyRenameReceipt, sameProjectInstance } from '../project/projectRename'
import { normalizeSummary } from '../project/projectNormalize'
import { librarySyncInspect } from './projectSyncInspectStore'
import { logRendererWarn } from '../../desktop/rendererLog'
import { getDesktopBridge } from '../../desktop/bridge'
import { persistNewProject, deleteLocalProject as deleteProjectRecord, listLocalProjects as listProjectRecords, openLocalProject, readLocalProjectAsync, renameLocalProject as renameProjectRecord, saveProjectRecord, type SaveProjectRecordOptions } from '../project/projectRepository'
import type {
  WorkbenchProjectPayload,
  WorkbenchProjectRecordV1 as LocalProjectRecord,
  WorkbenchProjectSummary as LocalProjectSummary,
} from '../project/projectRecordSchema'
import { projectCardCover } from '../../../electron/shared/canvas/projectCoverDerive'

const LOCAL_PROJECTS_SWR_KEY = 'nomi:local-projects:v1'

function toProjectSummary(record: LocalProjectRecord): LocalProjectSummary {
  // 封面不抄 record 里的：保存返回的那份不带这几格，抄了卡片会闪空。
  return {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
    savedAt: record.savedAt,
    thumbStyle: record.thumbStyle,
    ...projectCardCover(record),
    seedKey: record.seedKey,
    source: record.source,
    rootPath: normalizeSummary(record)?.rootPath,
    immutableProjectUuid: record.immutableProjectUuid,
    projectGeneration: record.projectGeneration,
    nativeDirectoryInstance: record.nativeDirectoryInstance,
    autoName: record.autoName,
    draft: record.draft,
    unreadableReason: record.unreadableReason,
    missing: record.missing,
  }
}

function sortProjectSummaries(items: LocalProjectSummary[]): LocalProjectSummary[] {
  return [...items].sort((left, right) => right.updatedAt - left.updatedAt)
}

// 与 onChanged 同寿命，每个 SWR provider 只登记一次。没有读者时仍支持默认缓存。
const readers = new Map<Cache, ScopedMutator>()
const latestListRead = new WeakMap<Cache, symbol>()

function cachedProjects(cache: Cache): LocalProjectSummary[] | undefined {
  const data: unknown = cache.get(LOCAL_PROJECTS_SWR_KEY)?.data
  return Array.isArray(data) ? data : undefined
}

// 没有挂载读者时，单传 key 不会触发 fetcher。只接纳最后一次权威列表，绝不再套旧回执。
async function refreshDetached(cache: Cache, mutate: ScopedMutator): Promise<void> {
  const token = Symbol()
  latestListRead.set(cache, token)
  try {
    const rows = await listProjectRecords()
    if (latestListRead.get(cache) === token) await mutate(LOCAL_PROJECTS_SWR_KEY, rows, { revalidate: false })
  } catch (error) {
    if (latestListRead.get(cache) === token) logRendererWarn('project-list-refresh-failed', { code: toLoadError(error)?.message })
  } finally {
    if (latestListRead.get(cache) === token) latestListRead.delete(cache)
  }
}

// 返回原数组表示过期回执，连 mutate 都不能调（会清 error、作废正在读的新列表）。
// 返回 undefined 表示证据不够，交给真正的列表读取。热缓存保持同步发布，避免连发吞掉上一笔。
function updateLocalProjectsCache(apply: (items: LocalProjectSummary[]) => LocalProjectSummary[] | undefined): void {
  const { cache, mutate } = SWRConfig.defaultValue
  const providers = readers.size ? readers : new Map<Cache, ScopedMutator>([[cache, mutate]])
  for (const [provider, write] of providers) {
    const items = cachedProjects(provider)
    const next = items && apply(items)
    if (items && next === items) continue
    const interrupted = latestListRead.delete(provider)
    const canPublish = next && !provider.get(LOCAL_PROJECTS_SWR_KEY)?.error
    if (canPublish) {
      void write(LOCAL_PROJECTS_SWR_KEY, next, { revalidate: false })
      if (!interrupted) continue
    }
    // 同时到达的列表可能还有别的项目变化。保留同步发布，再重读一次，不接纳写前的请求。
    if (readers.has(provider)) void write(LOCAL_PROJECTS_SWR_KEY)
    else void refreshDetached(provider, write)
  }
}

function publishLocalProjectRecord(record: LocalProjectRecord, created = false): void {
  const summary = toProjectSummary(record)
  updateLocalProjectsCache((items) => {
    const index = items.findIndex((project) => project.id === summary.id)
    const card = items[index]
    if (!card) return created ? sortProjectSummaries([summary, ...items]) : items
    if (summary.revision !== undefined && card.revision !== undefined && summary.revision < card.revision) return items
    if (!sameProjectInstance(summary, card) || card.missing || card.unreadableReason ||
        card.revision === undefined || summary.revision !== card.revision + 1) {
      librarySyncInspect.invalidate(card)
      return undefined
    }
    const next = [...items]
    next[index] = { ...summary, source: summary.source ?? card.source }
    return sortProjectSummaries(next)
  })
}

function publishRename(target: LocalProjectSummary, receipt?: ProjectRenameReceipt): void {
  updateLocalProjectsCache((items) => {
    const index = items.findIndex(({ id }) => id === target.id)
    const card = items[index]
    if (!card) return items
    if (receipt && card.revision !== undefined && card.revision > receipt.revision) return items
    if (!sameProjectInstance(target, card)) {
      // 不能把旧目标的成功或失败套在别的实例上。绑定不明导致的拒绝仍可刷新列表。
      return receipt || card.rootPath !== target.rootPath ? items : undefined
    }
    // 只涨了正文版仍可能是改名已提交但答复掉了，需读盘。已经显示别人改的新名则不干预。
    if (!receipt && card.revision !== undefined && target.revision !== undefined &&
        card.revision > target.revision && card.name !== target.name) return items
    // 回执只含名称和时间。跨过一版可能漏掉投图，必须重读整张摘要才能确认当前封面。
    const updated = receipt && !receipt.registrationPending && card.revision === receipt.parentRevision
      ? applyRenameReceipt(card, receipt) : null
    if (!updated) {
      librarySyncInspect.invalidate(card)
      return undefined
    }
    const next = [...items]
    next[index] = updated
    return sortProjectSummaries(next)
  })
}

function unpublishLocalProject(projectId: string): void {
  updateLocalProjectsCache((items) => items.filter((project) => project.id !== projectId))
}

export type UseLocalProjectsResult = {
  projects: LocalProjectSummary[]
  /** 读取失败时可能保留上次列表，也可能返回空数组。调用方必须先看错误，避免把失败展示成首启空库。 */
  projectsError: Error | null
  /** 首屏读取中（缓存里还没有数据）。 */
  projectsLoading: boolean
  /** 重读列表（走 SWR revalidate，所以失败会落进 projectsError 而不是抛到调用栈上）。 */
  refreshProjects: () => void
}

function toLoadError(error: unknown): Error | null {
  if (!error) return null
  // 技术详情不展示系统路径或损坏的 JSON；系统错误码仅供诊断，不能据此授权找回。
  const code = error instanceof Error ? error.message.match(/\b(EACCES|EPERM|EIO|EBUSY|ENOENT|EISDIR|ENOSPC)\b/)?.[1] : undefined
  return new Error(code ?? '')
}

async function readProjectList(cache: Cache): Promise<LocalProjectSummary[] | undefined> {
  const request = Symbol()
  latestListRead.set(cache, request)
  try {
    return await listProjectRecords()
  } catch (error) {
    if (latestListRead.get(cache) === request) throw error
    // SWR 2.5 会丢弃过期的成功回执，却仍会写入过期的错误并触发重试。
    ignoreExpectedError('superseded-project-list-read', error)
    return undefined
  } finally {
    if (latestListRead.get(cache) === request) latestListRead.delete(cache)
  }
}

export function useLocalProjects(): UseLocalProjectsResult {
  const { cache, mutate: revalidate } = useSWRConfig()
  const refreshProjects = React.useCallback(() => {
    // 不再 `mutate(listProjectRecords(), { revalidate: false })`：那条路在 SWR 之外同步调 fetcher，
    // 抛出来的错谁也接不住（重试按钮会直接炸），且成功也不会清掉上一次的 error。
    // 只传 key 的 mutate() = 删掉 dedupe 标记后重跑 fetcher，成功清 error、失败落 error。
    void revalidate(LOCAL_PROJECTS_SWR_KEY).catch((error) => {
      // 失败已由 SWR 记进 error 状态并渲染成错误态；这里只是不让 unhandled rejection 冒出去。
      ignoreExpectedError('swr-project-list-error-already-captured', error)
    })
  }, [revalidate])
  // 顶栏、外壳和项目页共一个订阅。先挂接再拉首屏，最后一个读者卸载时由 SWR 解绑。
  useSWRSubscription(LOCAL_PROJECTS_SWR_KEY, () => {
    readers.set(cache, revalidate)
    const dispose = getDesktopBridge()?.projects?.onChanged?.((change) => {
      const card = change && cachedProjects(cache)?.find(({ id }) => id === change.id)
      if (change && card) {
        if (card.revision !== undefined && card.revision > change.revision) return
        if (card.revision === undefined || card.revision === change.revision) librarySyncInspect.invalidate(card)
      }
      refreshProjects()
    })
    return () => {
      readers.delete(cache)
      dispose?.()
    }
  })
  const { data, error, isLoading } = useSWR<LocalProjectSummary[] | undefined>(
    LOCAL_PROJECTS_SWR_KEY,
    () => readProjectList(cache),
    {
      // 空缓存订阅后立即首读。占位数组只在返回时补，传给 SWR 会把首读推迟到下一帧。
      revalidateOnMount: true,
      revalidateIfStale: false,
      // 从 Claude Code/外部 MCP 切回 Nomi 聚焦时重读列表——外部新建的项目立刻出现（治「看不到新建项目」）。
      revalidateOnFocus: true,
      revalidateOnReconnect: false,
    },
  )
  return {
    projects: data ?? [],
    projectsError: toLoadError(error),
    projectsLoading: isLoading,
    refreshProjects,
  }
}

export async function createLocalProject(name?: string, templateId?: string, options: { rootPath?: string; seedKey?: string } = {}): Promise<LocalProjectRecord> {
  const record = await persistNewProject(name, templateId, options)
  publishLocalProjectRecord(record, true)
  return record
}

export { openLocalProject, readLocalProjectAsync }

export async function saveLocalProject(
  projectId: string,
  state: WorkbenchProjectPayload,
  expectedBinding?: ProjectBinding,
  options?: SaveProjectRecordOptions,
): Promise<LocalProjectRecord> {
  const record = await saveProjectRecord(projectId, state, expectedBinding, options)
  if (!options?.viewportsOnly) publishLocalProjectRecord(record)
  return record
}

/** 两个入口都提交编辑起点，绝不从缓存补领身份或回写整份正文。 */
export async function renameLocalProject(
  target: LocalProjectSummary,
  nextName: string,
  undoOf?: ProjectRenameCommand['undoOf'],
): Promise<ProjectRenameReceipt | null> {
  let receipt: ProjectRenameReceipt | null
  try {
    receipt = await renameProjectRecord(target, nextName, undoOf)
  } catch (error) {
    publishRename(target)
    throw error
  }
  if (receipt) publishRename(target, receipt)
  return receipt
}

/** 删除并从列表缓存摘掉；把主进程说的 `deleted`（文件夹真进了回收站才是 true）原样带回给调用方。 */
export async function deleteLocalProject(projectId: string, intent: ProjectDeleteIntent): Promise<{ id: string; deleted: boolean }> {
  const result = await deleteProjectRecord(projectId, intent)
  unpublishLocalProject(projectId)
  return result
}

export type {
  LocalProjectRecord,
  LocalProjectSummary,
}
