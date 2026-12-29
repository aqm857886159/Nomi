import { z } from 'zod'
import { categoryViewportsSchema } from '../canvas/canvasViewports'
import { assertProjectAgentBinding, type ProjectBinding } from '../projectBinding'
import type { IpcResult } from './ipcResult'
import type { ProjectSaveFailure } from './projectSaveFailure'

const binding = z.custom<ProjectBinding>((value: unknown) => {
  try {
    assertProjectAgentBinding(value as ProjectBinding)
    return true
  } catch {
    return false
  }
})
const token = z.string().min(1).refine(value => value === value.trim())
const revision = z.number().int().safe().nonnegative()
const root = z.string().refine(value => value.trim().length > 0)
const directory = z.string().regex(/^[0-9a-f]{64}$/)
// 本次读到的目录是额外约束，不能代替 UUID，也不进入随项目同步的记录。
const target = { expectedBinding: binding.optional(), expectedRootPath: root.optional(), expectedRootInstance: directory.optional() }

const content = z.object({
  kind: z.literal('content'),
  ...target,
  baseRevision: revision,
  payload: z.record(z.unknown()),
  keepOriginal: z.array(z.object({ reason: z.string().regex(/^[a-z][a-z-]*$/), content: z.string() }).strict()).readonly().optional(),
}).strict()

// 只在写口拒绝多余字段，不改旧项目读取时的兼容策略和缩放范围。
const view = categoryViewportsSchema.valueSchema
const viewports = z.object({
  kind: z.literal('viewports'),
  ...target,
  payload: z.object({
    categoryViewports: z.record(categoryViewportsSchema.keySchema, view.extend({ offset: view.shape.offset.strict() }).strict()),
  }).strict(),
}).strict()

const rename = z.object({
  kind: z.literal('rename'),
  expectedRootPath: root,
  expectedBinding: binding.optional(),
  expectedRootInstance: directory.optional(),
  expectedInstance: directory.optional(),
  expectedName: z.string().trim().min(1),
  nextName: z.string().trim(),
  operationId: token,
  undoOf: z.object({ operationId: token, revision, fingerprint: token }).strict().optional(),
}).strict()

// 变量与展开对象也不能将存盘记录当作命令。任意额外字段由 strict 在进队前拒绝。
type NoRecord = Partial<Record<
  'id' | 'name' | 'version' | 'createdAt' | 'updatedAt' | 'savedAt' | 'revision' | 'thumbStyle' |
  'thumbnail' | 'thumbnailUrls' | 'seedKey' | 'autoName' | 'draft' | 'immutableProjectUuid' |
  'projectGeneration' | 'lastKnownRootPath' | 'viewportsOnly', never
>>
type NoRename = NoRecord & Partial<Record<'expectedName' | 'nextName' | 'expectedInstance' | 'operationId' | 'undoOf', never>>
export type RenameIdentity =
  | { expectedBinding: ProjectBinding; expectedRootInstance?: string; expectedInstance?: never }
  | { expectedInstance: string; expectedBinding?: never; expectedRootInstance?: never }

export type ProjectContentCommand = z.infer<typeof content> & NoRename
export type ProjectViewportsCommand = z.infer<typeof viewports> & NoRename & { baseRevision?: never; keepOriginal?: never }
export type ProjectRenameCommand = Omit<z.infer<typeof rename>, keyof RenameIdentity> & RenameIdentity &
  NoRecord & { payload?: never; keepOriginal?: never; baseRevision?: never }
export type ProjectSaveCommand = ProjectContentCommand | ProjectViewportsCommand | ProjectRenameCommand

// 旧目录凭据只适用于已登记、完全无 UUID 的实例。是否仍匹配必须由写者在锁内核实。
export const projectSaveCommandSchema = z.discriminatedUnion('kind', [content, viewports, rename])
  .refine((command): command is ProjectSaveCommand => command.kind !== 'rename' ||
    (command.expectedBinding !== undefined && !('expectedInstance' in command)) ||
    (command.expectedInstance !== undefined && !('expectedBinding' in command) && !('expectedRootInstance' in command)))

export function isProjectRenameNoop(command: ProjectRenameCommand): boolean {
  const nextName = command.nextName.trim()
  return !nextName || command.expectedName.trim() === nextName
}

export const projectSaveRequestSchema = z.tuple([token, projectSaveCommandSchema])
  .refine(([id, command]) => !command.expectedBinding || command.expectedBinding.projectId === id)

export type ProjectRenameReceipt = Readonly<RenameIdentity & {
  kind: 'rename'
  id: string
  operationId: string
  parentRevision: number
  revision: number
  previousName: string
  name: string
  updatedAt: number
  savedAt: number
  fingerprint: string
  lastKnownRootPath: string
  registrationPending?: true
}>

export type ProjectRenameNotice = Pick<ProjectRenameReceipt, 'id' | 'revision'>

// 通知只投影目标和版号，不把名称、原路径、指纹或撤销凭据交给其他窗口。
const committedRename = z.object({ kind: rename.shape.kind, id: token, operationId: token, revision: revision.positive() })
export function projectRenameNotice(id: string, command: ProjectRenameCommand, result: unknown): ProjectRenameNotice | null {
  const receipt = committedRename.safeParse(result)
  if (!receipt.success || receipt.data.id !== id || receipt.data.operationId !== command.operationId) return null
  return { id, revision: receipt.data.revision }
}

export type ProjectSaveBridge = {
  (projectId: string, command: ProjectRenameCommand): Promise<IpcResult<ProjectRenameReceipt | null, ProjectSaveFailure>>
  (projectId: string, command: ProjectSaveCommand): Promise<IpcResult<unknown, ProjectSaveFailure>>
}
