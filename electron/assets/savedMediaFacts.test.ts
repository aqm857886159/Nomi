// 存好的文件多长、存在哪，只由落盘这一头说（真 ffmpeg 造的声音，不 mock 探测）：
// 四条存声音的路都交出和原文件一样的时长；主进程自己要读一条网页链接时，先用存过的那份。
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildWorld } from '../../tests/world'
import { runAudioTask, saveGeneratedAudio } from '../audioTaskRunner'
import type { Model, Vendor } from '../catalog/types'
import { resolveFfmpegPath } from '../export/ffmpegRunner'
import { readProject, saveProject } from '../projects/repository'
import { resolveVideoLocalPath } from '../video/extractVideoFrame'
import { resolveTargetMediaAsset } from '../video/transcriptCache'
import { ensureLocalAssetPreview, importLocalFile } from './localFileImport'
import { localizeTaskAsset } from './localizeTaskAsset'
import { importRemoteAsset } from './projectAssetRemoteImport'

const mock = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('../hardenedFetch', async (importOriginal) => ({ ...await importOriginal<typeof import('../hardenedFetch')>(), hardenedFetch: mock.fetch }))

function made(args: string[]): Buffer {
  const result = spawnSync(resolveFfmpegPath(), ['-hide_banner', '-v', 'error', '-f', 'lavfi', ...args, 'pipe:1'], { maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`fixture failed: ${result.stderr}`)
  return result.stdout
}
const SECONDS = 15
const SONG = made(['-i', `sine=d=${SECONDS}:r=8000`, '-c:a', 'pcm_s16le', '-f', 'wav'])
const film = (color: string) => made(['-i', `color=c=${color}:s=64x64:r=8:d=2`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov'])
const projectId = 'film'
const link = (name: string) => `https://cdn.test/${name}`
const serve = (bytes: Buffer, contentType: string) => mock.fetch.mockImplementation(async () => ({ bytes, contentType }))
const dead = () => { mock.fetch.mockReset(); mock.fetch.mockImplementation(async () => { throw new Error('HTTP 404') }) }

type Saved = { id: string; data: { url: string; absolutePath: string; durationSeconds?: number } }
const save = async (url: string, expectedKind: 'audio' | 'video') =>
  await importRemoteAsset({ projectId, url, kind: 'generated', expectedKind, linkOf: 'existing-reference' }) as Saved

let leave: () => void
beforeEach(() => {
  const world = buildWorld({ builtinSeeds: false, projects: [{ id: projectId, name: '成片' }] })
  const restore = world.activate()
  leave = () => { restore(); world.cleanup() }
})
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); leave() })

describe('存下来的声音，时长和原文件一样', () => {
  it('网页配乐存好、刚生成的配乐落盘、同步配音写盘、本机导入：四条路都交出 15 秒', async () => {
    serve(SONG, 'audio/wav')
    expect((await save(link('song.wav'), 'audio')).data.durationSeconds).toBeCloseTo(SECONDS, 1)
    expect((await localizeTaskAsset(projectId, link('fresh.wav'), 'audio')).durationSeconds).toBeCloseTo(SECONDS, 1)
    expect((await saveGeneratedAudio({ projectId, nodeId: 'song' }, SONG, 'tts.wav', 'audio/wav'))?.durationSeconds).toBeCloseTo(SECONDS, 1)
    const imported = await importLocalFile({ projectId, bytes: SONG, fileName: 'mine.wav', contentType: 'audio/wav' }) as Saved
    expect(imported.data.durationSeconds).toBeCloseTo(SECONDS, 1)
  })

  it('老项目：盘上那份没记多长，打开时补得出来，不改盘上的文件', async () => {
    const { data } = await importLocalFile({ projectId, bytes: SONG, fileName: 'old.wav', contentType: 'audio/wav' }) as Saved
    const meta = `${data.absolutePath}.meta`
    const { durationSeconds: known, ...older } = JSON.parse(fs.readFileSync(meta, 'utf8'))
    expect(known).toBeCloseTo(SECONDS, 1)
    fs.writeFileSync(meta, JSON.stringify(older))
    expect(await ensureLocalAssetPreview({ url: data.url, projectId })).toEqual({ durationSeconds: expect.closeTo(SECONDS, 1) })
    expect(JSON.parse(fs.readFileSync(meta, 'utf8'))).toEqual(older)
  })
})

describe('主进程自己读一条网页链接：存过就用本机那份', () => {
  it('抽帧（切镜、裁剪、拆片共用）：链接已失效也读得到；没存过的才去下载', async () => {
    serve(film('red'), 'video/mp4')
    const saved = await save(link('red.mp4'), 'video')
    dead()
    expect((await resolveVideoLocalPath(link('red.mp4'), projectId)).filePath).toBe(saved.data.absolutePath)
    expect(mock.fetch).not.toHaveBeenCalled()
    await expect(resolveVideoLocalPath(link('never-saved.mp4'), projectId)).rejects.toThrow(/404/)
    expect(mock.fetch).toHaveBeenCalledTimes(1)
  })

  it('转写：链接已失效，照样把存过的那份字节发出去', async () => {
    serve(SONG, 'audio/wav')
    await save(link('song.wav'), 'audio')
    dead()
    let sent = 0
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: FormData }) => {
      sent = (init.body.get('file') as Blob).size
      return new Response(JSON.stringify({ text: '你好' }), { headers: { 'content-type': 'application/json' } })
    }))
    const vendor = { key: 'apimart', name: 'APIMart', enabled: true, baseUrlHint: 'https://api.apimart.ai', authType: 'bearer', authHeader: 'Authorization', createdAt: '', updatedAt: '' } as Vendor
    const model = { modelKey: 'whisper-1', vendorKey: 'apimart', labelZh: 'Whisper', kind: 'audio', enabled: true, createdAt: '', updatedAt: '' } as Model
    const result = await runAudioTask({
      vendor, model, apiKey: 'k', kind: 'transcribe', taskId: 't', projectId, nodeId: 'n', mapping: null,
      request: { kind: 'transcribe', prompt: '', extras: { archetypeInput: { file: link('song.wav') } } } as never,
    })
    expect(result.status).toBe('succeeded')
    expect(sent).toBe(SONG.byteLength)
    expect(mock.fetch).not.toHaveBeenCalled()
  })

  it('没说转写哪个：时间轴上那段写的还是网页链接，也认得出是哪份素材', async () => {
    serve(film('red'), 'video/mp4')
    const red = await save(link('red.mp4'), 'video')
    serve(film('blue'), 'video/mp4')
    await save(link('blue.mp4'), 'video')
    const project = readProject(projectId)!
    const clip = { id: 'clip', type: 'video', sourceNodeId: 'gone', label: '镜头一', startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0, url: link('red.mp4') }
    const timeline = { version: 1, fps: 30, scale: 1, playheadFrame: 0, textClips: [], tracks: [{ id: 'videoTrack', type: 'video', label: '视频轨', clips: [clip] }] }
    await saveProject(projectId, { kind: 'content', baseRevision: project.revision ?? 0, payload: { ...project.payload as object, timeline } })
    expect(resolveTargetMediaAsset(projectId).id).toBe(red.id)
  })
})
