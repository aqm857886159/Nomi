#!/usr/bin/env node
// 真实用户任务：第一次打开 Nomi 的人，不注册、不花钱、不联网，把随包那条片子改成自己的，存成一个视频；想拍新画面时才看到开户那一页。
//
//   ① main     照提示走：改这行字 → 选照片（混着一张坏的）→ 从头看一遍 → 存成视频 → 说一句 → 开户页，再退回来。
//              成片从头放到尾：426 帧、有声音、每一段照片都满屏、没有黑帧，空着的「加一句」没进片子。
//   ② skip     不换照片：打 21 个字排两行，提示不压字；「先不换」→ 看一遍 → 存；点「说一个」直接看到价钱。
//   ③ reverse  反着走：先把护手霜那六句删掉，再换照片；提示照样说得对。
//   ④ en       英文、1024 宽：第一屏、改字、换照片、存成视频、开户页。
//   ⑤ old      0.18.0 引导留下的「示例：修好一个小机器人」：不出第一屏，点开 11 张图都在，一条提示都没有。
//
// 用法：pnpm run build && node tests/ux/newcomer-first-film.walk.mjs [--only main,skip] [--out <目录>]
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import ffprobe from '@ffprobe-installer/ffprobe'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { clickOrFail, expect, expectAbsent, expectNoCjkInEnglishDom, proveProbe, screenshotSettled } from './_assert.mjs'
import { closeNomiApp, launchNomiApp, repoRoot } from './_launchApp.mjs'
import { startPreviewExport } from './_previewExport.mjs'
import { backToLibrary, createBlankProject, openFirstFilm, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { buildWorld, seedOldUserData } from './_world.mjs'
import { COMPOSER_INPUT, COMPOSER_SEND } from './agent-runtime-walk-support.mjs'
import { uiText } from './full-walk/invariants.mjs'

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static')
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null
const outDir = walkEvidenceDir()
const root = makeTempDir('nomi-newcomer-')
const LONG = stationTimeout({ operations: 4 })
const FRAMES = 426, FPS = 30
const LINE = '天冷了 进来喝杯热的'
const PHOTOS = ['kid', 'shot-1', 'robot'].map((name) => path.join(repoRoot, 'resources/onboarding-demo', `${name}.jpg`))
const BROKEN = path.join(root, '打不开的那张.jpg')
fs.writeFileSync(BROKEN, 'not a picture')

const run = (args) => execFileSync(ffmpeg, ['-hide_banner', ...args, '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
/** ffmpeg 的话都写在 stderr：让滤镜把读数写进文件。 */
function measure(inputs, filter, name) {
  const log = path.join(root, `${name}.txt`)
  run(['-v', 'error', ...inputs, '-filter_complex', `${filter},metadata=print:file=${log}`, '-frames:v', '1'])
  return fs.readFileSync(log, 'utf8')
}

async function open(name, world, { locale = 'zh-CN', size = { width: 1440, height: 900 } } = {}) {
  const { app, win } = await launchNomiApp({
    name: `newcomer-${name}`, world, viewportSize: size, settleMs: 0,
    mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs')],
    env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_DISABLE_AUTO_UPDATE: '1' },
    initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi-color-scheme': 'light', 'nomi:splash:v1': 'seen' },
    args: ['--no-proxy-server'],
  })
  const t = (key) => uiText(locale, `firstFilm.${key}`)
  const film = {
    app, win, t,
    shot: (label) => screenshotSettled(win, { path: path.join(outDir, `${name}-${label}.png`) }),
    hint: win.locator('[data-film-hint]'),
    writing: win.locator('[data-preview-text="editing"]'),
    title: win.locator('[data-shell-project-menu]'),
    folder: () => {
      const homes = fs.readdirSync(world.projectsDir).map((dir) => path.join(world.projectsDir, dir)).filter((dir) => fs.existsSync(path.join(dir, '.nomi/project.json')))
      expect(homes, '项目只有一个').toHaveLength(1)
      return homes[0]
    },
    saved: () => JSON.parse(fs.readFileSync(path.join(film.folder(), '.nomi/project.json'), 'utf8')).payload.timeline,
    /** 提示永远只有一条，说的是这一步。 */
    says: async (step, label) => {
      await expect(film.hint, `${label}：只有一条提示`).toHaveCount(1, { timeout: LONG })
      await expect(film.hint, label).toHaveAttribute('data-film-hint', step, { timeout: LONG })
      await expect(film.hint, `${label}：看得见`).toBeVisible({ timeout: LONG })
    },
    /** 点完「改这行字」，不再点任何东西就打。 */
    typeLine: async (text) => {
      await expect(film.writing, '光标已经在字里').toBeFocused({ timeout: LONG })
      expect(await film.writing.evaluate((box) => [box.selectionStart, box.selectionEnd === box.value.length, box.value.length > 0]), '原来那句整句选中').toEqual([0, true, true])
      await win.keyboard.type(text)
    },
    choosePhotos: async (files) => win.locator('[data-film-hint] input[type="file"]').setInputFiles(files),
    /** 换照片以后：三段各多长没变，一段不少都是照片。 */
    photosIn: async (count) => {
      const clips = () => film.saved().tracks.flatMap((track) => track.type === 'audio' ? [] : track.clips)
      await expect.poll(() => clips().map((clip) => [clip.type, clip.startFrame, clip.endFrame]), { message: '三段都换成照片，总长没变', timeout: LONG })
        .toEqual([['image', 0, 152], ['image', 152, 274], ['image', 274, FRAMES]])
      expect(new Set(clips().map((clip) => clip.url)).size, '几张照片就用上几张').toBe(count)
    },
    watch: async () => {
      const provenBy = await proveProbe(film.hint, '放之前有一条')
      await clickOrFail(win.locator('[data-film-watch]'), '从头看的那颗')
      await expectAbsent(film.hint, { provenBy, message: '放着的时候不插嘴' })
      await film.says('export', '看完一遍，请他存成视频')
    },
    export: async () => {
      const provenBy = await proveProbe(film.hint, '存之前请他存')
      await startPreviewExport(win, '存成一个视频')
      const dir = path.join(film.folder(), 'exports')
      const done = () => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((file) => file.endsWith('.mp4')) : [])
      await expect.poll(done, { message: '视频存好了', timeout: stationTimeout({ operations: 20 }) }).toHaveLength(1)
      await expectAbsent(film.hint, { provenBy, message: '存好以后不再提示' }, LONG)
      const file = path.join(dir, done()[0])
      fs.copyFileSync(file, path.join(outDir, `${name}.mp4`))
      return file
    },
    ask: async (text) => {
      await win.locator(COMPOSER_INPUT).first().fill(text)
      await clickOrFail(win.locator(COMPOSER_SEND).first(), '发出去')
      await expect(win.getByText(text, { exact: true }).first(), '他说的话还在').toBeVisible({ timeout: LONG })
      await expectAbsent(win.getByText(uiText(locale, 'generationCommon.observability.error.modelConfig.reason')), { provenBy: await proveProbe(win.getByText(text, { exact: true }), '他说的那句'), message: '不弹「模型未配置」' })
    },
  }
  return film
}

/** 成片从头放到尾都解得开：426 帧、有声音、一格黑的都没有。 */
function checkFilm(file) {
  const { streams } = JSON.parse(execFileSync(ffprobe.path, ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,nb_read_frames,width,height', '-of', 'json', file], { encoding: 'utf8' }))
  const picture = streams.find((stream) => stream.codec_type === 'video')
  expect(Number(picture.nb_read_frames), '一共多少帧').toBe(FRAMES)
  expect(streams.some((stream) => stream.codec_type === 'audio'), '有声音').toBe(true)
  const dark = path.join(root, 'dark.txt')
  run(['-v', 'error', '-xerror', '-i', file, '-vf', `blackframe=amount=95:threshold=32,metadata=print:key=lavfi.blackframe.pblack:file=${dark}`])
  expect(fs.readFileSync(dark, 'utf8').match(/pblack/g) ?? [], '黑的帧').toEqual([])
  return picture
}
/** 这一格和「照片铺满画面」差多少：每个像素都差不多才算，留了边、盖了字都会低下来。 */
function sameAsPhoto(file, frame, photo, { width, height }, name) {
  const cover = `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height},format=yuv420p`
  const text = measure(['-ss', String(frame / FPS), '-i', file, '-i', photo], `[1:v]${cover}[p];[0:v]format=yuv420p[f];[f][p]blend=c0_mode=difference:c1_mode=normal:c2_mode=normal,blackframe=amount=0:threshold=72`, name)
  return Number(/pblack=(\d+)/.exec(text)?.[1])
}
/** 画面出来了，字盖在画面上面。这几层本来不收点击，量的那一下先让每一层都收。 */
const wordsOverPicture = (room, message) => expect.poll(() => room.evaluate((box) => {
  const layers = [...box.querySelectorAll('*')].map((layer) => ({ layer, was: layer.style.pointerEvents }))
  for (const { layer } of layers) layer.style.pointerEvents = 'auto'
  const { x, y, width, height } = box.getBoundingClientRect()
  const top = document.elementFromPoint(x + width / 2, y + height / 2)
  for (const { layer, was } of layers) layer.style.pointerEvents = was
  const picture = [...box.querySelectorAll('img, video')].some((media) => media.naturalWidth > 0 || media.videoWidth > 0)
  return { picture, words: Boolean(top?.matches('[data-film-words] canvas')) }
}), { message, timeout: LONG }).toEqual({ picture: true, words: true })
const boxesTouch = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

const scenes = {
  main: async () => {
    const film = await open('main', buildWorld({ rootDir: path.join(root, 'main'), projects: [] }))
    const { win, shot, says } = film
    await expect(win.locator('[data-library-first-run]'), '第一屏就是这条片子').toBeVisible({ timeout: LONG })
    await shot('01-第一次打开')
    await clickOrFail(win.locator('[data-first-film-sound]'), '第一屏那颗喇叭')
    await wordsOverPicture(win.locator('[data-first-film-playing]'), '放着的时候字看得见')
    await shot('01b-第一屏放着')
    await clickOrFail(win.locator('[data-first-film-sound]'), '停下')

    await openFirstFilm(win)
    await says('type', '光标在字里，教他直接打')
    await shot('02-点进去就在改这行字')
    await film.typeLine(LINE)
    await win.keyboard.press('Enter')
    await says('photos', '字换好了，请他换画面')
    await expect(film.title, '项目名跟着这句走').toContainText(LINE)
    await shot('03-换好以后')

    await clickOrFail(film.hint.getByRole('button', { name: film.t('guide.onPhone') }), '照片在手机里怎么办')
    await expect(win.locator('[data-film-phone]')).toBeVisible()
    await shot('03a-照片在手机里')

    await film.choosePhotos([PHOTOS[0], BROKEN, PHOTOS[1], PHOTOS[2]])
    await says('swapped', '说一声护手霜那几句一起去掉了')
    await expect(film.hint).toContainText(film.t('guide.captionsGone'))
    await expect(win.locator('[data-preview-drop-note]'), '坏的那张点了名').toContainText(path.basename(BROKEN, '.jpg'))
    await expect(win.locator('[data-preview-blank-note]').first(), '空着的那句写明不填就不出现').toBeVisible()
    await film.photosIn(3)
    await shot('03b-画面换成自己的照片')
    await win.locator('[data-film-undo]').click()
    await says('photos', '撤销一次就回到原来那三段')
    expect(film.saved().textClips.filter((clip) => clip.text.trim()).length, '撤销后护手霜那六句也回来').toBeGreaterThanOrEqual(1)
    await film.choosePhotos(PHOTOS)
    await film.photosIn(3)
    await film.watch()
    await shot('04-听完一遍')

    const file = await film.export()
    await expect(win.locator('[data-first-film-ask-open]'), '这时才请他说一个新画面').toBeVisible()
    await shot('05-手里有了一条片子')

    await film.ask('第一句改成欢迎光临')
    await expect(win.locator('[data-first-film-words="blank"]'), '先指他自己就能改的').toBeVisible()
    await shot('05b-打字先指路')
    await clickOrFail(win.locator('[data-first-film-want-shot]'), '说要拍新画面')
    await expect(win.locator('[data-first-shot-cost]'), '这一段大约多少钱').toContainText(/5 秒，约 ¥\d/, { timeout: LONG })
    await shot('06-让Nomi替你拍')
    // 指针碰一下，停留时间从头数：下面没了，是因为离开了剪辑页，不是到点了。
    const exported = win.locator('[data-toast-message]', { hasText: uiText('zh-CN', 'timelinePreview.exportComplete') })
    await exported.hover()
    await clickOrFail(win.locator('[data-first-shot-connect]'), '去开户')
    await expect(win.locator('[data-apimart-connect-page]'), '开户页').toBeVisible({ timeout: LONG })
    await expect(exported, '「已导出」不跟到开户页上').toHaveCount(0, { timeout: 2000 })
    await wordsOverPicture(win.locator('[data-film-last-frame]'), '左边是他这条片子的最后一眼，带着他写的那句')
    await shot('07-开户')
    await win.keyboard.press('Escape')
    await expect(win.getByText('第一句改成欢迎光临', { exact: true }).first(), '退回来话还在').toBeVisible({ timeout: LONG })
    // 逐格核成片要解码好几遍，放在走完之后：夹在中间，慢机器上「已导出」那句早就到点收了。
    const size = checkFilm(file)
    for (const [index, frame] of [[0, 3], [0, 76], [0, 151], [1, 153], [1, 200], [1, 273]]) {
      expect(sameAsPhoto(file, frame, PHOTOS[index], size, `photo-${frame}`), `第 ${frame} 帧就是那张照片铺满画面，没有别的字`).toBeGreaterThanOrEqual(99)
    }
    for (const frame of [151, 273, 425]) execFileSync(ffmpeg, ['-v', 'error', '-y', '-ss', String(frame / FPS), '-i', file, '-frames:v', '1', path.join(outDir, `main-成片-${frame}.png`)])

    await backToLibrary(win)
    await expect(win.locator('[data-project-card]'), '项目库里就这一条，叫他写的那句').toContainText(LINE)
    await expectAbsent(win.locator('[data-library-tour]'), {
      provenBy: await proveProbe(win.locator('[data-project-card]'), '项目库已有项目'),
      message: '项目库不再重复展示上方引导',
    })
    const home = film.folder()
    await openFirstFilm(win, '项目库右上问号第一格重开首片')
    await expect(film.title, '保留创作者自己写的那句').toContainText(LINE)
    expect(film.folder(), '重开同一条片子，不另建一份').toBe(home)
    await shot('08-问号重开首片')
    await backToLibrary(win)
    await createBlankProject(win)
    await switchWorkspace(win, 'preview')
    await expectAbsent(film.hint, { provenBy: await proveProbe(win.locator('.workbench-preview-player__stage'), '剪辑页的画面'), message: '别的项目里一条提示都没有' })
    await closeNomiApp(film.app)
  },

  skip: async () => {
    const film = await open('skip', buildWorld({ rootDir: path.join(root, 'skip'), projects: [] }))
    const { win, shot, says } = film
    await openFirstFilm(win)
    await film.typeLine('外面下雪了冷得很快进来坐坐喝一杯热的暖和')
    // 字体自己的上下沿比行高多出几格不算；藏住一行就差一整行。
    await expect.poll(() => film.writing.evaluate((box) => (box.scrollHeight - box.clientHeight) / Number.parseFloat(getComputedStyle(box).lineHeight)), { message: '框里没有藏住的一行' }).toBeLessThan(0.5)
    const line = await film.writing.boundingBox(), bubble = await film.hint.boundingBox()
    expect(boxesTouch(line, bubble), `提示不压字 ${JSON.stringify({ line, bubble })}`).toBe(false)
    await shot('字打得很长')
    await win.keyboard.press('Enter')
    await says('photos', '请他换画面')
    await expect(win.locator('[data-preview-text]').last(), '21 个字排成两行').toHaveAttribute('data-text-lines', /^[^\n]+\n[^\n]+$/)
    await clickOrFail(film.hint.getByRole('button', { name: film.t('guide.notNow') }), '先不换')
    await says('watch', '不换也能往下走')
    await film.watch()
    checkFilm(await film.export())
    await shot('没放照片也能走完')
    await clickOrFail(win.locator('[data-first-film-ask-open]'), '说一个')
    await film.ask('店门口在下雪，窗里亮着灯')
    await expect(win.locator('[data-first-shot-cost]'), '点了「说一个」就直接说价钱').toBeVisible({ timeout: LONG })
    await shot('说一个')
    await closeNomiApp(film.app)
  },

  reverse: async () => {
    const film = await open('reverse', buildWorld({ rootDir: path.join(root, 'reverse'), projects: [] }))
    const { win, shot, says } = film
    await openFirstFilm(win)
    await film.typeLine(LINE)
    await win.keyboard.press('Enter')
    const captions = win.locator('[data-text-clip-id^="first-film-line-"]')
    await proveProbe(captions, '时间轴上护手霜那几句')
    for (let left = await captions.count(); left > 0; left -= 1) {
      await clickOrFail(captions.first(), '选中一句护手霜的字')
      await win.keyboard.press('Delete')
      await expect(captions, '删掉一句少一句').toHaveCount(left - 1)
    }
    await says('photos', '字幕没了，还是请他换画面')
    await film.choosePhotos(PHOTOS.slice(0, 1))
    await film.photosIn(1)
    await expectAbsent(win.locator('[data-film-undo]'), { provenBy: await proveProbe(win.locator('[data-film-watch]'), '从头看的那颗'), message: '本来就没有那几句，不说「一起去掉了」' })
    await shot('先删字幕再换照片')
    await film.watch()
    // 没存就去开户：右上角「导出」藏起来了，指着它的那条也收；回来还在。
    await clickOrFail(win.locator('[data-first-film-ask-open]'), '说一个')
    await film.ask('店门口在下雪')
    await clickOrFail(win.locator('[data-first-shot-connect]'), '去开户')
    await expect(win.locator('[data-apimart-connect-page]')).toBeVisible({ timeout: LONG })
    await expect(film.hint, '开户页上没有别处的提示').toBeHidden()
    await shot('没存就去开户')
    await win.keyboard.press('Escape')
    await expect(film.hint, '回来还请他存').toBeVisible({ timeout: LONG })
    checkFilm(await film.export())
    await closeNomiApp(film.app)
  },

  en: async () => {
    const film = await open('en', buildWorld({ rootDir: path.join(root, 'en'), projects: [] }), { locale: 'en', size: { width: 1024, height: 768 } })
    const { win, shot, says } = film
    await expect(win.locator('[data-library-first-run]')).toBeVisible({ timeout: LONG })
    await shot('01')
    await openFirstFilm(win)
    await shot('02')
    await film.typeLine('Come in from the cold')
    await win.keyboard.press('Enter')
    await says('photos', '请他换画面')
    await clickOrFail(film.hint.getByRole('button', { name: film.t('guide.onPhone') }), '照片在手机里怎么办')
    await shot('03a')
    await film.choosePhotos([PHOTOS[0], BROKEN])
    await says('swapped', '换好了')
    const dropNote = win.locator('[data-preview-drop-note]')
    const dropped = await proveProbe(dropNote, '混了坏照片，点名读不了的那句出来')
    await shot('03b')
    await film.watch()
    await expectAbsent(dropNote, { provenBy: dropped, message: '放过一遍，点名读不了的那句收了' })
    await shot('04')
    await film.export()
    await shot('05')
    await clickOrFail(win.locator('[data-first-film-ask-open]'), 'Describe it：窗口窄、助手收着，存好以后自己摆出来')
    await film.ask('Snow outside the shop')
    await expect(win.locator('[data-first-shot-cost]')).toBeVisible({ timeout: LONG })
    await shot('06')
    await clickOrFail(win.locator('[data-first-shot-connect]'), 'Connect model')
    await expect(win.locator('[data-apimart-connect-page]')).toBeVisible({ timeout: LONG })
    await expectNoCjkInEnglishDom(win, { message: '英文开户页没有中文' })
    await shot('07')
    await closeNomiApp(film.app)
  },

  old: async () => {
    const world = seedOldUserData('projects/v0.18.0-robot-example', { rootDir: path.join(root, 'old') })
    const film = await open('old', world)
    const { win, shot } = film
    const card = win.locator('[data-project-card]').first()
    await expect(card, '老用户的示例项目还在').toContainText('示例：修好一个小机器人', { timeout: LONG })
    await expectAbsent(win.locator('[data-library-first-run]'), { provenBy: await proveProbe(card, '项目卡'), message: '有项目的人看不到第一屏' })
    await shot('项目库')
    await clickOrFail(card, '打开旧的示例项目')
    await switchWorkspace(win, 'generation')
    const pictures = win.locator('.react-flow__node img')
    await expect.poll(() => pictures.evaluateAll((all) => all.filter((item) => item.complete && item.naturalWidth > 0).length), { message: '11 张图都显示', timeout: LONG }).toBeGreaterThanOrEqual(11)
    await shot('打开')
    await switchWorkspace(win, 'preview')
    await expectAbsent(film.hint, { provenBy: await proveProbe(win.locator('[data-shell-project-menu]'), '进了项目'), message: '一条提示都没有' })
    await closeNomiApp(film.app)
  },
}

const failures = []
for (const [name, walk] of Object.entries(scenes)) {
  if (only && !only.includes(name)) continue
  try {
    await walk()
    console.log(`✓ ${name}`)
  } catch (error) {
    failures.push(name)
    console.error(`✗ ${name}：${error instanceof Error ? error.stack : error}`)
  }
}
cleanupTestTemp(root)
console.log(`截图：${outDir}`)
if (failures.length) {
  console.error(`没过：${failures.join('、')}`)
  process.exit(1)
}
process.exit(0)
