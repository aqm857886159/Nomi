// 手机拍的 HEIC 照片进项目：真解码、真落盘。
// 两张照片都是用 macOS 自带的编码器做的，竖着看左上绿、右上黄、下半蓝，像素横着存：
//   phone-photo.heic            容器和照片信息里都写着要转（苹果手机拍的就是这样，最容易转两次）
//   phone-photo-info-only.heic  只有照片信息里写着要转；标准要求不理它，macOS 打开也是横的
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resolveFfmpegPath } from '../export/ffmpegRunner'
import { probeMediaMetadata, runBoundedProcess } from '../export/mediaProbe'
import { projectDirById } from '../projects/repository'
import { IMPORT_DISK_RESERVE_BYTES, MEDIA_IMPORT_SURFACES } from '../shared/contracts/mediaImportPolicy'
import { buildWorld, type World } from '../../tests/world'
import * as bytes from './assetBytes'
import { importLocalFilePaths } from './localFileCopy'
import { importLocalFile } from './localFileImport'
import { listProjectAssets } from './projectAssetStore'

vi.mock('./assetEvents', () => ({ broadcastAssetsUpdated: vi.fn(), broadcastAssetLocalizationStarted: vi.fn(), broadcastAssetImportProgress: vi.fn() }))

let world: World
vi.mock('electron', () => ({
  nativeImage: { createFromBuffer: vi.fn() },
  app: { getPath: () => world.userDataDir, getAppPath: () => process.cwd() },
}))

const PHONE = path.join(__dirname, '__fixtures__', 'phone-photo.heic')
const INFO_ONLY = path.join(__dirname, '__fixtures__', 'phone-photo-info-only.heic')
const JPG = path.resolve(__dirname, '../../resources/first-film/still-1.jpg')

let leaveWorld = () => {}
let desktop = ''
beforeEach(() => {
  world = buildWorld({ projects: [{ name: '店门口' }] })
  leaveWorld = world.activate()
  desktop = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-phone-photo-'))
})
afterEach(() => {
  leaveWorld()
  world.cleanup()
  fs.rmSync(desktop, { recursive: true, force: true })
})

const projectId = (): string => (world.projects[0] as { id: string }).id
/** 放一份到他桌面上，像从手机传过来那样。 */
const onDesktop = (source: string, name: string): string => {
  const file = path.join(desktop, name)
  fs.copyFileSync(source, file)
  return file
}
type Stored = { name: string; data: { absolutePath: string; contentType: string; previewState?: string } }

