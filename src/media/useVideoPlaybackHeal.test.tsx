// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { PROVIDER_MEDIA_BYTE_CAP } from '../../electron/shared/assets/providerMediaRetrievalBudget'
import type { AssetImportFailure } from '../../electron/shared/contracts/assetImportResult'
import { saveTimelineMedia } from '../workbench/export/timelineMedia'
import { resetRemoteMediaSavesForTests, saveRemoteMedia } from '../workbench/generationCanvas/runner/resultAssetLocalization'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../workbench/project/projectSessionTestHarness'
import { createDefaultTimeline } from '../workbench/timeline/kernel/timelineSavedForm'
import { useVideoPlaybackHeal, type VideoPlaybackHeal } from './useVideoPlaybackHeal'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const web = 'https://cdn.test/a.mp4'
const local = 'nomi-local://asset/p1/assets/generated/a.mp4'
const ok = (url = local) => ({ ok: true, asset: { id: 'a1', data: { url } } })
const refused = (reason: AssetImportFailure['reason']) => ({ ok: false, failure: { code: 'capability_execution_failed', reason } })
const because = (reason: string) => i18n.t(`runtime.export.media.${reason}` as never, { of: '', kind: i18n.t('runtime.modelCatalog.kind.video') } as never)

describe('网页视频播不了：能修好就当场播，修不好说真原因', () => {
  let project: ProjectSessionTestHarness
  let importRemoteUrl: ReturnType<typeof vi.fn>
  let ensurePlayable: ReturnType<typeof vi.fn>
  let pageFetch: ReturnType<typeof vi.fn>
  let onHealed: ReturnType<typeof vi.fn<(healedUrl: string, sourceUrl: string) => void>>
  let host: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  let heal: VideoPlaybackHeal

  function Player({ url, openedByHand, readOnly }: { url: string; openedByHand?: boolean; readOnly?: boolean }) {
    heal = useVideoPlaybackHeal({ rawUrl: url, openedByHand, readOnly, onHealed })
    return <><video src={heal.playbackUrl} onError={heal.onError} onLoadedMetadata={heal.onLoadedMetadata} /><p>{heal.healingText || heal.failureText}</p></>
  }
  const show = (url = web, more: { openedByHand?: boolean; key?: string } = {}) => act(() => root.render(<Player key={more.key} url={url} openedByHand={more.openedByHand} />))
  const video = () => host.querySelector('video')!
  const src = () => video().getAttribute('src')
  const said = () => host.querySelector('p')!.textContent
  /** 页面自己放不出来：跨域拦掉、链接死了，<video> 给的都是同一个 4。 */
  const cannotPlay = async (code = 4) => {
    Object.defineProperty(video(), 'error', { configurable: true, value: { code, message: '' } })
    await act(async () => { video().dispatchEvent(new Event('error')) })
  }
  /** 节点滚出画面再滚回来：组件整个卸掉重挂，页面再试一次还是放不出来。 */
  const scrollAwayAndBack = async (times: number) => {
    for (let time = 0; time < times; time += 1) {
      show(web, { key: `again-${time}` })
      await cannotPlay()
    }
  }

  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN')
    resetRemoteMediaSavesForTests()
    importRemoteUrl = vi.fn(async () => ok())
    ensurePlayable = vi.fn(async () => ({ data: { url: 'nomi-local://asset/p1/assets/a-h264.mp4' } }))
    // 页面里直接取网页链接：跨域必然失败，说明不了链接死没死。
    pageFetch = vi.fn(async () => { throw new TypeError('Failed to fetch') })
    onHealed = vi.fn()
    vi.stubGlobal('nomiDesktop', { assets: { importRemoteUrl, ensurePlayable } })
    vi.stubGlobal('fetch', pageFetch)
    project = createProjectSessionTestHarness()
    await project.open('p1')
    host = document.createElement('div')
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    project.dispose()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('页面里放不出来、主进程取得到：存好就换成本机那份，节点结果不归这里写', async () => {
    show()
    await cannotPlay()
    expect(src()).toBe(local)
    expect(said()).toBe('')
    expect(importRemoteUrl.mock.calls.map(([request]) => [request.projectId, request.url, request.expectedKind])).toEqual([['p1', web, 'video']])
    expect(onHealed).not.toHaveBeenCalled()
    expect(pageFetch).not.toHaveBeenCalled()
  })

  it('正在存的时候说正在存，不说在转码', async () => {
    let finish!: (value: unknown) => void
    importRemoteUrl.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    show()
    await cannotPlay()
    expect(said()).toBe(i18n.t('generationCommon.observability.progress.finalizing'))
    await act(async () => { finish(ok()) })
    expect(src()).toBe(local)
  })

  it.each(['link-expired', 'link-unreachable', 'over-hard-cap', 'no-disk-space', 'unsupported-kind', 'import-failed'] as const)('存不下来（%s）：播放和导出说的是同一个原因', async (reason) => {
    importRemoteUrl.mockResolvedValue(refused(reason))
    show()
    await cannotPlay()
    const others = (['link-expired', 'link-unreachable', 'over-hard-cap', 'no-disk-space', 'unsupported-kind', 'import-failed'] as const).filter((one) => one !== reason)
    const cause = i18n.t(`runtime.export.media.${reason}`, { of: '', kind: i18n.t('runtime.modelCatalog.kind.video'), limit: PROVIDER_MEDIA_BYTE_CAP / 1024 / 1024 })
    expect(said()).toContain(cause)
    for (const other of others) expect(said()).not.toContain(because(other))
    expect(heal.failureSettled).toBe(true)

    const base = createDefaultTimeline()
    const timeline = { ...base, tracks: base.tracks.map((track) => track.id !== 'videoTrack' ? track : { ...track, clips: [{ id: 'c', type: 'video' as const, sourceNodeId: 'n', label: '雨夜', url: web, startFrame: 0, endFrame: 30, frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0 }] }) }
    const exported = await saveTimelineMedia({ projectId: 'p1', timeline, generationNodes: [] }).catch((error: Error) => error.message)
    const named = i18n.t('runtime.export.media.of', { names: i18n.t('runtime.export.media.clip', { name: '雨夜', time: '0:00' }) })
    expect(exported).toContain(i18n.t(`runtime.export.media.${reason}`, { of: named, kind: i18n.t('runtime.modelCatalog.kind.video'), limit: PROVIDER_MEDIA_BYTE_CAP / 1024 / 1024 }))
  })

  it('主进程一直没有回音，到点算连不上，不说失效', async () => {
    vi.useFakeTimers()
    importRemoteUrl.mockImplementation(() => new Promise(() => undefined))
    show()
    await cannotPlay()
    await act(async () => { await vi.advanceTimersByTimeAsync(24 * 60 * 60_000) })
    expect(said()).toContain(because('link-unreachable'))
  })

  it('同一条地址只下一遍：几个面一起放、打开项目时正在下的，都并进同一次', async () => {
    let finish!: (value: unknown) => void
    importRemoteUrl.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    const opening = saveRemoteMedia({ projectId: 'p1', url: web, expectedKind: 'video', ownerNodeId: 'n1', linkOf: 'existing-reference' })
    act(() => root.render(<><Player key="canvas" url={web} /><Player key="dialog" url={web} openedByHand /></>))
    for (const one of host.querySelectorAll('video')) {
      Object.defineProperty(one, 'error', { configurable: true, value: { code: 4, message: '' } })
      await act(async () => { one.dispatchEvent(new Event('error')) })
    }
    await act(async () => { finish(ok()); await opening })
    expect([...host.querySelectorAll('video')].map((one) => one.getAttribute('src'))).toEqual([local, local])
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)
  })

  it('断网时不动手：等着、滚出去再滚回来，都不再下；人再播一次才真的再试', async () => {
    importRemoteUrl.mockResolvedValue(refused('link-unreachable'))
    show()
    await cannotPlay()
    await cannotPlay()
    vi.useFakeTimers()
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000) })
    vi.useRealTimers()
    await scrollAwayAndBack(4)
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)
    expect(said()).toContain(because('link-unreachable'))

    await act(async () => { heal.playAgain() })
    expect(importRemoteUrl).toHaveBeenCalledTimes(2)
    expect(said()).toContain(because('link-unreachable'))

    importRemoteUrl.mockResolvedValue(ok())
    await act(async () => { heal.playAgain() })
    expect(src()).toBe(local)
    expect(said()).toBe('')
  })

  it('打开项目时已经试过、连不上：画面里直接说原因，不再下一遍；人点开大图算又播了一次', async () => {
    importRemoteUrl.mockResolvedValue(refused('link-unreachable'))
    await saveRemoteMedia({ projectId: 'p1', url: web, expectedKind: 'video', ownerNodeId: 'n1', linkOf: 'existing-reference' }).catch(() => undefined)
    show()
    await cannotPlay()
    expect(said()).toContain(because('link-unreachable'))
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)
    show(web, { key: 'dialog', openedByHand: true })
    await cannotPlay()
    await cannotPlay()
    expect(importRemoteUrl).toHaveBeenCalledTimes(2)
  })

  it.each([['存好了', ok()], ['没存成', refused('link-expired')]])('等的时候换了素材：晚到的%s作废', async (_name, reply) => {
    let finish!: (value: unknown) => void
    importRemoteUrl.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    show()
    await cannotPlay()
    show('nomi-local://asset/p1/assets/new.mp4')
    await act(async () => { finish(reply) })
    expect(src()).toBe('nomi-local://asset/p1/assets/new.mp4')
    expect(said()).toBe('')
  })

  it.each([['存好了', ok()], ['没存成', refused('link-expired')]])('等的时候换了项目：晚到的%s作废', async (_name, reply) => {
    let finish!: (value: unknown) => void
    importRemoteUrl.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    show()
    await cannotPlay()
    await project.open('p2')
    await act(async () => { finish(reply) })
    expect(src()).toBe(web)
    expect(heal.failureText).toBe('')
  })

  it('存成的本机那份解不了码：接着转码；转不了说的是解码，不是链接', async () => {
    show()
    await cannotPlay()
    pageFetch.mockResolvedValue({ ok: true })
    await cannotPlay(3)
    expect(ensurePlayable).toHaveBeenCalledWith({ url: local })
    expect(src()).toBe('nomi-local://asset/p1/assets/a-h264.mp4')
    ensurePlayable.mockClear()
    await cannotPlay(3)
    expect(ensurePlayable).not.toHaveBeenCalled()
    expect(said()).toContain('解码')
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)
  })

  it('没有打开的项目：不存、不探，按播放器给的原因说，不怪网络', async () => {
    project.close()
    show()
    await cannotPlay()
    expect(importRemoteUrl).not.toHaveBeenCalled()
    expect(pageFetch).not.toHaveBeenCalled()
    expect(said()).not.toBe('')
    expect(said()).not.toContain(because('link-unreachable'))
    expect(said()).not.toContain(because('link-expired'))
  })

  it('本机素材照旧：探本机文件、转码、写回，不去存', async () => {
    pageFetch.mockResolvedValue({ ok: true })
    show(local)
    await cannotPlay()
    expect(onHealed).toHaveBeenCalledWith('nomi-local://asset/p1/assets/a-h264.mp4', local)
    expect(importRemoteUrl).not.toHaveBeenCalled()
  })

  it('reports decode failure without replacing or repairing the exported file', async () => {
    pageFetch.mockResolvedValue({ ok: true })
    const output = 'nomi-local://asset/p1/exports/final.mp4'
    act(() => root.render(<Player url={output} openedByHand readOnly />))
    await cannotPlay(3)
    expect(src()).toBe(output)
    expect(said()).toBeTruthy()
    expect(ensurePlayable).not.toHaveBeenCalled()
    expect(importRemoteUrl).not.toHaveBeenCalled()
    expect(onHealed).not.toHaveBeenCalled()
  })
})
