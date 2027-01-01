import { withSavedViewports } from '../../../electron/shared/canvas/canvasViewports'
import type { ProjectRenameCommand, ProjectRenameReceipt } from '../../../electron/shared/contracts/projectSave'
import { ProjectNameConflictError } from '../../../electron/shared/contracts/projectSaveFailure'
import { openedProjectBinding, renameCommand, renamePreview } from './projectRename'
import { unwrapIpcResult } from '../../../electron/shared/contracts/ipcResult'
import { ProjectBindingValidationError, sameProjectAgentBinding, type ProjectBinding } from '../../../electron/shared/projectBinding'
import type { ProjectDeleteIntent } from '../../../electron/shared/projectDeleteIntent'
import {
  workbenchProjectRecordSchema,
  type WorkbenchProjectPayload,
  type WorkbenchProjectRecordV1,
  type WorkbenchProjectSummary,
} from './projectRecordSchema'
import { assertWorkbenchProjectMediaUrlsPersistable } from './projectMediaMigration'
import { getDesktopBridge } from '../../desktop/bridge'
import { buildTemplateCategories, getProjectTemplate } from '../library/projectTemplates'
import { availableProjectName, projectNameAfterSave } from '../../../electron/shared/projectNaming'
import { createDefaultWorkbenchDocument } from '../workbenchTypes'
import { createEmptyStoryboardPlan } from '../generationCanvas/agent/storyboardPlan'
import { DEFAULT_TIMELINE_PROFILE } from '../timeline/timelineMath'
import {
  PROJECT_BACKUP_PREFIX,
  PROJECT_INDEX_KEY,
  PROJECT_RECORD_PREFIX,
  projectBackupIndexKey,
  projectBackupKey,
  projectRecordKey,
  projectRevisionBackupKey,
  readJson,
  readStorageKeys,
  removeStorageKey,
  writeJson,
} from './projectStorage'
import { writeQuarantineSidecar, type QuarantineFile } from './projectQuarantineSidecar'
import { logRendererWarn } from '../../desktop/rendererLog'
import type { ProjectOpening } from './projectCanvasReadSurface'
import { SurfacePortWireError } from '../../../electron/shared/surfacePortBinding'
import { readBackupIndex, rememberProjectBackup } from './projectBackup'
import {
  createProjectRecord,
  keepOriginalOfRecord,
  normalizeCategoryViewports,
  normalizePayloadWithQuarantine,
  quarantineOfRecord,
  rememberQuarantine,
  normalizeRecord,
  type KeepOriginal,
  type QuarantinedItem,
  normalizeSummary,
  seedDocFromMarkdown,
} from './projectNormalize'
import { deriveProjectCoverFromRaw, projectCardCover, type ProjectCover } from '../../../electron/shared/canvas/projectCoverDerive'
import i18n, { getAppLocale } from '../../i18n'
import { invalidateAllProjectAssets } from '../assets/useAllProjectAssets'

// 重导出：实现已拆到 projectStorage（localStorage 原语 + 配额错误），
// 但 projectRepository 对外公共导出面保持不变。


