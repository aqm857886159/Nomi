import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { computeFloatingToolbarPlacement, type FloatingToolbarPlacement } from './NodeFloatingToolbar'

/**
 * 「量 → setState → 再量」模拟器：把浮条外壳的 layout effect + `@floating-ui/dom`
 * `computeFloatingToolbarPlacement` 原样跑在假 DOM 上。
 *
 * 假 DOM 还原外壳的真实几何：浮条的屏幕矩形 = 自然位置 + 已施加位移 × 净缩放 `k`
 * （外壳写 `translate(shift / zoom) … scale(1 / zoom)`，挂在 React Flow `scale(Z)` 视口里，
 * 屏幕上 = `shift × Z / zoom`），限宽后按行折。`k ≠ 1` 即反向缩放与屏幕真实缩放的滞后帧。
 */
function screenBox(
  k: number,
  natural: { left: number; top: number },
  layout: { width: number; height: number },
  p: FloatingToolbarPlacement,
  roundLayout = false,
) {
  const width = Math.min(layout.width, p.maxWidth ?? Infinity)
  const rows = Math.ceil(layout.width / width - 1e-9)
  const left = natural.left + p.shiftX * k
  const top = natural.top + p.shiftY * k
  return {
    left,
    right: left + width * k,
    top,
    bottom: top + layout.height * rows * k,
    width: width * k,
    layoutWidth: roundLayout ? Math.round(width) : width,
  }
}

async function simulate({ k, natural, layout, stageRect, roundLayout = false, centerOnNode }: {
  roundLayout?: boolean
  k: number
  natural: { left: number; top: number }
  layout: { width: number; height: number }
  stageRect: { left: number; right: number; top: number; bottom: number }
  centerOnNode?: boolean
}): Promise<{ commits: number; placement: FloatingToolbarPlacement; screen: ReturnType<typeof screenBox> }> {
  const REACT_NESTED_UPDATE_LIMIT = 50
  let placement: FloatingToolbarPlacement = { shiftX: 0, shiftY: 0, maxWidth: undefined }
  const screenOf = (p: FloatingToolbarPlacement) => screenBox(k, natural, layout, p, roundLayout)
  const stageBox = { ...stageRect, width: stageRect.right - stageRect.left }
  for (let commits = 0; commits <= REACT_NESTED_UPDATE_LIMIT; commits += 1) {
    const screen = screenOf(placement)
    const next = await computeFloatingToolbarPlacement({
      rect: screen,
      layoutWidth: screen.layoutWidth,
      stage: stageBox,
      applied: placement,
      centerOnNode,
    })
    if (!next) return { commits, placement, screen }
    placement = next
  }
  throw new Error(`Maximum update depth exceeded (k=${k})`)
}

