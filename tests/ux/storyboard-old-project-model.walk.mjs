#!/usr/bin/env node
// 真实用户任务：0.26.0 存下的分镜，升级后打开接着做，花钱前看得见会用哪个型号、哪一家、多少钱。
//   bare：镜头只记着型号（MiniMax H3），没记哪一家，而 APIMart 和秘塔都接着。打开不改项目文件；「生成」上写着按他排的顺序会用的那家和价；
//         点一次只发一次，发给写着的那家；点了以后画布节点才记下哪一家。
//   gone：镜头记着秘塔，秘塔后来断开了。直说「现在没接」并给「换一家」；不替他换、点不动生成；他挑了 APIMart 再点，发一次给 APIMart。
// 项目是 0.26.0 自己的存盘代码写的（tests/fixtures/old-user-data/projects/v0.26.0-storyboard-*，生成器 zzStoryboardGen）。
// 供应商是本机假的，真地址全部改道，一分钱不花。
//   pnpm run build && NOMI_WALK_OUT=<目录> node tests/ux/storyboard-old-project-model.walk.mjs     # NOMI_WALK_LOCALE=en 走英文
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { copyOldUserData, OLD_USER_DATA_ROOT } from '../world/oldUserData.mjs'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { buildWorld } from './_world.mjs'
import { createAgentRuntimeFixture, FIXTURE_APIMART_API_KEY } from './agent-runtime-fixture.mjs'
import { clickOrFail, expect, expectAbsent, proveProbe, screenshotSettled } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { collapseAgentPanel, switchWorkspace } from './_shell.mjs'
import { uiTextWith } from './full-walk/invariants.mjs'

const locale = process.env.NOMI_WALK_LOCALE === 'en' ? 'en' : 'zh-CN'
const out = walkEvidenceDir({ configured: process.env.NOMI_WALK_OUT })
const timeout = stationTimeout({ operations: 5 })
const MODEL = 'MiniMax-H3'
const METASO = locale === 'en' ? 'Metaso AI' : '秘塔 AI'
const NAME = { apimart: 'APIMart', metaso: METASO }
/** 自动保存有去抖：等过它再量，才量得到「本来会写的那一笔」。 */
const SAVE_SETTLE_MS = 3000
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

