// 随包片子写进他自己的项目：真文件、真探测、真落盘。
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { importLocalFilePaths } from '../assets/localFileCopy'
import { listProjectAssets, writeAsset } from '../assets/projectAssetStore'
import { startExportJob, verifyExportJob, waitForExportJob } from '../export/exportJobs'
import { resolveFfmpegPath } from '../export/ffmpegRunner'
import { probeMediaMetadata, runBoundedProcess } from '../export/mediaProbe'
import { buildWorld, type World } from '../../tests/world'
import { projectDirById } from '../projects/repository'
import type { BundledTurn } from '../shared/agentLane/bundledConversationContract'
import { FIRST_FILM_ASSET_KIND, FIRST_FILM_CONVERSATION, FIRST_FILM_FILE_NAMES, FIRST_FILM_FRAMES, FIRST_FILM_MEDIA, FIRST_FILM_MEDIA_KEYS, FIRST_FILM_SHOTS } from '../shared/firstFilm'
import { DEMO_ASSET_FILE_NAMES } from '../shared/onboardingDemoAssets'
import { ensureWorkspaceProjectIdentity } from '../workspace/workspaceProjectIdentity'
import { seedFirstFilm } from './demoAssetSeed'

vi.mock('../assets/assetEvents', () => ({ broadcastAssetsUpdated: vi.fn(), broadcastAssetLocalizationStarted: vi.fn(), broadcastAssetImportProgress: vi.fn() }))

let world: World
vi.mock('electron', () => ({
  nativeImage: { createFromBuffer: vi.fn() },
  app: { getPath: () => world.userDataDir, getAppPath: () => process.cwd() },
}))

const REPO_ROOT = path.resolve(__dirname, '../..')
const FILM_DIR = path.join(REPO_ROOT, 'resources', 'first-film')

let leaveWorld = () => {}
beforeEach(() => {
  world = buildWorld({ projects: [{ name: '冬禾护手霜' }] })
  leaveWorld = world.activate()
})
afterEach(() => {
  leaveWorld()
  world.cleanup()
})

const hisProject = (): string => (world.projects[0] as { id: string }).id
const silentConversation = async () => undefined

describe('随包片子的文件', () => {
  it('写在定义里的宽高和时长，就是应用自己探测到的', async () => {
    for (const key of FIRST_FILM_MEDIA_KEYS) {
      const media = FIRST_FILM_MEDIA[key]
      const probed = await probeMediaMetadata(path.join(FILM_DIR, media.file))
      if ('width' in media) expect({ width: probed.width, height: probed.height }, media.file).toEqual({ width: media.width, height: media.height })
      if ('seconds' in media) expect(probed.durationSeconds, media.file).toBeCloseTo(media.seconds, 3)
    }
  })

  it('随安装包走，全部加起来不到 4 MB', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { build: { files: string[] } }
    expect(pkg.build.files).toContain('resources/**')
    expect([...FIRST_FILM_FILE_NAMES].reduce((total, file) => total + fs.statSync(path.join(FILM_DIR, file)).size, 0)).toBeLessThan(4 * 1024 * 1024)
  })

  it('老用户旧项目要用的旧示例图一张没少', () => {
    for (const file of DEMO_ASSET_FILE_NAMES) expect(fs.existsSync(path.join(REPO_ROOT, 'resources', 'onboarding-demo', file)), file).toBe(true)
  })
})

