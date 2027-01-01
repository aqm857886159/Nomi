import type { ProjectRenameCommand, ProjectRenameReceipt, RenameIdentity } from '../../../electron/shared/contracts/projectSave'
import { ProjectNameConflictError } from '../../../electron/shared/contracts/projectSaveFailure'
import { assertProjectAgentBinding, sameProjectAgentBinding } from '../../../electron/shared/projectBinding'
import type { WorkbenchProjectSummary as Summary } from './projectRecordSchema'

export function openedProjectBinding({ id: projectId, immutableProjectUuid, projectGeneration }: Summary) {
  if (immutableProjectUuid === undefined && projectGeneration === undefined) return undefined
  const binding = { projectId, immutableProjectUuid: immutableProjectUuid ?? '', projectGeneration: projectGeneration ?? 0 }
  assertProjectAgentBinding(binding)
  return binding
}

function projectIdentity(target: Summary): RenameIdentity | null {
  const { id: projectId, nativeDirectoryInstance } = target
  try {
    const expectedBinding = openedProjectBinding(target)
    if (expectedBinding) return { expectedBinding, ...(nativeDirectoryInstance ? { expectedRootInstance: nativeDirectoryInstance } : {}) }
  } catch {
    return null
  }
  if (target.rootPath) return nativeDirectoryInstance ? { expectedInstance: nativeDirectoryInstance } : null
  return { expectedInstance: projectId + '/' + target.createdAt }
}

export function sameProjectInstance(a: Summary, b: Summary): boolean {
  if (a.id !== b.id || a.rootPath !== b.rootPath || a.nativeDirectoryInstance !== b.nativeDirectoryInstance) return false
  const left = projectIdentity(a)
  const right = projectIdentity(b)
  if (!left || !right) return false
  if (left.expectedBinding) return !!right.expectedBinding && sameProjectAgentBinding(left.expectedBinding, right.expectedBinding)
  return left.expectedInstance === right.expectedInstance
}

export function renameCommand(
  target: Summary,
  nextName: string,
  undoOf: ProjectRenameCommand['undoOf'],
  desktop: boolean,
): ProjectRenameCommand {
  const identity = projectIdentity(target)
  if (!identity || target.missing || target.unreadableReason || (desktop && !target.rootPath)) throw new Error('project_binding_stale')
  return {
    kind: 'rename', expectedName: target.name, nextName, expectedRootPath: target.rootPath ?? '',
    operationId: crypto.randomUUID(), ...identity, ...(undoOf ? { undoOf } : {}),
  }
}

// 列表和改名回执共用展示字段。不能把列表里的正文、封面或身份带回打开的项目。
function nameFields({ name, revision, savedAt, updatedAt }: Summary | ProjectRenameReceipt) {
  return { name, revision, savedAt, updatedAt }
}

export function applyListedProjectName(previous: Summary | null, listed: Summary): Summary | null {
  if (!previous || !sameProjectInstance(previous, listed) || previous.revision === undefined
    || listed.revision === undefined || listed.revision <= previous.revision) return previous
  return { ...previous, ...nameFields(listed) }
}

// 只更新同实例的展示元数据。正文写者还要单独核对 parentRevision，不用展示版本给旧稿续期。
export function applyRenameReceipt(summary: Summary, receipt: ProjectRenameReceipt): Summary | null {
  if (summary.id !== receipt.id || (summary.rootPath ?? '') !== receipt.lastKnownRootPath
    || summary.missing || summary.unreadableReason || summary.revision === undefined
    || summary.revision > receipt.revision || receipt.revision !== receipt.parentRevision + 1
    || (summary.revision === receipt.revision && summary.name !== receipt.name)
    || (summary.revision === receipt.parentRevision && summary.name !== receipt.previousName)) return null
  const identity = projectIdentity(summary)
  if (!identity || (identity.expectedBinding
    ? !receipt.expectedBinding || identity.expectedRootInstance !== receipt.expectedRootInstance
      || !sameProjectAgentBinding(identity.expectedBinding, receipt.expectedBinding)
    : identity.expectedInstance !== receipt.expectedInstance)) return null
  return { ...summary, ...nameFields(receipt), draft: undefined, autoName: undefined }
}

// 预览没有清单锁。保留这扇窗口最后一次改名的凭据，撤销时还须核对当前完整记录。
let lastPreviewRename: ProjectRenameReceipt | undefined
async function previewFingerprint(bytes: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(bytes))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function renamePreview(
  target: Summary,
  command: ProjectRenameCommand,
  read: () => unknown,
  summarize: (raw: unknown) => Summary | null,
  commit: (before: object, next: object, summary: Summary) => boolean,
): Promise<ProjectRenameReceipt | null> {
  const raw = read()
  const current = summarize(raw)
  if (!raw || typeof raw !== 'object' || !current) return null
  if (!sameProjectInstance(target, current)) throw new Error('project_binding_stale')
  if (current.name !== command.expectedName.trim()) throw new ProjectNameConflictError(current.name)
  const { undoOf, operationId, nextName: name } = command
  if (undoOf) {
    const prior = lastPreviewRename
    const bytes = JSON.stringify(raw)
    if (!prior || prior.id !== target.id || prior.operationId !== undoOf.operationId || prior.previousName !== name
      || prior.revision !== undoOf.revision || current.revision !== prior.revision || prior.fingerprint !== undoOf.fingerprint
      || await previewFingerprint(bytes) !== prior.fingerprint || prior !== lastPreviewRename
      || JSON.stringify(read()) !== bytes) throw new Error('project_binding_stale')
  }
  const now = Date.now()
  const parentRevision = current.revision ?? 0
  const change = { name, draft: undefined, autoName: undefined, updatedAt: now, savedAt: now, revision: parentRevision + 1 }
  const next = { ...raw, ...change }
  const fingerprint = previewFingerprint(JSON.stringify(next))
  const indexed = commit(raw, next, { ...current, ...change })
  const receipt: ProjectRenameReceipt = {
    kind: 'rename', id: target.id, operationId, parentRevision, revision: change.revision,
    previousName: current.name, name, updatedAt: now, savedAt: now, lastKnownRootPath: '',
    fingerprint: await fingerprint,
    ...(!indexed ? { registrationPending: true } : {}),
    ...(command.expectedBinding
      ? { expectedBinding: command.expectedBinding, ...(command.expectedRootInstance ? { expectedRootInstance: command.expectedRootInstance } : {}) }
      : { expectedInstance: command.expectedInstance }),
  }
  if (indexed && JSON.stringify(read()) === JSON.stringify(next)) lastPreviewRename = receipt
  return receipt
}
