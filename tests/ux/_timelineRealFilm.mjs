// 时间轴走查用的真素材。片段没有素材时预览一直是黑的，播放头停在黑场也看不出来。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { requireRealMediaAssets } from './fixtures/realMedia.mjs'

const LONG = 'video-canvas-follow-hand-1080p15'
const SHORT = 'video-ai-shot-640x360'

/** 放进这个项目：两段真视频（按每秒 30 帧算，450 帧和 150 帧），加一条和整片一样长的配乐。url 给片段用。 */
export function putRealFilm(projectId, projectRoot, filmFrames) {
  const { assets } = requireRealMediaAssets([LONG, SHORT])
  const dir = path.join(projectRoot, 'assets', 'imported')
  fs.mkdirSync(dir, { recursive: true })
  fs.copyFileSync(assets.get(LONG).file, path.join(dir, 'long.mp4'))
  fs.copyFileSync(assets.get(SHORT).file, path.join(dir, 'short.mp4'))
  execFileSync(createRequire(import.meta.url)('ffmpeg-static'),
    ['-v', 'error', '-y', '-stream_loop', '-1', '-i', assets.get(LONG).file, '-vn', '-t', String(filmFrames / 30), '-c:a', 'aac', path.join(dir, 'music.m4a')], { stdio: 'pipe' })
  const url = (name) => `nomi-local://asset/${projectId}/assets/imported/${name}`
  return {
    dir, url,
    music: { id: 'music', type: 'audio', sourceNodeId: 'node-music', label: '配乐', url: url('music.m4a'), startFrame: 0, endFrame: filmFrames, frameCount: filmFrames, offsetStartFrame: 0, offsetEndFrame: 0 },
  }
}

/** 预览里现在看得见的画面：哪份素材、放到第几秒。黑场是空的。 */
export const shownPictures = (win) => win.locator('video[data-preview-stage-role]:not([data-preview-stage-role="standby"])')
  .evaluateAll((nodes) => nodes.filter((node) => node.currentSrc && node.readyState >= 2)
    .map((node) => [new URL(node.currentSrc).pathname.split('/').at(-1), Number(node.currentTime.toFixed(1))]))
