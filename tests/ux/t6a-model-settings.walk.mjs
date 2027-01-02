// ModelSurfaces S1, S1b and D2-2. All provider calls are redirected to a loopback fixture.
import { currentPerfMachine } from '../../scripts/perf-scenarios-lib.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { armResponse, takeResponse } from '../perf/canvas-scale/responseTimer.mjs'
import { fileURLToPath } from 'node:url'
import { require as requireTs } from 'tsx/cjs/api'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { copyOldUserData } from '../world/oldUserData.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { expect, expectAbsent, proveProbe, screenshotSettled } from './_assert.mjs'
import { openModelSettings, openSettings, closeSettings } from './_shell.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { renderScorecard } from './experience/scorecard.mjs'
import { writeFakeApimartCatalog } from './_mcpL2Fixture.mjs'
import { initialPreferences } from './uiDriverOptions.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
// 命令行的 --out 是性能量具的结果文件（下面 perf.out），证据目录不读命令行；要刷新留档用 NOMI_WALK_OUT。
const output = walkEvidenceDir({ argv: [], configured: process.env.NOMI_WALK_OUT })
const board = path.join(root, 'docs/design/boards/2026-11-07-model-surfaces/preview')
const m1EnBoardHtml = fs.readFileSync(path.join(root, 'docs/design/boards/2026-11-07-model-surfaces/source/M1-en.dc.html'), 'utf8')
const oldFixture = path.join(root, 'tests/fixtures/old-user-data/catalogs/v0.24.1-wizard')
const { values: perf } = parseArgs({ options: { runs: { type: 'string' }, out: { type: 'string' } } })
const requests = []
let offline = false
const comparisons = []
const attempts = []
const measurements = []
const probes = {}
let nameChecks = 0
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  requests.push([req.method, url.pathname])
  let body
  if (url.pathname === '/v1/user/balance' && !offline) body = { remain_credits: 52.3 }
  if (url.pathname === '/v1/balance') body = { unlimited_quota: true, remain_credits: -1 }
  res.writeHead(body ? 200 : 503, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body ?? {}))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = 'http://127.0.0.1:' + server.address().port
const { buildWorld } = requireTs('../world/index.ts', import.meta.url)

// 期望字号 = 字号令牌类名的计算值（页面里放一个探针量出来），断言走 Playwright 的 toHaveCSS；每个匹配到的元素都量，匹配不到算失败。
async function expectFontSizes(win, rows) {
  for (const [locator, tokenClass, label] of rows) {
    const px = await win.evaluate(cls => {
      const probe = document.createElement('span')
      probe.className = cls
      document.body.appendChild(probe)
      const size = getComputedStyle(probe).fontSize
      probe.remove()
      return size
    }, tokenClass)
    const count = await locator.count()
    assert(count > 0, 'no element measured for ' + label)
    for (let i = 0; i < count; i++) await expect(locator.nth(i), label + ' · ' + tokenClass).toHaveCSS('font-size', px)
  }
}