describe('computeFloatingToolbarPlacement（@floating-ui/dom）：正例与边界夹取反例', () => {
  const stage = { left: 60, right: 860, top: 48, bottom: 900, width: 800 }

  it.each([0.25, 1, 2.5])('zoom %s（正例）：完整落在舞台内时零位移且保持自然位置', async (zoom) => {
    // 稳态（Z = zoom，净缩放 k = 1）与未同步帧（Z = zoom、反向缩放尚未跟上，净缩放 k = zoom）双检。
    for (const k of [1, zoom]) {
      const layoutWidth = 400 / k
      const res = await simulate({
        k,
        natural: { left: 240, top: 300 },
        layout: { width: layoutWidth, height: 36 / k },
        stageRect: stage,
      })
      expect(res.commits).toBeLessThanOrEqual(3)
      expect(res.placement.shiftX).toBe(0)
      expect(res.placement.shiftY).toBe(0)
      expect(res.screen.left).toBeCloseTo(240, 1)
      expect(res.screen.top).toBeCloseTo(300, 1)
    }
  })

  it.each([0.25, 1, 2.5])('zoom %s（反例）：贴左 / 贴右 / 钻顶 / 贴底均被夹回舞台内缘 8px', async (zoom) => {
    const edgeCases = [
      { name: '贴左越界', natural: { left: -40, top: 300 } },
      { name: '贴右压到右面板', natural: { left: 620, top: 300 } },
      { name: '钻进顶栏', natural: { left: 200, top: -60 } },
      { name: '贴底出界', natural: { left: 200, top: 880 } },
    ]
    for (const { name, natural } of edgeCases) {
      const result = await simulate({
        k: zoom,
        natural,
        layout: { width: 420 / zoom, height: 36 / zoom },
        stageRect: stage,
      })
      expect(result.commits, `zoom=${zoom} ${name}`).toBeLessThanOrEqual(3)
      expect(result.screen.left, `zoom=${zoom} ${name}`).toBeGreaterThanOrEqual(stage.left + 8 - 0.5)
      expect(result.screen.right, `zoom=${zoom} ${name}`).toBeLessThanOrEqual(stage.right - 8 + 0.5)
      expect(result.screen.top, `zoom=${zoom} ${name}`).toBeGreaterThanOrEqual(stage.top + 8 - 0.5)
      expect(result.screen.bottom, `zoom=${zoom} ${name}`).toBeLessThanOrEqual(stage.bottom - 8 + 0.5)
    }
  })

  it.each([0.25, 1, 2.5])('zoom %s（窄视口反例）：舞台窄于浮条时先限宽折行并左对齐保首组动作可达', async (zoom) => {
    const narrowStage = { left: 60, right: 340, top: 48, bottom: 700 }
    const result = await simulate({
      k: zoom,
      natural: { left: 10, top: 200 },
      layout: { width: 640 / zoom, height: 36 / zoom },
      stageRect: narrowStage,
    })
    expect(result.commits).toBeLessThanOrEqual(3)
    expect(result.screen.left).toBeCloseTo(narrowStage.left + 8, 0)
    expect(result.screen.right).toBeLessThanOrEqual(narrowStage.right - 8 + 0.5)
    expect((result.placement.maxWidth ?? 0) * zoom).toBeCloseTo(264, 0)
  })

  it('画布平移回视野内后，既有位移自动归零（无过期偏移残留）', async () => {
    const next = await computeFloatingToolbarPlacement({
      rect: { left: 208, right: 908, top: 300, bottom: 336, width: 700 },
      layoutWidth: 700,
      stage,
      applied: { shiftX: 108, shiftY: 0, maxWidth: 784 },
    })
    expect(next).toEqual({ shiftX: 0, shiftY: 0, maxWidth: 784 })
  })

  it('已经夹好的浮条再次测量返回 null（幂等不动点）', async () => {
    const next = await computeFloatingToolbarPlacement({
      rect: { left: 68, right: 768, top: 300, bottom: 336, width: 700 },
      layoutWidth: 350,
      stage,
      applied: { shiftX: 54, shiftY: 0, maxWidth: 392 },
    })
    expect(next).toBeNull()
  })

  it('浮条比极窄舞台最小宽还宽时左对齐（左边动作先露出来）', async () => {
    const tinyStage = { left: 60, right: 260, top: 48, bottom: 900, width: 200 }
    const next = await computeFloatingToolbarPlacement({
      rect: { left: 0, right: 300, top: 300, bottom: 336, width: 300 },
      layoutWidth: 300,
      stage: tinyStage,
      applied: { shiftX: 0, shiftY: 0, maxWidth: undefined },
    })
    expect(next).toEqual({ shiftX: 68, shiftY: 0, maxWidth: 240 })
  })
})

