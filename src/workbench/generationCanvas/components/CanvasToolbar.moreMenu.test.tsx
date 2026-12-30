import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { bundleProduct, openProductPage } from '../../../design/productPage.testkit'

it('adds a 3D node through More while the selected node composer clips the dock, and closes when canvas hides', async () => {
  const script = await bundleProduct(`
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import CanvasToolbar, { NodeAddMenu } from './src/workbench/generationCanvas/components/CanvasToolbar'
      import { useCanvasContextNodeMenu } from './src/workbench/generationCanvas/components/useCanvasContextNodeMenu'
      import { GenerationPageLayerProvider } from './src/workbench/generation/pageLayerContext'
      import { useGenerationCanvasStore } from './src/workbench/generationCanvas/store/generationCanvasStore'

      function Blank() {
        const stageRef = React.useRef(null)
        const m = useCanvasContextNodeMenu({
          stageRef,
          readOnly: false,
          offsetRef: { current: { x: 10, y: 20 } },
          zoomRef: { current: 2 },
          pendingConnectionSourceId: null,
          clearSelection() {},
          ensureNodeSelected() {},
        })
        const p = m.contextNodeMenu

        return (
          <div
            ref={stageRef}
            data-blank
            style={{ position: 'fixed', left: 50, top: 40, width: 300, height: 200 }}
            onPointerDown={m.prepareContextMenuPointerDown}
            onPointerMove={m.handleContextMenuPointerMove}
            onPointerUp={e => m.finishContextMenuPointerUp(e, false)}
            onContextMenu={m.handleStageContextMenu}
          >
            {p && (
              <NodeAddMenu
                point={{ x: p.clientX, y: p.clientY }}
                onClose={() => m.setContextNodeMenu(null)}
                onAddNode={kind => {
                  document.body.dataset.picked = [kind, p.canvasX, p.canvasY].join(',')
                }}
              />
            )}
          </div>
        )
      }

      useGenerationCanvasStore.getState().addNode({ kind: 'video' })
      function Canvas() {
        const nodes = useGenerationCanvasStore(s => s.nodes)
        const [active, setActive] = React.useState(true)
        const [escaped, setEscaped] = React.useState(0)
        React.useEffect(() => {
          const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !event.defaultPrevented) setEscaped((n) => n + 1)
          }
          window.addEventListener('keydown', onKeyDown)
          return () => window.removeEventListener('keydown', onKeyDown)
        }, [])
        React.useEffect(() => {
          (window as unknown as { __hideCanvas?: () => void }).__hideCanvas = () => setActive(false)
        }, [])
        return <GenerationPageLayerProvider value={{ host: null, active }}>
          <main data-shortcut-surface="canvas">
            <div className="generation-canvas-v2-node__composer" />
            <Blank />
            <CanvasToolbar getInsertionPosition={() => ({ x: 0, y: 0 })} />
            <output>{nodes.map(node => node.kind).join(',')}:{escaped}</output>
          </main>
        </GenerationPageLayerProvider>
      }
      createRoot(document.getElementById('root')).render(<Canvas />)
    `, { nodeEnv: 'production' })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await openProductPage(page, { scripts: [script], styles: [`
        .generation-canvas-v2-toolbar { position:absolute; display:flex; top:350px; left:100px; }
        .generation-canvas-v2-node__composer { position:absolute; top:300px; left:80px; width:30px; height:80px; }
    `] })
    const dock = page.locator('.generation-canvas-v2-toolbar')
    const trigger = dock.locator('[data-canvas-add-more="true"]')
    const menu = page.locator('.generation-canvas-v2-toolbar__more-menu')
    await trigger.waitFor()
    await expect.poll(() => dock.evaluate(el => getComputedStyle(el).clipPath)).toMatch(/^path\(/)
    const blank = page.locator('.generation-canvas-v2-toolbar__node-menu')

    await page.mouse.move(110, 90)
    await page.mouse.down({ button: 'right' })
    expect(await blank.count()).toBe(0)

    await page.mouse.move(200, 130)
    await page.mouse.up({ button: 'right' })
    expect(await blank.count()).toBe(0)

    await page.mouse.click(340, 220, { button: 'right' })
    await blank.waitFor()

    expect(await blank.locator('[data-add-intent="import-file"]').count()).toBe(0)

    await blank.locator(
      '[data-add-section="generate"] [data-add-intent="image"]',
    ).click()

    await blank.waitFor({ state: 'detached' })
    expect(await page.locator('body').getAttribute('data-picked')).toBe('image,140,80')

    await trigger.click()
    await menu.waitFor()
    expect(await trigger.getAttribute('aria-expanded')).toBe('true')
    expect(await trigger.getAttribute('data-state')).toBe('open')

    const model = menu.locator('[data-add-section] [data-add-intent="model3d"]')
    await model.click({ button: 'right' })
    await menu.locator('[data-add-menu-hide]').waitFor()

    await model.focus()
    await page.keyboard.press('Shift+F10')
    await menu.locator('[data-add-menu-up]').waitFor()
    expect(await dock.locator('[role="menu"]').count()).toBe(0)
    await trigger.click()
    await menu.waitFor({ state: 'detached' })
    await trigger.click()
    await menu.locator('[data-node-kind="model3d"]').click()
    await expect.poll(() => page.locator('output').textContent()).toBe('video,model3d:0')
    expect(await menu.count()).toBe(0)
    await trigger.click()
    await menu.waitFor()
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur?.()
      ;(window as unknown as { __hideCanvas: () => void }).__hideCanvas()
    })
    await menu.waitFor({ state: 'detached' })
    await expect.poll(() => trigger.getAttribute('aria-expanded')).toBe('false')
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
    await page.keyboard.press('Escape')
    await expect.poll(() => page.locator('output').textContent()).toBe('video,model3d:1')
  } finally {
    await browser.close()
  }
})
