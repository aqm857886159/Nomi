import type { NodeGroup } from './generationCanvasTypes'

/**
 * 返回当前选中的编组，供框选中态、编组工具条和取消编组操作使用。
 * 选中唯一现存成员也算选中编组。连线把手归属由 projectGroupConnectionPorts 决定：
 * 展开框只有一个成员时由成员独占「+」，至少两个成员的展开框和折叠卡使用编组端口。
 *
 * 两种选中法，对应编组的两种样子：
 * - 空框 / 折叠编组卡：框本身就是选区（`selectedFrameId`，Delete 删的就是它，见 useCanvasFrameActions）。
 * - 有成员的展开框：点框 = 选中它的全部成员（useCanvasSelectionDrag.handleGroupFramePointerDown），
 *   所以选区恰好等于某个编组的全部现存成员时就选中了这个编组。多选了成员之外的卡、或只选了一部分成员，
 *   都不算——那一刻用户在搬 / 删一批卡，不是在拿这一组起线。
 */
export function resolveSelectedGroupId(input: {
  selectedFrameId: string | null
  selectedNodeIds: readonly string[]
  groups: readonly Pick<NodeGroup, 'id' | 'nodeIds'>[]
  existingNodeIds: ReadonlySet<string>
}): string | null {
  const { selectedFrameId, selectedNodeIds, groups, existingNodeIds } = input
  if (selectedFrameId) return groups.some((group) => group.id === selectedFrameId) ? selectedFrameId : null
  if (selectedNodeIds.length === 0) return null
  const selected = new Set(selectedNodeIds)
  for (const group of groups) {
    const members = group.nodeIds.filter((nodeId) => existingNodeIds.has(nodeId))
    if (members.length > 0 && members.length === selected.size && members.every((nodeId) => selected.has(nodeId))) {
      return group.id
    }
  }
  return null
}