// #1704 measured the outer boxes, so include the border and the full cell dividers.
async function checkConnectedHome(home, { locale, labelFor }) {
  const account = home.locator('[data-model-account]')
  const assisted = home.locator('[data-model-home-assisted-onboarding]')
  const ways = home.locator('[data-model-home-action="other-ways"]')
  const header = home.locator(':scope > header')
  await expect(header).toHaveCSS('height', '56px')
  await expect(account).toHaveCSS('border-radius', '10px')
  const refresh = account.getByRole('button', { name: labelFor('refresh') })
  await refresh.hover()
  await expect(refresh).toHaveCSS('border-radius', '7px')
  await expect(account.locator('header strong')).toHaveCSS('font-weight', '600')
  await expect(account.locator('header strong + span')).toHaveCSS('height', '20px')
  const storage = account.locator('[data-model-key-storage]')
  await expect(storage).toHaveCSS('font-family', /monospace/i)
  const ink60 = await storage.evaluate(el => {
    const probe = document.createElement('span')
    probe.className = 'text-nomi-ink-60'
    el.after(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  })
  await expect(storage).toHaveCSS('color', ink60)
  if (locale === 'en') {
    const englishAssistedTitle = uiText('en', 'onboardingProviders.assistedOnboarding.title')
    assert(m1EnBoardHtml.includes(`<span class="bs w6">${englishAssistedTitle}</span>`), 'M1-en board matches assisted onboarding title')
    await expect(assisted.locator('[data-model-entry-title]')).toHaveText(englishAssistedTitle)
    await expect(header.locator('p')).toHaveText(/^APIMart connected · Image \d+ · Video \d+ · Audio \d+ · Text \d+$/)
  }
  const entryProof = await proveProbe(assisted.locator('summary'), 'The assisted entry is mounted')
  await expectAbsent(home.locator('[data-first-seen]'), { provenBy: entryProof, message: 'Opening Models has no first-visit highlight' })
  await expect(ways).toBeVisible()
  // Settings Option C (PR #1846) compact account card: balance row + 2-column summary grid inside a 1px bordered card.
  const balanceRow = account.locator('[data-model-account-balance-row]')
  const grid = account.locator('[data-model-account-summary-grid]')
  const bounds = await account.boundingBox()
  const balanceBox = await balanceRow.boundingBox()
  const stats = await grid.boundingBox()
  const border = await account.evaluate(el => parseFloat(getComputedStyle(el).borderLeftWidth))
  const bottom = box => box.y + box.height
  assert.deepEqual(
    [Math.round(balanceBox.x - bounds.x), Math.round(bounds.width - balanceBox.width)],
    [border, border * 2],
    'balance row spans full inner width of card',
  )
  assert.deepEqual(
    [Math.round(stats.x - bounds.x), Math.round(bounds.width - stats.width), Math.round(bottom(bounds) - bottom(stats))],
    [border, border * 2, border],
    'summary grid meets both inner sides and bottom of card',
  )
  const searchBox = await home.locator('[data-board="settings.search"]').boundingBox()
  const group = await home.locator('h3').first().boundingBox()
  assert(searchBox && searchBox.y > bottom(bounds) && group.y > bottom(searchBox), 'persistent search bar sits cleanly between account card and next group heading')
  await expect(balanceRow).toHaveCSS('padding', '12px')
  await expect(balanceRow.locator('strong')).toHaveCSS('font-variant-numeric', 'tabular-nums')
  await expect(grid).toHaveCSS('border-top-width', '1px')
  await expect(grid).toHaveCSS('padding', '12px')
  const cells = grid.locator(':scope > div')
  await expect(cells).toHaveCount(2)
  for (let i = 0; i < 2; i++) {
    await expect(cells.nth(i).locator('strong')).toHaveCSS('font-variant-numeric', 'tabular-nums')
  }
  const usage = grid.getByRole('button', { name: labelFor('usageTitle') })
  const runs = grid.getByText(labelFor('runs', { count: 41 }), { exact: true })
  await expect(runs).toBeVisible()
  const count = await runs.boundingBox()
  const usageBox = await usage.boundingBox()
  if (Math.abs(usageBox.y - count.y) < count.height) {
    assert.equal(Math.round(usageBox.x - (count.x + count.width)), 8, 'run count to usage link')
  }
  const topup = balanceRow.getByRole('link')
  await expect(topup).toHaveCSS('font-weight', '500')
  await expect(usage).toHaveCSS('font-weight', '600')
  for (const link of [topup, usage]) {
    await expect(link.locator('svg')).toHaveCSS('width', '13px')
    await expect(link.locator('svg')).toHaveCSS('height', '13px')
  }
}

async function shot(win, name) {
  const file = path.join(output, name + '.png')
  await screenshotSettled(win, { path: file })
  const pair = [path.join(board, name + '.png'), file].map(f => fs.readFileSync(f).toString('base64'))
  const png = await win.evaluate(async images => {
    const [left, right] = await Promise.all(images.map(async base64 => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + base64
      await img.decode()
      return img
    }))
    const height = 800
    const widths = [left, right].map(im => Math.round(im.width * height / im.height))
    const canvas = document.createElement('canvas')
    canvas.width = widths[0] + widths[1]
    canvas.height = height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(left, 0, 0, widths[0], height)
    ctx.drawImage(right, widths[0], 0, widths[1], height)
    return canvas.toDataURL().split(',')[1]
  }, pair)
  fs.writeFileSync(path.join(output, 'board-vs-impl-' + name + '.png'), Buffer.from(png, 'base64'))
  comparisons.push(name)
}

async function checkNames(win) {
  const violations = await win.locator('[data-settings-content]').evaluate(el => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const failures = []
    while (walker.nextNode()) {
      const text = walker.currentNode
      const parent = text.parentElement
      if (!parent?.checkVisibility()) continue
      for (const match of text.textContent.matchAll(/「[^」]+」|“[^”]+”/gu)) {
        const range = document.createRange()
        range.setStart(text, match.index)
        range.setEnd(text, match.index + match[0].length)
        const rects = [...range.getClientRects()].filter(r => r.height > 0)
        if (rects.length && (new Set(rects.map(r => r.top)).size > 1 || parent.tagName !== 'SPAN'
            || getComputedStyle(parent).whiteSpace !== 'nowrap' || getComputedStyle(parent).display !== 'inline')) failures.push(match[0])
      }
    }
    return failures
  })
  assert.deepEqual(violations, [], 'board:ModelSurfaces/text.quoted-name-no-split')
  nameChecks++
}

function seedUsage(settingsDir) {
  const [project] = JSON.parse(fs.readFileSync(path.join(settingsDir, 'recent-workspaces.json')))
  const events = []
  const now = Date.now()
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  for (let i = 0; i < 42; i++) {
    const day = i === 41 ? 15 : 1
    const amount = day === 15 ? 10.8 : i === 0 ? 5.6 : 0.35
    // The first receipt lands today (between local midnight and now); the rest are a day or more old.
    const ts = new Date(i === 0 ? midnight + (now - midnight) / 2 : now - day * 86400000).toISOString()
    for (const [type, facts] of [
      ['vendor.call.requested', { recipe: { vendorKey: 'apimart', modelKey: 'gpt-image-2' } }],
      ['vendor.call.completed', { status: 'succeeded', cost: { amount, unit: 'credits', provider: 'apimart' } }],
    ]) events.push({ v: 1, seq: events.length + 1, id: 'receipt-' + events.length, ts, source: 'runtime', type, payload: { runId: 'run-' + i, ...facts } })
  }
  const dir = path.join(project.rootPath, '.nomi/events')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'log-0.jsonl'), events.map(e => JSON.stringify(e)).join('\n') + '\n')
}

