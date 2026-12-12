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
import { chooseAssistantModel, HISTORY_BUTTON, recorded, sendCreation, THREAD_MENU, waitForV4TurnIdle } from './agent-runtime-walk-support.mjs'
import { createAgentRuntimeFixture, FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import { clickOrFail, DEFAULT_TIMEOUT_MS, expect, expectAbsent, expectCount, expectVisible, proveProbe, screenshotSettled } from './_assert.mjs'
import { assertOutsideRepo } from './uiDriverOptions.mjs'
import { closeSettings, createBlankProject, ensureAgentPanelOpen } from './_shell.mjs'
import { uiText } from './full-walk/invariants.mjs'

import { marked } from 'marked'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const { digestReleaseNotesHtml } = tsxRequire('../../electron/shared/releaseNotesDigest.ts', import.meta.url)
const { trajectoryEnvelopeSchema } = tsxRequire('../../electron/shared/contracts/trajectorySubmission.ts', import.meta.url)
const { buildWorld } = tsxRequire('../../tests/world/index.ts', import.meta.url)

const currentVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version
const markdown = `# Nomi v${currentVersion} — 设置更稳定

## 靠你开着的数据反馈修好的

- 切换设置页时保持窗口高度

## What changed

More stable settings

### Fixed thanks to your usage data

- Keep the window height stable across settings tabs
`
const deterministicFixtureNote = digestReleaseNotesHtml(marked.parse(markdown, { async: false }), currentVersion)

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
      pending: { fromVersion: '0.24.1', toVersion: currentVersion, notes: [deterministicFixtureNote] },
      updatedCard: null,
      pendingInstall: null,
    }),
  )

  const fixture = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir })
  let instance
  try {
    instance = await launchNomiApp({
      name: `oloop-slice4-${locale}`,
      world,
      mainRequire: [path.join(repoRoot, 'tests/ux/oloop-slice4-country.cjs')],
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
    await expect(updatedCard).toHaveAttribute('data-update-updated-card', currentVersion)
    await expect(telemetryFixes).toContainText(isEn ? 'Keep the window height stable' : '切换设置页时保持窗口高度')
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
    const settings = () => win.evaluate(() => window.nomiDesktop.settings.telemetry.get())
    const summary = () => win.evaluate(() => window.nomiDesktop.settings.telemetry.summary())
    await expect.poll(settings, { timeout: DEFAULT_TIMEOUT_MS }).toMatchObject({
      regionMode: 'cn', migrationComplete: true, enabled: true, contentEnabled: false, disclosedAt: null, endpointConfigured: true,
    })
    await createBlankProject(win)
    await ensureAgentPanelOpen(win)
    await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL)
    const consentCard = win.locator('[data-v4-block="consent"]').first()
    await expectCount(consentCard, 0, `${locale} 全新空白首屏不弹告知卡`)

    const runTurn = async (prompt, answer) => {
      const turn = fixture.expectText({
        label: prompt,
        match: (body) => flattenRequestText(body).includes(prompt),
        reply: { type: 'text', text: answer },
      })
      await sendCreation(win, prompt)
      await recorded(turn.received, prompt)
      await waitForV4TurnIdle(win, { settledBy: win.getByText(answer, { exact: true }).first(), doneTimeout: DEFAULT_TIMEOUT_MS })
    }

    // 3. 首轮落定后轨迹已入队。告知卡只在空对话里挂载，点「新对话」才会展示。
    await runTurn(isEn ? 'Suggest an opening shot' : '建议一个开场镜头', isEn ? 'Start with a wide shot' : '用远景开场')
    await expect.poll(async () => (await summary()).pending.map((event) => event.eventName), {
      timeout: DEFAULT_TIMEOUT_MS,
    }).toContain('agent.trajectory.submitted')
    expect((await settings()).disclosedAt).toBeNull()
    expect(received.length, `${locale} 告知前禁止出站`).toBe(0)
    await clickOrFail(win.locator(HISTORY_BUTTON), `${locale} 打开对话列表`)
    await clickOrFail(win.locator(THREAD_MENU).getByRole('button', {
      name: uiText(locale, 'agentResident.newThread'), exact: true,
    }), `${locale} 新对话`)
    await expectVisible(consentCard, `${locale} 首轮完成后打开新对话应出现告知卡`)
    await expect(consentCard).toHaveAttribute('data-v4-consent-mode', 'cn')
    const consentText = await consentCard.innerText()
    expect(consentText).toContain(uiText(locale, 'agentPanelV4.consent.collects'))
    expect(consentText).toContain(uiText(locale, 'agentPanelV4.consent.excludes'))
    if (isEn) expect(CJK.test(consentText), `英文告知卡混入中文：${consentText}`).toBe(false)
    await shot('02-consent-card')

    await expect.poll(async () => (await settings()).disclosedAt, { timeout: DEFAULT_TIMEOUT_MS }).not.toBeNull()
    expect(await settings()).toMatchObject({ enabled: true, contentEnabled: false })
    const trajectories = () => received.filter((hit) => hit.url === '/v1/trajectories')
    await expect.poll(() => trajectories().length, { timeout: DEFAULT_TIMEOUT_MS }).toBeGreaterThan(0)
    await expect.poll(async () => (await summary()).pendingCount, { timeout: DEFAULT_TIMEOUT_MS }).toBe(0)
    const trajectoryHits = trajectories().map((hit) => trajectoryEnvelopeSchema.parse(JSON.parse(hit.body)))
    expect(trajectoryHits.length).toBeGreaterThan(0)
    for (const parsed of trajectoryHits) {
      expect(parsed.props.outcome).toBe('completed')
      expect(parsed.props?.messages, `${locale} 未勾选对话时禁止发送 messages`).toBeUndefined()
    }
    // 重放刚送达的合法载荷，排除因字段过期或关闭遥测而被拒的假阳性。
    const replay = await win.evaluate((props) => window.nomiDesktop.telemetry.track({
      eventName: 'agent.trajectory.submitted', props,
    }), trajectoryHits[0].props)
    expect(replay).toEqual({ queued: false })

    // 4. 设置 › 通用 › 隐私与诊断：双开关联动 + 4 段真实告知
    await clickOrFail(consentCard.locator('[data-v4-consent-settings]').first(), `${locale} 从告知卡去设置`)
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
    await expect(basicSwitch).toBeChecked()
    await expect(conversationSwitch).toBeEnabled()
    await expect(conversationSwitch).not.toBeChecked()
    await clickConversationSwitch()
    await expect(conversationSwitch).toBeChecked()
    await expect.poll(settings, { timeout: DEFAULT_TIMEOUT_MS }).toMatchObject({
      enabled: true,
      contentEnabled: true,
    })
    await shot('03-settings-telemetry-both-on')

    // 关掉基础开关 → 对话开关一并关闭且置灰
    const afterOff = received.length
    await clickBasicSwitch()
    await expect(basicSwitch).not.toBeChecked()
    await expect(conversationSwitch).not.toBeChecked()
    await expect(conversationSwitch).toBeDisabled()
    await expect.poll(settings, { timeout: DEFAULT_TIMEOUT_MS }).toMatchObject({
      enabled: false,
      contentEnabled: false,
    })
    await shot('04-settings-telemetry-off')

    await closeSettings(win)
    await runTurn(isEn ? 'Suggest a closing shot' : '建议一个收尾镜头', isEn ? 'End with a close-up' : '用特写收尾')
    expect((await summary()).pendingCount).toBe(0)
    await instance.close()
    instance = null
    expect(received.length - afterOff, `${locale} 关闭后直到退出都不再出站`).toBe(0)
    console.log(`  · ${locale} before=0 trajectories=${trajectoryHits.length} messages=absent replay.queued=${replay.queued} afterOff=${received.length - afterOff}`)

    fixture.assertClean()
    expect(fixture.requests).toHaveLength(2)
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
