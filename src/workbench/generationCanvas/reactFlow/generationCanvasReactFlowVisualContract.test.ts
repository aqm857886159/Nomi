import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { GENERATION_NODE_KINDS, getGenerationNodeConnectionSides } from '../model/generationNodeKinds'
import {
  HANDLE_NEIGHBOR_EDGE_MARGIN,
  HANDLE_RING_REST_OFFSET,
  HANDLE_RING_VISUAL_RADIUS,
  HANDLE_STRADDLE_HIT_WIDTH,
  HOVER_HANDLE_HIT_WIDTH,
  HOVER_HANDLE_LEAVE_GRACE_MS,
  MAGNETIC_HANDLE_MAX_HIT_WIDTH,
  createCanvasHoveredNodeStore,
  resolveConnectionHandleLayout,
  resolveGenerationFlowConnectionAffordance,
  resolveHoveredNodeIdFromTarget,
  type MagneticHandleNodeRect,
} from './generationCanvasReactFlowVisualContract'
import { vi } from 'vitest'

function node(kind: GenerationCanvasNode['kind'], meta?: Record<string, unknown>): GenerationCanvasNode {
  return {
    id: `${kind}-node`,
    kind,
    title: kind,
    position: { x: 0, y: 0 },
    size: { width: 240, height: 160 },
    ...(meta ? { meta } : {}),
  }
}

