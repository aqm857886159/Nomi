#!/usr/bin/env node
import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 真实用户任务：助手剪了三轮，自己又动了两回，发现还是第一轮那版好。
// 点开「历史版本」就看得见每一版；点一下先看，片子一处没动；再点「回到这版」，镜头、字幕、声音、转场和当时逐项一样；
// 后悔了回得到退之前那一版；关掉重开每一版都在；那一版用的素材后来没了，说清是哪一镜，那里空着、别的照常。
//
// 判据全在盘上：片子变没变、变成什么样，读 project.json 那一份时间轴，不看界面说了什么。
// 对助手说「回到去掉字幕之前」也一样：它读到的就是那几行，回去走的是同一个入口；说「算了」再回来。
//
// 零额度：文本模型是本机 loopback fixture，无生成、隔离 profile。
// Run: pnpm run build && node tests/ux/go-back-to-a-cut.walk.mjs
// 换语言 / 主题：WALK_LOCALE=en WALK_THEME=dark node tests/ux/go-back-to-a-cut.walk.mjs
import fs from 'node:fs'
import path from 'node:path'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { clickOrFail, expect, expectAbsent, proveProbe, screenshotSettled, DEFAULT_TIMEOUT_MS } from './_assert.mjs'
import { collapseAgentPanel, ensureAgentPanelOpen } from './_shell.mjs'
import { resizeWindow } from './_timelineProject.mjs'
import { putRealFilm } from './_timelineRealFilm.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { buildWorld } from './_world.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { createAgentRuntimeFixture, FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import { COLLAPSED_DOCK, COMPOSER_INPUT, COMPOSER_SEND, PREVIEW_PANEL, chooseAssistantModel, hasToolResult, recorded } from './agent-runtime-walk-support.mjs'

const locale = process.env.WALK_LOCALE === 'en' ? 'en' : 'zh-CN'
const theme = process.env.WALK_THEME === 'dark' ? 'dark' : 'light'
const word = (key, values) => values ? uiTextWith(locale, `timelineVersions.${key}`, values) : uiText(locale, `timelineVersions.${key}`)
const shotsDir = walkEvidenceDir({ configured: process.env.EVIDENCE_DIR })
const shot = (name) => screenshotSettled(win, { path: path.join(shotsDir, `${name}.${locale}.${theme}.png`) })

const projectId = 'go-back-to-a-cut-walk'
const projectName = '雨夜咖啡广告'
const FILM = 600
const staged = makeTempDir('nomi-go-back-to-a-cut-')
const media = putRealFilm(projectId, staged, FILM)
const SHOTS = [['s1', '雨夜街角', 'long.mp4', 0], ['s2', '推门进店', 'long.mp4', 90], ['s3', '手冲特写', 'short.mp4', 0], ['s4', '热气升起', 'long.mp4', 180], ['s5', '望向窗外', 'long.mp4', 300]]
const timeline = {
  version: 1, fps: 30, scale: 1.5, playheadFrame: 0, aspect: '16:9', aspectAuthority: 'default', resolution: '1080p', quality: 'standard',
  tracks: [
    { id: 'imageTrack', type: 'image', label: '图片轨', clips: [] },
    { id: 'videoTrack', type: 'video', label: '视频轨', clips: SHOTS.map(([id, label, file, offset], at) => ({
      id, type: 'video', sourceNodeId: `node-${id}`, label, url: media.url(file), startFrame: at * 120, endFrame: (at + 1) * 120,
      frameCount: file === 'long.mp4' ? 450 : 150, offsetStartFrame: offset, offsetEndFrame: (file === 'long.mp4' ? 450 : 150) - offset - 120,
    })) },
    { id: 'audioTrack', type: 'audio', label: '音频轨', clips: [media.music] },
  ],
  textClips: [], transitions: [],
}
const world = buildWorld({ builtinSeeds: false, projects: [{ id: projectId, name: projectName, payload: { timeline, generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } }] })
const assetsDir = path.join(world.projects[0].lastKnownRootPath, 'assets')
fs.cpSync(path.join(staged, 'assets'), assetsDir, { recursive: true })

const fixture = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir: world.settingsDir })
let app
let win

