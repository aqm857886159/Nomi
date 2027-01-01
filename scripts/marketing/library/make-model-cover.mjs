// 拍回来的产物 → 模型库卡片封面：取一帧、裁 16:9、缩到 640×360 存成 webp。
//
//   node scripts/marketing/library/make-model-cover.mjs <模型 slug> <图或片> [--at 秒] [--focus 0~1] [--out 目录]
//     --at     片子取第几秒（默认 1；图片不用给）
//     --focus  裁掉多出来的那一边时留哪一段：0 靠上（左），0.5 居中（默认），1 靠下（右）
//
// 只出图。挂上卡片还要在 model-covers.mjs 里登记一行并写画面说明：那得有人看过这张图。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import ffmpeg from 'ffmpeg-static'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const { values, positionals: [slug, source] } = parseArgs({
  allowPositionals: true,
  options: { at: { type: 'string', default: '1' }, focus: { type: 'string', default: '0.5' }, out: { type: 'string' } },
})
const focus = Number(values.focus)
if (!/^[a-z0-9-]+$/.test(slug ?? '') || !source || !fs.existsSync(source) || !(focus >= 0 && focus <= 1)) {
  console.error('用法：node scripts/marketing/library/make-model-cover.mjs <模型 slug> <图或片> [--at 秒] [--focus 0~1] [--out 目录]')
  process.exit(1)
}
const out = path.join(values.out ?? path.join(repo, 'marketing/assets/library'), `model-${slug}.webp`)
const video = /\.(mp4|mov|webm)$/i.test(source)
const filter = `crop='min(iw,ih*16/9)':'min(ih,iw*9/16)':'(iw-ow)*${focus}':'(ih-oh)*${focus}',scale=640:360`
fs.mkdirSync(path.dirname(out), { recursive: true })
execFileSync(ffmpeg, [
  '-v', 'error', '-y', ...(video ? ['-ss', values.at] : []), '-i', source,
  '-frames:v', '1', '-vf', filter, '-c:v', 'libwebp', '-quality', '78', out,
])
// 时间点超过片长时 ffmpeg 不报错也不出图。
if (!fs.existsSync(out) || fs.statSync(out).size === 0) {
  console.error(`没出图：${source} 在第 ${values.at} 秒没有画面`)
  process.exit(1)
}
console.log(`${out}（${Math.round(fs.statSync(out).size / 1024)} KB）`)