describe('React Flow canvas connection affordance contract', () => {
  it('removes dot CSS completely, shares one + ring style across magnetic and hover, and hides handles during drag and pan', () => {
    const css = readFileSync(fileURLToPath(new URL('./generationCanvasReactFlow.css', import.meta.url)), 'utf8')
    expect(css).not.toContain('__handle--dot')
    expect(css).toMatch(/__handle--magnetic\s+\.generation-canvas-react-flow__handle-icon,\s*[\s\S]*?__handle--hover\s+\.generation-canvas-react-flow__handle-icon\s*\{[^}]*width:\s*29px;[^}]*height:\s*29px;[^}]*transform:\s*translate\(-50%, -50%\)\s*scale\(1\.12\)/)
    expect(css).toMatch(/__handle--hover\s+\.generation-canvas-react-flow__handle-hit\s*\{[^}]*height:\s*44px/)
    expect(css).not.toMatch(/__handle(?:--[\w-]+|-hit)?(?:\[[^\]]+\]|[.:][\w-]+(?:\([^)]*\))?)*\s*\{[^}]*scale\(/)
    expect(css).toMatch(/\[data-dragging='true'\] [^{]*__handle-icon[\s\S]*?\{[^}]*visibility: hidden !important/)
    expect(css).toMatch(/\[data-panning\] [^{]*__handle-icon\s*\{[^}]*visibility: hidden !important/)
    expect(css).toMatch(/\[data-dragging='true'\] [^{]*__handle-hit[\s\S]*?\{[^}]*pointer-events: none !important/)
    expect(css).toMatch(/\[data-panning\] [^{]*__handle-hit\s*\{[^}]*pointer-events: none !important/)
  })

  // 遍历全部种类，按 connects 验证可用侧，覆盖新增种类。
  const SIDES = ['left', 'right'] as const
  it.each(GENERATION_NODE_KINDS)('gives the sole selected %s card the + ring only on a usable side', (kind) => {
    for (const side of SIDES) {
      expect(resolveGenerationFlowConnectionAffordance(node(kind), side, true, '')).toBe(getGenerationNodeConnectionSides(kind)[side] ? 'magnetic' : 'hidden')
    }
  })

  it.each(GENERATION_NODE_KINDS)('gives an unselected or multi-selected %s card hover affordance only on a usable side', (kind) => {
    for (const side of SIDES) {
      expect(resolveGenerationFlowConnectionAffordance(node(kind), side, false, '')).toBe(getGenerationNodeConnectionSides(kind)[side] ? 'hover' : 'hidden')
    }
  })

  it.each([
    { kind: 'image', sides: ['left', 'right'] },
    { kind: 'asset', sides: ['right'] },
    { kind: 'clip', sides: ['left'] },
  ] as const)('keeps the usable sides of a sole selected $kind member inside an expanded frame', ({ kind, sides }) => {
    const member = { ...node(kind), groupId: 'g' }
    expect(SIDES.filter((side) => resolveGenerationFlowConnectionAffordance(member, side, true, '') === 'magnetic')).toEqual(sides)
  })

  it('hides handles on members owned by a selected expanded group port', () => {
    const member = { ...node('image'), groupId: 'g' }
    for (const side of SIDES) {
      expect(resolveGenerationFlowConnectionAffordance(member, side, false, '', true)).toBe('hidden')
    }
  })

  it('an uploaded asset has only the right ring; a clip only the left; a text card both', () => {
    expect(resolveGenerationFlowConnectionAffordance(node('asset'), 'left', true, '')).toBe('hidden')
    expect(resolveGenerationFlowConnectionAffordance(node('asset'), 'right', true, '')).toBe('magnetic')
    expect(resolveGenerationFlowConnectionAffordance(node('clip'), 'right', true, '')).toBe('hidden')
    expect(resolveGenerationFlowConnectionAffordance(node('clip'), 'left', true, '')).toBe('magnetic')
    expect(resolveGenerationFlowConnectionAffordance(node('text'), 'left', true, '')).toBe('magnetic')
    expect(resolveGenerationFlowConnectionAffordance(node('text'), 'right', true, '')).toBe('magnetic')
  })

  it('hides all source handles while any connection is in progress (line still anchored on mounted Handle)', () => {
    const image = node('image')
    expect(resolveGenerationFlowConnectionAffordance(image, 'right', true, image.id)).toBe('hidden')
    expect(resolveGenerationFlowConnectionAffordance(image, 'right', true, 'another-node')).toBe('hidden')
    expect(resolveGenerationFlowConnectionAffordance(image, 'right', false, 'another-node')).toBe('hidden')
  })

  it('shows the + ring on a group port only while that group is selected and no connection is in progress', () => {
    const selected = node('image', { groupPort: { groupId: 'g', selected: true } })
    const unselected = node('image', { groupPort: { groupId: 'g', selected: false } })
    // 端口自己的选中态说了算，与卡片的 primarySelection 无关（编组的选区是它的成员 / 框本身）。
    for (const side of SIDES) {
      expect(resolveGenerationFlowConnectionAffordance(selected, side, false, '')).toBe('magnetic')
      expect(resolveGenerationFlowConnectionAffordance(unselected, side, true, '')).toBe('hidden')
      expect(resolveGenerationFlowConnectionAffordance(selected, side, false, selected.id)).toBe('hidden')
      expect(resolveGenerationFlowConnectionAffordance(selected, side, false, 'other-node')).toBe('hidden')
    }
  })
})

describe('resolveConnectionHandleLayout · 磁吸与悬停把手命中带与紧邻骑边几何', () => {
  const rect = (id: string, x: number, y: number, width = 240, height = 135): MagneticHandleNodeRect => ({ id, x, y, width, height })

  it('开阔空白处：磁吸态 112px、悬停态 48px，两者「+」圈静止位置同为距卡边 28px', () => {
    const self = rect('main', 420, 120)
    const far = rect('far', 420 + 240 + 150, 120)
    expect(resolveConnectionHandleLayout(self, 'left', [], 'magnetic')).toEqual({
      placement: 'outside',
      hitWidth: MAGNETIC_HANDLE_MAX_HIT_WIDTH,
      hitInset: 0,
      ringOffset: HANDLE_RING_REST_OFFSET,
    })
    expect(resolveConnectionHandleLayout(self, 'right', [far], 'hover')).toEqual({
      placement: 'outside',
      hitWidth: HOVER_HANDLE_HIT_WIDTH,
      hitInset: 0,
      ringOffset: HANDLE_RING_REST_OFFSET,
    })
  })

  it('邻卡位于 80px 或 64px 标准间距时不再扣旧的 14px 圆点留白，只留 2px 边线净空且仍完全在卡外', () => {
    const self = rect('main', 420, 120)
    const refLeft = rect('ref-left', 100, 120) // right = 340, gap = 80
    const derivedRight = rect('derived-right', 724, 120) // left = 724, selfRight = 660, gap = 64

    const leftLayout = resolveConnectionHandleLayout(self, 'left', [self, refLeft, derivedRight], 'magnetic')
    const rightLayout = resolveConnectionHandleLayout(self, 'right', [self, refLeft, derivedRight], 'magnetic')
    const hoverRight = resolveConnectionHandleLayout(self, 'right', [self, refLeft, derivedRight], 'hover')

    expect(leftLayout).toEqual({ placement: 'outside', hitWidth: 80 - HANDLE_NEIGHBOR_EDGE_MARGIN, hitInset: 0, ringOffset: HANDLE_RING_REST_OFFSET })
    expect(rightLayout).toEqual({ placement: 'outside', hitWidth: 64 - HANDLE_NEIGHBOR_EDGE_MARGIN, hitInset: 0, ringOffset: HANDLE_RING_REST_OFFSET })
    expect(hoverRight).toEqual({ placement: 'outside', hitWidth: HOVER_HANDLE_HIT_WIDTH, hitInset: 0, ringOffset: HANDLE_RING_REST_OFFSET })
  })

  it('两卡只隔 20px 时（净距放不下卡外圈）：磁吸与悬停均切到骑边 straddle，圈骑在卡边正中、不盖邻卡、宽 36px 永不归零', () => {
    const self = rect('main', 420, 120)
    const closeRight = rect('close-right', 420 + 240 + 20, 120) // gap = 20
    for (const mode of ['magnetic', 'hover'] as const) {
      const layout = resolveConnectionHandleLayout(self, 'right', [closeRight], mode)
      expect(layout.placement).toBe('straddle')
      expect(layout.hitWidth).toBe(HANDLE_STRADDLE_HIT_WIDTH)
      expect(layout.ringOffset).toBe(0)
      // 命中区与圈外缘均不得盖到 20px 外的邻卡
      const hitOutwardEdge = layout.hitWidth - layout.hitInset
      expect(hitOutwardEdge).toBeLessThanOrEqual(20 - HANDLE_NEIGHBOR_EDGE_MARGIN)
      expect(layout.ringOffset + HANDLE_RING_VISUAL_RADIUS).toBeLessThan(20)
    }
  })

  it('邻卡 10px、紧贴（0px）或重叠时：圈继续向本卡内侧避让，绝不越界到邻卡且仍保持 36px 可拖', () => {
    const self = rect('main', 420, 120)
    for (const [label, otherX, gap] of [
      ['10px', 170, 10], // 170 + 240 = 410 → gap = 10
      ['touching', 180, 0], // 180 + 240 = 420 → gap = 0
      ['overlap', 220, -40],
    ] as const) {
      const layout = resolveConnectionHandleLayout(self, 'left', [rect(label, otherX, 120)], 'magnetic')
      expect(layout.placement, label).toBe('straddle')
      expect(layout.hitWidth, label).toBe(HANDLE_STRADDLE_HIT_WIDTH)
      const hitOutwardEdge = layout.hitWidth - layout.hitInset
      const maxAllowedOutward = Math.max(0, gap - HANDLE_NEIGHBOR_EDGE_MARGIN)
      expect(hitOutwardEdge, label).toBeLessThanOrEqual(maxAllowedOutward)
      expect(layout.ringOffset + HANDLE_RING_VISUAL_RADIUS, label).toBeLessThanOrEqual(maxAllowedOutward)
    }
  })

  it('纵向判邻：悬停态只看 44px 紧凑带高，磁吸态按完整带高并计入邻卡 36px 顶部 chrome', () => {
    const self = rect('main', 420, 120, 240, 135) // centerY = 187.5; magnetic band [106, 269]; hover band [165.5, 209.5]
    expect(resolveConnectionHandleLayout(self, 'left', [rect('far-below', 100, 320)], 'magnetic').hitWidth).toBe(MAGNETIC_HANDLE_MAX_HIT_WIDTH)
    // otherTop = 290 - 36 = 254：落入磁吸带（< 269），但不在悬停 44px 紧凑带（> 209.5）内
    const chromeOverlap = rect('chrome-overlap', 100, 290) // gap = 80
    expect(resolveConnectionHandleLayout(self, 'left', [chromeOverlap], 'magnetic').hitWidth).toBe(80 - HANDLE_NEIGHBOR_EDGE_MARGIN)
    expect(resolveConnectionHandleLayout(self, 'left', [chromeOverlap], 'hover')).toEqual({
      placement: 'outside',
      hitWidth: HOVER_HANDLE_HIT_WIDTH,
      hitInset: 0,
      ringOffset: HANDLE_RING_REST_OFFSET,
    })
  })

  it('编组端口外框包含组内成员卡时不被自己内部成员误缩', () => {
    const groupBox = rect('group-port', 100, 100, 600, 300)
    const memberA = rect('m1', 120, 140, 200, 135)
    const memberB = rect('m2', 420, 140, 200, 135)
    expect(resolveConnectionHandleLayout(groupBox, 'left', [memberA, memberB], 'magnetic').hitWidth).toBe(MAGNETIC_HANDLE_MAX_HIT_WIDTH)
    expect(resolveConnectionHandleLayout(groupBox, 'right', [memberA, memberB], 'magnetic').hitWidth).toBe(MAGNETIC_HANDLE_MAX_HIT_WIDTH)
  })
})

describe('resize handle and straddle handle z-index layering above primary-selected card face', () => {
  it('orders z-index as resize line < magnetic handle < magnetic card face < straddle handle < resize corner handle', () => {
    const css = readFileSync(fileURLToPath(new URL('./generationCanvasReactFlow.css', import.meta.url)), 'utf8')
    const baseMatch = /\.react-flow__resize-control\s*\{[^}]*z-index:\s*(\d+)/.exec(css)
    const handleMatch = /\.react-flow__resize-control\.handle\s*\{[^}]*z-index:\s*(\d+)/.exec(css)
    const magneticMatch = /\[data-connection-affordance='magnetic'\]\s+\.generation-canvas-v2-node\s*\{[^}]*z-index:\s*(\d+)/.exec(css)
    const straddleMatch = /:has\(>\s*\.generation-canvas-react-flow__handle-hit\[data-placement='straddle'\]\)\s*\{[^}]*z-index:\s*(\d+)/.exec(css)
    expect(baseMatch, 'resize-control base/line z-index exists').not.toBeNull()
    expect(handleMatch, 'resize-control.handle z-index exists').not.toBeNull()
    expect(magneticMatch, 'magnetic card face z-index exists').not.toBeNull()
    expect(straddleMatch, 'straddle handle z-index exists').not.toBeNull()
    expect(Number(baseMatch![1])).toBeLessThan(Number(magneticMatch![1]))
    expect(Number(straddleMatch![1])).toBeGreaterThan(Number(magneticMatch![1]))
    expect(Number(handleMatch![1])).toBeGreaterThan(Number(straddleMatch![1]))
    expect(css).toMatch(/\.react-flow__resize-control\.handle\.top\.right\s*\{[^}]*translate:\s*-6%\s+-94%[^}]*transform-origin:\s*6%\s+94%/)
    expect(css).toMatch(/\.react-flow__resize-control\.handle\.bottom\.right\s*\{[^}]*translate:\s*-6%\s+-6%[^}]*transform-origin:\s*6%\s+6%/)
  })

  it('画布舞台与 .react-flow 均使用 overflow: clip（覆盖框架内联 hidden），防止 scrollIntoView / focus 静默推走画布 scrollLeft', () => {
    const flowCss = readFileSync(fileURLToPath(new URL('./generationCanvasReactFlow.css', import.meta.url)), 'utf8')
    const stageCss = readFileSync(fileURLToPath(new URL('../styles/generationCanvas.css', import.meta.url)), 'utf8')
    expect(flowCss).toMatch(/\.generation-canvas-react-flow\s+\.react-flow\s*\{[^}]*overflow:\s*clip\s*!important/)
    expect(stageCss).toMatch(/\.generation-canvas-v2__stage\s*\{[^}]*overflow:\s*clip/)
    expect(stageCss).not.toMatch(/\.generation-canvas-v2__stage\s*\{[^}]*overflow:\s*hidden/)
  })
})

