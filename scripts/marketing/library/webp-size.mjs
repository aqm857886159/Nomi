// 读一张 WebP 的真实宽高：封面横的竖的都有，标错尺寸页面会跳。
import fs from 'node:fs'

const cache = new Map()

export function webpSize(publicPath) {
  if (!cache.has(publicPath)) cache.set(publicPath, read(publicPath))
  return cache.get(publicPath)
}

function read(publicPath) {
  const bytes = fs.readFileSync(new URL(`../../../marketing${publicPath}`, import.meta.url))
  const chunk = bytes.toString('latin1', 12, 16)
  if (chunk === 'VP8 ') return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff }
  if (chunk === 'VP8L') return { width: (bytes.readUInt32LE(21) & 0x3fff) + 1, height: ((bytes.readUInt32LE(21) >> 14) & 0x3fff) + 1 }
  if (chunk === 'VP8X') return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 }
  throw new Error(`${publicPath} 不是能读的 WebP`)
}
