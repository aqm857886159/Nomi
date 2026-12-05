// 火山豆包语音「两字段凭证」R13 走查 —— 验 App ID / Access Token 拆成两个独立框（2026-06-25）。
// 用法: node tests/ux/volcengine-speech-credential.walk.mjs
// 产出: tests/ux/shots/volc-speech/*.png —— 人眼判断两个标注框 + 各自说明 + 解锁按钮 + 暗色。
import { uiText } from './full-walk/invariants.mjs'
import { openBuiltinPlatforms } from './_settingsSubpageNav.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { openModelSettings } from './_shell.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, screenshotSettled } from './_assert.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/volc-speech')
fs.mkdirSync(shotsDir, { recursive: true })
const userData = path.join(repoRoot, '.tmp', 'nomi-volc-speech-userdata')
fs.rmSync(userData, { recursive: true, force: true })
fs.mkdirSync(userData, { recursive: true })

let n = 0
async function snap(win, name) {
  n += 1
  const tag = `${String(n).padStart(2, '0')}-${name}`
  await screenshotSettled(win, { path: path.join(shotsDir, `${tag}.png`) })
  console.log(`  · shot ${tag}`)
}

async function openPanel(win) {
  // 顶栏齿轮 → 设置「模型」页签（经 _shell.mjs）；开没开认结构标记，不认标题文案。
  await openModelSettings(win, { label: 'open model settings', timeout: 4000 }).catch((error) => console.log(`  ! ${String(error?.message || error).split(String.fromCharCode(10))[0]}`))
  await win.waitForTimeout(800)
  return await win.locator('[data-model-settings-page]').first().waitFor({ state: 'visible' }).then(() => true, () => false)
}

async function openVolcCard(win) {
  const platforms = await openBuiltinPlatforms(win)
  await platforms.locator('[data-builtin-platform="volcengine-speech"]').click()
}

const { app, win } = await launchNomiApp({ name: 'volcengine-speech-credential', userDataDir: userData })

await win.evaluate(() => {
  for (const k of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) {
    window.localStorage.setItem(k, 'seen')
  }
})
await win.reload()
await win.waitForTimeout(1200)
for (let i = 0; i < 6; i++) {
  const skip = win.locator('button, [role="button"], a', { hasText: /跳过|开始创作|进入|完成/ }).first()
  if (await skip.count()) await skip.click({ timeout: 1200 }).catch(() => {})
  await win.keyboard.press('Escape').catch(() => {})
  await win.waitForTimeout(350)
}

console.log('— 打开模型接入面板 + 展开所有组 —')
if (!(await openPanel(win))) { console.log('  ✗ 面板没打开'); await app.close(); process.exit(1) }
await win.waitForTimeout(800)
await snap(win, 'panel-groups-expanded')

console.log('— 展开「火山豆包语音」卡，看凭证区两字段 —')
await openVolcCard(win)
// 滚到 Access Token 框（凭证区最底），让两字段 + 解锁按钮 + 说明全进视口。
const tokenInput = win.getByRole('textbox', { name: /Access Token/ }).or(win.locator('input[type="password"][aria-label*="Access Token"]'))
const appIdInput = win.getByRole('textbox', { name: /App ID/ })
await expect(appIdInput, '火山豆包语音必须单独显示 App ID').toBeVisible()
await expect(tokenInput, '火山豆包语音必须单独显示 Access Token').toBeVisible()
await tokenInput.scrollIntoViewIfNeeded()
await snap(win, 'volc-card-two-fields')

console.log('— 只填 App ID 时提示补齐另一项 —')
await appIdInput.fill('1234567890')
await win.getByRole('button', { name: '解锁', exact: true }).click()
await expect(win.getByText(uiText('zh-CN', 'onboardingProviders.vendorCard.fillAllCredentials'), { exact: true })).toBeVisible()
await snap(win, 'validation-missing-token')

console.log('— 暗色 —')
await win.evaluate(() => window.localStorage.setItem('nomi-color-scheme', 'dark'))
await win.reload()
await win.waitForTimeout(1300)
for (let i = 0; i < 4; i++) { await win.keyboard.press('Escape').catch(() => {}); await win.waitForTimeout(300) }
await openModelSettings(win)
await openVolcCard(win)
await expect(appIdInput).toBeVisible()
await expect(tokenInput).toBeVisible()
await snap(win, 'dark-volc-card-two-fields')

console.log(`\nDone. ${n} shots → ${path.relative(repoRoot, shotsDir)}`)
await app.close()
