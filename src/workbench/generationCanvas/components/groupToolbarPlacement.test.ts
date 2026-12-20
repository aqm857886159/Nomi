import { describe, expect, it } from 'vitest'
import { frameBoundsFromMembers } from '../model/canvasFrameBounds'
import { composerCanvasPlacement } from '../nodes/composerCanvasPlacement'
import {
  GROUP_TOOLBAR_BOTTOM_RESERVE,
  GROUP_TOOLBAR_GAP,
  GROUP_TOOLBAR_HEIGHT,
  resolveGroupToolbarPlacement,
  resolveGroupToolbarScreenRect,
  resolveGroupToolbarShiftX,
  type GroupToolbarScreenRect,
} from './groupToolbarPlacement'

const stage = { stageHeight: 700, zoom: 1, offsetY: 0 }

/** 工具条在屏幕上占的 [top, bottom]，按放置结果反推；整条必须落在舞台内。 */
function screenSpan(frameTop: number, frameHeight: number, zoom: number, offsetY: number, placement: ReturnType<typeof resolveGroupToolbarPlacement>) {
  const frameTopScreen = frameTop * zoom + offsetY
  const frameBottomScreen = (frameTop + frameHeight) * zoom + offsetY
  if (placement.side === 'above') {
    const bottom = frameTopScreen - placement.offset * zoom
    return [bottom - GROUP_TOOLBAR_HEIGHT, bottom]
  }
  if (placement.side === 'below') {
    const top = frameBottomScreen + placement.offset * zoom
    return [top, top + GROUP_TOOLBAR_HEIGHT]
  }
  const top = frameTopScreen + placement.offset * zoom
  return [top, top + GROUP_TOOLBAR_HEIGHT]
}

describe('resolveGroupToolbarPlacement', () => {
  it('sits above the group (over its name label) when there is room', () => {
    const placement = resolveGroupToolbarPlacement({ ...stage, frameTop: 300, frameHeight: 200 })
    expect(placement.side).toBe('above')
  })

  it('flips below the frame when the group touches the top edge of the canvas', () => {
    const placement = resolveGroupToolbarPlacement({ ...stage, frameTop: 20, frameHeight: 200 })
    expect(placement.side).toBe('below')
  })

  it('floats inside the frame, pinned to the stage top, when the group is taller than the viewport', () => {
    const placement = resolveGroupToolbarPlacement({ ...stage, frameTop: -300, frameHeight: 1400 })
    expect(placement.side).toBe('inside')
  })

  it('does not flip below when that would drop it behind the bottom dock (nav controls / timeline capsule)', () => {
    // 框上沿离舞台顶 45px、框下沿 685px：放下方要 685+8+42=735 > 700-72，会被底部控件盖住。
    const placement = resolveGroupToolbarPlacement({ ...stage, frameTop: 45, frameHeight: 640 })
    expect(placement.side).toBe('inside')
  })

  it.each([
    { frameTop: 20, frameHeight: 200, zoom: 1, offsetY: 0 },
    { frameTop: 0, frameHeight: 120, zoom: 0.5, offsetY: 10 },
    { frameTop: 40, frameHeight: 300, zoom: 2, offsetY: -60 },
    { frameTop: -500, frameHeight: 2000, zoom: 1, offsetY: 0 },
    { frameTop: 300, frameHeight: 200, zoom: 1, offsetY: 0 },
    { frameTop: 10, frameHeight: 560, zoom: 1, offsetY: 0 },
  ])('keeps the whole toolbar inside the stage: %o', (input) => {
    const placement = resolveGroupToolbarPlacement({ ...input, stageHeight: 700 })
    const [top, bottom] = screenSpan(input.frameTop, input.frameHeight, input.zoom, input.offsetY, placement)
    expect(top).toBeGreaterThanOrEqual(GROUP_TOOLBAR_GAP - 0.5)
    expect(bottom).toBeLessThanOrEqual(700 - GROUP_TOOLBAR_GAP + 0.5)
    // 翻到下方的话还要避开底部常驻控件。
    if (placement.side === 'below') expect(bottom).toBeLessThanOrEqual(700 - GROUP_TOOLBAR_BOTTOM_RESERVE + 0.5)
  })
})

