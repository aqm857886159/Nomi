// exFAT 移动硬盘不支持硬链接（fs.linkSync / fs.promises.link 一律报 ENOTSUP）。
// 这三条回归用假盘锁死两处落盘入口（uploadContentStore 与 projectAssetStore.copyNativeFileToBucket）：
// 1) 拖图、手机照片、reference 桶、跨项目复制都成；
// 2) 拖视频（含转码归一化与跨项目复制）都成；
// 3) 目标名已被占时绝不盖掉别人的文件，不留孤立 .meta，不留暂存，不改原件。
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { buildWorld, type World } from '../../tests/world'
import { resolveFfmpegPath } from '../export/ffmpegRunner'
import { projectDirById } from '../projects/repository'
import { importLocalFilePaths } from './localFileCopy'
import { copyAssetFile, copyProjectAsset, listProjectAssets } from './projectAssetStore'
import { publishStagedFile, STAGED_PUBLISH_COPY } from './publishStagedFile'

vi.mock('./assetEvents', () => ({
  broadcastAssetsUpdated: vi.fn(),
  broadcastAssetLocalizationStarted: vi.fn(),
  broadcastAssetImportProgress: vi.fn(),
}))

let world: World
vi.mock('electron', () => ({
  nativeImage: { createFromBuffer: vi.fn() },
  app: { getPath: () => world.userDataDir, getAppPath: () => process.cwd() },
}))

const PHOTO_JPG = path.resolve(__dirname, '../providerAdapter/__fixtures__/certification-media/valid.jpg')
const PHOTO_PNG = path.resolve(__dirname, '../providerAdapter/__fixtures__/certification-media/valid.png')
const VIDEO_MP4 = path.resolve(__dirname, '../providerAdapter/__fixtures__/certification-media/valid.mp4')
const PHONE_HEIC = path.resolve(__dirname, '__fixtures__/phone-photo.heic')

type StoredAsset = {
  id: string
  name: string
  data: {
    absolutePath: string
    relativePath: string
    contentType: string
    originalRelativePath?: string
  }
}

const sha256 = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const stagingDirs = (root: string) => fs.readdirSync(root).filter(name => name.startsWith('.nomi-upload-'))

function denyHardLinksLikeExfat(): void {
  const enotsup = () => Object.assign(new Error('ENOTSUP: operation not supported on socket, link'), { code: 'ENOTSUP' })
  vi.spyOn(fs, 'linkSync').mockImplementation(() => { throw enotsup() })
  vi.spyOn(fs.promises, 'link').mockRejectedValue(enotsup())
}

let fixtureDir = ''
let videoMkv = ''
let leaveWorld = () => {}
let sourceDir = ''

beforeAll(() => {
  fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-exfat-fixtures-'))
  videoMkv = path.join(fixtureDir, 'clip.mkv')
  const remux = spawnSync(resolveFfmpegPath(), ['-v', 'error', '-y', '-i', VIDEO_MP4, '-c', 'copy', videoMkv], { timeout: 20_000 })
  if (remux.status !== 0) throw new Error(`mkv fixture failed: ${String(remux.stderr)}`)
})

beforeEach(() => {
  world = buildWorld({ projects: [{ name: '移动硬盘项目' }, { name: '第二个项目' }] })
  leaveWorld = world.activate()
  sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-exfat-source-'))
  denyHardLinksLikeExfat()
})

afterEach(() => {
  vi.restoreAllMocks()
  leaveWorld()
  world.cleanup()
  fs.rmSync(sourceDir, { recursive: true, force: true })
})

afterAll(() => {
  if (fixtureDir) fs.rmSync(fixtureDir, { recursive: true, force: true })
})

const projectId = (index = 0): string => (world.projects[index] as { id: string }).id
const copyToSource = (from: string, name: string): string => {
  const file = path.join(sourceDir, name)
  fs.copyFileSync(from, file)
  return file
}

