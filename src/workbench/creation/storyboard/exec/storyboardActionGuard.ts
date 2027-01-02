import { withProjectAction } from '../../../project/projectCanvasReadSurface'
import { isRunTargetLoaded, readRunProjectRecord } from '../../../generationCanvas/runner/runProjectDelivery'
import { useWorkbenchStore } from '../../../workbenchStore'
import type { RowActionContext } from './storyboardRowActions'
import { stableProjectAgentJson } from '../../../../../electron/shared/legacyAgentJson'
import { stableShotId, type StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { openingGeneratedFramePlan } from '../../../../../electron/shared/storyboard/shotFrames'
import type { ReadApproval, RunGraph } from '../../../generationCanvas/runner/runProjectDelivery'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { findAnchorNode, findShotKeyframeNode, findShotNode } from './storyboardNodeBinding'
import { autoReferenceFromCanvas } from './storyboardAutoReference'
import { storyboardModelDefaults } from './storyboardRowDrafts'
import type { EditStoryboardPlan } from '../../../generationCanvas/agent/storyboardPlanEdits'

/** Compare the same JSON shape that project persistence retains, including Agent optional fields. */
function storyboardComparableContent(value: unknown): string {
  return stableProjectAgentJson(JSON.parse(JSON.stringify(value)))
}

/** Shared editor + guard helper: apply canvas auto-references (default models resolved only when a shot or its keyframe omits one). */
export async function syncCanvasAutoReferences(
  designId: string,
  current: StoryboardPlan | null | undefined,
  editPlan: EditStoryboardPlan,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  if (!current) return
  const defaults = current.shots.some(shot => { const plan = openingGeneratedFramePlan(shot); return !shot.modelKey || Boolean(plan && !plan.modelKey) })
    ? await storyboardModelDefaults()
    : undefined
  if (!isCurrent()) return
  const referenced = <P extends StoryboardPlan>(plan: P): P =>
    autoReferenceFromCanvas(plan, designId, useGenerationCanvasStore.getState().nodes, useGenerationQueueStore.getState().entries, defaults)
  if (referenced(current) !== current) editPlan(referenced)
}

/** Approval owns its selected shots; execution owns only the row bound to that node. */
export function createStoryboardActionGuard(input: {
  plan: StoryboardPlan
  designId: string
  shotIds: readonly string[]
  readPlan: () => Promise<StoryboardPlan | undefined>
  editPlan: EditStoryboardPlan
}) {
  let baseline = structuredClone(input.plan)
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
    async assertCurrent(targetIds?: readonly string[]) {
      const targets = targetIds ? new Set(targetIds) : scope
      if (approvalContent(await currentPlan(), targets) !== approvalContent(baseline, targets)) throw new Error('storyboard_content_conflict')
    },
    assertAuthorCurrent: Object.assign(async (graph: RunGraph, id: string) => {
      const compare = authorRow(graph, id)
      if (compare && compare(await currentPlan()) === 'content') throw new Error('storyboard_content_conflict')
    }, { inspect }),
    async refreshReferences() {
      await syncCanvasAutoReferences(input.designId, await currentPlan(), input.editPlan)
      // Re-read the canonical plan after the write; the editor effect can have committed first.
      baseline = structuredClone(await currentPlan())
      return baseline
    },
    readPlan: input.readPlan,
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
      editPlan: edit => { project.assertCurrent(); return useWorkbenchStore.getState().editStoryboardPlan({ documentId, designId, recordHistory: false }, edit)?.plan ?? null },
    })
    const assertAuthorCurrent = actionGuard.assertAuthorCurrent
    const assertCurrent = async (targetIds?: readonly string[]) => {
      project.assertCurrent()
      await actionGuard.assertCurrent(targetIds)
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
