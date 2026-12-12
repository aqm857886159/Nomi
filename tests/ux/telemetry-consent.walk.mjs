// R16/R13 真实旅程（中英双轨）：隐私与诊断关闭 → 开启双开关 → 两次 mock 生成 → 查看摘要 → 删除全部（核对开关与主进程一致）→ 关闭并重开设置（核对 refresh 不回退旧迁移缓存）。
// 运行时不提供 NOMI_INTAKE_ENDPOINT / NOMI_INTAKE_TOKEN，故全程验证「只在本机记录」且零网络请求。
import { launchNomiApp } from './_launchApp.mjs'
import { screenshotSettled, expect, expectAbsent, expectVisible, clickOrFail, proveProbe } from './_assert.mjs'
import { closeSettings, openSettings } from './_shell.mjs'
import { assertOutsideRepo } from './uiDriverOptions.mjs'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const shotsDir = process.env.EVIDENCE_DIR
  ? assertOutsideRepo(process.env.EVIDENCE_DIR)
  : makeTempDir('nomi-telemetry-consent-evidence-')
fs.mkdirSync(shotsDir, { recursive: true })
process.env.EVIDENCE_DIR = shotsDir
const CJK = /[㐀-鿿]/

async function runLocale(locale) {
  const copy = (key) => uiText(locale, `settings.general.telemetry.${key}`)
  let shotNumber = 0
  async function shot(win, name) {
    shotNumber += 1
    await screenshotSettled(win, { path: path.join(shotsDir, `${locale}-${String(shotNumber).padStart(2, '0')}-${name}.png`) })
  }

  const { app, win } = await launchNomiApp({
    name: `telemetry-consent-${locale}`,
    env: { NOMI_INTAKE_ENDPOINT: '', NOMI_INTAKE_TOKEN: '' },
    initialLocalStorage: {
      'nomi:splash:v1': 'seen',
      'nomi:journey-tour:v1': 'seen',
      'nomi:canvas-gesture-hint:v1': 'seen',
      'nomi:locale:v1': locale,
    },
  })
  try {
    await openSettings(win, { tab: 'general', label: `${locale} 打开设置通用` })
    const section = win.locator('[data-settings-section="telemetry"]')
    await expectVisible(section, `${locale} 隐私与诊断区块`)
    await section.scrollIntoViewIfNeeded()
    if (locale === 'en') {
      const text = await section.innerText()
      expect(CJK.test(text), `英文隐私与诊断分区混入中文：${text}`).toBe(false)
    }

    const basicToggle = section.getByRole('switch', { name: copy('basicLabel'), exact: true })
    const conversationToggle = section.getByRole('switch', { name: copy('conversationLabel'), exact: true })
    const clickBasicToggle = () => clickOrFail(section.locator('[data-telemetry-slot="basic"] .mantine-Switch-track').first(), `${locale} 切换基础使用数据开关`)
    const clickConversationToggle = () => clickOrFail(section.locator('[data-telemetry-slot="conversation"] .mantine-Switch-track').first(), `${locale} 切换对话内容开关`)
    const readConsent = () => win.evaluate(() => window.nomiDesktop.settings.telemetry.get())

    await expect(basicToggle).toBeEnabled()
    const initialConsent = await readConsent()
    if (initialConsent.enabled) {
      await expect(basicToggle).toBeChecked()
      await clickBasicToggle()
    }
    await expect(basicToggle).not.toBeChecked()
    await expect(conversationToggle).toBeDisabled()
    await expect(conversationToggle).not.toBeChecked()
    await expect(section).toHaveAttribute('data-telemetry-state', 'disabled')
    expect(await readConsent()).toMatchObject({ enabled: false, contentEnabled: false, status: 'disabled' })
    await shot(win, '01-disabled')

    await clickBasicToggle()
    await expect(basicToggle).toBeChecked()
    await expect(conversationToggle).toBeEnabled()
    if (await conversationToggle.isChecked()) {
      await clickConversationToggle()
    }
    await expect(conversationToggle).not.toBeChecked()
    await expect(section).toHaveAttribute('data-telemetry-state', 'unconfigured')
    expect(await readConsent()).toMatchObject({ enabled: true, contentEnabled: false, status: 'unconfigured' })
    await shot(win, '02-enabled-local-only')

    // 两次真实生成任务的 mock 结果，经过同一个主进程 telemetry bridge，避免供应商额度与素材依赖。
    await win.evaluate(async () => {
      // 形状 = 渲染层真实交的那份（src/workbench/api/generationTelemetry.ts）：modelClass 由主进程按 vendorKey 补。
      const props = { capability: 'image', durationBucket: '1-5s', result: 'success', mode: 'text', submitDuration: '1-5s', waitDuration: 'none', upstreamStatus: 'ok' }
      await window.nomiDesktop.telemetry?.track({ eventName: 'generation.completed', vendorKey: 'apimart', props })
      await window.nomiDesktop.telemetry?.track({ eventName: 'generation.completed', vendorKey: 'my-relay', props })
    })
    // 查看摘要会调用 refresh()：验证 (enabled:true, contentEnabled:false) 不被任何旧迁移缓存改写
    await section.getByRole('button', { name: copy('viewSummary'), exact: true }).click()
    const summaryRows = section.locator('[data-telemetry-summary-list] > div')
    await expect(summaryRows).toHaveCount(2)
    await expect(basicToggle).toBeChecked()
    await expect(conversationToggle).not.toBeChecked()
    const summaryProof = await proveProbe(summaryRows.first(), `${locale} 摘要有生成记录`)
    await shot(win, '03-summary-two-generations')

    // 再打开对话内容开关，使主进程处于 (enabled:true, contentEnabled:true)，随即点「删除全部」触发 refresh()
    await clickConversationToggle()
    await expect(conversationToggle).toBeChecked()
    expect(await readConsent()).toMatchObject({ enabled: true, contentEnabled: true, status: 'unconfigured' })

    await section.getByRole('button', { name: copy('deleteAll'), exact: true }).click()
    await expectVisible(section.locator('[data-telemetry-delete-confirm]'), `${locale} 删除确认`)
    await shot(win, '04-delete-confirm')
    await clickOrFail(section.locator('[data-telemetry-delete-confirm]').getByRole('button', { name: copy('deleteAll'), exact: true }), `${locale} 确认删除遥测本地记录`)
    const emptySummary = uiTextWith(locale, 'settings.general.telemetry.summary', { pending: 0, sent: 0 })
    await expectVisible(section.getByText(emptySummary, { exact: true }), `${locale} 删除后摘要归零`)
    await expectAbsent(summaryRows, { provenBy: summaryProof, message: `${locale} 删除后没有摘要行` })
    // 删除全部触发 refresh() 后，两个隐私开关必须仍与主进程真实状态一致，不能回退到启动迁移缓存
    const afterDeleteConsent = await readConsent()
    expect(afterDeleteConsent).toMatchObject({ enabled: true, contentEnabled: true, status: 'unconfigured' })
    await expect(basicToggle).toBeChecked()
    await expect(conversationToggle).toBeChecked()

    await expect(basicToggle).toBeEnabled()
    await clickBasicToggle()
    await expect(basicToggle).not.toBeChecked()
    await expect(conversationToggle).toBeDisabled()
    await expect(conversationToggle).not.toBeChecked()
    await expect(section).toHaveAttribute('data-telemetry-state', 'disabled')
    expect(await readConsent()).toMatchObject({ enabled: false, contentEnabled: false, status: 'disabled' })

    // 关闭并重开设置触发挂载 refresh()，两个开关仍须保持关闭（等于主进程状态）
    await closeSettings(win, `${locale} 关闭设置`)
    await openSettings(win, { tab: 'general', label: `${locale} 重开设置通用` })
    await expectVisible(section, `${locale} 重开后隐私与诊断区块`)
    await section.scrollIntoViewIfNeeded()
    await expect(basicToggle).not.toBeChecked()
    await expect(conversationToggle).toBeDisabled()
    await expect(conversationToggle).not.toBeChecked()
    await expect(section).toHaveAttribute('data-telemetry-state', 'disabled')
    expect(await readConsent()).toMatchObject({ enabled: false, contentEnabled: false, status: 'disabled' })
    await shot(win, '05-disabled-after-delete')

    console.log(`PASS (${locale}): telemetry opt-in journey; ${shotNumber} checkpoints → ${shotsDir}`)
  } finally {
    await app.close().catch(() => undefined)
  }
}

try {
  for (const locale of ['zh-CN', 'en']) {
    await runLocale(locale)
  }
} catch (error) {
  console.error(`TELEMETRY WALK FAIL: ${error?.stack || error}`)
  process.exitCode = 1
}