async function scenario(kind, locale = 'zh-CN', theme = 'light', width = 1280) {
  const tempRoot = makeTempDir('nomi-model-settings-')
  const world = buildWorld({ rootDir: tempRoot, projects: [{ name: 'Studio' }] })
  const { settingsDir, userDataDir } = world
  const catalog = path.join(settingsDir, 'model-catalog.json')
  let legacyKeys
  if (kind === 'connected') {
    writeFakeApimartCatalog(settingsDir, userDataDir)
    seedUsage(settingsDir)
  } else if (kind === 'old' || kind === 'old-search') {
    const { apiKeysByVendor } = writeFakeApimartCatalog(settingsDir, userDataDir)
    copyOldUserData(oldFixture, settingsDir)
    const c = JSON.parse(fs.readFileSync(catalog))
    c.apiKeysByVendor.kie = { ...apiKeysByVendor.apimart, vendorKey: 'kie' }
    fs.writeFileSync(catalog, JSON.stringify(c))
    legacyKeys = c.apiKeysByVendor
    const original = c.models.find(m => m.modelKey === 'gpt-image-2')
    const relays = kind === 'old' ? ['Two', 'Three'] : ['Two', 'Three', 'Four']
    const vendors = relays.map(name => ({ key: 'relay-' + name.toLowerCase(), name: 'Relay ' + name, enabled: true, authType: 'none', baseUrlHint: origin }))
    buildWorld({ rootDir: tempRoot, projects: [], catalog: {
      vendors,
      models: vendors.map(v => ({ ...original, vendorKey: v.key, selectable: true })),
    } })
  } else if (kind === 'notice') {
    fs.writeFileSync(catalog, JSON.stringify({ version: 9999, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }))
  }
  const networkLog = path.join(tempRoot, 'network.jsonl')
  const { win, app, close } = await launchNomiApp({ name: 'model-settings', world, syntheticCredentialStorage: true,
    // This scenario exercises the application's forward-version reader. Preserve the intentionally newer fixture in launcher preparation.
    ...(kind === 'notice' ? { testedCatalogVersion: 9999 } : {}),
    initialLocalStorage: initialPreferences({ locale, theme }), viewportSize: { width, height: 800 },
    mainRequire: [path.join(root, 'scripts/walkthrough-network-guard.cjs')], env: {
      NOMI_TEST_NETWORK_GUARD: '1', NOMI_WALK_ALLOW_ORIGINS: '', NOMI_TEST_NETWORK_FIXTURE_ORIGINS: '',
      NOMI_WALK_NET_LOG: networkLog, NOMI_DISABLE_AUTO_UPDATE: '1', NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: origin,
      NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify([{ from: 'https://api.apimart.ai', to: origin }]),
    } })
  const initialRequests = requests.length
  try {
    const window = await app.browserWindow(win)
    await window.evaluate((w, size) => { w.setMinimumSize(0, 0); w.setContentSize(size, 800) }, width)
    await win.setViewportSize({ width, height: 800 })
    const dialog = await openModelSettings(win)
    const loc = selector => dialog.locator(selector)
    const back = () => loc('[data-model-settings-back]').first().click()
    const account = loc('[data-model-account]')
    const labelFor = (key, values) => uiTextWith(locale, 'settings.modelsHome.' + key, values)
    const zh = locale === 'zh-CN'
    if (perf.out) {
      const noisy = os.loadavg()[1] >= os.availableParallelism()
      const samples = []
      const runs = Number(perf.runs)
      assert(Number.isInteger(runs) && runs > 0)
      for (let i = 0; i < runs; i++) {
        await expect(account).toContainText(labelFor('runs', { count: 41 }))
        await armResponse(win, { predicate: 'modelUsageReady' })
        await account.getByRole('button', { name: labelFor('usageTitle') }).click()
        samples.push((await takeResponse(win)).ms)
        await back()
      }
      fs.writeFileSync(perf.out, JSON.stringify({ machine: currentPerfMachine(), runs, noisy: noisy || os.loadavg()[1] >= os.availableParallelism(), metrics: { response: samples } }) + '\n')
      return
    }
    if (kind === 'fresh') {
      const entry = loc('[data-model-home-available="apimart"]')
      await expect(entry, 'board:ModelSurfaces/settings.connect-entry').toBeVisible()
      await expectAbsent(loc('[data-model-home-connection]'), { provenBy: probes.legacy, message: 'Fresh setup has no previous connections' })
      await expectAbsent(account, { provenBy: probes.account, message: 'Fresh setup has no connected account' })
      await expect(loc('[data-model-home-available]')).toHaveCount(2)
      await expect(loc('[data-model-home-available="metaso"]')).toBeVisible()
      const entryText = await proveProbe(entry.getByText(labelFor('connect'), { exact: true }), 'The APIMart setup card has its connect label')
      await expectAbsent(dialog.getByText('推荐', { exact: true }), { provenBy: entryText, message: 'board:ModelSurfaces/settings.drop.recommend-badge' })
      await expectAbsent(loc('[data-model-status]'), { provenBy: probes.legacyStatus, message: 'board:ModelSurfaces/settings.drop.fold-status' })
      const assisted = loc('[data-model-home-assisted-onboarding]')
      await expect(assisted.locator('summary'), 'board:ModelSurfaces/settings.ai-onboard-row').toBeVisible()
      await assisted.locator('summary').click()
      await expect(assisted.getByText(uiText(locale, 'onboardingProviders.assistedOnboarding.copy'), { exact: true })).toBeVisible()
      // 展开态里状态行与「复制指引」之间必须有间距，且和分段控件到状态行的节奏一致（<details> 里外层 gap 不作用于展开内容，曾为 0）。
      const rhythm = await assisted.evaluate(el => {
        const body = el.querySelector('[data-assisted-onboarding-body]')
        const kids = [...body.children]
        const copy = el.querySelector('[data-assisted-onboarding-copy]')
        const at = kids.indexOf(copy)
        const gap = (x, y) => y.getBoundingClientRect().top - x.getBoundingClientRect().bottom
        return { statusToCopy: gap(kids[at - 1], copy), segmentedToStatus: gap(kids[at - 2], kids[at - 1]), count: at }
      })
      assert.equal(rhythm.count, 2, 'segmented control and status line precede the copy button')
      assert(rhythm.statusToCopy > 0, 'status line and copy button must not touch: ' + rhythm.statusToCopy)
      assert.equal(rhythm.statusToCopy, rhythm.segmentedToStatus, 'status-to-copy gap follows the card rhythm')
      // 板上卡内块间距是 .g12（12px）；展开态板上没画，取同卡间距令牌 3（探针 w-3 的计算宽度），不写字面 px。
      const space3 = await win.evaluate(() => {
        const probe = document.createElement('span')
        probe.className = 'block w-3'
        document.body.appendChild(probe)
        const width = probe.getBoundingClientRect().width
        probe.remove()
        return width
      })
      assert.equal(rhythm.statusToCopy, space3, 'status-to-copy gap equals the board g12 spacing token')
      await assisted.locator('summary').click()
      await loc('[data-model-home-action="other-ways"]').click()
      await checkNames(win)
      await expect(loc('[data-local-connection="local-speech"]'), 'board:ModelSurfaces/settings.other-ways.local').toBeVisible()
      await expect(loc('[data-local-connection="local-text"]')).toBeVisible()
      await expect(loc('[data-local-connection^="comfyui"]').first()).toBeVisible()
      await expect(loc('[data-model-home-direct-script]'), 'board:ModelSurfaces/settings.other-ways.misc').toBeVisible()
      await loc('[data-model-home-action="tikhub"]').click()
      await expect(loc('[data-settings-section="tikhub-connector"]')).toBeVisible()
      await back()
      await expect(loc('[data-catalog-package-action="export"]')).toBeVisible()
      await loc('[data-model-home-action="custom-api"]').click()
      await expect(loc('[data-model-settings-page="add"]'), 'board:ModelSurfaces/settings.other-ways.relay').toBeVisible()
      await closeSettings(win)
      await openModelSettings(win)
      await expect(entry.getByText(labelFor('connect'), { exact: true })).toBeVisible()
      await entry.click()
      await expect(win.locator('[data-apimart-right]')).toBeVisible()
    } else if (kind === 'notice') {
      await expect(loc('[data-catalog-notice="read-only-newer"]'), 'board:ModelSurfaces/settings.notices').toBeVisible()
    } else if (kind === 'old' || kind === 'old-search') {
      const row = loc('[data-model-home-connection="local-39017"]')
      await expect(loc('[data-settings-section="custom"]')).toContainText('Relay One')
      await expect(row.locator('[data-model-status]')).toBeVisible()
      probes.legacy = await proveProbe(row, 'The migrated profile lists Relay One')
      probes.legacyStatus = await proveProbe(row.locator('[data-model-status]'), 'Relay One has a connection status')
      await expect(row).not.toContainText(labelFor('maintenance'))
      const legacy = loc('[data-settings-section="legacyBuiltin"]')
      await expect(legacy.locator('[data-model-home-connection="kie"]'), 'board:ModelSurfaces/settings.legacy-group').toContainText(labelFor('kie'))
      await expect(legacy).toContainText(labelFor('connections', { count: 1 }))
      const homeSection = await proveProbe(loc('[data-model-home-connected]'), 'The migrated model settings home renders its previous connections section')
      await expectAbsent(loc('[data-model-home-task-strip]'), { provenBy: homeSection, message: 'board:ModelSurfaces/settings.adapter-tasks' })
      const count = kind === 'old' ? 4 : 5
      await expect(loc('[data-settings-section="custom"]')).toContainText(labelFor('connections', { count: count - 1 }))
      await expect(loc('[data-model-home-connection]')).toHaveCount(count)
      const search = dialog.getByRole('searchbox')
      await expect(search, 'board:SettingsRedesign/settings.models.account-replace-key-and-search').toBeVisible()
      probes.search = await proveProbe(search, 'Connected profiles show the persistent search box')
      if (kind === 'old') {
        await shot(win, 'M1-old-user')
      } else {
        await search.fill('Relay One')
        await expect(loc('[data-model-home-connection]')).toHaveCount(1)
        await search.fill('')
        await expect(loc('[data-model-home-connection]')).toHaveCount(5)
      }
      await checkNames(win)
      const notice = loc('[data-legacy-notice]')
      const noticeProof = await proveProbe(notice, 'The migration notice is shown before dismissal')
      await notice.getByRole('button').click()
      await closeSettings(win)
      await openModelSettings(win)
      await expect(row).toBeVisible()
      await expectAbsent(notice, { provenBy: noticeProof, message: 'board:ModelSurfaces/settings.legacy-banner' })
      assert.deepEqual(JSON.parse(fs.readFileSync(catalog)).apiKeysByVendor, legacyKeys)
      await openSettings(win, { tab: 'ai' })
      await expect(loc('[data-vendor-preference-order]'), 'board:ModelSurfaces/policy.vendor-order').toBeVisible()
      probes.vendorOrder = await proveProbe(loc('[data-vendor-preference-order]'), 'The migrated multi-provider profile shows vendor ordering')
      await openModelSettings(win)
      await loc('[data-model-home-available="apimart"]').getByText(labelFor('connect'), { exact: true }).click()
      await expect(win.locator('[data-apimart-right]')).toBeVisible()
    } else {
      await expect(account, 'board:ModelSurfaces/settings.account-card').toContainText(labelFor('credits', { amount: 52.3 }))
      probes.account = await proveProbe(account, 'The connected profile shows the APIMart account card')
      await expect(account).toContainText(labelFor('unlimited'))
      // 这一屏所有带文字的元素量一遍字号（板：.cap 12 / .bs 13 / .b 14 / .sec-h 13，大数字板 18 → title 16，页头标题板 15 → body 14，
      // 见 D-1126-1665-type-scale）。期望值是字号令牌的计算值（探针），不写字面 px。
      await expectFontSizes(win, [
        [loc('[data-model-settings-page="home"] > header h2'), 'text-body', 'page title'],
        [loc('[data-model-settings-page="home"] > header p'), 'text-caption', 'page subtitle'],
        [account.locator('header strong'), 'text-body', 'card name'],
        [account.locator('[data-model-key-storage]'), 'text-caption', 'key line'],
        [account.locator('[data-model-account-balance-row] > div:first-child > div:first-child'), 'text-body-sm', 'balance label'],
        [account.locator('[data-model-account-balance-row] strong'), 'text-body', 'balance value'],
        [account.locator('[data-model-account-summary-grid] p'), 'text-caption', 'summary rows'],
        [account.locator('[data-model-account-summary-grid] strong'), 'text-caption', 'summary values'],
        [loc('[data-model-settings-page="home"] h3').first(), 'text-caption', 'section heading'],
        [loc('[data-model-home-assisted-onboarding] [data-model-entry-title]'), 'text-body-sm', 'AI row title'],
        [loc('[data-model-home-assisted-onboarding] [data-model-entry-hint]'), 'text-caption', 'AI row subtitle'],
      ])
      await checkConnectedHome(loc('[data-model-settings-page="home"]'), { locale, width, labelFor })
      // Option S-A v2 Tier C: ordinary rows have zero decorative left icon boxes (at most 1 trailing chevron SVG).
      const tierCheck = await win.evaluate(() => {
        const assistedTrigger = document.querySelector('[data-model-home-assisted-onboarding] button')
        const ways = document.querySelector('[data-model-home-action="other-ways"]')
        return {
          assistedSvgCount: assistedTrigger ? assistedTrigger.querySelectorAll('svg').length : -1,
          waysSvgCount: ways ? ways.querySelectorAll('svg').length : -1,
        }
      })
      assert(tierCheck.assistedSvgCount >= 0 && tierCheck.assistedSvgCount <= 1, `Tier C: assisted onboarding row has no decorative left icon box (svgs=${tierCheck.assistedSvgCount})`)
      assert(tierCheck.waysSvgCount >= 0 && tierCheck.waysSvgCount <= 1, `Tier C: other-ways row has no decorative left icon box (svgs=${tierCheck.waysSvgCount})`)
      await expect(account.getByRole('button', { name: labelFor('usageTitle') }), 'board: usage link label').toHaveText(new RegExp('^' + labelFor('usageTitle')))
      await expect(loc('[data-model-home-action="other-ways"]'), 'board: other ways row title').toContainText(labelFor('waysTitle'))
      await expect(account).toContainText(labelFor('credits', { amount: 19.6 }))
      await expect(account.getByRole('link')).toHaveAttribute('href', /^https:\/\/apimart\.ai\/billing\?aff=[^&]+$/)
      await expect(loc('[data-model-settings-page="home"] header').first(), 'board:ModelSurfaces/settings.header').toContainText(zh ? /图片 \d+/ : /Image \d+/)
      await expect(dialog.getByRole('searchbox'), 'Option S-A v2: persistent search box when >=1 connection exists').toBeVisible()
      const frame = loc('[data-settings-frame="fixed"]')
      const a = await frame.boundingBox()
      assert(a.height >= 480 && a.height <= 600, `fixed 800x600 frame height=${a.height}`)
      assert.equal(await frame.evaluate(el => el.scrollWidth <= el.clientWidth), true)
      const menu = account.getByRole('button', { name: labelFor('more') })
      await menu.click()
      await expect(win.getByRole('menuitem'), 'board:SettingsRedesign/settings.models.account-replace-key-and-search').toHaveCount(4)
      const menuProof = await proveProbe(win.getByRole('menuitem'), 'The open account menu shows its actions')
      if (zh && theme === 'dark') await shot(win, 'M1-dark')
      await win.keyboard.press('Escape')
      await expectAbsent(win.getByRole('menuitem'), { provenBy: menuProof, message: 'Escape closes the account menu' })
      // 主线 WorkbenchMenu 的约定：鼠标打开的菜单关闭后不强拉焦点（免出伪 focus-visible 框），键盘开关才回到触发器。两条都量。
      await expect(menu).not.toBeFocused()
      await account.getByRole('button', { name: labelFor('refresh') }).focus()
      await win.keyboard.press('Tab')
      await expect(menu, 'Tab reaches the account menu trigger').toBeFocused()
      await win.keyboard.press('Enter')
      await expect(win.getByRole('menuitem')).toHaveCount(4)
      await win.keyboard.press('Escape')
      await expectAbsent(win.getByRole('menuitem'), { provenBy: menuProof, message: 'Escape closes the keyboard-opened account menu' })
      await expect(menu, 'keyboard-opened menu returns focus to its trigger').toBeFocused()
      await win.evaluate(() => document.activeElement?.blur())
      await expect(menu).not.toBeFocused()
      await win.mouse.move(0, 0)
      await expect(account).toContainText(labelFor('runs', { count: 41 }))
      assert.equal(await account.locator('[data-model-account-summary-grid]').evaluate(grid => {
        const columns = [...grid.children]
        return columns.every((column) => {
          const button = column.querySelector('button')
          return column.scrollWidth <= column.clientWidth + 1
            && (!button || button.getBoundingClientRect().right <= column.getBoundingClientRect().right + 1)
        }) && grid.scrollWidth <= grid.clientWidth + 1
      }), true, 'Option C compact summary grid fits without overflow')
      if (theme !== 'dark') await shot(win, !zh ? 'M1-en' : width === 700 ? 'M1-narrow' : 'Main')
      await checkNames(win)
      await account.getByRole('button', { name: labelFor('usageTitle') }).click()
      // 点「用量与单价」真的进用量页：页面标记是 usage，且看得到「今天」页签（驱动里取错元素点到「重试」曾被误判成没反应）。
      await expect(loc('[data-model-settings-page="usage"]'), 'usage link opens the usage page').toBeVisible()
      await expect(loc('[data-model-settings-page="usage"]').getByText(labelFor('today'), { exact: true }), 'usage page shows the Today tab').toBeVisible()
      await expect(loc('[data-usage-model="gpt-image-2"]'), 'board:ModelSurfaces/settings.usage-page').toContainText('19.6')
      // Each row shows its own recorded rate, or the listing's reason for having none; never 0 and never a neighbour's rate.
      const price = key => loc('[data-unit-price="' + key + '"]')
      await expect(price('gpt-image-2.6-flare')).toContainText(labelFor('imageUnit', { amount: '0.35' }))
      await expect(price('gpt-image-2.6-flare')).toContainText(labelFor('specImageQuality'))
      await expect(price('gpt-image-2')).toContainText(labelFor('imageUnit', { amount: '0.09' }))
      // 参考档带一个约号，悬停能读到预扣依据。与完成回执的用量分开。
      const roughRate = price('gemini-nano-banana-2.1').locator('span[title]')
      await expect(roughRate).toHaveText(labelFor('imageUnit', { amount: '0.27' }))
      assert((await roughRate.getAttribute('title')).includes(uiText(locale, 'generationCommon.composer.sendCost.roughToken')))
      await expect(price('doubao-seedance-2.5')).toContainText(labelFor('videoUnit', { amount: '2.16' }))
      await expect(price('doubao-seedance-2.5')).toContainText(labelFor('specVideo'))
      assert.equal(requests.filter(([, pathname]) => pathname.startsWith('/api/pricing')).length, 0, 'the settings page never asks the network for prices')
      const rates = await loc('[data-unit-price] > span:last-child').allInnerTexts()
      assert.equal(rates.length, 4)
      assert.equal(new Set(rates).size, rates.length, 'every reference model shows a different rate or reason: ' + rates.join(' | '))
      await expect(loc('[data-usage-scope]')).toHaveText(labelFor('localScope'))
      if (zh && theme === 'light' && width !== 700) await shot(win, 'M1-usage')
      await checkNames(win)
      await dialog.getByRole('radio', { name: labelFor('today') }).click()
      await expect(loc('[data-usage-model="gpt-image-2"]')).toContainText(labelFor('runs', { count: 1 }))
      await expect(loc('[data-usage-model="gpt-image-2"]')).toContainText(labelFor('credits', { amount: 5.6 }))
      await dialog.getByRole('radio', { name: /30/ }).click()
      await expect(loc('[data-usage-model="gpt-image-2"]')).toContainText('30.4')
      await expect(loc('[data-usage-model="gpt-image-2"]')).toContainText(labelFor('runs', { count: 42 }))
      await back()
      await expect(account).toContainText(labelFor('week'))
      await expect(account.locator('[data-model-key-storage]'), 'board:ModelSurfaces/settings.account-card').toContainText(labelFor('keychain'))
      await openSettings(win, { tab: 'ai' })
      const b = await frame.boundingBox()
      // 2026-11-29 Option S-A v2 (board:SettingsRedesign/settings.fixed-frame): strict zero-jump invariant across all 6 tabs and subpages.
      assert(Math.abs(b.height - a.height) === 0 && Math.abs(b.width - a.width) === 0,
        `board:SettingsRedesign/settings.fixed-frame height/width must stay identical across tabs (models=${a.width}x${a.height}, ai=${b.width}x${b.height})`)
      measurements.push({ locale, theme, width, home: a.height, policy: b.height, top: a.y })
      await expect(loc('[data-settings-tab-id]'), 'board:ModelSurfaces/other-tabs.unchanged').toHaveCount(6)
      await expect(loc('[data-settings-section="default-generation-models"] [data-default-model-kind] button'), 'board:AutoModel/policy.default-image-row').toHaveCount(2)
      await expectAbsent(loc('[data-vendor-preference-order]'), { provenBy: probes.vendorOrder, message: 'A single vendor does not need priority ordering' })
      const boxOpen = loc('[data-model-box-open="true"]')
      await expect(boxOpen, 'board:SettingsRedesign/settings.ai.model-box-subpage').toBeVisible()
      await expect(loc('[data-settings-upload-guidance]'), 'board:ModelSurfaces/policy.upload').toBeVisible()
      const relay = loc('[data-settings-custom-relay]')
      await expect(relay, 'board:ModelSurfaces/policy.relay-advanced').not.toHaveAttribute('open', '')
      await checkNames(win)
      if (zh && theme === 'light' && width !== 700) {
        const video = loc('[data-settings-section="default-generation-models"] [data-default-model-kind="video"] button')
        await video.click()
        await win.getByRole('option').filter({ hasText: /Seedance 2\.5/ }).last().click()
        await win.evaluate(() => document.activeElement?.blur())
        await shot(win, 'M6-ai-policy')
        const defaults = loc('[data-settings-section="default-generation-models"] [data-default-model-kind="image"] button')
        await defaults.click()
        const option = win.getByRole('option').nth(1)
        const label = await option.locator('[data-nomi-select-option-label]').innerText()
        await option.click()
        await expect(defaults).toHaveText(label)
        const upload = loc('[data-settings-upload-guidance]').getByRole('switch', { name: uiText(locale, 'settings.ai.upload.anonymousPrompt') })
        await expect(upload).toBeChecked()
        await upload.press('Space')
        await expect(upload).not.toBeChecked()
        const savedHosting = () => win.evaluate(async () => (await window.nomiDesktop.settings.automationPolicy.get()).anonymousAssetHosting)
        await expect.poll(savedHosting).toBe('allow')
        for (const tab of ['general', 'models', 'ai', 'automation', 'file', 'about', 'ai']) {
          await openSettings(win, { tab })
          const rect = await frame.boundingBox()
          assert(Math.abs(rect.height - a.height) === 0 && Math.abs(rect.width - a.width) === 0,
            `board:SettingsRedesign/settings.fixed-frame tab=${tab} jumped (${rect.width}x${rect.height} vs ${a.width}x${a.height})`)
        }
        await expect(defaults).toHaveText(label)
        await expect(upload).not.toBeChecked()
        await upload.press('Space')
        await expect(upload).toBeChecked()
        await expect.poll(savedHosting).toBe('ask')
        await boxOpen.click()
        await expect(loc('[data-settings-section="model-box-subpage"]')).toBeVisible()
        const subpageRect = await frame.boundingBox()
        assert(Math.abs(subpageRect.height - a.height) === 0 && Math.abs(subpageRect.width - a.width) === 0,
          'board:SettingsRedesign/settings.fixed-frame model-box subpage jumped')
        const model = loc('[data-model-box-row]').first()
        const key = await model.getAttribute('data-model-box-row')
        await model.getByRole('button').last().click()
        await expect(loc('[data-model-box-hidden-row="' + key + '"]')).toBeVisible()
        await loc('[data-model-box-hidden-row="' + key + '"]').getByRole('button').click()
        await expect(loc('[data-model-box-row="' + key + '"]')).toBeVisible()
        await loc('[data-model-settings-back]').click()
        await relay.locator('summary').click()
        await expect(loc('[data-settings-field="asset-relay-endpoint"]')).toBeVisible()
        await openModelSettings(win)
        await loc('[data-model-home-action="other-ways"]').click()
        const otherWaysRect = await frame.boundingBox()
        assert(Math.abs(otherWaysRect.height - a.height) === 0 && Math.abs(otherWaysRect.width - a.width) === 0,
          'board:SettingsRedesign/settings.fixed-frame otherWays jumped')
        await loc('[data-model-home-action="more-builtin"]').click()
        await expect(loc('[data-model-settings-page="moreBuiltin"]')).toBeVisible()
        const moreBuiltinRect = await frame.boundingBox()
        assert(Math.abs(moreBuiltinRect.height - a.height) === 0 && Math.abs(moreBuiltinRect.width - a.width) === 0,
          'board:SettingsRedesign/settings.fixed-frame moreBuiltin jumped')
        await back()
        await back()
        for (const action of ['replace-key', 'address', 'models']) {
          await menu.click()
          await win.locator('[data-menu-item="' + action + '"]').click()
          await expect(loc('[data-model-settings-vendor="apimart"]')).toBeVisible()
          if (action === 'address') await expect(loc('[data-model-connection-field="baseUrl"]')).toBeFocused()
          await back()
        }
        offline = true
        await account.getByRole('button', { name: labelFor('refresh') }).click()
        await expect(account).toContainText(labelFor('stale', { time: '' }).trim())
        await expect(account).toContainText(labelFor('retry'))
        await expect(account.getByRole('link', { name: labelFor('topup') })).toBeVisible()
        await expect(account).toContainText(labelFor('unlimited'))
        offline = false
        await account.getByRole('button', { name: labelFor('retry') }).first().click()
        await expect(account).not.toContainText(labelFor('stale', { time: '' }).trim())
        await expect(account).toContainText(labelFor('credits', { amount: 52.3 }))
        await menu.click()
        await win.locator('[data-menu-item="disconnect"]').click()
        await win.locator('[data-confirm-dialog-cancel]').click()
        await expect(account).toBeVisible()
        await menu.click()
        await win.locator('[data-menu-item="disconnect"]').click()
        await win.locator('[data-confirm-dialog-confirm]').click()
        await expect(loc('[data-model-home-available="apimart"]')).toBeVisible()
      }
    }
    const guardEvents = fs.readFileSync(networkLog, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert(guardEvents.some(e => e.kind === 'guard-loaded'))
    assert.deepEqual(guardEvents.filter(e => e.kind === 'blocked' && /kie\.ai|39017|relay-two/u.test(e.url)), [])
    const hits = requests.slice(initialRequests)
    if (kind !== 'connected') assert.equal(hits.length, 0, 'a profile without an active APIMart account must issue zero provider reads')
    assert(hits.every(([method]) => method === 'GET'))
    attempts.push({ label: [kind, locale, theme, width].join(' · '), result: 'pass' })
    console.log('PASS', kind, locale, theme, width)
  } catch (error) {
    console.error((await win.locator('[data-settings-dialog]').allInnerTexts()).join(' ').slice(0, 3500))
    throw error
  } finally { offline = false; await close() }
}
async function runWalkthrough() {
  const headSha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim()
  await scenario('old-search')
  await scenario('old')
  await scenario('notice')
  await scenario('connected')
  await scenario('fresh')
  await scenario('connected', 'en')
  await scenario('connected', 'en', 'dark')
  await scenario('connected', 'zh-CN', 'dark')
  await scenario('connected', 'zh-CN', 'light', 700)
  assert.equal(comparisons.length, 7)
  const score = renderScorecard({
    version: 1, date: '2026-11-24', scenarioId: 'settings-model',
    change: { title: 'T-6a 模型账户、用量与 AI 策略', headSha, headNote: dirty ? '实测工作树含未提交修改' : undefined,
      added: ['APIMart 账户卡与用量页'], changed: ['旧连接分组与策略整理'], removed: ['首页未配置平台与推荐徽标'],
      userCan: '连接或管理 APIMart，在本机查看近期积分明细，找回旧连接，设置模型和上传偏好。' },
    verifier: { line: '实现线', kind: '隔离 Electron 实窗' },
    machine: { source: 'walk-log', env: { device: process.platform + ' ' + process.arch, window: '1280×800 / 700×800', language: 'zh-CN / en', theme: 'light / dark' },
      attempts, metrics: [
        { name: '从模型首页到用量明细', unit: '点击', baseline: null, current: 1, n: 5, basis: 'script-count' },
        { name: '付费提交', unit: '请求', baseline: null, current: 0, n: attempts.length, basis: 'script-count' },
        { name: '引号内名称断行或容器错误', unit: '处', baseline: null, current: 0, n: nameChecks, basis: 'script-count' },
      ] },
    human: { seq: null, events: null }, guardrails: [
      { name: 'v0.24.1 原连接密钥字段逐项比对一致，旧用户说明关闭后重开仍隐藏', result: 'pass' },
      { name: '设置顶边不随切页移动，内容高度在 360–560px 内', result: 'pass' },
      { name: '断开先确认。账户余额读取失败保留上次读数与时间，Key 额度独立显示', result: 'pass' },
    ],
    friction: { moment: '首轮实窗验收发现已接入用户无法整理模型。', decision: '按已发布的图片、视频、声音模型读取目录，走查实际隐藏再恢复同一行。' },
    unverified: [{ item: '真实账户余额、付款和真人操作评分', owner: '后续真人验收', recheck: '使用本人账户进行独立产品验收时核对。' }],
    evidence: comparisons.map(name => '[设计与实窗 · ' + name + '](board-vs-impl-' + name + '.png)'),
  })
  const report = [score, '## ui-task-scorecard · 原始走查记录', '',
    '隔离凭据与回环供应商共收到 ' + requests.length + ' 次 GET。今天为 1 次、5.6 积分，7 天为 41 次、19.6 积分，30 天为 42 次、30.4 积分。公开单价读入仓的带日期价目快照（electron/catalog/priceSnapshot.json，不联网），四行各是自己的价或原因：GPT Image 2.6 Flare ≈0.35、GPT Image 2 ≈0.09 积分/张，Nano Banana 2.1 按 token 计，Seedance 2.5 ≈2.16 积分/秒；四行文字互不相同才算过。外部付款链接只核对目标地址。',
    '', '| 语言 / 主题 / 视口宽 | 账户页高 | 策略页高 | 共同顶边 |', '| --- | ---: | ---: | ---: |',
    ...measurements.map(m => '| ' + [m.locale + ' / ' + m.theme + ' / ' + m.width, m.home, m.policy, m.top].join(' | ') + ' |'),
    '', '旧用户场景保留了发布版 Relay One 目录和原始加密字段，并加入 KIE 和同模型中转，分别验证四个连接不显示搜索、五个连接可搜索及排序。新装、旧版与只读目录各自收到零次供应商请求。',
    '', '调试记录：启动器起初拒绝未由测试世界签发的目录。随后实窗发现模型整理入口缺失；改用各媒体目录后复测通过。上传开关由键盘空格操作，读回持久偏好。新版只读场景显式保留超前版本夹具，以便走到产品的保护逻辑。',
    '', '样张差异：积分展示遵循金额格式冻结，余额格和单价页脚不印美元；菜单依 D-account-default 延后更换 Key。账户卡「用量与单价」与首页「其他接入方式」已按板（D-1126-1665-entry-labels：一个是卡内导航链接、一个是列表行标题，不算动作按钮）。Key 只读得到尾号，不印「sk-」前缀（印前缀要改余额读取文件，见方向复盘 §7）。用量只有本机记录，页面与账户卡都标「本机」。样张里的 Midjourney、Seedance 2.0 Fast 两行不在内置目录（前者未接入，后者是 Seedance 2.0 的变体），单价区只列目录里有的四个模型。公共临时托管开关开启对应先询问，通道及有效期由实际解析器提供。模型页折叠既有 AI 接入指引，MCP 安装仍归自动化页。已删除的 settings.drop.test-connection 的 component 为空，沿用 D-1117。',
    '', '截图左侧为已批样张，右侧为实窗。后台项目、模型目录、回执次数和余额使用隔离数据；七张原图与同名对照图一起保存。', '']
  fs.writeFileSync(path.join(output, 'walkthrough.md'), report.join('\n'))
  console.log('Seven board comparisons. Provider requests', requests.length, 'paid submissions 0, split quoted names 0.')
}

try {
  if (perf.out) await scenario('connected')
  else await runWalkthrough()
} finally { await new Promise(resolve => server.close(resolve)) }
