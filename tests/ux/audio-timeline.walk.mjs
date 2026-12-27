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
import { screenshotSettled } from './_assert.mjs'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { newProjectEntry } from './_shell.mjs'

const require = createRequire(import.meta.url)
const FFMPEG = require('ffmpeg-static')
const FFPROBE = require('@ffprobe-installer/ffprobe').path
const repoRoot = process.cwd()
const shotsDir = path.join(repoRoot, 'tests/ux/shots/audio-timeline')
fs.mkdirSync(shotsDir, { recursive: true })
const temp = makeTempDir('nomi-audio-timeline-')
const AUDIO = path.join(temp, 'probe-tone-3s.mp3')
execFileSync(FFMPEG, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:a', 'libmp3lame', '-q:a', '4', AUDIO], { stdio: 'pipe' })
const OTHER_FORMATS = ['flac', 'm4a'].map((ext) => path.join(temp, `other-tone.${ext}`))
for (const file of OTHER_FORMATS) execFileSync(FFMPEG, ['-y', '-i', AUDIO, file], { stdio: 'pipe' })

const userData = path.join(temp, 'user-data')
const projectsDir = path.join(temp, 'projects')
fs.mkdirSync(userData, { recursive: true })
fs.mkdirSync(projectsDir, { recursive: true })
const testStart = Date.now()

const results = []
let n = 0
function check(name, ok, detail) { results.push({ name, ok }); console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`) }

let { app, win } = await launchNomiApp({ name: 'audio-timeline', userDataDir: userData, projectsDir })
const getWin = () => {
  const live = app.windows().filter((w) => !w.isClosed())
  win = live.find((w) => { try { return /projectId=/.test(w.url()) } catch { return false } }) || live[live.length - 1] || win
  return win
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
async function clickText(sel, text, ms = 1400) {
  const el = getWin().locator(sel, { hasText: text }).first()
  if (await el.count()) { await el.click({ timeout: 4000 }).catch(() => {}); await getWin().waitForTimeout(ms); return true }
  return false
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
  const projectId = (/projectId=([^&]+)/.exec(getWin().url()) || [])[1] || ''
  check('新建并进入项目', Boolean(projectId), decodeURIComponent(projectId).slice(-28))

  // 上传 mp3 进库（音频走项目文件源）
  await getWin().evaluate(() => window.dispatchEvent(new CustomEvent('nomi-open-files-panel')))
  await getWin().waitForTimeout(800)
  const picker = getWin().locator('input[aria-label="素材文件选择器"]')
  const accept = (await picker.getAttribute('accept').catch(() => '')) || ''
  const unpickable = ['.mp3', '.wav', '.flac', '.m4a', '.mp4', '.mov'].filter((ext) => !accept.includes(ext))
  check('上传框认得音频和视频的扩展名', unpickable.length === 0, unpickable.length ? `不认 ${unpickable.join(' ')}，accept="${accept}"` : '')
  await picker.setInputFiles([AUDIO, ...OTHER_FORMATS]).catch((e) => console.log('upload err', e.message))
  await getWin().waitForTimeout(4000)
  await getWin().keyboard.press('Escape').catch(() => {})

  // 切到预览（时间轴在此）
  await clickText('button, [role="button"], [role="tab"]', '预览', 1600)
  await getWin().waitForTimeout(800)

  // 合成拖放：读 workspace 文件拿音频 relativePath → 构造素材库拖拽 payload → 真 DragEvent 投到音频轨。
  const dropResult = await getWin().evaluate(async (pid) => {
    const bridge = window.nomiDesktop
    const listed = await bridge.workspace.listFiles({ projectId: pid, limit: 500 })
    const flat = []
    const walk = (nodes) => { for (const nd of nodes) { flat.push(nd); if (nd.children) walk(nd.children) } }
    walk(listed.items || [])
    const audio = flat.find((f) => f.kind === 'audio' && /probe-tone/.test(f.name))
    if (!audio) return { ok: false, why: 'audio not in workspace files', kinds: flat.map((f) => f.kind) }
    const audioNames = flat.filter((f) => f.kind === 'audio').map((f) => f.name)
    const renderUrl = `nomi-local://asset/${encodeURIComponent(pid)}/${audio.relativePath.split('/').map(encodeURIComponent).join('/')}`
    const payload = JSON.stringify({ kind: 'audio', name: audio.name, renderUrl, origin: { source: 'project', projectId: pid, relativePath: audio.relativePath } })
    const dt = new DataTransfer()
    dt.setData('application/x-nomi-asset-ref', payload)
    dt.setData('application/x-nomi-timeline-audio-0', '')
    // 没有配乐时没有配乐行：拎着配乐进了时间轴，那一行才亮出来。
    const timeline = [...document.querySelectorAll('.workbench-timeline')].find((panel) => panel.offsetParent)
    const enter = timeline?.querySelector('.workbench-timeline__tracks')
    enter?.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }))
    await new Promise((settled) => setTimeout(settled, 300))
    const trackClips = timeline?.querySelector('[data-track-type="audio"] .workbench-timeline-track__clips')
    if (!trackClips) return { ok: false, why: '拎着配乐进来，配乐那一行没亮出来' }
    const rect = trackClips.getBoundingClientRect()
    const opts = { bubbles: true, cancelable: true, clientX: rect.left + 1, clientY: rect.top + 20, dataTransfer: dt }
    trackClips.dispatchEvent(new DragEvent('dragenter', opts))
    trackClips.dispatchEvent(new DragEvent('dragover', opts))
    trackClips.dispatchEvent(new DragEvent('drop', opts))
    return { ok: true, name: audio.name, audioNames }
  }, projectId).catch((e) => ({ ok: false, why: e.message }))
  check('音频在项目文件源 + 投放到音频轨', dropResult.ok, dropResult.why || dropResult.name)
  const lost = OTHER_FORMATS.map((file) => path.extname(file)).filter((ext) => !dropResult.audioNames?.some((name) => name.endsWith(ext)))
  check('flac、m4a 传进来也留得住', lost.length === 0, lost.length ? `不见了：${lost.join(' ')}` : '')
  await getWin().waitForTimeout(2500) // readAudioDurationSeconds(异步) + 落 clip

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

  // 真实导出 mp4 → ffprobe 验有 aac 音轨
  await getWin().locator('[aria-label="导出 MP4"]').first().click({ timeout: 3000 }).catch((e) => console.log('export click', e.message))
  // 等导出完成（白底视频+音频混音，几秒）
  let out = null
  for (let i = 0; i < 40 && !out; i++) {
    await getWin().waitForTimeout(1500)
    const docs = projectsDir
    const found = []
    const scan = (dir, depth) => { if (depth > 4) return; let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const e of ents) { const p = path.join(dir, e.name); if (e.isDirectory()) scan(p, depth + 1); else if (e.name.endsWith('.mp4') && p.includes('/exports/')) { try { if (fs.statSync(p).mtimeMs > testStart) found.push(p) } catch { /* */ } } } }
    try { scan(docs, 0) } catch { /* */ }
    if (found.length) out = found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
  }
  if (out) {
    let probe = ''
    try { probe = execFileSync(FFPROBE, ['-v', 'error', '-show_streams', '-select_streams', 'a', '-of', 'default=noprint_wrappers=1:nokey=0', out]).toString() } catch (e) { probe = `ffprobe err: ${e.message}` }
    const hasAudio = /codec_type=audio/.test(probe)
    const isAac = /codec_name=aac/.test(probe)
    check('导出 mp4 有音轨', hasAudio, path.basename(out))
    check('音轨编码=aac（混音成功）', isAac, (probe.match(/codec_name=\w+/) || [''])[0])
  } else {
    check('导出 mp4 有音轨', false, '未找到导出产物（导出可能未完成/失败）')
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
