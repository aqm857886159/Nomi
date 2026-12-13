// 片源下载：B 站和 X 用 yt-dlp（不登录、不带 cookies）；YouTube 走 TikHub 取直链再下载。
// 密钥只从环境变量 TIKHUB_API_KEY 读，不打印、不写文件、不进日志。
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const TIKHUB_REQUEST_CAP = 600
const TIKHUB_URL = 'https://api.tikhub.io/api/v1/youtube/web_v2/get_video_streams_v2'

/** 原帖地址 → 平台 + 去重用的片源目录名。形状同 works.mjs 的 WORK_URL_SHAPES。 */
export function sourceRef(workUrl) {
  let m = /^https:\/\/www\.bilibili\.com\/video\/(BV[0-9A-Za-z]{10})$/.exec(workUrl)
  if (m) return { platform: 'bilibili', id: m[1], short: `bili-${m[1]}` }
  m = /^https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})$/.exec(workUrl)
  if (m) return { platform: 'youtube', id: m[1], short: `yt-${m[1]}` }
  m = /^https:\/\/x\.com\/([A-Za-z0-9_]{1,15})\/status\/(\d{6,25})$/.exec(workUrl)
  if (m) return { platform: 'x', id: m[2], short: `x-${m[2]}` }
  throw new Error(`不支持转存的原帖地址：${workUrl}`)
}

export function workdirOf(env = process.env) {
  const dir = env.NOMI_CLIPS_WORKDIR
  if (!dir) throw new Error('先设环境变量 NOMI_CLIPS_WORKDIR（下载与转码的中间文件目录，必须在仓库之外）')
  mkdirSync(dir, { recursive: true })
  return path.resolve(dir)
}

function readJson(file, fallback) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback
}

/** 本机计数账本：全部 TikHub 请求硬上限 600 次；同一个视频只请求一次（响应缓存在本地）。 */
export function tikhubLedger(workdir) {
  const file = path.join(workdir, 'tikhub', 'ledger.json')
  const ledger = readJson(file, { count: 0, videos: [] })
  return { count: ledger.count, file, ledger }
}

export async function tikhubStreams(videoId, workdir, fetchImpl = fetch) {
  const dir = path.join(workdir, 'tikhub')
  mkdirSync(dir, { recursive: true })
  const cacheFile = path.join(dir, `${videoId}.json`)
  if (existsSync(cacheFile)) return JSON.parse(readFileSync(cacheFile, 'utf8'))
  const key = process.env.TIKHUB_API_KEY
  if (!key) throw new Error('缺环境变量 TIKHUB_API_KEY')
  const { ledger, file } = tikhubLedger(workdir)
  if (ledger.count >= TIKHUB_REQUEST_CAP) throw new Error(`TikHub 请求已到硬上限 ${TIKHUB_REQUEST_CAP} 次，停下报协调`)
  // 先记账再请求：请求中途失败也按已花算，上限只会偏保守
  ledger.count += 1
  ledger.videos.push(videoId)
  writeFileSync(file, JSON.stringify(ledger))
  const res = await fetchImpl(`${TIKHUB_URL}?video_id=${encodeURIComponent(videoId)}`, {
    headers: { Authorization: `Bearer ${key}` },
  })
  if (!res.ok) throw new Error(`TikHub ${videoId} 返回 HTTP ${res.status}`)
  const body = await res.json()
  if (body.code !== 200 || !body.data) throw new Error(`TikHub ${videoId} 返回 code ${body.code}`)
  writeFileSync(cacheFile, JSON.stringify(body.data))
  return body.data
}

/** 挑直链 mp4 视频轨（≤720p，H.264）和原声音轨；不要 HLS 清单与自动配音轨。 */
export function pickYoutubeStreams(data) {
  const direct = (f) => typeof f.url === 'string' && f.url && !f.url.includes('/manifest/')
  const adaptive = (data.adaptive_formats ?? []).filter(direct)
  const video = adaptive
    .filter((f) => f.type === 'video' && /^video\/mp4/.test(f.mime_type) && f.height && f.height <= 720)
    .sort((a, b) => b.height - a.height)[0]
  const audio = adaptive.find((f) => /^140-\d+$/.test(String(f.itag)) && /original \(default\), medium/.test(f.quality ?? '') && !/drc/.test(String(f.itag)))
    ?? adaptive.find((f) => String(f.itag) === '140-drc')
  if (video && audio) return { video, audio }
  const combined = (data.formats ?? []).find(direct)
  if (combined) return { combined }
  throw new Error('TikHub 没有给出可下载的直链流')
}

function ffmpegSegment(inputs, outFile, start, length) {
  // 只读需要的那一段（HTTP Range），不下整条片子
  const args = ['-v', 'error', '-y']
  for (const url of inputs) args.push('-ss', String(Math.max(0, start - 2)), '-i', url)
  args.push('-t', String(length + 2), ...inputs.flatMap((_, i) => ['-map', `${i}:${i === 0 ? 'v' : 'a'}:0?`]))
  args.push('-c', 'copy', outFile)
  execFileSync('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: 600_000 })
}

/** 下载一个片源，返回本地 mp4 路径与其起点偏移（整条下载时偏移为 0）。 */
export async function fetchSource(workUrl, { start, end }, workdir) {
  const ref = sourceRef(workUrl)
  const dir = path.join(workdir, 'raw', ref.short)
  mkdirSync(dir, { recursive: true })
  if (ref.platform === 'youtube') {
    // YouTube 只截需要的片段：偏移记在文件名里，同一视频不同区间互不覆盖
    const out = path.join(dir, `seg-${Math.floor(start)}-${Math.ceil(end)}.mp4`)
    if (!existsSync(out)) {
      const picked = pickYoutubeStreams(await tikhubStreams(ref.id, workdir))
      const inputs = picked.combined ? [picked.combined.url] : [picked.video.url, picked.audio.url]
      ffmpegSegment(inputs, out, start, end - start)
    }
    return { file: out, offset: Math.max(0, start - 2) }
  }
  const out = path.join(dir, 'src.mp4')
  if (!existsSync(out)) {
    execFileSync('yt-dlp', ['--no-playlist', '-f', 'bv*+ba/b', '--merge-output-format', 'mp4', '-o', path.join(dir, 'src.%(ext)s'), workUrl], { stdio: 'inherit', timeout: 900_000 })
  }
  return { file: out, offset: 0 }
}
