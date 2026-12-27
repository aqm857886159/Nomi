import type { PresentationTarget } from '../../../electron/shared/agentCapabilities/generationPlanSchemas'
import { stamp, type Basis, type Origin } from '../../../electron/shared/agentCapabilities/seenWrite'
import { resolveShotParams } from '../../../electron/shared/storyboard/storyboardShotScope'
import { BoundedCache } from '../../../electron/shared/boundedCache'
import type { ProjectBinding } from '../../../electron/shared/projectBinding'
import type { SavedStoryboardRows } from '../../../electron/shared/storyboard/storyboardSubjectAdapter'
import { findUniqueAnchorNode, findUniqueShotNode, presentationTarget } from '../creation/storyboard/exec/storyboardNodeBinding'
import { stableShotId, type PlanShot, type StoryboardPlan } from '../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { hasUsableResult } from '../generationCanvas/runner/generationScopeFacts'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { landedNodeLive } from './landedShotIntent'

type Edit = { sessionId: string; turnId: string; target: PresentationTarget; input: string | null }
type Nodes = { nodes: readonly GenerationCanvasNode[] }

// Same retention bound as seenWrite. Hold identities and digests only, never a graph or a spending decision.
const edits = new BoundedCache<string, Edit>({ maxEntries: 2048, order: 'write' })
const address = (project: Origin['scope'], doc: string, design: string, shot: string) =>
  JSON.stringify([project.immutableProjectUuid, project.projectGeneration, doc, design, shot])

function sameTarget(a: PresentationTarget, b: PresentationTarget) {
  return a.shotId === b.shotId && a.nodeId === b.nodeId && a.prior === b.prior &&
    a.resultId === b.resultId && a.versionNo === b.versionNo
}

function editInput(plan: StoryboardPlan, shot: PlanShot, node: GenerationCanvasNode) {
  const params = resolveShotParams(plan, shot)
  return stamp([shot, params, landedNodeLive(node, Object.keys(params)), node.references, node.runs?.[0]?.id, node.resultVersionMax])
}

/** Called only after the editor commits and checks which fields reached the original node. */
export function recordStoryboardEdit({ before, after, documentId, designId, plan, rows, seen, turnId }: {
  before: Nodes; after: Nodes; documentId: string; designId: string; plan: StoryboardPlan
  rows: SavedStoryboardRows; seen?: Basis; turnId: unknown
}) {
  if (seen?.origin.kind !== 'desktop') return
  const { scope } = seen.origin
  for (const { role, shotId, projection, written } of rows) {
    if (role !== 'shot') continue
    const key = address(scope, documentId, designId, shotId)
    edits.delete(key)
    if (typeof turnId !== 'string' || !turnId || !scope.sessionId ||
        projection?.state !== 'updated' || !projection.nodeId || !projection.fields.length ||
        !written?.some(({ target }) => target[0] === 'shot' && target[1] === documentId && target[2] === designId && target[3] === shotId)) continue
    const shot = plan.shots.find(item => stableShotId(item) === shotId)
    const prior = before.nodes.find(node => node.id === projection.nodeId)
    const node = after.nodes.find(item => item.id === projection.nodeId)
    if (!shot || !prior || !node || !hasUsableResult(prior) || !hasUsableResult(node)) continue
    const target = presentationTarget(shotId, node)
    if (!sameTarget(target, presentationTarget(shotId, prior))) continue
    edits.set(key, { sessionId: scope.sessionId, turnId, target, input: editInput(plan, shot, node) })
  }
}

/** A named, committed edit can enter one new quote. A selected address alone never requests a retry. */
export function storyboardPresentation(data: Record<string, unknown>, binding: ProjectBinding, plan: StoryboardPlan,
  documentId: string, designId: string, scope: readonly string[]) {
  const targets = new Map<string, PresentationTarget>()
  const revised = new Map<string, Edit>()
  if (data.presentationTargets !== undefined) {
    if (!Array.isArray(data.presentationTargets)) throw new Error('storyboard_content_conflict')
    for (const target of data.presentationTargets as PresentationTarget[]) {
      if (!target?.nodeId || !scope.includes(target.shotId) || targets.has(target.shotId)) throw new Error('storyboard_content_conflict')
      targets.set(target.shotId, target)
    }
  }
  const origin = data.origin as Origin | undefined
  if (data.shotIds !== undefined && origin?.kind === 'desktop' && origin.scope?.immutableProjectUuid === binding.immutableProjectUuid
      && origin.scope.projectGeneration === binding.projectGeneration) {
    for (const id of scope) {
      const key = address(origin.scope, documentId, designId, id)
      const edit = edits.get(key)
      if (!edit || edit.sessionId !== origin.scope.sessionId || edit.turnId !== data.turnId) continue
      edits.delete(key)
      const selected = targets.get(id)
      if (selected && !sameTarget(selected, edit.target)) throw new Error('storyboard_content_conflict')
      targets.set(id, edit.target)
      revised.set(id, edit)
    }
  }

  const current = (id: string) => {
    const target = targets.get(id)
    if (!target) return true
    const { nodes } = useGenerationCanvasStore.getState()
    const shot = plan.shots.find(item => stableShotId(item) === id)
    const anchor = shot ? undefined : plan.anchors.find(item => item.id === id)
    const node = shot ? findUniqueShotNode(nodes, designId, shot) : anchor && findUniqueAnchorNode(nodes, designId, anchor)
    if (!node || !sameTarget(target, presentationTarget(id, node))) return false
    const edit = revised.get(id)
    return !edit || Boolean(shot && hasUsableResult(node) && edit.input === editInput(plan, shot, node))
  }
  return { targets, revised, current }
}
