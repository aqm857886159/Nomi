import { classifyGenerationScope, NO_CURRENT_OFFER, resolveUndecidedGenerationShotScope } from '../../../electron/shared/agentCapabilities/generationShotScope'
import { storyboardPresentation } from './storyboardPresentEdits'
import { hasUsableResult, storyboardAnchorScopeItem, storyboardRowScopeItem } from '../generationCanvas/runner/generationScopeFacts'
import { findUniqueShotNode, presentationTarget } from '../creation/storyboard/exec/storyboardNodeBinding'
import { createStoryboardActionGuard } from '../creation/storyboard/exec/storyboardActionGuard'
import { isRunTargetLoaded, readRunProjectRecord } from '../generationCanvas/runner/runProjectDelivery'
import { preloadModelOptions } from '../../config/useModelOptions'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { loadStoryboardDefaultModels } from '../creation/storyboard/shotRow/useStoryboardDefaultModel'
import { deriveStoryboardBatch, deriveStoryboardRowRuntimes, deriveAnchorCardRuntimes } from '../creation/storyboard/exec/storyboardRowStatus'
import { getDesktopBridge } from '../../desktop/bridge'
import { resolveGeneratableGate } from '../creation/storyboard/strategyGate'
import { unavailableStoryboardShots } from './storyboardUnavailableShots'
import { afterReferenceWave } from '../creation/storyboard/exec/storyboardRowDrafts'
import { generateAnchorCard, runStoryboardBatch } from '../creation/storyboard/exec/storyboardRowActions'
import { mergeRunOutcomes, type GenerationRunOutcome } from '../generationCanvas/runner/generationRunOutcome'
import type { StoryboardPresentResult } from '../../../electron/shared/agentLane/generateUserDecision'

function declined(designId: string, shotIds: readonly string[], outcomes: readonly GenerationRunOutcome[]): StoryboardPresentResult {
  return { status: 'presented' as const, designId, shotIds, decision: mergeRunOutcomes(outcomes) }
}

/** 方案正本住在项目记录里；本地内容 token 与编辑器自己的所有权闸用的是同一套比对。 */
function readDesign(documentId: string, designId: string) {
  const design = (useWorkbenchStore.getState().storyboardDesignsByDocumentId[documentId] ?? [])
    .find(value => value.id === designId)
  if (!design) throw new Error('storyboard_design_missing')
  return design
}

