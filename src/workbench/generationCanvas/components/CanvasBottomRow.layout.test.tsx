import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { assertTailwindApplied, freshTailwindCss } from '../../../../tests/ux/_freshTailwindCss.mjs'
import { bundleProduct, openProductPage } from '../../../design/productPage.testkit'

// 画布最下面永远一排（#222）。量的是真组件在真浏览器里的矩形，挂载入口就是产品的画布浮层。
// 632 = 最小窗口 700 时画布的宽（外壳左栏 60 + 边距 8）。
const WIDTHS = [632, 700, 814, 1100]

async function measure(page: Page) {
  return page.evaluate(() => {
    const rect = (selector: string) => {
      const el = document.querySelector(selector)
      if (!el || !el.checkVisibility()) return null
      const b = el.getBoundingClientRect()
      return b.width > 0 && b.height > 0 ? { left: b.left, right: b.right, top: b.top, bottom: b.bottom } : null
    }
    return {
      stage: rect('[data-stage]')!,
      nav: rect('.generation-canvas-v2__zoom-bar'),
      help: rect('[data-view-option="controls-help"]'),
      add: rect('.generation-canvas-v2-toolbar'),
      addTops: [...new Set([...document.querySelectorAll('.generation-canvas-v2-toolbar [data-add-intent]')].map((el) => Math.round(el.getBoundingClientRect().top)))],
    }
  })
}

it('keeps view controls, help and add bar on one bottom row at every canvas width', async () => {
  const script = await bundleProduct(`
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { MantineProvider } from '@mantine/core'
      import { ReactFlowProvider } from '@xyflow/react'
      import './src/i18n'
      import { GenerationCanvasReactFlowOverlays } from './src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlowOverlays'

      const node = { id: 'n1', kind: 'image', title: 'n', categoryId: 'shots', position: { x: 0, y: 0 }, status: 'idle', meta: {} }
      const noop = () => {}
      function Stage() {
        const [width, setWidth] = React.useState(1100)
        ;(window as any).__setWidth = setWidth
        return <div data-stage style={{ position: 'relative', width, height: 500 }}>
          <ReactFlowProvider>
            <GenerationCanvasReactFlowOverlays
              readOnly={false} activeCategoryId="shots" nodes={[node]} allNodes={[node]} screenshotOverlay={null}
              contextNodeMenu={null} connectionCreateMenu={null} assetInputPicker={null} frameMenu={null} arrivalHint={null}
              hasBatchPlanPreview={false} zoom={1} zoomPercent={100} offset={{ x: 0, y: 0 }} stageSize={{ width, height: 500 }}
              minimapVisible={false} frameToolArmed={false} getInsertionPosition={() => ({ x: 0, y: 0 })}
              onCloseConnectionCreateMenu={noop} onAddInputFromAssets={noop} onAddInputPickOnCanvas={noop} onCloseAssetInputPicker={noop}
              onNodeContextAction={noop} onCloseContextNodeMenu={noop} onAddContextNode={noop} onImportContextFiles={noop}
              onAddConnectedNode={noop} onToggleMinimap={noop} onJumpToCanvasPoint={noop} onFitView={noop} onResetView={noop}
              onTidy={noop} onZoomTo={noop} onFrameMenuAction={noop} onToggleFrameTool={noop} onGoToArrivals={noop}
            />
          </ReactFlowProvider>
        </div>
      }
      createRoot(document.getElementById('root')).render(<MantineProvider><Stage /></MantineProvider>)
    `, { nodeEnv: 'production' })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 700 } })
    await openProductPage(page, { scripts: [script], styles: [freshTailwindCss()] })
    await assertTailwindApplied(page, 'canvas bottom row')
    await page.locator('.generation-canvas-v2-toolbar').waitFor()
    for (const width of WIDTHS) {
      await page.evaluate((w) => (window as unknown as { __setWidth: (n: number) => void }).__setWidth(w), width)
      await expect.poll(() => page.locator('[data-stage]').evaluate((el) => el.getBoundingClientRect().width)).toBe(width)
      const { stage, nav, help, add, addTops } = await measure(page)
      // 先要三样都看得见：全藏掉时「互不相交」会自动成立。
      expect({ width, nav: !!nav, help: !!help, add: !!add }).toEqual({ width, nav: true, help: true, add: true })
      expect.soft(addTops, `${width}: 加东西那条折行了`).toHaveLength(1)
      expect.soft(Math.abs(nav!.bottom - add!.bottom), `${width}: 两组不在同一排`).toBeLessThanOrEqual(1)
      expect.soft(Math.abs(help!.bottom - add!.bottom), `${width}: 帮助不在同一排`).toBeLessThanOrEqual(1)
      expect.soft(help!.left - nav!.right, `${width}: 帮助压住导航`).toBeGreaterThanOrEqual(0)
      expect.soft(add!.left - help!.right, `${width}: 加东西压住帮助`).toBeGreaterThanOrEqual(0)
      // 右下角给收起的 Nomi 留的位置（36px + 右边距 16px）。
      expect.soft(stage.right - add!.right, `${width}: 加东西伸进右下角`).toBeGreaterThanOrEqual(52)
    }
  } finally {
    await browser.close()
  }
}, 90_000)
