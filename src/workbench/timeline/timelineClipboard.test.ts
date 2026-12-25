// @vitest-environment jsdom
// ⌘C ⌘X ⌘V ⌘D 和 ⌥ 拖：复制的是选中的那几段，画面按次序插，字幕声音跟原来那一镜或落在播放头。每一下一步撤销。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { markNativeCanvasCopy, ownsNativeCanvasPaste, setClipboard } from '../generationCanvas/store/canvasClipboard'
import { createTimelineHistory } from '../history/historyMiddleware'
import * as surfaces from '../shortcutSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { workbenchStoreLifetime } from '../workbenchStoreLifetime'
import { timelineContentOf } from './kernel/timelineKernel'
import { createDefaultTimeline } from './kernel/timelineSavedForm'
import { registerTimelineClipboard } from './timelineShortcuts'
import type { TimelineClip } from './timelineTypes'

const store = () => useWorkbenchStore.getState()
const spans = () => Object.fromEntries([...store().timeline.tracks.flatMap((track) => track.clips), ...store().timeline.textClips]
  .map((item) => [item.id, [item.startFrame, item.endFrame]]))
const clip = (id: string, startFrame: number, endFrame: number, type: TimelineClip['type'] = 'video'): TimelineClip => ({
  id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0,
})
const caption = (id: string, startFrame: number, endFrame: number) => ({ id, text: id, style: 'caption' as const, startFrame, endFrame })
const at = (frame: number) => useWorkbenchStore.setState({ timelinePlayheadFrame: frame })

beforeEach(() => {
  const timeline = createDefaultTimeline()
  timeline.tracks.find((track) => track.type === 'visual' && track.id === 'videoTrack')!.clips = [clip('a', 0, 60), clip('b', 60, 120)]
  timeline.textClips = [caption('line', 10, 40)]
  useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [], timelinePlayheadFrame: 0, timelineClipboard: null })
})

/** 做一下，撤一次必须回到原样；返回做完时的位置。 */
function once(act: () => void) {
  const before = store().timeline
  act()
  const after = spans()
  store().undoTimeline()
  expect(timelineContentOf(store().timeline)).toEqual(timelineContentOf(before))
  return after
}

describe('复制、剪切、粘贴', () => {
  it('镜头和名下字幕一起选：字幕只贴一份，跟在新镜头里原来的位置；贴完选中新的', () => {
    store().copyTimelineClips(['a', 'line'])
    at(120)
    const after = once(() => {
      store().pasteTimelineClips()
      expect(store().selectedTimelineClipIds).toEqual(['a-copy', 'line-copy'])
    })
    expect(after).toEqual({ a: [0, 60], b: [60, 120], line: [10, 40], 'a-copy': [120, 180], 'line-copy': [130, 160] })
  })

  it('只选镜头：不自作主张带上字幕；播放头在镜头中间就插到最近的接缝，后面顺移', () => {
    store().copyTimelineClips(['b'])
    at(20)
    expect(once(() => store().pasteTimelineClips())).toEqual({ 'b-copy': [0, 60], a: [60, 120], b: [120, 180], line: [70, 100] })
  })

  it('单独复制的字幕落在播放头，被占就滑到最近的空位', () => {
    store().copyTimelineClips(['line'])
    at(80)
    expect(once(() => store().pasteTimelineClips())['line-copy']).toEqual([80, 110])
    at(20)
    expect(once(() => store().pasteTimelineClips())['line-copy']).toEqual([40, 70])
  })

  it('⌘X 和删除一样后面靠上来；剪掉以后照样贴得出来', () => {
    store().cutTimelineClips(['a', 'line'])
    expect(spans()).toEqual({ b: [0, 60] })
    at(60)
    store().pasteTimelineClips()
    expect(spans()).toEqual({ b: [0, 60], 'a-copy': [60, 120], 'line-copy': [70, 100] })
  })

  it('剪走了什么就能贴回什么：只选镜头剪，名下两条字幕、配音、贴图一起走；贴两次有两份', () => {
    const timeline = structuredClone(store().timeline)
    timeline.tracks.find((track) => track.id === 'imageTrack')!.clips = [clip('sticker', 10, 30, 'image')]
    timeline.tracks.find((track) => track.type === 'audio')!.clips = [clip('voice', 5, 45, 'audio')]
    timeline.textClips = [caption('one', 10, 25), caption('two', 30, 40)]
    useWorkbenchStore.setState({ timeline })
    const whole = spans()
    once(() => { store().cutTimelineClips(['a']); expect(spans()).toEqual({ b: [0, 60] }) })
    expect(spans()).toEqual(whole)
    store().cutTimelineClips(['a'])
    at(60)
    store().pasteTimelineClips()
    const pasted = { b: [0, 60], 'a-copy': [60, 120], 'sticker-copy': [70, 90], 'voice-copy': [65, 105], 'one-copy': [70, 85], 'two-copy': [90, 100] }
    expect(spans()).toEqual(pasted)
    at(120)
    store().pasteTimelineClips()
    expect(Object.keys(spans())).toHaveLength(Object.keys(pasted).length + 5)
  })

  it('只剪字幕，只带字幕', () => {
    store().cutTimelineClips(['line'])
    at(80)
    store().pasteTimelineClips()
    expect(spans()).toEqual({ a: [0, 60], b: [60, 120], 'line-copy': [80, 110] })
  })

  it('换项目：剪贴板跟着清掉，别的项目贴不出这个项目的片段', () => {
    store().copyTimelineClips(['a'])
    workbenchStoreLifetime.releaseProject?.()
    expect(store().timelineClipboard).toBeNull()
  })

  it('⌘D：选中的几段接在它们后面，一步撤销', () => {
    const after = once(() => store().duplicateTimelineClips(['a', 'line']))
    expect(after).toEqual({ a: [0, 60], 'a-copy': [60, 120], b: [120, 180], line: [10, 40], 'line-copy': [70, 100] })
  })

  it('⌘D 的字幕和声音只往原件后面排，前面更近的空当不去；⌘V 才取最近的空当', () => {
    const timeline = createDefaultTimeline()
    timeline.tracks.find((track) => track.type === 'audio')!.clips = [clip('song', 100, 130, 'audio'), clip('song2', 130, 200, 'audio')]
    timeline.textClips = [caption('line', 100, 130), caption('line2', 130, 200)]
    useWorkbenchStore.setState({ timeline })
    for (const id of ['line', 'song']) {
      expect(once(() => store().duplicateTimelineClips([id]))[`${id}-copy`]).toEqual([200, 230])
      store().copyTimelineClips([id])
      at(130)
      expect(once(() => store().pasteTimelineClips())[`${id}-copy`]).toEqual([70, 100])
    }
  })

  it('⌥ 拖：原来那段不动；松开 ⌥ 变回挪动；整个手势撤销一次', () => {
    const before = store().timeline
    const token = store().timelineHistory.capture(before)
    store().dragCopyTimelineClips(['a'], 200)
    expect(spans()).toMatchObject({ a: [0, 60], b: [60, 120], 'a-copy': [200, 260] })
    store().dragCopyTimelineClips(['a'], 210)
    expect(spans()['a-copy']).toEqual([210, 270])
    expect(Object.keys(spans())).toHaveLength(4)
    store().shiftTimelineClips(['a'], 210)
    expect(Object.keys(spans()).sort()).toEqual(['a', 'b', 'line'])
    expect(store().selectedTimelineClipIds).toEqual(['a'])
    store().dragCopyTimelineClips(['a'], 210)
    store().timelineHistory.finishGesture(token)
    store().undoTimeline()
    expect(timelineContentOf(store().timeline)).toEqual(timelineContentOf(before))
  })
})

