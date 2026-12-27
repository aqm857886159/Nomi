// 生成框底栏上每颗钮都点得动，其中只有一颗会花钱；同一件事只画一遍。
// 宽窄时谁缩、缩了放不放得回，由 composer-bar-fit-goals 判；这里只逐颗点。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { openDesignLabScreen } from './uiDriverLab.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const out = walkEvidenceDir()
const surface = {}, results = [], errors = []
const settle = p => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))))
const read = p => p.evaluate(() => {
  const root = document.querySelector('[data-yield-history]')
  const footer = root.querySelector('[data-node-composer-footer]')
  const bar = footer.querySelector('[data-bar-segment="model-params"] > *')
  const selects = [...bar.querySelectorAll('button[aria-haspopup="listbox"]')]
  const model = selects[0], mode = selects[1]
  const summary = footer.querySelector('[data-parameter-summary]')
  const send = footer.querySelector('[data-bar-segment="generate"]')
  const visible = el => {
    const b = el.getBoundingClientRect()
    return b.width > 0 && b.height > 0 && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none'
  }
  const count = selector => {
    const all = [...root.querySelectorAll(selector)]
    return { all: all.length, visible: all.filter(visible).length }
  }
  const counts = {
    model: count(`[aria-label="${CSS.escape(model?.getAttribute('aria-label') || '')}"]`),
    storyboard: count('[data-storyboard-generate-state]'),
    summary: count('[data-parameter-summary]'),
  }
  return {
    width: footer.getBoundingClientRect().width,
    model: model?.textContent.trim() || '',
    mode: mode?.textContent.trim() || '', summary: summary?.textContent.trim() || '', full: summary?.title || '',
    send: send?.textContent.trim() || '',
    counts, dropdowns: document.querySelectorAll('[data-nomi-select-dropdown]').length,
    selects: [...document.querySelectorAll('button[aria-haspopup="listbox"]')].filter(visible).length,
  }
})
async function check(goal, label, fn) {
  try { const detail = await fn(); results.push({ goal, label, passed: true, detail }); console.log('PASS', goal, label) }
  catch (error) {
    results.push({ goal, label, passed: false, error: String(error) })
    console.error('FAIL', goal, label, String(error))
    await surface.lab.page.screenshot({ path: path.join(out, `${goal}-${label}.png`) })
  }
}
try {
  await openDesignLabScreen(surface, { screen: 'node-composer-bar', state: 'cp-matrix', viewport: { width: 1900, height: 1100 } })
  const p = surface.lab.page
  p.on('pageerror', e => errors.push(String(e)))
  await p.context().addInitScript(() => performance.setResourceTimingBufferSize(20000))
  await p.context().addInitScript(() => { window.__g4GenerationCalls = 0 })
  // 截住生成边界，不改按钮；原生按钮复用同一回调也必须计入。
  await p.context().route('**/*', async route => {
    const url = new URL(route.request().url())
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return route.abort('blockedbyclient')
    if (url.pathname.endsWith('/nodes/composerRun.ts')) {
      return route.fulfill({ contentType: 'application/javascript', body: 'export async function startGenerationFromComposer() { window.__g4GenerationCalls++ }' })
    }
    if (/\/(yieldHistoryLab|storyboardLayoutLabKit)\.tsx$/.test(url.pathname)) {
      const response = await route.fetch()
      const body = await response.text()
      const instrumented = body.replace(/\b(onGenerate(?:Anchor)?|onRegenerate(?:Anchor)?): NOOP\b/g, '$1: () => { window.__g4GenerationCalls++ }')
      assert.notEqual(instrumented, body, `generation fixture callbacks missing: ${url.pathname}`)
      return route.fulfill({ response, body: instrumented })
    }
    return route.continue()
  })
  await p.goto(surface.lab.url + '&yield-history=1')
  await p.waitForFunction(() => window.__yieldHistory)
  await p.evaluate(() => document.fonts.ready)
  const width = async value => { await p.evaluate(width => window.__yieldHistory.set({ width }), value); await settle(p); return read(p) }
  for (const host of ['canvas', 'list', 'shot', 'anchor']) for (const lang of ['en', 'zh-CN']) {
    await p.evaluate(async ({ host, lang }) => {
      const resource = performance.getEntriesByType('resource').map(r => r.name).find(u => /\/deps\/i18next\.js(\?|$)/.test(u))
      await (await import(resource)).default.changeLanguage(lang)
      window.__yieldHistory.set({ host, width: 1200, model: host === 'anchor' ? 'seedream-5-5' : 'seedance-2.5-apimart', mode: host === 'anchor' ? 't2i' : 't2v', duration: 5, resolution: host === 'anchor' ? '2K' : '720p', busy: false })
      window.__yieldHistory.remount()
    }, { host, lang })
    await settle(p)
    const label = `${host}-${lang}`
    await check('G4', label, async () => {
      const f = await width(650)
      const controls = p.locator('[data-yield-history] [data-node-composer-footer]').locator('button, [role="button"], a[href], input:not([type="hidden"])').filter({ visible: true })
      await controls.first().waitFor({ state: 'visible' })
      const controlCount = await controls.count()
      const clicks = []
      await p.screenshot({ path: path.join(out, `G4-${label}-before.png`) })
      for (let index = 0; index < controlCount; index++) {
        await p.evaluate(() => { window.__yieldHistory.remount(); window.__g4GenerationCalls = 0 })
        await settle(p)
        const control = controls.nth(index)
        const name = await control.evaluate(el => ({ tag: el.tagName, role: el.getAttribute('role'), label: el.getAttribute('aria-label'), text: el.textContent.trim() }))
        assert.ok(await control.isEnabled(), `unclickable control: ${JSON.stringify(name)}`)
        await control.click()
        await settle(p)
        const effect = await p.evaluate(() => ({
          generationCalls: window.__g4GenerationCalls,
          menus: [...document.querySelectorAll('[role="listbox"], [role="menu"]')].filter(el => el.getBoundingClientRect().height > 0).map(el => el.textContent.trim()),
          parameterPanels: document.querySelectorAll('[data-agent-parameter-panel]').length,
        }))
        clicks.push({ index, ...name, ...effect })
        await p.screenshot({ path: path.join(out, `G4-${label}-click-${index}.png`) })
        await p.keyboard.press('Escape')
        await settle(p)
      }
      fs.writeFileSync(path.join(out, `G4-${label}-clicks.json`), JSON.stringify(clicks, null, 2))
      const generators = clicks.filter(click => click.generationCalls > 0)
      assert.equal(generators.length, 1, `clicks triggering generation: ${JSON.stringify(clicks)}`)
      for (const [name, count] of Object.entries(f.counts)) {
        const expected = name === 'storyboard' && ['canvas', 'list'].includes(host) ? 0 : 1
        assert.equal(count.all, expected, `${name}: ${JSON.stringify(f)}`)
        assert.equal(count.visible, expected, `${name} visible: ${JSON.stringify(f)}`)
      }
      assert.equal(f.dropdowns, f.selects, `document dropdowns vs drawn selects: ${JSON.stringify(f)}`)
      return { ...f, clicks }
    })
  }
} finally {
  await surface.lab?.close()
  fs.writeFileSync(path.join(out, 'goals-report.json'), JSON.stringify({ results, errors }, null, 2))
}
assert.equal(errors.length, 0, JSON.stringify(errors))
assert.equal(results.filter(r => !r.passed).length, 0, 'goal failures (see goals-report.json)')
