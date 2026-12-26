import type { ShotAddress } from '../../../../electron/shared/agentCapabilities/generationPlanSchemas'
import { planAnchorSchema, planShotSchema, storyboardPlanSchema } from '../../../../electron/shared/storyboard/storyboardPlanSchema'
import { patchStoryboardSubject, storyboardRows, storyboardPatchBasis, type SavedStoryboardRows, type StoryboardPatchRead } from '../../../../electron/shared/storyboard/storyboardSubjectAdapter'
import {
  appendStoryboardSubjects, stableShotId, StoryboardSubjectNotFoundError, type AppendedStoryboardSubject,
} from '../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import type { PlanAnchor, PlanShot } from '../../../../electron/shared/storyboard/storyboardPlan'
import { isUntouchedStarterPlan, withDefaultStoryboardAspect, type StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { totalDurationSec } from '../../generationCanvas/agent/storyboardPlanEdits'
import { planDefaultAspect } from '../../generationCanvas/agent/storyboardShotScope'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { generationEditEffects } from '../../generationCanvas/runner/generationEditEffects'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { findAnchorNode, findShotKeyframeNode, findShotNode } from './exec/storyboardNodeBinding'
import { useWorkbenchStore } from '../../workbenchStore'
import { defaultAspectOfWrittenPlan } from '../../workbenchDocumentSlice'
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
  // 谁发起的由主进程按用户那句话的目标显式给出；缺了或不认识就拒。翻不翻左边由方案的主人定（followAssistant），这里不判。
  if (data.initiator !== 'user' && data.initiator !== 'agent') throw new Error('storyboard_initiator_required')
  assertProject(data.projectId as string)
  const parsedPlan = storyboardPlanSchema.safeParse(data.plan)
  if (!parsedPlan.success) return rejectionOfZod(parsedPlan.error) ?? (() => { throw parsedPlan.error })()
  const plan = parsedPlan.data as StoryboardPlan
  const store = useWorkbenchStore.getState()
  if (!store.workbenchDocuments.some(document => document.id === documentId)) throw new Error('storyboard_document_missing')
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

function applyOneStoryboardPatch(
  workingPlan: StoryboardPlan,
  shotId: string,
  patch: Record<string, unknown>,
  references: Record<string, Array<{ url: string }>> | undefined,
): { ok: true; next: StoryboardPlan } | { ok: false; reply: ShotNotFoundReply | StoryboardRejectedReply } {
  let subject: PlanAnchor | PlanShot
  try {
    subject = patchStoryboardSubject(workingPlan, shotId, patch, references)
  } catch (error) {
    if (!(error instanceof StoryboardSubjectNotFoundError)) {
      const at = workingPlan.shots.findIndex(shot => stableShotId(shot) === shotId)
      const anchorAt = workingPlan.anchors.findIndex(anchor => anchor.id === shotId)
      const rejected = rejectionOfZod(error, at >= 0 ? `shots[${at}]` : anchorAt >= 0 ? `anchors[${anchorAt}]` : 'patch')
      if (rejected) return { ok: false, reply: rejected }
      throw error
    }
    return { ok: false, reply: { status: 'shot-not-found', shotId, shots: error.shots, anchorHoldsShotNumber: error.anchorHoldsShotNumber } }
  }
  const next: StoryboardPlan = 'description' in subject
    ? { ...workingPlan, anchors: workingPlan.anchors.map(anchor => (anchor.id === shotId ? subject as PlanAnchor : anchor)) }
    : { ...workingPlan, shots: workingPlan.shots.map(shot => (stableShotId(shot) === shotId ? subject as PlanShot : shot)) }
  return { ok: true, next }
}

/** 改一份 Agent 方案里的一镜或多镜（批量路径在副本上全量校验通过后单次写回，任一镜失败则整批零落盘、零 undo）。方案不存在就拒——绝不「顺手新建一份」。 */
export function patchAgentStoryboardDesign(data: Record<string, unknown>): ({ status: 'saved'; shotId: string } & EditReceipt) | ShotNotFoundReply | StoryboardRejectedReply | BatchPatchReply | StoryboardPatchRead | { status: 'validated' } {
  const { documentId, designId } = targetDocument(data.projectId, data.documentId, data.designId)
  assertProject(data.projectId as string)
  const store = useWorkbenchStore.getState()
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
    if (data.patches.length === 0) throw new Error('Invalid generation patch')
    let workingPlan = design.plan
    const shotIds: string[] = []
    const failures: BatchPatchFailureItem[] = []
    for (const [index, rawEntry] of data.patches.entries()) {
      const entry = rawEntry && typeof rawEntry === 'object' && !Array.isArray(rawEntry) ? rawEntry as Record<string, unknown> : null
      const shotId = typeof entry?.shotId === 'string' && entry.shotId.trim() ? entry.shotId.trim() : ''
      if (!shotId) throw new Error('storyboard_shot_id_required')
      const patch = entry?.patch && typeof entry.patch === 'object' && !Array.isArray(entry.patch) ? entry.patch as Record<string, unknown> : null
      if (!patch) throw new Error('Invalid generation patch')
      const references = entry?.references as Record<string, Array<{ url: string }>> | undefined
      const step = applyOneStoryboardPatch(workingPlan, shotId, patch, references)
      if (!step.ok) {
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
    if (failures.length > 0) return { status: 'batch-failed', failures }
    if (data.validateOnly === true) return explainRejection(workingPlan) ?? { status: 'validated' }
    if (!store.setStoryboardPlan(workingPlan, documentId, designId, true)) {
      const rejected = explainRejection(workingPlan)
      if (rejected) return rejected
      throw new Error('storyboard_design_save_rejected')
    }
    store.followStoryboardWrite(documentId, designId)
    return { status: 'saved', open: isOnScreen(designId), shotIds, ...effects(workingPlan, shotIds) }
  }

  const shotId = typeof data.shotId === 'string' && data.shotId.trim() ? data.shotId.trim() : ''
  if (!shotId) throw new Error('storyboard_shot_id_required')
  const patch = data.patch && typeof data.patch === 'object' && !Array.isArray(data.patch) ? data.patch as Record<string, unknown> : null
  if (!patch) throw new Error('Invalid generation patch')
  const references = data.references as Record<string, Array<{ url: string }>> | undefined
  const step = applyOneStoryboardPatch(design.plan, shotId, patch, references)
  if (!step.ok) return step.reply
  if (!store.setStoryboardPlan(step.next, documentId, designId, true)) {
    const rejected = explainRejection(step.next)
    if (rejected) return rejected
    throw new Error('storyboard_design_save_rejected')
  }
  store.followStoryboardWrite(documentId, designId)
  return { status: 'saved', open: isOnScreen(designId), shotId, ...effects(step.next, [shotId]) }
}

/** 参考卡先落时整片画幅只是默认值；第一批镜头说了同一个画幅，整片就是它——不然三镜都写着竖屏，整片却标横屏、预览也是横的。 */
function filmAspectFromFirstShots(plan: StoryboardPlan): StoryboardPlan {
  const said = planDefaultAspect({ title: '', anchors: [], shots: plan.shots })
  return said ? { ...plan, aspectRatio: said } : plan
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
  const store = useWorkbenchStore.getState()
  const design = findDocumentDesign(documentId, designId)
  if (!design) throw new Error('storyboard_design_missing')
  // 没人动过的起手式只是两行空格子：写进去，不接在空行后面。
  const base = isUntouchedStarterPlan(design.plan) ? { ...design.plan, shots: [] } : design.plan
  const appended = appendStoryboardSubjects(base, subjects, { assignIds: true })
  const { added } = appended
  const plan = base.shots.length === 0 ? filmAspectFromFirstShots(appended.plan) : appended.plan
  const saved = store.setStoryboardPlan(plan, documentId, designId, true)
  if (!saved) {
    const rejected = explainRejection(plan)
    if (rejected) return rejected
    throw new Error('storyboard_design_save_rejected')
  }
  store.followStoryboardWrite(documentId, designId)
  return { status: 'saved', open: isOnScreen(designId), ...storyboardSnapshot(saved), added, savedRows: storyboardRows(saved.plan, added.map(row => row.id)).map(row => row.saved) }
}
