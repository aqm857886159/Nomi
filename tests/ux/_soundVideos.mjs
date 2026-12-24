// 「有没有声音」走查用的两份视频，都从登记过的真素材做：21 分钟的（太长，不解波形）、没有声轨的。
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { createRequire } from 'node:module'
import { ENDLESS_SECONDS } from './_longTimeline.mjs'
import { root, video } from './_webMediaScene.mjs'

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static')
let made = null

/** 第一次用到才做，做一次。 */
export function soundVideos() {
  if (made) return made
  const long = path.join(root, 'long.mp4'), silent = path.join(root, 'silent.mp4')
  const make = (...args) => execFileSync(ffmpeg, ['-v', 'error', '-y', ...args])
  make('-stream_loop', '-1', '-i', video, '-t', String(ENDLESS_SECONDS), '-vf', 'fps=1,scale=160:-2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-c:a', 'aac', '-ac', '1', '-b:a', '24k', long)
  make('-i', video, '-an', '-c:v', 'copy', silent)
  made = { long, silent }
  return made
}
