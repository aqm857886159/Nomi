// docs-media 的 `timeline-go-back`：剪辑页「历史版本」→ 一排每次改了什么 → 点最早那条先看 → 回到这版 → 再换回来。
// 从 docs-media.record.mjs 调（`--only=timeline-go-back`）。路子照 go-back-to-a-cut.walk.mjs：隔离实例、本机 loopback
// 假文本模型、无生成、零额度。画面用仓库自带的护手霜示例片；那十来版是真操作一步步剪出来的，只把留版时间摆到前两天，
// 免得每一行都是同一分钟。
//
//   产出：每种语言四条 mp4（横 1920×1080、竖 1080×1920、「那里空着」横 / 竖）写进 NOMI_GO_BACK_OUT（默认 .tmp/）；
//         进仓的只有压到 3 MB 以内的两条 webm：marketing/docs-media/<语言>/timeline-go-back{,-blank}.webm
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { expect, DEFAULT_TIMEOUT_MS } from './_assert.mjs'
import { buildWorld } from './_world.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { createAgentRuntimeFixture, FIXTURE_TEXT_MODEL, FIXTURE_VENDOR, flattenRequestText } from './agent-runtime-fixture.mjs'
import { COMPOSER_INPUT, COMPOSER_SEND, PREVIEW_PANEL, hasToolResult, recorded } from './agent-runtime-walk-support.mjs'
import { ffmpeg, installPointer, sleep, startFilm } from './_screenFilm.mjs'

const VIEWPORT = { width: 1280, height: 720 }
const DSF = 3 // 竖版把历史版本那一列放大三倍，母带按三倍采才不是放大发虚。
const TALL_SOURCE = { width: 1280, height: 620 }
// 竖版时间轴那一条裁多宽（CSS 像素）：要放得下看旧版时的一整行说明，英文那行更长。
const STRIP_WIDTH = { 'zh-CN': 724, en: 812 }
const PROJECT_ID = 'donghe-hand-cream-ad'
const FIRST_FILM = path.join(repoRoot, 'resources', 'first-film')
const MAX_REPO_BYTES = 3 * 1024 * 1024
/** 片段：名字、从示例片哪一段截、多少帧（30fps）。 */
const SHOTS = [
  { id: 's1', zh: '窗边的手', en: 'Hands by window', from: '1.mp4', at: 0.1, frames: 84 },
  { id: 's2', zh: '挤在手背', en: 'Cream on hand', from: '2.mp4', at: 1.2, frames: 60 },
  { id: 's3', zh: '轻轻抹开', en: 'Smoothing in', from: '2.mp4', at: 3.05, frames: 24 },
  { id: 's4', zh: '伸手拿起', en: 'Picking it up', from: '1.mp4', at: 3.15, frames: 54 },
  { id: 's5', zh: '冬青光影', en: 'Holly light', from: '3.mp4', at: 0, frames: 78 },
  { id: 's6', zh: '结尾定版', en: 'Hero end', from: '3.mp4', at: 2.6, frames: 72 },
]
const copy = (locale) => {
  const t = (zh, en) => (locale === 'zh-CN' ? zh : en)
  return {
    t,
    projectName: t('冬禾护手霜广告', 'Donghe Hand Cream Ad'),
    title: t('冬禾护手霜', 'Donghe Hand Cream'),
    captions: [t('天冷了，手比天气先起皮', 'Cold air, dry hands'), t('挤一点，几秒就推开', 'A small drop blends right in')],
    closing: t('陪你过这一季', 'Made for the season'),
    ask: {
      pace: t('开场节奏快一点，加一处叠化', 'Tighten the opening and add a dissolve'),
      words: t('配两句字幕，音乐小一点', 'Add two captions and lower the music'),
      hero: t('让产品最先出现', 'Open on the product'),
      title: t('结尾加一句话', 'Add a closing line'),
      clean: t('字幕先都去掉', 'Drop all the captions'),
      short: t('手背那一段再短一点', 'Make the cream close-up shorter'),
      quiet: t('音乐再小一点，跟画面一起收', 'Quieter music, ending with the cut'),
    },
    done: t('好了，改完了。', 'Done.'),
  }
}

