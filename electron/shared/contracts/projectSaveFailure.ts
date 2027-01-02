import { IpcResultError } from './ipcResult'
import { WORKSPACE_MANIFEST_BUSY_ERROR_NAME } from './workspaceBusy'

export const PROJECT_SAVE_REASONS = ['workspace-busy', 'binding-stale', 'name-conflict', 'write-denied', 'in-use', 'disk-full', 'not-found', 'unknown'] as const
export type ProjectSaveReason = typeof PROJECT_SAVE_REASONS[number]
const SYSTEM_REASON = {
  EPERM: 'write-denied', EACCES: 'write-denied', EBUSY: 'in-use', ENOSPC: 'disk-full', ENOENT: 'not-found',
} as const satisfies Record<string, ProjectSaveReason>
type SystemCode = keyof typeof SYSTEM_REASON
const SYSCALLS = ['open', 'write', 'writeFile', 'rename', 'mkdir', 'read', 'readFile', 'stat', 'lstat', 'realpath', 'unlink', 'fsync', 'close', 'copyfile', 'access'] as const
export type ProjectNameConflict = Readonly<{ kind: 'name-conflict'; currentName: string }>

/** 名称只给原窗口核对，消息、日志和跨窗通知均不带名称。预览与桌面沿用同一个 reason。 */
export class ProjectNameConflictError extends IpcResultError<ProjectNameConflict> {
  constructor(readonly currentName: string) {
    super('project_name_conflict', { kind: 'name-conflict', currentName })
  }
}

export type ProjectSaveFailure = (ProjectNameConflict | { readonly kind: Exclude<ProjectSaveReason, 'name-conflict'> }) & Readonly<{
  code: SystemCode | null
  errno: number | null
  syscall: typeof SYSCALLS[number] | null
  stage: 'authorize' | 'save-project'
}>

/** 隔离区写入（`nomi:projects:quarantine-write`）的结果：每项落在哪个文件、是不是这次新写的（同一份内容已存在 = false）。 */
export type QuarantineWriteOutcome = Readonly<{ files: readonly Readonly<{ relativePath: string; fresh: boolean }>[] }>
/** 隔离区写不成：系统错误码 + 「第几项 / 哪类 / 字段路径」。不带内容（不带标题、不带原样值）。 */
export type QuarantineWriteFailure = ProjectSaveFailure & Readonly<{ item: Readonly<{ index: number; container: string; field: string }> | null }>

/** Called where the original main-process error still exists, before Electron loses its fields. */
export function projectSaveFailure(error: unknown, stage: ProjectSaveFailure['stage']): ProjectSaveFailure {
  if (stage === 'save-project' && error instanceof ProjectNameConflictError && error.reason) {
    return { kind: 'name-conflict', currentName: error.reason.currentName, code: null, errno: null, syscall: null, stage }
  }
  const e = error && typeof error === 'object' ? error as Record<string, unknown> : {}
  const code = typeof e.code === 'string' && Object.prototype.hasOwnProperty.call(SYSTEM_REASON, e.code) ? e.code as SystemCode : null
  const kind = e.name === WORKSPACE_MANIFEST_BUSY_ERROR_NAME ? 'workspace-busy'
    : e.message === 'project_binding_stale' ? 'binding-stale'
    : code ? SYSTEM_REASON[code] : 'unknown'
  return {
    kind, code,
    errno: typeof e.errno === 'number' && Number.isSafeInteger(e.errno) ? e.errno : null,
    syscall: typeof e.syscall === 'string' && (SYSCALLS as readonly string[]).includes(e.syscall) ? e.syscall as ProjectSaveFailure['syscall'] : null,
    stage,
  }
}

/** Read only the typed data envelope; the save channel never needs message parsing. */
export function projectSaveReason(error: unknown): ProjectSaveReason | null {
  const reason = error && typeof error === 'object' ? (error as { reason?: unknown }).reason : null
  const kind = reason && typeof reason === 'object' ? (reason as { kind?: unknown }).kind : null
  return typeof kind === 'string' && (PROJECT_SAVE_REASONS as readonly string[]).includes(kind) ? kind as ProjectSaveReason : null
}

/**
 * 自动补存每 10 秒一次：同一个项目、同一个原因只记第一次和变了的时候。存上后传 null 清零。
 * 主进程和渲染层各拿一个，日志里一夜不再是几千行。
 */
export function createRepeatFailureGate(): (projectId: string, reason: string | null) => boolean {
  const last = new Map<string, string>()
  return (projectId, reason) => {
    if (reason === null) { last.delete(projectId); return false }
    if (last.get(projectId) === reason) return false
    last.set(projectId, reason)
    return true
  }
}
