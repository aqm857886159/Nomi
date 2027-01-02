import fs from 'node:fs'
import type { LocalImportCapacity } from './storageCapacity'
import type { captureAgentAdmission } from './assetImportAdmission'
import { sameFileIdentity } from '../fileIdentity'
import { projectDirById } from '../projects/repository'
import { assertProjectAgentBinding, sameProjectAgentBinding, type ProjectBinding } from '../shared/projectBinding'
import { ensureWorkspaceProjectIdentity } from '../workspace/workspaceProjectIdentity'
import { createWorkspaceManifestSnapshotReader } from '../workspace/workspaceManifest'

export type AssetWriteContext = Readonly<{
  projectId: string
  root: string
  binding: ProjectBinding
  signal?: AbortSignal
  checkUpload?: ReturnType<typeof captureAgentAdmission>
  importCapacity?: LocalImportCapacity
  /** 主进程读取本次本机原件的文件头与身份，不从载荷取。 */
  nativeSource?: Readonly<{ stat: fs.BigIntStats; header: Buffer }>
  assertCurrent(): void
}>

function stale(): never { throw Object.assign(new Error('project_binding_stale'), { code: 'project_binding_stale' }) }

/** Every async store entry captures identity, even explicit/background project IO.
 * A trusted main-process interaction assertion can additionally revoke the write. */
export async function captureAssetWriteContext(
  projectId: string,
  expected?: ProjectBinding,
  assertInteraction?: () => void,
  signal?: AbortSignal,
  checkUpload?: AssetWriteContext['checkUpload'],
): Promise<AssetWriteContext> {
  assertInteraction?.()
  if (expected) { assertProjectAgentBinding(expected); if (expected.projectId !== projectId) stale() }
  const resolved = projectDirById(projectId)
  if (!resolved) throw Object.assign(new Error('project_identity_unavailable'), { code: 'project_identity_unavailable' })
  const root = fs.realpathSync(resolved)
  const originalStat = fs.statSync(root, { bigint: true })
  const identity = await ensureWorkspaceProjectIdentity(root)
  const binding = Object.freeze({ projectId, immutableProjectUuid: identity.immutableProjectUuid, projectGeneration: identity.projectGeneration })
  if (identity.projectId !== projectId || (expected && !sameProjectAgentBinding(expected, binding))) stale()
  const readSnapshot = createWorkspaceManifestSnapshotReader(root)
  const assertCurrent = (): void => {
    assertInteraction?.()
    const currentRoot = projectDirById(projectId)
    if (!currentRoot || fs.realpathSync(currentRoot) !== root) stale()
    if (!sameFileIdentity(originalStat, fs.statSync(root, { bigint: true }))) stale()
    const current = readSnapshot()
    if (!current || current.id !== projectId || current.immutableProjectUuid !== binding.immutableProjectUuid || current.projectGeneration !== binding.projectGeneration) stale()
  }
  assertCurrent()
  return Object.freeze({ projectId, root, binding, assertCurrent, signal, checkUpload })
}
