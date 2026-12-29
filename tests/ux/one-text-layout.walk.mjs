// 预览里字在哪断行，导出就在哪断行。
// 三种字（标题卡 / 带样子的字幕 / 老式无样子字幕）× 三种画幅：预览舞台截图和导出成片那一帧缩到同样大小叠起来，逐块比墨迹范围。
// 画面是一张纯黑图，所以墨迹 = 亮像素 = 字（和它的底条）。预览没出字、导出没出字都算红。
// 用法：pnpm run build && node tests/ux/one-text-layout.walk.mjs --out <仓库外目录>
//   NOMI_OLD_PROJECT=<旧项目的 project.json>  另跑一站：用它里面真的字幕，且打开后项目里的字一个字节不变。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import { clickOrFail, expect } from './_assert.mjs'
import { startPreviewExport } from './_previewExport.mjs'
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
  await startPreviewExport(win, 'one-text-layout 导出')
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

/** 打字：从别的字改成一句要折行的话，边打边看的样子 = 回车之后 = 成片。中文一句（末行本会只剩一个字）、英文一句。 */
async function typingStation() {
  const look = { preset: 'classic-white-stroke' }
  const typed = [
    { id: 'zh', from: '好', to: '他抬头看了一眼窗外的天色说走吧', band: [0.08, 0.45] },
    { id: 'en', from: 'hi', to: 'wait for the first summer rain before we head back home', band: [0.55, 0.92] },
  ]
  const clips = typed.map(({ id, from }, index) => ({ id, text: from, style: 'caption', look, position: { x: 0.5, y: index ? 0.73 : 0.27 }, startFrame: index * 30, endFrame: (index + 1) * 30 }))
  const project = scene('one-text-typing', '9:16', clips, 60)
  const { app, win } = await project.open('[data-text-clip-id] >> nth=0')
  try {
    const shots = []
    for (const [index, { id, to }] of typed.entries()) {
      await goToText(win, id)
      const stage = win.locator('.workbench-preview-player__stage:visible').first()
      const box = await stage.boundingBox()
      await win.mouse.dblclick(box.x + clips[index].position.x * box.width, box.y + clips[index].position.y * box.height)
      const editor = win.locator('.workbench-preview-player textarea').first()
      await editor.waitFor({ timeout: stationTimeout({ operations: 2 }) })
      await editor.fill(to.slice(0, -1))
      await editor.press('End')
      await win.keyboard.type(to.slice(-1))
      await stage.screenshot({ path: path.join(OUT, `caret-${id}.png`), caret: 'initial', scale: 'css' })
      const chrome = await win.addStyleTag({ content: '.workbench-preview-player__text-edit{box-shadow:none!important;caret-color:transparent!important}[data-toast-message]{visibility:hidden}.mantine-Notification-root,.mantine-Notifications-root{display:none!important}' })
      const lines = await editor.getAttribute('data-text-lines')
      shots.push({ lines, shot: await stageShot(win, `typing-${id}`) })
      await chrome.evaluate((node) => node.remove())
      await editor.press('Enter')
      await goToText(win, id)
      // 双击改过字，这条现在是选中的：量的是选中框里那块。
      const committed = await win.locator('.workbench-overlay-selection:visible [data-text-lines]').first().getAttribute('data-text-lines')
      expect(committed, `${id}：回车之后断在和打字时一样的地方`).toBe(lines)
      report.push(`打字 ${id} 断成 ${JSON.stringify(lines.split('\n'))}`)
      // 改完字，选中框跟着新的字走（原来只有「好」一个字那么窄），两边都包住字、也不空出一大截。
      const frame = await stage.boundingBox()
      const chosen = await win.locator('.workbench-overlay-selection:visible').first().boundingBox()
      const { file, width, height } = shots[index].shot
      const words = ink(gray(file, width, height), width, height, typed[index].band)
      const left = chosen.x - frame.x, right = left + chosen.width
      expect(left <= words.left + 3 && right >= words.right - 3, `${id}：改字之后选框包住整句（框 ${left.toFixed(0)}–${right.toFixed(0)}，字 ${words.left}–${words.right}）`).toBe(true)
      expect(chosen.width - (words.right - words.left), `${id}：选框不比字宽出一大截`).toBeLessThan(30)
      await stage.screenshot({ path: path.join(OUT, `selected-after-edit-${id}.png`), scale: 'css' })
      report.push(`ok  改字后选框 ${id} 框 ${left.toFixed(0)}–${right.toFixed(0)} 字 ${words.left}–${words.right}`)
    }
    await expect.poll(() => project.savedTimeline().textClips.map((clip) => clip.text), {
      message: '打进去的字存住了',
      timeout: stationTimeout({ operations: 2 }),
    }).toEqual(typed.map((entry) => entry.to))
    const film = await exportFilm(win, project)
    for (const [index, { id, band }] of typed.entries()) compare(`typing-${id}`, shots[index].shot, film, middleSecond(clips[index]), band)
  } finally {
    await app.close()
  }
}

