// @vitest-environment jsdom
import { notifications, notificationsStore } from '@mantine/notifications'
import { beforeEach, describe, expect, it } from 'vitest'
import i18n from '../../../i18n'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { clearHistory } from '../events/canvasPatchHistory'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { disconnectEdgesWithUndoToast } from '../store/canvasAutoReference'
import { notifyCanvasNodesDeleted } from './canvasFeedback'

const card = (id: string, x: number): GenerationCanvasNode => ({
  id, kind: 'image', title: id, prompt: 'scene', categoryId: 'shots',
  position: { x, y: 0 }, size: { width: 320, height: 180 }, status: 'idle',
})
const canvas = () => useGenerationCanvasStore.getState()
/** 真提示 store 里此刻挂着的话。 */
const shown = (): number => {
  const { notifications: visible, queue } = notificationsStore.getState()
  return [...visible, ...queue].length
}

describe('撤销提示只活到撤销记录变化为止', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN')
    notifications.clean()
    clearHistory()
    canvas().restoreSnapshot({
      nodes: [card('a', 0), card('b', 400), card('c', 800)],
      edges: [{ id: 'e', source: 'a', target: 'b' }],
      groups: [], selectedNodeIds: [],
    })
  })

  it('没动过就一直在', () => {
    disconnectEdgesWithUndoToast(['e'])
    expect(shown()).toBe(1)
    canvas().selectNode('c')
    expect(shown()).toBe(1)
  })

  it('断开 → 撤回 → 提示不在了', () => {
    disconnectEdgesWithUndoToast(['e'])
    canvas().undo()
    expect(canvas().edges).toHaveLength(1)
    expect(shown()).toBe(0)
  })

  it('删两张卡 → 撤回 → 提示不在了', () => {
    canvas().selectNode('a')
    canvas().selectNode('b', true)
    canvas().deleteSelectedNodes()
    notifyCanvasNodesDeleted(2, () => canvas().undo())
    expect(shown()).toBe(1)
    canvas().undo()
    expect(canvas().nodes).toHaveLength(3)
    expect(shown()).toBe(0)
  })

  it('断开后又做了别的改动 → 提示不在了', () => {
    disconnectEdgesWithUndoToast(['e'])
    canvas().deleteNode('c')
    expect(shown()).toBe(0)
  })
})
