import { planAnchorSchema, planShotSchema, storyboardPlanSchema } from '../../../../electron/shared/storyboard/storyboardPlanSchema'
import { patchStoryboardSubject } from '../../../../electron/shared/storyboard/storyboardSubjectAdapter'
import {
  appendStoryboardSubjects, stableShotId, storyboardSubjectAt, StoryboardSubjectNotFoundError, type AppendedStoryboardSubject,
} from '../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import {
  createSeenBaselineStore,
  DEFAULT_STORYBOARD_SEEN_SESSION,
  formatOtherChangedNotice,
  formatOverwrittenNotice,
  formatTargetChangedNotice,
  formatUnseenMustReadNotice,
  judgeSeenWriteAdmission,
  storyboardPatchTargetFields,
  storyboardSubjectFieldDigests,
  storyboardSubjectSeenKey,
  type SeenWriteBaseline,
} from '../../../../electron/shared/agentCapabilities/seenWriteAdmission'
import type { PlanAnchor, PlanShot } from '../../../../electron/shared/storyboard/storyboardPlan'
import { withDefaultStoryboardAspect, type StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { selectCompositionAspectRatio } from '../../timeline/composition'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../../workbenchStore'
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

/** 会话级分镜已见基线：由宿主在起草、补镜、改镜和读取时自动维护，不让模型填版本号。 */
const storyboardSeenBaselines = createSeenBaselineStore()

function seenSessionOf(data: Record<string, unknown>): string {
  return typeof data.seenSessionId === 'string' && data.seenSessionId.trim()
    ? data.seenSessionId.trim()
    : DEFAULT_STORYBOARD_SEEN_SESSION
}

function seenOriginOf(data: Record<string, unknown>): 'in-app' | 'external' {
  return data.seenOrigin === 'external' ? 'external' : 'in-app'
}

function baselineForSubject(seenOrigin: 'in-app' | 'external', key: string): SeenWriteBaseline {
  if (seenOrigin === 'in-app' || storyboardSeenBaselines.has(key)) {
    return storyboardSeenBaselines.getBaseline(key)
  }
  return { kind: 'external-unseen' }
}

function subjectIdOf(subject: PlanAnchor | PlanShot): string {
  return 'description' in subject ? subject.id : stableShotId(subject)
}

function findSubject(plan: StoryboardPlan, shotId: string): PlanAnchor | PlanShot | undefined {
  const found = storyboardSubjectAt(plan, shotId)
  if (found.kind === 'missing') return undefined
  return found.kind === 'anchor' ? found.anchor : found.shot
}

function recordPlanWritten(sessionId: string, projectId: string, documentId: string, designId: string, plan: StoryboardPlan): void {
  for (const shot of plan.shots) {
    storyboardSeenBaselines.recordWrite(
      storyboardSubjectSeenKey(sessionId, projectId, documentId, designId, stableShotId(shot)),
      storyboardSubjectFieldDigests(shot as unknown as Readonly<Record<string, unknown>>),
    )
  }
  for (const anchor of plan.anchors) {
    storyboardSeenBaselines.recordWrite(
      storyboardSubjectSeenKey(sessionId, projectId, documentId, designId, anchor.id),
      storyboardSubjectFieldDigests(anchor as unknown as Readonly<Record<string, unknown>>),
    )
  }
}

export function recordStoryboardDesignSeen(
  projectId: string,
  documentId: string,
  designId: string,
  plan: StoryboardPlan,
  sessionId = DEFAULT_STORYBOARD_SEEN_SESSION,
): void {
  for (const subject of [...plan.shots, ...plan.anchors]) {
    storyboardSeenBaselines.recordSeen(
      storyboardSubjectSeenKey(sessionId, projectId, documentId, designId, subjectIdOf(subject)),
      { digests: storyboardSubjectFieldDigests(subject as unknown as Readonly<Record<string, unknown>>), truncated: false },
    )
  }
}

export function resetStoryboardSeenBaselinesForTest(): void {
  storyboardSeenBaselines.clear()
}

/** Check the request's named design against the live document before routing a command without a Run. */
export function hasAgentStoryboardDesign(data: Record<string, unknown>): boolean {
  const { documentId, designId } = targetDocument(data.projectId, data.documentId, data.designId)
  assertProject(data.projectId as string)
  const store = useWorkbenchStore.getState()
  return store.workbenchDocuments.some(document => document.id === documentId)
    && Boolean(findDocumentDesign(documentId, designId))
}

/** 建或整份替换一份 Agent 方案。替换只在模型**指名**了已有 id 时发生。 */
export function upsertAgentStoryboardDesign(data: Record<string, unknown>): { status: 'saved'; designId: string } | StoryboardRejectedReply {
  const { documentId, designId } = targetDocument(data.projectId, data.documentId, data.designId)
  // 谁发起的由主进程按用户那句话的目标显式给出；缺了或不认识就拒——不在这里猜。
  if (data.initiator !== 'user' && data.initiator !== 'agent') throw new Error('storyboard_initiator_required')
  assertProject(data.projectId as string)
  const parsedPlan = storyboardPlanSchema.safeParse(data.plan)
  if (!parsedPlan.success) return rejectionOfZod(parsedPlan.error) ?? (() => { throw parsedPlan.error })()
  const plan = parsedPlan.data as StoryboardPlan
  const store = useWorkbenchStore.getState()
  if (!store.workbenchDocuments.some(document => document.id === documentId)) throw new Error('storyboard_document_missing')
  const existing = findDocumentDesign(documentId, designId)
  const createdPlan = existing ? plan : withDefaultStoryboardAspect(plan, selectCompositionAspectRatio(store))
  const saved = existing
    ? store.setStoryboardPlan(plan, documentId, designId, true)
    : store.addStoryboardDesign({ initiator: data.initiator, documentId, source: createdPlan, identity: { id: designId, title: createdPlan.title } })
  if (!saved) { const rejected = explainRejection(plan); if (rejected) return rejected }
  if (!saved || saved.id !== designId) throw new Error('storyboard_design_save_rejected')
  recordPlanWritten(seenSessionOf(data), data.projectId as string, documentId, designId, saved.plan as StoryboardPlan)
  return { status: 'saved', designId }
}

/** 改一镜时按 id 没找到那一行：回给主进程真实的镜头清单，由它如实告诉模型（不是一个看不懂的异常）。 */
type ShotNotFoundReply = { status: 'shot-not-found'; shotId: string; shots: ReadonlyArray<{ id: string; row: number }>; anchorHoldsShotNumber: boolean }
type StaleFieldReply = {
  status: 'stale-field'
  shotId: string
  changedFields: string[]
  current: PlanAnchor | PlanShot
  message: string
}
type PatchReceiptMeta = {
  notice?: string
  otherChangedFields?: string[]
  otherChangedValues?: Record<string, unknown>
  overwrittenFields?: string[]
}
type BatchPatchFailureItem =
  | ({ index: number } & Omit<ShotNotFoundReply, 'status'> & { kind: 'shot-not-found' })
  | ({ index: number } & Omit<StaleFieldReply, 'status'> & { kind: 'stale-field' })
  | { index: number; shotId: string; kind: 'rejected'; issues: SchemaFieldIssue[] }
type BatchPatchReply =
  | ({ status: 'saved'; shotIds: string[] } & PatchReceiptMeta)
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

function patchReceiptMeta(
  otherChangedFields: readonly string[],
  otherChangedValues: Readonly<Record<string, unknown>>,
  overwrittenFields: readonly string[],
): PatchReceiptMeta {
  const notices: string[] = []
  if (otherChangedFields.length > 0) notices.push(formatOtherChangedNotice(otherChangedFields))
  if (overwrittenFields.length > 0) notices.push(formatOverwrittenNotice(overwrittenFields))
  return {
    ...(notices.length > 0 ? { notice: notices.join('；') } : {}),
    ...(otherChangedFields.length > 0 ? { otherChangedFields: [...otherChangedFields], otherChangedValues: { ...otherChangedValues } } : {}),
    ...(overwrittenFields.length > 0 ? { overwrittenFields: [...overwrittenFields] } : {}),
  }
}

/** 改一份 Agent 方案里的一镜或多镜（批量路径在副本上全量校验通过后单次写回，任一镜失败则整批零落盘、零 undo）。方案不存在就拒——绝不「顺手新建一份」。 */
export function patchAgentStoryboardDesign(data: Record<string, unknown>): ({ status: 'saved'; shotId: string } & PatchReceiptMeta) | ShotNotFoundReply | StaleFieldReply | StoryboardRejectedReply | BatchPatchReply {
  const { documentId, designId } = targetDocument(data.projectId, data.documentId, data.designId)
  const projectId = data.projectId as string
  const sessionId = seenSessionOf(data)
  const seenOrigin = seenOriginOf(data)
  assertProject(projectId)
  const store = useWorkbenchStore.getState()
  const design = findDocumentDesign(documentId, designId)
  if (!design) throw new Error('storyboard_design_missing')

  const checkSeenForEntry = (
    liveSubject: PlanAnchor | PlanShot,
    shotId: string,
    patch: Record<string, unknown>,
    hasReferences: boolean,
  ):
    | { ok: true; otherChangedFields: readonly string[]; otherChangedValues: Record<string, unknown>; overwrittenFields: readonly string[] }
    | { ok: false; stale: StaleFieldReply } => {
    const liveRecord = liveSubject as unknown as Readonly<Record<string, unknown>>
    const key = storyboardSubjectSeenKey(sessionId, projectId, documentId, designId, shotId)
    const baseline = baselineForSubject(seenOrigin, key)
    const currentDigests = storyboardSubjectFieldDigests(liveRecord)
    const targetFields = storyboardPatchTargetFields(patch, liveRecord, hasReferences)
    const verdict = judgeSeenWriteAdmission({ baseline, currentDigests, targetFields })
    if (!verdict.ok) {
      // 把当前最新内容回给模型，同时把宿主已见基线更新为这一份，让模型下一轮顺着新内容改。
      storyboardSeenBaselines.recordSeen(key, { digests: currentDigests, truncated: false })
      return {
        ok: false,
        stale: {
          status: 'stale-field',
          shotId,
          changedFields: [...verdict.changedFields],
          current: structuredClone(liveSubject),
          message: verdict.reason === 'unseen_must_read_first'
            ? formatUnseenMustReadNotice(verdict.changedFields)
            : formatTargetChangedNotice(verdict.changedFields),
        },
      }
    }
    const otherChangedValues: Record<string, unknown> = {}
    for (const field of verdict.otherChangedFields) {
      otherChangedValues[field] = liveRecord[field]
    }
    return { ok: true, otherChangedFields: verdict.otherChangedFields, otherChangedValues, overwrittenFields: verdict.overwrittenFields }
  }

  if (Array.isArray(data.patches)) {
    if (data.patches.length === 0) throw new Error('Invalid generation patch')
    let workingPlan = design.plan
    const shotIds: string[] = []
    const failures: BatchPatchFailureItem[] = []
    const otherChangedSet = new Set<string>()
    const otherChangedValues: Record<string, unknown> = {}
    const overwrittenSet = new Set<string>()
    const targetFieldsByShot = new Map<string, Set<string>>()
    const parsedEntries: Array<{ index: number; shotId: string; patch: Record<string, unknown>; references?: Record<string, Array<{ url: string }>> }> = []
    for (const [index, rawEntry] of data.patches.entries()) {
      const entry = rawEntry && typeof rawEntry === 'object' && !Array.isArray(rawEntry) ? rawEntry as Record<string, unknown> : null
      const shotId = typeof entry?.shotId === 'string' && entry.shotId.trim() ? entry.shotId.trim() : ''
      if (!shotId) throw new Error('storyboard_shot_id_required')
      const patch = entry?.patch && typeof entry.patch === 'object' && !Array.isArray(entry.patch) ? entry.patch as Record<string, unknown> : null
      if (!patch) throw new Error('Invalid generation patch')
      const references = entry?.references as Record<string, Array<{ url: string }>> | undefined
      parsedEntries.push({ index, shotId, patch, references })
      const liveSubject = findSubject(design.plan, shotId)
      if (liveSubject) {
        const fields = targetFieldsByShot.get(shotId) ?? new Set<string>()
        for (const field of storyboardPatchTargetFields(patch, liveSubject as unknown as Readonly<Record<string, unknown>>, Boolean(references))) {
          fields.add(field)
        }
        targetFieldsByShot.set(shotId, fields)
      }
    }
    const checkedLiveSubjects = new Set<string>()
    for (const { index, shotId, patch, references } of parsedEntries) {
      const liveSubject = findSubject(design.plan, shotId)
      if (liveSubject && !checkedLiveSubjects.has(shotId)) {
        checkedLiveSubjects.add(shotId)
        const liveRecord = liveSubject as unknown as Readonly<Record<string, unknown>>
        const key = storyboardSubjectSeenKey(sessionId, projectId, documentId, designId, shotId)
        const baseline = baselineForSubject(seenOrigin, key)
        const currentDigests = storyboardSubjectFieldDigests(liveRecord)
        const unionTargetFields = Array.from(targetFieldsByShot.get(shotId) ?? [])
        const verdict = judgeSeenWriteAdmission({ baseline, currentDigests, targetFields: unionTargetFields })
        if (!verdict.ok) {
          storyboardSeenBaselines.recordSeen(key, { digests: currentDigests, truncated: false })
          failures.push({
            index,
            kind: 'stale-field',
            shotId,
            changedFields: [...verdict.changedFields],
            current: structuredClone(liveSubject),
            message: verdict.reason === 'unseen_must_read_first'
              ? formatUnseenMustReadNotice(verdict.changedFields)
              : formatTargetChangedNotice(verdict.changedFields),
          })
          continue
        }
        for (const field of verdict.otherChangedFields) {
          otherChangedSet.add(field)
          otherChangedValues[field] = liveRecord[field]
        }
        for (const field of verdict.overwrittenFields) overwrittenSet.add(field)
      }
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
    const saved = store.setStoryboardPlan(workingPlan, documentId, designId, true)
    if (!saved) {
      const rejected = explainRejection(workingPlan)
      if (rejected) return rejected
      throw new Error('storyboard_design_save_rejected')
    }
    const savedPlan = saved.plan as StoryboardPlan
    for (const id of new Set(shotIds)) {
      const savedSubject = findSubject(savedPlan, id)
      if (savedSubject) {
        storyboardSeenBaselines.recordWrite(
          storyboardSubjectSeenKey(sessionId, projectId, documentId, designId, id),
          storyboardSubjectFieldDigests(savedSubject as unknown as Readonly<Record<string, unknown>>),
        )
      }
    }
    return { status: 'saved', shotIds, ...patchReceiptMeta(Array.from(otherChangedSet), otherChangedValues, Array.from(overwrittenSet)) }
  }

  const shotId = typeof data.shotId === 'string' && data.shotId.trim() ? data.shotId.trim() : ''
  if (!shotId) throw new Error('storyboard_shot_id_required')
  const patch = data.patch && typeof data.patch === 'object' && !Array.isArray(data.patch) ? data.patch as Record<string, unknown> : null
  if (!patch) throw new Error('Invalid generation patch')
  const references = data.references as Record<string, Array<{ url: string }>> | undefined
  const liveSubject = findSubject(design.plan, shotId)
  let receiptMeta: PatchReceiptMeta = {}
  if (liveSubject) {
    const admission = checkSeenForEntry(liveSubject, shotId, patch, Boolean(references))
    if (!admission.ok) return admission.stale
    receiptMeta = patchReceiptMeta(admission.otherChangedFields, admission.otherChangedValues, admission.overwrittenFields)
  }
  const step = applyOneStoryboardPatch(design.plan, shotId, patch, references)
  if (!step.ok) return step.reply
  const saved = store.setStoryboardPlan(step.next, documentId, designId, true)
  if (!saved) {
    const rejected = explainRejection(step.next)
    if (rejected) return rejected
    throw new Error('storyboard_design_save_rejected')
  }
  const savedSubject = findSubject(saved.plan as StoryboardPlan, shotId)
  if (savedSubject) {
    storyboardSeenBaselines.recordWrite(
      storyboardSubjectSeenKey(sessionId, projectId, documentId, designId, shotId),
      storyboardSubjectFieldDigests(savedSubject as unknown as Readonly<Record<string, unknown>>),
    )
  }
  return { status: 'saved', shotId, ...receiptMeta }
}

/**
 * 在一份已有的 Agent 方案后面补镜头 / 参考卡（「先立角色、再补镜头」「再加两镜」）。方案不存在就拒，
 * 绝不新建。新行的 id 与镜号由分镜主体身份的唯一 owner 按**这份方案此刻的样子**发——主进程不知道
 * 用户在编辑器里又加删过什么，所以发号只能在方案正本这一侧做；发出的 id 原样回给主进程，模型据此改它们。
 */
export function extendAgentStoryboardDesign(data: Record<string, unknown>): { status: 'saved'; designId: string; added: AppendedStoryboardSubject[] } | StoryboardRejectedReply {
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
  const { plan, added } = appendStoryboardSubjects(design.plan, subjects, { assignIds: true })
  const saved = store.setStoryboardPlan(plan, documentId, designId, true)
  if (!saved) {
    const rejected = explainRejection(plan)
    if (rejected) return rejected
    throw new Error('storyboard_design_save_rejected')
  }
  const savedPlan = saved.plan as StoryboardPlan
  const sessionId = seenSessionOf(data)
  for (const item of added) {
    const savedSubject = findSubject(savedPlan, item.id)
    if (savedSubject) {
      storyboardSeenBaselines.recordWrite(
        storyboardSubjectSeenKey(sessionId, data.projectId as string, documentId, designId, item.id),
        storyboardSubjectFieldDigests(savedSubject as unknown as Readonly<Record<string, unknown>>),
      )
    }
  }
  return { status: 'saved', designId, added }
}
