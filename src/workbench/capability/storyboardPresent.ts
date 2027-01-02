import { agentOfferIntent, classifyGenerationScope, NO_CURRENT_OFFER, resolveUndecidedGenerationShotScope, type LeftOutShot, type ScopeItemFacts } from '../../../electron/shared/agentCapabilities/generationShotScope'
import { storyboardPresentation } from './storyboardPresentTargets'
import { hasUsableResult, storyboardAnchorScopeItem, storyboardRowScopeItem } from '../generationCanvas/runner/generationScopeFacts'
import { createStoryboardActionGuard } from '../creation/storyboard/exec/storyboardActionGuard'
import { isRunTargetLoaded, readRunProjectRecord } from '../generationCanvas/runner/runProjectDelivery'
import { preloadModelOptions } from '../../config/useModelOptions'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { loadStoryboardDefaultModels } from '../creation/storyboard/shotRow/useStoryboardDefaultModel'
import { deriveStoryboardRowRuntimes, deriveAnchorCardRuntimes, type StoryboardRowRuntime } from '../creation/storyboard/exec/storyboardRowStatus'
import { getDesktopBridge } from '../../desktop/bridge'
import { resolveGeneratableGate } from '../creation/storyboard/strategyGate'
import { unavailableStoryboardShots } from './storyboardUnavailableShots'
import { cardsBeforeShots } from '../creation/storyboard/exec/storyboardBatchSelection'
import { afterReferenceWave } from '../creation/storyboard/exec/storyboardRowDrafts'
import { generateAnchorCard, regenerateAnchorCard, runStoryboardBatch } from '../creation/storyboard/exec/storyboardRowActions'
import { mergeRunOutcomes, type GenerationRunOutcome } from '../generationCanvas/runner/generationRunOutcome'
import type { StoryboardPresentResult } from '../../../electron/shared/agentLane/generateUserDecision'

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
      const wave = await afterReferenceWave({ documentId: sourceDocumentId, designId, plan })
      for (const id of wave.shotsNeeding(excluded)) excluded.add(id)
    }
    if (data.shotIds !== undefined && requested.some(id => excluded.has(id))) throw new Error('storyboard_content_conflict')
    const scope = data.shotIds === undefined ? requested.filter(id => !excluded.has(id)) : requested
    if (!scope.length) return { status: 'presented' as const, designId, shotIds: scope, decision: 'nothing-to-run' as const }
    const named = data.shotIds !== undefined
    const anotherTake = data.anotherTake === true
    if (anotherTake && !named) throw new Error('storyboard_content_conflict')
    const intent = agentOfferIntent(anotherTake)
    const leftOut: LeftOutShot[] = []
    const unused = new Set<string>()
    const presentation = storyboardPresentation(data, plan, designId, scope)
    const [imageModelOptions, videoModelOptions] = await Promise.all([preloadModelOptions('image', 'any-published'), preloadModelOptions('video', 'any-published')])
    const defaultModels = await loadStoryboardDefaultModels(imageModelOptions, videoModelOptions)
    project.assertCurrent()
    // 每一次问都可能被他拒掉，所以逐次收结局，最后合成一个（规则见 `mergeRunOutcomes`）。
    const outcomes: GenerationRunOutcome[] = []
    const presented = (extra: Partial<Extract<StoryboardPresentResult, { status: 'presented' }>> = {}): StoryboardPresentResult => {
      const skipped = new Set(leftOut.map(entry => entry.shotId))
      return { status: 'presented', designId, shotIds: scope.filter(id => !skipped.has(id) && !unused.has(id)), decision: mergeRunOutcomes(outcomes),
        ...(leftOut.length ? { leftOut } : {}), ...extra }
    }
    const actionGuard = createStoryboardActionGuard({ plan, designId, shotIds: scope,
      readPlan: async () => {
        const designs = isRunTargetLoaded(project.binding) ? useWorkbenchStore.getState().storyboardDesignsByDocumentId : (await readRunProjectRecord(project.binding))?.payload.storyboardDesignsByDocumentId
        return designs?.[sourceDocumentId]?.find(value => value.id === designId)?.plan
      },
      editPlan: edit => { project.assertCurrent(); return useWorkbenchStore.getState().editStoryboardPlan({ documentId: sourceDocumentId, designId, recordHistory: false }, edit)?.plan ?? null },
    })
    const assertAuthorCurrent = actionGuard.assertAuthorCurrent
    const assertCurrent = async (targets: readonly string[] = scope) => {
      project.assertCurrent()
      await actionGuard.assertCurrent(targets)
      project.assertCurrent()
      if (!targets.every(presentation.current)) throw new Error('storyboard_content_conflict')
    }
    const assertQuoted = async () => {
      if (!presentation.targets.size) return
      await assertCurrent()
      if (!scope.every(presentation.asQuoted)) throw new Error('storyboard_content_conflict')
    }
    await assertCurrent()
    const canvas = useGenerationCanvasStore.getState()
    const context = { documentId: sourceDocumentId, designId, plan, assertCurrent, assertQuoted, assertAuthorCurrent, actionGuard, targetCurrent: presentation.current,
      gesture: { source: 'agent' as const, txnId: crypto.randomUUID(), canWrite: () => { project.assertCurrent(); return !project.signal.aborted } } }
    const runtimes = () => deriveStoryboardRowRuntimes({ plan, designId,
      nodes: useGenerationCanvasStore.getState().nodes, imageModelOptions, videoModelOptions, defaultModels })
    const anchors = deriveAnchorCardRuntimes({ plan, designId, nodes: canvas.nodes, projectId })
    /** 摆不摆由共用主人按 `intent` 定；不摆的说得出为什么。 */
    const unofferedBecause = (item: ScopeItemFacts, missing = false): LeftOutShot['reason'] | undefined => {
      const [row] = classifyGenerationScope(intent, [item])
      return row.state !== 'checked' ? row.reason : missing ? 'missing-required' : undefined
    }
    // 有没有图只看卡上：上一次重拍失败、手里还留着上一版的，也是有图。旧图会盖住「缺参考」，所以缺不缺另看今天的。
    const rowUnofferedBecause = ({ shot, exec }: StoryboardRowRuntime) => {
      const hasResult = hasUsableResult(exec.node)
      return unofferedBecause({ ...storyboardRowScopeItem(shot.shotId!, exec.status), hasResult }, hasResult && exec.missingSlots.length > 0)
    }
    /** 点了名却没摆的记下为什么，回话要逐镜说得出来。 */
    const offered = (shotId: string, reason: LeftOutShot['reason'] | undefined) => {
      if (reason && named) leftOut.push({ shotId, reason })
      return !reason
    }
    // 镜头要用的参考卡跟着镜头报：同一张报价、他点一次头、参考先出。没有镜头带得上的，他点了名、或这次没有镜头要出才单独问。
    const shotsToSend = runtimes().filter(row => scope.includes(row.shot.shotId!) && !rowUnofferedBecause(row))
    const withShots = new Set((await cardsBeforeShots(context, shotsToSend)).anchors.map(anchor => anchor.id))
    for (const { anchor, node, visual, referenceUrl } of anchors) {
      if (!scope.includes(anchor.id) || !visual) continue
      // 他自己放进来的设定图没有卡，谈不上重出一版。
      if (!node && referenceUrl) {
        if (named) leftOut.push({ shotId: anchor.id, reason: 'frozen' })
        continue
      }
      if (!offered(anchor.id, unofferedBecause(storyboardAnchorScopeItem(anchor.id, node)))) continue
      const anchorContext = { ...context, assertCurrent: () => assertCurrent([anchor.id]) }
      const redo = node && hasUsableResult(node) ? node : undefined
      if (redo && !presentation.hold(anchor.id, redo)) throw new Error('storyboard_content_conflict')
      await anchorContext.assertCurrent()
      if (withShots.has(anchor.id) || (!named && shotsToSend.length)) {
        // 出好以后它就换了版；确认前后是不是还空着，整批自己另有一道在看。
        presentation.targets.delete(anchor.id)
        if (!withShots.has(anchor.id)) unused.add(anchor.id)
        continue
      }
      outcomes.push(await (redo ? regenerateAnchorCard(anchorContext, anchor, redo) : generateAnchorCard(anchorContext, anchor)))
      if (outcomes.at(-1) === 'started') presentation.targets.delete(anchor.id)
      // 他对锚卡说了「不」，就别再拿下一张卡追问他——这一次 present 到此为止。
      if (outcomes.at(-1) === 'declined') return presented()
    }
    plan = await actionGuard.refreshReferences()
    context.plan = plan
    const rows = runtimes().filter((row) => {
      const { exec } = row
      const id = row.shot.shotId!
      if (!scope.includes(id) || !offered(id, rowUnofferedBecause(row))) return false
      if (!exec.node) return true
      if (hasUsableResult(exec.node)) {
        if (!presentation.holdContent(id, exec.node)) throw new Error('storyboard_content_conflict')
        return true
      }
      // 没有历史出价的文稿也可能已有卡。补余只认唯一主卡，不替他在两张里挑一张。
      return named || presentation.hold(id, exec.node)
    })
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
      const onLeftOut = (shotIds: readonly string[]) => {
        for (const shotId of shotIds) {
          if (!leftOut.some(entry => entry.shotId === shotId)) leftOut.push({ shotId, reason: 'changed' })
        }
      }
      const batch = runStoryboardBatch(context, rows, undefined, consented, onLeftOut)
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
    return presented({ ...(operations ? { operations } : {}), ...(unavailableShots.length ? { unavailableShots } : {}) })
  }, () => { throw new Error('storyboard_project_unavailable') })
}