/** The existing renderer bridge supplies identity; original actions still own all paid behavior. */
export async function presentStoryboard(data: Record<string, unknown>): Promise<StoryboardPresentResult> {
  const { projectId, designId, sourceDocumentId } = data
  if (typeof projectId !== 'string' || typeof designId !== 'string' || typeof sourceDocumentId !== 'string') {
    throw new Error('storyboard_target_required')
  }
  return withProjectAction(async project => {
    project.assertCurrent()
    if (project.binding.projectId !== projectId) throw new Error('storyboard_project_changed')
    let plan = readDesign(sourceDocumentId, designId).plan
    const ids = [...plan.anchors.map(anchor => anchor.id), ...plan.shots.map(shot => shot.shotId!)]
    // 文稿方案没有出价账：不点名 = 这一轮的全部（锚卡 + 镜头），点名只认方案里的；规则与 Agent 的 generate 是同一条。
    const requested = resolveUndecidedGenerationShotScope({ door: 'present', planShotIds: ids, requested: data.shotIds, currentOffer: NO_CURRENT_OFFER, offerable: ids })
    // A card rebound elsewhere is no longer a blank row of this design. Narrowing the remainder never names a retry.
    const moved = data.excludedShotIds ?? []
    if (!Array.isArray(moved) || !moved.every(id => typeof id === 'string')) throw new Error('storyboard_content_conflict')
    const excluded = new Set<string>(moved)
    if (plan.anchors.some(anchor => excluded.has(anchor.id))) {
      const wave = afterReferenceWave({ documentId: sourceDocumentId, designId, plan })
      for (const id of wave.shotsNeeding(excluded)) excluded.add(id)
    }
    if (data.shotIds !== undefined && requested.some(id => excluded.has(id))) throw new Error('storyboard_content_conflict')
    const scope = data.shotIds === undefined ? requested.filter(id => !excluded.has(id)) : requested
    if (!scope.length) return { status: 'presented' as const, designId, shotIds: scope, decision: 'nothing-to-run' as const }
    const presentation = storyboardPresentation(data, project.binding, plan, sourceDocumentId, designId, scope)
    const [imageModelOptions, videoModelOptions] = await Promise.all([preloadModelOptions('image', 'any-published'), preloadModelOptions('video', 'any-published')])
    const defaultModels = await loadStoryboardDefaultModels(imageModelOptions, videoModelOptions)
    project.assertCurrent()
    const actionGuard = createStoryboardActionGuard({ plan, designId, shotIds: scope,
      readPlan: async () => {
        const designs = isRunTargetLoaded(project.binding) ? useWorkbenchStore.getState().storyboardDesignsByDocumentId : (await readRunProjectRecord(project.binding))?.payload.storyboardDesignsByDocumentId
        return designs?.[sourceDocumentId]?.find(value => value.id === designId)?.plan
      },
      editPlan: edit => { project.assertCurrent(); return useWorkbenchStore.getState().editStoryboardPlan({ documentId: sourceDocumentId, designId, recordHistory: false }, edit)?.plan ?? null },
    })
    const assertAuthorCurrent = actionGuard.assertAuthorCurrent
    const assertCurrent = async (targets = scope) => {
      project.assertCurrent()
      await actionGuard.assertCurrent(targets)
      project.assertCurrent()
      if (presentation.targets.size && !targets.every(presentation.current)) throw new Error('storyboard_content_conflict')
    }
    await assertCurrent()
    const canvas = useGenerationCanvasStore.getState()
    const context = { documentId: sourceDocumentId, designId, plan, assertCurrent, assertAuthorCurrent, actionGuard,
      ...(presentation.targets.size ? { targetCurrent: presentation.current } : {}),
      gesture: { source: 'agent' as const, txnId: crypto.randomUUID(), canWrite: () => { project.assertCurrent(); return !project.signal.aborted } } }
    const runtimes = () => deriveStoryboardRowRuntimes({ plan, designId,
      nodes: useGenerationCanvasStore.getState().nodes, imageModelOptions, videoModelOptions, defaultModels })
    const anchors = deriveAnchorCardRuntimes({ plan, designId, nodes: canvas.nodes, projectId })
    // 每一次问都可能被他拒掉，所以逐次收结局，最后合成一个（规则见 `mergeRunOutcomes`）。
    const outcomes: GenerationRunOutcome[] = []
    // 哪几张参考卡要先生成：共用主人的 anchor-wave 意图（与表上「生成未生成的」同一个判据）。
    const visualAnchors = anchors.filter(value => scope.includes(value.anchor.id) && value.visual && (value.node || !value.resultUrl))
    const toGenerate = new Set(classifyGenerationScope('anchor-wave', visualAnchors.map(entry => storyboardAnchorScopeItem(entry.anchor.id, entry.node)))
      .filter(row => row.state === 'checked').map(row => row.id))
    for (const entry of visualAnchors) {
      if (!toGenerate.has(entry.anchor.id)) continue
      const anchorContext = { ...context, assertCurrent: () => assertCurrent([entry.anchor.id]) }
      await anchorContext.assertCurrent()
      outcomes.push(await generateAnchorCard(anchorContext, entry.anchor))
      if (outcomes.at(-1) === 'started') presentation.targets.delete(entry.anchor.id)
      // 他对锚卡说了「不」，就别再拿下一张卡追问他——这一次 present 到此为止。
      if (outcomes[outcomes.length - 1] === 'declined') return declined(designId, scope, outcomes)
    }
    plan = await actionGuard.refreshReferences()
    context.plan = plan
    const selected = runtimes().filter(row => scope.includes(row.shot.shotId!))
    const ordinary = new Set(deriveStoryboardBatch(selected).runnable)
    let rows = selected.filter(row => {
      const id = row.shot.shotId!
      // 补余只看这镜是否仍有成片。重拍失败会留下可用的上一版，表格的手动批量仍可重试。
      if (data.shotIds === undefined && hasUsableResult(row.exec.node)) return false
      if (!presentation.revised.has(id)) return ordinary.has(row)
      // A previous result masks missing slots in the display status. Retrying needs today's inputs.
      return !row.exec.missingSlots.length && classifyGenerationScope('shot-row', [storyboardRowScopeItem(id, row.exec.status)])[0]?.state === 'checked'
    })
    if (data.shotIds === undefined) {
      // 没有历史出价的文稿也可能已有卡。补余只认唯一主卡，确认前后沿用点名时的身份核对。
      const { nodes } = useGenerationCanvasStore.getState()
      rows = rows.filter(({ shot, exec }) => {
        if (!exec.node) return true
        const owner = findUniqueShotNode(nodes, designId, shot)
        if (!owner || owner.id !== exec.node.id) return false
        presentation.targets.set(shot.shotId!, presentationTarget(shot.shotId!, owner))
        return true
      })
      if (presentation.targets.size) context.targetCurrent = presentation.current
    }
    const blocker = await resolveGeneratableGate(plan, projectId, getDesktopBridge()?.generationStrategy,
      rows.map(row => row.shot.shotId!))
    if (blocker) return { status: 'blocked' as const, designId, shotIds: scope, blocker }
    const unavailableShots = await unavailableStoryboardShots(rows.map(row => row.shot), useGenerationCanvasStore.getState().nodes)
    await assertCurrent()
    // 整批：他在卡上点了确认、每一镜的出价开好那一刻就交回（发动机收敛第一刀第 3 步「交回 operation」）——不再等整批跑完才回话。
    // 之后的派发、结果、每一镜的结局都在各自的单镜 Run 里（`operations`），批量照常在画布上跑完。
    let operations: string[] | undefined
    if (rows.length) {
      let consented: (runIds: string[]) => void = () => undefined
      const onConsent = new Promise<{ consented: string[] }>((resolve) => { consented = (runIds) => resolve({ consented: runIds }) })
      const batch = runStoryboardBatch(context, rows, undefined, consented)
      const first = await Promise.race([batch.then((outcome) => ({ outcome })), onConsent])
      if ('consented' in first) {
        operations = first.consented
        outcomes.push('started')
        // 已经交回了：整批在后台跑，跑挂由批量自己的失败汇总说话（runPlanWithToasts），这里不再有人等它的结果。
        void batch.catch(() => undefined)
      } else {
        // 卡没人答就换了项目：照实报停下，不回一句含糊的「已摆出」。
        if (first.outcome === 'unavailable') project.assertCurrent()
        outcomes.push(first.outcome)
      }
    }
    // 2026-09-22：这里原来写着「Original confirmation returns void for both acceptance and
    // cancellation」，然后无条件回 `presented`——**结局被扔在这一行**。于是 Agent 的 `generate`
    // 读不到任何结论，只好以 `generation_approval_unavailable` 的**错误形状**回给模型并进熔断
    // （run5：A1 一次、A3 两次，与答框次数一一对应）。现在把它带回去。
    return { status: 'presented' as const, designId, shotIds: scope, decision: mergeRunOutcomes(outcomes), ...(operations ? { operations } : {}),
      ...(unavailableShots.length ? { unavailableShots } : {}) }
  }, () => { throw new Error('storyboard_project_unavailable') })
}