describe('把片子写进他的项目', () => {
  it('五份素材都在他项目里，地址不带网址和本机路径，视频有封面图', async () => {
    const projectId = hisProject()
    const assets = await seedFirstFilm({ projectId, locale: 'zh-CN' }, silentConversation)
    expect(Object.keys(assets).sort()).toEqual([...FIRST_FILM_MEDIA_KEYS].sort())
    for (const key of FIRST_FILM_MEDIA_KEYS) expect(assets[key].url).toMatch(new RegExp(`^nomi-local://asset/${projectId}/`))
    expect(assets.shot1).toMatchObject({ previewState: 'ready', thumbnailUrl: expect.stringMatching(/^nomi-local:\/\//) })
    const names = listProjectAssets({ projectId, kind: FIRST_FILM_ASSET_KIND, limit: 100 }).items
      .map((item) => item.data.originalName).sort()
    expect(names).toEqual(['冬禾-产品图.jpg', '镜1.mp4', '镜2.mp4', '镜3.mp4', '配乐.mp3'].sort())
  })

  it('带进来的对话是他界面语言的那一份', async () => {
    const seen: { laneName: string; turns: readonly BundledTurn[]; projectDir: string }[] = []
    const projectId = hisProject()
    await seedFirstFilm({ projectId, locale: 'en' }, async (options) => { seen.push(options) })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ laneName: 'Donghe Hand Cream', projectDir: projectDirById(projectId) })
    expect(seen[0].turns).toEqual(FIRST_FILM_CONVERSATION.map(({ role, text }) => ({ role, text: text.en })))
  })

  it('写到一半断了再来一次：已经写过的接着用，不会多出第二份', async () => {
    const projectId = hisProject()
    const { file, name, contentType } = FIRST_FILM_MEDIA.shot1
    writeAsset(projectId, fs.readFileSync(path.join(FILM_DIR, file)), name['zh-CN'], contentType, { kind: FIRST_FILM_ASSET_KIND, originalName: name['zh-CN'] })
    const first = await seedFirstFilm({ projectId, locale: 'zh-CN' }, silentConversation)
    const second = await seedFirstFilm({ projectId, locale: 'zh-CN' }, silentConversation)
    expect(second).toEqual(first)
    expect(listProjectAssets({ projectId, kind: FIRST_FILM_ASSET_KIND, limit: 100 }).items).toHaveLength(FIRST_FILM_MEDIA_KEYS.length)
  })

  it('项目不在了就照实说建不成，不交半条片子', async () => {
    await expect(seedFirstFilm({ projectId: 'gone', locale: 'zh-CN' }, silentConversation)).rejects.toThrow('project_identity_unavailable')
  })

  it('随包片子换上手机竖拍 HEIC 照片后导出：MP4 能完整解码播放、竖屏不躺倒、有配乐无黑帧', async () => {
    const projectId = hisProject()
    const assets = await seedFirstFilm({ projectId, locale: 'zh-CN' }, silentConversation)
    const desktop = makeTempDir('nomi-first-film-export-')
    try {
      const phoneCopy = path.join(desktop, 'IMG_0412.HEIC')
      fs.copyFileSync(path.join(REPO_ROOT, 'electron/assets/__fixtures__/phone-photo.heic'), phoneCopy)
      const { created, rejected, failedCount } = await importLocalFilePaths(projectId, [phoneCopy])
      expect({ rejected, failedCount }).toEqual({ rejected: [], failedCount: 0 })
      const photoUrl = (created[0] as { data: { url: string } }).data.url

      const identity = await ensureWorkspaceProjectIdentity(projectDirById(projectId)!)
      let cursor = 0
      const imageClips = FIRST_FILM_SHOTS.map((shot) => {
        const startFrame = cursor
        cursor += shot.frames
        return { id: shot.nodeId, assetId: 'phone-photo', startFrame, endFrame: cursor, transform: { fit: 'cover' as const, scale: 1, offsetX: 0, offsetY: 0 } }
      })
      const { jobId } = await startExportJob({
        projectId,
        manifest: {
          version: 1, projectId, createdAt: '2026-12-29T00:00:00.000Z',
          timeline: {
            fps: 30, durationFrames: FIRST_FILM_FRAMES, range: { startFrame: 0, endFrame: FIRST_FILM_FRAMES },
            tracks: [
              { id: 'imageTrack', kind: 'image', clips: imageClips },
              { id: 'audioTrack', kind: 'audio', clips: [{ id: 'music', assetId: 'music', startFrame: 0, endFrame: FIRST_FILM_FRAMES }] },
            ],
          },
          profile: {
            preset: 'publish', container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', audioMode: 'mix',
            width: 180, height: 320, fps: 30, pixelFormat: 'yuv420p', quality: 'small',
          },
          assets: {
            'phone-photo': { id: 'phone-photo', kind: 'image', url: photoUrl },
            music: { id: 'music', kind: 'audio', url: assets.music.url },
          },
          diagnostics: { warnings: [] },
        },
      }, identity)

      const result = await waitForExportJob(identity, jobId)
      expect(result.selfCheck).toMatchObject({ contentDecoded: true, width: 180, height: 320, audioExpected: true, audio: 'present', black: 'none' })
      expect(result.selfCheck.contentDecoded ? result.selfCheck.durationSeconds : 0).toBeCloseTo(FIRST_FILM_FRAMES / 30, 1)
      expect(verifyExportJob(identity, jobId)).toMatchObject({ verified: true, contentDecoded: true })

      // 从成片解第一帧核对四角颜色：竖拍照片铺满后左上绿、右上黄、下半蓝，没躺倒也没留黑边。
      const raw = path.join(desktop, 'frame.rgb')
      await runBoundedProcess(resolveFfmpegPath(), ['-v', 'error', '-y', '-i', result.absolutePath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw], { timeoutMs: 20_000, maxStdoutBytes: 1024, maxStderrBytes: 4096 })
      const pixels = fs.readFileSync(raw)
      const color = (x: number, y: number): string => {
        const [r, g, b] = pixels.subarray((y * 180 + x) * 3)
        return b > 140 ? '蓝' : r > 170 ? '黄' : g > 170 ? '绿' : `${r},${g},${b}`
      }
      expect([color(10, 10), color(170, 10), color(10, 310), color(170, 310)]).toEqual(['绿', '黄', '蓝', '蓝'])
    } finally {
      cleanupTestTemp(desktop)
    }
  })
})
