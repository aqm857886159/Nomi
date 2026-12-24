// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { resetRemoteMediaSavesForTests } from '../generationCanvas/runner/resultAssetLocalization'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { useWorkbenchStore } from '../workbenchStore'
import { PreviewStagePlayer } from './PreviewWorkspace'
import { host, makeTimeline, makeVideoClip, mountPlaying, mountStage, tick, videosFailBeforeEnteringPage } from './testSupport/previewPlayback.test.utils'

const web = 'https://cdn.test/rain.mp4'
const local = 'nomi-local://asset/p1/assets/generated/rain.mp4'
const because = (reason: 'link-expired' | 'link-unreachable') => i18n.t(`runtime.export.media.${reason}`, { of: '', kind: i18n.t('runtime.modelCatalog.kind.video') })

const LiveStage = () => <PreviewStagePlayer timeline={useWorkbenchStore((state) => state.timeline)} aspectRatio="16:9" />

describe('时间轴预览放到一段播不了的网页视频', () => {
  let project: ProjectSessionTestHarness
  let importRemoteUrl: ReturnType<typeof vi.fn>
  let answer: ((value: unknown) => void) | null
  const card = () => host.querySelector('[role="alert"]')?.textContent ?? null
  const playing = () => useWorkbenchStore.getState().timelinePlaying
  const pressPlay = () => act(async () => useWorkbenchStore.getState().setTimelinePlaying(true))
  const fail = async (video: HTMLVideoElement) => {
    Object.defineProperty(video, 'error', { configurable: true, value: { code: 4, message: '' } })
    await act(async () => { video.dispatchEvent(new Event('error')) })
  }
  const reply = (value: unknown) => act(async () => { answer!(value) })
  const saved = { ok: true, asset: { id: 'a1', data: { url: local } } }
  const refused = (reason: string) => ({ ok: false, failure: { code: 'capability_execution_failed', reason } })

  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN')
    resetRemoteMediaSavesForTests()
    answer = null
    importRemoteUrl = vi.fn(() => new Promise((resolve) => { answer = resolve }))
    vi.stubGlobal('nomiDesktop', { assets: { importRemoteUrl } })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    project = createProjectSessionTestHarness()
    await project.open('p1')
  })
  afterEach(() => {
    project.dispose()
    vi.unstubAllGlobals()
  })

  it('主进程取得到：停下来存，存好了从原处接着播', async () => {
    mountPlaying(makeTimeline({ video: [makeVideoClip({ url: web })] }))
    await fail(host.querySelector('video')!)
    expect(playing()).toBe(false)
    expect(card()).toBe(i18n.t('generationCommon.observability.progress.finalizing'))
    await reply(saved)
    expect(host.querySelector('video')!.getAttribute('src')).toBe(local)
    expect(card()).toBeNull()
    expect(playing()).toBe(true)
  })

  it('存的时候人动过播放头：存好了换上，但不替他播', async () => {
    mountPlaying(makeTimeline({ video: [makeVideoClip({ url: web })] }))
    await fail(host.querySelector('video')!)
    act(() => useWorkbenchStore.getState().setTimelinePlayhead(40))
    await reply(saved)
    expect(host.querySelector('video')!.getAttribute('src')).toBe(local)
    expect(playing()).toBe(false)
  })

  it('链接失效：那张卡原样说真原因，不再归类成连不上服务商', async () => {
    mountPlaying(makeTimeline({ video: [makeVideoClip({ url: web })] }))
    await fail(host.querySelector('video')!)
    await reply(refused('link-expired'))
    expect(card()).toBe(i18n.t('runtime.export.media.cannotPlay', { cause: because('link-expired'), fix: i18n.t('runtime.export.media.replace') }))
    expect(playing()).toBe(false)
    await pressPlay()
    expect(playing()).toBe(false)
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)
  })

  it('一打开预览链接就失效，播放器还没进页面就报了错：照样说出原因，只存一次', async () => {
    useWorkbenchStore.setState({ timeline: makeTimeline({ video: [makeVideoClip({ url: web })] }), timelinePlaying: false, timelinePlayheadFrame: 0 })
    videosFailBeforeEnteringPage()
    mountStage(<LiveStage />)
    expect(card()).toBe(i18n.t('generationCommon.observability.progress.finalizing'))
    await fail(host.querySelector('video')!)
    await reply(refused('link-expired'))
    expect(card()).toBe(i18n.t('runtime.export.media.cannotPlay', { cause: because('link-expired'), fix: i18n.t('runtime.export.media.replace') }))
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)
  })

  it('连不上：播放头自己走到这一段不再下；停在这里又点播放才再试，通了就接着播', async () => {
    mountPlaying(makeTimeline({ video: [makeVideoClip({ endFrame: 30 }), makeVideoClip({ id: 'web', sourceNodeId: 'node-v2', url: web, startFrame: 30, endFrame: 90 })] }))
    // 还没轮到它时就开始预备：这一次是「每条地址先试一次」。
    await fail(host.querySelectorAll('video')[1])
    await reply(refused('link-unreachable'))
    expect(playing()).toBe(true)
    tick(30)
    expect(playing()).toBe(false)
    expect(card()).toBe(i18n.t('runtime.export.media.cannotPlayNow', { cause: because('link-unreachable'), fix: i18n.t('runtime.export.media.checkNetwork') }))
    // 从头再放一遍，又自己走到这里：还是不下。
    act(() => useWorkbenchStore.getState().setTimelinePlayhead(0))
    await pressPlay()
    tick(30)
    expect(playing()).toBe(false)
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)

    await pressPlay()
    expect(importRemoteUrl).toHaveBeenCalledTimes(2)
    expect(card()).toBe(i18n.t('generationCommon.observability.progress.finalizing'))
    await reply(saved)
    expect(host.querySelector('.workbench-preview-player__video')!.getAttribute('src')).toBe(local)
    expect(playing()).toBe(true)
  })

  it('还没存好就播到它，或者人又点了播放：都停在原处等，不让配乐先跑；存好接着播', async () => {
    mountPlaying(makeTimeline({ video: [makeVideoClip({ endFrame: 30 }), makeVideoClip({ id: 'web', sourceNodeId: 'node-v2', url: web, startFrame: 30, endFrame: 90 })] }))
    await fail(host.querySelectorAll('video')[1])
    expect(playing()).toBe(true)
    tick(30)
    expect(playing()).toBe(false)
    expect(card()).toBe(i18n.t('generationCommon.observability.progress.finalizing'))
    await pressPlay()
    expect(playing()).toBe(false)
    await reply(saved)
    expect(playing()).toBe(true)
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)
  })

  it('失效的点过播放，之后换上能放的：画面换好，不自己播起来', async () => {
    useWorkbenchStore.setState({ timeline: makeTimeline({ video: [makeVideoClip({ url: web })] }), timelinePlaying: true })
    mountStage(<LiveStage />)
    await fail(host.querySelector('video')!)
    await reply(refused('link-expired'))
    await pressPlay()
    await act(async () => useWorkbenchStore.setState({ timeline: makeTimeline({ video: [makeVideoClip({ url: local })] }) }))
    expect(host.querySelector('video')!.getAttribute('src')).toBe(local)
    expect(card()).toBeNull()
    expect(playing()).toBe(false)
  })
})