describe('resolveGroupToolbarShiftX', () => {
  const base = { zoom: 1, offsetX: 0, stageWidth: 800, toolbarWidth: 400 }

  it('does not move when the frame centre is comfortably inside the stage', () => {
    expect(resolveGroupToolbarShiftX({ ...base, frameLeft: 200, frameWidth: 200 })).toBe(0)
  })

  it('pulls the toolbar back in when the frame is wider than the viewport and its centre is off the right edge', () => {
    // 组框中线在屏幕 x=1300，舞台只有 800 宽：工具条右沿贴着舞台右缘（留一格间隙）。
    const shift = resolveGroupToolbarShiftX({ ...base, frameLeft: 400, frameWidth: 1800 })
    expect(1300 + shift + base.toolbarWidth / 2).toBeCloseTo(base.stageWidth - GROUP_TOOLBAR_GAP, 5)
  })

  it('pulls it in from the left edge too, in canvas pixels at any zoom', () => {
    const input = { ...base, zoom: 2, offsetX: -900, frameLeft: 0, frameWidth: 200 } // 屏幕中线 = -700
    const shift = resolveGroupToolbarShiftX(input)
    expect(-700 + shift * 2 - base.toolbarWidth / 2).toBeCloseTo(GROUP_TOOLBAR_GAP, 5)
  })

  it.each([700, 380, 120])('clamps the wrapped bar and its collision rect to a %ipx stage', stageWidth => {
    for (const zoom of [0.5, 1, 2]) {
      for (const frameLeft of [-1400, 900]) {
        const input = { ...stage, stageWidth, frameLeft, frameWidth: 100, zoom, offsetX: -80,
          frameTop: 300, frameHeight: 200, toolbarWidth: 920, toolbarHeight: 78 }
        const shift = resolveGroupToolbarShiftX(input)
        expect((frameLeft + 50 + shift) * zoom + input.offsetX).toBeCloseTo(stageWidth / 2)
        const rect = resolveGroupToolbarScreenRect({ ...input, placement: resolveGroupToolbarPlacement(input) })
        expect(rect.left).toBeCloseTo(GROUP_TOOLBAR_GAP)
        expect(rect.right).toBeCloseTo(stageWidth - GROUP_TOOLBAR_GAP)
      }
    }
  })
})

const kinds = ['image', 'video', 'text'] as const

function memberScene(kind: typeof kinds[number], zoom: number, top: number, below: number, height: number, extraHeight = 0) {
  const member = { x: 340, y: 152, width: 360, height: 216 }
  const frame = frameBoundsFromMembers([member])!
  const offsetX = 180 - frame.x * zoom
  const offsetY = top - frame.y * zoom
  const anchor = composerCanvasPlacement(member, zoom, kind === 'text' ? 'match-node' : 'standard', below)
  const left = (member.x + anchor.left) * zoom + offsetX - anchor.width / 2
  const promptTop = (member.y + anchor.top) * zoom + offsetY
  const composer = { left, top: promptTop, right: left + anchor.width, bottom: promptTop + height }
  return {
    frameLeft: frame.x, frameWidth: frame.w, frameTop: frame.y, frameHeight: frame.h + extraHeight,
    zoom, offsetX, offsetY, stageWidth: 1200, stageHeight: 712, toolbarWidth: 640, avoidRects: [composer],
  }
}

function intersects(a: GroupToolbarScreenRect, b: GroupToolbarScreenRect) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