function createProjectId(): string {
  return `project-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * 新建项目的默认名。
 *
 * 为什么要**查一次现有项目**（2026-09-17，W-10）：名字只精确到分钟，同一分钟内建第二个
 * 就和第一个逐字相同。而项目卡上另外两格——缩略图（新项目都是同一张灰色占位）和状态行
 * （都是「刚刚 · 已就绪」）——**本来就该一样**，它们没有身份可言。于是名字是卡片上
 * 唯一能承载身份的那一格，它撞了就等于用户没有任何办法分辨哪个是哪个。
 *
 * 不改成「精确到秒」：秒对用户没有信息（他不会用秒去认项目），只是让每一张卡都变长。
 * 撞了才加序号，没撞就还是原来那个干净的名字——代价只落在真的撞了的那一次上。
 */
export function formatDefaultProjectName(existing: readonly WorkbenchProjectSummary[]): string {
  const time = new Date().toLocaleString(getAppLocale(), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
  const base = i18n.t('runtime.project.untitledWithTime', { time })
  return availableProjectName(base, existing.map(item => item.name), ordinal => i18n.t('runtime.project.untitledWithTimeOrdinal', { time, ordinal }))
}

function readIndex(): WorkbenchProjectSummary[] {
  const raw = readJson(PROJECT_INDEX_KEY)
  if (!Array.isArray(raw)) return []
  return raw
    .flatMap((item): WorkbenchProjectSummary[] => {
      const summary = normalizeSummary(item)
      return summary ? [summary] : []
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

function readRecordSummaries(): WorkbenchProjectSummary[] {
  return readStorageKeys()
    .filter((key) => key.startsWith(PROJECT_RECORD_PREFIX))
    .flatMap((key): WorkbenchProjectSummary[] => {
      const raw = readJson(key)
      const summary = normalizeSummary(raw)
      return summary ? [summary] : []
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

function readMergedProjectSummaries(): WorkbenchProjectSummary[] {
  const byId = new Map<string, WorkbenchProjectSummary>()
  for (const summary of readRecordSummaries()) byId.set(summary.id, summary)
  for (const summary of readIndex()) {
    const stored = byId.get(summary.id)
    if (!stored || (summary.revision ?? 0) >= (stored.revision ?? 0)) byId.set(summary.id, summary)
  }
  return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt)
}

function writeIndex(items: readonly WorkbenchProjectSummary[]): void {
  writeJson(PROJECT_INDEX_KEY, items)
}

/**
 * 项目列表摘要的唯一读面（异步）。桌面端走主进程的异步摘要读口，渲染层不再 sendSync 干等主进程扫完全库。
 * 浏览器预览（无桌面桥）读 localStorage，同样以 Promise 返回，调用方只有一种写法。
 */
export async function listLocalProjects(): Promise<WorkbenchProjectSummary[]> {
  const desktop = getDesktopBridge()
  if (desktop) {
    return ((await desktop.projects.listAsync()) as WorkbenchProjectSummary[]).sort((a, b) => b.updatedAt - a.updatedAt)
  }
  // 封面永远从 record 内容现场派生（与桌面 main list 同语义）；持久化 summary 里的缩略图
  // 字段只在 record 读不出来时兜底——避免陈旧封面 URL（尤其视频 url 混进 <img>）钉死在列表里。
  return readMergedProjectSummaries().map((summary) => {
    try {
      const raw = readJson(projectRecordKey(summary.id))
      if (raw) {
        const { thumbnail: _t, thumbnailUrls: _ts, ...rest } = summary
        return { ...rest, ...projectCardCover(raw) }
      }
    } catch {
      // ignore
    }
    return summary
  })
}

export async function persistNewProject(
  name?: string,
  templateId?: string,
  options: { rootPath?: string; seedKey?: string } = {},
): Promise<WorkbenchProjectRecordV1> {
  const now = Date.now()
  const template = getProjectTemplate(templateId || null)
  // 草稿态：用户手动「新建空白」（无 seedKey 播种、无 rootPath 外部绑定）。列表照常返回它；零编辑空壳的整理并进「离开只写欠着的」那条线（2026-10-22）。
  // example（seedKey）/打开文件夹（rootPath）不打标记，永不被回收。
  const desktop = getDesktopBridge()
  const explicitName = typeof name === 'string' ? name.trim() : ''
  const isDraft = !options.seedKey?.trim() && !options.rootPath?.trim()
  const projects = desktop ? [] : readMergedProjectSummaries()
  const summary: WorkbenchProjectSummary = {
    id: createProjectId(),
    name: explicitName || formatDefaultProjectName(projects),
    ...(isDraft && !explicitName ? { autoName: true } : {}),
    createdAt: now,
    updatedAt: now,
    revision: 0,
    savedAt: now,
    ...(options.seedKey?.trim() ? { seedKey: options.seedKey.trim() } : {}),
    ...(isDraft ? { draft: true } : {}),
  }
  const docDefaults = createDefaultWorkbenchDocument()
  const seededDocument = template.seedDocument
    ? {
        ...docDefaults,
        contentJson: seedDocFromMarkdown(template.seedDocument),
        updatedAt: now,
      }
    : docDefaults
  const starterPlan = isDraft ? createEmptyStoryboardPlan(DEFAULT_TIMELINE_PROFILE.aspects[0]) : null
  const record = createProjectRecord(summary, {
    // Keep the starter attached to the seeded document so the editor can open
    // with its two empty structural rows.
    workbenchDocuments: [seededDocument],
    activeDocumentId: seededDocument.id,
    // A new blank project starts with two empty editable rows. This is
    // structural workspace state, not seeded user content: prompts and anchors
    // remain empty until the user or Agent supplies them.
    ...(starterPlan
      ? {
          storyboardDesignsByDocumentId: {
            [seededDocument.id]: [{
              id: `starter-${seededDocument.id}`,
              documentId: seededDocument.id,
              title: starterPlan.title,
              plan: starterPlan,
              committed: false,
              status: 'draft',
              sourceDocumentUpdatedAt: seededDocument.updatedAt,
              createdAt: now,
              updatedAt: now,
            }],
          },
        }
      : {}),
    categories: buildTemplateCategories(template),
  })
  if (desktop) {
    return desktop.projects.create(record) as Promise<WorkbenchProjectRecordV1>
  }
  writeJson(projectRecordKey(summary.id), record)
  writeIndex([summary, ...projects.filter((item) => item.id !== summary.id)])
  return record
}

export function readLocalProject(projectId: string): WorkbenchProjectRecordV1 | null {
  const id = String(projectId || '').trim()
  if (!id) return null
  const desktop = getDesktopBridge()
  if (desktop) {
    const record = desktop.projects.read(id)
    return record ? holdQuarantined(id, normalizeRecord(normalizeSummary(record) || (record as WorkbenchProjectSummary), record)) : null
  }
  const summary = readMergedProjectSummaries().find((item) => item.id === id)
  if (!summary) return null
  const raw = readJson(projectRecordKey(id))
  if (!raw) {
    throw new Error(i18n.t('runtime.project.recordMissing', { id }))
  }
  return holdQuarantined(id, normalizeRecord(summary, raw))
}

/**
 * 被隔离的项「这份内容是不是已经另存成了」和「是不是还没告诉创作者」——都按项目 id 记，不进持久化。
 *   · unstashedByProject：打开 / 读盘时被隔离、还没另存成的项。任何一次覆盖项目文件之前必须先把它们写进隔离区，
 *     写不成就抛、这次不覆盖（那一项盘上还在）。这样凡是「读进来再整份写回」的路（打开后自动保存、删素材、运行结局落盘）
 *     都先过这一关，不靠每个调用方自己记得。
 *   · unannouncedByProject：等界面拿走说一次的项。保存时只算新另存的（同一份内容早已在隔离区的不算）；
 *     打开时项目文件里还带着它的，本次会话第一次打开就算（见 announcedOpenThisSession）。
 */
type HeldItem = Readonly<{ item: QuarantinedItem; origin: 'open' | 'save' }>
export type QuarantineNoticeItem = HeldItem & Readonly<{ relativePath: string }>
const unstashedByProject = new Map<string, readonly HeldItem[]>()
/** 打开时盘上有认不出的内容、还没另留原文件的项目：下一次覆盖项目文件时带给主进程，写成了才划掉。 */
const originalOwedByProject = new Map<string, readonly KeepOriginal[]>()
const unannouncedByProject = new Map<string, readonly QuarantineNoticeItem[]>()
/** 本次会话里打开时已经说过的隔离文件（按项目）。只在内存里：关掉 Nomi 再开，同一个带坏项的项目会再说一次。 */
const announcedOpenThisSession = new Map<string, Set<string>>()

/** 界面取走这个项目还没说过的那几项（取一次就清）。同一项、同一份内容只会出现一次。 */
export function takeQuarantineNotice(projectId: string): readonly QuarantineNoticeItem[] {
  const items = unannouncedByProject.get(projectId) ?? []
  unannouncedByProject.delete(projectId)
  return items
}

/** 读盘逐项判出来的不合格项、要另留的原文件，一律先记成「欠着」：凡是读进来再写回的路，写回前都得先把它们另存成。 */
function holdQuarantined(projectId: string, opened: WorkbenchProjectRecordV1): WorkbenchProjectRecordV1 {
  const held = quarantineOfRecord(opened)
  if (held.length) unstashedByProject.set(projectId, held.map((item) => ({ item, origin: 'open' as const })))
  const original = keepOriginalOfRecord(opened)
  if (original) originalOwedByProject.set(projectId, original)
  return opened
}

async function stashQuarantineBeforeWrite(projectId: string, fresh: readonly QuarantinedItem[]): Promise<void> {
  const held: HeldItem[] = [...(unstashedByProject.get(projectId) ?? []), ...fresh.map((item) => ({ item, origin: 'save' as const }))]
  if (!held.length) return
  const files: readonly QuarantineFile[] = await writeQuarantineSidecar(projectId, held.map(({ item }) => item))
  unstashedByProject.delete(projectId)
  const seen = announcedOpenThisSession.get(projectId) ?? new Set<string>()
  announcedOpenThisSession.set(projectId, seen)
  const announce = held.flatMap((entry, index): QuarantineNoticeItem[] => {
    const file = files[index]
    if (!file) return []
    // 保存时：只说新另存的（同一份内容盘上已有就不再说，跨会话也不说）。
    // 打开时：盘上的项目文件里还带着它，每次重开都要让创作者知道；同一次会话里只说一次。
    const tell = file.fresh || (entry.origin === 'open' && !seen.has(file.relativePath))
    if (entry.origin === 'open') seen.add(file.relativePath)
    return tell ? [{ ...entry, relativePath: file.relativePath }] : []
  })
  if (announce.length) unannouncedByProject.set(projectId, [...(unannouncedByProject.get(projectId) ?? []), ...announce])
}

/** 读一份盘上的项目，不是为了打开它（删素材、后台投递那些读进来改一处再写回的路）。 */
export async function readLocalProjectAsync(projectId: string): Promise<WorkbenchProjectRecordV1 | null> {
  const id = String(projectId || '').trim()
  if (!id) return null
  const desktop = getDesktopBridge()
  return receiveProjectRecord(id, desktop?.projects.readAsync ? { record: await desktop.projects.readAsync(id) } : null)
}

/** 打开项目：盘上的内容只经 `opening` 读，它读之前先在主进程登记「正在打开」。 */
export async function openLocalProject(
  projectId: string, opening: Pick<ProjectOpening, 'readProject'>, captureRoot?: (root: string) => void,
): Promise<WorkbenchProjectRecordV1 | null> {
  const id = String(projectId || '').trim()
  if (!id) return null
  const read = await opening.readProject(id)
  if (!read && getDesktopBridge()) throw new SurfacePortWireError('surface_port_unavailable')
  const raw = read?.record
  if (raw && typeof raw === 'object' && 'lastKnownRootPath' in raw && typeof raw.lastKnownRootPath === 'string') {
    captureRoot?.(raw.lastKnownRootPath)
  }
  return receiveProjectRecord(id, read)
}

/** `read` = 主进程读回的原样记录；null = 没有主进程（浏览器预览），读 localStorage。 */
async function receiveProjectRecord(id: string, read: Readonly<{ record: unknown }> | null): Promise<WorkbenchProjectRecordV1 | null> {
  const raw = read?.record
  const opened = !read ? readLocalProject(id)
    : raw ? holdQuarantined(id, normalizeRecord(normalizeSummary(raw) || (raw as WorkbenchProjectSummary), raw)) : null
  // 盘上已有不合格的一项：项目照常打开，那一项原样留进隔离区（不改盘上的项目文件）。现在就试着另存；没成也不挡打开，
  // 它留在「欠着」里，下一次覆盖项目文件之前（任何调用方）先补写，补不成就不覆盖（见 stashQuarantineBeforeWrite）。
  const held = opened ? quarantineOfRecord(opened) : []
  if (held.length) {
    try {
      await stashQuarantineBeforeWrite(id, [])
    } catch {
      logRendererWarn('project-quarantine-sidecar-failed', { count: held.length, origin: 'open' })
    }
  }
  return opened
}

/**
 * 保存项目「内容」（画布 / 时间轴 / 文档等渲染层拥有的字段）。刻意没有 name 参数：项目名只有改名那一个主人
 * （renameLocalProject），自动保存等内容写口拿「打开那一刻的旧名」写回去会把别的路径改的名字盖掉。
 * 桌面端不发 name。只有创建时生成的默认名可由剧本命名一次，桌面端在清单锁内判断。
 */
export type SaveProjectRecordOptions = { expectedRootPath?: string } & ({
  /** 这份正文所依据的版本。桌面端只能用打开或本次连续提交的回执。 */
  previousRecord?: WorkbenchProjectRecordV1 | null
  viewportsOnly?: false
} | {
  /** 离开项目时只有视角变了。保留盘上原始内容、草稿身份和排序。 */
  viewportsOnly: true
  previousRecord: WorkbenchProjectRecordV1
})

export async function saveProjectRecord(
  projectId: string,
  state: WorkbenchProjectPayload,
  expectedBinding?: ProjectBinding,
  options?: SaveProjectRecordOptions,
): Promise<WorkbenchProjectRecordV1> {
  const id = String(projectId || '').trim()
  if (!id) throw new Error('projectId is required')
  const desktop = getDesktopBridge()
  // 只用这次打开的目录。下方为版本号和旧内容做的预读不能改写它。
  const instance = options?.previousRecord?.nativeDirectoryInstance
  const origin = {
    ...(options?.expectedRootPath === undefined ? {} : { expectedRootPath: options.expectedRootPath }),
    ...(instance ? { expectedRootInstance: instance } : {}),
  }
  if (options?.viewportsOnly) {
    if (expectedBinding) throw new ProjectBindingValidationError()
    const quarantined: QuarantinedItem[] = []
    const categoryViewports = normalizeCategoryViewports(state.categoryViewports, options.previousRecord.payload, quarantined)
    if (unstashedByProject.get(id)?.length || quarantined.length) await stashQuarantineBeforeWrite(id, quarantined)
    if (!categoryViewports || quarantined.length) return options.previousRecord
    const payload = { categoryViewports }
    if (desktop) {
      const binding = openedProjectBinding(options.previousRecord)
      const saved = await desktop.projects.save(id, {
        ...origin, kind: 'viewports', payload, ...(binding ? { expectedBinding: binding } : {}),
      })
      return unwrapIpcResult(saved, 'nomi:projects:save-async') as WorkbenchProjectRecordV1
    }
    const raw = readJson(projectRecordKey(id))
    if (!raw || typeof raw !== 'object') throw new Error('Missing project')
    const saved = withSavedViewports(raw as WorkbenchProjectRecordV1, payload)
    writeJson(projectRecordKey(id), saved)
    return saved
  }
  // 版本只认这份编辑开始时的依据。不为改名、自动保存或关窗重读一份新版本给旧正文使用。
  const previous = options?.previousRecord
  if (desktop && (!previous || previous.id !== id || previous.revision === undefined)) throw new Error('project_binding_stale')
  const existingRaw = previous ?? readJson(projectRecordKey(id))
  const existing = normalizeSummary(existingRaw)
  if (!existing || existing.id !== id) throw new Error('Missing project')
  const baseRevision = existing.revision ?? 0
  // 单项不合格只隔离那一项（沿用盘上上一版里同 id 的那份），其余照存；骨架坏了才整份拒（projectNormalize）。
  const normalized = normalizePayloadWithQuarantine(state, { previous: (existingRaw as { payload?: unknown } | null)?.payload })
  const payload = normalized.payload
  assertWorkbenchProjectMediaUrlsPersistable({ ...existing, version: 1, payload })
  const needsQuarantineStash = Boolean(unstashedByProject.get(id)?.length || normalized.quarantined.length)
  if (desktop) {
    // 顺序：先把被隔离的项另存好，再覆盖项目文件。另存不成就抛（保存失败、盘上不动），那一项不会三处同时消失。
    if (needsQuarantineStash) await stashQuarantineBeforeWrite(id, normalized.quarantined)
    const keepOriginal = originalOwedByProject.get(id)
    const result = await desktop.projects.save(id, {
      kind: 'content', baseRevision, payload, ...origin,
      ...(expectedBinding ? { expectedBinding } : {}),
      ...(keepOriginal?.length ? { keepOriginal } : {}),
    })
    const saved = unwrapIpcResult(result, 'nomi:projects:save-async') as WorkbenchProjectRecordV1
    if (originalOwedByProject.get(id) === keepOriginal) originalOwedByProject.delete(id)
    rememberQuarantine(saved, normalized.quarantined)
    return saved
  }
  await stashQuarantineBeforeWrite(id, normalized.quarantined)
  return commitLocalRecord(id, normalized, deriveProjectCoverFromRaw(state), expectedBinding, baseRevision)
}

/** 没有桌面主进程时的最后一段：从读最新版本到写回一口气做完，中间不许有 await，别的保存插不进来。 */
function commitLocalRecord(
  id: string,
  normalized: ReturnType<typeof normalizePayloadWithQuarantine>,
  cover: ProjectCover,
  expectedBinding: ProjectBinding | undefined,
  baseRevision: number,
): WorkbenchProjectRecordV1 {
  const payload = normalized.payload
  // 另存隔离项期间可能已改名、并发保存或删除；只对仍存在的记录基于最新已提交版本原子落盘。
  const latest = readJson(projectRecordKey(id))
  const current = normalizeSummary(latest)
  if (!latest || typeof latest !== 'object' || !current || current.id !== id) throw new Error('Missing project')
  if ((current.revision ?? 0) !== baseRevision) throw new Error('project_binding_stale')
  const parsedLatest = workbenchProjectRecordSchema.safeParse(latest)
  if (expectedBinding) {
    if (!parsedLatest.success || !sameProjectAgentBinding(expectedBinding, {
      projectId: parsedLatest.data.id,
      immutableProjectUuid: parsedLatest.data.immutableProjectUuid ?? '',
      projectGeneration: parsedLatest.data.projectGeneration ?? 0,
    })) throw new Error('project_binding_stale')
  }
  const commitNow = Date.now()
  const naming = projectNameAfterSave({ ...current, payload: (latest as { payload?: unknown }).payload }, payload)
  const nextRevision = (current.revision ?? 0) + 1
  const committedSummary: WorkbenchProjectSummary = {
    id,
    name: naming.name,
    ...(naming.autoName ? { autoName: true } : {}),
    createdAt: current.createdAt,
    updatedAt: commitNow,
    revision: nextRevision,
    savedAt: commitNow,
    ...(current.thumbStyle ? { thumbStyle: current.thumbStyle } : {}),
    ...(current.seedKey ? { seedKey: current.seedKey } : {}),
    ...(cover.imageUrls.length ? { thumbnail: cover.imageUrls[0], thumbnailUrls: cover.imageUrls } : {}),
  }
  const identity = expectedBinding
    ? { immutableProjectUuid: expectedBinding.immutableProjectUuid, projectGeneration: expectedBinding.projectGeneration }
    : parsedLatest.success
      ? {
          ...(parsedLatest.data.immutableProjectUuid ? { immutableProjectUuid: parsedLatest.data.immutableProjectUuid } : {}),
          ...(parsedLatest.data.projectGeneration ? { projectGeneration: parsedLatest.data.projectGeneration } : {}),
        }
      : {}
  const committedRecord: WorkbenchProjectRecordV1 = { ...committedSummary, ...identity, version: 1, payload }
  rememberProjectBackup(id, latest)
  const nextIndex = [committedSummary, ...readMergedProjectSummaries().filter((item) => item.id !== id)]
  writeJson(projectRecordKey(id), committedRecord)
  writeIndex(nextIndex)
  rememberQuarantine(committedRecord, normalized.quarantined)
  return committedRecord
}

/** 只交出编辑开始时的身份和原名。清单、备份和版本始终由拿到锁的写者决定。 */
export async function renameLocalProject(
  target: WorkbenchProjectSummary,
  name: string,
  undoOf?: ProjectRenameCommand['undoOf'],
): Promise<ProjectRenameReceipt | null> {
  const { id } = target
  const nextName = name.trim()
  if (!id.trim() || !nextName || nextName === target.name.trim()) return null
  const desktop = getDesktopBridge()
  const command = renameCommand(target, nextName, undoOf, !!desktop)
  if (desktop) {
    const result = await desktop.projects.save(id, command)
    if (!result.ok && result.reason?.kind === 'name-conflict') throw new ProjectNameConflictError(result.reason.currentName)
    const receipt = unwrapIpcResult(result, 'nomi:projects:save-async')
    if (receipt && (receipt.id !== id || receipt.operationId !== command.operationId)) throw new Error('project_binding_stale')
    return receipt
  }
  return renamePreview(target, command, () => readJson(projectRecordKey(id)), normalizeSummary, (before, next, summary) => {
    rememberProjectBackup(id, before)
    writeJson(projectRecordKey(id), next)
    try {
      writeIndex([summary, ...readMergedProjectSummaries().filter(item => item.id !== id)])
      return true
    } catch {
      // 正本已经替换。索引写不下时不能让用户再提交一次，也不反写旧名。
      return false
    }
  })
}

/**
 * 桌面端：等主进程把项目文件夹移进回收站（或只解绑）成功后，才清本地缓存；失败原样抛出，什么都不清。
 * 返回主进程说的结果：`deleted: true` 才是「文件夹真进了回收站」；false = 只摘了登记（「只移除」、外部文件夹、文件夹已不在
 * 原位置…）。调用方据此决定提示说什么，不能按「用户点了删除」就说成功（V-library-trash 建议 2）。
 * 没有桌面桥（浏览器预览）没有回收站这回事，只清本地缓存，恒为 false。
 */
export async function deleteLocalProject(projectId: string, intent: ProjectDeleteIntent): Promise<{ id: string; deleted: boolean }> {
  const id = String(projectId || '').trim()
  if (!id) throw new Error('projectId is required')
  const desktop = getDesktopBridge()
  let deleted = false
  if (desktop) {
    deleted = (await desktop.projects.delete(id, intent)).deleted === true
    // 「所有项目的素材」那一份清单里还有这个项目的素材：删项目不经过素材写入层的广播，这里显式作废。
    invalidateAllProjectAssets()
  }
  removeStorageKey(projectRecordKey(id))
  removeStorageKey(projectBackupKey(id))
  for (const revision of readBackupIndex(id)) {
    removeStorageKey(projectRevisionBackupKey(id, revision))
  }
  removeStorageKey(projectBackupIndexKey(id))
  for (const key of readStorageKeys()) {
    if (key.startsWith(`${PROJECT_BACKUP_PREFIX}${id}:`)) {
      removeStorageKey(key)
    }
  }
  writeIndex(readMergedProjectSummaries().filter((item) => item.id !== id))
  return { id, deleted }
}
