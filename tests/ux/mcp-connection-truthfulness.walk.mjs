import { makeTempDir } from '../../scripts/_test-temp.mjs'
// R13/R16 走查：MCP 连接状态必须说真话（docs/plan/2026-09-14-mcp-connection-truthfulness.md）。
// 固定跑本分支开发构建；HOME 指向临时目录（宿主配置写在 HOME 下，绝不能碰真机）。
//
// 用户旅程，四件此前都在说谎的事：
//   ① 只是打开「设置 → 自动化与权限 → 管理连接」两次，宿主配置**一个字节都不许变**（此前读路径写盘）；
//   ② 没装的助手不出现在一键列表里，目录也不会被凭空建出来（此前 pi 是 stub 假项）；
//   ③ 配置里的 NOMI_SETTINGS_DIR 指向一个已删除的 profile → 卡上说「配置需要更新」而不是绿灯，
//      「升级接入」一键指回当前 profile（此前照样判绿，助手连上的是空白 Nomi）；
//   ④ 「其他客户端 · 复制通用配置」进剪贴板的是独立签名的 generic 条目（此前带着 Claude Code 的签名）；
//   ⑤ 「允许自动发起制作」开关就在客户端卡里，翻它改的是 automationPolicy.trustedHosts。
//
// 用法：node tests/ux/mcp-connection-truthfulness.walk.mjs [--shots-out=<dir>]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { expect } from '@playwright/test'
import { launchNomiApp } from './_launchApp.mjs'
import { isolatedMcpPort } from './_mcpConnectionPort.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { clickOrFail, screenshotSettled, proveProbe, expectAbsent } from './_assert.mjs'
import { closeSettings, createBlankProject, settingsDialog } from './_shell.mjs'
import { repoRoot } from './_mcpJourney.mjs'

const shotsDir = path.resolve(process.argv.find((arg) => arg.startsWith('--shots-out='))?.split('=').slice(1).join('=')
  || 'tests/ux/shots/mcp-connection-truthfulness')
fs.mkdirSync(shotsDir, { recursive: true })
const tempRoot = makeTempDir('nomi-mcp-truth-walk-')
const testHome = path.join(tempRoot, 'home')
// 安装痕迹：Claude Code / Codex / Cursor 「已安装」，WorkBuddy 没装。
for (const marker of ['.claude', '.codex', '.cursor']) fs.mkdirSync(path.join(testHome, marker), { recursive: true })
const claudeJson = path.join(testHome, '.claude.json')
const codexToml = path.join(testHome, '.codex', 'config.toml')
const cursorJson = path.join(testHome, '.cursor', 'mcp.json')
const workbuddyDir = path.join(testHome, '.workbuddy')
// 已有内容：别人的 server + Claude Code 自己的字段，必须原样保留。
fs.writeFileSync(claudeJson, JSON.stringify({ oauthAccount: { keep: 'me' }, mcpServers: { other: { command: '/fixture/other' } } }, null, 2))
fs.writeFileSync(codexToml, '[mcp_servers.other]\ncommand = "x"\n\n[projects."/opt/example"]\ntrust_level = "trusted"\n')
const digest = (file) => (fs.existsSync(file) ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : 'absent')
const digests = () => ({ claude: digest(claudeJson), codex: digest(codexToml), cursor: digest(cursorJson), workbuddy: fs.existsSync(workbuddyDir) })

let launched
async function snap(win, name) {
  const target = path.join(shotsDir, `${name}.png`)
  await screenshotSettled(win, { path: target })
  console.log(`shot ${target}`)
}
async function openMcpPanel(win) {
  await win.evaluate(() => window.dispatchEvent(new CustomEvent('nomi-open-settings', {
    detail: { tab: 'automation', section: 'automation' },
  })))
  const settings = settingsDialog(win)
  await expect(settings).toBeVisible()
  await clickOrFail(settings.locator('[data-settings-action="manage-mcp-connections"]'), 'Manage MCP connections')
  const panel = settings.locator('[data-settings-section="mcp-assistant-connections"]')
  await expect(panel).toBeVisible()
  return { settings, panel }
}
// 第 4 段起「已连通 X」换成连接状态框：助手没来过时是「已写入配置」框，Nomi 自己实连通的证据是框里那一行。
const verifiedLine = (panel) => panel.locator('[data-assistant-status="written"] [data-assistant-verified]')
const trustedHosts = (win) => win.evaluate(async () => (await window.nomiDesktop.settings.automationPolicy.get()).trustedHosts)

