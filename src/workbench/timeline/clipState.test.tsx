// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { SWRConfig } from 'swr'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { PlayheadNotice } from '../preview/PlayheadNotice'
import { useWorkbenchStore } from '../workbenchStore'
import { clipStateKind } from './clipState'
import { loadTimeline } from './kernel/timelineSavedForm'
import { isTimelineBlank } from './timelineMath'
import { useWatchTimelineFiles } from './timelineFiles'
import type { TimelineClip, TimelineState } from './timelineTypes'
import { useClipState, useFirstWrongClip } from './useClipState'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const file = (name: string) => `nomi-local://asset/p/${name}.mp4`
const clip = (id: string, startFrame: number, url = file(id)) => ({
  id, type: 'video', sourceNodeId: `node-${id}`, label: id, url, startFrame, endFrame: startFrame + 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0,
}) as TimelineClip
const node = (id: string, rest: Partial<GenerationCanvasNode> = {}) => ({
  id: `node-${id}`, kind: 'video', title: id, position: { x: 0, y: 0 }, status: 'success', result: { id: 'r', type: 'video', url: file(id), createdAt: 1 }, ...rest,
}) as GenerationCanvasNode
const timeline = (clips: TimelineClip[], rest: Partial<TimelineState> = {}) => loadTimeline({
  version: 1, fps: 30, scale: 1, playheadFrame: 0, textClips: [], transitions: [], ...rest,
  tracks: [{ id: 'video', type: 'video', label: '', clips }, ...(rest.tracks ?? [])],
}).timeline

/** 主进程那一问：现在哪几个地址的文件没了。 */
let gone: string[] = []
const missingFiles = vi.fn(async ({ urls }: { urls: string[] }) => urls.filter((url) => gone.includes(url)))
let root: Root
let host: HTMLElement
let seen: ReturnType<typeof useClipState>[] = []
let first: TimelineClip | undefined

function Probe(): null {
  useWatchTimelineFiles()
  const clips = useWorkbenchStore((state) => state.timeline.tracks.find((track) => track.id === 'videoTrack')!.clips)
  seen = [useClipState(clips[0]), useClipState(clips[1])]
  first = useFirstWrongClip(clips)
  return null
}
const show = async (nodes: GenerationCanvasNode[], clips: TimelineClip[]) => {
  useGenerationCanvasStore.setState({ nodes })
  useWorkbenchStore.setState({ timeline: timeline(clips) })
  await act(async () => root.render(<SWRConfig value={{ provider: () => new Map() }}><Probe /></SWRConfig>))
}
const comeBack = async () => {
  await act(async () => { await vi.advanceTimersByTimeAsync(1_500) })
  await act(async () => { window.dispatchEvent(new Event('focus')); await vi.advanceTimersByTimeAsync(50) })
}

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.useFakeTimers()
  gone = []
  missingFiles.mockClear()
  Object.assign(window, { nomiDesktop: { assets: { missingFiles } } })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
  useWorkbenchStore.setState(useWorkbenchStore.getInitialState())
  useGenerationCanvasStore.setState(useGenerationCanvasStore.getInitialState())
})

describe('几件事同时发生时先说哪件', () => {
  const url = file('a')
  it.each([
    ['running', false, url, [url], 'generating'],
    ['queued', false, '', [], 'generating'],
    ['error', true, url, [], 'generating'],
    ['error', false, url, [url], 'lost'],
    ['error', false, url, [], 'failed'],
    ['success', false, url, [url], 'lost'],
    ['success', false, url, [], 'ready'],
    ['idle', false, '', [], 'absent'],
  ] as const)('%s 排队 %s 地址 %s 丢 %s → %s', (status, queued, at, lost, kind) => {
    expect(clipStateKind({ status }, queued, at, new Set(lost))).toBe(kind)
  })
})

it.each([[46, '生成中 46%'], [undefined, null]])('正在生成，服务商报 %s：报了才有数，没报就不编', async (percent, detail) => {
  const progress = { updatedAt: 1, ...(percent === undefined ? {} : { report: { percent, updatedAt: 1 } }) } as GenerationCanvasNode['progress']
  await show([node('a', { status: 'running', progress })], [clip('a', 0)])
  expect(seen[0]).toMatchObject({ kind: 'generating', percent })
  if (detail) expect(seen[0]!.detail).toBe(detail)
  else expect(seen[0]!.detail).not.toMatch(/[%％]/)
})

