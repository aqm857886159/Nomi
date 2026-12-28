import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { launchVisibilityWalk } from './t5-onboarding-s6-native.mjs'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { applyColorSchemeForShot, DEFAULT_TIMEOUT_MS, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { createBlankProject, collapseAgentPanel, selectedNodeComposer, selectOrAddCanvasNode, switchWorkspace, openApimartConnect } from './_shell.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const out = walkEvidenceDir({ configured: process.env.EVIDENCE_DIR && path.join(process.env.EVIDENCE_DIR, 't5-onboarding-s6') })
let response = 'positive'
const requests = []
const stub = http.createServer((req, res) => {
  requests.push({ path: req.url, method: req.method })
  if (req.method !== 'GET' || !['/v1/user/balance', '/v1/balance'].includes(req.url)) {
    res.writeHead(404).end()
    return
  }
  if (response === 'offline') { req.socket.destroy(); return }
  if (response === 'invalid') { res.writeHead(401).end(); return }
  res.setHeader('Content-Type', 'application/json')
  if (req.url === '/v1/user/balance') {
    if (response === 'unknown-account') { res.writeHead(403).end(); return }
    res.end(JSON.stringify({ success: true, remain_credits: response === 'topup' ? 0 : 52.3 }))
  } else {
    const limited = response === 'zero-token' || response === 'unknown-account'
    res.end(JSON.stringify({ success: true, unlimited_quota: !limited, remain_balance: limited ? 0 : -1 }))
  }
})
stub.listen(0, '127.0.0.1')
await once(stub, 'listening')
const origin = `http://127.0.0.1:${stub.address().port}`
const redirects = ['apimart.ai', 'apib.ai', 'aiuxu.com', 'aishuch.com'].map((domain) => ({ from: `https://api.${domain}`, to: origin }))
const shoot = (win, name) => win.screenshot({path: path.join(out, name + '.png')})

async function compare(win, name, pairs) {
  const previews = path.join(repoRoot, 'docs/design/boards/2026-11-07-onboarding/preview')
  const rows = []
  for (const [board, shot] of pairs) {
    const read = async (dir, file) => 'data:image/png;base64,' + (await fs.readFile(path.join(dir, file + '.png'))).toString('base64')
    rows.push([await read(previews, board), await read(out, shot)])
  }
  const result = await win.evaluate(async (images) => {
    const canvas = document.createElement('canvas')
    const width = 1200, height = 800, label = 36
    canvas.width = width * 2
    canvas.height = images.length * height
    const context = canvas.getContext('2d')
    context.fillStyle = '#f1f1f1'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.font = 'bold 20px sans-serif'
    for (const [row, pair] of images.entries()) {
      for (const [column, url] of pair.entries()) {
        const image = new Image()
        image.src = url
        await image.decode()
        const scale = Math.min(width / image.width, (height - label) / image.height)
        context.fillStyle = '#222'
        context.fillText(column === 0 ? 'Design board' : 'Electron', column * width + 12, row * height + 25)
        context.drawImage(image, column * width, row * height + label, image.width * scale, image.height * scale)
      }
    }
    return canvas.toDataURL('image/png').split(',')[1]
  }, rows)
  await fs.writeFile(path.join(out, name + '.png'), Buffer.from(result, 'base64'))
}

async function run(locale, theme, width, scenario = 'draft') {
  const launch = scenario === 'draft' ? launchNomiApp : launchVisibilityWalk
  const { app, win, close, nativeVisibility } = await launch({
    name: 't5-s6-' + theme + '-' + scenario, viewportSize: { width, height: 900 }, syntheticCredentialStorage: true,
    initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi-color-scheme': theme, 'nomi:canvas-gesture-hint:v1': 'seen' },
    mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs')],
    env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_WALK_ALLOW_ORIGINS: '', NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify(redirects), NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: origin },
  })
  try {
    const library = win.locator('[data-library-first-run]')
    if (nativeVisibility) nativeVisibility('restore')
    await expect(library).toBeVisible()
    await applyColorSchemeForShot(win, theme)
    await openApimartConnect(win)
    const input = win.locator('#apimart-connect-key-input')
    const rows = win.locator('[data-apimart-checks] li')
    const credits = (value) => uiTextWith(locale, 'modelSetup.apimartVerification.credits', { value })
    const unlimited = uiText(locale, 'modelSetup.apimartVerification.unlimited')
    const topup = win.locator('[data-apimart-topup]')
    if (scenario !== 'draft') {
      const connectPage = win.locator('[data-apimart-connect-page]')
      const pageProof = await proveProbe(connectPage, '从项目库打开接入页')
      response = scenario
      await input.fill('sk-loopback-account-check')
      await input.press('Enter')
      if (scenario === 'topup') {
        await expect(topup, 'board:Onboarding/topup.card').toBeVisible()
        await expect(topup, 'board:Onboarding/error.no-balance').toContainText(uiText(locale, 'modelSetup.apimartVerification.topupBody'))
        await expect(rows.nth(1)).toContainText(credits(0))
        await expect(rows.nth(2)).toContainText(unlimited)
        const here = win.locator('[data-shell-topbar] [data-shell-here]')
        await expect(here).toBeVisible()
        assert((await here.boundingBox()).width > 40, 'narrow breadcrumb currentLabel must remain visible')
        await topup.scrollIntoViewIfNeeded()
        await shoot(win, 'o5-' + theme)
      } else {
        const funds = scenario === 'unknown-account' ? uiText(locale, 'modelSetup.apimartVerification.unknown') : credits(52.3)
        await expect(rows.nth(1)).toContainText(funds)
        if (scenario === 'unknown-account') {
          await expectAbsent(rows.nth(1).locator('.text-workbench-success'), {
            provenBy: await proveProbe(rows.nth(1), '账户余额行已显示未知状态'),
            message: '未知余额不能标为成功',
          })
        }
        await expect(rows.nth(2)).toContainText(credits(0))
        await expect(rows.nth(2).locator('.text-nomi-warning')).toBeVisible()
        const keyProof = await proveProbe(rows.nth(2).locator('.text-nomi-warning'), '密钥额度为零的警告已渲染')
        await expectAbsent(topup, { provenBy: keyProof, message: '密钥额度为零不显示账户充值卡' })
        await expectAbsent(win.getByText(uiText(locale, 'modelSetup.apimartVerification.afterPaste'), { exact: true }), {
          provenBy: keyProof, message: '密钥额度为零时不显示粘贴后的通用提示',
        })
        await shoot(win, 'o4a-' + scenario)
      }
      const beforeRefresh = requests.length
      nativeVisibility('hide')
      await expect.poll(() => win.evaluate(() => document.hidden), { timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
      response = 'positive'
      nativeVisibility('restore')
      await expect(rows.nth(1)).toContainText(credits(52.3))
      await expect(rows.nth(2)).toContainText(unlimited)
      const refreshed = await proveProbe(rows.nth(2), '刷新后密钥额度已显示无限制')
      await Promise.all([
        expectAbsent(topup, { provenBy: refreshed, message: '刷新后余额充足不显示充值卡' }),
        ...(scenario === 'topup' ? [shoot(win, 'o5-refreshed-' + theme)] : []),
      ])
      assert.deepEqual(requests.slice(beforeRefresh).map((req) => req.path).sort(), ['/v1/balance', '/v1/user/balance'])
      await expect(win.locator('[data-library-tab]')).toBeVisible()
      await expectAbsent(connectPage, { provenBy: pageProof, message: '回到项目库后接入页关闭' })
      if (scenario === 'topup') {
        await compare(win, 'board-vs-impl-o5-' + theme, [['O5-topup', 'o5-' + theme], ['O4a-check', 'o5-refreshed-' + theme]])
      }
      return
    }
    await win.locator('[data-apimart-open-site]').click()
    await expect(win.locator('[data-apimart-waiting]'), 'board:Onboarding/wait.banner').toBeVisible()
    await win.keyboard.press('Escape')
    await openApimartConnect(win)
    await expect(win.locator('[data-apimart-waiting]')).toBeVisible()
    await expect(win.locator('[data-apimart-return-line]'), 'board:Onboarding/wait.return-line').toBeVisible()
    await shoot(win, 'o3-' + theme)
    if (theme === 'dark') {
      const window = await app.browserWindow(win)
      await window.evaluate((native) => native.setContentSize(700, 720))
      await win.setViewportSize({ width: 700, height: 720 })
      await expect(win.locator('[data-apimart-layout]')).toHaveAttribute('data-apimart-layout', 'narrow')
      const narrowHere = win.locator('[data-shell-topbar] [data-shell-here]')
      await expect(narrowHere).toBeVisible()
      assert((await narrowHere.boundingBox()).width > 40, 'narrow o3 breadcrumb currentLabel must remain visible')
      await shoot(win, 'o3-narrow')
      await window.evaluate((native, width) => native.setContentSize(width, 900), width)
      await win.setViewportSize({ width, height: 900 })
    }
    await win.locator('[data-apimart-waiting] button').last().click()
    await expect(win.locator('[data-apimart-mirror]'), 'board:Onboarding/error.site-blocked').toHaveCount(3)
    await shoot(win, 'o6-mirrors-' + theme)
    await win.locator('[data-apimart-waiting] button').last().click()

    const submit = async (value) => { await input.fill(value); await input.press('Enter') }
    const before = requests.length
    await submit('https://example.invalid/')
    await expect(win.locator('[data-apimart-key-error=format]'), 'board:Onboarding/error.key-format').toBeVisible()
    assert.equal(requests.length, before, 'board:Onboarding/depart.key-input')
    await shoot(win, 'o6-format-' + theme)
    response = 'invalid'
    await input.focus()
    await input.evaluate((field) => {
      // Supply the synthetic paste through ClipboardEvent; leave the system clipboard intact.
      const data = new DataTransfer()
      data.setData('text/plain', 'sk-loopback-refused')
      field.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData: data}))
    })
    await expect(win.locator('[data-apimart-key-error=invalid]'), 'board:Onboarding/error.key-invalid').toBeVisible()
    await shoot(win, 'o6-invalid-' + theme)
    assert.doesNotMatch(await win.locator('[data-apimart-key-error]').innerText(), /方舟|Volcengine|Ark console/, 'board:Onboarding/error.legacy-copy')
    await win.keyboard.press('Escape')
    await createBlankProject(win, 'create draft project')
    await switchWorkspace(win, 'generation')
    await collapseAgentPanel(win, 'show canvas')
    await selectOrAddCanvasNode(win, 'image', 'select image node')
    const composer = selectedNodeComposer(win)
    const prompt = composer.locator('[data-node-composer-prompt] [contenteditable=true]').first()
    await prompt.fill('An orange cat at the window')
    await composer.locator('[data-composer-connect=true]').click()
    await app.evaluate(({ safeStorage }) => {
      const encrypt = safeStorage.encryptString.bind(safeStorage)
      safeStorage.encryptString = () => { safeStorage.encryptString = encrypt; throw new Error('locked fixture') }
    })
    response = 'positive'
    await submit('sk-loopback-locked')
    await expect(win.locator('[data-apimart-key-error=keychain]'), 'board:Onboarding/error.keychain').toBeVisible()
    await shoot(win, 'o6-keychain-' + theme)
    response = 'offline'
    await win.locator('[data-apimart-key-error=keychain] button').click()
    await expect(win.locator('[data-apimart-key-error=offline]'), 'board:Onboarding/error.offline').toBeVisible({timeout: DEFAULT_TIMEOUT_MS})
    await shoot(win, 'o6-offline-' + theme)
    response = 'positive'
    await win.context().setOffline(true)
    await win.context().setOffline(false)
    await expect(win.locator('[data-apimart-checks] li'), 'board:Onboarding/return.check-rows').toHaveCount(4)
    await expect(rows.nth(1)).toContainText(credits(52.3))
    await expect(rows.nth(2)).toContainText(unlimited)
    await expect(rows.locator('.text-workbench-success')).toHaveCount(4)
    await expect(rows.nth(3)).toContainText(/\d+/)
    await shoot(win, 'o4a-' + theme)
    await expect(composer.locator('[data-apimart-connected]'), 'board:Onboarding/return.back').toBeVisible()
    await expect(composer.locator('[data-apimart-connected]')).toContainText(uiTextWith(locale, 'modelSetup.apimartVerification.connectedBalance', { value: 52.3 }).trim())
    await expect(prompt).toContainText('An orange cat at the window')
    await shoot(win, 'o4b-' + theme)
    await expect(composer.locator('[data-apimart-connected]')).toHaveCount(0, {timeout: DEFAULT_TIMEOUT_MS})
    if (theme === 'light') {
      await compare(win, 'board-vs-impl-o3-o4', [['O3-waiting', 'o3-light'], ['O4a-check', 'o4a-light'], ['O4b-back', 'o4b-light']])
      await compare(win, 'board-vs-impl-o6', ['format', 'invalid', 'offline', 'keychain', 'mirrors'].map((kind) => ['O6-errors', 'o6-' + kind + '-light']).concat([['O6-errors', 'o5-light']]))
    } else {
      await compare(win, 'board-vs-impl-en-dark', [['O4a-en', 'o4a-dark'], ['O6-errors-dark', 'o6-keychain-dark']])
    }
  } finally { await close() }
}
try {
  await run('zh-CN', 'light', 1440, 'topup')
  await run('en', 'dark', 700, 'topup')
  await run('zh-CN', 'light', 1440)
  await run('en', 'dark', 1440)
  await run('zh-CN', 'light', 1440, 'zero-token')
  await run('en', 'light', 1440, 'unknown-account')
  assert(requests.length > 0 && requests.every((req) => req.method === 'GET'))
  console.log('loopback GET requests:', requests.length)
} finally {
  stub.closeAllConnections()
  await new Promise((resolve) => stub.close(resolve))
}
