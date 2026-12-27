import fs from 'node:fs'
import path from 'node:path'
import { computePosition, platform as floatingDomPlatform, type Platform, type Rect } from '@floating-ui/dom'
import { describe, expect, it } from 'vitest'
import { CONTEXT_POPOVER_WIDTH, createContextPopoverMiddleware } from './AgentPanelV4Context'

type BoundsRect = { left: number; top: number; right: number; bottom: number }

const stage: BoundsRect = { left: 0, top: 0, right: 1000, bottom: 800 }
const centerAnchor: BoundsRect = { left: 400, top: 300, right: 600, bottom: 500 }

const contains = (placement: { left: number; top: number; width: number; height: number }, region: BoundsRect): boolean =>
  placement.left >= region.left
  && placement.top >= region.top
  && placement.left + placement.width <= region.right
  && placement.top + placement.height <= region.bottom

async function resolveContextPopover(input: {
  stage: BoundsRect
  anchor: BoundsRect
  naturalWidth?: number
  naturalHeight?: number
  gap?: number
}): Promise<{ left: number; top: number; width: number; height: number; side: 'bottom' | 'top' }> {
  const naturalWidth = input.naturalWidth ?? CONTEXT_POPOVER_WIDTH
  const naturalHeight = input.naturalHeight ?? 200
  const boundary: Rect = {
    x: input.stage.left,
    y: input.stage.top,
    width: Math.max(0, input.stage.right - input.stage.left),
    height: Math.max(0, input.stage.bottom - input.stage.top),
  }

  let currentWidth = naturalWidth
  let currentHeight = naturalHeight

  const screenPlatform: Platform = {
    ...floatingDomPlatform,
    getElementRects: () => ({
      reference: {
        x: input.anchor.left,
        y: input.anchor.top,
        width: input.anchor.right - input.anchor.left,
        height: input.anchor.bottom - input.anchor.top,
      },
      floating: { x: 0, y: 0, width: currentWidth, height: currentHeight },
    }),
    getDimensions: () => ({ width: currentWidth, height: currentHeight }),
    getClippingRect: () => boundary,
    convertOffsetParentRelativeRectToViewportRelativeRect: ({ rect }) => rect,
    getDocumentElement: () => ({} as HTMLElement),
    getOffsetParent: () => ({} as Element),
    isElement: () => false,
    isRTL: () => false,
    getScale: () => ({ x: 1, y: 1 }),
  }

  const middleware = createContextPopoverMiddleware({
    boundary,
    maxWidth: naturalWidth,
    gap: input.gap ?? 4,
    onSize({ maxWidth, maxHeight }) {
      currentWidth = Math.min(naturalWidth, maxWidth)
      currentHeight = Math.min(naturalHeight, maxHeight)
    },
  })

  const { x, y, placement } = await computePosition(
    { getBoundingClientRect: () => ({ x: input.anchor.left, y: input.anchor.top, left: input.anchor.left, right: input.anchor.right, top: input.anchor.top, bottom: input.anchor.bottom, width: input.anchor.right - input.anchor.left, height: input.anchor.bottom - input.anchor.top }) },
    {} as HTMLElement,
    { placement: 'bottom', strategy: 'absolute', platform: screenPlatform, middleware },
  )

  return {
    left: x,
    top: y,
    width: currentWidth,
    height: currentHeight,
    side: placement.startsWith('top') ? 'top' : 'bottom',
  }
}