describe('group toolbar and selected node composer', () => {
  it.each(kinds)('keeps a top-edge singleton %s prompt clear by moving inside', (kind) => {
    const input = memberScene(kind, 1, 20, 0, 220)
    const placement = resolveGroupToolbarPlacement(input)
    expect(placement.side).toBe('inside')
    const rect = resolveGroupToolbarScreenRect({ ...input, placement })
    expect(rect.top).toBe(28)
    expect(intersects(rect, input.avoidRects[0])).toBe(false)
  })

  it('still flips below for a multi-selection with no active prompt', () => {
    const input = { ...memberScene('image', 1, 20, 0, 220), avoidRects: [] }
    expect(resolveGroupToolbarPlacement(input)).toEqual({ side: 'below', offset: GROUP_TOOLBAR_GAP })
  })

  it('uses the clamped horizontal span, measured height and conservative pre-measurement bounds', () => {
    const input = {
      ...stage, frameTop: 100, frameHeight: 200, frameLeft: -350, frameWidth: 200, stageWidth: 800,
      toolbarWidth: 300, toolbarHeight: 54, avoidRects: [{ left: 320, right: 700, top: 0, bottom: 100 }],
    }
    const placement = resolveGroupToolbarPlacement(input)
    expect(placement.side).toBe('above')
    expect(resolveGroupToolbarScreenRect({ ...input, placement })).toEqual({ left: 8, right: 308, top: 38, bottom: 92 })
    expect(resolveGroupToolbarPlacement({ ...input, toolbarWidth: 0 }).side).toBe('below')
    expect(resolveGroupToolbarPlacement({ ...input, offsetX: 500 }).side).toBe('below')
  })

  it('uses a flush edge when only that span clears the dock and both obstacles', () => {
    const input = {
      ...stage, frameTop: -80, frameHeight: 420, stageHeight: 360,
      avoidRects: [
        { left: 0, right: 600, top: 0, bottom: 70 },
        { left: 0, right: 600, top: 112, bottom: 330 },
      ],
    }
    const placement = resolveGroupToolbarPlacement(input)
    expect(resolveGroupToolbarScreenRect({ ...input, placement })).toMatchObject({ top: 70, bottom: 112 })
  })

  it('uses the bottom reserve before going offstage, then chooses the closest clear edge', () => {
    const input = { ...stage, frameTop: -200, frameHeight: 240, stageHeight: 360,
      avoidRects: [{ left: 0, right: 600, top: 0, bottom: 280 }] }
    const placement = resolveGroupToolbarPlacement(input)
    expect(placement.side).toBe('below')
    expect(resolveGroupToolbarScreenRect({ ...input, placement }).top).toBeGreaterThanOrEqual(280)
    const covered = { ...input, avoidRects: [{ ...input.avoidRects[0], bottom: 600 }] }
    const outside = resolveGroupToolbarScreenRect({ ...covered, placement: resolveGroupToolbarPlacement(covered) })
    expect(outside.bottom).toBeLessThanOrEqual(0)
  })

  it.each(kinds)('has zero intersection across zoom, pan, frame, timeline and prompt sizes for %s', (kind) => {
    for (const zoom of [0.2, 0.25, 0.4, 0.75, 1, 1.5, 2]) {
      for (const [top, extraHeight] of [[20, 0], [110, 0], [-50, 0], [-280, 1450], [-640, 2300]]) {
        for (const below of [0, 58]) {
          for (const height of [220, 460, 600]) {
            const scene = memberScene(kind, zoom, top, below, height, extraHeight)
            for (const stageHeight of [360, 450, 712]) {
              const input = { ...scene, stageHeight, toolbarHeight: 46 }
              const placement = resolveGroupToolbarPlacement(input)
              const rect = resolveGroupToolbarScreenRect({ ...input, placement })
              expect(rect.bottom - rect.top).toBeCloseTo(input.toolbarHeight)
              expect(rect.right - rect.left).toBeCloseTo(input.toolbarWidth)
              expect(intersects(rect, input.avoidRects[0]), JSON.stringify({ input, placement, rect })).toBe(false)
            }
          }
        }
      }
    }
  })
})
