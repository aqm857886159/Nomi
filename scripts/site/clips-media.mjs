// 截取与转码：横版 16:9、竖版 9:16，5–10 秒，H.264 mp4，另出 webp 封面。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { CLIP_ASPECT, CLIP_PREVIEW_WIDTH, clipAspect } from '../marketing/library/clips.mjs'

const MAX_WIDTH = 1280

export function probe(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', file], { encoding: 'utf8' })
  const json = JSON.parse(out)
  const { width, height } = json.streams.find((s) => s.codec_type === 'video')
  return { width, height, duration: Number(json.format.duration), hasAudio: json.streams.some((s) => s.codec_type === 'audio') }
}

export const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const even = (n) => n - (n % 2)

/** 没给 crop 就居中裁成 16:9；给了就照用。结果一律写回清单，可复现。 */
export function resolveCrop(src, crop) {
  if (crop) return crop
  const w = even(Math.min(src.width, Math.floor(src.height * CLIP_ASPECT)))
  const h = even(Math.round(w / CLIP_ASPECT))
  return { x: even(Math.floor((src.width - w) / 2)), y: even(Math.floor((src.height - h) / 2)), w, h }
}

export function cutClip({ sourceFile, offset, clip, crop, outDir }) {
  mkdirSync(outDir, { recursive: true })
  const src = probe(sourceFile)
  const c = resolveCrop(src, crop)
  const portrait = clipAspect(c) < 1
  const longEdge = Math.min(portrait ? c.h : c.w, MAX_WIDTH)
  const shortEdge = even(Math.round(longEdge / CLIP_ASPECT))
  const [outW, outH] = portrait ? [shortEdge, longEdge] : [longEdge, shortEdge]
  const vf = `crop=${c.w}:${c.h}:${c.x}:${c.y},scale=${outW}:${outH}:flags=lanczos,setsar=1`
  const mp4 = path.join(outDir, `${clip.id}.mp4`)
  const webp = path.join(outDir, `${clip.id}.webp`)
  const preview = path.join(outDir, `${clip.id}.preview.mp4`)
  const ss = clip.start - offset
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(ss), '-i', sourceFile, '-t', String(clip.end - clip.start),
    '-vf', vf, '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'slow', '-crf', '22', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k', '-ar', '44100', '-movflags', '+faststart', mp4], { stdio: ['ignore', 'ignore', 'pipe'] })
  // 两个方向的预览用相同的像素预算。
  const short = even(Math.round(CLIP_PREVIEW_WIDTH / CLIP_ASPECT))
  const [previewW, previewH] = portrait ? [short, CLIP_PREVIEW_WIDTH] : [CLIP_PREVIEW_WIDTH, short]
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-an', '-vf', `scale=${previewW}:${previewH}:flags=lanczos`,
    '-c:v', 'libx264', '-preset', 'slow', '-b:v', '230k', '-maxrate', '320k', '-bufsize', '600k', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', preview], { stdio: ['ignore', 'ignore', 'pipe'] })
  const mid = (clip.end - clip.start) / 2
  // 本机 ffmpeg 不带 libwebp：先抽一帧 png，再用 cwebp 转 webp
  const png = path.join(outDir, `${clip.id}.poster.png`)
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-ss', String(mid), '-frames:v', '1', png], { stdio: ['ignore', 'ignore', 'pipe'] })
  execFileSync('cwebp', ['-quiet', '-q', '78', png, '-o', webp])
  rmSync(png)
  const out = probe(mp4)
  return {
    crop: c,
    width: out.width,
    height: out.height,
    hasAudio: out.hasAudio,
    bytes: statSync(mp4).size,
    sha256: sha256File(mp4),
    posterSha256: sha256File(webp),
    previewBytes: statSync(preview).size,
    previewSha256: sha256File(preview),
    files: { mp4, webp, preview },
  }
}
