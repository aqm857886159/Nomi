import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { assertTailwindApplied, freshTailwindCss } from '../../../../tests/ux/_freshTailwindCss.mjs'
import { bundleProduct, openProductPage } from '../../../design/productPage.testkit'

// 画布最下面永远一排（#222）。量的是真组件在真浏览器里的矩形，挂载入口就是产品的画布浮层。
// 632 = 最小窗口 700 时画布的宽（外壳左栏 60 + 边距 8）。
const WIDTHS = [632, 644, 700, 814, 1100]

async function measure(page: Page, allowDisabledFitView = false) {
  return page.evaluate((allowDisabled) => {
    const rect = (selector: string) => {
      const el = document.querySelector(selector)
      if (!el || !el.checkVisibility()) return null
      const b = el.getBoundingClientRect()
      return b.width > 0 && b.height > 0 ? { left: b.left, right: b.right, top: b.top, bottom: b.bottom } : null
    }
    // 在任何自动滚动之前，逐个检查中心和左右内缘。外框留白不代表最右侧的流程能点到。
    const controls = [...document.querySelectorAll<HTMLElement>(
      '[data-canvas-bottom-row] button, [data-canvas-bottom-row] select, [data-shell-agent-collapsed-capsule]',
    )]
    const misses = controls.flatMap((el) => {
      const { left, right, top, bottom } = el.getBoundingClientRect()
      const y = (top + bottom) / 2
      const name = el.dataset.addIntent ?? el.dataset.viewOption ?? el.getAttribute('aria-label') ?? el.tagName
      const xs = [left + 2, (left + right) / 2, right - 2]
      const missed = xs.filter((x) => !el.contains(document.elementFromPoint(x, y)))
      const disabled = el.matches(':disabled') && !(allowDisabled && el.dataset.viewOption === 'fit-view')
      return missed.length || disabled ? [{ name, left, right, missed }] : []
    })
    return {
      stage: rect('[data-stage]')!,
      nav: rect('.generation-canvas-v2__zoom-bar'),
      help: rect('[data-view-option="controls-help"]'),
      add: rect('.generation-canvas-v2-toolbar'),
      nomi: rect('[data-shell-agent-collapsed-capsule]'),
      intents: controls.flatMap((el) => el.dataset.addIntent ? [el.dataset.addIntent] : []),
      navCount: document.querySelectorAll('.generation-canvas-v2__zoom-bar button').length,
      more: rect('[data-canvas-add-more]'),
      minTarget: Math.min(...controls.filter((el) => el.closest('.generation-canvas-v2-toolbar')).map((el) => el.getBoundingClientRect().width)),
      workflow: rect('.generation-canvas-v2-toolbar select'),
      misses,
      addTops: [...new Set([...document.querySelectorAll('.generation-canvas-v2-toolbar [data-add-intent]')].map((el) => Math.round(el.getBoundingClientRect().top)))],
    }
  }, allowDisabledFitView)
}

