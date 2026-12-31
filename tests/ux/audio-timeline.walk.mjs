// 音频成时间轴一等公民 R13 走查 —— 真 app 真 mp3，验四件：
//  ⓪ 上传框认音频和视频的扩展名；mp3、flac、m4a 三种传进来都留得住（flac、m4a 曾经「上传成功却不见了」）
//  ① 素材库音频拖到「音频轨」成 audio clip（Playwright 合成拖拽不带自定义 MIME，故用真 DragEvent+DataTransfer）
//  ② 预览播放能听到（<audio> 元素挂载 + 播放中 currentTime 推进）
//  ③ 真实 ffmpeg 导出 mp4 带 aac 音轨（ffprobe 实证 = 终极证明）
// 用法: node tests/ux/audio-timeline.walk.mjs
// 夹具当场造：3 秒正弦波 mp3 用打包的 ffmpeg 生成，导出验音轨用打包的 ffprobe——不依赖开发机预先放好的文件
// 或 Homebrew 路径（夜跑 run 40035294026 在 Linux 上就是「缺 .tmp/probe-tone-3s.mp3」当场退出）。
import { launchNomiApp } from './_launchApp.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { require as tsxRequire } from 'tsx/cjs/api'
import { expect, expectCount, expectVisible, screenshotSettled } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { newProjectEntry, switchWorkspace } from './_shell.mjs'
import { startPreviewExport } from './_previewExport.mjs'

