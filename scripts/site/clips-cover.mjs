// 挑模型库卡片的封面帧：没有黑边、画面上没有字（四个角上的台标躲不开，不算）。挑不到就写 null，卡片改用下一条片。
import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'
import path from 'node:path'
import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { probe, sha256File } from './clips-media.mjs'
import { ocrBinary } from './clips-screen.mjs'

const W = 320
const H = 180
const DARK_FRAME = 35
const FLAT_FRAME = 18
const FLAT_EDGES = 2
const MIN_BAR = 0.03
const MAX_BAR = 0.2
// 相邻像素差的均值低到这个数算「没有细节」；边和画面交界处两行的差至少这么大算硬边。
const SMOOTH = 0.4
const HARD_EDGE = 8
const SHARPEST_OF = 5
// 四角的小字是台标、水印，放过；字高到画面这么多的是压着画面的大片名，跳过（实测台标 0.03–0.11，片名 0.21）。
const CORNER_MARK = 0.15

/**
 * 上下（或左右）各有一条边，返回要各裁掉的比例；按两边里宽的那条对称裁，字幕压在边上也一起裁掉。只有一边是画面本身。
 * 边有两种认法：纯黑或纯白；或者整条几乎没有细节（不看颜色，渐变色条算），并且和画面之间是一道硬边——
 * 天空、纯色背景也没细节，但它们是慢慢过渡到画面里的。
 */
export function barsOf(gray, width = W, height = H) {
  const plain = (pixels) => [(v) => v <= 28, (v) => v >= 236].some((match) => pixels.filter(match).length >= pixels.length * 0.88)
  const detail = (pixels) => pixels.reduce((sum, v, i) => (i ? sum + Math.abs(v - pixels[i - 1]) : 0), 0) / (pixels.length - 1)
  const step = (one, other) => one.reduce((sum, v, i) => sum + Math.abs(v - other[i]), 0) / one.length
  const row = (y) => Array.from({ length: width }, (_, x) => gray[y * width + x])
  const column = (x) => Array.from({ length: height }, (_, y) => gray[y * width + x])
  const run = (size, line, index) => {
    const count = (match) => {
      let n = 0
      while (n < size * MAX_BAR && match(line(index(n)))) n += 1
      return n
    }
    const smooth = count((pixels) => detail(pixels) <= SMOOTH)
    const hardEdged = smooth > 0 && step(line(index(smooth - 1)), line(index(smooth + 1))) >= HARD_EDGE
    return (count(plain) || (hardEdged ? smooth : 0)) / size
  }
  const pair = (size, line) => {
    const first = run(size, line, (i) => i)
    const last = run(size, line, (i) => size - 1 - i)
    return Math.min(first, last) >= MIN_BAR ? Math.max(first, last) : 0
  }
  return { x: pair(width, column), y: pair(height, row) }
}

/** 四角之外出现两个字以上，就是字幕或画面里的大字。 */
export const hasCaption = (boxes) => boxes.some(([text, x, y, height]) => text.replace(/[^\p{L}\p{N}]/gu, '').length >= 2
  && !((x < 0.22 || x > 0.78) && (y < 0.18 || y > 0.82) && height < CORNER_MARK))

const ffmpeg = (args, options) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args], { maxBuffer: 1 << 22, ...options })
const grayOf = (png) => ffmpeg(['-i', png, '-vf', `scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-'])

/** 第 time 秒裁掉边、铺满 16:9 的那张图：查的和上架的是同一张。 */
function frameAt(file, time, png) {
  ffmpeg(['-ss', String(time), '-i', file, '-frames:v', '1', png])
  const { x, y } = barsOf(grayOf(png))
  const full = `${png}.full.png`
  ffmpeg(['-i', png, '-vf', `crop=iw*${1 - 2 * x}:ih*${1 - 2 * y},scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720`, full])
  return full
}

/** 亮度的均值、起伏，和相邻像素差（越大越清楚）。 */
function tone(gray) {
  let sum = 0
  let square = 0
  let edges = 0
  for (let i = 0; i < gray.length; i += 1) {
    sum += gray[i]
    square += gray[i] ** 2
    if (i % W) edges += Math.abs(gray[i] - gray[i - 1])
  }
  const mean = sum / gray.length
  return { mean, spread: Math.sqrt(Math.max(0, square / gray.length - mean ** 2)), edges: edges / gray.length }
}

/** 从正中往两头找干净的帧，前几张里挑最清楚的；几乎一片纯色的不要，暗场只在没有别的时候用。 */
export function pickCoverTime(file, workdir) {
  const { duration } = probe(file)
  const times = []
  for (let time = 0.3; time < duration - 0.2; time += 0.5) times.push(Number(time.toFixed(1)))
  times.sort((a, b) => Math.abs(a - duration / 2) - Math.abs(b - duration / 2))
  const dir = makeTempDir('nomi-cover-frames-')
  try {
    const clean = []
    let dim = null
    for (const time of times) {
      const png = frameAt(file, time, path.join(dir, `${time}.png`))
      const { mean, spread, edges } = tone(grayOf(png))
      if (spread < FLAT_FRAME || edges < FLAT_EDGES) continue
      if (hasCaption(JSON.parse(execFileSync(ocrBinary(workdir), ['--boxes', png], { encoding: 'utf8' }).trim()))) continue
      if (mean < DARK_FRAME) dim ??= time
      else clean.push({ time, edges })
      if (clean.length === SHARPEST_OF) break
    }
    return clean.sort((a, b) => b.edges - a.edges)[0]?.time ?? dim
  } finally {
    cleanupTestTemp(dir)
  }
}

/** 返回清单里 cover 字段的值；`at` 给了就用它（人看过后指定），否则自动挑。 */
export function makeCover(file, { id, outDir, workdir, at = pickCoverTime(file, workdir) }) {
  const of = sha256File(file)
  if (at === null) return { of, at: null }
  const webp = path.join(outDir, `${id}-cover.webp`)
  const full = frameAt(file, at, path.join(outDir, `${id}-cover.png`))
  execFileSync('cwebp', ['-quiet', '-q', '78', '-resize', '640', '360', full, '-o', webp])
  return { of, at, sha256: sha256File(webp), bytes: statSync(webp).size }
}