describe('项目在 exFAT 移动硬盘上（硬链接一律报 ENOTSUP）', () => {
  it('拖图片、存手机照片、落 reference 桶与跨项目复制素材都成功，原文件一个字节不动', async () => {
    const projectA = projectId(0)
    const projectB = projectId(1)
    const rootA = projectDirById(projectA)!
    const rootB = projectDirById(projectB)!
    const photo = copyToSource(PHOTO_JPG, 'street.jpg')
    const phone = copyToSource(PHONE_HEIC, 'IMG_0412.HEIC')
    const refPhoto = copyToSource(PHOTO_PNG, 'style-ref.png')
    const photoHash = sha256(photo)
    const phoneHash = sha256(phone)
    const refHash = sha256(refPhoto)

    const batch = await importLocalFilePaths(projectA, [photo, phone])
    expect({ rejected: batch.rejected, failedCount: batch.failedCount }).toEqual({ rejected: [], failedCount: 0 })
    expect(batch.created).toHaveLength(2)
    const [importedPhoto, importedPhone] = batch.created as StoredAsset[]
    expect(sha256(importedPhoto.data.absolutePath)).toBe(photoHash)
    expect(importedPhone.data.contentType).toBe('image/jpeg')
    expect(fs.statSync(importedPhone.data.absolutePath).size).toBeGreaterThan(0)

    const reference = await copyAssetFile(projectA, refPhoto, 'style-ref.png', 'image/png', { kind: 'reference' }, null) as StoredAsset
    expect(sha256(reference.data.absolutePath)).toBe(refHash)

    const copiedUpload = await copyProjectAsset({
      sourceProjectId: projectA,
      targetProjectId: projectB,
      relativePath: importedPhoto.data.relativePath,
    }) as StoredAsset
    const copiedRef = await copyProjectAsset({
      sourceProjectId: projectA,
      targetProjectId: projectB,
      relativePath: reference.data.relativePath,
    }) as StoredAsset
    expect(sha256(copiedUpload.data.absolutePath)).toBe(photoHash)
    expect(sha256(copiedRef.data.absolutePath)).toBe(refHash)

    expect(sha256(photo)).toBe(photoHash)
    expect(sha256(phone)).toBe(phoneHash)
    expect(sha256(refPhoto)).toBe(refHash)
    expect(stagingDirs(rootA)).toEqual([])
    expect(stagingDirs(rootB)).toEqual([])
  })

  it('拖一段视频（含归一化播放副本）与跨项目复制视频都成功，原文件一个字节不动', async () => {
    const projectA = projectId(0)
    const projectB = projectId(1)
    const rootA = projectDirById(projectA)!
    const rootB = projectDirById(projectB)!
    const clip = copyToSource(videoMkv, 'scene-01.mkv')
    const clipHash = sha256(clip)

    const batch = await importLocalFilePaths(projectA, [clip])
    expect({ rejected: batch.rejected, failedCount: batch.failedCount }).toEqual({ rejected: [], failedCount: 0 })
    expect(batch.created).toHaveLength(1)
    const imported = batch.created[0] as StoredAsset
    expect(imported.data.contentType).toBe('video/mp4')
    expect(imported.data.originalRelativePath).toBeTruthy()
    expect(sha256(path.join(rootA, imported.data.originalRelativePath!))).toBe(clipHash)
    expect(fs.statSync(imported.data.absolutePath).size).toBeGreaterThan(0)

    const copied = await copyProjectAsset({
      sourceProjectId: projectA,
      targetProjectId: projectB,
      relativePath: imported.data.relativePath,
    }) as StoredAsset
    expect(copied.data.originalRelativePath).toBeTruthy()
    expect(sha256(path.join(rootB, copied.data.originalRelativePath!))).toBe(clipHash)
    expect(sha256(copied.data.absolutePath)).toBe(sha256(imported.data.absolutePath))

    expect(sha256(clip)).toBe(clipHash)
    expect(stagingDirs(rootA)).toEqual([])
    expect(stagingDirs(rootB)).toEqual([])

    // keepStaged（转码清理失败仍要保留原暂存件）：独占复制到同目录副本再原子改名，原暂存件原样留着。
    const keepDir = fs.mkdtempSync(path.join(rootA, '.nomi-keep-test-'))
    const keepStagedSource = path.join(keepDir, 'source')
    const keepTarget = path.join(rootA, 'keep-target.mkv')
    try {
      fs.copyFileSync(clip, keepStagedSource)
      await publishStagedFile(keepStagedSource, keepTarget, { keepStaged: true })
      expect(sha256(keepTarget)).toBe(clipHash)
      expect(sha256(keepStagedSource)).toBe(clipHash)
      expect(fs.existsSync(path.join(keepDir, STAGED_PUBLISH_COPY))).toBe(false)
    } finally {
      fs.rmSync(keepDir, { recursive: true, force: true })
      fs.rmSync(keepTarget, { force: true })
    }
  }, 30_000)

  it.each(process.platform === 'win32' ? ['通常', '关闭才更新时间', '关闭时等长改写'] : ['通常'])(
    '目标名字被占时不盖掉别人的文件，也不留孤零零的 .meta（%s）', async closeMode => {
    const id = projectId(0)
    const root = projectDirById(id)!
    const source = copyToSource(PHOTO_JPG, 'occupied.jpg')
    const sourceHash = sha256(source)

    // 路径一：uploadContentStore（内容寻址上传）—— .meta 刚占住名，别人先把目标名占了。
    const existingUploadBytes = Buffer.from('existing-upload-do-not-overwrite')
    let occupiedUploadTarget = ''
    let sidecarFd: number | undefined
    let foreign: Buffer | undefined
    const realCloseSync = fs.closeSync.bind(fs)
    const closeSpy = vi.spyOn(fs, 'closeSync').mockImplementation(fd => {
      realCloseSync(fd)
      if (fd !== sidecarFd) return
      sidecarFd = undefined
      const file = occupiedUploadTarget + '.meta'
      if (closeMode === '关闭时等长改写') {
        foreign = Buffer.alloc(fs.statSync(file).size, 97)
        fs.writeFileSync(file, foreign)
      }
      fs.utimesSync(file, 1_700_000_000, 1_700_000_000)
    })
    const realOpenSync = fs.openSync.bind(fs)
    const openSpy = vi.spyOn(fs, 'openSync').mockImplementation(((file: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode | null) => {
      const target = String(file)
      if (!occupiedUploadTarget && flags === 'wx' && target.endsWith('occupied.jpg.meta')) {
        occupiedUploadTarget = target.slice(0, -'.meta'.length)
        fs.writeFileSync(occupiedUploadTarget, existingUploadBytes)
        const fd = realOpenSync(file, flags, mode)
        if (closeMode !== '通常') sidecarFd = fd
        return fd
      }
      return realOpenSync(file, flags, mode)
    }) as typeof fs.openSync)
    try {
      await expect(copyAssetFile(id, source, 'occupied.jpg', 'image/jpeg', { kind: 'upload' }, null)).rejects.toMatchObject({ code: 'EEXIST' })
    } finally {
      openSpy.mockRestore()
      closeSpy.mockRestore()
    }
    expect(occupiedUploadTarget).not.toBe('')
    expect(fs.readFileSync(occupiedUploadTarget)).toEqual(existingUploadBytes)
    if (closeMode === '关闭时等长改写') expect(fs.readFileSync(occupiedUploadTarget + '.meta')).toEqual(foreign)
    else expect(fs.existsSync(occupiedUploadTarget + '.meta')).toBe(false)
    expect(stagingDirs(root)).toEqual([])

    if (closeMode !== '通常') return

    // 路径二：projectAssetStore.copyNativeFileToBucket（非内容寻址桶）—— 查重之后、落盘之前名字被占。
    const existingBucketBytes = Buffer.from('existing-bucket-do-not-overwrite')
    let occupiedBucketTarget = ''
    const realExistsSync = fs.existsSync.bind(fs)
    const existsSpy = vi.spyOn(fs, 'existsSync').mockImplementation(file => {
      const target = String(file)
      if (!occupiedBucketTarget && target.includes(`${path.sep}reference${path.sep}`) && target.endsWith('occupied.jpg')) {
        occupiedBucketTarget = target
        fs.writeFileSync(occupiedBucketTarget, existingBucketBytes)
        return false
      }
      return realExistsSync(file)
    })
    try {
      await expect(copyAssetFile(id, source, 'occupied.jpg', 'image/jpeg', { kind: 'reference' }, null)).rejects.toMatchObject({ code: 'EEXIST' })
    } finally {
      existsSpy.mockRestore()
    }
    expect(occupiedBucketTarget).not.toBe('')
    expect(fs.readFileSync(occupiedBucketTarget)).toEqual(existingBucketBytes)
    expect(fs.existsSync(`${occupiedBucketTarget}.meta`)).toBe(false)
    expect(sha256(source)).toBe(sourceHash)
    expect(stagingDirs(root)).toEqual([])

    // keepStaged 目标已占：同样拒写 EEXIST、不动外人文件、不留 publish-copy。
    const keepDir = fs.mkdtempSync(path.join(root, '.nomi-keep-occupied-'))
    const keepSource = path.join(keepDir, 'source')
    try {
      fs.copyFileSync(source, keepSource)
      await expect(publishStagedFile(keepSource, occupiedBucketTarget, { keepStaged: true })).rejects.toMatchObject({ code: 'EEXIST' })
      expect(fs.readFileSync(occupiedBucketTarget)).toEqual(existingBucketBytes)
      expect(fs.existsSync(path.join(keepDir, STAGED_PUBLISH_COPY))).toBe(false)
      expect(sha256(keepSource)).toBe(sourceHash)
    } finally {
      fs.rmSync(keepDir, { recursive: true, force: true })
    }

    expect(listProjectAssets({ projectId: id }).items.map(item => item.data.absolutePath).sort())
      .toEqual([occupiedBucketTarget, occupiedUploadTarget].sort())
  })
})