describe('素材找不到', () => {
  const clips = [clip('a', 0), clip('b', 60)]
  const nodes = [node('a'), node('b')]

  it('文件没了：写出是哪一段、怎么恢复，画面不再拿那个地址；放回来、切回窗口就恢复', async () => {
    gone = [file('b')]
    await show(nodes, clips)
    expect(missingFiles).toHaveBeenCalledTimes(1)
    expect(missingFiles.mock.calls[0]![0].urls).toEqual([file('a'), file('b')])
    expect(seen[0]).toMatchObject({ kind: 'ready', url: file('a') })
    expect(seen[1]).toMatchObject({ kind: 'lost', wrong: true, title: '「b」 的素材找不到', url: '' })
    expect(first?.id).toBe('b')

    gone = []
    await comeBack()
    expect(seen[1]).toMatchObject({ kind: 'ready', wrong: false, url: file('b') })
    expect(first).toBeUndefined()
  })

  it('断着网切回来也照样问：文件在本机', async () => {
    await show(nodes, clips)
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    window.dispatchEvent(new Event('offline'))
    gone = [file('a')]
    await comeBack()
    expect(seen[0]!.kind).toBe('lost')
    window.dispatchEvent(new Event('online'))
  })

  it('网络地址从不拿去问，也不会变红', async () => {
    gone = ['https://cdn.example.com/x.mp4']
    await show([], [clip('x', 0, 'https://cdn.example.com/x.mp4'), clip('y', 60, 'https://cdn.example.com/y.mp4')])
    expect(missingFiles).not.toHaveBeenCalled()
    expect(seen.map((state) => state.kind)).toEqual(['ready', 'ready'])
  })

  it('拖动、播放、画布上挪节点、进度跳一格都不再问', async () => {
    await show(nodes, clips)
    await act(async () => {
      useWorkbenchStore.getState().setTimelinePlayhead(30)
      useWorkbenchStore.setState({ timeline: timeline([clip('a', 0), clip('b', 90)], { scale: 3 }) })
      useGenerationCanvasStore.setState({ nodes: [node('a', { position: { x: 40, y: 0 } }), node('b', { progress: { updatedAt: 9, report: { percent: 3, updatedAt: 9 } } as GenerationCanvasNode['progress'] })] })
      await vi.advanceTimersByTimeAsync(3_000)
    })
    expect(missingFiles).toHaveBeenCalledTimes(1)
  })
})

describe('预览里播放头处没有画面时说什么', () => {
  const said = async (clips: TimelineClip[], nodes: GenerationCanvasNode[], at: TimelineClip | null, compact = false) => {
    await show(nodes, clips)
    const blank = isTimelineBlank(useWorkbenchStore.getState().timeline)
    await act(async () => root.render(<PlayheadNotice clip={at} empty={blank} compact={compact} />))
    return host.innerText ?? host.textContent
  }
  const text = () => host.textContent ?? ''

  it.each([false, true])('有镜头没画面：和时间轴那一段同一句（小窗 %s）', async (compact) => {
    const empty = clip('c', 0, '')
    await said([empty], [node('c', { status: 'error', error: 'upstream says no', result: undefined })], empty, compact)
    expect(text()).toContain(i18n.t('timelineEditor.toolbar.failed', { clip: '「c」' }))
    expect(text()).not.toContain(i18n.t('timelinePreview.gapHint'))
  })

  it.each([false, true])('真空隙写空隙；只剩配乐、一段都没有写平常的空状态（小窗 %s）', async (compact) => {
    await said([clip('a', 60)], [node('a')], null, compact)
    expect(text()).toContain(i18n.t('timelinePreview.gapHint'))
    await said([], [], null, compact)
    const emptyText = text()
    expect(emptyText).toContain(i18n.t('timelinePreview.emptyHint'))

    const music = { ...clip('m', 0), type: 'audio' as const }
    useWorkbenchStore.setState({ timeline: timeline([], { tracks: [{ id: 'audio', type: 'audio', label: '', clips: [music] }] as TimelineState['tracks'] }) })
    expect(isTimelineBlank(useWorkbenchStore.getState().timeline)).toBe(true)
    await act(async () => root.render(<PlayheadNotice clip={null} empty={isTimelineBlank(useWorkbenchStore.getState().timeline)} compact={compact} />))
    expect(text()).toBe(emptyText)
  })

  it('只有字幕不算空：那里是空隙', () => {
    const line = { id: 't', text: '有人吗', style: 'caption', startFrame: 0, endFrame: 30 }
    expect(isTimelineBlank(timeline([], { textClips: [line] as TimelineState['textClips'] }))).toBe(false)
  })
})
