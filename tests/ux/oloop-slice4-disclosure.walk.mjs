// R16/R13 真机走查：O-loop Slice 4 完整闭环（T7 告知前零出站 → 告知卡 → 设置双开关与 4 段清单 → 更新完成卡「靠你开着的数据反馈修好的」）。
// 中英双语隔离跑在真 Electron + 本机 127.0.0.1 HTTP 接收端。
// 用法：先 pnpm run build，再 node tests/ux/oloop-slice4-disclosure.walk.mjs
import { createServer } from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { require as tsxRequire } from 'tsx/cjs/api'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { createAgentRuntimeFixture } from './agent-runtime-fixture.mjs'
import { clickOrFail, DEFAULT_TIMEOUT_MS, expect, expectAbsent, expectCount, expectVisible, proveProbe, screenshotSettled } from './_assert.mjs'
import { assertOutsideRepo } from './uiDriverOptions.mjs'
import { createBlankProject, ensureAgentPanelOpen, openSettings } from './_shell.mjs'
import { uiText } from './full-walk/invariants.mjs'

import { marked } from 'marked'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const { digestReleaseNotesHtml } = tsxRequire('../../electron/shared/releaseNotesDigest.ts', import.meta.url)
const { buildWorld } = tsxRequire('../../tests/world/index.ts', import.meta.url)

const baseNotes = fs.readFileSync(path.join(repoRoot, 'docs/release-notes/v0.25.0.md'), 'utf8')
const withTelemetryFixes = baseNotes
  .replace(
    '## What changed',
    `## 靠你开着的数据反馈修好的\n\n- **连接报错定位不准**：自动归类并收起协议原文（#1839）\n- **设置弹窗切页跳高**：锁定固定高度外框（#1846）\n\n## What changed`,
  )
  .replace(
    '### Connecting models and seeing costs',
    `### Fixed thanks to your usage data\n\n- **Unclear connection errors**: Grouped into plain-language causes with collapsible raw details (#1839)\n- **Settings height jumping across tabs**: Locked dialog height and smooth scrolling (#1846)\n\n### Connecting models and seeing costs`,
  )
const parsedV025 = digestReleaseNotesHtml(marked.parse(withTelemetryFixes, { async: false }), '0.25.0')

const shotsRoot = process.env.EVIDENCE_DIR
  ? assertOutsideRepo(process.env.EVIDENCE_DIR)
  : makeTempDir('nomi-oloop-slice4-evidence-')
fs.mkdirSync(shotsRoot, { recursive: true })

const CJK = /[㐀-鿿]/
const failures = []

