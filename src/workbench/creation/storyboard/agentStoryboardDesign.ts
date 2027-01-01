import type { ShotAddress } from '../../../../electron/shared/agentCapabilities/generationPlanSchemas'
import { makeChangeId } from '../../../../electron/shared/agentCapabilities/changeId'
import { storyboardAskSchema } from '../../../../electron/shared/agentCapabilities/generationInvocationContext'
import { generationShotEnvelopeOf } from '../../../../electron/shared/generationShotEnvelope'
import { canvasOfferTarget, landedNodeLive, landedOriginals } from '../../capability/landedShotIntent'
import { checkDraftRows, stamp, type Basis, type DraftRow, type WriteFeedback } from '../../../../electron/shared/agentCapabilities/seenWrite'
import { planAnchorSchema, planShotSchema, reconcilePlanShotDurations, storyboardPlanSchema } from '../../../../electron/shared/storyboard/storyboardPlanSchema'
import { migrateLegacyShotKeyframeInput } from '../../../../electron/shared/storyboard/shotFrames'
import { patchStoryboardSubject, storyboardRows, storyboardPatchBasis, type SavedStoryboardRows, type StoryboardProjection, type StoryboardPatchRead } from '../../../../electron/shared/storyboard/storyboardSubjectAdapter'
import {
  appendStoryboardSubjects, stableShotId, StoryboardSubjectNotFoundError, type AppendedStoryboardSubject,
} from '../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import type { PlanAnchor, PlanShot } from '../../../../electron/shared/storyboard/storyboardPlan'
import { isAnchorFrozen } from '../../../../electron/shared/canvas/anchorBible'
import { isUntouchedStarterPlan, type StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { duplicateShotAt, moveShot, removeAnchor, shotPositionOf, totalDurationSec, updateTitle, type LatestStoryboardPlan } from '../../generationCanvas/agent/storyboardPlanEdits'
import { withoutStoryboardRows } from './storyboardDeleteUndo'
import { withDefaultStoryboardAspect } from '../../generationCanvas/agent/storyboardShotScope'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { generationEditEffects } from '../../generationCanvas/runner/generationEditEffects'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { projectShotOntoNodeByPlanMode } from './exec/storyboardProjection'
import { overriddenShotFields } from '../../generationCanvas/model/storyboardOverrides'
import { MODEL_IDENTITY_META_KEYS, nodeModelSelection } from '../../../../electron/shared/canvas/plannedNodeMeta'
import { ASPECT_EXPLICIT_META_KEY } from '../../../../electron/shared/canvas/aspectExplicit'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { CANDIDATE_META_KEYS } from '../../generationCanvas/agent/candidateNodeMeta'
import { findAnchorNode, findShotKeyframeNode, findShotNode, findUniqueShotNode, findUniqueAnchorNode, originalCards, presentationTarget } from './exec/storyboardNodeBinding'
import { useWorkbenchStore } from '../../workbenchStore'
import { defaultAspectOfWrittenPlan } from '../../workbenchDocumentSlice'
import type { StoryboardDesign } from '../../workbenchTypes'
import { ZodError } from 'zod'
import { issuesOfZodError, storyboardPlanIssues, type SchemaFieldIssue } from './storyboardDesignSchema'

// 保存失败时只翻译 store 的校验，方案已删等其他失败保持原错误。
type StoryboardRejectedReply = { status: 'rejected'; issues: SchemaFieldIssue[] }
/** 模型给的方案 / 镜头过不了严格解析：同样回「哪个字段、要什么」，不让裸 zod 原文出去。 */
function rejectionOfZod(error: unknown, prefix = '', input?: unknown): StoryboardRejectedReply | null {
  if (!(error instanceof ZodError)) return null
  const issues = issuesOfZodError(error.issues, input).map(issue => (prefix ? { ...issue, path: `${prefix}.${issue.path}` } : issue))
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
    const { nodes } = useGenerationCanvasStore.getState()
    const named = store.workbenchDocuments.flatMap(({ id }) => (!data.documentId || id === data.documentId ? store.storyboardDesignsByDocumentId[id] ?? [] : [])
      .filter(design => !data.designId || data.designId === design.id).map(design => ({ id, design })))
    // 有写过的方案时，没人动过的起手式不来争「第二镜是哪一镜」：它那两行是空的，不可能是他说的那一镜。
    const written = named.filter(({ design }) => !isUntouchedStarterPlan(design.plan))
    const addresses: ShotAddress[] = (written.length ? written : named).flatMap(({ id, design: { id: operationId, plan } }) => {
      const ids = [...plan.anchors.map(a => a.id), ...plan.shots.map(stableShotId)]
      return storyboardRows(plan, ids).map(row => {
        const { shotId, title } = generationShotEnvelopeOf(row.saved)
        if (data.forPresentation === true) {
          const node = row.kind === 'shot' ? findUniqueShotNode(nodes, operationId, row.shot)
            : findUniqueAnchorNode(nodes, operationId, row.anchor)
          if (node) return { operationId, sourceDocumentId: id, shotId, nodeIds: [node.id], presentation: presentationTarget(shotId, node) }
          const copies = originalCards(nodes, operationId, row).map(card => card.id)
          if (copies.length > 1) return { operationId, sourceDocumentId: id, shotId, nodeIds: copies, copies }
        }
        return { operationId, sourceDocumentId: id, title, shotId, nodeIds: rowNodes(operationId, row) }
      })
    })
    if (Array.isArray(data.canvasTargets)) {
      for (const { operationId, shotId, parameterKeys = [] } of data.canvasTargets as ShotAddress[]) {
        if (data.forPresentation === true) {
          const presentation = canvasOfferTarget(nodes, operationId, shotId)
          const cards = landedOriginals(nodes, operationId, shotId), copies = cards.map(card => card.id)
          if (presentation) addresses.push({ operationId, shotId, nodeIds: copies, presentation, ...(isAnchorFrozen(cards[0]!) ? { frozen: true } : {}) })
          else if (copies.length > 1) addresses.push({ operationId, shotId, nodeIds: copies, copies })
          continue
        }
        const node = nodes.find(item => item.meta?.productionRunId === operationId && item.meta.productionShotId === shotId)
        if (!node) continue
        const prior = node.meta?.[CANDIDATE_META_KEYS.candidateRevision]
        addresses.push({ operationId, shotId, nodeIds: [node.id], prior: typeof prior === 'number' ? prior : undefined,
          live: landedNodeLive(node, parameterKeys) })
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

// 同一张主卡、同一份初始值，只比较两版分镜会改变的生成输入。
// 界面显示名、图片在时间轴的停留时长等变化不构成一次新生成。
function cardInputs({ prompt, meta = {} }: GenerationCanvasNode): Record<string, unknown> {
  const inputs: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(meta)) {
    if (!MODEL_IDENTITY_META_KEYS.includes(key) && key !== ASPECT_EXPLICIT_META_KEY && key !== 'imageDurationSec') inputs[key] = value
  }
  return { ...inputs, prompt: prompt ?? '', model: nodeModelSelection(meta).model }
}

type ShotGraph = { nodes: readonly GenerationCanvasNode[] }
function shotProjection(designId: string, oldShot: PlanShot, shot: PlanShot, written: readonly string[],
  before: StoryboardPlan, plan: StoryboardPlan, graph: ShotGraph, after: ShotGraph): StoryboardProjection {
  const node = findUniqueShotNode(after.nodes, designId, shot)
  if (!node) return { state: findShotNode(after.nodes, designId, shot) ? 'ambiguous' : 'missing', fields: [] }
  const prior = findUniqueShotNode(graph.nodes, designId, oldShot)
  if (prior?.id !== node.id) return { state: 'ambiguous', fields: [] }
  const nodeId = node.id
  if (!written.length) return { state: 'unchanged', nodeId, fields: [] }

  const held = overriddenShotFields(node).some(field => written.includes(field))
  const projected = (source: StoryboardPlan, subject: PlanShot) =>
    cardInputs({ ...prior, ...projectShotOntoNodeByPlanMode(source, subject, prior, after.nodes, 'shot', { preserveCanvasImages: false }) })
  const from = projected(before, oldShot), to = projected(plan, shot)
  const original = cardInputs(prior), actual = cardInputs(node)
  const differs = (a: unknown, b: unknown) => a !== b && stamp(a) !== stamp(b)
  const expected = [...new Set([...Object.keys(from), ...Object.keys(to)])].filter(key => differs(from[key], to[key]))
  const landed = expected.filter(key => !differs(to[key], actual[key]))
  const fields = landed.filter(key => differs(original[key], actual[key]))
  const incomplete = landed.length !== expected.length
  const state = fields.length ? (held || incomplete ? 'partial' : 'updated')
    : held ? 'protected' : incomplete ? 'pending' : 'unchanged'
  return { state, nodeId, fields }
}

// 标题按原有长度取预览；改动在长提示词后半段时，把窗口移到改到的地方。
function editedTitle(previous: string, current: string) {
  const clean = (text: string) => text.replace(/\b(?:https?|file|nomi-local):\/\/\S+/gi, '[link]').replace(/\s+/g, ' ').trim()
  const before = Array.from(clean(previous)), after = Array.from(clean(current))
  let start = 0
  while (start < after.length && before[start] === after[start]) start++
  const offset = start > 24 ? start - 8 : 0
  return (offset ? '…' : '') + after.slice(offset, offset + (offset ? 35 : 36)).join('')
}

function projectedRows(rows: SavedStoryboardRows, designId: string, before: StoryboardPlan, plan: StoryboardPlan,
  graph: ShotGraph, after: ShotGraph): SavedStoryboardRows {
  const previous = new Map(before.shots.map(shot => [stableShotId(shot), shot]))
  const current = new Map(plan.shots.map(shot => [stableShotId(shot), shot]))
  return rows.map(row => {
    const oldShot = previous.get(row.shotId), shot = current.get(row.shotId)
    if (row.role !== 'shot' || !oldShot || !shot) return row
    const written = row.written?.map(write => write.field) ?? []
    const title = written.includes('prompt') ? editedTitle(oldShot.prompt, shot.prompt) : row.title
    const projection = shotProjection(designId, oldShot, shot, written, before, plan, graph, after)
    const { omissions, ...rest } = row
    const report = projection.state === 'protected' || projection.state === 'partial'
      ? omissions?.filter(item => projection.fields.includes(item.field)) : omissions
    return { ...rest, title, projection, ...(report?.length ? { omissions: report } : {}) }
  })
}

type SavedRows = { savedRows: SavedStoryboardRows; notice?: string }
type ChangedReply = { status: 'changed'; feedback: WriteFeedback }

/** 他此刻正看着这份：回执照这个说，不照「该打开了」说。 */
type OnScreen = { open: boolean }
function isOnScreen(designId: string): boolean {
  const { workspaceMode, activeStoryboardId } = useWorkbenchStore.getState()
  return workspaceMode === 'storyboard' && activeStoryboardId === designId
}

type RowChangesOptions = Readonly<{
  derivedSceneIds?: ReadonlySet<string>
  duplicated?: Readonly<{ sourceId: string; copyId: string }>
}>

function omitSceneId(row: Record<string, unknown>): Record<string, unknown> {
  if (!('sceneId' in row)) return row
  const { sceneId: _derived, ...rest } = row
  return rest
}

function rowChanges(
  documentId: string,
  designId: string,
  plan: StoryboardPlan,
  seen?: Basis,
  before?: StoryboardPlan,
  ids?: string[],
  options?: RowChangesOptions,
) {
  const changes: DraftRow[] = []
  const normalized = reconcilePlanShotDurations(plan)
  const rows = storyboardRows(normalized, ids ?? [...plan.anchors.map(a => a.id), ...plan.shots.map(stableShotId)])
  // A replacement includes omitted rows and defaults. A patch or append affects only its named rows.
  // `index` is derived from row order rather than authored content, so reordering never looks like an unseen edit.
  const split = ({ shots, anchors, ...header }: StoryboardPlan) => ({
    header,
    shot: new Map(shots.map(shot => {
      const { index: _index, ...content } = shot
      return [stableShotId(shot), content]
    })),
    anchor: new Map(anchors.map(a => [a.id, a])),
  })
  const prior = before && split(before), next = split(normalized)
  if (!ids) changes.push({ target: ['plan', documentId, designId], before: prior?.header ?? {}, after: next.header })
  for (const kind of ['shot', 'anchor'] as const) {
    const keys = ids ? rows.filter(row => row.kind === kind).map(row => row.saved.shotId)
      : new Set([...(prior?.[kind].keys() ?? []), ...next[kind].keys()])
    for (const id of keys) {
      let beforeRow: Record<string, unknown> = (prior?.[kind].get(id) ?? {}) as Record<string, unknown>
      let afterRow: Record<string, unknown> = (next[kind].get(id) ?? {}) as Record<string, unknown>
      if (kind === 'shot' && options?.derivedSceneIds?.has(id)) {
        beforeRow = omitSceneId(beforeRow)
        afterRow = omitSceneId(afterRow)
      }
      changes.push({ target: [kind, documentId, designId, id], before: beforeRow, after: afterRow })
    }
  }
  const check = checkDraftRows(changes, seen)
  if (check.status === 'changed') return check
  const duplicated = options?.duplicated
  const sourceSeen = duplicated && seen?.origin.kind === 'desktop'
    ? new Map(
      seen.fields
        .filter(({ target, coverage }) => coverage === 'full'
          && target[0] === 'shot' && target[1] === documentId && target[2] === designId && target[3] === duplicated.sourceId)
        .map(({ field, stamp: value }) => [field, value]),
    )
    : undefined
  const acceptedWritten = sourceSeen && duplicated
    ? check.written.filter(({ target, field, stamp: value }) => (
      target[0] === 'shot' && target.at(-1) === duplicated.copyId
        ? sourceSeen.get(field) === value
        : true
    ))
    : check.written
  const savedRows = rows.map(({ saved }, index) => {
    const written = acceptedWritten.filter(({ target }) =>
      target[0] === 'plan' ? index === 0 : target[0] === saved.role && target.at(-1) === saved.shotId)
    const omissions = check.omissions?.filter(item => item.shotId === saved.shotId)
    return { ...saved, written, ...(omissions?.length ? { omissions } : {}) }
  })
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
export function upsertAgentStoryboardDesign(data: Record<string, unknown>): ({ status: 'saved'; designId: string; changeId?: string } & OnScreen & SavedRows) | StoryboardRejectedReply | ChangedReply {
  const { documentId, designId, seen } = targetDocument(data)
  const ask = data.ask === undefined ? undefined : storyboardAskSchema.parse(data.ask)
  const parsedPlan = storyboardPlanSchema.safeParse(data.plan)
  if (!parsedPlan.success) return rejectionOfZod(parsedPlan.error, '', data.plan) ?? (() => { throw parsedPlan.error })()
  const plan = parsedPlan.data as StoryboardPlan
  if (!useWorkbenchStore.getState().workbenchDocuments.some(document => document.id === documentId)) throw new Error('storyboard_document_missing')
  // 写得快时方案先到、「开始写了」后到：哪个先到哪个报，同一句话只判一次。
  if (ask) useWorkbenchStore.getState().beginStoryboardWriting({ ...ask, documentId })
  const store = useWorkbenchStore.getState()
  const existing = findDocumentDesign(documentId, designId)
  const createdPlan = existing ? plan : withDefaultStoryboardAspect(plan, defaultAspectOfWrittenPlan(store, documentId))
  const result = rowChanges(documentId, designId, createdPlan, seen, existing?.plan)
  if (result.status === 'changed') return result
  const changeId = makeChangeId('storyboard', crypto.randomUUID())
  const saved = existing
    ? store.setStoryboardPlan(plan, documentId, designId, true, false, { changeId })
    : store.addStoryboardDesign({ initiator: 'agent', documentId, source: createdPlan, identity: { id: designId, title: createdPlan.title }, changeId })
  if (!saved) return saveFailure(plan)
  if (saved.id !== designId) throw new Error('storyboard_design_save_rejected')
  store.followStoryboardWrite(documentId, designId)
  const recorded = useWorkbenchStore.getState().storyboardHistoryByDesignId[designId]?.past.at(-1)?.changeId === changeId
  return { status: 'saved', designId, ...(recorded ? { changeId } : {}), open: isOnScreen(designId), ...result.receipt }
}

/** 改一镜时按 id 没找到那一行：回给主进程真实的镜头清单，由它如实告诉模型（不是一个看不懂的异常）。 */
type ShotNotFoundReply = { status: 'shot-not-found'; shotId: string; shots: ReadonlyArray<{ id: string; row: number }>; anchorHoldsShotNumber: boolean }
type BatchPatchFailureItem =
  | ({ index: number } & Omit<ShotNotFoundReply, 'status'> & { kind: 'shot-not-found' })
  | { index: number; shotId: string; kind: 'rejected'; issues: SchemaFieldIssue[] }
type EditReceipt = OnScreen & SavedRows & { changeId?: string; editEffects?: ReturnType<typeof generationEditEffects> }
type BatchPatchFailure = { status: 'batch-failed'; failures: BatchPatchFailureItem[] }
type PatchRefusal = ShotNotFoundReply | StoryboardRejectedReply | ChangedReply | BatchPatchFailure | { status: 'validated' }

type CheckedEdit = Extract<ReturnType<typeof rowChanges>, { status: 'ready' }> & {
  before: StoryboardPlan
  next: LatestStoryboardPlan
}

/**
 * 改一份已有的 Agent 方案并落盘。`edit` 拿最新那份，交回改好的（`next`），或一句不写的答复（`reply`，原样回给主进程）。
 * 存不下时把字段路径带回去（`explainRejection`）；读、算、写在同一下里，中间插不进别人的改动。
 * 存下以后左边跟不跟过去由方案的主人定，`open` = 他此刻看着的就是这份。
 */
function saveAgentEdit<R extends object>(
  documentId: string,
  designId: string,
  edit: (latest: LatestStoryboardPlan) => CheckedEdit | { reply: R },
): (CheckedEdit & OnScreen & { saved: StoryboardDesign; changeId?: string }) | { reply: R | StoryboardRejectedReply } {
  const outcome: { step?: ReturnType<typeof edit> } = {}
  const changeId = makeChangeId('storyboard', crypto.randomUUID())
  const saved = useWorkbenchStore.getState().editStoryboardPlan({ documentId, designId, syncSource: true, changeId }, latest => {
    const step = edit(latest)
    outcome.step = step
    return 'next' in step ? step.next : latest
  })
  const { step } = outcome
  if (!step) throw new Error('storyboard_design_missing')
  if ('reply' in step) return step
  if (!saved) return { reply: saveFailure(step.next) }
  useWorkbenchStore.getState().followStoryboardWrite(documentId, designId)
  const recorded = useWorkbenchStore.getState().storyboardHistoryByDesignId[designId]?.past.at(-1)?.changeId === changeId
  return { saved, ...(recorded ? { changeId } : {}), open: isOnScreen(designId), ...step }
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
export function patchAgentStoryboardDesign(data: Record<string, unknown>): (({ status: 'saved'; shotId: string } | { status: 'saved'; shotIds: string[] }) & EditReceipt) | StoryboardPatchRead | PatchRefusal {
  const { documentId, designId, seen } = targetDocument(data)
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
  const graph = useGenerationCanvasStore.getState()
  const shotIds: string[] = []
  const result = saveAgentEdit<PatchRefusal>(
    documentId, designId, latest => {
      let plan = latest
      const failures: BatchPatchFailureItem[] = []
      for (const [index, entry] of entries.entries()) {
        const shotId = typeof entry?.shotId === 'string' ? entry.shotId.trim() : ''
        if (!shotId) throw new Error('storyboard_shot_id_required')
        if (!entry.patch || typeof entry.patch !== 'object' || Array.isArray(entry.patch)) throw new Error('Invalid generation patch')
        const step = applyOneStoryboardPatch(plan, shotId, entry.patch, entry.references)
        if ('reply' in step) {
          if (!batch) return step
          if (step.reply.status === 'shot-not-found') {
            const { status: kind, ...details } = step.reply
            failures.push({ index, kind, ...details })
          } else failures.push({ index, kind: 'rejected', shotId, issues: step.reply.issues })
        } else {
          plan = step.next
          shotIds.push(shotId)
        }
      }
      if (failures.length) return { reply: { status: 'batch-failed', failures } }
      const checked = rowChanges(documentId, designId, plan, seen, latest, shotIds)
      if (checked.status === 'changed') return { reply: checked }
      if (data.validateOnly === true) return { reply: explainRejection(plan) ?? { status: 'validated' } }
      return { next: plan, before: latest, ...checked }
    },
  )
  if ('reply' in result) return result.reply
  const bindings = result.rows.flatMap(row => rowNodes(designId, row).map(nodeId => ({ shotId: row.saved.shotId, nodeId })))
  const editEffects = generationEditEffects(data.projectId as string, bindings, graph, { before: result.before, after: result.saved.plan })
  const after = useGenerationCanvasStore.getState()
  const savedRows = projectedRows(result.receipt.savedRows, designId, result.before, result.saved.plan, graph, after)
  const receipt = { open: result.open, ...result.receipt, savedRows, ...(result.changeId ? { changeId: result.changeId } : {}), ...(editEffects.length ? { editEffects } : {}) }
  return batch ? { status: 'saved', shotIds, ...receipt } : { status: 'saved', shotId: shotIds[0]!, ...receipt }
}

// 补镜只由实时方案发号。回传新增行的写入依据和整份方案的预览快照。
export function extendAgentStoryboardDesign(data: Record<string, unknown>): (ReturnType<typeof storyboardSnapshot> & { status: 'saved'; added: AppendedStoryboardSubject[]; changeId?: string } & OnScreen & SavedRows) | ShotNotFoundReply | StoryboardRejectedReply | ChangedReply {
  const { documentId, designId, seen } = targetDocument(data)
  if (!Array.isArray(data.subjects) || data.subjects.length === 0) throw new Error('storyboard_subjects_required')
  const beforeShotId = typeof data.beforeShotId === 'string' && data.beforeShotId.trim() ? data.beforeShotId.trim() : undefined
  const subjects: Array<PlanAnchor | PlanShot> = []
  for (const [position, value] of data.subjects.entries()) {
    try {
      subjects.push(value && typeof value === 'object' && 'description' in value ? planAnchorSchema.parse(value) as PlanAnchor : planShotSchema.parse(migrateLegacyShotKeyframeInput(value)) as PlanShot)
    } catch (error) {
      return rejectionOfZod(error, `subjects[${position}]`) ?? (() => { throw error })()
    }
  }
  const added: AppendedStoryboardSubject[] = []
  const result = saveAgentEdit<ShotNotFoundReply | ChangedReply>(documentId, designId, latest => {
    // 没人动过的起手式只是两行空格子：写进去，不接在空行后面。
    const base = isUntouchedStarterPlan(latest) ? { ...latest, shots: [] } : latest
    let appended: ReturnType<typeof appendStoryboardSubjects<typeof base>>
    try {
      appended = appendStoryboardSubjects(base, subjects, { assignIds: true, ...(beforeShotId ? { beforeShotId } : {}) })
    } catch (error) {
      if (error instanceof StoryboardSubjectNotFoundError) {
        return { reply: { status: 'shot-not-found', shotId: error.shotId, shots: error.shots, anchorHoldsShotNumber: error.anchorHoldsShotNumber } }
      }
      throw error
    }
    const plan = appended.plan
    const checked = rowChanges(documentId, designId, plan, seen, latest, appended.added.map(row => row.id))
    if (checked.status === 'changed') return { reply: checked }
    added.push(...appended.added)
    return { next: plan, before: latest, ...checked }
  })
  if ('reply' in result) return result.reply
  return { status: 'saved', open: result.open, ...(result.changeId ? { changeId: result.changeId } : {}), ...storyboardSnapshot(result.saved), added, ...result.receipt }
}

/** 分镜表的结构性编辑（删镜/删参考卡、挪镜、复制镜、改方案名）：复用编辑器同一组纯函数，一次落盘、原子校验。 */
export function arrangeAgentStoryboardDesign(data: Record<string, unknown>): (ReturnType<typeof storyboardSnapshot> & { status: 'saved'; changeId?: string } & OnScreen & SavedRows) | ShotNotFoundReply | StoryboardRejectedReply | ChangedReply {
  const { documentId, designId, seen } = targetDocument(data)
  const arrange = data.arrange && typeof data.arrange === 'object' && !Array.isArray(data.arrange)
    ? data.arrange as { remove?: unknown; move?: unknown; duplicate?: unknown; title?: unknown }
    : null
  if (!arrange) throw new Error('Invalid storyboard arrange payload')
  const removeIds = Array.isArray(arrange.remove) ? arrange.remove.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).map(id => id.trim()) : []
  const duplicateId = typeof arrange.duplicate === 'string' && arrange.duplicate.trim() ? arrange.duplicate.trim() : undefined
  const title = typeof arrange.title === 'string' && arrange.title.trim() ? arrange.title.trim() : undefined
  const move = arrange.move && typeof arrange.move === 'object' && !Array.isArray(arrange.move)
    ? arrange.move as { shotId?: unknown; toPosition?: unknown }
    : undefined
  const moveShotId = typeof move?.shotId === 'string' && move.shotId.trim() ? move.shotId.trim() : undefined
  const moveToPosition = typeof move?.toPosition === 'number' && Number.isInteger(move.toPosition) && move.toPosition >= 1 ? move.toPosition : undefined

  const notFound = (plan: StoryboardPlan, shotId: string): { reply: ShotNotFoundReply } => ({
    reply: {
      status: 'shot-not-found',
      shotId,
      shots: plan.shots.map(shot => ({ id: stableShotId(shot), row: shot.index })),
      anchorHoldsShotNumber: plan.anchors.some(anchor => anchor.id === shotId),
    },
  })

  const result = saveAgentEdit<ShotNotFoundReply | StoryboardRejectedReply | ChangedReply>(documentId, designId, latest => {
    let plan = latest
    let duplicated: { sourceId: string; copyId: string } | undefined
    let movedSceneShotId: string | undefined
    if (title !== undefined) plan = updateTitle(plan, title)
    if (duplicateId) {
      const pos = shotPositionOf(plan, duplicateId)
      if (pos < 0) return notFound(plan, duplicateId)
      const beforeIds = new Set(plan.shots.map(stableShotId))
      plan = duplicateShotAt(plan, pos)
      const copy = plan.shots.find(shot => !beforeIds.has(stableShotId(shot)))
      if (copy) duplicated = { sourceId: duplicateId, copyId: stableShotId(copy) }
    }
    if (moveShotId !== undefined && moveToPosition !== undefined) {
      const from = shotPositionOf(plan, moveShotId)
      if (from < 0) return notFound(plan, moveShotId)
      const to = Math.max(0, Math.min(plan.shots.length - 1, moveToPosition - 1))
      const priorScene = plan.shots[from]?.sceneId
      plan = moveShot(plan, from, to)
      const afterShot = plan.shots.find(shot => stableShotId(shot) === moveShotId)
      if (afterShot && afterShot.sceneId !== priorScene) movedSceneShotId = moveShotId
    }
    if (removeIds.length) {
      for (const id of removeIds) {
        if (shotPositionOf(plan, id) < 0 && !plan.anchors.some(anchor => anchor.id === id)) return notFound(plan, id)
      }
      const removeSet = new Set(removeIds)
      const removedShots = plan.shots.filter(shot => removeSet.has(stableShotId(shot)))
      if (removedShots.length) plan = withoutStoryboardRows(plan, removedShots)
      for (const id of removeIds) {
        if (plan.anchors.some(anchor => anchor.id === id)) plan = removeAnchor(plan, id)
      }
      if (movedSceneShotId && removeSet.has(movedSceneShotId)) movedSceneShotId = undefined
      if (duplicated && removeSet.has(duplicated.copyId)) duplicated = undefined
    }
    const checked = rowChanges(documentId, designId, plan, seen, latest, undefined, {
      ...(movedSceneShotId ? { derivedSceneIds: new Set([movedSceneShotId]) } : {}),
      ...(duplicated ? { duplicated } : {}),
    })
    if (checked.status === 'changed') return { reply: checked }
    return { next: plan, before: latest, ...checked }
  })
  if ('reply' in result) return result.reply
  return { status: 'saved', open: result.open, ...(result.changeId ? { changeId: result.changeId } : {}), ...storyboardSnapshot(result.saved), ...result.receipt }
}
