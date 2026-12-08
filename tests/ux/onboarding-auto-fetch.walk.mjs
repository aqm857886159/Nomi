import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
// R13 走查 —— 新版保存连接 -> 拉取/手填选模型 -> 入库可用 + ByteString 人话。
// 对着忠实 mock new-api（零额度）驱动真实弹窗，验证 save-first 向导、模型选择、手填 ID、非法字符与入库可用性。
// 用法: pnpm run build && node tests/ux/onboarding-auto-fetch.walk.mjs
// 产出: tests/ux/shots/onboarding-auto-fetch/*.png —— 人眼判断。
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { expect, expectVisible, screenshotSettled } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { openCustomApiWizard, openModelSettings } from './_shell.mjs'

const shotsDir = path.join(repoRoot, 'tests/ux/shots/onboarding-auto-fetch')
fs.mkdirSync(shotsDir, { recursive: true })

const MOCK_PORT = 8798
const MOCK_BASE = `http://localhost:${MOCK_PORT}`
const mock = spawn(process.execPath, [path.join(repoRoot, 'tests/transport-spike/newapi-mock.mjs')], {
  env: { ...process.env, NEWAPI_MOCK_PORT: String(MOCK_PORT) }, stdio: 'inherit',
})
await new Promise((r) => setTimeout(r, 800))

