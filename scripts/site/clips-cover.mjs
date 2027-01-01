// 挑模型库卡片的封面帧：没有黑边、画面上没有字（四个角上的台标躲不开，不算）。挑不到就写 null，卡片改用下一条片。
import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'
import path from 'node:path'
import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { probe, sha256File } from './clips-media.mjs'
import { ocrBinary } from './clips-screen.mjs'

const W = 320
const H = 180
const EDGE = 6
const BLACK = 28
const DARK_FRAME = 35

/** 上下或左右两边同时是一条纯黑，才算黑边；只有一边暗是画面本来就暗。 */
export function hasBlackBars(gray) {
  const black = (x0, y0, x1, y1) => {
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) if (gray[y * W + x] > BLACK) return false
    return true
  }
  return (black(0, 0, W, EDGE) && black(0, H - EDGE, W, H)) || (black(0, 0, EDGE, H) && black(W - EDGE, 0, W, H))
}

/** 四角之外出现两个字以上，就是字幕或画面里的大字。 */
export const hasCaption = (boxes) => boxes.some(([text, x, y]) => text.replace(/[^\p{L}\p{N}]/gu, '').length >= 2 && !((x < 0.22 || x > 0.78) && (y < 0.18 || y > 0.82)))

const grayOf = (png) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', png, '-vf', `scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 20 })

/** 从正中往两头找第一帧干净又不太黑的；全是暗场就退回第一帧干净的。 */
export function pickCoverTime(file, workdir) {
  const { duration } = probe(file)
  const times = []
  for (let time = 0.3; time < duration - 0.2; time += 0.5) times.push(Number(time.toFixed(1)))
  times.sort((a, b) => Math.abs(a - duration / 2) - Math.abs(b - duration / 2))
  const dir = makeTempDir('nomi-cover-frames-')
  try {
    let dim = null
    for (const time of times) {
      const png = path.join(dir, `${time}.png`)
      execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-ss', String(time), '-i', file, '-frames:v', '1', png])
      const gray = grayOf(png)
      if (hasBlackBars(gray)) continue
      if (hasCaption(JSON.parse(execFileSync(ocrBinary(workdir), ['--boxes', png], { encoding: 'utf8' }).trim()))) continue
      if (gray.reduce((sum, value) => sum + value, 0) / gray.length >= DARK_FRAME) return time
      dim ??= time
    }
    return dim
  } finally {
    cleanupTestTemp(dir)
  }
}

/** 返回清单里 cover 字段的值；`at` 给了就用它（人看过后指定），否则自动挑。 */
export function makeCover(file, { id, outDir, workdir, at = pickCoverTime(file, workdir) }) {
  const of = sha256File(file)
  if (at === null) return { of, at: null }
  const png = path.join(outDir, `${id}-cover.png`)
  const webp = path.join(outDir, `${id}-cover.webp`)
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'scale=640:360:force_original_aspect_ratio=increase,crop=640:360', png])
  execFileSync('cwebp', ['-quiet', '-q', '78', png, '-o', webp])
  return { of, at, sha256: sha256File(webp), bytes: statSync(webp).size }
}