async function openProject() {
  const launched = await launchNomiApp({
    name: 'go-back-to-a-cut', world, timeout: 300_000,
    env: { NOMI_RENDERER_URL: '', VITE_DEV_SERVER_URL: '', NOMI_DESKTOP_DEV: '', NOMI_E2E_PRODUCTION_FIXTURE: '0', NOMI_DISABLE_AUTO_UPDATE: '1' },
    initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi-color-scheme': theme, 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen' },
    args: ['--no-proxy-server'],
  })
  app = launched.app
  win = launched.win
  const card = win.locator('[data-project-card="true"]').filter({ hasText: projectName }).first()
  await expect(card, '这条片子的项目卡').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await card.hover()
  await clickOrFail(card.getByRole('button', { name: uiText(locale, 'library.continueCreating') }).first(), `打开${projectName}`)
  await expect.poll(() => app.windows().some((page) => /[?&]projectId=/.test(page.url())), { message: '项目窗口打开', timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
  win = app.windows().find((page) => /[?&]projectId=/.test(page.url())) ?? win
  win.on('pageerror', (error) => console.log(`[renderer:pageerror] ${error.message}`))
  await win.waitForLoadState('domcontentloaded')
  await resizeWindow(app, win, 1440)
  await clickOrFail(win.locator('nav.nomi-stepper [data-mode="preview"]').first(), '进剪辑页')
  await expect(clip('雨夜街角'), '时间轴上有第一镜').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
}

const clip = (label) => win.locator('.workbench-preview .workbench-timeline [data-testid="timeline-clip"]').filter({ hasText: label }).first()
const versionsButton = () => win.locator('.workbench-preview [data-toolbar-item="versions"]')
const rows = () => win.locator('[data-version-row]')
const rowOf = (text) => rows().filter({ hasText: text }).first()
const bar = () => win.locator('[data-version-bar]')
const goBackButton = () => win.locator('[data-version-go-back]')
const exportButton = () => win.locator('[data-shell-export]')
const markOf = (id) => win.locator(`.workbench-preview [data-plan-preview-clip-id="${id}"]`)

/** 盘上这条片子怎么剪的。播放头和放大多少不是剪法。 */
async function savedCut() {
  const record = await win.evaluate((id) => window.nomiDesktop.projects.readAsync(id), projectId)
  const cut = { ...record.payload.timeline }
  delete cut.playheadFrame
  delete cut.scale
  return cut
}
const savedVersions = () => win.evaluate(async (id) => (await window.nomiDesktop.projects.timelineVersions.list(id)).value.rows, projectId)
const shotsOf = (cut) => cut.tracks.flatMap((track) => track.type === 'audio' ? [] : track.clips)

/** 对助手说一句，它先读时间轴，再改几处。要看读回来什么才知道怎么改的，edits 给函数。 */
let turn = 0
async function assistant(prompt, edits) {
  const tag = `cut-${++turn}`
  const read = fixture.expectText({ label: `${tag}: read`, match: (body) => flattenRequestText(body).includes(prompt) && !hasToolResult(body, `${tag}-read-1`), reply: { type: 'tool', id: `${tag}-read-1`, name: 'read_timeline', args: {} } })
  const edit = fixture.expectText({ label: `${tag}: edit`, match: (body) => hasToolResult(body, `${tag}-read-1`) && !hasToolResult(body, `${tag}-edit-1`), reply: { type: 'hold' } })
  const done = fixture.expectText({ label: `${tag}: done`, match: (body) => hasToolResult(body, `${tag}-edit-1`), reply: { type: 'text', text: `WALK_${tag}_DONE` } })
  const panel = win.locator(PREVIEW_PANEL)
  const before = JSON.stringify(await savedCut())
  await panel.locator(COMPOSER_INPUT).fill(prompt)
  await clickOrFail(panel.locator(COMPOSER_SEND), `对助手说：${prompt}`)
  await recorded(read.received, `${tag} read`)
  const { body } = await recorded(edit.received, `${tag} edit`)
  const seen = flattenRequestText({ messages: body.messages.filter((message) => message.tool_call_id === `${tag}-read-1`) })
  const calls = (typeof edits === 'function' ? edits(seen) : edits).map(([name, args], at) => ({ id: `${tag}-edit-${at + 1}`, name, args }))
  edit.release(calls.length > 1 ? { type: 'batch', calls } : { type: 'tool', ...calls[0] })
  await recorded(done.received, `${tag} done`)
  await expect(panel).toContainText(`WALK_${tag}_DONE`)
  await expect.poll(async () => JSON.stringify(await savedCut()) !== before, { message: `${prompt}：片子真的变了`, timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
  return savedCut()
}
/** 自己动一下：点中一镜，按一个键。 */
async function byHand(label, key) {
  const before = JSON.stringify(await savedCut())
  await clip(label).click()
  await win.keyboard.press(key)
  await expect.poll(async () => JSON.stringify(await savedCut()) !== before, { message: `自己动${label}，存下来`, timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
  return savedCut()
}
async function openList() {
  await clickOrFail(versionsButton(), '点「历史版本」')
  await expect(rows().first(), '看得见留过的每一版').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
}
/** 列表里恰好一行标「现在」，是最近的那一行。 */
async function oneNow(count, message) {
  await expect(rows(), message).toHaveCount(count)
  await expect(rows().first().locator('[data-version-current]'), `${message}：最上面那行标着「现在」`).toHaveText(word('now'))
  await expect(rows().locator('[data-version-current]'), `${message}：恰好一行标「现在」`).toHaveCount(1)
}
async function look(text) {
  await clickOrFail(rowOf(text).locator('button').first(), `先看「${text}」那一版`)
  await expect(bar(), '时间轴上面说在看哪一版').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await expect(goBackButton(), '「回到这版」整颗都在眼前').toBeInViewport({ ratio: 0.95 })
}
async function goBack(text, wanted, message) {
  await look(text)
  await clickOrFail(goBackButton(), '换成眼前这一版')
  await expect.poll(savedCut, { message, timeout: DEFAULT_TIMEOUT_MS }).toEqual(wanted)
  await expect(rowOf(text).locator('[data-version-current]'), '「现在」标在这一行').toBeVisible()
}

const FIRST = locale === 'en' ? 'Do a first pass: shorter opening, a dissolve, two captions, music down' : '先剪一遍：开场短一点，加一处叠化，配两句字幕，音乐小一点'
const SECOND = locale === 'en' ? 'Drop the captions and open on the pour' : '字幕先去掉，手冲特写放到最前面'
const THIRD = locale === 'en' ? 'Tighten the ending and add a title' : '结尾再紧一点，加一个片名'
const BEFORE = locale === 'en' ? 'Go back to before you dropped the captions' : '回到去掉字幕之前'
const NEVER_MIND = locale === 'en' ? 'Never mind, go back to where we were' : '算了，还是刚才那版'
const LINES = locale === 'en' ? ['Rain again tonight', 'Come in for a cup'] : ['今晚又下雨了', '进来喝一杯吧']

let failure
try {
  await openProject()
  if (await win.locator(COLLAPSED_DOCK).count()) await ensureAgentPanelOpen(win, '叫出 Nomi')
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL, PREVIEW_PANEL)
  const opened = await savedCut()
  expect(await savedVersions(), '老项目第一次打开，什么都不多').toEqual([])

  // 助手三轮、自己两轮。
  const first = await assistant(FIRST, [
    ['set_clip_properties', { items: [{ clipId: 's1', durationFrames: 90, ripple: true }, { clipId: 'music', gainDb: -9 }] }],
    ['set_transitions', { items: [{ fromClipId: 's1', toClipId: 's2', type: 'dissolve', durationFrames: 12 }] }],
    ['add_texts', { texts: LINES.map((text, at) => ({ style: 'caption', text, startFrame: 20 + at * 120, endFrame: 80 + at * 120 })) }],
  ])
  expect([shotsOf(first).length, first.textClips.length, first.transitions.length], '第一轮：五镜、两句字幕、一处叠化').toEqual([5, 2, 1])
  const captioned = await byHand('望向窗外', 'Backspace')
  await assistant(SECOND, [
    ['remove_clips', { clipIds: first.textClips.map(({ id }) => id) }],
    ['move_clips', { moves: [{ clipId: 's3', beforeClipId: 's1' }] }],
  ])
  await byHand('热气升起', 'Backspace')
  const last = await assistant(THIRD, [
    ['set_clip_properties', { items: [{ clipId: 's2', durationFrames: 60, ripple: true }] }],
    ['add_texts', { texts: [{ style: 'title', text: projectName, startFrame: 0, endFrame: 60 }] }],
  ])
  expect(shotsOf(last).length, '剪到最后剩三镜').toBe(3)

  // 点开就看得见：打开时那一份、助手三轮、自己两轮。
  await openList()
  await expect(rows(), '六行：打开时那一份、助手三轮、自己两轮').toHaveCount(6)
  await expect(rowOf(FIRST), '助手那几行写着「助手」和他当时说的那句').toContainText(word('assistant'))
  await expect(rows().filter({ hasText: word('done.shotRemoved', { clip: word('titled', { title: '望向窗外' }) }) }), '自己动的写着「你」').toContainText(word('you'))
  await expect(rows().last(), '最底下是打开时那一份').toContainText(word('done.opened_other', { count: 5 }))
  await expect(rows().first().locator('[data-version-current]'), '最上面那行是现在').toBeVisible()
  await shot('01-list')

  // 先看：眼前换了，盘上一个字没动；动手改不收，导出是灰的。
  await look(FIRST)
  await expect(clip('望向窗外'), '后来删掉的那一镜又看得见').toBeVisible()
  await expect(markOf('s5'), '后来删掉的那一镜框着').toBeVisible()
  await expect(markOf('s2'), '后来剪短的那一镜也框着').toBeVisible()
  await expect(exportButton(), '看旧版时不能导出').toBeDisabled()
  await shot('02-viewing')
  await exportButton().locator('..').hover()
  await expect(win.getByText(word('exportFirst')).first(), '灰着的导出说为什么').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await shot('08-export-off')
  await clip('推门进店').hover()
  const box = await clip('推门进店').boundingBox()
  await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await win.mouse.down()
  await win.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 6 })
  await expect(win.locator('[data-version-refused="edit"]'), '一拖就说先回到这一版再改').toBeVisible()
  await shot('09-drag-refused')
  await win.mouse.up()
  await win.keyboard.press('Backspace')
  expect(await savedCut(), '只是看，片子一处没动').toEqual(last)
  const barProof = await proveProbe(bar(), '看旧版时顶上有那一行')
  await win.keyboard.press('Escape')
  await expectAbsent(bar(), { provenBy: barProof, message: '按 Esc 就回来' })
  expect(await savedCut(), '看完片子还是原来那样').toEqual(last)
  // 收掉右边那张卡、去别的页再回来，也都是不看了。
  await look(FIRST)
  await collapseAgentPanel(win, '收掉右边那张卡')
  await expectAbsent(bar(), { provenBy: barProof, message: '收掉卡就不看了' })
  await openList()
  await look(FIRST)
  await clickOrFail(win.locator('nav.nomi-stepper [data-mode="generation"]').first(), '去画布页')
  await clickOrFail(win.locator('nav.nomi-stepper [data-mode="preview"]').first(), '回剪辑页')
  await expect(clip('手冲特写'), '回到剪辑页').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await expectAbsent(bar(), { provenBy: barProof, message: '去了别的页就不看了' })
  expect(await savedCut(), '来回这一趟片子没动').toEqual(last)

  // 回去；后悔了，再回到退之前。
  await openList()
  await goBack(FIRST, first, '回到第一轮：镜头、字幕、声音、转场和当时逐项一样')
  await expect(rows(), '回去不抹掉任何一版，也不多一版').toHaveCount(6)
  await shot('04-after')
  await goBack(THIRD, last, '后悔了：回得到退之前那一版')
  await goBack(word('done.opened_other', { count: 5 }), opened, '最早打开时那一份也回得去')
  await goBack(THIRD, last, '再回到最后那一版')

  // 对助手说一句也到：它读回来的几行里，「去掉字幕」下面那一行就是那之前。回去以后说算了，又是刚才那版。
  await ensureAgentPanelOpen(win, '叫出 Nomi')
  const saidBack = await assistant(BEFORE, (seen) => {
    const { recent } = JSON.parse(seen).versions
    expect(recent.length, '助手看得到最近五版').toBe(5)
    const dropped = recent.findIndex((line) => line.toLowerCase().includes(word('done.captionsRemoved_other', { count: 2 }).toLowerCase()))
    expect(dropped, '助手认得出去掉字幕的那一版').toBeGreaterThan(-1)
    return [['undo', { changeId: recent[dropped + 1].match(/version:v1:\S+/)[0] }]]
  })
  expect(saidBack, '说一句就回到去掉字幕之前：镜头、字幕、声音、转场逐项一样').toEqual(captioned)
  await shot('10-said-back')
  // 窄窗里开着列表说：回话露在列表下面，「回到这版」照样整颗在眼前。
  await resizeWindow(app, win, 760, 640)
  await openList()
  expect(await assistant(NEVER_MIND, [['undo', {}]]), '说算了，又回到刚才那版').toEqual(last)
  expect((await savedVersions()).length, '这一来一回没多出一行').toBe(6)
  await expect(win.locator('[data-v4-last-exchange]'), '刚说的那句露在列表下面').toContainText(NEVER_MIND)
  await look(FIRST)
  await shot('06-narrow')

  // 关掉重开：每一版都在，照样回得去。
  const kept = (await savedVersions()).map(({ id, at }) => [id, at])
  await app.close()
  await openProject()
  expect((await savedVersions()).map(({ id, at }) => [id, at]), '关掉重开，每一版都在').toEqual(kept)
  expect(await savedCut(), '关掉重开，片子是关之前那样').toEqual(last)
  await openList()
  await oneNow(6, '关掉重开')
  await goBack(FIRST, first, '重开以后照样回得到第一轮')
  await goBack(THIRD, last, '重开以后也回得来')

  // 删掉带着唯一一处叠化的那一镜（叠化没了，存盘就不写转场这一格），再关掉重开：还认得哪一行是现在，回去也不多一行。
  expect(last.transitions?.length, '删之前只有一处叠化').toBe(1)
  const bare = await byHand('推门进店', 'Backspace')
  expect(bare.transitions ?? [], '那一镜一删，叠化也没了').toEqual([])
  await app.close()
  await openProject()
  expect(await savedCut(), '关掉重开，片子是关之前那样').toEqual(bare)
  await openList()
  await oneNow(7, '删掉唯一一处叠化，关掉重开')
  await shot('11-reopened')
  await goBack(FIRST, first, '从这里照样回得到第一轮')
  await goBack(word('done.shotRemoved', { clip: word('titled', { title: '推门进店' }) }), bare, '再换回删过的这版')
  await oneNow(7, '回去再回来，一行没多')

  // 那一版用着的素材后来被移走了：说清是哪一镜，那里空着，后面的不往前挤。
  fs.renameSync(path.join(assetsDir, 'imported', 'short.mp4'), path.join(staged, 'short.moved.mp4'))
  await app.close()
  await openProject()
  await openList()
  await look(FIRST)
  await expect(bar(), '说清是哪一镜').toContainText(uiTextWith(locale, 'timelineEditor.clip.lost', { clip: word('titled', { title: '手冲特写' }) }), { timeout: DEFAULT_TIMEOUT_MS })
  await shot('03-lost')
  await goBack(FIRST, first, '别的照常回来，缺的那一镜留在原位')

  console.log(`go back to a cut walkthrough passed; screenshots: ${shotsDir}`)
} catch (error) {
  failure = error
  await win?.screenshot({ path: path.join(shotsDir, 'FAIL.png') }).catch(() => undefined)
} finally {
  await app?.close().catch(() => undefined)
  await fixture.close()
  if (!failure) fixture.assertClean()
}
if (failure) { console.error(failure); process.exit(1) }
