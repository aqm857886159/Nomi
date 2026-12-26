// @vitest-environment jsdom
// 去剪映和 MP4 导出走同一处「素材先存到本机」：挂网页链接的片段能送过去；存不下来就点名是哪一段，一段都不许悄悄少。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../project/projectCanvasReadSurface', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../project/projectCanvasReadSurface')>(),
  withProjectAction: () => 'p1',
}))
vi.mock('../../../desktop/rendererLog', () => ({ logRendererWarn: vi.fn() }))

import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import { resetRemoteMediaSavesForTests } from '../../generationCanvas/runner/resultAssetLocalization'
import type { TimelineClip, TimelineTextClip } from '../../timeline/timelineTypes'
import { useWorkbenchStore } from '../../workbenchStore'
import i18n from '../../../i18n'
import { getPreviewExportState, isPreviewExportBusy, publishPreviewExportState, resetPreviewExportState } from '../../preview/previewExportRequest'
import { cancelJianyingHandoff, startJianyingHandoff, useJianyingHandoff } from './jianyingHandoff'

const clip = (id: string, label: string, url: string, startFrame: number): TimelineClip => ({
  id, label, url, startFrame, endFrame: startFrame + 30, type: 'video', sourceNodeId: `n-${id}`, frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0,
})

const send = vi.fn()
const importRemoteUrl = vi.fn()

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  Object.assign(window, { nomiDesktop: {
    exports: { sendToJianying: send, cancelJianying: vi.fn() },
    assets: { importRemoteUrl, missingFiles: async () => [] },
  } })
  const { timeline } = loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: [
    clip('local', '开场', 'nomi-local://asset/p1/a.mp4', 0),
    clip('web', '雨夜追车', 'https://example.com/b.mp4', 30),
  ] }] })
  useWorkbenchStore.setState({ timeline })
  send.mockResolvedValue({ ok: true, draftName: 'd', differences: [] })
})
afterEach(() => {
  vi.clearAllMocks()
  resetRemoteMediaSavesForTests()
  useJianyingHandoff.setState({ result: null })
  resetPreviewExportState()
})

// 清单里记着每段素材的地址。
const sentUrls = (): string[] => Object.values((send.mock.calls[0][0].manifest.assets) as Record<string, { url: string }>).map((asset) => asset.url)