const { startAssetLibraryDrag } = tsxRequire('../../src/workbench/assets/assetLibraryDrag.ts', import.meta.url)
const { isExportJobTerminalStatus } = tsxRequire('../../electron/shared/contracts/exportTypes.ts', import.meta.url)
const require = createRequire(import.meta.url)
const FFMPEG = require('ffmpeg-static')
const FFPROBE = require('@ffprobe-installer/ffprobe').path
const repoRoot = process.cwd()
const shotsDir = path.join(repoRoot, 'tests/ux/shots/audio-timeline')
fs.mkdirSync(shotsDir, { recursive: true })
const temp = makeTempDir('nomi-audio-timeline-')
const AUDIO = path.join(temp, 'probe-tone-3s.mp3')
execFileSync(FFMPEG, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:a', 'libmp3lame', '-q:a', '4', AUDIO], { stdio: 'pipe' })
// 纯配乐按产品约定不出黑片。先只验配乐能播，导出前再把同次入库的无声图片放到画面轨。
const PICTURE = path.join(temp, 'probe-still.png')
execFileSync(FFMPEG, ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180', '-frames:v', '1', '-threads', '1', PICTURE], { stdio: 'pipe' })
const OTHER_FORMATS = ['flac', 'm4a'].map((ext) => path.join(temp, `other-tone.${ext}`))
for (const file of OTHER_FORMATS) execFileSync(FFMPEG, ['-y', '-i', AUDIO, file], { stdio: 'pipe' })

const userData = path.join(temp, 'user-data')
const projectsDir = path.join(temp, 'projects')
fs.mkdirSync(userData, { recursive: true })
fs.mkdirSync(projectsDir, { recursive: true })

const results = []
let n = 0
function check(name, ok, detail) { results.push({ name, ok }); console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`) }

let { app, win } = await launchNomiApp({ name: 'audio-timeline', userDataDir: userData, projectsDir, initialLocalStorage: { 'nomi:locale:v1': 'zh-CN' } })
const getWin = () => {
  const live = app.windows().filter((w) => !w.isClosed())
  win = live.find((w) => { try { return /projectId=/.test(w.url()) } catch { return false } }) || live[live.length - 1] || win
  return win
}
// 只验刚点出的这一部，空闲按钮、旧片或工作目录里的半成品都不是导出回执。
async function exportFilm(win, projectId) {
  const list = () => win.evaluate(() => window.nomiDesktop.exports.list())
  const previous = new Set((await list()).map(job => job.id))
  await startPreviewExport(win)
  let job
  await expect.poll(async () => {
    if (job) {
      job = await win.evaluate(id => window.nomiDesktop.exports.status(id), job.id)
    } else {
      const added = (await list()).filter(item => item.projectId === projectId && !previous.has(item.id))
      if (added.length > 1) throw new Error('本次导出生成了多条任务')
      job = added[0]
    }
    if (!job) {
      const failure = await win.locator('[data-preview-export-error]:visible').allTextContents()
      if (failure.length) throw new Error(failure.join(' · '))
      return '尚未建导出任务'
    }
    if (isExportJobTerminalStatus(job.status) && job.status !== 'succeeded') {
      throw new Error([job.status, job.error?.code, job.error?.message].filter(Boolean).join(' · '))
    }
    return job.status
  }, { message: '本次音频导出任务完成', timeout: stationTimeout({ operations: 4 }) }).toBe('succeeded')
  const receipt = await win.evaluate(id => window.nomiDesktop.exports.verify(id), job.id)
  expect(receipt).toMatchObject({ jobId: job.id, verified: true, contentDecoded: true })
  const out = fs.realpathSync.native(job.result.outputPath)
  expect(out.startsWith(fs.realpathSync.native(projectsDir) + path.sep)).toBe(true)
  expect(path.extname(out)).toBe('.mp4')
  return out
}

async function snap(name) { n += 1; try { await screenshotSettled(getWin(), { path: path.join(shotsDir, `${String(n).padStart(2, '0')}-${name}.png`) }) } catch { /* */ } }
async function dismiss() {
  for (let i = 0; i < 6; i++) {
    const skip = getWin().locator('button, [role="button"], a', { hasText: /跳过|完成|知道了|开始创作|稍后|关闭/ }).first()
    if (await skip.count()) await skip.click({ timeout: 800 }).catch(() => {})
    await getWin().keyboard.press('Escape').catch(() => {})
    await getWin().waitForTimeout(220)
  }
}
// Chromium 的合成拖拽不自动带素材库 MIME，由同一个生产入口写入，然后拿真实 DataTransfer 拖到对应的轨道。
async function dropAsset(win, projectId, { kind, name, relativePath }, rowKind) {
  const renderUrl = `nomi-local://asset/${encodeURIComponent(projectId)}/${relativePath.split('/').map(encodeURIComponent).join('/')}`
  const asset = { kind, name, renderUrl, origin: { source: 'project', projectId, relativePath } }
  const entries = []
  startAssetLibraryDrag({ setData: (type, text) => entries.push([type, text]) }, [asset], asset)
  const dataTransfer = await win.evaluateHandle((pairs) => {
    const data = new DataTransfer()
    for (const [type, text] of pairs) data.setData(type, text)
    return data
  }, entries)
  try {
    const timeline = win.locator('.workbench-timeline:visible').first()
    await timeline.locator('.workbench-timeline__tracks').dispatchEvent('dragenter', { dataTransfer })
    // 配乐和画面各有第一行。新静帧落在主画面行，只有旧项目的底图行才标 image。
    const track = timeline.locator(`[data-row-kind="${rowKind}"][data-row-layer="0"]`)
    const clips = track.locator('[data-drop-valid="true"]')
    await expectVisible(clips, `拖入 ${name} 后亮起对应轨道`)
    await clips.evaluate((el, data) => {
      const rect = el.getBoundingClientRect()
      const opts = { bubbles: true, cancelable: true, clientX: rect.left + 1, clientY: rect.top + 20, dataTransfer: data }
      for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, opts))
    }, dataTransfer)
    const landed = track.getByTestId('timeline-clip')
    await expectCount(landed, 1, `${name} 只落一段`)
    await expect(landed, `落下的片段类型与 ${name} 一致`).toHaveAttribute('data-clip-type', kind)
    return landed
  } finally {
    await dataTransfer.dispose()
  }
}