describe('系统剪贴板里的记号和画布是同一种，谁后复制归谁', () => {
  let detach = () => {}
  const press = (element: Element) => element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
  let panel: HTMLElement
  const clipboard = () => {
    const values = new Map<string, string>()
    return { getData: (type: string) => values.get(type) ?? '', setData: (type: string, value: string) => { values.set(type, value) } }
  }
  const fire = (type: 'copy' | 'cut' | 'paste', data: ReturnType<typeof clipboard>) => {
    const event = new Event(type, { cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: data })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  beforeEach(() => {
    surfaces.installShortcutSurfaceTracker()
    panel = document.body.appendChild(document.createElement('section'))
    panel.dataset.workspaceInputActive = 'true'
    panel.dataset.shortcutSurface = 'timeline'
    detach = registerTimelineClipboard(() => panel)
    press(panel)
    useWorkbenchStore.setState({ selectedTimelineClipIds: ['a'] })
    at(120)
  })
  afterEach(() => {
    detach()
    panel.remove()
    surfaces.resetShortcutSurfaceForTest()
    setClipboard(null)
    vi.restoreAllMocks()
  })

  it('时间轴复制后 ⌘V 贴上；画布不认这个记号', () => {
    setClipboard({ nodes: [], edges: [] })
    const data = clipboard()
    markNativeCanvasCopy(clipboard())
    expect(fire('copy', data)).toBe(true)
    expect(ownsNativeCanvasPaste(data)).toBe(false)
    expect(fire('paste', data)).toBe(true)
    expect(spans()['a-copy']).toEqual([120, 180])
  })

  it('之后在画布复制过：时间轴 ⌘V 什么都不贴', () => {
    fire('copy', clipboard())
    const data = clipboard()
    markNativeCanvasCopy(data)
    const before = store().timeline
    expect(fire('paste', data)).toBe(false)
    expect(store().timeline).toBe(before)
  })

  it('点过别处仍能复制选中片段，但剪切和粘贴都不动片子', () => {
    press(document.body)
    const before = store().timeline
    const data = clipboard()
    expect(fire('copy', data)).toBe(true)
    expect(store().timelineClipboard).not.toBeNull()
    expect(fire('cut', clipboard())).toBe(false)
    expect(fire('paste', data)).toBe(false)
    expect(store().timeline).toBe(before)
    press(panel)
    expect(fire('paste', data)).toBe(true)
    expect(spans()['a-copy']).toEqual([120, 180])
  })

  it('框选着文字：复制剪切让给文字', () => {
    vi.spyOn(window, 'getSelection').mockReturnValue({ isCollapsed: false } as Selection)
    expect([fire('copy', clipboard()), fire('cut', clipboard())]).toEqual([false, false])
    expect(store().timelineClipboard).toBeNull()
  })
})
