import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { bundleProduct, openProductPage } from '../../../../design/productPage.testkit'

// 手敲的数怎么离开都算数：真输入框放进真参数面板和真浮层，敲完直接按旁边的「生成」。
// 两个容器都在外面 pointerdown 那一刻卸掉输入框，来不及 blur。
const HOST = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { AnchoredPopover } from './src/design'
import { buildNomiTheme } from './src/theme/nomiTheme'
import i18n from './src/i18n'
import { ParameterControlBody } from './src/workbench/generationCanvas/nodes/controls/ParameterControlBody'
import { InlineParameterPanelSurface } from './src/workbench/generationCanvas/nodes/InlineParameterBarParts'
import { useParameterPanelPlacement } from './src/workbench/generationCanvas/nodes/parameterPanelPlacement'

const control = { key: 'duration', label: 'Duration', type: 'number', min: 4, max: 15, step: window.step ?? 1, defaultValue: 5, binding: 'parameter', options: [], presets: window.presets }
let meta = { duration: window.stored ?? '5' }
const listeners = new Set()
window.writes = []
window.sent = []
const write = (_, value) => { meta = { ...meta, duration: value }; window.writes.push(String(value)); listeners.forEach(listener => listener()) }
const useMeta = () => React.useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener) }, () => meta)
const wiring = (value) => ({ meta: value, onCatalogControlChange: write, onParameterControlChange: write })

function Panel({ value }) {
  const { panelOpen, panelInit, triggerRef, panelRef, openPanel } = useParameterPanelPlacement()
  return <>
    <button ref={triggerRef} onClick={openPanel}>open</button>
    {panelOpen && <InlineParameterPanelSurface panelRef={panelRef} panelInit={panelInit} panelControls={[control]}
      controlWiring={wiring(value)} hasProvider={false} providerValue="" providerOptions={[]} onProviderPick={() => {}} />}
  </>
}
function Popover({ value }) {
  const [open, setOpen] = React.useState(false)
  const anchor = React.useRef(null)
  return <>
    <button ref={anchor} onClick={() => setOpen(true)}>open</button>
    {open && <AnchoredPopover anchorRef={anchor} side="top" onClose={() => setOpen(false)}>
      <div style={{ width: 260, background: '#fff' }}><ParameterControlBody control={control} {...wiring(value)} /></div>
    </AnchoredPopover>}
  </>
}
function Host() {
  const value = useMeta()
  const Container = window.container === 'panel' ? Panel : Popover
  return <MantineProvider theme={buildNomiTheme()}>
    <div style={{ position: 'fixed', left: 40, top: 500, display: 'flex', gap: 400 }}>
      <Container value={value} />
      <button onClick={() => window.sent.push(String(meta.duration))}>generate</button>
    </div>
  </MantineProvider>
}
i18n.changeLanguage('en').then(() => createRoot(document.getElementById('root')).render(<Host />))
`

type Seen = Window & { writes: string[]; sent: string[] }
const seen = (page: Page) => page.evaluate(() => ({ writes: (window as unknown as Seen).writes, sent: (window as unknown as Seen).sent }))

it.each(['panel', 'popover'])('%s: a typed number counts however it is left, Escape drops it', async (container) => {
  const script = await bundleProduct(HOST)
  const browser = await chromium.launch()
  try {
    const run = async (typed: string, leave: (page: Page) => Promise<void>) => {
      const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
      // 面板靠样式表定位；这里不编整套样式，只给它定位那一条。
      await openProductPage(page, { styles: ['[data-agent-parameter-panel]{position:fixed;background:#fff}'], scripts: [`window.container = '${container}'`, script] })
      await page.getByRole('button', { name: 'open' }).click()
      const input = page.getByRole('textbox', { name: 'Duration' })
      await input.click()
      await input.fill(typed)
      await leave(page)
      await page.getByRole('button', { name: 'generate' }).click()
      const result = await seen(page)
      await page.close()
      return result
    }
    const nothing = async () => {}
    expect(await run('12', nothing), 'straight to Generate').toEqual({ writes: ['12'], sent: ['12'] })
    expect(await run('12', page => page.keyboard.press('Enter')), 'Enter').toEqual({ writes: ['12'], sent: ['12'] })
    expect(await run('99', nothing), 'above the range').toEqual({ writes: ['15'], sent: ['15'] })
    expect(await run('1', nothing), 'below the range').toEqual({ writes: ['4'], sent: ['4'] })
    expect(await run('12', page => page.keyboard.press('Escape')), 'Escape').toEqual({ writes: [], sent: ['5'] })

    // 存着一个不在格子上的数：照样显示真数，看一眼、点进去再走开都不改它。
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
    await openProductPage(page, { styles: ['[data-agent-parameter-panel]{position:fixed;background:#fff}'], scripts: [`window.container = '${container}'; window.stored = '5.55'; window.step = 0.1`, script] })
    await page.getByRole('button', { name: 'open' }).click()
    const input = page.getByRole('textbox', { name: 'Duration' })
    expect(await input.inputValue()).toBe('5.55')
    await input.click()
    await page.getByRole('button', { name: 'generate' }).click()
    expect(await seen(page)).toEqual({ writes: [], sent: ['5.55'] })
  } finally {
    await browser.close()
  }
}, 120_000)

it.each(['panel', 'popover'])('%s: the custom cell beside the presets keeps a typed number the same way', async (container) => {
  const script = await bundleProduct(HOST)
  const browser = await chromium.launch()
  try {
    const run = async (typed: string, leave: (page: Page) => Promise<void>) => {
      const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
      await openProductPage(page, { styles: ['[data-agent-parameter-panel]{position:fixed;background:#fff}'], scripts: [`window.container = '${container}'; window.stored = '7'; window.presets = [{ value: 5, label: '5' }]`, script] })
      await page.getByRole('button', { name: 'open' }).click()
      const input = page.getByRole('spinbutton', { name: 'Duration' })
      await input.click()
      await input.fill(typed)
      await leave(page)
      await page.getByRole('button', { name: 'generate' }).click()
      const result = await seen(page)
      await page.close()
      return result
    }
    const nothing = async () => {}
    expect(await run('12', nothing), 'straight to Generate').toEqual({ writes: ['12'], sent: ['12'] })
    expect(await run('12', page => page.keyboard.press('Enter')), 'Enter').toEqual({ writes: ['12'], sent: ['12'] })
    expect(await run('99', nothing), 'above the range').toEqual({ writes: ['15'], sent: ['15'] })
    expect(await run('12', page => page.keyboard.press('Escape')), 'Escape').toEqual({ writes: [], sent: ['7'] })
  } finally {
    await browser.close()
  }
}, 120_000)
