import { historicalGenerationModel } from '../../../generationCanvas/model/historicalGenerationModel'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { isUnsettledQueueEntry, type GenerationQueueEntry } from '../../../generationCanvas/runner/generationQueueStore'
import { deriveAnchorCardRuntimes, deriveStoryboardRowRuntimes } from './storyboardRowStatus'
import { resultUrl } from '../../../../../electron/shared/canvas/canvasReferenceUrl'
import type { PlanReferenceBinding, PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { stableShotId } from '../../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import { hasUsableResult } from '../../../generationCanvas/runner/generationScopeFacts'
import { encodeMention, hasMentions, parsePromptSegments } from '../../../assets/promptMentions'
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

const fullUrlMaps = new WeakMap<readonly GenerationCanvasNode[], ReadonlyMap<string, string>>()
/** 画布上每张图的小图地址 → 原图地址。一份画布只算一次：改一处方案要把每一镜都投影一遍。 */
function thumbnailToFullUrlMap(nodes: readonly GenerationCanvasNode[]): ReadonlyMap<string, string> {
  const known = fullUrlMaps.get(nodes)
  if (known) return known
  const map = new Map<string, string>()
  fullUrlMaps.set(nodes, map)
  for (const node of nodes) {
    for (const entry of [...(node.history ?? []), node.result]) {
      if (!entry) continue
      const thumb = typeof entry.thumbnailUrl === 'string' ? entry.thumbnailUrl.trim() : ''
      const full = resultUrl(entry)
      if (thumb && full && thumb !== full) map.set(thumb, full)
    }
  }
  return map
}

/** 一段词里的 @ 若还指着小图，换成原图。画布上自己改过的词和方案里的词用同一条。 */
export const upgradePromptReferenceUrls = (prompt: string, nodes: readonly GenerationCanvasNode[]): string =>
  upgradeMentionUrls(prompt, thumbnailToFullUrlMap(nodes))

function upgradeMentionUrls(prompt: string, map: ReadonlyMap<string, string>): string {
  if (!prompt || !hasMentions(prompt)) return prompt
  let changed = false
  const next = parsePromptSegments(prompt).map((segment) => {
    if (segment.type !== 'mention') return segment.value
    const upgraded = map.get(segment.url)
    if (upgraded && upgraded !== segment.url) {
      changed = true
      return encodeMention(upgraded)
    }
    return encodeMention(segment.url)
  }).join('')
  return changed ? next : prompt
}

function upgradeReferenceBindings(
  bindings: PlanShot['referenceBindings'],
  map: ReadonlyMap<string, string>,
): PlanShot['referenceBindings'] {
  if (!bindings) return bindings
  let changed = false
  const next: Record<string, PlanReferenceBinding[]> = {}
  for (const [slotKey, bucket] of Object.entries(bindings)) {
    if (!Array.isArray(bucket)) { next[slotKey] = bucket; continue }
    const seen = new Set<string>()
    const upgradedBucket: PlanReferenceBinding[] = []
    for (const binding of bucket) {
      const upgraded = binding?.url ? map.get(binding.url) : undefined
      const url = upgraded ?? binding?.url
      if (upgraded && upgraded !== binding.url) changed = true
      if (url && seen.has(url)) { changed = true; continue }
      if (url) seen.add(url)
      upgradedBucket.push(upgraded && upgraded !== binding.url ? { ...binding, url } : binding)
    }
    next[slotKey] = upgradedBucket
  }
  return changed ? next : bindings
}

/**
 * 老项目兼容（只在生成/草稿阶段运行，不在打开项目时改盘）：
 * 方案里绑定的参考图、提示词里的 @、画面计划里的绑定若仍存着画布节点的小图地址（result.thumbnailUrl），
 * 按画布节点认回对应的原图地址（result.url），两处一起换以保持 @imageN 编号一致；
 * 节点已删、认不回来的照旧用小图发，不报错拦住。
 */
export function upgradeShotReferenceUrls(shot: PlanShot, nodes: readonly GenerationCanvasNode[]): PlanShot {
  const map = thumbnailToFullUrlMap(nodes)
  if (map.size === 0) return shot
  const prompt = upgradeMentionUrls(shot.prompt, map)
  const referenceBindings = upgradeReferenceBindings(shot.referenceBindings, map)
  let framesChanged = false
  const frames = shot.frames?.map((frame) => {
    if (frame.source.kind === 'generate') {
      const framePrompt = upgradeMentionUrls(frame.source.prompt, map)
      const frameBindings = upgradeReferenceBindings(frame.source.referenceBindings, map)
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
    const upgraded = bindingUrl ? map.get(bindingUrl) : undefined
    if (!upgraded || upgraded === bindingUrl) return frame
    framesChanged = true
    return { ...frame, source: { ...frame.source, binding: { ...frame.source.binding, url: upgraded } } }
  })
  let transitionsChanged = false
  const frameTransitions = shot.frameTransitions?.map((transition) => {
    const nextPrompt = upgradeMentionUrls(transition.prompt, map)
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