it('keeps view controls, help and add bar on one bottom row at every canvas width', async () => {
  const script = await bundleProduct(`
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { MantineProvider } from '@mantine/core'
      import { ReactFlowProvider } from '@xyflow/react'
      import './src/i18n'
      import { GenerationCanvasReactFlowOverlays } from './src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlowOverlays'
      import { ShellAgentHost } from './src/ui/app-shell/shell/ShellAgentHost'
      import { collapseAgent } from './src/ui/app-shell/shell/agentFormStore'
      import { useResidentActivityStore } from './src/workbench/ai/residentActivity'
      import { captureCanvasWorkflowTemplate } from './src/workbench/generationCanvas/plugins/canvasWorkflowTemplates'
      import { useGenerationCanvasStore as useCanvas } from './src/workbench/generationCanvas/store/generationCanvasStore'

      const node = { id: 'n1', kind: 'image', title: 'n', categoryId: 'shots', position: { x: 0, y: 0 }, status: 'idle', meta: {} }
      const templates = [
        captureCanvasWorkflowTemplate([{ ...node, kind: 'text' }], [], [node.id], '分镜说明', 'notes'),
        captureCanvasWorkflowTemplate([node], [], [node.id], '分镜图片', 'shot'),
      ]
      collapseAgent('generation')
      ;(window as any).__kinds = () => useCanvas.getState().nodes.map((n) => n.kind)
      const noop = () => {}
      function Stage() {
        const [width, setWidth] = React.useState(1100)
        const [corner, setCorner] = React.useState(null)
        const selected = useCanvas(state => state.selectedNodeIds.includes(node.id))
        ;(window as any).__selectSample = (active) => useCanvas.getState().selectNodes(active ? [node.id] : [])
        const nodes = useCanvas((state) => state.nodes)
        ;(window as any).__setStage = (width, saved, empty = false, pending = 0) => {
          useCanvas.getState().restoreSnapshot({ nodes: empty ? [] : [node], edges: [], groups: [], workflowTemplates: saved ? templates : [] })
          useResidentActivityStore.getState().setResidentDockBadge(pending > 0 ? 'needs-confirm' : null, pending > 0 ? 'idle' : null, pending, pending)
          setWidth(width)
        }
        return <div data-stage data-shortcut-surface="canvas" className="[&_.generation-canvas-v2-toolbar]:[anchor-name:--canvas-add]" style={{ position: 'relative', width, height: 500 }}>
          <div className="absolute inset-0" data-generation-canvas-surface>
            {selected && <div className="generation-canvas-v2-node" data-node-id={node.id} data-selected="true">
              <div data-sample-row="" style={{ position: 'absolute', bottom: 4, left: 158, width: 410, height: 98 }}>样片渠道不支持 4K</div>
            </div>}
            <ReactFlowProvider>
              <GenerationCanvasReactFlowOverlays
                readOnly={false} activeCategoryId="shots" nodes={nodes} allNodes={nodes} screenshotOverlay={null}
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
          <div className="pointer-events-none absolute right-3 bottom-0 z-[8] left-[anchor(--canvas-add_right,0px)] flex flex-col items-end gap-2 [&>button]:w-max" data-generation-corner-column>
            <div ref={setCorner} className="flex w-full flex-wrap-reverse items-start justify-end gap-y-2 before:h-14 before:w-2 before:flex-none before:content-[''] [[data-generation-canvas-surface]:not([inert]):has([data-empty-canvas-tasks])~[data-generation-corner-column]_&]:before:h-[70px] [&>button]:w-max [&>button]:flex-none" data-generation-agent-corner-slot />
          </div>
          {corner && <ShellAgentHost surface="generation" dockTarget={null} cornerTarget={corner} agent={null} />}
        </div>
      }
      createRoot(document.getElementById('root')).render(<MantineProvider><Stage /></MantineProvider>)
    `, { nodeEnv: 'production' })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 700 } })
    await openProductPage(page, { scripts: [script], styles: [freshTailwindCss()] })
    await assertTailwindApplied(page, 'canvas bottom row')
    await page.locator('[data-shell-agent-collapsed-capsule]').waitFor()
    const menu = page.locator('.generation-canvas-v2-toolbar select')
    const cases = WIDTHS.flatMap((width) => [false, true].map((saved) => ({ width, saved, wideZoom: false })))
    // Linux 的 100% 比 Windows 更宽。保留各平台默认字宽，再让所有平台都量一次偏宽的缩放入口。
    cases.push({ width: 632, saved: true, wideZoom: true })
    for (const { width, saved, wideZoom } of cases) {
      await page.evaluate(({ width, saved }) => {
        (window as unknown as { __setStage: (n: number, saved: boolean) => void }).__setStage(width, saved)
      }, { width, saved })
      await page.locator('.generation-canvas-v2-toolbar').waitFor()
      await expect.poll(() => menu.count()).toBe(Number(saved))
      await expect.poll(() => page.locator('[data-stage]').evaluate((el) => el.getBoundingClientRect().width)).toBe(width)
      if (wideZoom) {
        await page.locator('[data-canvas-view-trigger]').evaluate((el) => { el.style.minWidth = '44px' })
      }
      const { stage, nav, help, add, addTops, nomi, more, workflow, intents, navCount, misses, minTarget } = await measure(page)
      const context = `${width}px / ${saved ? '已有流程' : '无流程'}${wideZoom ? ' / 宽缩放入口' : ''}`
      expect(intents, context).toEqual(expect.arrayContaining(['image', 'video', 'audio', 'text', 'clip', 'import-file']))
      expect(navCount, context).toBeGreaterThanOrEqual(7)
      expect([!!nomi, !!more, !!workflow], context).toEqual([true, true, saved])
      expect.soft(misses, context).toEqual([])
      expect.soft(minTarget, context).toBeGreaterThanOrEqual(28)
      // 先要三样都看得见：全藏掉时「互不相交」会自动成立。
      expect({ width, nav: !!nav, help: !!help, add: !!add }).toEqual({ width, nav: true, help: true, add: true })
      expect.soft(addTops, `${width}: 加东西那条折行了`).toHaveLength(1)
      expect.soft(Math.abs(nav!.bottom - add!.bottom), `${width}: 两组不在同一排`).toBeLessThanOrEqual(1)
      expect.soft(Math.abs(help!.bottom - add!.bottom), `${width}: 帮助不在同一排`).toBeLessThanOrEqual(1)
      expect.soft(help!.left - nav!.right, `${width}: 帮助压住导航`).toBeGreaterThanOrEqual(0)
      expect.soft(add!.left - help!.right, `${width}: 加东西压住帮助`).toBeGreaterThanOrEqual(0)
      // 纸人按自身实宽判断能否贴底。容得下时必须贴底，否则只允许让到工具条上方。
      expect.soft(stage.right - add!.right, `${width}: 加东西伸进右下角`).toBeGreaterThanOrEqual(52)
      const fits = stage.right - 12 - (nomi!.right - nomi!.left) >= add!.right + 8
      expect.soft(stage.right - nomi!.right, context).toBeCloseTo(12, 0)
      expect.soft(nomi!.top, context).toBeGreaterThanOrEqual(stage.top)
      expect.soft(nomi!.bottom, context).toBeCloseTo(fits ? stage.bottom : add!.top - 8, 0)
      if (fits) expect.soft(nomi!.left, context).toBeGreaterThanOrEqual(add!.right + 8)
      else expect.soft(nomi!.bottom, context).toBeLessThanOrEqual(add!.top - 8)
      if (workflow) {
        expect.soft(workflow.right, context).toBeLessThanOrEqual(more!.left)
        expect.soft(workflow.right, context).toBeLessThanOrEqual(add!.right)
        expect.soft(workflow.right <= nomi!.left || workflow.top >= nomi!.bottom, context).toBe(true)
        expect.soft(workflow.top, context).toBeGreaterThanOrEqual(add!.top)
        expect.soft(workflow.bottom, context).toBeLessThanOrEqual(add!.bottom)
      }
      if (width === 644 && saved) {
        // 先验命中，再用原生选择器切换流程，避免自动滚动掩盖遮挡。
        const kinds = () => page.evaluate(() => (window as unknown as { __kinds: () => string[] }).__kinds())
        await menu.selectOption({ label: '分镜说明' })
        expect(await kinds()).toEqual(['image', 'text'])
        expect(await menu.inputValue()).toBe('')
        await menu.selectOption({ label: '分镜图片' })
        expect(await kinds()).toEqual(['image', 'text', 'image'])
        expect(await menu.inputValue()).toBe('')
      }
    }
    // 样片被拒时，提示会在同一张卡下面展开。底栏要让出文字及其点击范围，取消选择后恢复。
    await page.evaluate('window.__setStage(700, false); window.__selectSample(true)')
    const sample = page.locator('[data-sample-row]')
    await expect.poll(() => sample.evaluate(row => {
      const box = row.getBoundingClientRect()
      const covered = [...document.querySelectorAll('[data-canvas-bottom-row] button')].filter(button => {
        const rect = button.getBoundingClientRect()
        const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2
        return x > box.left && x < box.right && y > box.top && y < box.bottom
      })
      return covered.length === 0 ? ['no overlap'] : covered.filter(button => {
        const r = button.getBoundingClientRect()
        return !row.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
      }).map(button => button.getAttribute('aria-label'))
    })).toEqual([])
    // 样片从缩放组中间穿过时，不能只剩左半截或留下隐藏的键盘焦点。
    const navigation = page.locator('[data-board="u2.canvas.view-nav"]')
    await expect.poll(() => navigation.evaluate(el => getComputedStyle(el).visibility)).toBe('hidden')
    await sample.evaluate(el => { el.style.height = '1px' })
    await expect.poll(async () => (await measure(page)).misses).toEqual([])
    await sample.evaluate(el => { el.style.height = '98px' })
    await expect.poll(() => navigation.evaluate(el => getComputedStyle(el).visibility)).toBe('hidden')
    await page.evaluate('window.__selectSample(false)')
    await expect.poll(async () => (await measure(page)).misses).toEqual([])
    // 空画布工具条高 54px（比常态 40px 多 14px）：900–1100px 窗口（舞台 832/932/1032）里折行后的纸人必须让到空工具条上沿再留 8px。
    let emptyWrapped = false
    for (const width of [832, 932, 1032]) {
      await page.evaluate((w) => {
        (window as unknown as { __setStage: (n: number, saved: boolean, empty: boolean, pending: number) => void }).__setStage(w, false, true, 2)
      }, width)
      await page.locator('.generation-canvas-v2-toolbar[data-empty-canvas-tasks]').waitFor()
      await expect.poll(() => page.locator('[data-stage]').evaluate((el) => el.getBoundingClientRect().width)).toBe(width)
      const { stage, add, nomi, misses } = await measure(page, true)
      const context = `${width}px / 空画布待确认`
      expect(Boolean(add && nomi), context).toBe(true)
      expect.soft(misses, context).toEqual([])
      expect.soft(add!.bottom - add!.top, context).toBeGreaterThanOrEqual(52)
      const fits = stage.right - 12 - (nomi!.right - nomi!.left) >= add!.right + 8
      if (!fits) emptyWrapped = true
      expect.soft(nomi!.bottom, context).toBeCloseTo(fits ? stage.bottom : add!.top - 8, 0)
      if (fits) expect.soft(nomi!.left, context).toBeGreaterThanOrEqual(add!.right + 8)
      else expect.soft(nomi!.bottom, context).toBeLessThanOrEqual(add!.top - 8)
    }
    expect(emptyWrapped, '900–1100px 窄窗空画布带待确认提示时应至少命中一次折行清障').toBe(true)
  } finally {
    await browser.close()
  }
}, 90_000)
