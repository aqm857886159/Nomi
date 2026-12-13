import { beforeEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from './generationCanvasStore'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { frameBoundsFromMembers, frameRectsOverlap, type CanvasFrameRect } from '../model/canvasFrameBounds'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'

function node(id: string, kind: GenerationCanvasNode['kind'], x: number, y: number, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode {
  return { id, kind, title: id, position: { x, y }, prompt: '', categoryId: 'shots', ...extra }
}

function rectOf(n: GenerationCanvasNode): CanvasFrameRect {
  const size = resolveNodeVisualSize(n)
  return { x: n.position.x, y: n.position.y, w: size.width, h: size.height }
}

/** 场景（F5 复现）：框里图片 + 视频，框外两个文本 + 一个空图片，点「整理」。 */
function seedScene() {
  const members = [node('img', 'image', 300, 400), node('vid', 'video', 700, 400)]
  const outsiders = [node('t1', 'text', 1500, 100), node('t2', 'text', 1500, 700), node('empty', 'image', 2400, 100)]
  const frame = frameBoundsFromMembers(members.map((m) => ({ x: m.position.x, y: m.position.y, ...resolveNodeVisualSize(m) })))!
  const group: NodeGroup = {
    id: 'g', name: 'G', categoryId: 'shots', nodeIds: ['img', 'vid'], frameBounds: frame, createdAt: 1, updatedAt: 1,
  }
  useGenerationCanvasStore.getState().restoreSnapshot({
    nodes: [...outsiders, ...members.map((m) => ({ ...m, groupId: 'g' }))],
    edges: [], groups: [group], selectedNodeIds: [],
  })
  return { frame }
}

function byId(id: string) {
  return useGenerationCanvasStore.getState().nodes.find((n) => n.id === id)!
}

describe('整理画布 × 分组框（特征测试，钉住 2026-12-13 修前现状）', () => {
  it('现状：框纹丝不动，框外节点被排进框里，框内成员被拆开', () => {
    const { frame } = seedScene()
    useGenerationCanvasStore.getState().tidyCategory('shots', 1.6)
    const after = useGenerationCanvasStore.getState()
    const g = after.groups[0]
    expect(g.frameBounds).toEqual(frame)
    const outsiderInFrame = ['t1', 't2', 'empty'].filter((id) => frameRectsOverlap(frame, rectOf(byId(id))))
    expect(outsiderInFrame.length).toBeGreaterThan(0)
    expect(['img', 'vid'].every((id) => {
      const r = rectOf(byId(id))
      return r.x >= frame.x && r.y >= frame.y && r.x + r.w <= frame.x + frame.w && r.y + r.h <= frame.y + frame.h
    })).toBe(false)
  })
})
