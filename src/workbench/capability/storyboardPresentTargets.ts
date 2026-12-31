import type { PresentationTarget } from '../../../electron/shared/agentCapabilities/generationPlanSchemas'
import { stamp } from '../../../electron/shared/agentCapabilities/seenWrite'
import { resolveShotParams } from '../../../electron/shared/storyboard/storyboardShotScope'
import { findUniqueAnchorNode, findUniqueShotNode, presentationTarget } from '../creation/storyboard/exec/storyboardNodeBinding'
import { stableShotId, type StoryboardPlan } from '../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { landedNodeLive } from './landedShotIntent'

function sameTarget(a: PresentationTarget, b: PresentationTarget) {
  return a.shotId === b.shotId && a.nodeId === b.nodeId && a.prior === b.prior &&
    a.resultId === b.resultId && a.versionNo === b.versionNo
}

/** 这一次报价对着哪几张卡：点头之前换了版、删了、复制出第二张，都不许发到别的卡或别的版本上。 */
export function storyboardPresentation(data: Record<string, unknown>, plan: StoryboardPlan, designId: string, scope: readonly string[]) {
  const targets = new Map<string, PresentationTarget>()
  const quoted = new Map<string, string | null>()
  if (data.presentationTargets !== undefined) {
    if (!Array.isArray(data.presentationTargets)) throw new Error('storyboard_content_conflict')
    for (const target of data.presentationTargets as PresentationTarget[]) {
      if (!target?.nodeId || !scope.includes(target.shotId) || targets.has(target.shotId)) throw new Error('storyboard_content_conflict')
      targets.set(target.shotId, target)
    }
  }
  /** 这一镜 / 这张参考卡唯一的主卡；没有或有两张 → undefined，不替他挑。 */
  const owner = (id: string): GenerationCanvasNode | undefined => {
    const { nodes } = useGenerationCanvasStore.getState()
    const shot = plan.shots.find(item => stableShotId(item) === id)
    const anchor = shot ? undefined : plan.anchors.find(item => item.id === id)
    return shot ? findUniqueShotNode(nodes, designId, shot) : anchor && findUniqueAnchorNode(nodes, designId, anchor)
  }
  const contentOf = (id: string, node: GenerationCanvasNode) => {
    const shot = plan.shots.find(item => stableShotId(item) === id)
    return stamp([landedNodeLive(node, Object.keys(shot ? resolveShotParams(plan, shot) : {})), node.references, node.runs?.[0]?.id, node.resultVersionMax])
  }
  /** 认下此刻这张卡。认不出唯一一张 → false。 */
  const hold = (id: string, node: GenerationCanvasNode) => {
    const current = owner(id)
    if (current?.id !== node.id) return false
    targets.set(id, presentationTarget(id, current))
    return true
  }
  /** 重做：连报价那一刻的字、参数、参考一起认下。 */
  const holdContent = (id: string, node: GenerationCanvasNode) => {
    if (!hold(id, node)) return false
    quoted.set(id, contentOf(id, node))
    return true
  }
  const current = (id: string) => {
    const target = targets.get(id)
    if (!target) return true
    const node = owner(id)
    return Boolean(node && sameTarget(target, presentationTarget(id, node)))
  }
  /** 卡开着的时候问：还是报价那一刻的内容吗。点了头以后分镜行会写回卡片，那是照报的写，不再问。 */
  const asQuoted = (id: string) => {
    const node = quoted.has(id) && owner(id)
    return !node || quoted.get(id) === contentOf(id, node)
  }
  return { targets, current, asQuoted, hold, holdContent }
}
