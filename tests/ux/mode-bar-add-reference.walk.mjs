import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 生成框「+」走查（协调 2026-11-12 拍板 A：删掉手动切方式之后「+」的倒退，不修不能合）。**零额度**（全程不点生成）。
//
// 用户现场：文生视频的空镜头点「+」上传一段音频 → 被拒「这个位置只收图片、视频」（「+」走的是建画布卡的旧入口）；
// 图生视频放了首帧之后「+」不见了，想再放一张没地方点。以前靠面板里手动切方式绕过去，那个开关删掉之后这条路就断了，
// 而本该拦它的那几份走查点的正是被删掉的开关，早就不跑了。
//
// 这份走查按真实路径点：新建项目 → 视频节点 → Seedance 2.0 → 「+」→ 上传本地文件，读底栏方式格。中文、英文各走一遍：
//   ① 空节点「+」给的类别里有音频，上传一段音频 → 方式格自己变成全能参考；
//   ② 「+」加的 @ 不改成帧。明确填首帧后仍能点「+」加第二张，另用没有 @ 的两张图核首尾帧。
// 截图进 tests/ux/shots/mode-bar-add-reference/（每张都要人眼 Read 过）。
//
// 用法：node tests/ux/mode-bar-add-reference.walk.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchNomiApp } from './_launchApp.mjs'
import { buildPng } from './_mcpL2Fixture.mjs'
import { DEFAULT_TIMEOUT_MS, expect, expectAbsent, expectVisible, clickOrFail, proveProbe, screenshotSettled } from './_assert.mjs'
import { composerPlus, plusFileInput } from './_composerPlus.mjs'
import { canvasAddBar, newProjectEntry } from './_shell.mjs'
import { closeModeMenu, modeName, openModeMenu, pickMode, readModeCell } from './_modeMenu.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/mode-bar-add-reference')
fs.rmSync(shotsDir, { recursive: true, force: true })
fs.mkdirSync(shotsDir, { recursive: true })

const tempRoot = makeTempDir('nomi-mode-bar-add-')
const userDataDir = path.join(tempRoot, 'user-data')
const projectsDir = path.join(tempRoot, 'projects')
fs.mkdirSync(projectsDir, { recursive: true })

/** 最小合法 WAV（真文件，走真上传管线）。 */
function writeTinyWav(target) {
  const data = Buffer.alloc(1600)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8); header.write('fmt ', 12)
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(8000, 24)
  header.writeUInt32LE(16000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(data.length, 40)
  fs.writeFileSync(target, Buffer.concat([header, data]))
}
const wav = path.join(tempRoot, 'voice.wav')
writeTinyWav(wav)
const pngA = path.join(tempRoot, 'frame-a.png')
const pngB = path.join(tempRoot, 'frame-b.png')
fs.writeFileSync(pngA, buildPng(1, 1, [20, 120, 200, 255]))
// 第二张要是另一张图：同样的字节导入后是同一个地址，会被当成「已经放过」静默跳过。
fs.writeFileSync(pngB, buildPng(1, 1, [210, 65, 50, 255]))

const { app, win } = await launchNomiApp({
  name: 'mode-bar-add-reference', userDataDir, settingsDir: userDataDir, projectsDir,
  syntheticCredentialStorage: true, args: ['--no-proxy-server'], settleMs: 0,
})

let passed = 0
const record = (label) => { passed += 1; console.log(`  ✓ ${label}`) }
const shot = (name) => screenshotSettled(win, { path: path.join(shotsDir, `${name}.png`) })
const composer = win.locator('.generation-canvas-v2-node__composer').first()
const plus = () => composerPlus(composer)

async function newSeedanceNode(locale) {
  await clickOrFail(canvasAddBar(win).locator('button[data-node-kind="video"]'), '工具条「视频」')
  // 新节点落在视口外时画布给一颗「新节点在下方 ↓」的提示：点它把镜头带过去（和用户一样），否则生成框在屏外点不到。
  const arrival = win.locator('button[data-canvas-arrival-hint]').first()
  if (await arrival.waitFor({ state: 'visible', timeout: 2500 }).then(() => true, () => false)) { await arrival.click(); await win.waitForTimeout(900) }
  await expectVisible(composer, '视频节点的生成框出现')
  await clickOrFail(composer.locator('[data-node-composer-footer] [data-bar-segment="model-params"] button').first(), '底栏模型格')
  const options = win.locator('[role="option"]:visible')
  await expect(options, '模型下拉点开了却一个选项都没有').not.toHaveCount(0)
  const texts = (await options.allTextContents()).map((t) => t.trim())
  const index = texts.findIndex((t) => t.startsWith('Seedance 2.0'))
  if (index < 0) throw new Error(`WALK FAIL: 模型下拉里没有 Seedance 2.0：${JSON.stringify(texts)}`)
  await options.nth(index).click()
  await expect.poll(() => readModeCell(composer, locale), { message: '新节点的方式格应是文生视频' }).toBe(modeName(locale, 'text'))
}

