// 真 ffmpeg（和正式版同一个）：裁出来的就是 `regionPixels` 说的那几个像素，手机照片照卡上看到的方向算。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { resolveFfmpegPath } from '../export/ffmpegRunner'
import { regionPixels, type RegionRect } from '../shared/imageRegion'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-pointed-test-'))
vi.mock('../assets/localAssetFile', () => ({
  absolutePathFromLocalAssetUrl: (url: string) => {
    const file = path.join(dir, path.basename(url))
    return fs.existsSync(file) ? file : null
  },
}))

import { pointedPicture } from './pointedPicture'

const ffmpeg = resolveFfmpegPath()!
const run = (args: string[], input?: Uint8Array): Buffer =>
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 64 * 1024 * 1024, ...(input ? { input } : {}) })
const assetUrl = (name: string): string => `nomi-local://asset/p1/${name}`

/** 每个像素的颜色就是它的位置：裁错一格，颜色就不一样。 */
function draw(name: string, width: number, height: number, extra: string[] = []): string {
  run(['-f', 'lavfi', '-i', `nullsrc=s=${width}x${height}:d=1:r=10,format=gbrp,geq=r='255*X/W':g='255*Y/H':b=60`, ...extra, path.join(dir, name)])
  return assetUrl(name)
}
function sizeOf(jpeg: Uint8Array): { width: number; height: number; rgb: Buffer } {
  const ppm = run(['-i', 'pipe:0', '-f', 'image2pipe', '-c:v', 'ppm', '-'], jpeg)
  const [, width, height] = /^P6\s(\d+)\s(\d+)\s255\s/.exec(ppm.subarray(0, 40).toString('latin1'))!
  return { width: Number(width), height: Number(height), rgb: ppm.subarray(ppm.length - Number(width) * Number(height) * 3) }
}
const colorAt = ({ width, rgb }: ReturnType<typeof sizeOf>, x: number, y: number): number[] => [...rgb.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)]

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('圈住的那一块，裁成给模型看的图', () => {
  const box: RegionRect = { x: 0.3333, y: 0.2071, width: 0.2417, height: 0.3089 }

  it.each([['640x360', 640, 360], ['单数的宽高', 641, 363], ['竖图', 359, 641]])('%s：正好是框里那几个像素', async (name, width, height) => {
    const url = draw(`${name}.png`, width, height, ['-frames:v', '1'])
    const cut = sizeOf((await pointedPicture({ url, box }))!)
    const want = regionPixels(box, { width, height })
    expect([cut.width, cut.height]).toEqual([want.width, want.height])
    for (const [x, y] of [[2, 2], [cut.width - 3, cut.height - 3]] as const) {
      const [r, g, b] = colorAt(cut, x, y)
      expect(Math.abs(r! - 255 * (want.x + x) / width)).toBeLessThan(4)
      expect(Math.abs(g! - 255 * (want.y + y) / height)).toBeLessThan(4)
      expect(Math.abs(b! - 60)).toBeLessThan(4)
    }
  })

  it('贴着右下角的一小块也裁得出；整张只缩不放大', async () => {
    const url = draw('big.png', 2000, 1000, ['-frames:v', '1'])
    const corner = sizeOf((await pointedPicture({ url, box: { x: 0.98, y: 0.98, width: 0.02, height: 0.02 } }))!)
    expect([corner.width, corner.height]).toEqual([40, 20])
    const whole = sizeOf((await pointedPicture({ url }))!)
    expect([whole.width, whole.height]).toEqual([1280, 640])
  })

  it('手机照片：存的是横的、看到的是竖的，按看到的裁', async () => {
    draw('phone.jpg', 400, 200, ['-frames:v', '1', '-pix_fmt', 'yuvj444p', '-q:v', '2'])
    // 补一段 EXIF：方向 6（顺时针转 90 度才是正的）。
    const file = path.join(dir, 'phone.jpg')
    const plain = fs.readFileSync(file)
    const tiff = Buffer.from('4d4d002a00000008000101120003000000010006000000000000', 'hex')
    const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
    fs.writeFileSync(file, Buffer.concat([plain.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, body.length + 2]), body, plain.subarray(2)]))
    const cut = sizeOf((await pointedPicture({ url: assetUrl('phone.jpg'), box: { x: 0, y: 0, width: 0.5, height: 0.25 } }))!)
    expect([cut.width, cut.height]).toEqual([100, 100])
    // 转正以后，左上角是原来的左下角：横坐标 0、纵坐标最大。
    const [r, g] = colorAt(cut, 3, 3)
    expect(r).toBeLessThan(12)
    expect(g).toBeGreaterThan(240)
  })

  it('视频取说的那一秒；文件没了、不是图，就是没有，不拿别的顶', async () => {
    run(['-f', 'lavfi', '-i', "color=red:s=64x64:d=1:r=10,format=yuv420p", '-f', 'lavfi', '-i', "color=blue:s=64x64:d=1:r=10,format=yuv420p", '-filter_complex', 'concat', path.join(dir, 'clip.mp4')])
    const later = colorAt(sizeOf((await pointedPicture({ url: assetUrl('clip.mp4'), at: 1.5 }))!), 10, 10)
    expect(later[2]).toBeGreaterThan(200)
    expect(later[0]).toBeLessThan(60)
    fs.writeFileSync(path.join(dir, 'not-a-picture.png'), 'hello')
    await expect(pointedPicture({ url: assetUrl('not-a-picture.png') })).resolves.toBeNull()
    await expect(pointedPicture({ url: assetUrl('gone.png') })).resolves.toBeNull()
  })
})