describe('AgentPanelV4Context popover placement（@floating-ui/react）', () => {
  it('正例：正常在锚点正下方居中，保持自然宽高', async () => {
    const placed = await resolveContextPopover({ stage, anchor: centerAnchor, naturalWidth: 400, naturalHeight: 200, gap: 12 })
    expect(placed.side).toBe('bottom')
    expect(placed.top).toBe(centerAnchor.bottom + 12)
    expect(placed.left + placed.width / 2).toBe((centerAnchor.left + centerAnchor.right) / 2)
    expect(placed.width).toBe(400)
    expect(placed.height).toBe(200)
  })

  it('反例：下方装不下时自动翻到锚点上方', async () => {
    const lowAnchor: BoundsRect = { left: 400, top: 560, right: 600, bottom: 760 }
    const placed = await resolveContextPopover({ stage, anchor: lowAnchor, naturalWidth: 400, naturalHeight: 200, gap: 12 })
    expect(placed.side).toBe('top')
    expect(placed.top + placed.height).toBe(lowAnchor.top - 12)
    expect(contains(placed, stage)).toBe(true)
  })

  it('反例：锚点贴左 / 贴右 / 贴顶边缘时，整张气泡仍被夹在舞台内', async () => {
    for (const anchor of [
      { left: -60, top: 300, right: 40, bottom: 400 },
      { left: 960, top: 300, right: 1060, bottom: 400 },
      { left: 400, top: -80, right: 600, bottom: 20 },
    ] satisfies BoundsRect[]) {
      const placed = await resolveContextPopover({ stage, anchor, naturalWidth: CONTEXT_POPOVER_WIDTH, naturalHeight: 200, gap: 4 })
      expect(contains(placed, stage)).toBe(true)
    }
  })

  it('反例（窄视口）：面板窄于 288px 时收缩宽度并完整留在窄面板内', async () => {
    const narrowStage: BoundsRect = { left: 0, top: 0, right: 220, bottom: 800 }
    const placed = await resolveContextPopover({
      stage: narrowStage,
      anchor: { left: 30, top: 300, right: 190, bottom: 320 },
      naturalWidth: CONTEXT_POPOVER_WIDTH,
      naturalHeight: 200,
    })
    expect(placed.width).toBe(220)
    expect(contains(placed, narrowStage)).toBe(true)
  })

  it('反例：上下都装不下时取空间较大的一侧并压高度', async () => {
    const shortStage: BoundsRect = { left: 0, top: 0, right: 1000, bottom: 560 }
    const anchor: BoundsRect = { left: 400, top: 120, right: 600, bottom: 500 }
    // 上方剩 108（120-12），下方剩 48（560-500-12）→ 取上方并限高 108。
    const placed = await resolveContextPopover({ stage: shortStage, anchor, naturalWidth: 400, naturalHeight: 200, gap: 12 })
    expect(placed.side).toBe('top')
    expect(placed.height).toBe(108)
    expect(contains(placed, shortStage)).toBe(true)
  })

  it('反例：锚点占满可用舞台时保留自然正高度并推回舞台内', async () => {
    const placed = await resolveContextPopover({ stage, anchor: stage, naturalWidth: CONTEXT_POPOVER_WIDTH, naturalHeight: 200, gap: 4 })
    expect(placed.height).toBe(200)
    expect(contains(placed, stage)).toBe(true)
  })

  it('反例：退化舞台（宽或高为 0）不会返回负尺寸', async () => {
    const collapsed: BoundsRect = { left: 500, top: 400, right: 480, bottom: 380 }
    const placed = await resolveContextPopover({ stage: collapsed, anchor: centerAnchor })
    expect(placed.width).toBeGreaterThanOrEqual(0)
    expect(placed.height).toBeGreaterThanOrEqual(0)
  })

  it('反例（内缩左边界 / 固定左侧栏）：stage.left ≠ 0 时普通宽度与窄宽度都严格留在边界内', async () => {
    const dockedStage: BoundsRect = { left: 96, top: 0, right: 1000, bottom: 800 }
    const nearDock = await resolveContextPopover({
      stage: dockedStage,
      anchor: { left: 100, top: 300, right: 300, bottom: 500 },
      naturalWidth: 400,
    })
    expect(contains(nearDock, dockedStage)).toBe(true)
    expect(nearDock.left).toBeGreaterThanOrEqual(dockedStage.left)

    const narrowDockedStage: BoundsRect = { left: 96, top: 0, right: 316, bottom: 800 }
    const narrowPlaced = await resolveContextPopover({
      stage: narrowDockedStage,
      anchor: { left: 150, top: 300, right: 260, bottom: 500 },
      naturalWidth: CONTEXT_POPOVER_WIDTH,
    })
    expect(narrowPlaced.width).toBe(220)
    expect(contains(narrowPlaced, narrowDockedStage)).toBe(true)
  })

  it('不漂移：同一舞台与锚点多次计算结果逐字节相同，且已退役手写 anchoredPlacement.ts', async () => {
    const first = await resolveContextPopover({ stage, anchor: centerAnchor })
    const second = await resolveContextPopover({ stage, anchor: { ...centerAnchor } })
    expect(second).toEqual(first)
    const source = fs.readFileSync(path.join(__dirname, 'AgentPanelV4Context.tsx'), 'utf8')
    expect(source).toContain("from '@floating-ui/react'")
    expect(source).toContain('useFloating(')
    expect(source).toContain('trackAnchoredPopover')
    expect(fs.existsSync(path.join(__dirname, '../../generationCanvas/nodes/anchoredPlacement.ts'))).toBe(false)
  })
})
