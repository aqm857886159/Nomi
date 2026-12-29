// 节点「定稿」（写 meta.frozen）的唯一操作者。
//
// 写入务必全量带上旧 meta：漏了 `referenceSheet`，这张卡就不再是「视觉锚」，按锚找它的地方全都看不见它。

import { ANCHOR_META_KEYS, isAnchorFrozen, type AnchorFrozenMark } from '../../../../electron/shared/canvas/anchorBible'
import { hasUsableResult } from '../runner/generationScopeFacts'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

/**
 * 节点 `meta.frozen` 统一开关（分镜行 / 参考卡 / 画布与列表节点工具栏唯一写口）：
 * 出过片的节点标记定稿（跳过批量重跑，仍可单独重生成；非编辑锁）。
 */
export function toggleNodeBatchFrozen(nodeId: string): void {
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find((candidate) => candidate.id === nodeId)
  if (!node) return
  if (isAnchorFrozen(node)) {
    const nextMeta = { ...(node.meta || {}) }
    delete nextMeta[ANCHOR_META_KEYS.frozen]
    store.updateNode(nodeId, { meta: nextMeta })
    return
  }
  if (!hasUsableResult(node)) return
  const frozen: AnchorFrozenMark = { at: Date.now(), by: 'user' }
  store.updateNode(nodeId, { meta: { ...(node.meta || {}), [ANCHOR_META_KEYS.frozen]: frozen } })
}

const NON_BATCH_FREEZE_KINDS = new Set(['asset', 'panorama', 'whiteboard', 'agent-artifact', 'director', 'clip', 'shot_table'])

/**
 * 节点工具栏的「定稿跳过批量（已出片节点，含参考卡）」属性集。
 * 视觉锚不再用突出「定妆」钮拦截下游（#277），与普通已出片节点共用「⋯ 更多」里的 `toggle-frozen` 定稿锁。
 */
export function anchorFreezeToolbarProps(node: GenerationCanvasNode): {
  canFreezeShot: boolean
  frozen: boolean
  onToggleFreeze?: () => void
} {
  const canFreezeShot = hasUsableResult(node) && !NON_BATCH_FREEZE_KINDS.has(node.kind)
  return {
    canFreezeShot,
    frozen: isAnchorFrozen(node),
    onToggleFreeze: canFreezeShot ? () => toggleNodeBatchFrozen(node.id) : undefined,
  }
}
