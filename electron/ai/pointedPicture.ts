// 他指的那一样的画面，裁成一张给模型看的图：圈了一处就只有那一处，不是整张。
//
// 只走随包的 ffmpeg 一条路：PNG / JPG / WebP / 视频的某一帧都读得了，手机照片的方向也照卡上看到的转正，在子进程里跑不卡窗口。
// 拿不到就是 null，由调用方照实说「这一块没附上」——绝不拿整张图顶替。
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import pLimit from 'p-limit'
import { readLocalAssetAddress } from '../assets/assetPaths'
import { absolutePathFromLocalAssetUrl } from '../assets/localAssetFile'
import { resolveFfmpegPath } from '../export/ffmpegRunner'
import { runBoundedProcess } from '../export/mediaProbe'
import { logWarn } from '../logging/logger'
import { BoundedCache } from '../shared/boundedCache'
import type { RegionRect } from '../shared/imageRegion'
import type { PointedPictureSource } from '../shared/pointedContext'
import { readModelImage } from './modelImageInput'

/** 长边最多这么大：看得清招牌上的字，一张也就一两百 KB。 */
const LONG_EDGE_PX = 1280
const TIMEOUT_MS = 20_000

/** 和 `regionPixels` 同一个算法（向外取整），写成 ffmpeg 的式子：图多大由它读，不用先量一遍。 */
function cropFilter({ x, y, width, height }: RegionRect): string {
  const span = (from: number, size: number, side: string) => [`floor(${from}*${side})`, `max(1,min(${side},ceil(${from + size}*${side}))-floor(${from}*${side}))`] as const
  const [left, wide] = span(x, width, 'iw')
  const [top, tall] = span(y, height, 'ih')
  return `crop=w='${wide}':h='${tall}':x='${left}':y='${top}':exact=1`
}

const FIT = `scale=w='if(gt(iw,ih),min(iw,${LONG_EDGE_PX}),-1)':h='if(gt(iw,ih),-1,min(ih,${LONG_EDGE_PX}))'`

async function cut({ url, at, box }: PointedPictureSource): Promise<Buffer | null> {
  const ffmpeg = resolveFfmpegPath()
  // 认地址自带的项目：从别的项目拖进来的素材，文件还在原来那个项目里。
  const address = readLocalAssetAddress(url)
  const file = address && absolutePathFromLocalAssetUrl(url, address.projectId)
  if (!ffmpeg || (address && !file)) return null
  const remote = file ? null : (await readModelImage(url)).bytes
  const out = path.join(os.tmpdir(), `nomi-pointed-${crypto.randomUUID()}.jpg`)
  try {
    const { code } = await runBoundedProcess(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y', ...(at ? ['-ss', String(at)] : []), '-i', file ?? 'pipe:0',
      '-frames:v', '1', '-vf', ['format=rgb24', ...(box ? [cropFilter(box)] : []), FIT].join(','), '-pix_fmt', 'yuvj444p', '-q:v', '3', out,
    ], { timeoutMs: TIMEOUT_MS, maxStdoutBytes: 64 * 1024, maxStderrBytes: 64 * 1024, ...(remote ? { input: remote } : {}) })
    const bytes = code === 0 && fs.existsSync(out) ? await fs.promises.readFile(out) : null
    return bytes?.length ? bytes : null
  } finally {
    await fs.promises.rm(out, { force: true })
  }
}

/** 一段对话每次请求都会把旧消息重拼一遍：同一块只裁一次，发出去的字节也一直一样。 */
const pictures = new BoundedCache<string, Buffer>({ maxEntries: 64 })
const twoAtATime = pLimit(2)

export function pointedPicture(source: PointedPictureSource): Promise<Uint8Array | null> {
  const key = JSON.stringify([source.url, source.at, source.box])
  return twoAtATime(async () => {
    const cached = pictures.get(key)
    if (cached) return cached
    try {
      const bytes = await cut(source)
      if (bytes) pictures.set(key, bytes)
      return bytes
    } catch (error) {
      logWarn('agent', 'pointed-picture-failed', undefined, error)
      return null
    }
  })
}
