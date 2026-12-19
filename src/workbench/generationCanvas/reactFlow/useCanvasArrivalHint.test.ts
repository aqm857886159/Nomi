import { describe, expect, it } from 'vitest'
import { composerOverflowSide } from '../components/canvasArrivalModel'
import { composerScreenRect } from './selectionComposerViewport'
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

// 「生成面板在下方」说的和点了框进来的必须是同一块：提示读 composerScreenRect，点击走 resolveArrivalViewport，两边同一套 composerSpan。
describe('composer hint and its click agree', () => {
  // 2026-12-19 付费体检（Mac2 任务 4 第 1 项）：1280×933 窗口，方图出图后变成 9:16（293×520），生成框掉到底部工具条下面。
  const free = { left: 0, top: 0, width: 1212, height: 790 }
  const editor = {
    node: { x: 688, y: 146, width: 293, height: 520 },
    composer: { width: 600, height: 216, initialHeight: 220, gap: 14 },
  }
  const landed = { x: 0, y: 0, zoom: 1 }

  it('reported case: after the 9:16 result lands the composer sticks out below → hint says down; the click frames it whole in the free area', () => {
    expect(composerOverflowSide(composerScreenRect(landed, editor), free)).toBe('down')
    const next = resolveArrivalViewport({ bounds: editor.node, free, maxZoom: landed.zoom, editor })
    expect(composerOverflowSide(composerScreenRect(next, editor), free)).toBeNull()
    expect(next.zoom).toBeLessThanOrEqual(landed.zoom)
  })

  it('class: Agent panel narrows the free area and the composer sticks out on the left → hint says left; the click brings it back', () => {
    const narrow = { left: 0, top: 0, width: 820, height: 790 }
    const video = { node: { x: 49, y: 63, width: 420, height: 236 }, composer: { width: 600, height: 236, initialHeight: 240, gap: 14 } }
    expect(composerOverflowSide(composerScreenRect(landed, video), narrow)).toBe('left')
    const next = resolveArrivalViewport({ bounds: video.node, free: narrow, maxZoom: 1, editor: video })
    expect(composerOverflowSide(composerScreenRect(next, video), narrow)).toBeNull()
  })
})