function cutShots(dir) {
  fs.mkdirSync(dir, { recursive: true })
  for (const shot of SHOTS) {
    ffmpeg(['-ss', String(shot.at), '-i', path.join(FIRST_FILM, shot.from), '-an', '-vf', 'fps=30', '-frames:v', String(shot.frames),
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-movflags', '+faststart', path.join(dir, `${shot.id}.mp4`)])
  }
}

function buildProject(locale) {
  const c = copy(locale)
  const total = SHOTS.reduce((sum, shot) => sum + shot.frames, 0)
  const url = (name) => `nomi-local://asset/${PROJECT_ID}/assets/imported/${name}`
  let start = 0
  const clips = SHOTS.map((shot) => {
    const clip = { id: shot.id, type: 'video', sourceNodeId: `node-${shot.id}`, label: c.t(shot.zh, shot.en), url: url(`${shot.id}.mp4`), startFrame: start, endFrame: start + shot.frames, frameCount: shot.frames, offsetStartFrame: 0, offsetEndFrame: 0 }
    start = clip.endFrame
    return clip
  })
  const music = { id: 'music', type: 'audio', sourceNodeId: 'node-music', label: c.t('配乐', 'Music'), url: url('music.m4a'), startFrame: 0, endFrame: total, frameCount: total, offsetStartFrame: 0, offsetEndFrame: 0 }
  const timeline = {
    version: 1, fps: 30, scale: 1, playheadFrame: 0, aspect: '9:16', aspectAuthority: 'explicit', resolution: '1080p', quality: 'standard',
    tracks: [
      { id: 'imageTrack', type: 'image', label: c.t('图片轨', 'Images'), clips: [] },
      { id: 'videoTrack', type: 'video', label: c.t('视频轨', 'Video'), clips },
      { id: 'audioTrack', type: 'audio', label: c.t('音频轨', 'Audio'), clips: [music] },
    ],
    textClips: [], transitions: [],
  }
  const world = buildWorld({ builtinSeeds: false, projects: [{ id: PROJECT_ID, name: c.projectName, payload: { timeline, generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } }] })
  const root = world.projects[0].lastKnownRootPath
  const assets = path.join(root, 'assets', 'imported')
  cutShots(assets)
  ffmpeg(['-stream_loop', '-1', '-i', path.join(FIRST_FILM, 'music.mp3'), '-t', String(total / 30), '-c:a', 'aac', path.join(assets, 'music.m4a')])
  return { c, world, root, assets }
}

/** 开软件进剪辑页。录像时每次都是新开的一只。 */
async function open(locale, { c, world }, viewport = VIEWPORT) {
  const launched = await launchNomiApp({
    name: 'docs-media-go-back', world, timeout: 300_000, viewportSize: viewport,
    mainRequire: path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs'),
    env: { NOMI_RENDERER_URL: '', VITE_DEV_SERVER_URL: '', NOMI_DESKTOP_DEV: '', NOMI_E2E_PRODUCTION_FIXTURE: '0', NOMI_DISABLE_AUTO_UPDATE: '1', NOMI_TEST_NETWORK_GUARD: '1' },
    initialLocalStorage: {
      'nomi:locale:v1': locale, 'nomi-color-scheme': 'light', 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen',
      'nomi.assistantModel': JSON.stringify({ vendorKey: FIXTURE_VENDOR, modelKey: FIXTURE_TEXT_MODEL }),
    },
    args: [`--force-device-scale-factor=${DSF}`, '--no-proxy-server'],
    settleMs: 1200,
  })
  const app = launched.app
  let win = launched.win
  await win.locator('[data-project-card="true"]').filter({ hasText: c.projectName }).first().click({ timeout: DEFAULT_TIMEOUT_MS })
  await expect.poll(() => app.windows().some((page) => /[?&]projectId=/.test(page.url())), { message: '项目窗口打开', timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
  win = app.windows().find((page) => /[?&]projectId=/.test(page.url())) ?? win
  await win.locator('nav.nomi-stepper [data-mode="preview"]').first().click()
  await win.locator('.workbench-preview .workbench-timeline [data-testid="timeline-clip"]').first().waitFor({ timeout: DEFAULT_TIMEOUT_MS })
  await sleep(1200)
  const consent = win.locator('[data-v4-block="consent"] [data-v4-consent-decline]').first()
  if (await consent.isVisible().catch(() => false)) await consent.click()
  // 左边的镜头清单这条片子用不上，收起来，画面让给播放器。收起的状态会跟着项目记住，下次打开就已经是收着的。
  const collapse = win.getByRole('button', { name: uiText(locale, 'previewSource.collapse') }).first()
  const expand = win.getByRole('button', { name: uiText(locale, 'previewSource.expand') }).first()
  await expect(collapse.or(expand).first()).toBeVisible()
  if (await collapse.isVisible()) await collapse.click()
  await expect(expand, '左边的镜头清单收起来了').toBeVisible()
  await sleep(600)
  return { app, win }
}

const ui = (win) => ({
  rows: win.locator('[data-version-row]'),
  versions: win.locator('.workbench-preview [data-toolbar-item="versions"]'),
  goBack: win.locator('[data-version-go-back]'),
  list: win.locator('[data-version-list]'),
  play: win.locator('[data-preview-play]:visible').first(),
  clip: (label) => win.locator('.workbench-preview .workbench-timeline [data-testid="timeline-clip"]').filter({ hasText: label }).first(),
})

async function savedCut(win) {
  const record = await win.evaluate((id) => window.nomiDesktop.projects.readAsync(id), PROJECT_ID)
  const cut = { ...record.payload.timeline }
  delete cut.playheadFrame
  delete cut.scale
  return cut
}

/** 不录像地把片子剪出十版：助手几轮、自己几下，每一步都是真操作。 */
async function makeHistory(locale, project) {
  const { c, world } = project
  const fixture = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir: world.settingsDir, locale })
  const catalogFile = path.join(world.settingsDir, 'model-catalog.json')
  const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'))
  for (const vendor of catalog.vendors ?? []) if (vendor.key === FIXTURE_VENDOR) vendor.name = 'DeepSeek'
  for (const model of catalog.models ?? []) if (model.vendorKey === FIXTURE_VENDOR && model.modelKey === FIXTURE_TEXT_MODEL) model.labelZh = 'DeepSeek V4'
  fs.writeFileSync(catalogFile, JSON.stringify(catalog, null, 2))
  let app
  try {
    const opened = await open(locale, project)
    app = opened.app
    const { win } = opened
    const view = ui(win)
    const panel = win.locator(PREVIEW_PANEL)
    const original = await savedCut(win)
    let turn = 0
    const assistant = async (prompt, edits) => {
      const tag = `turn-${++turn}`
      const read = fixture.expectText({ label: `${tag}: read`, match: (body) => flattenRequestText(body).includes(prompt) && !hasToolResult(body, `${tag}-read-1`), reply: { type: 'tool', id: `${tag}-read-1`, name: 'read_timeline', args: {} } })
      const edit = fixture.expectText({ label: `${tag}: edit`, match: (body) => hasToolResult(body, `${tag}-read-1`) && !hasToolResult(body, `${tag}-edit-1`), reply: { type: 'hold' } })
      const done = fixture.expectText({ label: `${tag}: done`, match: (body) => hasToolResult(body, `${tag}-edit-1`), reply: { type: 'text', text: c.done } })
      const before = JSON.stringify(await savedCut(win))
      await panel.locator(COMPOSER_INPUT).fill(prompt)
      await panel.locator(COMPOSER_SEND).click()
      await recorded(read.received, `${tag} read`)
      await recorded(edit.received, `${tag} edit`)
      const calls = edits(await savedCut(win)).map(([name, args], i) => ({ id: `${tag}-edit-${i + 1}`, name, args }))
      edit.release(calls.length > 1 ? { type: 'batch', calls } : { type: 'tool', ...calls[0] })
      await recorded(done.received, `${tag} done`)
      await expect.poll(async () => JSON.stringify(await savedCut(win)) !== before, { message: `${prompt}：片子真的变了`, timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
      await sleep(900)
    }
    const remove = async (shot) => {
      const before = JSON.stringify(await savedCut(win))
      await view.clip(c.t(shot.zh, shot.en)).click()
      await win.keyboard.press('Backspace')
      await expect.poll(async () => JSON.stringify(await savedCut(win)) !== before, { message: `删 ${shot.zh}`, timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
      await sleep(2600)
    }
    const captions = (cut) => cut.textClips.map(({ id }) => id)

    await assistant(c.ask.pace, () => [
      ['set_clip_properties', { items: [{ clipId: 's1', durationFrames: 60, ripple: true }] }],
      ['set_transitions', { items: [{ fromClipId: 's1', toClipId: 's2', type: 'dissolve', durationFrames: 12 }] }],
    ])
    await remove(SHOTS[2])
    await assistant(c.ask.words, () => [
      ['add_texts', { texts: c.captions.map((text, i) => ({ style: 'caption', text, startFrame: 6 + i * 66, endFrame: 60 + i * 66 })) }],
      ['set_clip_properties', { items: [{ clipId: 'music', gainDb: -9 }] }],
    ])
    await assistant(c.ask.hero, () => [['move_clips', { moves: [{ clipId: 's5', beforeClipId: 's1' }] }]])
    await remove(SHOTS[3])
    await assistant(c.ask.title, () => [['add_texts', { texts: [{ style: 'title', text: c.closing, startFrame: 200, endFrame: 250 }] }]])
    await assistant(c.ask.clean, (cut) => [['remove_clips', { clipIds: captions(cut) }]])
    await assistant(c.ask.short, () => [['set_clip_properties', { items: [{ clipId: 's2', durationFrames: 40, ripple: true }] }]])
    // 最后一步收配乐：和画面一样长，播放头不会跑进没有画面的地方。这一步不清转场（清掉最后一处转场再重开，列表认不出「现在」）。
    await assistant(c.ask.quiet, (cut) => [['set_clip_properties', { items: [{ clipId: 'music', gainDb: -14, durationFrames: Math.max(...cut.tracks.find((track) => track.type === 'video').clips.map((clip) => clip.endFrame)) }] }]])

    await view.versions.click()
    await expect(view.rows.first()).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await sleep(2500)
    const lines = (await view.rows.allInnerTexts()).map((line) => line.replace(/\s+/g, ' '))
    console.log(`[go-back ${locale}] ${lines.length} 版\n  ${lines.join('\n  ')}`)
    const current = await savedCut(win)
    console.log(`[go-back ${locale}] 现在这版 ${current.tracks.find((track) => track.type === 'video').clips.map((clip) => `${clip.label}@${clip.startFrame}-${clip.endFrame}`).join(' ')}`)
    return { original, current, count: lines.length }
  } finally {
    await app?.close()
    await fixture.close()
  }
}

/** 只摆时间：内容号和里面剪了什么一个字不动。最早几版放前天，其余放昨天。 */
function spreadTimes(root) {
  const dir = path.join(root, '.nomi', 'timeline-versions')
  const names = fs.readdirSync(dir).filter((name) => name.endsWith('.json.gz')).sort()
  const read = names.map((name) => ({ name, saved: JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, name)))) }))
  read.sort((a, b) => a.saved.at.localeCompare(b.saved.at))
  const clock = [[2, 14, 6], [2, 14, 31], [2, 15, 2], [2, 17, 48], [1, 9, 40], [1, 10, 15], [1, 11, 3], [1, 14, 22], [1, 16, 9], [1, 17, 35], [1, 18, 4], [1, 18, 30]]
  if (read.length > clock.length) throw new Error(`版本比预想的多：${read.length}`)
  read.forEach(({ name, saved }, i) => {
    const [daysAgo, hour, minute] = clock[i]
    const at = new Date()
    at.setDate(at.getDate() - daysAgo)
    at.setHours(hour, minute, 0, 0)
    fs.rmSync(path.join(dir, name))
    const stamp = `${at.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`
    fs.writeFileSync(path.join(dir, `${stamp}-${saved.content}.json.gz`), zlib.gzipSync(JSON.stringify({ ...saved, at: at.toISOString() })))
  })
}

/** 列表匀速缓动地滚到头或回到顶。 */
const scrollList = (win, to, ms) => win.locator('[data-version-list]').evaluate((el, { to, ms }) => new Promise((done) => {
  const from = el.scrollTop
  const target = to === 'bottom' ? el.scrollHeight - el.clientHeight : 0
  const began = performance.now()
  const step = (now) => {
    const p = Math.min(1, (now - began) / ms)
    el.scrollTop = from + (target - from) * (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2)
    if (p < 1) requestAnimationFrame(step)
    else done(el.scrollHeight - el.clientHeight)
  }
  requestAnimationFrame(step)
}), { to, ms })

/** 在刻度尺上点到第几秒（片头那格刻度写着 0:00.00，片段左边缘是 0 秒）。 */
async function seek(win, seconds) {
  const timeline = win.locator('.workbench-preview .workbench-timeline')
  const ruler = await timeline.getByText('0:00.00', { exact: true }).boundingBox()
  const one = await timeline.getByText('0:01.00', { exact: true }).boundingBox()
  await win.mouse.click(ruler.x + (one.x - ruler.x) * seconds, ruler.y + ruler.height / 2)
}

/** 时间轴放大缩小到整条片子大约占这么宽（CSS 像素）。 */
async function fitTimeline(win, width) {
  const span = () => win.locator('.workbench-preview .workbench-timeline [data-testid="timeline-clip"]')
    .evaluateAll((clips) => { const boxes = clips.map((clip) => clip.getBoundingClientRect()); return Math.max(...boxes.map((b) => b.right)) - Math.min(...boxes.map((b) => b.left)) })
  for (let i = 0; i < 14 && await span() > width; i += 1) { await win.locator('.workbench-preview [data-toolbar-item="zoom-out"]').click(); await sleep(120) }
}

/** 竖版要裁的几块（CSS 像素）：播放画面、时间轴左边带「历史版本」的那一段、历史版本那一列。 */
async function regions(win) {
  const stage = await win.locator('video[data-preview-stage-role]:not([data-preview-stage-role="standby"])').first().boundingBox()
  const button = await ui(win).versions.boundingBox()
  const list = await win.locator('[data-version-list]').boundingBox()
  const clip = await win.locator('.workbench-preview .workbench-timeline [data-testid="timeline-clip"]').first().boundingBox()
  const panel = await win.locator('.workbench-preview .workbench-timeline').boundingBox()
  return { stage, button, list, clip, panel }
}

/** 一镜到底：现在这版在播 → 历史版本 → 滑到最早 → 先看 → 回到这版 → 点刚才那版换回来。指针停下来就得有事发生。 */
async function recordMain(locale, project, history, work, { viewport, timelineWidth }) {
  const { app, win } = await open(locale, project, viewport)
  try {
    const view = ui(win)
    const pointer = await installPointer(win, { x: 330, y: viewport.height - 150 })
    // 从 4.6 秒起播：停下来时现在这版和最早那版画面不一样（结尾定版 / 伸手拿起），换版在原地就看得出来。
    await seek(win, 4.6)
    // 先定播放头再缩时间轴：缩小以后刻度不再是一秒一格。
    if (timelineWidth) await fitTimeline(win, timelineWidth)
    await sleep(600)
    const film = await startFilm(win, path.join(work, `main-${viewport.height}`))
    const beats = []
    const beat = (name) => beats.push([name, Number(film.mark().toFixed(2))])
    await win.evaluate(() => document.activeElement?.blur())
    await win.keyboard.press('Space')
    await sleep(300)
    await pointer.click(view.versions, 650)
    beat('打开历史版本')
    await win.evaluate(() => document.activeElement?.blur())
    await win.keyboard.press('Space') // 停住画面，后面换版只有版本在变
    await expect(view.rows.first()).toBeVisible()
    await expect(view.rows.first().locator('[data-version-current]'), '重开以后最上面那行标着「现在」').toBeVisible()
    const rect = await regions(win)
    await sleep(700)
    const count = await view.rows.count()
    beat('往下滑')
    const [overflow] = await Promise.all([scrollList(win, 'bottom', 1900), pointer.pointAt(view.list, 800, { x: 0.45, y: 0.6 })])
    beat('到最早那版')
    await pointer.click(view.rows.last().locator('button').first(), 450, { x: 0.74, y: 0.5 })
    beat('先看最早那版')
    await expect(view.goBack).toBeVisible()
    await sleep(1800)
    await pointer.click(view.goBack, 500, { x: 0.6, y: 0.55 })
    beat('确认回去')
    await expect.poll(() => savedCut(win), { message: '回到最早那版', timeout: DEFAULT_TIMEOUT_MS }).toEqual(history.original)
    await expect(view.rows.last().locator('[data-version-current]'), '「现在」挪到最早那行').toBeVisible()
    await sleep(1250)
    beat('滑回最上面')
    await scrollList(win, 'top', 1100)
    await pointer.click(view.rows.first().locator('button').first(), 550, { x: 0.74, y: 0.5 })
    beat('先看刚才那版')
    await expect(view.goBack).toBeVisible()
    await sleep(1300)
    await pointer.click(view.goBack, 450, { x: 0.6, y: 0.55 })
    beat('换回来')
    await expect.poll(() => savedCut(win), { message: '换回刚才那版', timeout: DEFAULT_TIMEOUT_MS }).toEqual(history.current)
    await expect(view.rows.first().locator('[data-version-current]')).toBeVisible()
    // 指针收到「现在」上：停在别的行上会让人以为那一行才是现在。
    await sleep(350)
    await pointer.pointAt(view.rows.first().locator('[data-version-current]'), 500, { x: -0.6, y: 0.5 })
    await sleep(1300)
    const result = await film.stop()
    const after = await view.rows.count()
    console.log(`[go-back ${locale}] 主片 ${viewport.width}×${viewport.height}：${result.seconds.toFixed(2)}s，抓到 ${result.captured} 帧，每秒 ${result.perSecond.join('/')}；列表超出 ${overflow}px；行数 ${count} → ${after}`)
    console.log(`[go-back ${locale}] ${beats.map(([name, at]) => `${at}s ${name}`).join(' · ')}`)
    if (after !== history.count || count !== history.count) throw new Error(`回去前后行数不对：${history.count} / ${count} / ${after}`)
    return { ...result, rect }
  } finally {
    await app.close()
  }
}

/** 旧版里用着的一段素材后来没了：回去以后那里空着，软件写着哪一段。 */
async function recordBlank(locale, project, history, work) {
  const shot = SHOTS[3]
  const file = path.join(project.assets, `${shot.id}.mp4`)
  const aside = path.join(work, `${shot.id}.moved.mp4`)
  fs.renameSync(file, aside)
  const opened = await open(locale, project)
  try {
    const { win } = opened
    const view = ui(win)
    await fitTimeline(win, 640) // 最早那版比现在长一半，缩小到它也装得下
    // 播放头停在那一段本来在的位置：最早那版里它从第几帧起。
    const lost = history.original.tracks.find((track) => track.type === 'video').clips.find((clip) => clip.id === shot.id)
    const ruler = await win.locator('.workbench-preview .workbench-timeline').boundingBox()
    const first = await win.locator('.workbench-preview .workbench-timeline [data-testid="timeline-clip"]').first().boundingBox()
    const head = history.current.tracks.find((track) => track.type === 'video').clips.toSorted((a, b) => a.startFrame - b.startFrame)[0]
    const perFrame = first.width / (head.endFrame - head.startFrame)
    const rulerTick = await win.locator('.workbench-preview .workbench-timeline').getByText('0:00.00').first().boundingBox()
    await win.mouse.click(first.x + perFrame * (lost.startFrame + 20), rulerTick ? rulerTick.y + rulerTick.height / 2 : ruler.y + 60)
    await view.versions.click()
    await expect(view.rows.first()).toBeVisible()
    await scrollList(win, 'bottom', 200)
    await sleep(600)
    const pointer = await installPointer(win, { x: 1040, y: 330 })
    const film = await startFilm(win, path.join(work, 'blank'))
    await sleep(200)
    await pointer.click(view.rows.last().locator('button').first(), 550, { x: 0.74, y: 0.5 })
    const bar = win.locator('[data-version-bar]')
    await expect(bar).toContainText(uiTextWith(locale, 'timelineEditor.clip.lost', { clip: uiTextWith(locale, 'timelineVersions.titled', { title: locale === 'zh-CN' ? shot.zh : shot.en }) }), { timeout: DEFAULT_TIMEOUT_MS })
    await sleep(1100)
    await pointer.click(view.goBack, 450, { x: 0.6, y: 0.55 })
    await expect.poll(() => savedCut(win), { message: '别的照常回来', timeout: DEFAULT_TIMEOUT_MS }).toEqual(history.original)
    await sleep(800)
    const result = await film.stop()
    console.log(`[go-back ${locale}] 空着那条 ${result.seconds.toFixed(2)}s，抓到 ${result.captured} 帧`)
    return result
  } finally {
    await opened.app.close()
    fs.renameSync(aside, file)
  }
}

const H264 = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30', '-movflags', '+faststart', '-an']
const BACKDROP = '0xe7e3dc'

/** 横版：软件画面不占满，顶上那一条空出来放客户那句话。 */
const wide = ({ master, seconds }, out) => ffmpeg(['-i', master, '-filter_complex',
  `color=c=${BACKDROP}:s=1920x1080:r=30:d=${seconds.toFixed(3)}[bg];[0:v]scale=1600:900:flags=lanczos[app];[bg][app]overlay=160:150:shortest=1`, ...H264, out])

/** 竖版：顶上同样空一条；下面依次是播放画面、「历史版本」按钮和时间轴、那一列放大。三块从同一条母带裁，时间对得上。 */
function tall({ master, seconds, rect }, out, stripW) {
  const even = (v) => Math.round(v / 2) * 2
  const crop = (x, y, w, h) => `crop=${even(w * DSF)}:${even(h * DSF)}:${even(x * DSF)}:${even(y * DSF)}`
  const top = 230
  const gap = 18
  const stripX = rect.panel.x + 4
  const stripY = rect.button.y - 10
  const stripH = rect.clip.y + rect.clip.height + 1 - stripY
  const stripOut = even((1080 * stripH) / stripW)
  const listY = rect.list.y - 48
  const listW = rect.list.width
  const listH = rect.list.height + 48 - 6
  const listScale = Math.min(3, 780 / listH)
  const listOutW = even(listW * listScale)
  const listOut = even(listH * listScale)
  const stageOut = even(1920 - top - stripOut - listOut - gap * 3)
  console.log(`[go-back] 竖版：画面高 ${stageOut}，时间轴 1080×${stripOut}，列表 ${listOutW}×${listOut}（放大 ${listScale.toFixed(2)} 倍）`)
  const graph = [
    `color=c=${BACKDROP}:s=1080x1920:r=30:d=${seconds.toFixed(3)}[bg]`,
    '[0:v]split=3[a][b][c]',
    `[a]${crop(rect.stage.x, rect.stage.y, rect.stage.width, rect.stage.height)},scale=-2:${stageOut}:flags=lanczos[stage]`,
    `[b]${crop(stripX, stripY, stripW, stripH)},scale=1080:${stripOut}:flags=lanczos[strip]`,
    `[c]${crop(rect.list.x, listY, listW, listH)},scale=${listOutW}:${listOut}:flags=lanczos[list]`,
    `[bg][stage]overlay=(W-w)/2:${top}[one]`,
    `[one][strip]overlay=0:${top + stageOut + gap}[two]`,
    `[two][list]overlay=(W-w)/2:${top + stageOut + gap + stripOut + gap}:shortest=1`,
  ].join(';')
  ffmpeg(['-i', master, '-filter_complex', graph, ...H264, out])
}

function forRepo(source, out) {
  for (const crf of [34, 40, 46]) {
    ffmpeg(['-i', source, '-vf', 'scale=1280:-2:flags=lanczos', '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(crf), '-row-mt', '1', '-r', '30', '-an', out])
    if (fs.statSync(out).size <= MAX_REPO_BYTES) return fs.statSync(out).size
  }
  throw new Error(`${path.basename(out)} 压不进 3 MB`)
}

export async function recordTimelineGoBack(locales, mediaRoot) {
  const outDir = process.env.NOMI_GO_BACK_OUT ?? path.join(repoRoot, '.tmp', 'docs-media', 'timeline-go-back')
  fs.mkdirSync(outDir, { recursive: true })
  const repoCopies = []
  const written = []
  for (const locale of locales) {
    const work = makeTempDir('nomi-docs-go-back-')
    const project = buildProject(locale)
    const history = await makeHistory(locale, project)
    spreadTimes(project.root)
    const name = (suffix) => path.join(outDir, `timeline-go-back${suffix}.${locale}.mp4`)
    // NOMI_GO_BACK_ONLY=wide|tall|blank：只录这一条 mp4（不写进仓的 webm）。整套一种语言约 3 分钟，机器忙时分开录。
    const only = process.env.NOMI_GO_BACK_ONLY
    const want = (part) => !only || only === part
    if (want('wide')) {
      wide(await recordMain(locale, project, history, work, { viewport: VIEWPORT }), name('-16x9'))
      written.push(name('-16x9'))
    }
    if (want('tall')) {
      // 竖版另录一遍：窗口矮一点，历史版本那一列才能放大到手机上读得清。
      tall(await recordMain(locale, project, history, work, { viewport: TALL_SOURCE, timelineWidth: 410 }), name('-9x16'), STRIP_WIDTH[locale])
      written.push(name('-9x16'))
    }
    if (want('blank')) {
      wide(await recordBlank(locale, project, history, work), name('-blank-16x9'))
      written.push(name('-blank-16x9'))
    }
    if (!only) repoCopies.push([name('-16x9'), path.join(mediaRoot, locale, 'timeline-go-back.webm')], [name('-blank-16x9'), path.join(mediaRoot, locale, 'timeline-go-back-blank.webm')])
    if (process.env.NOMI_GO_BACK_KEEP) console.log(`[go-back ${locale}] 母带和帧留在 ${work}`)
    else cleanupTestTemp(work)
  }
  // 全部录完才往仓里写：中途写进去，下一次开软件会判「构建比源码旧」。
  for (const [source, target] of repoCopies) {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    console.log(`${path.relative(repoRoot, target)} (${(forRepo(source, target) / 1024).toFixed(0)} KB)`)
    written.push(target)
  }
  return written
}
