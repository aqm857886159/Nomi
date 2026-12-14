// R13/R16: real Electron UI + real loopback HTTP, no mocked validation or paid requests.
//
// 2026-11-18 D-1117-delete-verification：保存只做一件事——存 key。
//   ① 离线（服务没开）存下就是存下：连接启用、预置模型可用，界面不说「未验证」，联网后也没有自动复验这回事；
//   ② 只有服务明确回 401 / 403 才不存（F1），旧 key 原样留着，「是否已存」那一行照存储事实说「已经存着」；
//   ③ 旧 key 真的还在：用主进程按 vendorKey 自取凭据的拉清单口去问回环服务，回环服务只认旧 key。
// 文案一律取词典，不在走查里另抄。
import http from 'node:http'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { launchNomiApp } from './_launchApp.mjs'
import { expect, screenshotSettled } from './_assert.mjs'
import { openModelSettings } from './_shell.mjs'
import { uiText } from './full-walk/invariants.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// NOMI_WALK_LOCALE=en walks the English UI; shots land in a per-locale folder so zh/en frames never overwrite each other.
const locale = process.env.NOMI_WALK_LOCALE === 'en' ? 'en' : 'zh-CN'
const text = (key) => uiText(locale, key)
// 退役的说法（和 src/ui/onboarding/unverifiedUsableCopy.test.ts 同一组意思）：存 key 之后界面一个都不许出现。
const RETIRED = locale === 'en' ? /not (yet )?verified|unverified|verification|re-?check/i : /未验证|待验证|验证中|复验|验证/
const shots = process.env.NOMI_WALK_OUT ? path.resolve(process.env.NOMI_WALK_OUT) : path.join(root, 'tests/ux/shots/credential-offline', locale === 'en' ? 'en' : 'zh')
fs.mkdirSync(shots, { recursive: true })
const seen = []
const server = http.createServer((req, res) => {
  seen.push(`${req.method} ${req.url} ${req.headers.authorization ?? ''}`)
  const valid = req.headers.authorization === 'Bearer sk-fixture-offline-key'
  res.writeHead(valid ? 200 : 401, { 'Content-Type': 'application/json' })
  if (!valid) {
    res.end(JSON.stringify({ error: { message: 'Invalid API key' } }))
    return
  }
  if (req.url?.startsWith('/v1/balance') || req.url?.startsWith('/v1/user/balance')) {
    res.end(JSON.stringify({ success: true, unlimited_quota: true, remain_balance: -1 }))
    return
  }
  res.end(JSON.stringify({ data: [{ id: 'fixture-model' }] }))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
await new Promise(resolve => server.close(resolve))
const loopbackOrigin = `http://127.0.0.1:${port}`
const redirects = ['apimart.ai', 'apib.ai', 'aiuxu.com', 'aishuch.com'].map(domain => ({ from: `https://api.${domain}`, to: loopbackOrigin }))
const launchOptions = {
  name: 'credential-offline',
  syntheticCredentialStorage: true,
  mainRequire: [path.join(root, 'scripts/walkthrough-network-guard.cjs')],
  env: {
    NODE_ENV: 'production',
    NOMI_TEST_NETWORK_GUARD: '1',
    NOMI_WALK_ALLOW_ORIGINS: '',
    NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify(redirects),
    NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: loopbackOrigin,
  },
  args: ['--no-proxy-server', '--disable-gpu'],
  initialLocalStorage: { 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi-color-scheme': 'light', 'nomi:locale:v1': locale },
}
let launched = await launchNomiApp(launchOptions)
let { win, app } = launched
const tempRoot = launched.tempRoot
const apimart = () => win.evaluate(async () => (await window.nomiDesktop.modelCatalog.listVendors()).find(item => item.key === 'apimart'))
try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000))
  await openModelSettings(win)
  await win.locator('[data-model-home-available="apimart"]').click()
  const page = win.locator('[data-apimart-connect-page]')
  const row = win.locator('[data-model-account="apimart"]')

  // ① 离线保存：服务没开（official origin 在测试传输层拒连），key 仍落盘启用且预置模型可用。
  await page.locator('input[type="password"]').fill('sk-fixture-offline-key')
  await page.locator('input[type="password"]').press('Enter')
  await expect.poll(apimart, { message: '离线保存后应有已启用且落盘的凭证' }).toMatchObject({ enabled: true, credentialMaterialSaved: true, hasApiKey: true })
  const offline = await apimart()
  expect(offline.hasApiKey).toBe(true)
  expect(offline.credentialMaterialSaved).toBe(true)
  expect(offline.enabled).toBe(true)
  expect('credentialVerificationPending' in offline, '旧的「待验证」字段不该再出现在目录 DTO 上').toBe(false)
  await expect(page.locator('[data-apimart-key-error="offline"]'), '离线保存应留在页面提示网络未连通').toBeVisible()
  await expect.poll(() => win.evaluate(async () => {
    const models = await window.nomiDesktop.modelCatalog.listModels({ vendorKey: 'apimart' })
    return models.some(model => model.availability?.usable === true)
  }), { message: '离线保存后预置模型应可用' }).toBe(true)
  await screenshotSettled(win, { path: path.join(shots, '01-offline-saved.png') })

  // 联网重连：服务启动后触发 online，离线页自动完成恢复检查并回到设置。
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve))
  const seenBeforeOnline = seen.length
  await win.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page, '联网恢复校验通过后应关闭连接大页').toBeHidden()
  expect(seen.slice(seenBeforeOnline).some(line => line.includes('/balance') && line.endsWith('Bearer sk-fixture-offline-key')), '联网恢复应走官方地址重定向到回环并携带已存 key').toBe(true)
  await openModelSettings(win)
  await expect(row).toContainText(text('settings.modelsHome.connected'))
  await expect(row).not.toContainText(RETIRED)

  // 若用户已离开离线页在首页收到 online，首页不会主动发复验请求。
  const seenAtHome = seen.length
  await win.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(row).toContainText(text('settings.modelsHome.connected'))
  expect(seen.slice(seenAtHome), '模型首页联网后不该自动发复验请求').toEqual([])

  // ② 换一把服务明确拒绝的 key：不存，旧 key 留着，「是否已存」照存储事实说。
  await row.getByRole('button', { name: text('settings.modelsHome.more'), exact: true }).click()
  await win.locator('[data-menu-item="replace-key"]').click()
  const detail = win.locator('[data-model-settings-vendor="apimart"]')
  const replacement = detail.locator('[data-model-connection-field="apiKey"]')
  await replacement.fill('sk-fixture-rejected-key')
  await replacement.press('Enter')
  await expect(detail).toContainText(locale === 'en' ? 'previous' : '原密钥')
  await detail.getByRole('button', { name: text('common.cancel'), exact: true }).click()
  await expect(detail).toContainText(text('onboardingProviders.vendorCard.credentialSaved'))
  await screenshotSettled(win, { path: path.join(shots, '02-rejected-keeps-key.png') })

  // ③ 旧 key 真的还在：主进程按 vendorKey 自取凭据去拉清单，回环服务只认旧 key。
  const listed = await win.evaluate(() => window.nomiDesktop.onboarding.httpConnectionListModels({ vendorKey: 'apimart' }))
  expect(listed?.ok, `按已存凭据拉清单没成功：${JSON.stringify(listed)}`).toBe(true)
  expect(seen.some(line => line.endsWith('Bearer sk-fixture-offline-key')), '拉清单带的不是旧 key').toBe(true)

  // 回到首页：这一家在「已接入」里，行尾是五个状态词之一，不是「未验证」。
  await win.locator('[data-model-settings-back]').click()
  await expect(row).toBeVisible()
  await expect(row).not.toContainText(RETIRED)
  await screenshotSettled(win, { path: path.join(shots, '03-home-row.png') })

  // ④ 冷重启读回：重启后官方地址 + 旧 key 仍完整保留，按 vendorKey 仍能拉取模型清单。
  await launched.shutdown()
  launched = await launchNomiApp({ ...launchOptions, name: 'credential-offline-cold', tempRoot })
  win = launched.win
  app = launched.app
  await expect.poll(apimart, { message: '冷重启后 APIMart 连接与凭证应保留' }).toMatchObject({ enabled: true, credentialMaterialSaved: true, hasApiKey: true })
  const seenAfterRestart = seen.length
  const coldListed = await win.evaluate(() => window.nomiDesktop.onboarding.httpConnectionListModels({ vendorKey: 'apimart' }))
  expect(coldListed?.ok, `冷重启后按已存凭据拉清单没成功：${JSON.stringify(coldListed)}`).toBe(true)
  expect(seen.slice(seenAfterRestart).some(line => line.endsWith('Bearer sk-fixture-offline-key')), '冷重启后拉清单带的不是旧 key').toBe(true)
  console.log('PASS: offline save stores and publishes, reconnect recovers, 401 replacement keeps the old key across restart; zero paid calls')
} finally {
  await launched.close()
  if (server.listening) await new Promise(resolve => server.close(resolve))
}