async function runCase(name, connected) {
  const root = fs.realpathSync(makeTempDir(`nomi-old-project-model-${name}-`))
  const evidence = path.join(out, locale, name)
  fs.mkdirSync(evidence, { recursive: true })
  const settings = path.join(root, 'fixture-settings')
  const fixture = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir: settings, userDataDir: path.join(root, 'user-data'), appName: 'nomi', generationProvider: 'apimart' })
  const key = JSON.parse(fs.readFileSync(path.join(settings, 'model-catalog.json'), 'utf8')).apiKeysByVendor.apimart
  const world = await buildWorld({ rootDir: root, projects: [], encryptedApiKeys: Object.fromEntries(connected.map((vendorKey) => [vendorKey, { ...key, vendorKey }])) })

  // 老项目原样放回它记着的那个位置，再登记进「最近的项目」。
  const source = path.join(OLD_USER_DATA_ROOT, 'projects', `v0.26.0-storyboard-${name === 'bare' ? 'bare-model' : 'vendor-gone'}`)
  const manifest = JSON.parse(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8'))
  const folder = path.join(world.projectsDir, 'old-project')
  copyOldUserData(path.join(source, 'project'), folder, JSON.stringify(root).slice(1, -1))
  const projectFile = path.join(folder, '.nomi', 'project.json')
  const saved = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
  fs.writeFileSync(path.join(world.settingsDir, 'recent-workspaces.json'), JSON.stringify([{ id: saved.id, name: saved.name, rootPath: folder, lastOpenedAt: 1, missing: false, source: 'folder' }]))
  const report = { name, locale, release: manifest.release, sourceCommit: manifest.sourceCommit, steps: [] }
  const note = (step, value) => { report.steps.push({ step, value }); console.log(name, locale, step, JSON.stringify(value)) }
  const before = sha(projectFile)
  let app, win
  try {
    ;({ app, win } = await launchNomiApp({
      name: `storyboard-old-project-model-${name}-${locale}`, world, settleMs: 0,
      initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi-color-scheme': 'light', 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen' },
      mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs')],
      args: ['--no-proxy-server'],
      env: {
        NOMI_WALK_ALLOW_ORIGINS: '', NOMI_TEST_NETWORK_GUARD: '1', NOMI_WALK_NET_LOG: path.join(evidence, 'network.jsonl'), NOMI_DISABLE_AUTO_UPDATE: '1',
        NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify(['https://api.apimart.ai', 'https://metaso.cn'].map((from) => ({ from, to: fixture.baseURL }))),
        NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: fixture.baseURL,
        NOMI_E2E_PRODUCTION_FIXTURE: '0', NOMI_E2E_FIXTURE_BASE_URL: fixture.baseURL, NOMI_E2E_FIXTURE_API_KEY: FIXTURE_APIMART_API_KEY,
      },
    }))
    const snap = (file) => screenshotSettled(win, { path: path.join(evidence, `${file}.png`) })
    const row = (index) => win.locator(`[data-storyboard-editor="true"] [data-storyboard-row="${index}"]`)
    const send = (index) => row(index).getByRole('button', { name: uiTextWith(locale, 'storyboardEditor.frame.generateAria', { index }) })
    const nodes = () => JSON.parse(fs.readFileSync(projectFile, 'utf8')).payload.generationCanvas.nodes
    const card = win.locator('[data-project-card]', { hasText: saved.name }).first()
    await expect(card).toBeVisible({ timeout })
    await card.dblclick()
    await switchWorkspace(win, 'creation')
    await collapseAgentPanel(win)
    await openStoryboardEditor(win, manifest.designId)
    await expect(row(1)).toBeVisible({ timeout })
    const settledOnDisk = async (message) => { await win.waitForTimeout(SAVE_SETTLE_MS); expect(sha(projectFile), message).toBe(before) }

    if (name === 'bare') {
      await expect(send(1)).toBeEnabled({ timeout })
      await expect(send(1)).toContainText(`${NAME.apimart} ·`, { timeout })
      note('default-order', await row(1).innerText())
      await snap('01-opened')
      // 他把秘塔排到前面：钮上跟着换成秘塔，还没点就不发、不写盘。
      const order = (orderedVendorKeys) => win.evaluate((keys) => window.nomiDesktop.settings.vendorPreference.set({ schemaVersion: 1, orderedVendorKeys: keys }), orderedVendorKeys)
      await order(['metaso', 'apimart'])
      await win.reload()
      await openProjectAgain()
      await expect(send(1)).toContainText(`${NAME.metaso} ·`, { timeout })
      note('metaso-first', await row(1).innerText())
      await snap('02-metaso-first')
      await order(['apimart', 'metaso'])
      await win.reload()
      await openProjectAgain()
      await expect(send(1)).toContainText(`${NAME.apimart} ·`, { timeout })
      await settledOnDisk('没点之前，老项目一个字不写')
    } else {
      const line = row(1).locator('[data-storyboard-model-not-connected]')
      const told = await proveProbe(line, '那家没接时行下说「现在没接」', timeout)
      await expect(line).toContainText(NAME.metaso)
      await expect(send(1)).toBeDisabled()
      note('not-connected', await row(1).innerText())
      await snap('01-not-connected')
      await settledOnDisk('那家没接：只说，不替他换、不写盘')
      await clickOrFail(row(1).locator('[data-storyboard-switch-provider]'), '点「换一家」')
      const options = win.locator('[role="option"]:visible')
      await expect(options).not.toHaveCount(0)
      await snap('02-switch-menu')
      const texts = (await options.allTextContents()).map((text) => text.trim())
      const at = texts.findIndex((text, index) => index > 0 && text.startsWith('MiniMax H3'))
      expect(at, `同一个型号别家接着的那一行，就在原来那行下面：${JSON.stringify(texts)}`).toBe(1)
      await options.nth(at).click()
      await expectAbsent(line, { provenBy: told, message: '换好了一家，那句就收走' }, timeout)
      await expect(send(1)).toBeEnabled({ timeout })
      note('switched', await row(1).innerText())
      await snap('03-switched')
    }
    expect(fixture.videos).toHaveLength(0)
    await clickOrFail(send(1), '点第 1 镜「生成」')
    await expect.poll(() => fixture.videos.length, { timeout, message: '点了才发，发给写着的那家' }).toBe(1)
    expect(fixture.videos[0].body.model).toBe(MODEL)
    await expect.poll(() => nodes().find((node) => node.meta?.shotId)?.meta?.modelVendor, { timeout, message: '点了以后节点才记下哪一家' }).toBe('apimart')
    // 本机假供应商默认压着视频返回 processing；确认受理且节点写下哪一家后再放行出片。
    fixture.releaseVideos()
    await expect.poll(() => nodes().find((node) => node.meta?.shotId)?.status, { timeout, message: '那一镜真的落回来' }).toBe('success')
    expect(fixture.videos, '点一次只发一次').toHaveLength(1)
    note('sent', { body: fixture.videos[0].body, node: nodes().find((node) => node.meta?.shotId)?.meta })
    await snap('04-sent')
    report.passed = true

    async function openProjectAgain() {
      // 刷新后可能回项目库，也可能直接回到这个项目里（停在哪一页都行）：两种都走到那张分镜表。
      const again = win.locator('[data-project-card]', { hasText: saved.name }).first()
      await expect(again.or(win.locator('[data-mode="creation"]')).first()).toBeVisible({ timeout })
      if (await again.isVisible()) await again.dblclick()
      await switchWorkspace(win, 'creation')
      if (!(await row(1).isVisible())) await openStoryboardEditor(win, manifest.designId)
      await expect(row(1)).toBeVisible({ timeout })
    }
  } catch (error) {
    report.error = String(error.stack ?? error)
    if (win && !win.isClosed()) await screenshotSettled(win, { path: path.join(evidence, '99-error.png') }).catch(() => {})
    throw error
  } finally {
    if (app) await app.close().catch(() => {})
    report.sent = fixture.videos.map((row) => row.body)
    report.unexpected = fixture.unexpected
    fs.writeFileSync(path.join(evidence, 'report.json'), JSON.stringify(report, null, 2))
    await fixture.close()
  }
}

const cases = { bare: ['apimart', 'metaso'], gone: ['apimart'] }
for (const [name, connected] of Object.entries(cases)) if (!process.env.NOMI_OLD_CASE || process.env.NOMI_OLD_CASE === name) await runCase(name, connected)
