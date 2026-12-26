import type { ShotAddress } from '../../../../electron/shared/agentCapabilities/generationPlanSchemas'
import { generationShotEnvelopeOf } from '../../../../electron/shared/generationShotEnvelope'
import { inspectLandedReferences } from '../../capability/landedShotIntent'
import { nodeModelSelection } from '../../generationCanvas/agent/plannedNodeMeta'
import { checkDraftRows, type Basis, type DraftRow, type WriteFeedback } from '../../../../electron/shared/agentCapabilities/seenWrite'
import { planAnchorSchema, planShotSchema, reconcilePlanShotDurations, storyboardPlanSchema } from '../../../../electron/shared/storyboard/storyboardPlanSchema'
import { patchStoryboardSubject, storyboardRows, storyboardPatchBasis, type SavedStoryboardRows, type StoryboardPatchRead } from '../../../../electron/shared/storyboard/storyboardSubjectAdapter'
import {
  appendStoryboardSubjects, stableShotId, StoryboardSubjectNotFoundError, type AppendedStoryboardSubject,
} from '../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import type { PlanAnchor, PlanShot } from '../../../../electron/shared/storyboard/storyboardPlan'
import { withDefaultStoryboardAspect, type StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { totalDurationSec } from '../../generationCanvas/agent/storyboardPlanEdits'
import { selectCompositionAspectRatio } from '../../timeline/composition'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { generationEditEffects } from '../../generationCanvas/runner/generationEditEffects'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { CANDIDATE_META_KEYS } from '../../generationCanvas/agent/candidateNodeMeta'
import { findAnchorNode, findShotKeyframeNode, findShotNode } from './exec/storyboardNodeBinding'
import { useWorkbenchStore } from '../../workbenchStore'
import { ZodError } from 'zod'
import { issuesOfZodError, storyboardPlanIssues, type SchemaFieldIssue } from './storyboardDesignSchema'

// 保存失败时只翻译 store 的校验，方案已删等其他失败保持原错误。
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
function saveFailure(plan: StoryboardPlan): StoryboardRejectedReply {
  const rejected = explainRejection(plan)
  if (rejected) return rejected
  throw new Error('storyboard_design_save_rejected')
}

// 分镜正本随项目保存和撤销。只按请求中的文稿和方案 id 定位，不跟随活动页。
function targetDocument({ projectId, documentId, designId, seen }: Record<string, unknown>) {
  if (typeof projectId !== 'string' || typeof documentId !== 'string' || typeof designId !== 'string'
    || !projectId || !documentId || !designId) throw new Error('storyboard_target_required')
  const basis = seen as Basis | undefined
  assertProject(projectId, basis)
  return { documentId, designId, seen: basis }
}

function assertProject(projectId: string, seen?: Basis): void {
  const project = withProjectAction(current => current, () => { throw new Error('storyboard_project_unavailable') })
  project.assertCurrent()
  const { binding } = project
  if (binding.projectId !== projectId || (seen && (seen.origin.kind !== 'desktop'
    || seen.origin.scope.immutableProjectUuid !== binding.immutableProjectUuid
    || seen.origin.scope.projectGeneration !== binding.projectGeneration))) throw new Error('storyboard_project_changed')
}

function findDocumentDesign(documentId: string, designId: string) {
  return useWorkbenchStore.getState().storyboardDesignsByDocumentId[documentId]?.find(design => design.id === designId)
}

/** Check the request's named design against the live document before routing a command without a Run. */
export function hasAgentStoryboardDesign(data: Record<string, unknown>): boolean | ShotAddress[] {
  const store = useWorkbenchStore.getState()
  if (data.inspectTargets === true) {
    assertProject(data.projectId as string)
    const addresses: ShotAddress[] = store.workbenchDocuments.flatMap(({ id }) => (!data.documentId || id === data.documentId ? store.storyboardDesignsByDocumentId[id] ?? [] : []).flatMap(({ id: operationId, plan }) => {
      if (data.designId && data.designId !== operationId) return []
      const ids = [...plan.anchors.map(a => a.id), ...plan.shots.map(stableShotId)]
      return storyboardRows(plan, ids).map(row => {
        const { shotId, title } = generationShotEnvelopeOf(row.saved)
        return { operationId, sourceDocumentId: id, title, shotId, nodeIds: rowNodes(operationId, row) }
      })
    }))
    if (Array.isArray(data.canvasTargets)) {
      const { nodes } = useGenerationCanvasStore.getState()
      for (const { operationId, shotId, parameterKeys = [] } of data.canvasTargets as ShotAddress[]) {
        const node = nodes.find(item => item.meta?.productionRunId === operationId && item.meta.productionShotId === shotId)
        if (!node) continue
        const prior = node.meta?.[CANDIDATE_META_KEYS.candidateRevision]
        const parameters = Object.fromEntries(parameterKeys.map(key => ['parameters.' + key, node.meta?.[key]]))
        addresses.push({ operationId, shotId, nodeIds: [node.id], prior: typeof prior === 'number' ? prior : undefined,
          live: { prompt: node.prompt ?? '', title: node.title, ...inspectLandedReferences(node),
            ...nodeModelSelection(node.meta), ...parameters } })
      }
    }
    return addresses
  }
  const { documentId, designId } = targetDocument(data)
  return store.workbenchDocuments.some(document => document.id === documentId)
    && Boolean(findDocumentDesign(documentId, designId))
}

function rowNodes(designId: string, row: ReturnType<typeof storyboardRows>[number]) {
  const { nodes } = useGenerationCanvasStore.getState()
  return (row.kind === 'shot' ? [findShotNode(nodes, designId, row.shot), findShotKeyframeNode(nodes, designId, row.shot)]
    : [findAnchorNode(nodes, designId, row.anchor)]).flatMap(node => node ? [node.id] : [])
}

type SavedRows = { savedRows: SavedStoryboardRows; notice?: string }
type ChangedReply = { status: 'changed'; feedback: WriteFeedback }

function rowChanges(documentId: string, designId: string, plan: StoryboardPlan, seen?: Basis, before?: StoryboardPlan, ids?: string[]) {
  const changes: DraftRow[] = []
  const normalized = reconcilePlanShotDurations(plan)
  const rows = storyboardRows(normalized, ids ?? [...plan.anchors.map(a => a.id), ...plan.shots.map(stableShotId)])
  // A replacement includes omitted rows and defaults. A patch or append affects only its named rows.
  const split = ({ shots, anchors, ...header }: StoryboardPlan) => ({
    header, shot: new Map(shots.map(s => [stableShotId(s), s])), anchor: new Map(anchors.map(a => [a.id, a])),
  })
  const prior = before && split(before), next = split(normalized)
  if (!ids) changes.push({ target: ['plan', documentId, designId], before: prior?.header ?? {}, after: next.header })
  for (const kind of ['shot', 'anchor'] as const) {
    const keys = ids ? rows.filter(row => row.kind === kind).map(row => row.saved.shotId)
      : new Set([...(prior?.[kind].keys() ?? []), ...next[kind].keys()])
    for (const id of keys) changes.push({ target: [kind, documentId, designId, id],
      before: prior?.[kind].get(id) ?? {}, after: next[kind].get(id) ?? {} })
  }
  const check = checkDraftRows(changes, seen)
  if (check.status === 'changed') return check
  const savedRows = rows.map(({ saved }, index) => ({ ...saved, written: check.written.filter(({ target }) =>
    target[0] === 'plan' ? index === 0 : target[0] === saved.role && target.at(-1) === saved.shotId) }))
  return { status: 'ready' as const, rows, receipt: { savedRows, ...(check.notice ? { notice: check.notice } : {}) } }
}

function storyboardSnapshot(design: { id: string; plan: StoryboardPlan }) {
  return { designId: design.id, plan: design.plan, durationSeconds: totalDurationSec(design.plan.shots) }
}

export function readAgentStoryboardDesign(data: Record<string, unknown>) {
  const { documentId, designId } = targetDocument(data)
  const design = findDocumentDesign(documentId, designId)
  if (!design) throw new Error('storyboard_design_missing')
  return storyboardSnapshot(design)
}

/** 建或整份替换一份 Agent 方案。替换只在模型**指名**了已有 id 时发生。 */
export function upsertAgentStoryboardDesign(data: Record<string, unknown>): ({ status: 'saved'; designId: string } & SavedRows) | StoryboardRejectedReply | ChangedReply {
  const { documentId, designId, seen } = targetDocument(data)
  // 谁发起的由主进程按用户那句话的目标显式给出；缺了或不认识就拒——不在这里猜。
  if (data.initiator !== 'user' && data.initiator !== 'agent') throw new Error('storyboard_initiator_required')
  const parsedPlan = storyboardPlanSchema.safeParse(data.plan)
  if (!parsedPlan.success) return rejectionOfZod(parsedPlan.error) ?? (() => { throw parsedPlan.error })()
  const plan = parsedPlan.data as StoryboardPlan
  const store = useWorkbenchStore.getState()
  if (!store.workbenchDocuments.some(document => document.id === documentId)) throw new Error('storyboard_document_missing')
  const existing = findDocumentDesign(documentId, designId)
  const createdPlan = existing ? plan : withDefaultStoryboardAspect(plan, selectCompositionAspectRatio(store))
  const result = rowChanges(documentId, designId, createdPlan, seen, existing?.plan)
  if (result.status === 'changed') return result
  const saved = existing
    ? store.setStoryboardPlan(plan, documentId, designId, true)
    : store.addStoryboardDesign({ initiator: data.initiator, documentId, source: createdPlan, identity: { id: designId, title: createdPlan.title } })
  if (!saved) return saveFailure(plan)
  if (saved.id !== designId) throw new Error('storyboard_design_save_rejected')
  return { status: 'saved', designId, ...result.receipt }
}

/** 改一镜时按 id 没找到那一行：回给主进程真实的镜头清单，由它如实告诉模型（不是一个看不懂的异常）。 */
type ShotNotFoundReply = { status: 'shot-not-found'; shotId: string; shots: ReadonlyArray<{ id: string; row: number }>; anchorHoldsShotNumber: boolean }
type BatchPatchFailureItem =
  | ({ index: number } & Omit<ShotNotFoundReply, 'status'> & { kind: 'shot-not-found' })
  | { index: number; shotId: string; kind: 'rejected'; issues: SchemaFieldIssue[] }
type EditReceipt = SavedRows & { editEffects?: ReturnType<typeof generationEditEffects> }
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
export function patchAgentStoryboardDesign(data: Record<string, unknown>): ({ status: 'saved'; shotId: string } & EditReceipt) | ShotNotFoundReply | StoryboardRejectedReply | BatchPatchReply | StoryboardPatchRead | { status: 'validated' } | ChangedReply {
  const { documentId, designId, seen } = targetDocument(data)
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
  const batch = Array.isArray(data.patches)
  const entries = Array.isArray(data.patches) ? data.patches : [data]
  if (!entries.length) throw new Error('Invalid generation patch')
  let plan = design.plan
  const shotIds: string[] = []
  const failures: BatchPatchFailureItem[] = []
  for (const [index, entry] of entries.entries()) {
    const shotId = typeof entry?.shotId === 'string' ? entry.shotId.trim() : ''
    if (!shotId) throw new Error('storyboard_shot_id_required')
    if (!entry.patch || typeof entry.patch !== 'object' || Array.isArray(entry.patch)) throw new Error('Invalid generation patch')
    const step = applyOneStoryboardPatch(plan, shotId, entry.patch, entry.references)
    if (!step.ok) {
      if (!batch) return step.reply
      if (step.reply.status === 'shot-not-found') {
        const { status: kind, ...details } = step.reply
        failures.push({ index, kind, ...details })
      } else failures.push({ index, kind: 'rejected', shotId, issues: step.reply.issues })
    } else {
      plan = step.next
      shotIds.push(shotId)
    }
  }
  if (failures.length) return { status: 'batch-failed', failures }
  const result = rowChanges(documentId, designId, plan, seen, design.plan, shotIds)
  if (result.status === 'changed') return result
  if (data.validateOnly === true) return explainRejection(plan) ?? { status: 'validated' }
  const graph = useGenerationCanvasStore.getState()
  const saved = store.setStoryboardPlan(plan, documentId, designId, true)
  if (!saved) return saveFailure(plan)
  const bindings = result.rows.flatMap(row => rowNodes(designId, row).map(nodeId => ({ shotId: row.saved.shotId, nodeId })))
  const editEffects = generationEditEffects(data.projectId as string, bindings, graph, { before: design.plan, after: saved.plan })
  const receipt = { ...result.receipt, ...(editEffects.length ? { editEffects } : {}) }
  return batch ? { status: 'saved', shotIds, ...receipt } : { status: 'saved', shotId: shotIds[0]!, ...receipt }
}

// 补镜只由实时方案发号。回传新增行的写入依据和整份方案的预览快照。
export function extendAgentStoryboardDesign(data: Record<string, unknown>): (ReturnType<typeof storyboardSnapshot> & { status: 'saved'; added: AppendedStoryboardSubject[] } & SavedRows) | StoryboardRejectedReply | ChangedReply {
  const { documentId, designId, seen } = targetDocument(data)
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
  const result = rowChanges(documentId, designId, plan, seen, design.plan, added.map(row => row.id))
  if (result.status === 'changed') return result
  const saved = store.setStoryboardPlan(plan, documentId, designId, true)
  if (!saved) return saveFailure(plan)
  return { status: 'saved', ...storyboardSnapshot(saved), added, ...result.receipt }
}
