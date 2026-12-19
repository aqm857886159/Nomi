import { beforeEach, describe, expect, it } from 'vitest'
import { useWorkbenchStore } from '../../workbenchStore'
import type { GenerationNodeKind } from '../model/generationCanvasTypes'
import { getGenerationNodeDefaultSize } from '../model/generationNodeKinds'
import { composerHorizontalOverhang, composerInitialFootprint } from '../nodes/composerCanvasPlacement'
import { CANVAS_FOCUS_PADDING } from '../reactFlow/focusViewportRecovery'
import { resolveInsertionPosition } from './resolveInsertionPosition'
import { lastCanvasView, placeBlockInVisibleArea, readCanvasView, registerCanvasViewMeasure, visibleCanvasRect, visibleInsertionAreaSize, visibleInsertionBounds, visibleInsertionPoint } from './canvasVisibleArea'
import { useGenerationCanvasStore } from './generationCanvasStore'

const stageSize = { width: 1000, height: 600 }
const stage = { stage: stageSize, free: { left: 0, top: 0, width: 1000, height: 600 } }

describe('canvasVisibleArea', () => {
  beforeEach(() => {
    useWorkbenchStore.setState({ categoryViewports: { shots: { zoom: 0.5, offset: { x: -200, y: -100 } } } })
  })

  it('reads the visible canvas rect from the remembered viewport and the published stage', () => {
    expect(visibleCanvasRect('shots', stage)).toEqual({ x: 400, y: 200, width: 2000, height: 1200 })
  })

  it('reported case: an import with no explicit position lands inside what the user sees', () => {
    const point = visibleInsertionPoint('shots', undefined, stage)!
    const rect = visibleCanvasRect('shots', stage)!
    expect(point.x).toBeGreaterThan(rect.x)
    expect(point.x).toBeLessThan(rect.x + rect.width)
    expect(point.y).toBeGreaterThan(rect.y)
    expect(point.y).toBeLessThan(rect.y + rect.height)
  })

  it('no stage ever measured → no visible area (callers keep their own layout)', () => {
    expect(visibleCanvasRect('shots', { stage: { width: 0, height: 0 }, free: { left: 0, top: 0, width: 0, height: 0 } })).toBeNull()
  })

  it('a zero-size measurement (canvas hidden) never overwrites the last real stage', () => {
    let now = stage
    registerCanvasViewMeasure(() => now)
    now = { stage: { width: 0, height: 0 }, free: { left: 0, top: 0, width: 0, height: 0 } }
    expect(visibleCanvasRect('shots')).toEqual({ x: 400, y: 200, width: 2000, height: 1200 })
  })

  it('hot paths read the last on-screen view without measuring; the next live read after the float window moves refreshes it', () => {
    let calls = 0
    let now = stage
    const unregister = registerCanvasViewMeasure(() => { calls += 1; return now })
    calls = 0
    expect(lastCanvasView()).toEqual(stage)
    // 浮窗挪进来盖住右边 300px：热路径照旧读上一次的值，一次都不量。
    const moved = { stage: stageSize, free: { left: 0, top: 0, width: 700, height: 600 } }
    now = moved
    expect(lastCanvasView()).toEqual(stage)
    expect(calls).toBe(0)
    // 下一次现量（新建一张卡、点「适应」）刷新缓存，热路径随后读到新的空地。
    expect(readCanvasView()).toEqual(moved)
    expect(calls).toBe(1)
    expect(lastCanvasView()).toEqual(moved)
    expect(calls).toBe(1)
    unregister()
  })

  it('reads are live: what the host measures now, not what it measured at registration', () => {
    let now = stage
    registerCanvasViewMeasure(() => now)
    now = { stage: stageSize, free: { left: 0, top: 0, width: 600, height: 600 } }
    expect(visibleCanvasRect('shots')).toEqual({ x: 400, y: 200, width: 1200, height: 1200 })
  })

  it('unregistering a replaced host does not unregister the current one', () => {
    const stale = registerCanvasViewMeasure(() => stage)
    let now = stage
    registerCanvasViewMeasure(() => now)
    stale()
    now = { stage: stageSize, free: { left: 0, top: 0, width: 600, height: 600 } }
    expect(visibleCanvasRect('shots')).toEqual({ x: 400, y: 200, width: 1200, height: 1200 })
  })

  describe('placeBlockInVisibleArea', () => {
    const block = [{ x: 160, y: 3000, width: 200, height: 112 }, { x: 420, y: 3000, width: 200, height: 112 }]

    it('moves a batch that landed below all content into view, keeping its internal layout', () => {
      const placed = placeBlockInVisibleArea('shots', block, [], stage)
      const rect = visibleCanvasRect('shots', stage)!
      expect(placed[1].x - placed[0].x).toBe(260)
      expect(placed[0].y).toBe(placed[1].y)
      for (const point of placed) {
        expect(point.x).toBeGreaterThanOrEqual(rect.x)
        expect(point.y).toBeGreaterThanOrEqual(rect.y)
      }
    })

    it('class: never overlaps existing nodes and never shrinks the batch — it stays put instead', () => {
      const rect = visibleCanvasRect('shots', stage)!
      const occupied = [{ x: rect.x, y: rect.y, width: rect.width, height: rect.height }]
      expect(placeBlockInVisibleArea('shots', block, occupied, stage)).toEqual(block.map(({ x, y }) => ({ x, y })))
      const huge = [{ x: 0, y: 0, width: 5000, height: 112 }]
      expect(placeBlockInVisibleArea('shots', huge, [], stage)).toEqual([{ x: 0, y: 0 }])
    })
  })

  describe('new node lands together with its composer inside the free area', () => {
    // 1440×960 默认窗口：舞台 876 高，底部加节点条占掉最下面 56，空地 820 高。1280×800：舞台 716，空地 660。1100×720：舞台 636，空地 580。
    const view = (width: number, stageHeight: number, freeHeight: number) => ({
      stage: { width, height: stageHeight },
      free: { left: 0, top: 0, width, height: freeHeight },
    })
    const roomy = view(1440, 876, 820)
    const short = view(1280, 716, 660)
    const shortest = view(1100, 636, 580)
    const bornNode = (kind: GenerationNodeKind) => ({ kind, size: getGenerationNodeDefaultSize(kind), meta: {} })
    const literalBlock: Record<'image' | 'video' | 'text', number> = {
      image: 340 + 14 + 220,
      video: 236 + 14 + 240,
      text: 200 + 8 + 176,
    }
    beforeEach(() => {
      useWorkbenchStore.setState({ categoryViewports: {} })
    })

    it('default window, kinds without a composer: lands exactly where the proportional point always was (x 38% / y 28% of the stage)', () => {
      for (const kind of ['asset', 'whiteboard', 'panorama'] as const) {
        expect(visibleInsertionPoint('shots', bornNode(kind), roomy)).toEqual({ x: 1440 * 0.38, y: 876 * 0.28 })
      }
      // 没给节点（素材导入、截图这类还没有节点的入口）也一样
      expect(visibleInsertionPoint('shots', undefined, roomy)).toEqual({ x: 1440 * 0.38, y: 876 * 0.28 })
    })

    it('default window, kinds with a composer: x unchanged, y only goes up until node + gap + just-created composer ends one margin above the free area bottom', () => {
      for (const kind of ['image', 'video', 'text'] as const) {
        const point = visibleInsertionPoint('shots', bornNode(kind), roomy)!
        expect(point.x).toBe(1440 * 0.38)
        expect(point.y).toBeLessThanOrEqual(876 * 0.28)
        const expected = Math.min(876 * 0.28, 820 - CANVAS_FOCUS_PADDING - literalBlock[kind])
        expect(point.y).toBe(Math.max(CANVAS_FOCUS_PADDING, expected))
        if (literalBlock[kind] <= 820 - CANVAS_FOCUS_PADDING * 2) expect(point.y + literalBlock[kind]).toBeLessThanOrEqual(820 - CANVAS_FOCUS_PADDING + 1e-9)
      }
    })

    it('default window numbers: image lifts only 15.28 (stage y 230 vs 245.28 on origin/main), video and text stay at 245.28', () => {
      expect(visibleInsertionPoint('shots', bornNode('image'), roomy)!.y).toBe(820 - CANVAS_FOCUS_PADDING - (340 + 14 + 220))
      expect(visibleInsertionPoint('shots', bornNode('text'), roomy)!.y).toBe(876 * 0.28)
      expect(visibleInsertionPoint('shots', bornNode('video'), roomy)!.y).toBe(876 * 0.28)
      // 默认窗口图片与视频节点和主干落点（舞台内 245.28）差均不超过 20 像素
      expect(876 * 0.28 - visibleInsertionPoint('shots', bornNode('image'), roomy)!.y).toBeLessThanOrEqual(20)
      expect(876 * 0.28 - visibleInsertionPoint('shots', bornNode('video'), roomy)!.y).toBeLessThanOrEqual(20)
    })

    it('1280×800: both image and video blocks fit, so node top stays clear of the free-area top by more than the title tag and toolbar need (36)', () => {
      expect(visibleInsertionPoint('shots', bornNode('image'), short)!.y).toBe(660 - CANVAS_FOCUS_PADDING - literalBlock.image)
      expect(visibleInsertionPoint('shots', bornNode('video'), short)!.y).toBe(660 - CANVAS_FOCUS_PADDING - literalBlock.video)
      expect(visibleInsertionPoint('shots', bornNode('image'), short)!.y).toBeGreaterThan(36)
      expect(visibleInsertionPoint('shots', bornNode('video'), short)!.y).toBeGreaterThan(36)
      expect(visibleInsertionPoint('shots', bornNode('text'), short)!.y).toBeGreaterThan(36)
    })

    it('block taller than the free area (1100×720): image clamps to one margin below free top; video (420×236) still fits cleanly inside', () => {
      expect(visibleInsertionPoint('shots', bornNode('image'), shortest)!.y).toBe(CANVAS_FOCUS_PADDING)
      expect(visibleInsertionPoint('shots', bornNode('video'), shortest)!.y).toBe(580 - CANVAS_FOCUS_PADDING - literalBlock.video)
    })

    it.each([['1100×720', shortest], ['1280×800', short]])('%s: first image node and the next one both stay in view (block taller than the free area must not push them off-screen)', (_name, v) => {
      const area = visibleCanvasRect('shots', v)!
      const place = (existing: { id: string; kind: GenerationNodeKind; position: { x: number; y: number }; size: { width: number; height: number } }[]) => {
        const node = bornNode('image')
        const size = getGenerationNodeDefaultSize('image')
        const bounds = visibleInsertionBounds('shots', node, size, area)
        return resolveInsertionPosition('image', visibleInsertionPoint('shots', node, v)!, existing as never, 6, bounds.area, size, bounds.areaSize, area, area)
      }
      const first = place([])
      expect(first.y).toBeGreaterThanOrEqual(area.y)
      expect(first.y + getGenerationNodeDefaultSize('image').height).toBeLessThanOrEqual(area.y + area.height)
      // 整块比空地还高时顶贴空地上沿留边（生成框尽量多露出）；放得下时整块都在空地内
      expect(first.y).toBeLessThanOrEqual(area.y + CANVAS_FOCUS_PADDING + (area.height - literalBlock.image - CANVAS_FOCUS_PADDING * 2 > 0 ? area.height : 0))
      if (literalBlock.image + CANVAS_FOCUS_PADDING * 2 > area.height) expect(first.y).toBe(area.y + CANVAS_FOCUS_PADDING)
      const second = place([{ id: 'a', kind: 'image', position: first, size: getGenerationNodeDefaultSize('image') }])
      expect(second.x).toBeGreaterThanOrEqual(area.x)
      expect(second.x + getGenerationNodeDefaultSize('image').width).toBeLessThanOrEqual(area.x + area.width)
      expect(second.x === first.x && second.y === first.y).toBe(false)
      expect(second.y).toBeGreaterThanOrEqual(area.y)
      expect(second.y + getGenerationNodeDefaultSize('image').height).toBeLessThanOrEqual(area.y + area.height)
    })

    it('the free area, not the whole stage, bounds the landing point: moving the free top down moves the node down with it', () => {
      const lowered = { stage: short.stage, free: { left: 0, top: 100, width: 1280, height: 560 } }
      expect(visibleInsertionPoint('shots', bornNode('image'), lowered)!.y).toBe(100 + CANVAS_FOCUS_PADDING)
    })

    // 2026-12-17 #2026 验收：浮窗被拉宽到左沿 650（舞台坐标），缩放 43%，空画布。空地 650 宽，放得下 600 宽的生成框；
    // 以前横向落点只取舞台 38%（464），在「空地扣掉两侧外伸」那一条外面，「先在空地里找空位」整趟跳过，生成框右段压进浮窗 186px。
    // 判据是屏幕上生成框左右沿，量的是用户看到的那一段，不调被测函数反算。
    it('free area narrowed by a widened Agent float still fits the block: the new card and its composer land left of the float', () => {
      const zoom = 0.426
      useWorkbenchStore.setState({ categoryViewports: { shots: { zoom, offset: { x: 0, y: 0 } } } })
      useGenerationCanvasStore.setState({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
      const floatLeft = 650
      registerCanvasViewMeasure(() => ({ stage: { width: 1220, height: 712 }, free: { left: 0, top: 0, width: floatLeft, height: 656 } }))
      const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', categoryId: 'shots' })
      const centerOnScreen = (node.position.x + 340 / 2) * zoom
      expect(centerOnScreen - 600 / 2).toBeGreaterThanOrEqual(CANVAS_FOCUS_PADDING - 1e-6)
      expect(centerOnScreen + 600 / 2).toBeLessThanOrEqual(floatLeft - CANVAS_FOCUS_PADDING + 1e-6)
    })

    it('free area only just wider than the composer (no room for both side margins): the margin never pushes the composer under the float', () => {
      const zoom = 0.426
      useWorkbenchStore.setState({ categoryViewports: { shots: { zoom, offset: { x: 0, y: 0 } } } })
      useGenerationCanvasStore.setState({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
      const floatLeft = 610
      registerCanvasViewMeasure(() => ({ stage: { width: 1220, height: 712 }, free: { left: 0, top: 0, width: floatLeft, height: 656 } }))
      const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', categoryId: 'shots' })
      const centerOnScreen = (node.position.x + 340 / 2) * zoom
      expect(centerOnScreen - 600 / 2).toBeGreaterThanOrEqual(-1e-6)
      expect(centerOnScreen + 600 / 2).toBeLessThanOrEqual(floatLeft + 1e-6)
    })

    // 2026-12-10（3aaed5c0c）那一案走真路径：resolveInsertionPosition.test.ts 的「连点 5 次」直接喂写死的落点 466.64，
    // 看不到 visibleInsertionPoint 的横向夹取。这里同一个舞台（1228×877，空地 1228×760，缩放 1）经 addNode 连点 5 次图片。
    it('five image cards added in a row at the 12-10 stage: first lands on the unchanged 38% point, none is pushed off the stage', () => {
      useWorkbenchStore.setState({ categoryViewports: { shots: { zoom: 1, offset: { x: 0, y: 0 } } } })
      useGenerationCanvasStore.setState({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
      registerCanvasViewMeasure(() => ({ stage: { width: 1228, height: 877 }, free: { left: 0, top: 0, width: 1228, height: 760 } }))
      const placed = Array.from({ length: 5 }, () => useGenerationCanvasStore.getState().addNode({ kind: 'image', categoryId: 'shots' }))
      expect(placed[0]!.position.x).toBeCloseTo(1228 * 0.38, 6)
      for (const node of placed) {
        expect(node.position.x).toBeGreaterThanOrEqual(0)
        expect(node.position.x).toBeLessThan(1228)
        expect(node.position.y + 340).toBeGreaterThan(0)
        expect(node.position.y).toBeLessThan(877)
      }
    })

    it('no overlay narrowing the free area: the landing x stays the proportional 38% for every kind (the clamp never moves an unobstructed card)', () => {
      useWorkbenchStore.setState({ categoryViewports: { shots: { zoom: 0.426, offset: { x: 0, y: 0 } } } })
      for (const kind of ['image', 'video', 'text', 'asset'] as const) {
        expect(visibleInsertionPoint('shots', bornNode(kind), short)!.x).toBeCloseTo(1280 * 0.38 / 0.426, 6)
      }
    })

    it('zoomed in to 200%: no crash, the block is measured in canvas units (composer stays screen-sized), viewport untouched by the call', () => {
      const viewports = { shots: { zoom: 2, offset: { x: -400, y: -200 } } }
      useWorkbenchStore.setState({ categoryViewports: viewports })
      const point = visibleInsertionPoint('shots', bornNode('image'), roomy)!
      const area = visibleCanvasRect('shots', roomy)!
      expect(point.y).toBeGreaterThanOrEqual(area.y + CANVAS_FOCUS_PADDING / 2 - 1e-9)
      expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true)
      expect(useWorkbenchStore.getState().categoryViewports).toEqual(viewports)
      expect(composerInitialFootprint('image')).toEqual({ gap: 14, height: 220 })
    })

    it('agent block placement is bounded by the free area: never lands under the bottom docks', () => {
      const small = [{ x: 0, y: 5000, width: 200, height: 112 }]
      const placed = placeBlockInVisibleArea('shots', small, [], short)[0]
      const area = visibleCanvasRect('shots', short)!
      expect(placed.y + 112).toBeLessThanOrEqual(area.y + area.height)
      expect(area.height).toBe(660)
    })

    it('visibleInsertionAreaSize appends initial composer footprint and focus padding', () => {
      const base = getGenerationNodeDefaultSize('video')
      const areaSize = visibleInsertionAreaSize('shots', bornNode('video'), base)
      const composer = composerInitialFootprint('video')!
      expect(areaSize).toEqual({
        width: base.width,
        height: Math.ceil(base.height + composer.gap + composer.height + CANVAS_FOCUS_PADDING),
      })
      expect(visibleInsertionAreaSize('shots', bornNode('asset'), getGenerationNodeDefaultSize('asset'))).toEqual(
        getGenerationNodeDefaultSize('asset'),
      )
      const bounds = visibleInsertionBounds('shots', bornNode('video'), base, { x: 0, y: 0, width: 1228, height: 785 })
      const overhang = composerHorizontalOverhang('video', base.width, 1)
      expect(bounds.area).toEqual({ x: overhang, y: 0, width: 1228 - overhang * 2, height: 785 })
    })
  })
})