/** 缩窗口、播放暂停、拖动、缩小、换画幅再换回来：断在哪不变。 */
async function stabilityStation() {
  const clip = { id: 'caption', text: '他抬头看了一眼窗外的天色说走吧', style: 'caption', look: { preset: 'classic-white-stroke' }, position: { x: 0.5, y: 0.5 }, startFrame: 0, endFrame: 90 }
  const project = scene('one-text-stable', '9:16', [clip], 90)
  const { app, win } = await project.open('[data-text-clip-id] >> nth=0')
  try {
    const hit = win.locator('.workbench-preview-player__text-layer [data-text-lines]').first()
    const lines = () => hit.getAttribute('data-text-lines')
    await goToText(win, clip.id)
    const want = await lines()
    const same = async (what) => {
      await goToText(win, clip.id)
      expect(await lines(), `${what}之后断行不变`).toBe(want)
      report.push(`ok  稳定 ${what}`)
    }
    const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 720))
    await win.waitForTimeout(700)
    await same('缩窗口')
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), size)
    const play = win.locator('[data-preview-play="true"]:visible').first()
    await play.click()
    await win.waitForTimeout(500)
    await play.click()
    await same('播放再暂停')
    // 画幅在预览控制条上选（#2451）：先加并切到 16:9，再切回 9:16。
    await clickOrFail(win.locator('.workbench-preview').locator('[data-aspect-pill], [data-aspect-more]'), '打开画幅菜单')
    await clickOrFail(win.locator('[data-aspect="16:9"]'), '切到 16:9')
    if (await win.locator('[data-aspect="16:9"]').isVisible()) await win.keyboard.press('Escape')
    await expect(win.locator('[data-aspect-ratio="16:9"]')).toBeVisible()
    if (await win.locator('[data-aspect-view="9:16"]:visible').isVisible()) {
      await clickOrFail(win.locator('[data-aspect-view="9:16"]:visible'), '切回 9:16')
    } else {
      await clickOrFail(win.locator('.workbench-preview [data-aspect-pill]'), '窄屏点开画幅')
      await clickOrFail(win.locator('[role="menu"] [data-aspect-view="9:16"]'), '菜单切回 9:16')
    }
    await expect(win.locator('[data-aspect-ratio="9:16"]')).toBeVisible()
    await same('换到 16:9 再换回 9:16')
    await win.locator('.workbench-preview-player__text-box, .workbench-overlay-selection').first().click()
    const chosen = win.locator('.workbench-overlay-selection:visible').first()
    const at = await chosen.boundingBox()
    await win.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
    await win.mouse.down()
    await win.mouse.move(at.x + at.width / 2 + 30, at.y + at.height / 2 + 60, { steps: 8 })
    await win.mouse.up()
    await expect.poll(() => project.savedTimeline().textClips[0].position?.y, { timeout: stationTimeout({ operations: 2 }), message: '拖动真的挪了位置' }).toBeGreaterThan(clip.position.y)
    expect(await chosen.locator('[data-text-lines]').getAttribute('data-text-lines'), '拖动之后断行不变').toBe(want)
    report.push('ok  稳定 拖动')
    const moved = await chosen.boundingBox()
    const handle = await chosen.locator('[data-handle="se"]').boundingBox()
    await win.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await win.mouse.down()
    await win.mouse.move(handle.x - moved.width * 0.12, handle.y - moved.height * 0.12, { steps: 8 })
    await win.mouse.up()
    await expect.poll(() => project.savedTimeline().textClips[0].scale, {
      message: '缩放真的缩小了',
      timeout: stationTimeout({ operations: 2 }),
    }).toBeLessThan(1)
    expect(await chosen.locator('[data-text-lines]').getAttribute('data-text-lines'), '缩小之后断行不变').toBe(want)
    report.push(`ok  稳定 缩到 ${project.savedTimeline().textClips[0].scale.toFixed(2)} 倍`)
  } finally {
    await app.close()
  }
}

// 一站红了照样跑完别的站：走查要排队，一次把坏处看全。
for (const station of [typingStation, stabilityStation]) {
  try { await station() } catch (error) { failures.push(`${station.name}: ${error.message}`); report.push(`RED ${station.name} ${error.message}`) }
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