describe('startJianyingHandoff', () => {
  it('saves a web-linked clip to this computer first, then sends every clip', async () => {
    importRemoteUrl.mockResolvedValue({ ok: true, asset: { id: 'saved', data: { url: 'nomi-local://asset/p1/b.mp4' } } })
    await startJianyingHandoff('片子')
    expect(useJianyingHandoff.getState().result).toMatchObject({ ok: true })
    expect(sentUrls().sort()).toEqual(['nomi-local://asset/p1/a.mp4', 'nomi-local://asset/p1/b.mp4'])
    expect(send.mock.calls[0][0].manifest.timeline.tracks.flatMap((track: { clips: unknown[] }) => track.clips)).toHaveLength(2)
  })

  it('sends each caption in the colors its preset draws with', async () => {
    const caption = (id: string, look?: TimelineTextClip['look']): TimelineTextClip => ({ id, text: id, style: 'caption', startFrame: 0, endFrame: 30, ...(look ? { look } : {}) })
    useWorkbenchStore.setState({ timeline: { ...useWorkbenchStore.getState().timeline, textClips: [
      caption('white', { preset: 'classic-white-stroke' }), caption('red', { preset: 'punch-yellow-stroke', color: '#ff0000' }),
      caption('box', { preset: 'variety-dark-box' }), caption('old'),
    ] } as ReturnType<typeof useWorkbenchStore.getState>['timeline'] })
    importRemoteUrl.mockResolvedValue({ ok: true, asset: { id: 'saved', data: { url: 'nomi-local://asset/p1/b.mp4' } } })
    await startJianyingHandoff('片子')
    expect(send.mock.calls[0][0].textLayers.map(({ color, outline, backdrop }: Record<string, unknown>) => ({ color, outline, backdrop }))).toEqual([
      { color: '#ffffff', outline: { color: '#000000', width: 0.09 } },
      { color: '#ff0000', outline: { color: '#0a0a0c', width: 0.09 } },
      { color: '#ffffff', backdrop: 'rgba(14,14,17,0.78)' },
      { color: 'rgb(29, 29, 31)', backdrop: 'rgba(248, 247, 243, 0.86)' },
    ])
  })

  it('sends the aspect being looked at with its own framing, not the main one', async () => {
    const framing = (scale: number) => ({ fit: 'cover' as const, scale, offsetX: 0, offsetY: 0 })
    const { timeline } = useWorkbenchStore.getState()
    useWorkbenchStore.setState({ timeline: { ...timeline, aspects: ['9:16', '16:9'], viewAspect: '16:9',
      tracks: timeline.tracks.map((track) => ({ ...track, clips: track.clips.map((item) => ({ ...item, framings: { '9:16': framing(1), '16:9': framing(2) } })) })) } as unknown as typeof timeline })
    importRemoteUrl.mockResolvedValue({ ok: true, asset: { id: 'saved', data: { url: 'nomi-local://asset/p1/b.mp4' } } })
    await startJianyingHandoff('片子')
    const { manifest } = send.mock.calls[0][0]
    expect(manifest.profile.width).toBeGreaterThan(manifest.profile.height)
    expect(manifest.timeline.tracks.flatMap((track: { clips: { transform: { scale: number } }[] }) => track.clips.map((item) => item.transform.scale))).toEqual([2, 2])
  })

  it('is the one export running while it sends: the MP4 entry sees busy, and it does not start during an MP4 export', async () => {
    let finish: (value: unknown) => void = () => {}
    importRemoteUrl.mockResolvedValue({ ok: true, asset: { id: 'saved', data: { url: 'nomi-local://asset/p1/b.mp4' } } })
    send.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    const running = startJianyingHandoff('片子')
    // 预览的导出（按钮和 ⌘E 都到这里）开头问的就是这一句。
    expect(isPreviewExportBusy(getPreviewExportState().status)).toBe(true)
    await vi.waitFor(() => expect(send).toHaveBeenCalled())
    finish({ ok: true, draftName: 'd', differences: [] })
    await running
    expect(getPreviewExportState().status).toBe('idle')

    publishPreviewExportState({ status: 'converting', progress: 0.5 })
    await startJianyingHandoff('片子')
    expect(send).toHaveBeenCalledTimes(1)
    expect(getPreviewExportState().status).toBe('converting')
  })

  it('names the clip that could not be saved and writes no draft', async () => {
    importRemoteUrl.mockRejectedValue(new Error('boom'))
    await startJianyingHandoff('片子')
    expect(send).not.toHaveBeenCalled()
    const result = useJianyingHandoff.getState().result
    expect(result).toMatchObject({ ok: false, code: 'asset_missing' })
    expect(result && !result.ok ? result.sentence : '').toContain('雨夜追车')
    expect(result && !result.ok ? result.sentence : '').not.toContain('开场')
  })

  it('lists at most three of the clips that could not be saved and counts the rest', async () => {
    const names = ['一号', '二号', '三号', '四号', '五号']
    const { timeline } = loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: names.map((name, index) =>
      clip(`c${index}`, name, `https://example.com/${index}.mp4`, index * 30)) }] })
    useWorkbenchStore.setState({ timeline })
    importRemoteUrl.mockRejectedValue(new Error('boom'))
    await startJianyingHandoff('片子')
    const result = useJianyingHandoff.getState().result
    const sentence = result && !result.ok ? result.sentence ?? '' : ''
    expect(names.filter((name) => sentence.includes(name))).toEqual(['一号', '二号', '三号'])
    expect(sentence).toContain('等 5 段')
  })

  it('keeps a line for every reason when the list has to be short', async () => {
    const names = ['一号', '二号', '三号', '四号', '五号']
    const { timeline } = loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: names.map((name, index) =>
      clip(`c${index}`, name, `https://example.com/${index}.mp4`, index * 30)) }] })
    useWorkbenchStore.setState({ timeline })
    importRemoteUrl.mockImplementation(async ({ url }: { url: string }) => ({
      ok: false, failure: { code: 'capability_execution_failed', reason: url.endsWith('4.mp4') ? 'no-disk-space' : 'link-expired' },
    }))
    await startJianyingHandoff('片子')
    const result = useJianyingHandoff.getState().result
    const lines = (result && !result.ok ? result.sentence ?? '' : '').split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('等 4 段')
    expect(lines[1]).toContain('五号')
  })

  it('reports a full disk as a full disk, not as a missing clip', async () => {
    importRemoteUrl.mockResolvedValue({ ok: false, failure: { code: 'capability_execution_failed', reason: 'no-disk-space' } })
    await startJianyingHandoff('片子')
    expect(send).not.toHaveBeenCalled()
    expect(useJianyingHandoff.getState().result).toMatchObject({ ok: false, code: 'disk_full' })
  })

  it('cancelling while media is still being saved sends nothing and leaves no receipt', async () => {
    importRemoteUrl.mockReturnValue(new Promise(() => {}))
    const running = startJianyingHandoff('片子')
    cancelJianyingHandoff()
    await running
    expect(send).not.toHaveBeenCalled()
    expect(useJianyingHandoff.getState()).toMatchObject({ result: null })
    expect(getPreviewExportState().status).toBe('idle')
  })
})