/** 点「+」走到上传那一步，返回上传口和它的 accept（=「+」给的类别）。 */
async function openPlus() {
  const input = await plusFileInput(composer, '参考行的「+」')
  return { input, accept: (await input.getAttribute('accept')) ?? '' }
}

// 空节点不能先切帧方式。「+」会插入 @，这里把本地图片拖到生成框的参考行，再明确选择帧。
async function pickFrames(locale, kind, files, mentionProof) {
  const row = composer.locator('[data-reference-row]')
  await row.drop({ files })
  await expect(row.locator('[data-asset-tile="image"]')).toHaveCount(files.length, { timeout: DEFAULT_TIMEOUT_MS })
  await expectAbsent(composer.locator('[data-asset-mention]'), { provenBy: mentionProof, message: '拖入图片不应插入 @ 引用' })
  await pickMode(win, composer, locale, kind)
  await expect.poll(() => readModeCell(composer, locale), { message: '选择帧方式后，底栏应显示所选方式' }).toBe(modeName(locale, kind))
  for (const index of files.keys()) {
    const slot = row.locator('[data-asset-slot]').nth(index)
    await expect(slot.locator('[data-asset-tile="image"]')).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  }
}

async function scenario(lang, locale) {
  // ① 文生视频的空节点：「+」在，给的类别里有音频；放一段音频 → 全能参考。
  await newSeedanceNode(locale)
  await expectVisible(plus(), '文生视频的空节点也有「+」')
  // 空节点「试试」只列点了真有事、点完还成立的项（验收 2026-11-12 B：「文生视频」那项点了没反应，删掉）。
  const tryProof = await proveProbe(win.locator('[data-node-try-recipe]'), '空节点上「试试」的项')
  const tryIds = await win.locator('[data-node-try-recipe]').evaluateAll((els) => els.map((el) => el.getAttribute('data-node-try-recipe')))
  if (JSON.stringify(tryIds) !== JSON.stringify(['video.firstFrame', 'video.firstLast'])) throw new Error(`WALK FAIL: Seedance 空节点「试试」应只列首帧、首尾帧两项，实际 ${JSON.stringify(tryIds)}`)
  record(`${lang} · 空节点「试试」只列 ${tryIds.join(' / ')}`)
  const empty = await openPlus()
  if (!/audio/.test(empty.accept) || !/image/.test(empty.accept) || !/video/.test(empty.accept)) throw new Error(`WALK FAIL: 空节点「+」给的类别应含图 / 视频 / 音频，实际 accept=${empty.accept}`)
  record(`${lang} · 文生视频空节点「+」给图 / 视频 / 音频（accept=${empty.accept}）`)
  await shot(`${lang}-01-text-plus-picker`)
  await empty.input.setInputFiles(wav)
  await expect.poll(async () => {
    const [mode, tiles, mentions] = await Promise.all([
      readModeCell(composer, locale),
      composer.locator('[data-reference-row] [data-asset-tile]').evaluateAll(items => items.map(item => item.dataset.assetTile)),
      composer.locator('[data-asset-mention]').count(),
    ])
    return { mode, tiles, mentions }
  }, { message: '上传一次音频，参考行和提示词各有一处，方式切成全能参考', timeout: DEFAULT_TIMEOUT_MS })
    .toEqual({ mode: modeName(locale, 'reference'), tiles: ['audio'], mentions: 1 })
  record(`${lang} · 「+」上传音频 → 方式格「${modeName(locale, 'reference')}」`)
  await shot(`${lang}-02-audio-to-reference`)

  // ② + 上传会插入 @，不可把引用悄悄改作帧。
  await newSeedanceNode(locale)
  const first = await openPlus()
  await first.input.setInputFiles(pngA)
  await expect.poll(() => readModeCell(composer, locale), { message: '放了一张图后方式格应离开文生视频', timeout: DEFAULT_TIMEOUT_MS }).not.toBe(modeName(locale, 'text'))
  const mentions = composer.locator('[data-asset-mention]')
  const images = composer.locator('[data-reference-row] [data-asset-tile="image"]')
  await expect(mentions).toHaveCount(1)
  await expect(images).toHaveCount(1)
  await win.keyboard.press('Escape')
  const blocked = await openModeMenu(win, composer, locale)
  await closeModeMenu(win)
  const reason = uiText(locale, 'generationCommon.modeMenu.editMentionsFirst')
  expect(blocked.find(row => row.name === modeName(locale, 'image'))).toMatchObject({ disabled: true, description: reason })
  await expect(mentions).toHaveCount(1)

  const mentionProof = await proveProbe(mentions, '「+」上传插入了 @ 引用')
  await newSeedanceNode(locale)
  const emptyRows = await openModeMenu(win, composer, locale)
  await closeModeMenu(win)
  for (const [kind, count] of [['image', 1], ['firstLast', 2]]) {
    expect(emptyRows.find(row => row.name === modeName(locale, kind))).toMatchObject({
      disabled: true, description: uiTextWith(locale, 'generationCommon.modeMenu.needImages', { count }),
    })
  }
  await pickFrames(locale, 'image', [pngA], mentionProof)
  await expect.poll(() => readModeCell(composer, locale)).toBe(modeName(locale, 'image'))
  await expectVisible(plus(), '图生视频放了首帧之后「+」还在（以前这里没有「+」）')
  record(`${lang} · 图生视频放了首帧后「+」还在`)
  await shot(`${lang}-03-i2v-plus-still-there`)
  const second = await openPlus()
  await second.input.setInputFiles(pngB)
  await expect.poll(() => readModeCell(composer, locale), { message: '第二张作为 @ 引用加入，必须换到全能参考', timeout: DEFAULT_TIMEOUT_MS }).toBe(modeName(locale, 'reference'))
  await win.keyboard.press('Escape')
  const switched = await readModeCell(composer, locale)
  await expect(images).toHaveCount(2)
  await expect(mentions).toHaveCount(1)
  expect(switched).toBe(modeName(locale, 'reference'))
  const rows = await openModeMenu(win, composer, locale)
  await closeModeMenu(win)
  const firstLastRow = rows.find((row) => row.name === modeName(locale, 'firstLast'))
  expect(firstLastRow).toMatchObject({ disabled: true, description: reason })
  const tail = ((await composer.locator('[data-reference-tail-kind="mode-switched"]').first().textContent().catch(() => '')) ?? '').trim()
  if (!tail.includes(switched)) throw new Error(`WALK FAIL: 方式换成「${switched}」了，行尾却没说（行尾：「${tail}」）`)
  record(`${lang} · 图生视频再放一张 → 方式格「${switched}」，行尾「${tail}」，保留 @`)
  // 节点已经放了输入：「试试」里那几项点了要么接不上、要么接上就变了方式，一项都不列。
  await expectAbsent(win.locator('[data-node-try-recipe]'), { provenBy: tryProof, message: '节点已放了两张图，「试试」不该还列着' })
  record(`${lang} · 放了输入的节点不再列「试试」`)
  await shot(`${lang}-04-second-image-switched`)

  // 反向对照：相同的两张图，没有 @，首尾帧和参考方式可以来回切。
  await newSeedanceNode(locale)
  await pickFrames(locale, 'firstLast', [pngA, pngB], mentionProof)
  await pickMode(win, composer, locale, 'reference')
  await expect.poll(() => readModeCell(composer, locale)).toBe(modeName(locale, 'reference'))
  await expect(images).toHaveCount(2)
  await pickMode(win, composer, locale, 'firstLast')
  await expect.poll(() => readModeCell(composer, locale)).toBe(modeName(locale, 'firstLast'))
  await expect(composer.locator('[data-asset-slot] [data-asset-tile="image"]')).toHaveCount(2)
  record(`${lang} · 没有 @ 的两张图可以切回首尾帧`)
}