const userData = makeTempDir('nomi-autofetch-')
const results = []
const check = (name, ok, detail) => { results.push({ name, ok }); console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`) }
let n = 0
const snap = async (win, name) => { n += 1; const tag = `${String(n).padStart(2, '0')}-${name}`; await screenshotSettled(win, { path: path.join(shotsDir, `${tag}.png`) }); console.log(`  · shot ${tag}`) }

const { app, win } = await launchNomiApp({
  name: 'onboarding-auto-fetch',
  userDataDir: userData,
  args: ['--disable-gpu'],
})

try {
  await win.evaluate(() => {
    for (const k of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) window.localStorage.setItem(k, 'seen')
  })
  await win.reload()
  await win.waitForTimeout(1200)
  for (let i = 0; i < 6; i++) {
    const skip = win.locator('button, [role="button"], a', { hasText: /跳过|开始创作|进入|完成/ }).first()
    if (await skip.count()) await skip.click({ timeout: 1200 }).catch(() => {})
    await win.keyboard.press('Escape').catch(() => {})
    await win.waitForTimeout(300)
  }

  // 设置 → 模型 →「自定义 API / 中转站」打开弹窗（经 _shell.mjs）。
  await openModelSettings(win, { label: 'open model settings' })
  await snap(win, 'panel-open')
  await openCustomApiWizard(win, { label: '开接入向导' })
  check('找到「自定义 API / 中转站」入口', true)
  const wizard = win.locator('[data-model-settings-page="add"]')
  await expectVisible(wizard, '向导页打开')
  const title = wizard.getByRole('heading', { name: uiText('zh-CN', 'modelSetup.customApiTitle'), exact: true })
  check('中转站接入页打开', await title.isVisible())
  await snap(win, 'wizard-newapi-empty')

  const nameInput = wizard.getByPlaceholder(uiText('zh-CN', 'modelSetup.vendorNamePlaceholder'), { exact: true })
  const baseInput = wizard.getByPlaceholder(uiText('zh-CN', 'modelSetup.openAiUrlPlaceholder'), { exact: true })
  const keyInput = wizard.getByPlaceholder(uiText('zh-CN', 'modelSetup.apiKeyPlaceholder'), { exact: true })
  const saveConnBtn = wizard.getByRole('button', { name: uiText('zh-CN', 'modelSetup.saveConnection'), exact: true })

  // ByteString：粘带全角字符的 key → 保存连接 → 显示人话而非原始 ByteString。
  await nameInput.fill('NewAPI Mock')
  await baseInput.fill(MOCK_BASE)
  await keyInput.fill('衣sk-badkey')
  await saveConnBtn.click()
  const alertBox = wizard.locator('[role="alert"]')
  await alertBox.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
  const alertText = await alertBox.innerText()
  const hasRawByteString = /Cannot convert argument to a ByteString/i.test(alertText)
  const detailsToggle = alertBox.getByRole('button', { name: uiText('zh-CN', 'generationCommon.error.technicalDetails'), exact: true })
  let detailText = alertText
  if (await detailsToggle.count()) {
    await detailsToggle.click()
    detailText = await alertBox.innerText()
  }
  const hasHumanMsg = detailText.includes(uiText('zh-CN', 'modelSetup.saveFailed')) && !hasRawByteString && detailText.trim().length > 0
  check('不再露原始 ByteString 报错', !hasRawByteString, alertText.slice(0, 120))
  check('非法密钥显示可理解错误提示', hasHumanMsg, detailText.slice(0, 120))
  await snap(win, 'bytestring-human-message')

  // 填合法 Key，验证失焦不提前入库、点击「保存连接」后进入「拉取/手填」两出口。
  await keyInput.fill('sk-mock')
  await title.click()
  check('失焦不会绕过保存直接进选模型列表', (await wizard.locator('[data-model-connection-saved]').count()) === 0)
  await saveConnBtn.click()
  await wizard.locator('[data-model-connection-saved]').waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
  const manualExitBtn = wizard.getByRole('button', { name: uiText('zh-CN', 'modelSetup.manualEnter'), exact: true })
  const fetchBtn = wizard.getByRole('button', { name: uiText('zh-CN', 'modelSetup.fetchModels'), exact: true })
  check('保存连接后出现手填与拉取模型两个出口', (await manualExitBtn.isVisible()) && (await fetchBtn.isVisible()))
  await snap(win, 'connection-saved')

  // 点击「获取模型列表」进入 ModelPickerScreen 并验证远程拉取 + 手填 ID。
  await fetchBtn.click()
  const gpt4oBtn = wizard.getByRole('button', { name: 'gpt-4o', exact: true })
  await gpt4oBtn.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
  check('拉取到远端模型列表（gpt-4o 可见）', await gpt4oBtn.isVisible())
  check('明确展示拉取数量', await wizard.getByText(uiTextWith('zh-CN', 'onboardingProviders.modelControls.fetchedCount', { count: 7 }), { exact: false }).isVisible())
  await snap(win, 'picker-fetched')

  const manualPlaceholder = uiText('zh-CN', 'onboardingProviders.modelControls.manualPlaceholder')
  const manualInput = wizard.getByPlaceholder(manualPlaceholder, { exact: true })
  await manualInput.fill('custom-manual-chat')
  await wizard.getByRole('button', { name: uiText('zh-CN', 'onboardingProviders.modelControls.add'), exact: true }).click()
  const manualRowBtn = wizard.getByRole('button', { name: 'custom-manual-chat', exact: true })
  await manualRowBtn.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 1 }) })
  check('支持手填模型 ID 并自动勾选', await manualRowBtn.isVisible())

  await gpt4oBtn.click()
  const confirmBtn = wizard.getByRole('button', { name: uiTextWith('zh-CN', 'onboardingProviders.modelControls.addModels', { count: 2 }), exact: true })
  const confirmDisabled = await confirmBtn.isDisabled().catch(() => true)
  check('勾选拉取与手填模型后确认按钮可用', !confirmDisabled)
  await snap(win, 'picker-selected')
  await confirmBtn.click()

  // 点击确认后进入格式任务页，完成后落到连接详情页并验证入库模型立即可用。
  const verifyPage = win.locator('[data-model-settings-page="verification"]')
  await verifyPage.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
  const doneBtn = verifyPage.getByRole('button', { name: uiText('zh-CN', 'modelSetup.done'), exact: true })
  await doneBtn.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 4 }) })
  await doneBtn.click()
  const connectionPage = win.locator('[data-model-settings-page="connection"]')
  await connectionPage.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) })
  const vendorKey = await connectionPage.getAttribute('data-model-settings-vendor')
  const usableCheck = await win.evaluate(async (vKey) => {
    const models = await window.nomiDesktop.modelCatalog.listModels({ vendorKey: vKey })
    const byKey = new Map(models.map((m) => [m.modelKey, m]))
    return {
      hasGpt4o: Boolean(byKey.get('gpt-4o')?.enabled && byKey.get('gpt-4o')?.availability?.usable === true),
      hasManual: Boolean(byKey.get('custom-manual-chat')?.enabled && byKey.get('custom-manual-chat')?.availability?.usable === true),
    }
  }, vendorKey)
  check('保存后远端与手填模型均已在目录中可用', usableCheck.hasGpt4o && usableCheck.hasManual, JSON.stringify(usableCheck))
  check('连接详情页就绪徽标可见', await connectionPage.locator('[data-model-status="ready"]').first().isVisible())
  await snap(win, 'connection-usable')
} catch (err) {
  check('走查异常', false, String(err?.message || err))
} finally {
  await app.close().catch(() => undefined)
  mock.kill()
}

const pass = results.filter((r) => r.ok).length
console.log(`\n═══ 接模型自动拉取 R13：${pass}/${results.length} 通过 ═══  shots → ${path.relative(repoRoot, shotsDir)}`)
process.exit(pass === results.length ? 0 : 1)
