import { historicalGenerationModel } from '../../../generationCanvas/model/historicalGenerationModel'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { isUnsettledQueueEntry, type GenerationQueueEntry } from '../../../generationCanvas/runner/generationQueueStore'
import { deriveAnchorCardRuntimes, deriveStoryboardRowRuntimes } from './storyboardRowStatus'
import { canvasReferenceAssets, originalReferenceAddress, resolveReferenceMentions, type ReferenceAssetIndex } from '../../../../../electron/shared/canvas/canvasReferenceUrl'
import type { PlanReferenceBinding, PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { stableShotId } from '../../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import { hasUsableResult } from '../../../generationCanvas/runner/generationScopeFacts'
import { autoReferencePlan, projectReferenceWave, referenceImages, type StoryboardModelDefaults } from './storyboardReferencePlan'
export { autoReferencePlan, autoReferencedMode, imageReferenceMode, type StoryboardModelDefaults } from './storyboardReferencePlan'

/** Editor effects and the reference-to-shot phase boundary share the same ready/settled census. */
function canvasReferenceInputs(
  plan: StoryboardPlan, designId: string, nodes: GenerationCanvasNode[], entries: readonly GenerationQueueEntry[],
) {
  const cards = deriveAnchorCardRuntimes({ plan, designId, nodes })
  const active = new Set(entries.filter(isUnsettledQueueEntry).map(entry => entry.nodeId))
  const rows = deriveStoryboardRowRuntimes({ plan, designId, nodes, imageModelOptions: [], videoModelOptions: [] })
  const byId = new Map(nodes.map(node => [node.id, node]))
  const settled = new Set(rows.filter(row => historicalGenerationModel(row.exec.node) || historicalGenerationModel(row.exec.keyframeNode)
    || Object.values(row.exec.frameStates ?? {}).some(state => state.nodeId && historicalGenerationModel(byId.get(state.nodeId)))
    || hasUsableResult(row.exec.keyframeNode) || row.exec.displayUrl || row.exec.status === 'generating' || row.exec.status === 'recoverable'
    || (row.exec.node && active.has(row.exec.node.id)) || (row.exec.keyframeNode && active.has(row.exec.keyframeNode.id))).map(row => stableShotId(row.shot)))
  return { cards, settled }
}

export function autoReferenceFromCanvas<P extends StoryboardPlan>(
  plan: P,
  designId: string,
  nodes: GenerationCanvasNode[],
  entries: readonly GenerationQueueEntry[],
  defaults?: StoryboardModelDefaults,
): P {
  const { cards, settled } = canvasReferenceInputs(plan, designId, nodes, entries)
  return autoReferencePlan(plan, referenceImages(cards).images, settled, defaults)
}

export function referenceWaveFromCanvas(
  plan: StoryboardPlan, designId: string, nodes: GenerationCanvasNode[], entries: readonly GenerationQueueEntry[], defaults: StoryboardModelDefaults,
) {
  const { cards, settled } = canvasReferenceInputs(plan, designId, nodes, entries)
  return projectReferenceWave(plan, cards, settled, defaults)
}

/** 老方案的提及和画布请求共用已有素材编号。只投影，不写盘。 */
export const upgradePromptReferenceUrls = (prompt: string, nodes: readonly GenerationCanvasNode[]): string =>
  resolveReferenceMentions(prompt, canvasReferenceAssets(nodes))

function upgradeReferenceBindings(
  bindings: PlanShot['referenceBindings'],
  assets: ReferenceAssetIndex,
): PlanShot['referenceBindings'] {
  if (!bindings) return bindings
  let changed = false
  const next: Record<string, PlanReferenceBinding[]> = {}
  for (const [slotKey, bucket] of Object.entries(bindings)) {
    if (!Array.isArray(bucket)) { next[slotKey] = bucket; continue }
    const seen = new Set<string>()
    const upgradedBucket: PlanReferenceBinding[] = []
    for (const binding of bucket) {
      const id = binding?.url ? assets.identify(binding.url) : undefined
      const original = id ? assets.original(id) : undefined
      const key = id ?? binding?.url
      if (key && seen.has(key)) { changed = true; continue }
      if (key) seen.add(key)
      if (original && original !== binding.url) {
        changed = true
        upgradedBucket.push({ ...binding, url: original })
      } else upgradedBucket.push(binding)
    }
    next[slotKey] = upgradedBucket
  }
  return changed ? next : bindings
}

/**
 * 老项目兼容（只在生成/草稿阶段运行，不在打开项目时改盘）：
 * 方案里绑定的参考图、提示词里的 @、画面计划里的绑定若仍存着画布节点的小图地址（result.thumbnailUrl），
 * 按画布节点认回对应的原图地址（result.url），两处一起换以保持 @imageN 编号一致；
 * 原件缺失时保留卡片上的预览，发送准备会在对应行提示重新导入。
 */
export function upgradeShotReferenceUrls(shot: PlanShot, nodes: readonly GenerationCanvasNode[]): PlanShot {
  const assets = canvasReferenceAssets(nodes)
  const prompt = resolveReferenceMentions(shot.prompt, assets)
  const referenceBindings = upgradeReferenceBindings(shot.referenceBindings, assets)
  let framesChanged = false
  const frames = shot.frames?.map((frame) => {
    if (frame.source.kind === 'generate') {
      const framePrompt = resolveReferenceMentions(frame.source.prompt, assets)
      const frameBindings = upgradeReferenceBindings(frame.source.referenceBindings, assets)
      if (framePrompt === frame.source.prompt && frameBindings === frame.source.referenceBindings) return frame
      framesChanged = true
      return {
        ...frame,
        source: {
          ...frame.source,
          prompt: framePrompt,
          ...(frameBindings !== undefined ? { referenceBindings: frameBindings } : {}),
        },
      }
    }
    const bindingUrl = frame.source.binding.url
    const upgraded = bindingUrl ? originalReferenceAddress(assets, bindingUrl) : undefined
    if (!upgraded || upgraded === bindingUrl) return frame
    framesChanged = true
    return { ...frame, source: { ...frame.source, binding: { ...frame.source.binding, url: upgraded } } }
  })
  let transitionsChanged = false
  const frameTransitions = shot.frameTransitions?.map((transition) => {
    const nextPrompt = resolveReferenceMentions(transition.prompt, assets)
    if (nextPrompt === transition.prompt) return transition
    transitionsChanged = true
    return { ...transition, prompt: nextPrompt }
  })
  if (prompt === shot.prompt && referenceBindings === shot.referenceBindings && !framesChanged && !transitionsChanged) return shot
  return {
    ...shot,
    prompt,
    ...(referenceBindings !== undefined ? { referenceBindings } : {}),
    ...(framesChanged ? { frames } : {}),
    ...(transitionsChanged ? { frameTransitions } : {}),
  }
}