async function switchToEnglish() {
  await win.evaluate(() => window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: 'general' } })))
  const overlay = win.locator('[data-settings-overlay="true"]')
  await overlay.waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT_MS })
  await clickOrFail(overlay.locator('[data-settings-locale="en"]').first(), '设置里的 English')
  await win.waitForTimeout(600)
  await win.keyboard.press('Escape')
  await overlay.waitFor({ state: 'hidden', timeout: DEFAULT_TIMEOUT_MS })
}

try {
  await win.waitForLoadState('domcontentloaded')
  await win.waitForTimeout(1200)
  // 占位 key：只为让 Seedance 2.0 进目录。全程不点生成 → 零额度（测试网闸也拦着出站）。
  await win.evaluate(() => window.nomiDesktop?.modelCatalog?.upsertVendorApiKey('kie', { apiKey: 'nomi-e2e-placeholder', enabled: true }))
  await win.evaluate(() => { for (const k of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) localStorage.setItem(k, 'seen') })
  await win.reload()
  await win.waitForLoadState('domcontentloaded')
  await win.waitForTimeout(1200)
  const browserWindow = await app.browserWindow(win)
  await browserWindow.evaluate((target) => { target.setBounds({ x: 0, y: 0, width: 1600, height: 1050 }); target.center() })

  await clickOrFail(newProjectEntry(win), uiText('zh-CN', 'appShell.library.newProject'))
  await clickOrFail(win.getByRole('button', { name: '生成', exact: true }), '顶栏「生成」')
  await expectVisible(canvasAddBar(win), '生成画布工具栏出现')
  await scenario('zh', 'zh-CN')
  await switchToEnglish()
  await scenario('en', 'en')
  console.log(`\n✅ mode-bar-add-reference 走查通过（${passed} 条）；截图：${path.relative(repoRoot, shotsDir)}`)
} catch (error) {
  await shot('failure').catch(() => {})
  console.error('\n❌ 走查失败：', error?.message || error)
  process.exitCode = 1
} finally {
  await app.close()
  fs.rmSync(tempRoot, { recursive: true, force: true })
}