try {
  await win.evaluate(() => { localStorage.setItem('nomi-color-scheme', 'light') })
  await win.reload(); await win.waitForTimeout(1600)
  await dismiss()

  // 空 NOMI_PROJECTS_DIR → 点「新建空白项目」建并进项目。
  await newProjectEntry(getWin()).click()
  await getWin().waitForTimeout(2600)
  await dismiss()
  await getWin().waitForTimeout(1500)
  const projectId = decodeURIComponent((/projectId=([^&]+)/.exec(getWin().url()) || [])[1] || '')
  check('新建并进入项目', Boolean(projectId), projectId.slice(-28))

  // 上传 mp3 进库（音频走项目文件源）
  await getWin().evaluate(() => window.dispatchEvent(new CustomEvent('nomi-open-files-panel')))
  await getWin().waitForTimeout(800)
  const picker = getWin().locator('input[aria-label="素材文件选择器"]')
  const accept = (await picker.getAttribute('accept').catch(() => '')) || ''
  const unpickable = ['.mp3', '.wav', '.flac', '.m4a', '.mp4', '.mov'].filter((ext) => !accept.includes(ext))
  check('上传框认得音频和视频的扩展名', unpickable.length === 0, unpickable.length ? `不认 ${unpickable.join(' ')}，accept="${accept}"` : '')
  const samples = [AUDIO, ...OTHER_FORMATS, PICTURE]
  await picker.setInputFiles(samples)
  let files
  await expect.poll(async () => {
    files = await getWin().evaluate(async (pid) => {
      const listed = await window.nomiDesktop.workspace.listFiles({ projectId: pid, limit: 500 })
      const flatten = (items) => items.flatMap(item => item.children?.length ? flatten(item.children) : [item])
      return flatten(listed.items ?? [])
    }, projectId)
    return files.map(file => file.name)
  }, { message: '三种音频与一张静帧都在项目里', timeout: stationTimeout() }).toEqual(expect.arrayContaining(samples.map(file => path.basename(file))))
  await getWin().keyboard.press('Escape')
  await switchWorkspace(getWin(), 'preview')
  const audio = files.find(file => file.kind === 'audio' && file.name === path.basename(AUDIO))
  const picture = files.find(file => file.kind === 'image' && file.name === path.basename(PICTURE))
  expect(audio, '项目文件源认出 MP3').toBeDefined()
  expect(picture, '项目文件源认出静帧').toBeDefined()
  const music = await dropAsset(getWin(), projectId, audio, 'sound')
  check('音频在项目文件源 + 投放到音频轨', (await music.count()) === 1, audio.name)
  const lost = OTHER_FORMATS.filter(sample => !files.some(file => file.kind === 'audio' && file.name === path.basename(sample)))
  check('flac、m4a 传进来也留得住', lost.length === 0, lost.length ? `不见了：${lost.join(' ')}` : '')

  const clipProbe = await getWin().evaluate(() => {
    const clips = document.querySelectorAll('[data-track-type="audio"] .workbench-timeline-clip')
    return { count: clips.length, label: clips[0]?.textContent?.trim().slice(0, 24) || '' }
  })
  check('音频轨上出现 audio clip', clipProbe.count > 0, `count=${clipProbe.count} label="${clipProbe.label}"`)
  await snap('audio-clip-on-track')

  // 预览播放 → <audio> 应挂载且播放中 currentTime 推进
  await getWin().locator('[aria-label="播放"]:visible').first().click({ timeout: 2000 }).catch(() => {})
  await getWin().waitForTimeout(1400)
  const audioPlay = await getWin().evaluate(() => {
    const a = document.querySelector('audio')
    if (!a) return { mounted: false }
    return { mounted: true, hasSrc: Boolean(a.src), paused: a.paused, currentTime: Math.round(a.currentTime * 100) / 100 }
  })
  check('预览 <audio> 挂载且在播放（currentTime 推进）', audioPlay.mounted && audioPlay.hasSrc && audioPlay.currentTime > 0, JSON.stringify(audioPlay))
  await getWin().locator('[aria-label="暂停"]:visible, [aria-label="播放"]:visible').first().click({ timeout: 1500 }).catch(() => {})
  await snap('preview-playing')

  await dropAsset(getWin(), projectId, picture, 'picture')
  await expectCount(music, 1, '加画面后原配乐仍在')
  await snap('picture-and-audio')
  // 真实导出 mp4 → ffprobe 验有 aac 音轨
  try {
    const out = await exportFilm(getWin(), projectId)
    let probe = ''
    try { probe = execFileSync(FFPROBE, ['-v', 'error', '-show_streams', '-select_streams', 'a', '-of', 'default=noprint_wrappers=1:nokey=0', out]).toString() } catch (e) { probe = `ffprobe err: ${e.message}` }
    const hasAudio = /codec_type=audio/.test(probe)
    const isAac = /codec_name=aac/.test(probe)
    check('导出 mp4 有音轨', hasAudio, path.basename(out))
    check('音轨编码=aac（混音成功）', isAac, (probe.match(/codec_name=\w+/) || [''])[0])
  } catch (error) {
    check('导出 mp4 有音轨', false, error.message)
    throw error
  }
} catch (e) {
  console.log('WALK ERROR:', e.stack || e.message)
  process.exitCode = 1
} finally {
  console.log('\n=== 结果 ===')
  console.log(`${results.filter((r) => r.ok).length}/${results.length} 通过`)
  // 以前只打印「x/y 通过」、退出码恒 0：有一项没过也算绿。没有一项检查跑到也是红。
  if (!results.length || results.some((r) => !r.ok)) process.exitCode = 1
  await app.close().catch(() => {})
}
