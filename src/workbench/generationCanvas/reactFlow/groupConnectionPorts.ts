import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { CollapsedGroupCardProjection } from '../model/canvasCardStackModel'
import type { CanvasGroupBox } from '../components/GroupFrame'
import { withGroupPort } from '../model/groupPort'

const EXPANDED_GROUP_PORT_MIN_MEMBERS = 2

/**
 * 把编组投影成画布内核里的端口节点（model/groupPort.ts），拼在可见节点后面交给 React Flow。
 *
 * - 折叠编组隐藏了成员，即使只有一个成员也保留承接聚合边的 proxy，选中时显示「+」。
 * - 展开框选中且至少有两个现存成员时，才投影覆盖框体的编组端口。
 *   只有一个成员时，由该节点独占「+」，按节点种类决定可用侧。
 */
export function projectGroupConnectionPorts(input: {
  visibleNodes: readonly GenerationCanvasNode[]
  cards: readonly CollapsedGroupCardProjection[]
  edgeNodeById: ReadonlyMap<string, GenerationCanvasNode>
  boxes: readonly CanvasGroupBox[]
  selectedGroupId: string | null
}): readonly GenerationCanvasNode[] {
  const { visibleNodes, cards, edgeNodeById, boxes, selectedGroupId } = input
  const ports: GenerationCanvasNode[] = cards.flatMap((card) => {
    const proxy = edgeNodeById.get(card.groupId)
    return proxy ? [withGroupPort(proxy, { groupId: card.groupId, selected: selectedGroupId === card.groupId })] : []
  })
  const selectedBox = selectedGroupId
    ? boxes.find((box) => box.group.id === selectedGroupId
      && !box.group.collapsed
      && box.memberCount >= EXPANDED_GROUP_PORT_MIN_MEMBERS)
    : undefined
  if (selectedBox) {
    ports.push(withGroupPort({
      id: selectedBox.group.id,
      kind: 'image',
      title: selectedBox.group.name,
      categoryId: selectedBox.group.categoryId,
      position: { x: selectedBox.left, y: selectedBox.top },
      size: { width: selectedBox.width, height: selectedBox.height },
      prompt: '',
      status: 'idle',
    } as GenerationCanvasNode, { groupId: selectedBox.group.id, selected: true }))
  }
  return ports.length ? [...visibleNodes, ...ports] : visibleNodes
}
