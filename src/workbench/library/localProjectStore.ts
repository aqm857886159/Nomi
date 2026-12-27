import type { ProjectDeleteIntent } from '../../../electron/shared/projectDeleteIntent'
import type { ProjectBinding } from '../../../electron/shared/projectBinding'
import { ignoreExpectedError } from '../../../electron/shared/expectedError'
import React from 'react'
import useSWR, { type Cache, mutate, useSWRConfig } from 'swr'
import useSWRSubscription from 'swr/subscription'
import { getDesktopBridge } from '../../desktop/bridge'
import { persistNewProject, deleteLocalProject as deleteProjectRecord, listLocalProjects as listProjectRecords, openLocalProject, readLocalProjectAsync, renameLocalProject as renameProjectRecord, saveProjectRecord, type SaveProjectRecordOptions } from '../project/projectRepository'
import type {
  WorkbenchProjectPayload,
  WorkbenchProjectRecordV1 as LocalProjectRecord,
  WorkbenchProjectSummary as LocalProjectSummary,
} from '../project/projectRecordSchema'
import { deriveProjectCoverFromRaw } from '../project/projectCoverDerive'

const LOCAL_PROJECTS_SWR_KEY = 'nomi:local-projects:v1'

function toProjectSummary(record: LocalProjectRecord): LocalProjectSummary {
  // 封面从 record 内容现场派生（与 list 同语义、单一来源）：桌面 save 返回的 record 会被
  // manifest schema strip 掉缩略图字段，抄 record.thumbnail 会让保存后的卡片封面闪空；
  // 且视频兜底封面（coverVideoUrl）本就是 transient、只能派生拿到。
  const cover = deriveProjectCoverFromRaw(record)
  return {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
    savedAt: record.savedAt,
    thumbStyle: record.thumbStyle,
    ...(cover.imageUrls.length ? { thumbnail: cover.imageUrls[0], thumbnailUrls: cover.imageUrls } : {}),
    ...(cover.videoUrl ? { coverVideoUrl: cover.videoUrl } : {}),
    seedKey: record.seedKey,
    source: record.source,
    rootPath: record.rootPath,
    missing: record.missing,
  }
}

function sortProjectSummaries(items: LocalProjectSummary[]): LocalProjectSummary[] {
  return [...items].sort((left, right) => right.updatedAt - left.updatedAt)
}

/**
 * 改列表缓存的唯一写口。缓存是热的（页面已经读过一次）就**同步**改：SWR 里同一个 key 的并发修改
 * 只认最后一个，异步的改法会让紧挨着的两次发布（新建后立刻保存）互相覆盖、丢一条。
 * 缓存是冷的才去读一遍现有列表再改（异步，一次性，读完后缓存就热了）。
 */
function updateLocalProjectsCache(apply: (items: LocalProjectSummary[]) => LocalProjectSummary[]): void {
  void mutate<LocalProjectSummary[]>(
    LOCAL_PROJECTS_SWR_KEY,
    (current) => (Array.isArray(current) ? apply(current) : listProjectRecords().then(apply)),
    { revalidate: false },
  )
}

function publishLocalProjectRecord(record: LocalProjectRecord): void {
  const summary = toProjectSummary(record)
  updateLocalProjectsCache((items) => {
    const index = items.findIndex((project) => project.id === summary.id)
    if (index < 0) return sortProjectSummaries([summary, ...items])
    const next = [...items]
    next[index] = summary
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

// 所有读者共用同一份列表，只有真正发起读取时才替换当前请求标记。
const latestListRead = new WeakMap<Cache, symbol>()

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
  useSWRSubscription(LOCAL_PROJECTS_SWR_KEY, () =>
    getDesktopBridge()?.projects?.onChanged?.(refreshProjects) ?? (() => undefined))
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
  publishLocalProjectRecord(record)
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
  publishLocalProjectRecord(record)
  return record
}

/** 列表页「双击改名」：只改名（不动内容），存回后刷新列表卡片。空名/未变=no-op。 */
export async function renameLocalProject(projectId: string, name: string, expectedRootPath?: string): Promise<LocalProjectRecord | null> {
  const record = expectedRootPath === undefined ? await renameProjectRecord(projectId, name)
    : await renameProjectRecord(projectId, name, expectedRootPath)
  if (record) publishLocalProjectRecord(record)
  return record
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
