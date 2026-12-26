// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { TooltipProvider } from '../../design/tooltip'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createTimelineHistory } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import type { StoryboardDesign } from '../workbenchTypes'
import { loadTimeline } from './kernel/timelineSavedForm'
import { beginPointerSession } from './timelineGesture'
import { TimelineToolbar } from './TimelineToolbar'
import type { TimelineClip } from './timelineTypes'

// 工具条照样图：没选中时分割能点、删除灰着、位置不动；中间那一格只说镜头的事；提示里写的键当时真能按。

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const run = vi.fn()
const regenerate = vi.fn()
const addMusic = vi.fn()
const clip = (id: string, startFrame: number, endFrame: number, rest: Partial<TimelineClip> = {}) => ({
  id, type: 'video', sourceNodeId: `node-${id}`, label: id, url: `nomi-local://${id}`, startFrame, endFrame,
  frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0, ...rest,
}) as TimelineClip
const node = (number: number, rest: Partial<GenerationCanvasNode> = {}) => ({
  id: `node-${number}`, kind: 'video', title: '', position: { x: 0, y: 0 }, status: 'success',
  meta: { storyboardDesignId: 'design', shotId: `shot-${number}` }, result: { id: 'r', type: 'video', url: `nomi-local://${number}`, createdAt: 1 }, ...rest,
}) as GenerationCanvasNode

let root: Root
let host: HTMLElement
const items = () => [...host.querySelectorAll<HTMLElement>('[data-toolbar-item]')].map((item) => item.dataset.toolbarItem)
const item = (name: string) => host.querySelector<HTMLButtonElement>(`[data-toolbar-item="${name}"]`)!
const press = (name: string) => act(() => item(name).click())
/** 停上去那句话：灰掉的按钮自己收不到指针，要停在外面那一层。 */
function hint(name: string): string {
  act(() => { item(name).parentElement!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })) })
  act(() => { vi.advanceTimersByTime(2000) })
  const said = document.querySelector('[role="tooltip"]')?.textContent ?? ''
  act(() => { item(name).parentElement!.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, pointerType: 'mouse' })) })
  act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  act(() => { vi.advanceTimersByTime(2000) })
  return said
}
const show = () => act(() => root.render(
  <MantineProvider><TooltipProvider>
    <TimelineToolbar run={run} viewportWidth={1200} onRegenerate={regenerate} onAddMusic={addMusic} onArrange={() => {}} onOpenShortcuts={() => {}} onCollapse={() => {}} />
  </TooltipProvider></MantineProvider>,
))
const select = (...ids: string[]) => act(() => useWorkbenchStore.setState({ selectedTimelineClipIds: ids }))

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  run.mockClear()
  regenerate.mockClear()
  addMusic.mockClear()
  const { timeline } = loadTimeline({
    fps: 30, scale: 2,
    tracks: [
      { id: 'videoTrack', type: 'video', clips: [clip('1', 0, 90), clip('2', 90, 180), clip('own', 180, 270, { sourceNodeId: 'asset:own', label: '我拍的' })] },
      { id: 'audioTrack', type: 'audio', clips: [clip('music', 0, 270, { type: 'audio', sourceNodeId: 'asset:music', label: '雨夜钢琴' })] },
    ],
    textClips: [{ id: 'line', style: 'caption', text: '有人吗', startFrame: 100, endFrame: 150 }],
  })
  useWorkbenchStore.setState({
    timeline, timelinePlayheadFrame: 120, timelinePlaying: false, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [],
    storyboardDesignsByDocumentId: { doc: [{ id: 'design', title: '夜班', plan: { title: '夜班', anchors: [], shots: [1, 2].map((index) => ({ index, shotId: `shot-${index}` })) } } as unknown as StoryboardDesign] },
  })
  useGenerationCanvasStore.setState({ nodes: [node(1), node(2)], edges: [] })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  show()
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('没选中任何一段', () => {
  it('从左到右就是样图那几颗，没有「重新生成」；分割能点，删除灰着并说为什么', () => {
    expect(items()).toEqual(['undo', 'redo', 'split', 'trim-left', 'trim-right', 'delete', 'snap', 'zoom-out', 'zoom-in', 'fit', 'more'])
    expect(item('split').disabled).toBe(false)
    expect(item('delete').disabled).toBe(true)
    expect(hint('delete')).toBe(i18n.t('timelineEditor.toolbar.selectFirst'))
    expect(hint('undo')).toBe(i18n.t('timelineEditor.toolbar.undoNone'))
  })

  it('「更多」里加得了配乐：生成页的素材栏不列音频，这一颗是那边唯一能点的入口', () => {
    act(() => { item('more').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })) })
    const entry = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((one) => one.textContent?.includes(i18n.t('timelineEditor.toolbar.addMusic')))!
    act(() => entry.click())
    expect(addMusic).toHaveBeenCalledOnce()
  })

  it('分割切的是播放头压着的那一镜，名字说出来；键盘上的 S 这时切不了，就不写这个键', () => {
    expect(hint('split')).toBe('分割镜 02')
    press('split')
    expect(run).toHaveBeenCalledWith({ type: 'split-primary' }, '2')
  })

  it('播放头停在一段的头一帧、或后面没有片子：分割灰着，说把播放头移进去', () => {
    const { timeline } = useWorkbenchStore.getState()
    const tracks = timeline.tracks.filter((track) => track.id === 'videoTrack')
    act(() => useWorkbenchStore.setState({ timeline: loadTimeline({ ...timeline, tracks }).timeline, timelinePlayheadFrame: 90 }))
    expect(item('split').disabled).toBe(true)
    expect(hint('split')).toBe(i18n.t('timelineEditor.toolbar.splitNone'))
  })

  it('拖着播放头掠过每一镜的头一帧：分割不跟着一灰一黑地闪，松手才按停下的地方算', () => {
    const at = (timelinePlayheadFrame: number) => act(() => useWorkbenchStore.setState({ timelinePlayheadFrame }))
    let session!: ReturnType<typeof beginPointerSession>
    act(() => { session = beginPointerSession({ event: { pointerId: 1, currentTarget: host } }) })
    const seen = [0, 45, 90, 30].map((frame) => { at(frame); return item('split').disabled })
    expect(seen).toEqual([false, false, false, false])
    at(0)
    act(() => session.cancel())
    expect(item('split').disabled).toBe(true)
  })
})