describe('computeFloatingToolbarPlacement：一次测量就是不动点（React #185 的类回归矩阵）', () => {
  it('报告现场：store 缩放 1、React Flow 2.1、浮条比舞台宽——三次提交内停下，不再来回打转', async () => {
    const result = await simulate({
      k: 2.1,
      natural: { left: -217, top: 70 },
      layout: { width: 644, height: 42 },
      stageRect: { left: 60, right: 858, top: 88, bottom: 933 },
    })
    expect(result.commits).toBeLessThanOrEqual(3)
    expect(result.screen.left).toBeGreaterThanOrEqual(60 + 8 - 0.5)
    expect(result.screen.right).toBeLessThanOrEqual(858 - 8 + 0.5)
    expect(result.screen.top).toBeGreaterThanOrEqual(88 + 8 - 0.5)
  })

  it('CI 现场（2026-10-07 canvas-card-stack 节点贴左边）：舞台 [60, 858]，浮条自然左缘 38、宽 644——一次算出右移 30', async () => {
    const result = await simulate({
      k: 1,
      natural: { left: 38, top: 202 },
      layout: { width: 644, height: 42 },
      stageRect: { left: 60, right: 858, top: 88, bottom: 932 },
    })
    expect(result.commits).toBeLessThanOrEqual(3)
    expect(result.screen.left).toBeCloseTo(68, 0)
  })

  // 类级矩阵：净缩放清单 × 贴边位置清单（涵盖 0.25 / 1 / 2.5 及全档滞后比值）。
  const scales = [0.1, 0.25, 0.5, 0.82, 1, 1.5, 1.9, 2, 2.1, 2.5, 3, 10, 15]
  const placements = [
    { name: '贴左', natural: { left: -300, top: 300 } },
    { name: '贴右', natural: { left: 700, top: 300 } },
    { name: '钻进顶栏', natural: { left: 200, top: -60 } },
    { name: '贴底', natural: { left: 200, top: 880 } },
    { name: '居中', natural: { left: 300, top: 300 } },
  ]
  for (const k of scales) {
    for (const { name, natural } of placements) {
      it(`净缩放 ${k} · ${name}：三次提交内收敛，结果留在舞台里`, async () => {
        const stageRect = { left: 60, right: 860, top: 48, bottom: 900 }
        const result = await simulate({ k, natural, layout: { width: 420, height: 36 }, stageRect })
        expect(result.commits).toBeLessThanOrEqual(3)
        const again = await computeFloatingToolbarPlacement({
          rect: result.screen,
          layoutWidth: result.screen.layoutWidth,
          stage: { ...stageRect, width: 800 },
          applied: result.placement,
        })
        expect(again).toBeNull()
        expect(result.screen.left).toBeGreaterThanOrEqual(stageRect.left + 8 - 0.5)
        expect(result.screen.right).toBeLessThanOrEqual(stageRect.right - 8 + 0.5)
      })
    }
  }

  // 2026-10-07 CI 画布验收窄窗口折行矩阵：小数宽清单 × 舞台宽清单，布局宽一律取整。
  const fractionalWidths = Array.from({ length: 160 }, (_, i) => 600 + i * 5.37)
  const stageWidths = [700.5, 731.25, 812.7, 884, 899.3]
  it('布局宽取整（offsetWidth）× 小数屏幕宽 × 折行：全部三次提交内收敛，右缘不出舞台', async () => {
    const failures: string[] = []
    for (const width of fractionalWidths) {
      for (const stageWidth of stageWidths) {
        const stageRect = { left: 60, right: 60 + stageWidth, top: 56, bottom: 932 }
        try {
          const result = await simulate({ k: 1, natural: { left: 100, top: 200 }, layout: { width, height: 42 }, stageRect, roundLayout: true })
          if (result.commits > 3) failures.push(`宽 ${width} 舞台 ${stageWidth}：${result.commits} 次提交`)
          if (result.screen.right > stageRect.right - 8 + 2) failures.push(`宽 ${width} 舞台 ${stageWidth}：右缘 ${result.screen.right} 出界`)
        } catch (error) {
          failures.push(`宽 ${width} 舞台 ${stageWidth}：${String(error)}`)
        }
      }
    }
    expect(failures).toEqual([])
  })

  it('还没布局（宽 0）时不量、不 setState', async () => {
    expect(await computeFloatingToolbarPlacement({
      rect: { left: 0, right: 0, top: 0, bottom: 0, width: 0 },
      layoutWidth: 0,
      stage: { left: 0, right: 800, top: 0, bottom: 600, width: 800 },
      applied: { shiftX: 0, shiftY: 0, maxWidth: undefined },
    })).toBeNull()
  })
})

