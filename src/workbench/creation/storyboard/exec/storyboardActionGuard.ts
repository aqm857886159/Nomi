import { resolveStoryboardImageDefault } from '../../../generationCanvas/agent/availableModels'
import { withProjectAction } from '../../../project/projectCanvasReadSurface'
import { isRunTargetLoaded, readRunProjectRecord } from '../../../generationCanvas/runner/runProjectDelivery'
import { useWorkbenchStore } from '../../../workbenchStore'
import type { RowActionContext } from './storyboardRowActions'
import { stableProjectAgentJson } from '../../../../../electron/shared/legacyAgentJson'
import { stableShotId, type PlanShot, type StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import type { ReadApproval, RunGraph } from '../../../generationCanvas/runner/runProjectDelivery'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { findAnchorNode, findShotKeyframeNode, findShotNode } from './storyboardNodeBinding'
import { autoReferenceFromCanvas } from './storyboardAutoReference'

/** Compare the same JSON shape that project persistence retains, including Agent optional fields. */
function storyboardComparableContent(value: unknown): string {
  return stableProjectAgentJson(JSON.parse(JSON.stringify(value)))
}

// Anchors may finish in either order. Their identities survive that ordering difference,
// while the position of a manually selected input remains part of the approval.
function spendReferences(shot: Pick<PlanShot, 'referenceBindings' | 'autoReferenced'>) {
  return Object.fromEntries(Object.entries(shot.referenceBindings ?? {}).map(([slot, bindings]) => [
    slot,
    bindings.map((binding, index) => ({
      key: binding.anchorId && shot.autoReferenced?.includes(binding.anchorId) ? `anchor:${binding.anchorId}` : `slot:${index}`,
      url: binding.url,
      ignore: binding.ignore,
    })).sort((a, b) => a.key.localeCompare(b.key)),
  ]))
}

/** Approval owns its selected shots; execution owns only the row bound to that node. */
export function createStoryboardActionGuard(input: {
  plan: StoryboardPlan
  designId: string
  shotIds: readonly string[]
  readPlan: () => Promise<StoryboardPlan | undefined>
  writePlan: (plan: StoryboardPlan) => void
}) {
  let baseline = structuredClone(input.plan)
  let phaseBaseline = baseline
  let keyframeDefaults: Awaited<ReturnType<typeof resolveStoryboardImageDefault>> | undefined
  const scope = new Set(input.shotIds)
  const approvalContent = (plan: StoryboardPlan, targets: ReadonlySet<string>) => {
    const { shots, ...global } = plan
    return storyboardComparableContent({ ...global, shots: shots.filter(shot => targets.has(stableShotId(shot))) })
  }
  const currentPlan = async () => {
    const plan = await input.readPlan()
    if (!plan) throw new Error('storyboard_content_conflict')
    return plan
  }
  const spendContent = (plan: StoryboardPlan, targets: ReadonlySet<string>) => {
    const normalized = autoReferenceFromCanvas(plan, input.designId, useGenerationCanvasStore.getState().nodes, useGenerationQueueStore.getState().entries, keyframeDefaults)
    const { shots, anchors: _anchors, ...global } = normalized
    return storyboardComparableContent({ ...global, shots: shots.filter(shot => targets.has(stableShotId(shot)))
      .map(shot => {
        const { prompt: _prompt, autoReferenced: _auto, keyframe, ...spend } = shot
        const { prompt: _framePrompt, autoReferenced: _frameAuto, ...frameSpend } = keyframe ?? {}
        return { ...spend, referenceBindings: spendReferences(shot), ...(keyframe ? { keyframe: { ...frameSpend, referenceBindings: spendReferences(keyframe) } } : {}) }
      }) })
  }
  const authorRow = (graph: RunGraph, id: string) => {
    const node = graph.nodes.find(value => value.id === id)
    if (!node) return
    const shot = baseline.shots.find(value => findShotNode([node], input.designId, value) || findShotKeyframeNode([node], input.designId, value))
    const anchor = baseline.anchors.find(value => findAnchorNode([node], input.designId, value))
    if (!shot && !anchor) return
    return (current: StoryboardPlan) => {
      const row = shot ? current.shots.find(value => stableShotId(value) === stableShotId(shot)) : current.anchors.find(value => value.id === anchor!.id)
      return storyboardComparableContent(row ?? null) === storyboardComparableContent(shot ?? anchor) ? 'ok' as const : 'content' as const
    }
  }
  const inspect: ReadApproval = (graph, id, plan) => plan && authorRow(graph, id)?.(plan)
  return {
    hasSpendChanges(shotIds: readonly string[]) {
      const targets = new Set(shotIds)
      return spendContent(baseline, targets) !== spendContent(phaseBaseline, targets)
    },
    async assertCurrent(targetIds?: readonly string[]) {
      const targets = targetIds ? new Set(targetIds) : scope
      if (approvalContent(await currentPlan(), targets) !== approvalContent(baseline, targets)) throw new Error('storyboard_content_conflict')
    },
    assertAuthorCurrent: Object.assign(async (graph: RunGraph, id: string) => {
      const compare = authorRow(graph, id)
      if (compare && compare(await currentPlan()) === 'content') throw new Error('storyboard_content_conflict')
    }, { inspect }),
    async refreshReferences() {
      if ((await currentPlan()).shots.some(shot => shot.keyframe?.enabled && !shot.keyframe.modelKey)) keyframeDefaults = await resolveStoryboardImageDefault()
      const current = await currentPlan()
      const next = autoReferenceFromCanvas(current, input.designId, useGenerationCanvasStore.getState().nodes, useGenerationQueueStore.getState().entries, keyframeDefaults)
      if (next !== current) input.writePlan(next)
      // Re-read the canonical plan after the write; the editor effect can have committed first.
      // Compare the exact adopted phase snapshot, including edits made before the final read.
      phaseBaseline = baseline
      baseline = structuredClone(await currentPlan())
      return baseline
    },
  }
}
export type StoryboardActionGuard = ReturnType<typeof createStoryboardActionGuard>

/** Construct a fresh project-bound action; the editor owns only table/row pending state. */
export async function runStoryboardAction({ projectId, documentId, designId, plan, shotIds, action, unavailable, actionKey, activeKeys, onPendingChange, onStart, onFailure }: {
  projectId?: string | null
  documentId: string
  designId: string
  plan: StoryboardPlan
  shotIds: readonly string[]
  action: (context: RowActionContext) => Promise<unknown>
  unavailable: () => never
  actionKey: string
  activeKeys: Set<string>
  onPendingChange: (keys: ReadonlySet<string>) => void
  onStart: () => void
  onFailure: (error: unknown) => void
}): Promise<unknown> {
  if (activeKeys.has(actionKey)) return
  activeKeys.add(actionKey)
  onPendingChange(new Set(activeKeys))
  onStart()
  try {
    return await withProjectAction(async project => {
    project.assertCurrent()
    if (projectId && project.binding.projectId !== projectId) throw new Error('Storyboard project changed')
    project.assertCurrent()
    const gesture = { source: 'user' as const, txnId: crypto.randomUUID(), canWrite: () => { project.assertCurrent(); return !project.signal.aborted } }
    const actionGuard = createStoryboardActionGuard({ plan, designId, shotIds,
      readPlan: async () => {
        const designs = isRunTargetLoaded(project.binding)
          ? useWorkbenchStore.getState().storyboardDesignsByDocumentId
          : (await readRunProjectRecord(project.binding))?.payload.storyboardDesignsByDocumentId
        return designs?.[documentId]?.find(value => value.id === designId)?.plan
      },
      writePlan: next => { project.assertCurrent(); useWorkbenchStore.getState().setStoryboardPlan(next, documentId, designId) },
    })
    const assertAuthorCurrent = actionGuard.assertAuthorCurrent
    const assertCurrent = async () => {
      project.assertCurrent()
      await actionGuard.assertCurrent()
      project.assertCurrent()
    }
    await assertCurrent()
    return action({ documentId, designId, plan, gesture, assertCurrent, assertAuthorCurrent, actionGuard })
    }, unavailable)
  } catch (error) {
    onFailure(error)
  } finally {
    activeKeys.delete(actionKey)
    onPendingChange(new Set(activeKeys))
  }
}
