#!/usr/bin/env node
// 把微信截图裁成「纯码」白底 PNG：网页上不再出现微信截图里自带的群名、头像、「7 天内有效」。
// 用法：node scripts/marketing/crop-community-qr.mjs <微信截图.jpg|png> <输出.png>
//   群码   → marketing/assets/community/group-qr.png
//   维护者 → marketing/assets/community/maintainer-qr.png
// 定位二维码用现成的 @zxing/library（Apache-2.0）；解码/编码用 jpeg-js、pngjs。本脚本只做裁剪和留边。
// 原始截图不要提交进仓（marketing/ 会被公开发布），脚本吃任意路径。
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import jpeg from 'jpeg-js'
import { PNG } from 'pngjs'
import zxing from '@zxing/library'

const { BinaryBitmap, DecodeHintType, HybridBinarizer, QRCodeReader, RGBLuminanceSource } = zxing
const QUIET_ZONE_MODULES = 4 // QR 规范要求的留白

function decodeImage(buffer) {
  const isPng = buffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  if (isPng) {
    const png = PNG.sync.read(buffer)
    return { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) }
  }
  const raw = jpeg.decode(buffer, { useTArray: true, formatAsRGBA: true })
  return { width: raw.width, height: raw.height, data: new Uint8ClampedArray(raw.data) }
}

function readQr({ width, height, data }) {
  const luminance = new Uint8ClampedArray(width * height)
  for (let i = 0; i < luminance.length; i += 1) luminance[i] = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114
  const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(luminance, width, height)))
  const hints = new Map([[DecodeHintType.TRY_HARDER, true]])
  let result
  try {
    result = new QRCodeReader().decode(bitmap, hints)
  } catch {
    throw new Error('图里没有找到能解出的二维码（zxing 解码失败）')
  }
  return { text: result.getText(), points: result.getResultPoints().map((p) => ({ x: p.getX(), y: p.getY() })) }
}

/** 返回 { png: Buffer, text: string, size: number }：白底、四周留 4 个模块、正方形的纯码。 */
export function cropQr(buffer) {
  const image = decodeImage(buffer)
  const found = readQr(image)
  // zxing 结果点顺序：左下、左上、右上三个定位块中心，第 4 个是对齐块中心（版本 2 以上才有，微信群码都有）。
  const [, topLeft, topRight, alignment] = found.points
  if (!alignment) throw new Error('没有找到对齐块，无法估计模块大小；请换更清晰的截图')
  // 定位块中心到码边是 3.5 个模块；对齐块中心比右上定位块中心近 3.5 个模块。
  const moduleSize = (topRight.x - topLeft.x - (alignment.x - topLeft.x)) / 3.5
  const half = 3.5 * moduleSize
  const left = topLeft.x - half
  const top = topLeft.y - half
  const side = Math.round(topRight.x - topLeft.x + 2 * half)
  const margin = Math.round(QUIET_ZONE_MODULES * moduleSize)
  const size = side + margin * 2
  const originX = Math.round(left) - margin
  const originY = Math.round(top) - margin
  const out = new PNG({ width: size, height: size })
  out.data.fill(255)
  for (let y = 0; y < size; y += 1) {
    const sy = originY + y
    if (sy < 0 || sy >= image.height) continue
    for (let x = 0; x < size; x += 1) {
      const sx = originX + x
      if (sx < 0 || sx >= image.width) continue
      const from = (sy * image.width + sx) * 4
      const to = (y * size + x) * 4
      out.data[to] = image.data[from]
      out.data[to + 1] = image.data[from + 1]
      out.data[to + 2] = image.data[from + 2]
    }
  }
  // 验收：裁出来的图再解码一次，内容必须和截图解出来的一致。
  const again = (() => { try { return readQr({ width: size, height: size, data: new Uint8ClampedArray(out.data) }) } catch { return null } })()
  if (!again || again.text !== found.text) throw new Error(`裁出的图重新解码结果与原截图不一致（${again ? '内容不同' : '解不出'}，${size}px），已中止`)
  return { png: PNG.sync.write(out), text: found.text, size }
}

function main() {
  const [input, output] = process.argv.slice(2)
  if (!input || !output) {
    console.error('用法：node scripts/marketing/crop-community-qr.mjs <微信截图.jpg|png> <输出.png>')
    process.exit(2)
  }
  const { png, text, size } = cropQr(fs.readFileSync(input))
  fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true })
  fs.writeFileSync(output, png)
  console.log(`已写入 ${output}（${size}×${size}px，码内容 ${text.length} 字符，重新解码一致）`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
