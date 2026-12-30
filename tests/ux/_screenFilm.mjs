// 从真窗口录连续画面：CDP screencast 抓帧（按帧自带的时间戳还原节奏），页面里插一个跟着鼠标走的指针。
// 屏幕外的静默窗口没有系统指针，所以指针只能画进页面；它不是产品界面，录完就随实例一起关掉。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const FFMPEG = createRequire(import.meta.url)('ffmpeg-static')
export const ffmpeg = (args) => execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args])

const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2)
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function installPointer(win, start) {
  await win.evaluate(({ x, y }) => {
    const arrow = document.createElement('div')
    arrow.innerHTML = '<svg width="22" height="30" viewBox="0 0 22 30"><path d="M2 2v22l5.5-5 4 9.2 4.6-2-4-9h8z" fill="#111" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>'
    arrow.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))'
    const place = (px, py) => { arrow.style.transform = `translate(${px - 2}px,${py - 2}px)` }
    place(x, y)
    document.documentElement.appendChild(arrow)
    addEventListener('mousemove', (event) => place(event.clientX, event.clientY), true)
    addEventListener('mousedown', (event) => {
      const ring = document.createElement('div')
      ring.style.cssText = `position:fixed;left:${event.clientX - 22}px;top:${event.clientY - 22}px;width:44px;height:44px;box-sizing:border-box;border-radius:999px;border:3px solid #2e6cb4;background:rgba(46,108,180,.22);z-index:2147483646;pointer-events:none`
      document.documentElement.appendChild(ring)
      ring.animate([{ transform: 'scale(.35)', opacity: 1 }, { transform: 'scale(1.15)', opacity: 0 }], { duration: 550, easing: 'ease-out', fill: 'forwards' }).onfinish = () => ring.remove()
    }, true)
  }, start)
  await win.mouse.move(start.x, start.y)
  let at = start
  /** 指针按时间走过去，不瞬移。 */
  async function glide(target, ms = 600) {
    const from = at
    const began = Date.now()
    for (;;) {
      const p = Math.min(1, (Date.now() - began) / ms)
      await win.mouse.move(from.x + (target.x - from.x) * ease(p), from.y + (target.y - from.y) * ease(p))
      if (p === 1) break
      await sleep(12)
    }
    at = target
  }
  async function pointAt(locator, ms, anchor = { x: 0.5, y: 0.5 }) {
    const box = await locator.boundingBox()
    if (!box) throw new Error(`指针没地方去：${locator}`)
    await glide({ x: box.x + box.width * anchor.x, y: box.y + box.height * anchor.y }, ms)
  }
  async function press() {
    await win.mouse.down()
    await sleep(90)
    await win.mouse.up()
  }
  return { glide, pointAt, press, click: async (locator, ms, anchor) => { await pointAt(locator, ms, anchor); await sleep(220); await press() } }
}

/** 开录。stop() 把帧按原节奏写成 30fps 的无损母带，返回它的路径、秒数和抓到的帧数。 */
export async function startFilm(win, dir) {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const cdp = await win.context().newCDPSession(win)
  const frames = []
  cdp.on('Page.screencastFrame', (event) => {
    const file = path.join(dir, `f${String(frames.length).padStart(5, '0')}.jpg`)
    fs.writeFileSync(file, Buffer.from(event.data, 'base64'))
    frames.push({ file, t: event.metadata.timestamp })
    cdp.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => undefined)
  })
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 4096, maxHeight: 4096, everyNthFrame: 1 })
  const began = Date.now() / 1000
  return {
    mark: () => Date.now() / 1000 - began,
    async stop() {
      const ended = Date.now() / 1000
      await cdp.send('Page.stopScreencast')
      await cdp.detach()
      if (frames.length === 0) throw new Error('一帧都没录到')
      // 画面不变时系统不发帧：每一帧一直放到下一帧来，最后一帧放到停录。
      const lines = frames.map((frame, i) => {
        const from = i === 0 ? began : frame.t
        const to = frames[i + 1]?.t ?? ended
        return `file '${frame.file}'\nduration ${Math.max(0.001, to - from).toFixed(4)}`
      })
      const list = path.join(dir, 'frames.txt')
      fs.writeFileSync(list, `${lines.join('\n')}\nfile '${frames.at(-1).file}'\n`)
      const master = path.join(dir, 'master.mp4')
      const seconds = ended - began
      ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-vf', 'fps=30,format=yuv420p', '-t', seconds.toFixed(3), '-c:v', 'libx264', '-preset', 'fast', '-crf', '12', master])
      // 每一秒里真正换过几次画面：连续动作那几秒要接近 30。
      const perSecond = []
      for (const frame of frames) { const s = Math.max(0, Math.floor(frame.t - began)); perSecond[s] = (perSecond[s] ?? 0) + 1 }
      return { master, seconds, captured: frames.length, perSecond: Array.from(perSecond, (n) => n ?? 0) }
    },
  }
}