/** 竖着看的四个角。 */
async function corners(jpeg: string): Promise<{ size: string; colors: string[] }> {
  const { width, height } = await probeMediaMetadata(jpeg)
  const raw = path.join(desktop, 'corners.rgb')
  await runBoundedProcess(resolveFfmpegPath(), ['-v', 'error', '-y', '-i', jpeg, '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw], { timeoutMs: 20_000, maxStdoutBytes: 1024, maxStderrBytes: 4096 })
  const pixels = fs.readFileSync(raw)
  const name = (x: number, y: number): string => {
    const [r, g, b] = pixels.subarray((y * width! + x) * 3)
    return b > 150 ? '蓝' : r > 180 ? '黄' : g > 180 ? '绿' : `${r},${g},${b}`
  }
  return { size: `${width}x${height}`, colors: [name(9, 9), name(width! - 9, 9), name(9, height! - 9), name(width! - 9, height! - 9)] }
}

describe('手机照片进项目', () => {
  it.each(['over-hard-cap', 'no-disk-space'])('HEIC 读头后增长时按实际大小拒绝 %s，不多读已准入范围外的字节', async reason => {
    const source = onDesktop(PHONE, 'incoming.HEIC')
    const initial = fs.statSync(source).size
    const beforeCopy = reason === 'over-hard-cap'
    const grown = beforeCopy ? MEDIA_IMPORT_SURFACES['agent-composer'].hardCapBytes! + 1 : initial + 128 * 1024
    const freeBytes = IMPORT_DISK_RESERVE_BYTES + (beforeCopy ? grown : initial)
    const disk = vi.spyOn(fs.promises, 'statfs').mockResolvedValue({
      type: 0, bsize: 1, blocks: freeBytes, bfree: freeBytes, bavail: freeBytes, files: 0, ffree: 0,
    })
    const read = bytes.readAssetSource
    const header = vi.spyOn(bytes, 'readAssetSource').mockImplementationOnce(async (file, signal) => {
      const snapshot = await read(file, signal)
      if (beforeCopy) fs.truncateSync(source, grown)
      return snapshot
    })
    const observed: number[] = []
    const write = fs.promises.writeFile
    const copy = vi.spyOn(fs.promises, 'writeFile').mockImplementation(async (destination, data, options) => {
      if (!(data instanceof fs.ReadStream)) return write(destination, data, options)
      // 此时已核过来源句柄。模拟写入方又追加了内容，实际读写仍走系统流。
      if (!beforeCopy) fs.truncateSync(source, grown)
      await write(destination, data, options)
      observed.push(data.bytesRead)
    })
    try {
      await expect.soft(importLocalFile({
        projectId: projectId(), fileName: 'incoming.HEIC', sourcePath: source, contentType: 'image/heic', surface: 'agent-composer',
      }, { allowSourcePath: true })).rejects.toMatchObject({ rejection: { reason, fileBytes: grown } })
      expect(observed).toEqual(beforeCopy ? [] : [initial])
      expect(fs.statSync(source).size).toBe(grown)
      expect(listProjectAssets({ projectId: projectId() }).items).toHaveLength(0)
      expect(fs.readdirSync(projectDirById(projectId())!).filter(name => name.startsWith('.nomi-upload-'))).toEqual([])
    } finally {
      copy.mockRestore()
      header.mockRestore()
      disk.mockRestore()
    }
  })

  it('HEIC 原件放得下但解码像素放不下时，按磁盘空间失败并清理本次暂存', async () => {
    const photo = onDesktop(PHONE, 'limited.HEIC')
    const original = fs.readFileSync(photo)
    const freeBytes = IMPORT_DISK_RESERVE_BYTES + original.length + 1024
    const disk = vi.spyOn(fs.promises, 'statfs').mockResolvedValue({
      type: 0, bsize: 1, blocks: freeBytes, bfree: freeBytes, bavail: freeBytes, files: 0, ffree: 0,
    })
    try {
      const result = await importLocalFilePaths(projectId(), [photo])
      expect(result.created).toEqual([])
      expect(result.rejected).toMatchObject([{ fileName: 'limited.HEIC', rejection: { reason: 'no-disk-space', fileBytes: original.length } }])
      expect(fs.readFileSync(photo)).toEqual(original)
      expect(listProjectAssets({ projectId: projectId() }).items).toEqual([])
      expect(fs.readdirSync(projectDirById(projectId())!).filter(name => name.startsWith('.nomi-upload-'))).toEqual([])
    } finally { disk.mockRestore() }
  })

  it('进来就是一张能用的 JPG，方向和手机上看到的一样，他自己的那份一个字节没动', async () => {
    const photo = onDesktop(PHONE, 'IMG_0412.HEIC')
    const before = crypto.createHash('sha256').update(fs.readFileSync(photo)).digest('hex')
    const { created, rejected, failedCount } = await importLocalFilePaths(projectId(), [photo])
    expect({ rejected, failedCount }).toEqual({ rejected: [], failedCount: 0 })
    const stored = created[0] as Stored
    expect(stored.data.contentType).toBe('image/jpeg')
    expect(path.basename(stored.data.absolutePath)).toMatch(/^IMG_0412.*\.jpg$/)
    expect(await corners(stored.data.absolutePath)).toEqual({ size: '480x640', colors: ['绿', '黄', '蓝', '蓝'] })
    expect(crypto.createHash('sha256').update(fs.readFileSync(photo)).digest('hex')).toBe(before)
  })

  it('JPG 里不带方向，谁也不会再转一次；广色域的颜色说明还在', async () => {
    const { created } = await importLocalFilePaths(projectId(), [onDesktop(PHONE, 'IMG_0412.HEIC')])
    const jpeg = fs.readFileSync((created[0] as Stored).data.absolutePath)
    expect(jpeg.includes('Exif')).toBe(false)
    expect(jpeg.includes('ICC_PROFILE')).toBe(true)
  })

  it('只有照片信息里写着要转的那种，不去转，和他在电脑上打开看到的一样', async () => {
    const { created } = await importLocalFilePaths(projectId(), [onDesktop(INFO_ONLY, 'IMG_0413.HEIC')])
    expect(await corners((created[0] as Stored).data.absolutePath)).toEqual({ size: '640x480', colors: ['黄', '蓝', '绿', '蓝'] })
  })

  it('从画面里直接交字节进来（粘贴、网页拖入）也一样换好', async () => {
    const bytes = fs.readFileSync(PHONE)
    const stored = await importLocalFile({ projectId: projectId(), bytes, fileName: '没有扩展名', contentType: 'application/octet-stream' }) as Stored
    expect(stored.data.contentType).toBe('image/jpeg')
    expect((await corners(stored.data.absolutePath)).size).toBe('480x640')
    const root = projectDirById(projectId())!
    const leftovers = fs.readdirSync(root).filter(name => name.startsWith('.nomi-upload-'))
    expect(leftovers.map(name => fs.readdirSync(path.join(root, name)))).toEqual([])
  })

  it('一批里有一张坏的：点名说是哪张，前后两张好的照样进来，项目里不留半成品', async () => {
    const broken = path.join(desktop, 'IMG_0414.HEIC')
    fs.writeFileSync(broken, fs.readFileSync(PHONE).subarray(0, 700))
    const { created, rejected, failedCount } = await importLocalFilePaths(projectId(), [onDesktop(PHONE, 'IMG_0412.HEIC'), broken, onDesktop(JPG, '店门口.jpg')])
    expect(rejected).toEqual([{ fileName: 'IMG_0414.HEIC', rejection: { reason: 'unreadable-photo' } }])
    expect(failedCount).toBe(0)
    expect(created).toHaveLength(2)
    expect((await listProjectAssets({ projectId: projectId() })).items).toHaveLength(2)
    expect(fs.readdirSync(projectDirById(projectId())!).filter((name) => name.startsWith('.nomi-upload-'))).toEqual([])
  })

  it('换到一半他关了项目：停下来，不当成坏照片，也不留东西', async () => {
    const stop = new AbortController()
    const importing = importLocalFilePaths(projectId(), [onDesktop(PHONE, 'IMG_0412.HEIC')], 'asset-library', { signal: stop.signal })
    stop.abort()
    await expect(importing).rejects.toThrow()
    expect((await listProjectAssets({ projectId: projectId() })).items).toHaveLength(0)
    expect(fs.readdirSync(projectDirById(projectId())!).filter((name) => name.startsWith('.nomi-upload-'))).toEqual([])
  })
})
