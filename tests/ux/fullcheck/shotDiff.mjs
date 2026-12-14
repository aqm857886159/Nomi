// 截图差：数点前点后变了多少像素，去掉两类不算数的——
//   ① 目标自身框（外扩几像素）：悬停、焦点环、按下态只改它自己，不算「点了有反应」；
//   ② 没点时屏幕自己也在变的像素（自动播放、光标闪烁）：点前连拍两张，变了的像素记成噪声，点后不算；
//   ③ 点前就开着的悬停提示（点一下它本来就会收起）：调用方传进 excludeRects。
// PNG 解码用 Playwright 自带的 pngjs（playwright-core/lib/utilsBundle 的公开出口），不自写解码。
import fs from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { PNG } = createRequire(require.resolve('playwright/package.json'))('playwright-core/lib/utilsBundle')

export function readPng(file) {
  return PNG.sync.read(fs.readFileSync(file))
}

/** 两张同尺寸图里变了的像素位图（Uint8Array，1 = 变了）；尺寸不同返回 null。 */
export function changedMask(a, b, tolerance = 8) {
  if (a.width !== b.width || a.height !== b.height) return null
  const mask = new Uint8Array(a.width * a.height)
  for (let i = 0, p = 0; p < mask.length; p += 1, i += 4) {
    if (Math.abs(a.data[i] - b.data[i]) > tolerance || Math.abs(a.data[i + 1] - b.data[i + 1]) > tolerance || Math.abs(a.data[i + 2] - b.data[i + 2]) > tolerance) mask[p] = 1
  }
  return mask
}

/** 噪声位图外扩 radius 像素（光标、转圈这类东西会挪一点，外扩一圈才盖得住）。 */
export function dilate(mask, width, height, radius = 4) {
  if (!mask) return null
  const out = new Uint8Array(mask.length)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue
      for (let dy = -radius; dy <= radius; dy += 1) {
        const yy = y + dy
        if (yy < 0 || yy >= height) continue
        const row = yy * width
        for (let dx = -radius; dx <= radius; dx += 1) {
          const xx = x + dx
          if (xx >= 0 && xx < width) out[row + xx] = 1
        }
      }
    }
  }
  return out
}

/**
 * 点前（before）/ 点后（after）/ 没点时的第二张（idle，可省）三张图 → 差多少。
 * targetRect / excludeRects 是 CSS 像素 [left, top, right, bottom]，viewport 是 CSS 宽高（截图可能是 2 倍像素，按比例换算）。
 */
export function shotDelta({ before, after, idle = null, targetRect = null, excludeRects = [], viewport, pad = 6 }) {
  const a = readPng(before)
  const b = readPng(after)
  const mask = changedMask(a, b)
  if (!mask) return { unusable: true, reason: 'size-changed', outsidePx: 0, thresholdPx: 0, totalPx: 0 }
  const scale = viewport?.width ? a.width / viewport.width : 1
  let noise = null
  let noisePx = 0
  if (idle) {
    const c = readPng(idle)
    const raw = changedMask(a, c)
    if (raw) {
      noisePx = raw.reduce((sum, v) => sum + v, 0)
      noise = noisePx ? dilate(raw, a.width, a.height, Math.ceil(4 * scale)) : null
    }
  }
  const toBox = (rect, extra) => rect.map((v, i) => Math.round((v + (i < 2 ? -extra : extra)) * scale))
  const boxes = [...(targetRect ? [toBox(targetRect, pad)] : []), ...excludeRects.map((rect) => toBox(rect, 2))]
  let changedPx = 0
  let outsidePx = 0
  for (let p = 0; p < mask.length; p += 1) {
    if (!mask[p]) continue
    changedPx += 1
    if (noise && noise[p]) continue
    if (boxes.length) {
      const x = p % a.width
      const y = (p - x) / a.width
      if (boxes.some((box) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3])) continue
    }
    outsidePx += 1
  }
  const totalPx = a.width * a.height
  return {
    changedPx,
    outsidePx,
    noisePx,
    totalPx,
    thresholdPx: Math.max(64, Math.round(totalPx * 0.0001)),
    // 没点时就有两成以上的屏在动（视频在播之类），截图差不能用。
    unusable: noisePx > totalPx * 0.2,
  }
}
