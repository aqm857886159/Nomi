import type { ShotAddress } from '../../../../electron/shared/agentCapabilities/generationPlanSchemas'
import { storyboardAskSchema } from '../../../../electron/shared/agentCapabilities/generationInvocationContext'
import { planAnchorSchema, planShotSchema, storyboardPlanSchema } from '../../../../electron/shared/storyboard/storyboardPlanSchema'
import { patchStoryboardSubject, storyboardRows, storyboardPatchBasis, type SavedStoryboardRows, type StoryboardPatchRead } from '../../../../electron/shared/storyboard/storyboardSubjectAdapter'
import {
  appendStoryboardSubjects, stableShotId, StoryboardSubjectNotFoundError, type AppendedStoryboardSubject,
} from '../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import type { PlanAnchor, PlanShot } from '../../../../electron/shared/storyboard/storyboardPlan'
import { isUntouchedStarterPlan, type StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { totalDurationSec, type LatestStoryboardPlan } from '../../generationCanvas/agent/storyboardPlanEdits'
import { adoptSharedShotAspect, withDefaultStoryboardAspect } from '../../generationCanvas/agent/storyboardShotScope'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { generationEditEffects } from '../../generationCanvas/runner/generationEditEffects'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { findAnchorNode, findShotKeyframeNode, findShotNode } from './exec/storyboardNodeBinding'
import { useWorkbenchStore } from '../../workbenchStore'
import { defaultAspectOfWrittenPlan } from '../../workbenchDocumentSlice'
import type { StoryboardDesign } from '../../workbenchTypes'
import { ZodError } from 'zod'
import { issuesOfZodError, storyboardPlanIssues, type SchemaFieldIssue } from './storyboardDesignSchema'

/**
 * store 的写入口拒收一份存不下的方案（`storyboardDesignSchema`）时，这里把**同一份校验**的字段路径带回给主进程，
 * 主进程换成给模型的「哪个字段、要什么」。判官只有 store 写入口一个；这里只负责解释，不再判一次。
 * 方案本身没问题（拒收是别的原因：方案已删等）时返回 null，沿用原来的错误。
 */
type StoryboardRejectedReply = { status: 'rejected'; issues: SchemaFieldIssue[] }
/** 模型给的方案 / 镜头过不了严格解析：同样回「哪个字段、要什么」，不让裸 zod 原文出去。 */
function rejectionOfZod(error: unknown, prefix = ''): StoryboardRejectedReply | null {
  if (!(error instanceof ZodError)) return null
  const issues = issuesOfZodError(error.issues as never).map(issue => (prefix ? { ...issue, path: `${prefix}.${issue.path}` } : issue))
  return issues.length ? { status: 'rejected', issues } : null
}
function explainRejection(plan: StoryboardPlan): StoryboardRejectedReply | null {
  const issues = storyboardPlanIssues(plan)
  return issues.length ? { status: 'rejected', issues } : null
}

/**
 * Agent 产出的分镜**落地点**：它写的就是用户手建方案住的那一份 `storyboardDesign`。
 *
 * 为什么由渲染层拥有：方案正本是项目记录的一部分（跟着项目导出、跟着 undo、跟着侧栏的改名/删除/复制）。
 * 主进程手里只有一次性的作者载荷，没有第二份分镜存储——那正是这一刀要消掉的东西。
 *
 * 身份：`designId` = 模型手里那个 draft id。模型指名哪一份，用户就看到哪一行被改，
 * 没有「当前打开的是哪份」这种隐式推断（推断错＝悄悄覆盖用户的另一份方案）。
 */

function targetDocument(projectId: unknown, documentId: unknown, designId: unknown): { documentId: string; designId: string } {
  if (typeof projectId !== 'string' || typeof documentId !== 'string' || typeof designId !== 'string'
    || !projectId || !documentId || !designId) throw new Error('storyboard_target_required')
  return { documentId, designId }
}

function assertProject(projectId: string): void {
  const project = withProjectAction(current => current, () => { throw new Error('storyboard_project_unavailable') })
  project.assertCurrent()
  if (project.binding.projectId !== projectId) throw new Error('storyboard_project_changed')
}

function findDocumentDesign(documentId: string, designId: string) {
  return useWorkbenchStore.getState().storyboardDesignsByDocumentId[documentId]?.find(design => design.id === designId)
}

/** Check the request's named design against the live document before routing a command without a Run. */
export function hasAgentStoryboardDesign(data: Record<string, unknown>): boolean | ShotAddress[] {
  assertProject(data.projectId as string)
  const store = useWorkbenchStore.getState()
  if (data.inspectTargets === true) {
    const named = store.workbenchDocuments.flatMap(({ id }) => (!data.documentId || id === data.documentId ? store.storyboardDesignsByDocumentId[id] ?? [] : [])
      .filter(design => !data.designId || data.designId === design.id).map(design => ({ id, design })))
    // 有写过的方案时，没人动过的起手式不来争「第二镜是哪一镜」：它那两行是空的，不可能是他说的那一镜。
    const written = named.filter(({ design }) => !isUntouchedStarterPlan(design.plan))
    return (written.length ? written : named).flatMap(({ id, design: { id: operationId, plan } }) => {
      const ids = [...plan.anchors.map(a => a.id), ...plan.shots.map(stableShotId)]
      return storyboardRows(plan, ids).map(row => ({ operationId, sourceDocumentId: id, title: row.saved.title,
        shotId: row.saved.shotId, nodeIds: rowNodes(operationId, row) }))
    })
  }
  const { documentId, designId } = targetDocument(data.projectId, data.documentId, data.designId)
  return store.workbenchDocuments.some(document => document.id === documentId)
    && Boolean(findDocumentDesign(documentId, designId))
}

function rowNodes(designId: string, row: ReturnType<typeof storyboardRows>[number]) {
  const { nodes } = useGenerationCanvasStore.getState()
  return (row.kind === 'shot' ? [findShotNode(nodes, designId, row.shot), findShotKeyframeNode(nodes, designId, row.shot)]
    : [findAnchorNode(nodes, designId, row.anchor)]).flatMap(node => node ? [node.id] : [])
}

type SavedRows = { savedRows: SavedStoryboardRows }
/** 他此刻正看着这份：回执照这个说，不照「该打开了」说。 */
type OnScreen = { open: boolean }
function isOnScreen(designId: string): boolean {
  const { workspaceMode, activeStoryboardId } = useWorkbenchStore.getState()
  return workspaceMode === 'storyboard' && activeStoryboardId === designId
}

function storyboardSnapshot(design: { id: string; plan: StoryboardPlan }) {
  return { designId: design.id, plan: design.plan, durationSeconds: totalDurationSec(design.plan.shots) }
}

export function readAgentStoryboardDesign(data: Record<string, unknown>) {
  const { documentId, designId } = targetDocument(data.projectId, data.documentId, data.designId)
  assertProject(data.projectId as string)
  const design = findDocumentDesign(documentId, designId)
  if (!design) throw new Error('storyboard_design_missing')
  return storyboardSnapshot(design)
}

/** 建或整份替换一份 Agent 方案。替换只在模型**指名**了已有 id 时发生。 */
export function upsertAgentStoryboardDesign(data: Record<string, unknown>): ({ status: 'saved'; designId: string } & OnScreen & SavedRows) | StoryboardRejectedReply {
  const { documentId, designId } = targetDocument(data.projectId, data.documentId, data.designId)
  const ask = data.ask === undefined ? undefined : storyboardAskSchema.parse(data.ask)
  assertProject(data.projectId as string)
  const parsedPlan = storyboardPlanSchema.safeParse(data.plan)
  if (!parsedPlan.success) return rejectionOfZod(parsedPlan.error) ?? (() => { throw parsedPlan.error })()
  const plan = parsedPlan.data as StoryboardPlan
  if (!useWorkbenchStore.getState().workbenchDocuments.some(document => document.id === documentId)) throw new Error('storyboard_document_missing')
  // 写得快时方案先到、「开始写了」后到：哪个先到哪个报，同一句话只判一次。
  if (ask) useWorkbenchStore.getState().beginStoryboardWriting({ ...ask, documentId })
  const store = useWorkbenchStore.getState()
  const existing = findDocumentDesign(documentId, designId)
  const createdPlan = existing ? plan : withDefaultStoryboardAspect(plan, defaultAspectOfWrittenPlan(store, documentId))
  const saved = existing
    ? store.setStoryboardPlan(plan, documentId, designId, true)
    : store.addStoryboardDesign({ initiator: 'agent', documentId, source: createdPlan, identity: { id: designId, title: createdPlan.title } })
  if (!saved) { const rejected = explainRejection(plan); if (rejected) return rejected }
  if (!saved || saved.id !== designId) throw new Error('storyboard_design_save_rejected')
  store.followStoryboardWrite(documentId, designId)
  const ids = [...saved.plan.anchors.map(row => row.id), ...saved.plan.shots.map(stableShotId)]
  return { status: 'saved', designId, open: isOnScreen(designId), savedRows: storyboardRows(saved.plan, ids).map(row => row.saved) }
}

/** 改一镜时按 id 没找到那一行：回给主进程真实的镜头清单，由它如实告诉模型（不是一个看不懂的异常）。 */
type ShotNotFoundReply = { status: 'shot-not-found'; shotId: string; shots: ReadonlyArray<{ id: string; row: number }>; anchorHoldsShotNumber: boolean }
type BatchPatchFailureItem =
  | ({ index: number } & Omit<ShotNotFoundReply, 'status'> & { kind: 'shot-not-found' })
  | { index: number; shotId: string; kind: 'rejected'; issues: SchemaFieldIssue[] }
type EditReceipt = OnScreen & SavedRows & { editEffects?: ReturnType<typeof generationEditEffects> }
type BatchPatchReply =
  | ({ status: 'saved'; shotIds: string[] } & EditReceipt)
  | { status: 'batch-failed'; failures: BatchPatchFailureItem[] }
  | StoryboardRejectedReply

/**
 * 改一份已有的 Agent 方案并落盘。`edit` 拿最新那份，交回改好的（`next`），或一句不写的答复（`reply`，原样回给主进程）。
 * 存不下时把字段路径带回去（`explainRejection`）；读、算、写在同一下里，中间插不进别人的改动。
 * 存下以后左边跟不跟过去由方案的主人定，`open` = 他此刻看着的就是这份。
 */
function saveAgentEdit<R extends object>(
  documentId: string,
  designId: string,
  edit: (latest: LatestStoryboardPlan) => { next: LatestStoryboardPlan } | { reply: R },
): ({ saved: StoryboardDesign; next: StoryboardPlan } & OnScreen) | { reply: R | StoryboardRejectedReply } {
  const outcome: { step?: ReturnType<typeof edit> } = {}
  const saved = useWorkbenchStore.getState().editStoryboardPlan({ documentId, designId, syncSource: true }, latest => {
    const step = edit(latest)
    outcome.step = step
    return 'next' in step ? step.next : latest
  })
  const { step } = outcome
  if (!step) throw new Error('storyboard_design_missing')
  if ('reply' in step) return step
  if (saved) {
    useWorkbenchStore.getState().followStoryboardWrite(documentId, designId)
    return { saved, next: step.next, open: isOnScreen(designId) }
  }
  const rejected = explainRejection(step.next)
  if (rejected) return { reply: rejected }
  throw new Error('storyboard_design_save_rejected')
}

function applyOneStoryboardPatch<P extends StoryboardPlan>(
  workingPlan: P,
  shotId: string,
  patch: Record<string, unknown>,
  references: Record<string, Array<{ url: string }>> | undefined,
): { next: P } | { reply: ShotNotFoundReply | StoryboardRejectedReply } {
  let subject: PlanAnchor | PlanShot
  try {
    subject = patchStoryboardSubject(workingPlan, shotId, patch, references)
  } catch (error) {
    if (!(error instanceof StoryboardSubjectNotFoundError)) {
      const at = workingPlan.shots.findIndex(shot => stableShotId(shot) === shotId)
      const anchorAt = workingPlan.anchors.findIndex(anchor => anchor.id === shotId)
      const rejected = rejectionOfZod(error, at >= 0 ? `shots[${at}]` : anchorAt >= 0 ? `anchors[${anchorAt}]` : 'patch')
      if (rejected) return { reply: rejected }
      throw error
    }
    return { reply: { status: 'shot-not-found', shotId, shots: error.shots, anchorHoldsShotNumber: error.anchorHoldsShotNumber } }
  }
  const next: P = 'description' in subject
    ? { ...workingPlan, anchors: workingPlan.anchors.map(anchor => (anchor.id === shotId ? subject as PlanAnchor : anchor)) }
    : { ...workingPlan, shots: workingPlan.shots.map(shot => (stableShotId(shot) === shotId ? subject as PlanShot : shot)) }
  return { next }
}

/** 改一份 Agent 方案里的一镜或多镜（批量路径在副本上全量校验通过后单次写回，任一镜失败则整批零落盘、零 undo）。方案不存在就拒——绝不「顺手新建一份」。 */
export function patchAgentStoryboardDesign(data: Record<string, unknown>): ({ status: 'saved'; shotId: string } & EditReceipt) | ShotNotFoundReply | StoryboardRejectedReply | BatchPatchReply | StoryboardPatchRead | { status: 'validated' } {
  const { documentId, designId } = targetDocument(data.projectId, data.documentId, data.designId)
  assertProject(data.projectId as string)
  const design = findDocumentDesign(documentId, designId)
  if (!design) throw new Error('storyboard_design_missing')

  if (Array.isArray(data.inspectShots)) {
    return { status: 'inspected', updatedAt: design.updatedAt,
      rows: data.inspectShots.map(id => storyboardPatchBasis(design.plan, String(id))) }
  }
  if (data.expectedUpdate !== undefined && design.updatedAt !== data.expectedUpdate) {
    throw new Error('The storyboard changed during editing. Next: read it again and retry with the current shots.')
  }
  const graph = useGenerationCanvasStore.getState()
  const effects = (after: StoryboardPlan, shotIds: string[]): Omit<EditReceipt, 'open'> => {
    const rows = storyboardRows(after, shotIds)
    const bindings = rows.flatMap(row => rowNodes(designId, row).map(nodeId => ({ shotId: row.saved.shotId, nodeId })))
    const editEffects = generationEditEffects(data.projectId as string, bindings, graph, { before: design.plan, after })
    return { savedRows: rows.map(row => row.saved), ...(editEffects.length ? { editEffects } : {}) }
  }
  if (Array.isArray(data.patches)) {
    const patches = data.patches as unknown[]
    if (patches.length === 0) throw new Error('Invalid generation patch')
    const shotIds: string[] = []
    const result = saveAgentEdit<BatchPatchReply | { status: 'validated' }>(documentId, designId, latest => {
      let workingPlan = latest
      const failures: BatchPatchFailureItem[] = []
      for (const [index, rawEntry] of patches.entries()) {
        const entry = rawEntry && typeof rawEntry === 'object' && !Array.isArray(rawEntry) ? rawEntry as Record<string, unknown> : null
        const shotId = typeof entry?.shotId === 'string' && entry.shotId.trim() ? entry.shotId.trim() : ''
        if (!shotId) throw new Error('storyboard_shot_id_required')
        const patch = entry?.patch && typeof entry.patch === 'object' && !Array.isArray(entry.patch) ? entry.patch as Record<string, unknown> : null
        if (!patch) throw new Error('Invalid generation patch')
        const references = entry?.references as Record<string, Array<{ url: string }>> | undefined
        const step = applyOneStoryboardPatch(workingPlan, shotId, patch, references)
        if ('reply' in step) {
          if (step.reply.status === 'shot-not-found') {
            failures.push({ index, kind: 'shot-not-found', shotId: step.reply.shotId, shots: step.reply.shots, anchorHoldsShotNumber: step.reply.anchorHoldsShotNumber })
          } else {
            failures.push({ index, kind: 'rejected', shotId, issues: step.reply.issues })
          }
          continue
        }
        workingPlan = step.next
        shotIds.push(shotId)
      }
      if (failures.length > 0) return { reply: { status: 'batch-failed', failures } }
      if (data.validateOnly === true) return { reply: explainRejection(workingPlan) ?? { status: 'validated' } }
      return { next: workingPlan }
    })
    return 'reply' in result ? result.reply : { status: 'saved', open: result.open, shotIds, ...effects(result.next, shotIds) }
  }

  const shotId = typeof data.shotId === 'string' && data.shotId.trim() ? data.shotId.trim() : ''
  if (!shotId) throw new Error('storyboard_shot_id_required')
  const patch = data.patch && typeof data.patch === 'object' && !Array.isArray(data.patch) ? data.patch as Record<string, unknown> : null
  if (!patch) throw new Error('Invalid generation patch')
  const references = data.references as Record<string, Array<{ url: string }>> | undefined
  const result = saveAgentEdit(documentId, designId, latest => applyOneStoryboardPatch(latest, shotId, patch, references))
  return 'reply' in result ? result.reply : { status: 'saved', open: result.open, shotId, ...effects(result.next, [shotId]) }
}

/**
 * 在一份已有的 Agent 方案后面补镜头 / 参考卡（「先立角色、再补镜头」「再加两镜」）。方案不存在就拒，
 * 绝不新建。新行的 id 与镜号由分镜主体身份的唯一 owner 按**这份方案此刻的样子**发——主进程不知道
 * 用户在编辑器里又加删过什么，所以发号只能在方案正本这一侧做；发出的 id 原样回给主进程，模型据此改它们。
 */
export function extendAgentStoryboardDesign(data: Record<string, unknown>): (ReturnType<typeof storyboardSnapshot> & { status: 'saved'; added: AppendedStoryboardSubject[] } & OnScreen & SavedRows) | StoryboardRejectedReply {
  const { documentId, designId } = targetDocument(data.projectId, data.documentId, data.designId)
  assertProject(data.projectId as string)
  if (!Array.isArray(data.subjects) || data.subjects.length === 0) throw new Error('storyboard_subjects_required')
  const subjects: Array<PlanAnchor | PlanShot> = []
  for (const [position, value] of data.subjects.entries()) {
    try {
      subjects.push(value && typeof value === 'object' && 'description' in value ? planAnchorSchema.parse(value) as PlanAnchor : planShotSchema.parse(value) as PlanShot)
    } catch (error) {
      return rejectionOfZod(error, `subjects[${position}]`) ?? (() => { throw error })()
    }
  }
  const added: AppendedStoryboardSubject[] = []
  const result = saveAgentEdit<never>(documentId, designId, latest => {
    // 没人动过的起手式只是两行空格子：写进去，不接在空行后面。
    const base = isUntouchedStarterPlan(latest) ? { ...latest, shots: [] } : latest
    const appended = appendStoryboardSubjects(base, subjects, { assignIds: true })
    added.push(...appended.added)
    return { next: base.shots.length === 0 ? adoptSharedShotAspect(appended.plan) : appended.plan }
  })
  if ('reply' in result) return result.reply
  const { saved, open } = result
  return { status: 'saved', open, ...storyboardSnapshot(saved), added, savedRows: storyboardRows(saved.plan, added.map(row => row.id)).map(row => row.saved) }
}