describe('centerOnNode 居中编辑条与过时位移清零', () => {
  it('node-centred editing bars do not drift horizontally when the node is near a viewport edge', async () => {
    expect(await computeFloatingToolbarPlacement({
      rect: { left: -80, right: 640, top: 300, bottom: 340, width: 720 },
      layoutWidth: 720,
      stage: { left: 60, right: 860, top: 48, bottom: 900, width: 800 },
      applied: { shiftX: 0, shiftY: 0, maxWidth: 424 },
      centerOnNode: true,
    })).toBeNull()
  })

  it('centred bars constrain width symmetrically at the right edge, preserving both alignment and access', async () => {
    expect(await computeFloatingToolbarPlacement({
      rect: { left: 620, right: 1340, top: 300, bottom: 340, width: 720 },
      layoutWidth: 720,
      stage: { left: 60, right: 1260, top: 48, bottom: 900, width: 1200 },
      applied: { shiftX: 0, shiftY: 0, maxWidth: undefined },
      centerOnNode: true,
    })).toEqual({ shiftX: 0, shiftY: 0, maxWidth: 544 })
  })

  it('centred minimum-width bars remain reachable and converge at both extreme edges across scales', async () => {
    const stage = { left: 60, right: 1272, width: 1212, top: 40, bottom: 889 }
    for (const scale of [0.1, 0.25, 0.82, 1, 2.1, 2.5, 3]) {
      for (const center of [40, 100, 680, 1220, 1320]) {
        for (const priorShift of [0, 73, -73]) {
          let applied: FloatingToolbarPlacement = { shiftX: priorShift / scale, shiftY: 0, maxWidth: undefined }
          let settled = false
          for (let iteration = 0; iteration < 4; iteration++) {
            const layoutWidth = Math.min(720, applied.maxWidth ?? Infinity)
            const width = layoutWidth * scale
            const left = center - width / 2 + applied.shiftX * scale
            const rect = { left, right: left + width, width, top: 300, bottom: 340 }
            const next = await computeFloatingToolbarPlacement({ rect, layoutWidth, stage, applied, centerOnNode: true })
            if (!next) {
              expect(rect.left, `scale ${scale}, center ${center}`).toBeGreaterThanOrEqual(stage.left + 8 - 2)
              expect(rect.right, `scale ${scale}, center ${center}`).toBeLessThanOrEqual(stage.right - 8 + 2)
              if (center === 680) expect(applied.shiftX).toBe(0)
              settled = true
              break
            }
            applied = next
          }
          expect(settled, `scale ${scale}, center ${center}`).toBe(true)
        }
      }
    }
  })

  it('clears stale vertical/horizontal shift in the same pass when zoom/width limit changes', async () => {
    const stage = { left: 60, right: 1260, width: 1200, top: 48, bottom: 900 }
    expect(await computeFloatingToolbarPlacement({
      rect: { left: 300, right: 1020, top: 440, bottom: 480, width: 720 },
      layoutWidth: 720,
      stage,
      applied: { shiftX: 0, shiftY: 320, maxWidth: 600 },
      centerOnNode: true,
    })).toEqual({ shiftX: 0, shiftY: 0, maxWidth: 1184 })
  })

  it('delegates positioning to @floating-ui/dom and retires floatingToolbarClamp.ts', () => {
    const source = fs.readFileSync(path.join(__dirname, 'NodeFloatingToolbar.tsx'), 'utf8')
    expect(source).toContain("from '@floating-ui/dom'")
    expect(source).toContain('computePosition(')
    expect(fs.existsSync(path.join(__dirname, 'floatingToolbarClamp.ts'))).toBe(false)
  })
})