async function runLocale(locale) {
  const isEn = locale === 'en'
  const received = []
  const intake = createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      received.push({ url: req.url, body: Buffer.concat(chunks).toString('utf8') })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, ref: 'slice4-walk' }))
    })
  })
  await new Promise((resolve, reject) => { intake.once('error', reject); intake.listen(0, '127.0.0.1', resolve) })
  const port = intake.address().port
  const tempRoot = makeTempDir(`nomi-oloop-slice4-${locale}-`)
  const world = buildWorld({ rootDir: tempRoot, builtinSeeds: false, projects: [] })
  const settingsDir = world.settingsDir
  fs.writeFileSync(
    path.join(settingsDir, 'update-reminder.json'),
    JSON.stringify({
      version: 1,
      lastRunVersion: '0.24.1',
      dismissedBanners: [],
      pending: null,
      updatedCard: { fromVersion: '0.24.1', toVersion: '0.25.0', notes: [parsedV025] },
      pendingInstall: null,
    }),
  )

  const fixture = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir })
  let instance
  try {
    instance = await launchNomiApp({
      name: `oloop-slice4-${locale}`,
      world,
      hostConfigDir: path.join(tempRoot, 'host-config'),
      env: {
        NOMI_INTAKE_ENDPOINT: `http://127.0.0.1:${port}`,
        NOMI_INTAKE_TOKEN: 'slice4-walk-token',
      },
      initialLocalStorage: {
        'nomi:locale:v1': locale,
        'nomi:splash:v1': 'seen',
        'nomi:journey-tour:v1': 'seen',
        'nomi:canvas-gesture-hint:v1': 'seen',
      },
    })
    const { win } = instance
    await win.waitForFunction(() => Boolean(window.nomiDesktop?.settings?.telemetry))
    const shot = async (name) => {
      const target = path.join(shotsRoot, `${locale}-${name}.png`)
      await screenshotSettled(win, { path: target })
      console.log(`  · shot ${target}`)
    }

    // 1. 更新完成卡「靠你开着的数据反馈修好的」专节（项目库首页）
    const updatedCard = win.locator('[data-update-updated-card]').first()
    await expectVisible(updatedCard, `${locale} 更新完成卡应当出现`)
    const telemetryFixes = updatedCard.locator('[data-updated-telemetry-fixes]').first()
    await expectVisible(telemetryFixes, `${locale} 更新完成卡应展示靠数据反馈修好的专节`)
    const fixesTitle = uiText(locale, 'updateReminder.updated.telemetryFixesTitle')
    const telemetryHint = uiText(locale, 'updateReminder.updated.telemetrySettingsHint')
    const cardText = await updatedCard.innerText()
    expect(cardText).toContain(fixesTitle)
    expect(cardText).toContain(telemetryHint)
    if (isEn) expect(CJK.test(cardText), `英文更新卡混入中文：${cardText}`).toBe(false)
    await shot('01-updated-card')

    const updatedProof = await proveProbe(updatedCard, `${locale} 更新卡关闭前可见`)
    await clickOrFail(updatedCard.getByRole('button', { name: uiText(locale, 'common.close'), exact: true }).first(), `${locale} 点更新完成卡关闭`)
    await expectAbsent(updatedCard, { provenBy: updatedProof, message: `${locale} 点关闭后更新卡应消失` })

    // 2. T7：告知卡出现之前，事件只入本机队列、零出站请求
    const beforeConsent = await win.evaluate(() => window.nomiDesktop.settings.telemetry.get())
    expect(beforeConsent.disclosedAt, `${locale} 告知卡出现前 disclosedAt 必须为 null`).toBeNull()
    await win.evaluate(async () => {
      await window.nomiDesktop.telemetry.track({
        eventName: 'app.started',
        props: { os: 'darwin', arch: 'arm64', installAge: 'd0', appPatch: 0 },
      })
      await window.nomiDesktop.telemetry.track({
        eventName: 'agent.trajectory.submitted',
        props: {
          outcome: 'success',
          turnCount: 1,
          toolCalls: [{ tool: 'read_doc', args: { docId: 'd1' }, result: 'ok', durationBucket: 'lt-1s', retries: 0 }],
          messages: [{ role: 'user', text: 'secret prompt should stay local when contentEnabled=false' }],
        },
      })
    })
    expect(received.length, `${locale} 告知卡出现前禁止发出任何出站请求`).toBe(0)

    // 3. Agent 面板：空态先不弹告知卡 → 达成首次生成里程碑后出现 → 触发 markDisclosed 并外发不含对话的轨迹
    await createBlankProject(win)
    await ensureAgentPanelOpen(win)
    const consentCard = win.locator('[data-v4-block="consent"]').first()
    await expectCount(consentCard, 0, `${locale} 全新空白首屏不弹告知卡`)

    await win.evaluate(() => {
      localStorage.setItem('nomi:checklist:v1', JSON.stringify({ model: false, storyboard: false, generated: true, exported: false }))
      window.dispatchEvent(new StorageEvent('storage', { key: 'nomi:checklist:v1' }))
    })
    await expectVisible(consentCard, `${locale} 首次生成后出现告知卡`)
    const consentMode = await consentCard.getAttribute('data-v4-consent-mode')
    const consentText = await consentCard.innerText()
    const consentCollects = consentMode === 'us'
      ? uiText(locale, 'agentPanelV4.consent.collectsWithConversations')
      : uiText(locale, 'agentPanelV4.consent.collects')
    expect(consentText).toContain(consentCollects)
    expect(consentText).toContain(uiText(locale, 'agentPanelV4.consent.excludes'))
    if (isEn) expect(CJK.test(consentText), `英文告知卡混入中文：${consentText}`).toBe(false)
    await shot('02-consent-card')

    await expect.poll(async () => (await win.evaluate(() => window.nomiDesktop.settings.telemetry.get())).disclosedAt, { timeout: DEFAULT_TIMEOUT_MS }).not.toBeNull()
    if (consentMode === 'cn' || consentMode === 'us') {
      await expect.poll(() => received.length, { timeout: DEFAULT_TIMEOUT_MS }).toBeGreaterThan(0)
      if (consentMode === 'cn') {
        const trajectoryHits = received.filter((r) => r.url === '/v1/trajectories')
        for (const hit of trajectoryHits) {
          const parsed = JSON.parse(hit.body)
          expect(parsed.props?.messages, `${locale} 对话未勾时出站轨迹绝不许带 messages`).toBeUndefined()
        }
      }
    }

    // 4. 设置 › 通用 › 隐私与诊断：双开关联动 + 4 段真实告知
    if (consentMode === 'cn' || consentMode === 'us') {
      await clickOrFail(consentCard.locator('[data-v4-consent-settings]').first(), `${locale} 从告知卡去设置`)
    } else {
      await openSettings(win, { tab: 'general', label: `${locale} 打开设置通用` })
    }
    const telemetrySection = win.locator('[data-settings-section="telemetry"]').first()
    await expectVisible(telemetrySection, `${locale} 设置隐私与诊断可见`)
    await telemetrySection.scrollIntoViewIfNeeded()
    const disclosures = telemetrySection.locator('[data-telemetry-disclosures-slot="ready"]').first()
    await expectVisible(disclosures, `${locale} 4 段告知清单可见`)
    const sectionText = await telemetrySection.innerText()
    expect(sectionText).toContain(uiText(locale, 'settings.general.telemetry.neverCollectsValue'))
    expect(sectionText).toContain(uiText(locale, 'settings.general.telemetry.benefitsLine1'))
    expect(sectionText).toContain(uiText(locale, 'settings.general.telemetry.neverDoesValue'))
    expect(sectionText).toContain(uiText(locale, 'settings.general.telemetry.afterOffValue'))
    if (isEn) expect(CJK.test(sectionText), `英文设置隐私与诊断混入中文：${sectionText}`).toBe(false)

    const basicSwitch = telemetrySection.getByRole('switch', { name: uiText(locale, 'settings.general.telemetry.basicLabel'), exact: true })
    const conversationSwitch = telemetrySection.getByRole('switch', { name: uiText(locale, 'settings.general.telemetry.conversationLabel'), exact: true })
    const clickBasicSwitch = () => clickOrFail(telemetrySection.locator('[data-telemetry-slot="basic"] .mantine-Switch-track').first(), `${locale} 点击基础使用数据开关`)
    const clickConversationSwitch = () => clickOrFail(telemetrySection.locator('[data-telemetry-slot="conversation"] .mantine-Switch-track').first(), `${locale} 点击 Agent 对话内容开关`)
    if (!(await basicSwitch.isChecked())) await clickBasicSwitch()
    await expect(basicSwitch).toBeChecked()
    await expect(conversationSwitch).toBeEnabled()
    if (!(await conversationSwitch.isChecked())) await clickConversationSwitch()
    await expect(conversationSwitch).toBeChecked()
    await expect.poll(async () => await win.evaluate(() => window.nomiDesktop.settings.telemetry.get()), { timeout: DEFAULT_TIMEOUT_MS }).toMatchObject({
      enabled: true,
      contentEnabled: true,
    })
    await shot('03-settings-telemetry-both-on')

    // 关掉基础开关 → 对话开关一并关闭且置灰
    await clickBasicSwitch()
    await expect(basicSwitch).not.toBeChecked()
    await expect(conversationSwitch).not.toBeChecked()
    await expect(conversationSwitch).toBeDisabled()
    await expect.poll(async () => await win.evaluate(() => window.nomiDesktop.settings.telemetry.get()), { timeout: DEFAULT_TIMEOUT_MS }).toMatchObject({
      enabled: false,
      contentEnabled: false,
    })
    await shot('04-settings-telemetry-off')

    fixture.assertClean()
    expect(fixture.requests).toHaveLength(0)
    expect(fixture.images).toHaveLength(0)
    console.log(`✅ ${locale}: T7 + 告知卡 + 双开关 + 更新卡靠反馈修好专节 全通 → ${shotsRoot}`)
  } catch (error) {
    failures.push(`${locale}: ${error?.stack || error}`)
  } finally {
    await instance?.close?.().catch(() => undefined)
    await fixture?.close?.().catch(() => undefined)
    intake.close()
  }
}

for (const locale of ['zh-CN', 'en']) {
  await runLocale(locale)
}
if (failures.length) {
  console.error(failures.join('\n'))
  process.exit(1)
}
console.log(`PASS: oloop-slice4-disclosure.walk.mjs → ${shotsRoot}`)