describe('选中一段', () => {
  it('镜头：中间出「重新生成镜 02」，点了就是它；删除说的是真会删掉的那一镜，字幕留着就不提字幕；分割写上 S', () => {
    select('2')
    expect(items()).toEqual(['undo', 'redo', 'split', 'trim-left', 'trim-right', 'delete', 'regenerate', 'snap', 'zoom-out', 'zoom-in', 'fit', 'more'])
    expect(item('regenerate').textContent).toBe('重新生成镜 02')
    press('regenerate')
    expect(regenerate).toHaveBeenCalledWith('2')
    expect(hint('delete')).toBe('删除镜 02（⌫）')
    expect(hint('split')).toBe('分割镜 02（S）')
  })

  it('自己导入的素材、配乐：没有东西可以重新生成，中间那一格空着', () => {
    for (const id of ['own', 'music']) {
      select(id)
      expect(items()).not.toContain('regenerate')
    }
    expect(hint('delete')).toBe('删除「雨夜钢琴」（⌫）')
  })

  it('这一镜正在生成：钮还在原地，点不了', () => {
    act(() => useGenerationCanvasStore.setState({ nodes: [node(1), node(2, { status: 'running' })] }))
    select('2')
    expect(item('regenerate').disabled).toBe(true)
  })

  it('选中的是字幕：删除说的是字幕', () => {
    act(() => useWorkbenchStore.setState({ selectedTimelineClipIds: ['line'] }))
    expect(hint('delete')).toBe('删除这条字幕（⌫）')
    press('delete')
    expect(run).toHaveBeenCalledWith({ type: 'remove-selection' })
  })
})

describe('有一镜没生成出来', () => {
  const fail = (rest: Partial<TimelineClip> = {}, made: Partial<GenerationCanvasNode> = {}) => act(() => {
    useGenerationCanvasStore.setState({ nodes: [node(1), node(2, { status: 'error', error: 'upstream says no', ...made })] })
    const timeline = useWorkbenchStore.getState().timeline
    const tracks = timeline.tracks.map((track) => ({
      ...track, clips: track.clips.map((entry) => (entry.id === '2' ? { ...entry, ...rest } : entry)),
    }))
    useWorkbenchStore.setState({ timeline: loadTimeline({ ...timeline, tracks }).timeline })
  })

  it('没选中也站出来说：哪一镜、为什么、先用着上一版，旁边就是「重新生成」', () => {
    fail()
    expect(item('failed').textContent).toContain(i18n.t('timelineEditor.toolbar.failed', { clip: '镜 02' }))
    expect(item('failed').textContent).toContain(i18n.t('timelineEditor.toolbar.keepsPrevious', { reason: 'upstream says no' }))
    // 左边刚说过是哪一镜，钮上不再写一遍；读屏听到的名字仍带镜号。
    expect(item('regenerate').textContent).toBe(i18n.t('generationCommon.composer.regenerate'))
    expect(item('regenerate').getAttribute('aria-label')).toBe('重新生成镜 02')
    press('regenerate')
    expect(regenerate).toHaveBeenCalledWith('2')
  })

  it('一版画面都没有，就不说「先用着上一版」', () => {
    fail({ url: undefined }, { result: undefined })
    expect(item('failed').textContent).toContain(i18n.t('timelineEditor.toolbar.failed', { clip: '' }))
    expect(item('failed').textContent).not.toContain(i18n.t('timelineEditor.toolbar.keepsPrevious', { reason: 'upstream says no' }))
  })

  it('选中了别的镜，中间说的是选中的那一镜', () => {
    fail()
    select('1')
    expect(items()).not.toContain('failed')
    expect(item('regenerate').textContent).toBe('重新生成镜 01')
  })
})
