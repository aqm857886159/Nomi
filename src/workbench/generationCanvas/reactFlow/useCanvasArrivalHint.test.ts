import { describe, expect, it } from 'vitest'
import { resolveArrivalViewport } from './useCanvasArrivalHint'

describe('resolveArrivalViewport (group-baseline 边缘提示落位)', () => {
  it('点边缘提示框住含唯一选中节点的新到节点时，为其生成框在自由区留空，不压住左下角 zoom-bar 与底部 dock', () => {
    const bounds = { x: 461, y: -312, width: 792, height: 344 }
    const free = { left: 0, top: 0, width: 1212, height: 789 }
    const editor = {
      node: { x: 461, y: -312, width: 340, height: 344 },
      composer: { width: 600, height: 216, initialHeight: 216, gap: 8 },
    }
    const next = resolveArrivalViewport({ bounds, free, maxZoom: 1, editor })
    const composerLeft = (editor.node.x + editor.node.width / 2) * next.zoom + next.x - editor.composer.width / 2
    const composerRight = composerLeft + editor.composer.width
    const composerTop = (editor.node.y + editor.node.height + editor.composer.gap) * next.zoom + next.y
    const composerBottom = composerTop + editor.composer.height
    expect(composerBottom).toBeLessThanOrEqual(free.top + free.height)
    expect(composerLeft).toBeGreaterThanOrEqual(free.left)
    expect(composerRight).toBeLessThanOrEqual(free.left + free.width)
  })
})
