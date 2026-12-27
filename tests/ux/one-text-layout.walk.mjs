// 预览里字在哪断行，导出就在哪断行（nomi-collab#431）。
// 三种字（标题卡 / 带样子的字幕 / 老式无样子字幕）× 三种画幅：预览舞台截图和导出成片那一帧缩到同样大小叠起来，逐块比墨迹范围。
// 画面是一张纯黑图，所以墨迹 = 亮像素 = 字（和它的底条）。预览没出字、导出没出字都算红。
// 用法：pnpm run build && node tests/ux/one-text-layout.walk.mjs --out <仓库外目录>
//   NOMI_OLD_PROJECT=<旧项目的 project.json>  另跑一站：用它里面真的字幕，且打开后项目里的字一个字节不变。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import { expect } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { assetUrl, timelineProject } from './_timelineProject.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const OUT = walkEvidenceDir()
fs.mkdirSync(OUT, { recursive: true })
const FPS = 30
const ASPECTS = ['9:16', '16:9', '1:1']
// 三块横带各放一种字，带与带不相交；数是画面高的比例。
const BANDS = { title: [0.08, 0.36], caption: [0.38, 0.66], free: [0.68, 0.96] }
const TEXTS = [
  { id: 'title', text: '夏天的第一场雨来了啊', style: 'title', position: { x: 0.5, y: 0.22 } },
  { id: 'caption', text: '他抬头看了一眼窗外的天色说走吧', style: 'caption', look: { preset: 'classic-white-stroke' }, position: { x: 0.5, y: 0.52 } },
  { id: 'free', text: '那一年我们都以为日子还很长很长', style: 'caption', position: { x: 0.5, y: 0.82 } },
]

