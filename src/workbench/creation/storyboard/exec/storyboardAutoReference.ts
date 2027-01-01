import type { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import type { useWorkbenchStore } from '../../../workbenchStore'
import type { StoryboardDesign } from '../../../workbenchTypes'
import { resolveStoryboardImageDefault, resolveStoryboardVideoDefault } from '../../../generationCanvas/agent/availableModels'
import { getUndoJournalGeneration } from '../../../generationCanvas/events/canvasPatchHistory'
import { openingGeneratedFramePlan } from '../../../../../electron/shared/storyboard/shotFrames'
import { shotModelChoice } from '../shotRow/shotRowModel'
import { dismissedIds } from '../../../generationCanvas/store/canvasAutoReference'
import { readReferenceList } from '../../../../../electron/shared/canvas/canvasReferenceList'
import { findAnchorNode, findShotNode } from './storyboardNodeBinding'
import { bindingsOf, removeReferenceWithMention } from '../shotRow/shotReferenceSlots'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { isUnsettledQueueEntry, useGenerationQueueStore, type GenerationQueueEntry } from '../../../generationCanvas/runner/generationQueueStore'
import { deriveAnchorCardRuntimes, deriveStoryboardRowRuntimes } from './storyboardRowStatus'
import { resultUrl } from '../../../../../electron/shared/canvas/canvasReferenceUrl'
import type { PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { stableShotId } from '../../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import { hasUsableResult } from '../../../generationCanvas/runner/generationScopeFacts'
import { autoReferencePlan, projectReferenceWave, referenceImages, type StoryboardModelDefaults } from './storyboardReferencePlan'
export { autoReferencePlan, autoReferencedMode, imageReferenceMode, type StoryboardModelDefaults } from './storyboardReferencePlan'

/**
 * 没选模型的镜头和首帧图真会用哪个。报价、带参考、落画布、真发都只问这里；和整方案落画布同一套解析
 * （图片偏好 GPT Image 2、视频偏好 Seedance；解析失败 = 空，不阻断）。
 */
export async function storyboardModelDefaults() {
  const [image, video] = await Promise.all([resolveStoryboardImageDefault(), resolveStoryboardVideoDefault()])
  return { image, video } satisfies StoryboardModelDefaults
}

/** 画布上叉掉的自动参考，后来投影其他改动或从分镜发，也不把它放回去。老卡仍在用的图继续保留。 */
export function respectCanvasDismissals(
  plan: StoryboardPlan, shot: PlanShot, node: GenerationCanvasNode, nodes: readonly GenerationCanvasNode[],
): PlanShot {
  const designId = node.meta?.storyboardDesignId
  if (typeof designId !== 'string' || !shot.autoReferenced?.length) return shot
  const dismissed = dismissedIds(node)
  if (!dismissed.length) return shot
  const kept = readReferenceList(node.meta)
  let next = shot
  for (const ref of bindingsOf(shot.referenceBindings, 'image_ref')) {
    if (!ref.anchorId || !shot.autoReferenced.includes(ref.anchorId) || kept.includes(ref.url)) continue
    const anchor = plan.anchors.find(card => card.id === ref.anchorId)
    const source = anchor && findAnchorNode(nodes, designId, anchor)
    if (!source || !dismissed.includes(source.id)) continue
    const removed = removeReferenceWithMention(next.prompt, next.referenceBindings, 'image_ref', ref.url)
    if (removed) next = { ...next, prompt: removed.prompt, referenceBindings: removed.bindings }
  }
  return next
}

type ReferenceScope = { sourceIds?: ReadonlySet<string>; shotIds?: ReadonlySet<string> }

/** 新出图与预估引用共用同一个就绪/已执行判据。 */
function canvasReferenceInputs(
  plan: StoryboardPlan, designId: string, nodes: GenerationCanvasNode[], entries: readonly GenerationQueueEntry[], scope: ReferenceScope = {},
) {
  const cards = deriveAnchorCardRuntimes({ plan, designId, nodes })
  const active = new Set(entries.filter(isUnsettledQueueEntry).map(entry => entry.nodeId))
  const rows = deriveStoryboardRowRuntimes({ plan, designId, nodes, imageModelOptions: [], videoModelOptions: [] })
  const settled = new Set(rows.filter(row => (scope.shotIds && !scope.shotIds.has(stableShotId(row.shot)))
    || hasUsableResult(row.exec.node) || hasUsableResult(row.exec.keyframeNode) || row.exec.displayUrl || row.exec.status === 'generating' || row.exec.status === 'recoverable'
    || (row.exec.node && active.has(row.exec.node.id)) || (row.exec.keyframeNode && active.has(row.exec.keyframeNode.id))).map(row => stableShotId(row.shot)))
  const landed = new Map(rows.flatMap(row => row.exec.node ? [[row.shot, row.exec.node] as const] : []))
  return { cards, settled, landed }
}

export function autoReferenceFromCanvas<P extends StoryboardPlan>(
  plan: P,
  designId: string,
  nodes: GenerationCanvasNode[],
  entries: readonly GenerationQueueEntry[],
  defaults?: StoryboardModelDefaults,
  scope: ReferenceScope = {},
  canvasPrompts?: Map<string, { before: string; after: string }>,
): P {
  const { cards, settled, landed } = canvasReferenceInputs(plan, designId, nodes, entries, scope)
  return autoReferencePlan(plan, referenceImages(cards, false, scope.sourceIds).images, settled, defaults, landed, canvasPrompts)
}

export function referenceWaveFromCanvas(
  plan: StoryboardPlan, designId: string, nodes: GenerationCanvasNode[], entries: readonly GenerationQueueEntry[], defaults: StoryboardModelDefaults,
) {
  const { cards, settled, landed } = canvasReferenceInputs(plan, designId, nodes, entries)
  return projectReferenceWave(plan, cards, settled, defaults, landed)
}

type Workbench = typeof useWorkbenchStore.getState
type Canvas = typeof useGenerationCanvasStore.getState
const pending = new Map<string, Set<Promise<void>>>()

/** 参考波结束只等已经触发的默认模型查询，不在生成入口再选一遍参考。 */
export async function waitForStoryboardReferences(designId: string): Promise<void> {
  for (let writes = pending.get(designId); writes?.size; writes = pending.get(designId)) {
    await Promise.all(writes)
  }
}

function attachReadyImages(
  design: StoryboardDesign, scope: ReferenceScope, workbench: Workbench, canvas: Canvas,
): void {
  const { documentId, id: designId, plan } = design
  const generation = getUndoJournalGeneration()
  const apply = (defaults?: StoryboardModelDefaults) => {
    if (generation !== getUndoJournalGeneration()) return
    const canvasPrompts = new Map<string, { before: string; after: string }>()
    const edited = workbench().editStoryboardPlan({ documentId, designId, recordHistory: false }, latest =>
      autoReferenceFromCanvas(latest, designId, canvas().nodes, useGenerationQueueStore.getState().entries, defaults, scope, canvasPrompts))
    if (!edited) return
    for (const [id, { before, after }] of canvasPrompts) {
      const current = canvas().nodes.find(node => node.id === id)
      if (current && (current.prompt ?? '') === before) canvas().updateNode(id, { prompt: after }, { origin: 'storyboard-projection', history: false })
    }
  }
  const needsDefaults = plan.shots.some(shot => {
    const frame = openingGeneratedFramePlan(shot)
    return (frame && !frame.modelKey) || (!shot.modelKey && !shotModelChoice(shot, findShotNode(canvas().nodes, designId, shot)).modelKey)
  })
  // 已选好模型的镜先接上，不能让其他镜的默认模型查询拖住画布上的单张生成。
  apply()
  if (!needsDefaults) return
  const writes = pending.get(designId) ?? new Set<Promise<void>>()
  pending.set(designId, writes)
  const write = storyboardModelDefaults().then(apply).finally(() => {
    writes.delete(write)
    if (!writes.size) pending.delete(designId)
  })
  writes.add(write)
}

/** 只处理这一笔新就绪的参考卡。读盘、重放、撤销由画布提交口排除。 */
export function attachNewStoryboardImages(before: readonly GenerationCanvasNode[], workbench: Workbench, canvas: Canvas): void {
  const { nodes } = canvas()
  if (nodes === before) return
  const changed = new Map<string, Set<string>>()
  for (const [index, node] of nodes.entries()) {
    if (node === before[index] || !node.result || node.status === 'running' || node.status === 'queued') continue
    const designId = node.meta?.storyboardDesignId
    if (typeof designId !== 'string' || (!node.meta?.anchorId && !node.meta?.referenceSheet)) continue
    const prior = before[index]?.id === node.id ? before[index] : before.find(value => value.id === node.id)
    // 复制进来的成品卡不算刚出图。只认已在画布上的卡拿到结果或结束生成。
    if (!prior || (prior.status !== 'running' && prior.status !== 'queued' && resultUrl(prior.result) === resultUrl(node.result))) continue
    const ids = changed.get(designId) ?? new Set<string>()
    ids.add(node.id)
    changed.set(designId, ids)
  }
  if (!changed.size) return
  for (const designs of Object.values(workbench().storyboardDesignsByDocumentId)) {
    for (const design of designs) {
      const sourceIds = changed.get(design.id)
      if (sourceIds) attachReadyImages(design, { sourceIds }, workbench, canvas)
    }
  }
}

/** 用户明确新增镜头、或在定妆图之后启用首帧时，只补该新行。普通打字不触发。 */
export function attachPlanEditReferences(design: StoryboardDesign, before: StoryboardPlan, workbench: Workbench, canvas: Canvas): void {
  if (!design.plan.anchors.length || before.shots === design.plan.shots) return
  const previous = new Set(before.shots.map(stableShotId))
  const enabled = new Set(before.shots.filter(openingGeneratedFramePlan).map(stableShotId))
  const shotIds = new Set(design.plan.shots.filter(shot => !previous.has(stableShotId(shot))
    || (openingGeneratedFramePlan(shot) && !enabled.has(stableShotId(shot)))).map(stableShotId))
  if (shotIds.size) attachReadyImages(design, { shotIds }, workbench, canvas)
}
