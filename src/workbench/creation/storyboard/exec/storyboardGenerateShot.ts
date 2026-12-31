import i18n from '../../../../i18n'
import { preloadModelOptions } from '../../../../config/useModelOptions'
import { getDesktopBridge } from '../../../../desktop/bridge'
import { recoverNodeResult } from '../../../generationCanvas/runner/recoverTaskActions'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { stableShotId } from '../../../generationCanvas/agent/storyboardPlan'
import { generationFailureActions } from '../../../observability/generationFailureActions'
import { withProjectAction, type ProjectExecutionContext } from '../../../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../../../workbenchStore'
import { loadStoryboardDefaultModels } from '../shotRow/useStoryboardDefaultModel'
import { resolveGeneratableGate } from '../strategyGate'
import { describeBlocker } from '../strategyText'
import { runStoryboardAction } from './storyboardActionGuard'
import { generateShotRow } from './storyboardRowActions'
import { deriveStoryboardRowRuntimes } from './storyboardRowStatus'

const activeKeys = new Set<string>()

type ShotToGenerate = {
  documentId: string
  designId: string
  shotId: string
  onPendingChange: (pending: boolean) => void
  onFailure: (message: string) => void
}

/**
 * 分镜表里「生成这一行」那一下，给表以外的地方按（时间轴上缺的那一镜）：同一个把关、同一张花钱确认、同一条执行通路。
 * 已经提交、结果还没取回来的那一镜只去取，不再花一次钱。是哪个项目，按下的那一刻就定了，中途换项目也不会记到别处。
 */
export function generateStoryboardShot(input: ShotToGenerate): Promise<void> {
  const failed = () => input.onFailure(i18n.t('storyboardEditor.exec.actionFailed'))
  return withProjectAction((project) => generateShot(input, project), async () => failed()).catch(failed)
}

async function generateShot({ documentId, designId, shotId, onPendingChange, onFailure }: ShotToGenerate, project: ProjectExecutionContext): Promise<void> {
  const design = useWorkbenchStore.getState().storyboardDesignsByDocumentId[documentId]?.find((candidate) => candidate.id === designId)
  if (!design) return
  const actionKey = `shot:${designId}:${shotId}`
  const fallback = i18n.t('storyboardEditor.exec.actionFailed')
  await runStoryboardAction({
    documentId,
    designId,
    plan: design.plan,
    shotIds: [shotId],
    actionKey,
    activeKeys,
    onPendingChange: (keys) => onPendingChange(keys.has(actionKey)),
    onStart: () => undefined,
    unavailable: () => { throw new Error(fallback) },
    onFailure: (error) => onFailure(error instanceof Error && error.message ? generationFailureActions(error.message).reason : fallback),
    action: async (context) => {
      const [imageModelOptions, videoModelOptions] = await Promise.all([preloadModelOptions('image', 'any-published'), preloadModelOptions('video', 'any-published')])
      const defaultModels = await loadStoryboardDefaultModels(imageModelOptions, videoModelOptions)
      const { nodes } = useGenerationCanvasStore.getState()
      const row = deriveStoryboardRowRuntimes({ plan: context.plan, designId, nodes, imageModelOptions, videoModelOptions, defaultModels }).find((candidate) => stableShotId(candidate.shot) === shotId)
      if (!row) return
      if (row.exec.recoverableNode) {
        const { id } = row.exec.recoverableNode
        await recoverNodeResult(id, project)
        return
      }
      if (row.exec.status === 'missing-required') {
        onFailure(i18n.t('timelineEditor.gap.missingReference', { index: String(row.shot.index).padStart(2, '0'), slots: row.exec.missingSlots.map((slot) => slot.label).join('、') }))
        return
      }
      const blocker = await resolveGeneratableGate(context.plan, project.binding.projectId, getDesktopBridge()?.generationStrategy, [shotId])
      if (blocker) {
        onFailure(describeBlocker(i18n.t.bind(i18n), blocker))
        return
      }
      await generateShotRow(context, row.shot, row.mode)
    },
  })
}