function scene(id, aspect, textClips, frames) {
  return timelineProject(id, (staged) => {
    const dir = path.join(staged, 'assets', 'generated')
    fs.mkdirSync(dir, { recursive: true })
    execFileSync(ffmpegPath, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=640x640', '-frames:v', '1', path.join(dir, 'black.png')])
    const image = { id: 'bg', type: 'image', sourceNodeId: 'n0', label: 'black', url: assetUrl(id, 'black.png'), startFrame: 0, endFrame: frames, frameCount: frames, offsetStartFrame: 0, offsetEndFrame: 0 }
    const track = (type) => ({ id: `${type}Track`, type, label: type, clips: type === 'image' ? [image] : [] })
    return { timeline: {
      version: 1, fps: FPS, scale: 1, playheadFrame: 0, aspect, aspectAuthority: 'explicit', resolution: '720p', quality: 'standard',
      textClips, transitions: [], tracks: ['image', 'video', 'audio'].map(track),
    } }
  })
}

const gray = (file, width, height, at) => execFileSync(ffmpegPath,
  ['-v', 'error', ...(at === undefined ? [] : ['-ss', String(at)]), '-i', file, '-frames:v', '1', '-vf', `scale=${width}:${height}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
  { maxBuffer: 64 << 20 })

/** 一块横带里亮像素的外接框；没有墨返回 null。边上 3% 不看（舞台的描边和圆角）。 */
function ink(pixels, width, height, [from, to]) {
  let left = width, right = -1, top = height, bottom = -1
  for (let y = Math.round(from * height); y < Math.round(to * height); y += 1) {
    for (let x = Math.round(width * 0.02); x < width * 0.98; x += 1) {
      if (pixels[y * width + x] < 110) continue
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
    }
  }
  return right < 0 ? null : { left, right, top, bottom }
}

/** 叠图：预览进红、导出进绿和蓝。对上的是白，只在预览里的是红，只在导出里的是青。 */
function overlayPng(preview, film, width, height, file) {
  const rgb = Buffer.alloc(width * height * 3)
  for (let i = 0; i < width * height; i += 1) { rgb[i * 3] = preview[i]; rgb[i * 3 + 1] = film[i]; rgb[i * 3 + 2] = film[i] }
  execFileSync(ffmpegPath, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-i', '-', '-frames:v', '1', file], { input: rgb })
}

const failures = []
const report = []

async function exportFilm(win, project) {
  const dir = path.join(project.root, 'exports')
  await win.locator('[data-export-busy="false"]').first().click()
  const films = () => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith('.mp4')) : [])
  await expect.poll(() => films().length, { timeout: stationTimeout({ operations: 20 }) }).toBeGreaterThan(0)
  await win.locator('[data-export-busy="false"]').first().waitFor({ timeout: stationTimeout({ operations: 20 }) })
  return path.join(dir, films()[0])
}

/** 舞台截图（导航时的选中框、编辑光标不在墨迹阈值里要求干净，所以调用方先让画面处在要比的状态）。 */
async function stageShot(win, name) {
  const stage = win.locator('.workbench-preview-player__stage:visible').first()
  await win.waitForTimeout(700)
  const file = path.join(OUT, `${name}.png`)
  await stage.screenshot({ path: file, caret: 'hide', scale: 'css' })
  const box = await stage.boundingBox()
  return { file, box, width: Math.round(box.width), height: Math.round(box.height) }
}

function compare(label, shot, film, at, band) {
  const { width, height } = shot
  const preview = gray(shot.file, width, height)
  const exported = gray(film, width, height, at)
  overlayPng(preview, exported, width, height, path.join(OUT, `overlay-${label}.png`))
  const a = ink(preview, width, height, band), b = ink(exported, width, height, band)
  const off = a && b ? Math.max(...['left', 'right', 'top', 'bottom'].map((side) => Math.abs(a[side] - b[side]))) : Infinity
  const ok = off <= 3
  report.push(`${ok ? 'ok ' : 'RED'} ${label} 偏 ${off}px 预览 ${JSON.stringify(a)} 导出 ${JSON.stringify(b)}`)
  if (!ok) failures.push(label)
}

/** 像人一样在时间尺上点一下那条字的中点：播放头过去，不选中它（选中框的把手会进墨迹）。 */
async function goToText(win, id) {
  const clip = await win.locator(`[data-shortcut-surface="timeline"]:visible [data-text-clip-id="${id}"]`).first().boundingBox()
  const ruler = await win.locator('.workbench-timeline__ruler-content:visible').first().boundingBox()
  await win.mouse.click(clip.x + clip.width / 2, ruler.y + ruler.height / 2)
}

const middleSecond = (clip) => (clip.startFrame + clip.endFrame) / 2 / FPS
const frameMd5 = (film, at) => execFileSync(ffmpegPath, ['-v', 'error', '-ss', String(at), '-i', film, '-frames:v', '1', '-f', 'md5', '-']).toString().trim()

async function runScene(name, aspect, textClips, { edit = false, band } = {}) {
  const id = `one-text-${name}`
  const project = scene(id, aspect, textClips, Math.max(...textClips.map((clip) => clip.endFrame)))
  const { app, win } = await project.open('[data-text-clip-id] >> nth=0')
  try {
    const before = JSON.stringify(project.savedTimeline().textClips)
    const shots = []
    for (const clip of textClips) {
      await goToText(win, clip.id)
      shots.push(await stageShot(win, `preview-${name}-${clip.id}`))
    }
    const film = await exportFilm(win, project)
    for (const [index, clip] of textClips.entries()) {
      const at = middleSecond(clip), label = `${name}-${clip.id}`
      execFileSync(ffmpegPath, ['-v', 'error', '-y', '-ss', String(at), '-i', film, '-frames:v', '1', path.join(OUT, `export-${label}.png`)])
      compare(label, shots[index], film, at, band ?? BANDS[clip.id])
      report.push(`帧指纹 ${label} ${frameMd5(film, at)}`)
    }
    expect(JSON.stringify(project.savedTimeline().textClips), `${name}：打开、看、导出之后项目里的字原样`).toBe(before)
    if (edit) {
      // 画面里双击进编辑：边打边看的就是成片。打进去的还是原文，所以还能和同一帧比。
      for (const clip of textClips) {
        await goToText(win, clip.id)
        const stage = await win.locator('.workbench-preview-player__stage:visible').first().boundingBox()
        await win.mouse.dblclick(stage.x + clip.position.x * stage.width, stage.y + clip.position.y * stage.height)
        const editor = win.locator('.workbench-preview-player textarea').first()
        await editor.waitFor({ timeout: stationTimeout({ operations: 2 }) })
        await editor.fill(clip.text)
        // 全选状态留一张给人看（不参与比对）：选中时浏览器不许把字重画一遍。
        await editor.evaluate((el) => el.select())
        await stageShot(win, `selected-${name}-${clip.id}`)
        await editor.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length))
        // 量的是字的墨迹：输入框的描边、光标和刚才导出的提示条不是字，量之前藏掉。
        const chrome = await win.addStyleTag({ content: '.workbench-preview-player__text-edit{box-shadow:none!important;caret-color:transparent!important}[data-toast-message]{visibility:hidden}.mantine-Notification-root,.mantine-Notifications-root{display:none!important}' })
        compare(`${name}-${clip.id}-editing`, await stageShot(win, `editing-${name}-${clip.id}`), film, middleSecond(clip), BANDS[clip.id])
        await chrome.evaluate((node) => node.remove())
        await editor.press('Escape')
      }
    }
  } finally {
    await app.close()
  }
}

// NOMI_TEXT_PERF=1：三百句字幕，按住时间尺来回拖播放头，报每帧用时。改前改后各跑一次。
if (process.env.NOMI_TEXT_PERF) {
  const many = Array.from({ length: 300 }, (_, i) => ({ id: `s${i}`, text: `第 ${i} 句：他抬头看了一眼窗外的天色说走吧`, style: 'caption', look: { preset: 'classic-white-stroke' }, startFrame: i * 6, endFrame: i * 6 + 6 }))
  const project = scene('one-text-perf', '9:16', many, 1800)
  const { app, win } = await project.open('[data-text-clip-id] >> nth=0')
  try {
    const ruler = await win.locator('.workbench-timeline__ruler-content:visible').first().boundingBox()
    const span = Math.min(ruler.width - 40, 560)
    await win.evaluate(() => {
      window.__frames = []
      let last = performance.now()
      const tick = (now) => { window.__frames.push(now - last); last = now; window.__raf = requestAnimationFrame(tick) }
      window.__raf = requestAnimationFrame(tick)
    })
    await win.mouse.move(ruler.x + 10, ruler.y + ruler.height / 2)
    await win.mouse.down()
    const start = Date.now()
    for (let round = 0; round < 4; round += 1) {
      await win.mouse.move(ruler.x + 10 + span, ruler.y + ruler.height / 2, { steps: 60 })
      await win.mouse.move(ruler.x + 10, ruler.y + ruler.height / 2, { steps: 60 })
    }
    await win.mouse.up()
    const took = Date.now() - start
    const frames = await win.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__frames.sort((a, b) => a - b) })
    const at = (q) => frames[Math.floor((frames.length - 1) * q)].toFixed(1)
    console.log(`拖播放头 300 句：480 步 ${took}ms，帧间隔 中位 ${at(0.5)}ms p95 ${at(0.95)}ms 最长 ${at(1)}ms（${frames.length} 帧）`)
  } finally {
    await app.close()
  }
  process.exit(0)
}

// 一条字轨上两条字不能叠着放：三种字一人一秒，依次比。
for (const aspect of ASPECTS) {
  await runScene(aspect.replace(':', 'x'), aspect, TEXTS.map((clip, index) => ({ ...clip, startFrame: index * 30, endFrame: (index + 1) * 30 })), { edit: true })
}

if (process.env.NOMI_OLD_PROJECT) {
  const saved = JSON.parse(fs.readFileSync(process.env.NOMI_OLD_PROJECT, 'utf8'))
  const old = (saved.payload?.timeline ?? saved.timeline).textClips
  // 旧项目的字原样搬过来（位置、大小、样子都不补），只把时间挪到开头，一条一秒。
  const moved = old.slice(0, 3).map((clip, index) => ({ ...clip, startFrame: index * 30, endFrame: (index + 1) * 30 }))
  await runScene('old', '9:16', moved, { band: [0.05, 0.95] })
}

fs.writeFileSync(path.join(OUT, 'report.txt'), `${report.join('\n')}\n`)
console.log(report.join('\n'))
console.log(`证据目录 ${OUT}`)
if (failures.length) { console.error(`WALK FAIL: 预览和导出对不上 ${failures.join('、')}`); process.exit(1) }
console.log('WALK PASS')