try {
  const mcpPort = await isolatedMcpPort()
  launched = await launchNomiApp({
    name: 'mcp-connection-truthfulness', tempRoot,
    env: { HOME: testHome, USERPROFILE: testHome, APPDATA: path.join(testHome, 'AppData', 'Roaming'), NOMI_MCP_HTTP_PORT: mcpPort }, settleMs: 0,
    // 屏外运行：窗口挪到任何屏幕之外、不可聚焦，不打扰正在用电脑的人。
    mainRequire: [path.join(repoRoot, 'tests', 'ux', '_quietWalk.cjs')],
    initialLocalStorage: {
      'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen',
      'nomi:canvas-gesture-hint:v1': 'seen', 'nomi.onboarding.scene3dCoach.v1': 'seen',
      'nomi:locale:v1': 'zh-CN', 'nomi-color-scheme': 'light',
    },
  })
  const { app, win } = launched
  await win.setViewportSize({ width: 1180, height: 820 })
  await createBlankProject(win, 'New blank project')

  // ① 读路径零写盘：开两次，字节不变；③ 没装的 WorkBuddy 不在列表、目录没被建出来。
  const before = digests()
  let { panel } = await openMcpPanel(win)
  await expect(panel.getByText('Claude Code', { exact: true }).last()).toBeVisible()
  await expectAbsent(panel.getByText('WorkBuddy', { exact: true }), {
    provenBy: await proveProbe(panel.getByText('Claude Code', { exact: true }), 'Detected client appears in MCP settings'),
    message: 'Undetected WorkBuddy is absent',
  })
  await expect(panel.getByRole('button', { name: /一键接入 Claude Code|Connect to Claude Code/ })).toBeVisible()
  await snap(win, 'zh-light-01-before-connect')
  await closeSettings(win)
  ;({ panel } = await openMcpPanel(win))
  await expect(panel.getByRole('button', { name: /一键接入 Claude Code|Connect to Claude Code/ })).toBeVisible()
  assert.deepEqual(digests(), before, 'opening the MCP page must not write any host config')
  assert.equal(before.workbuddy, false, 'undetected client must not get a directory created')

  // ④ 通用配置只带自己的签名。
  await clickOrFail(panel.locator('[data-assistant-generic-copy]'), 'Copy generic configuration')
  await expect(panel.locator('[data-assistant-generic-copy]')).toHaveText(/已复制|Copied/)
  const generic = JSON.parse(await app.evaluate(({ clipboard }) => clipboard.readText()))
  assert.ok(generic.mcpServers?.nomi?.command, 'generic snippet must be an mcpServers.nomi entry')
  assert.equal(generic.mcpServers.nomi.env.NOMI_MCP_CLIENT, 'generic')
  assert.ok(generic.mcpServers.nomi.env.NOMI_MCP_CLIENT_PROOF)
  assert.ok(!(await trustedHosts(win)).includes('generic'))
  await snap(win, 'zh-light-02-generic-copied')

  // 接入 Claude Code（HOME 是临时目录，写的是临时文件）：别人的字段原样保留；⑤ 开关就在卡里。
  await clickOrFail(panel.getByRole('button', { name: /一键接入 Claude Code|Connect to Claude Code/ }), 'Connect Claude Code')
  await expect(verifiedLine(panel)).toBeVisible({ timeout: stationTimeout({ operations: 2 }) })
  const verifiedProof = await proveProbe(verifiedLine(panel), 'Healthy Claude Code connection shows the handshake')
  const afterConnect = JSON.parse(fs.readFileSync(claudeJson, 'utf8'))
  assert.deepEqual(afterConnect.oauthAccount, { keep: 'me' })
  assert.deepEqual(afterConnect.mcpServers.other, { command: '/fixture/other' })
  assert.equal(afterConnect.mcpServers.nomi.env.NOMI_MCP_CLIENT, 'claude')
  assert.equal(afterConnect.mcpServers.nomi.env.NOMI_MCP_HTTP_PORT, mcpPort)
  assert.ok(afterConnect.mcpServers.nomi.env.NOMI_MCP_CLIENT_PROOF !== generic.mcpServers.nomi.env.NOMI_MCP_CLIENT_PROOF)
  assert.equal(digest(codexToml), before.codex, 'connecting Claude Code must not touch the Codex config')
  const trustRow = panel.locator('[data-assistant-trust-row="claude"]')
  await expect(trustRow).toBeVisible()
  const trustSwitch = trustRow.locator('input[type="checkbox"]')
  await expect(trustSwitch).toBeChecked()
  await snap(win, 'zh-light-03-connected-trusted')
  await clickOrFail(trustRow.locator('label').first(), 'Trust switch (off)')
  await expect.poll(() => trustedHosts(win), { timeout: stationTimeout({ operations: 1 }) }).not.toContain('claude')
  await expect(trustSwitch).not.toBeChecked()
  await snap(win, 'zh-light-04-connected-untrusted')
  await clickOrFail(trustRow.locator('label').first(), 'Trust switch (on)')
  await expect.poll(() => trustedHosts(win), { timeout: stationTimeout({ operations: 1 }) }).toContain('claude')
  await closeSettings(win)

  // ② 配置指向已删除的 profile → 不是绿灯，是「需要更新」；升级接入指回当前 profile。
  const written = JSON.parse(fs.readFileSync(claudeJson, 'utf8'))
  const currentProfile = written.mcpServers.nomi.env.NOMI_SETTINGS_DIR
  written.mcpServers.nomi.env.NOMI_SETTINGS_DIR = path.join(tempRoot, 'deleted-profile-20260913')
  fs.writeFileSync(claudeJson, JSON.stringify(written, null, 2))
  ;({ panel } = await openMcpPanel(win))
  await expect(panel.locator('[data-assistant-broken="launcher-broken"]')).toBeVisible() // board:McpConnectionStatus/box.broken
  await expect(panel.locator('[data-assistant-primary]')).toBeVisible() // 通栏主按钮 · board:McpConnectionStatus/actions.light-row
  await expectAbsent(verifiedLine(panel), {
    provenBy: verifiedProof,
    message: 'Broken profile cannot claim a verified connection',
  })
  await snap(win, 'zh-light-05-stale-profile')
  await clickOrFail(panel.getByRole('button', { name: /升级接入 Claude Code|Upgrade Claude Code connection/ }), 'Upgrade connection')
  await expect(verifiedLine(panel)).toBeVisible({ timeout: stationTimeout({ operations: 2 }) })
  assert.equal(JSON.parse(fs.readFileSync(claudeJson, 'utf8')).mcpServers.nomi.env.NOMI_SETTINGS_DIR, currentProfile)
  await snap(win, 'zh-light-06-repaired')

  // 有效的另一份 profile 不冒充损坏，不在打开面板时启动或改写；只由用户切换。
  await closeSettings(win)
  const elsewhere = JSON.parse(fs.readFileSync(claudeJson, 'utf8'))
  const otherProfile = path.join(tempRoot, 'another-existing-profile')
  fs.mkdirSync(otherProfile)
  elsewhere.mcpServers.nomi.env.NOMI_SETTINGS_DIR = otherProfile
  const elsewhereBytes = JSON.stringify(elsewhere, null, 2)
  fs.writeFileSync(claudeJson, elsewhereBytes)
  ;({ panel } = await openMcpPanel(win))
  await expect(panel.locator('[data-assistant-elsewhere]')).toBeVisible() // board:McpConnectionStatus/box.elsewhere
  await expect(panel.getByText(elsewhere.mcpServers.nomi.command, { exact: true })).toBeVisible()
  await expect(panel.getByText(otherProfile, { exact: true })).toBeVisible()
  await expect(panel.getByRole('button', { name: '切到这一份', exact: true })).toBeVisible()
  await snap(win, 'zh-light-07-elsewhere')
  assert.equal(fs.readFileSync(claudeJson, 'utf8'), elsewhereBytes)
  await closeSettings(win)
  await win.evaluate(() => window.localStorage.setItem('nomi:locale:v1', 'en'))
  await win.reload()
  await expect(win.getByRole('navigation', { name: /Switch workspace|切换工作区/ })).toBeVisible({ timeout: stationTimeout({ operations: 2 }) })
  ;({ panel } = await openMcpPanel(win))
  await expect(panel.locator('[data-assistant-elsewhere]')).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Switch to this Nomi', exact: true })).toBeVisible()
  await snap(win, 'en-light-08-elsewhere')
  assert.equal(fs.readFileSync(claudeJson, 'utf8'), elsewhereBytes)
  await clickOrFail(panel.getByRole('button', { name: 'Switch to this Nomi', exact: true }), 'Switch to this Nomi')
  await expect(verifiedLine(panel)).toBeVisible({ timeout: stationTimeout({ operations: 2 }) })
  assert.equal(JSON.parse(fs.readFileSync(claudeJson, 'utf8')).mcpServers.nomi.env.NOMI_SETTINGS_DIR, currentProfile)
  assert.equal(fs.readFileSync(`${claudeJson}.nomi-backup`, 'utf8'), elsewhereBytes)
  assert.equal(digest(codexToml), before.codex)
  await snap(win, 'en-light-09-switched')

  // 撤销：别人的字段回到原样。
  await clickOrFail(panel.getByRole('button', { name: /撤销接入|Remove connection/ }), 'Disconnect Claude Code')
  // 撤销多了一步就地确认：点「撤销」才真撤；先取消一次，配置不许动。
  await clickOrFail(panel.locator('[data-assistant-revoke-cancel]'), 'Cancel disconnect')
  assert.equal(JSON.parse(fs.readFileSync(claudeJson, 'utf8')).mcpServers.nomi.env.NOMI_MCP_CLIENT, 'claude', 'cancelling the revoke must not touch the config')
  await clickOrFail(panel.getByRole('button', { name: /撤销接入|Remove connection/ }), 'Disconnect Claude Code again')
  await clickOrFail(panel.locator('[data-assistant-revoke-confirm]'), 'Confirm disconnect') // board:McpConnectionStatus/revoke.confirm
  await expect(panel.getByRole('button', { name: /一键接入 Claude Code|Connect to Claude Code/ })).toBeVisible() // board:McpConnectionStatus/box.none
  const afterDisconnect = JSON.parse(fs.readFileSync(claudeJson, 'utf8'))
  assert.deepEqual(afterDisconnect, { oauthAccount: { keep: 'me' }, mcpServers: { other: { command: '/fixture/other' } } })
  assert.equal(fs.existsSync(workbuddyDir), false)
  console.log('MCP CONNECTION TRUTHFULNESS WALK PASS: no writes on read, undetected client hidden, stale profile not green, generic proof isolated, trust switch inline')
} finally {
  if (launched) await launched.close()
  fs.rmSync(tempRoot, { recursive: true, force: true })
}