describe('createCanvasHoveredNodeStore · 全画布唯一悬停事实', () => {
  it('进 A 不发离开、直接进 B：A 当场失去悬停、B 获得悬停，无关卡 C 零通知', () => {
    const store = createCanvasHoveredNodeStore()
    const onA = vi.fn()
    const onB = vi.fn()
    const onC = vi.fn()
    const unsubA = store.subscribeNode('a', onA)
    const unsubB = store.subscribeNode('b', onB)
    const unsubC = store.subscribeNode('c', onC)
    try {
      store.enterNode('a')
      expect(store.getHoveredNodeId()).toBe('a')
      expect(onA).toHaveBeenCalledTimes(1)
      expect(onB).toHaveBeenCalledTimes(0)
      expect(onC).toHaveBeenCalledTimes(0)

      // 没收到 A 的离开，直接进入 B → A 立刻熄灭、B 立刻亮起，C 全程零通知
      store.enterNode('b')
      expect(store.getHoveredNodeId()).toBe('b')
      expect(onA).toHaveBeenCalledTimes(2)
      expect(onB).toHaveBeenCalledTimes(1)
      expect(onC).toHaveBeenCalledTimes(0)
    } finally {
      unsubA()
      unsubB()
      unsubC()
    }
  })

  it('移到空白走 160ms 缓冲（期间不因重复空白事件续期），离开画布/失焦立即清掉', () => {
    vi.useFakeTimers()
    try {
      const store = createCanvasHoveredNodeStore()
      store.enterNode('a')
      store.leaveToBlank()
      vi.advanceTimersByTime(100)
      // 再次经过空白元素不得把 160ms 缓冲重新拉长
      store.leaveToBlank()
      vi.advanceTimersByTime(70)
      expect(store.getHoveredNodeId()).toBeNull()

      store.enterNode('a')
      store.leaveToBlank()
      vi.advanceTimersByTime(80)
      store.enterNode('a')
      vi.advanceTimersByTime(HOVER_HANDLE_LEAVE_GRACE_MS + 40)
      expect(store.getHoveredNodeId()).toBe('a')

      store.clear()
      expect(store.getHoveredNodeId()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('resolveHoveredNodeIdFromTarget 从卡面/把手向上找 data-hover-node-id，空白与非元素返回 null', () => {
    const targetFor = (id: string | null) => ({
      closest: (selector: string) => (selector === '[data-hover-node-id]' && id ? { getAttribute: () => id } : null),
    }) as unknown as EventTarget
    expect(resolveHoveredNodeIdFromTarget(targetFor('node-1'))).toBe('node-1')
    expect(resolveHoveredNodeIdFromTarget(targetFor(null))).toBeNull()
    expect(resolveHoveredNodeIdFromTarget(null)).toBeNull()
  })
})
