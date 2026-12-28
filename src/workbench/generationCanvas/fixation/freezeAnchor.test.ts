import { beforeEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { isAnchorFrozen, isVisualAnchorNode } from '../../../../electron/shared/canvas/anchorBible'
import { toggleNodeBatchFrozen } from './freezeAnchor'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

const sceneAnchor = (extraMeta: Record<string, unknown> = {}): GenerationCanvasNode =>
  ({
    id: 'scene1', kind: 'scene', title: '便利店', position: { x: 0, y: 0 }, prompt: '', categoryId: 'scene',
    meta: { referenceSheet: true, ...extraMeta },
    result: { id: 'r', type: 'image', url: 'https://cdn/x.png', createdAt: 1 },
  }) as unknown as GenerationCanvasNode
const plainImage = (): GenerationCanvasNode =>
  ({ id: 'img1', kind: 'image', title: '普通图', position: { x: 0, y: 0 }, prompt: '', categoryId: 'shots', meta: {} }) as unknown as GenerationCanvasNode

function seed(nodes: GenerationCanvasNode[]): void {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes, edges: [], selectedNodeIds: [], groups: [] })
}

describe('定稿开关', () => {
  beforeEach(() => seed([]))

  it('定稿：写 meta.frozen={at>0,by:user} → isAnchorFrozen 认账', () => {
    seed([sceneAnchor()])
    expect(isAnchorFrozen(useGenerationCanvasStore.getState().nodes[0])).toBe(false)
    toggleNodeBatchFrozen('scene1')
    const node = useGenerationCanvasStore.getState().nodes[0]
    expect(isAnchorFrozen(node)).toBe(true)
    const frozen = (node.meta as Record<string, unknown>).frozen as { at: number; by: string }
    expect(frozen.by).toBe('user')
    expect(frozen.at).toBeGreaterThan(0)
  })

  it('定稿保住 referenceSheet 和别的 meta：丢了这张就不再算锚', () => {
    seed([sceneAnchor({ staticFeatures: '短发圆脸' })])
    toggleNodeBatchFrozen('scene1')
    const meta = useGenerationCanvasStore.getState().nodes[0].meta as Record<string, unknown>
    expect(meta.referenceSheet).toBe(true) // 没被 spread 丢掉
    expect(meta.staticFeatures).toBe('短发圆脸') // 其它 meta 也在
    expect(isVisualAnchorNode(useGenerationCanvasStore.getState().nodes[0])).toBe(true)
  })

  it('还没出图的节点点了不写', () => {
    seed([plainImage()])
    toggleNodeBatchFrozen('img1')
    expect((useGenerationCanvasStore.getState().nodes[0].meta as Record<string, unknown>).frozen).toBeUndefined()
  })

  it('再点一次撤销：删掉 frozen', () => {
    seed([sceneAnchor()])
    toggleNodeBatchFrozen('scene1')
    expect(isAnchorFrozen(useGenerationCanvasStore.getState().nodes[0])).toBe(true)
    toggleNodeBatchFrozen('scene1')
    expect(isAnchorFrozen(useGenerationCanvasStore.getState().nodes[0])).toBe(false)
    expect((useGenerationCanvasStore.getState().nodes[0].meta as Record<string, unknown>).frozen).toBeUndefined()
  })
})
