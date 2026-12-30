// @vitest-environment jsdom
// 手里按着东西的时候：到边自己滚、裁到素材头变红、空处拉框、⌥ 把副本放到别的行、从素材格拿一份进来。
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '../../design/tooltip'
import i18n from '../../i18n'
import { startAssetLibraryDrag, type AssetLibraryDragPayload } from '../assets/assetLibraryDrag'
import { createTimelineHistory } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import { loadTimeline } from './kernel/timelineSavedForm'
import { edgeSpeed, followEdges } from './timelineEdgeScroll'
import TimelinePanel from './TimelinePanel'
import { signedTimecode, timelineTimecodePrecise } from './timelineTimecode'
import type { TimelineClip } from './timelineTypes'

// 拖放签发的是此刻打开的项目（替身）；图片的宽高读不出来不碍事。
vi.mock('../project/projectCanvasReadSurface', () => {
  const project = { binding: { projectId: 'project-a', immutableProjectUuid: 'uuid-a', projectGeneration: 1 }, signal: new AbortController().signal, assertCurrent: () => undefined }
  return { withProjectAction: (run: (issued: typeof project) => unknown) => run(project), isProjectExecutionContextCurrent: () => true }
})
vi.mock('../../media/videoDurationProbe', () => ({ readVideoMetadata: vi.fn(async () => null), readImageAspectRatio: vi.fn(async () => 1) }))

const ROW = { top: 40, height: 50 }
let root: Root
let host: HTMLElement
const store = () => useWorkbenchStore.getState()
const spans = () => store().timeline.tracks.map((track) => track.clips.map((clip) => [clip.id, clip.startFrame, clip.endFrame]))
const clip = (id: string, startFrame: number, endFrame: number, more: Partial<TimelineClip> = {}): TimelineClip =>
  ({ id, type: 'video', sourceNodeId: `node-${id}`, label: id, url: `nomi-local://${id}`, startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0, ...more })
const fire = (target: EventTarget, type: string, clientX: number, clientY: number, init: MouseEventInit = {}) => {
  const event = Object.defineProperty(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY, ...init }), 'pointerId', { value: 1 })
  act(() => { target.dispatchEvent(event) })
}
/** 两镜各带一条字幕。 */
const captioned = () => useWorkbenchStore.setState({ timeline: loadTimeline({ ...store().timeline, textClips: [{ id: 'one', text: '一', startFrame: 5, endFrame: 20 }, { id: 'two', text: '二', startFrame: 70, endFrame: 90 }] }).timeline })
const at = (selector: string) => host.querySelector<HTMLElement>(selector)!

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, PointerEvent: MouseEvent })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  // 摆位按样式里写的算：片段看 left / width，一行 50 高，从上往下数。
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const row = this.closest('[data-testid="timeline-track"]'), body = this.closest<HTMLElement>('[data-clip-id]')
    const index = row ? [...host.querySelectorAll('[data-testid="timeline-track"]')].indexOf(row) : -1
    const left = body ? parseFloat(body.style.left) : 0, width = body ? parseFloat(body.style.width) : 1000
    const top = index < 0 ? 0 : ROW.top + index * ROW.height, height = index < 0 ? 400 : ROW.height
    return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => null }
  })
  useWorkbenchStore.setState({
    timeline: loadTimeline({ fps: 30, scale: 1, tracks: [
      { id: 'videoTrack', type: 'video', clips: [clip('a', 0, 60, { frameCount: 80 }), clip('b', 60, 120)] },
      { id: 'videoTrack-2', type: 'video', clips: [clip('over', 30, 50)] },
    ] }).timeline,
    timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [], timelinePlayheadFrame: 0, timelineSnapEnabled: false, timelineTrimFrame: null, timelineLanding: null,
  })
  document.body.innerHTML = '<div data-workspace-input-active="true"></div>'
  host = document.body.firstElementChild as HTMLElement
  root = createRoot(host)
  act(() => root.render(<MantineProvider env="test"><TooltipProvider><TimelinePanel regionLabel="Timeline" showTextTrack /></TooltipProvider></MantineProvider>))
  store().setTimelineZoom(1)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('裁边', () => {
  const tag = () => host.querySelector<HTMLElement>('.workbench-timeline-clip__trim-tag')
  it('往外拉，素材还有就跟着长、大画面看裁到的那一帧；到头了变红，松手都收走', () => {
    fire(at('[data-clip-id="over"] .workbench-timeline-clip__handle--right'), 'pointerdown', 50, 60)
    fire(window, 'pointermove', 40, 60)
    expect([store().timelineTrimFrame, tag()?.dataset.sourceSpent]).toEqual([39, 'false'])
    // 素材一共 20 帧：拉过头也只到 50，写明到素材结尾了。
    fire(window, 'pointermove', 90, 60)
    expect([store().timelineTrimFrame, tag()?.dataset.sourceSpent]).toEqual([49, 'true'])
    fire(window, 'pointerup', 90, 60)
    expect([store().timelineTrimFrame, tag()]).toEqual([null, null])
  })
})

describe('空处按下', () => {
  const lane = () => at('[data-track-id="videoTrack"] .workbench-timeline-track__clips')
  const box = () => host.querySelector('.workbench-timeline__marquee')

  it('点一下：播放头过去，选中清掉', () => {
    act(() => store().setTimelineSelection(['a']))
    fire(lane(), 'pointerdown', 100, 120)
    fire(window, 'pointerup', 101, 120)
    expect([store().timelinePlayheadFrame, store().selectedTimelineClipIds]).toEqual([100, []])
  })

  it('拉开：碰到的都选上，跨行也行，播放头不动；⇧ 接着加；Esc 回到按下之前', () => {
    fire(lane(), 'pointerdown', 140, 130)
    fire(window, 'pointermove', 45, 60)
    expect(box()).not.toBeNull()
    expect([...store().selectedTimelineClipIds].sort()).toEqual(['a', 'b', 'over'])
    fire(window, 'pointermove', 70, 100)
    expect(store().selectedTimelineClipIds).toEqual(['b'])
    fire(window, 'pointerup', 70, 100)
    expect([box(), store().timelinePlayheadFrame]).toEqual([null, 0])

    fire(lane(), 'pointerdown', 20, 60, { shiftKey: true })
    fire(window, 'pointermove', 40, 80, { shiftKey: true })
    expect(store().selectedTimelineClipIds).toEqual(['b', 'over'])
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(store().selectedTimelineClipIds).toEqual(['b'])
  })
})

describe('⌥ 拖', () => {
  it('副本去指针所在的那一行，拖出头就新开一行；原来那段不动；撤销一次全没', () => {
    const before = spans()
    fire(at('[data-clip-id="b"]'), 'pointerdown', 70, 110)
    fire(window, 'pointermove', 80, 65, { altKey: true })
    expect(spans().filter((row) => row.length > 0)).toEqual([[['a', 0, 60], ['b', 60, 120]], [['over', 30, 50], ['b-copy', 70, 130]]])
    fire(window, 'pointermove', 80, 5, { altKey: true })
    expect(spans().filter((row) => row.length > 0)).toEqual([[['a', 0, 60], ['b', 60, 120]], [['over', 30, 50]], [['b-copy', 70, 130]]])
    // 第几秒、挪了多少写在新开的那一条上：手里那一段会有半截伸到面板外面，字跟着它会被切掉。
    const said = [i18n.t('timelineEditor.track.newRowOver'), i18n.t('timelineEditor.track.copyAt', { timecode: timelineTimecodePrecise(70, 30) }), signedTimecode(10, 30)]
    expect(host.querySelector('[data-timeline-new-row="lit"]')?.textContent?.replaceAll('\u3000', '')).toBe(said.join(''))
    expect(host.querySelector('[data-timeline-track-feedback]')).toBeNull()
    fire(window, 'pointerup', 80, 5, { altKey: true })
    act(() => store().undoTimeline())
    expect(spans()).toEqual(before)
  })
})

describe('选中几段一起往上拖', () => {
  it('新开的那一条上写的字幕条数，是这几段的都算上', () => {
    act(() => {
      captioned()
      store().setTimelineSelection(['a', 'b'])
    })
    fire(at('[data-clip-id="b"]'), 'pointerdown', 70, 110)
    fire(window, 'pointermove', 80, 5)
    expect(host.querySelector('[data-timeline-new-row="lit"]')?.textContent).toContain(i18n.t('timelineEditor.track.withCaptions', { count: 2 }))
  })
})

describe('从素材格拿一份进来', () => {
  const still: AssetLibraryDragPayload = { kind: 'image', name: 'still.png', renderUrl: 'nomi-local://asset/project-a/assets/still.png', origin: { source: 'project', projectId: 'project-a', relativePath: 'assets/still.png' } }
  const lit = () => host.querySelector<HTMLElement>('[data-timeline-new-row="lit"]')
  function carry(type: string, clientX: number, clientY: number, payload = still) {
    const data = new Map<string, string>()
    startAssetLibraryDrag({ setData: (key: string, value: string) => data.set(key, value) } as unknown as DataTransfer, [payload])
    const event = Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY }), { dataTransfer: { types: [...data.keys()], getData: (key: string) => data.get(key) ?? '' } })
    act(() => { at('.workbench-timeline__tracks').dispatchEvent(event) })
    return event.defaultPrevented
  }

  it('拿到最上面：亮出「盖在上面一行」；松手落下的就是亮着的那一处；拿走什么都不留', async () => {
    const before = spans()
    expect(carry('dragover', 300, 5)).toBe(true)
    expect(lit()?.textContent).toBe(`${i18n.t('timelineEditor.track.newRowOver')}${i18n.t('timelineEditor.track.placeAt', { timecode: timelineTimecodePrecise(300, 30) })}`)
    expect(spans()).toEqual(before)
    carry('dragleave', 300, 5)
    expect([lit(), store().timelineLanding]).toEqual([null, null])

    carry('dragover', 300, 5)
    carry('drop', 300, 5)
    // 松了手、文件还没读完：亮着的还亮着。
    expect(lit()).not.toBeNull()
    await vi.waitFor(() => expect(store().timelineLanding).toBeNull())
    expect(spans().filter((row) => row.length > 0)).toEqual([...before.filter((row) => row.length > 0), [[expect.any(String), 300, 390]]])
    act(() => store().undoTimeline())
    expect(spans()).toEqual(before)
  })

  it('拿到主行中间：插进次序里，后面的让开；三维模型时间轴不接', () => {
    act(captioned)
    carry('dragover', 60, 110)
    expect(host.querySelector('[data-timeline-new-row]')).toBeNull()
    expect(at('[data-track-id="videoTrack"] [data-drop-valid="true"] [data-timeline-outline="landing"]').style.left).toBe('60px')
    // 后面那一镜的字幕也跟着让开：按住时画在哪，松手就在哪。
    expect(at('[data-text-clip-id="two"]').style.left).toBe('160px')
    carry('dragleave', 60, 110)
    expect(carry('dragover', 60, 110, { ...still, kind: 'model3d' })).toBe(false)
  })

  it('左边裁短并合拢时，吸附线按实际裁掉的帧数判断', () => {
    act(() => useWorkbenchStore.setState({
      timelineSnapEnabled: true, timelinePlayheadFrame: 80,
    }))
    fire(at('[data-clip-id="b"] .workbench-timeline-clip__handle--left'), 'pointerdown', 200, 120)
    fire(window, 'pointermove', 218, 120)
    expect(store().timelineSnapGuide?.frame).toBe(80)
    expect(store().timelineTrimFrame).toBe(60)
    expect(store().timeline.tracks.flatMap((track) => track.clips)
      .find((item) => item.id === 'b')).toMatchObject({ startFrame: 60, endFrame: 100 })
    fire(window, 'pointerup', 218, 120)
    expect(store().timelineSnapGuide).toBeNull()
  })

  describe('文字轨吸附', () => {
    const text = (id: string) => at(`[data-text-clip-id="${id}"]`)
    const item = (id: string) => store().timeline.textClips.find((clip) => clip.id === id)!
    const edge = (id: string, side: 'left' | 'right') =>
      text(id).querySelectorAll('[role="separator"]')[side === 'left' ? 0 : 1]!

    beforeEach(() => {
      act(() => {
        captioned()
        useWorkbenchStore.setState({ timelineSnapEnabled: true, timelineSnapGuide: null })
      })
    })

    it('拖整条时尾部吸到画面开头，松手清掉辅助线', () => {
      fire(text('one'), 'pointerdown', 200, 20)
      fire(window, 'pointermove', 208, 20)
      expect(item('one')).toMatchObject({ startFrame: 15, endFrame: 30 })
      expect(store().timelineSnapGuide?.frame).toBe(30)
      fire(window, 'pointerup', 208, 20)
      expect(store().timelineSnapGuide).toBeNull()
    })

    it('左边吸到镜头交界，另一头不动', () => {
      fire(edge('two', 'left'), 'pointerdown', 200, 20)
      fire(window, 'pointermove', 193, 20)
      expect(item('two')).toMatchObject({ startFrame: 60, endFrame: 90 })
      expect(store().timelineSnapGuide?.frame).toBe(60)
      expect(store().timelineTrimFrame).toBe(60)
      fire(window, 'pointerup', 193, 20)
      expect(store().timelineTrimFrame).toBeNull()
      expect(store().timelineSnapGuide).toBeNull()
    })

    it('右边吸到下一句，同层邻居挡住更远目标时不亮假线', () => {
      fire(edge('one', 'right'), 'pointerdown', 200, 20)
      fire(window, 'pointermove', 247, 20)
      expect(item('one').endFrame).toBe(70)
      expect(store().timelineSnapGuide?.frame).toBe(70)
      expect(store().timelineTrimFrame).toBe(69)

      fire(window, 'pointermove', 268, 20)
      expect(item('one').endFrame).toBe(70)
      expect(item('two').startFrame).toBe(70)
      expect(store().timelineSnapGuide).toBeNull()
      fire(window, 'pointerup', 268, 20)
    })

    it('关闭磁铁时自由拖动，临时键反转后吸附，Esc 恢复', () => {
      act(() => useWorkbenchStore.setState({ timelineSnapEnabled: false }))
      fire(text('one'), 'pointerdown', 200, 20)
      fire(window, 'pointermove', 208, 20)
      expect(item('one')).toMatchObject({ startFrame: 13, endFrame: 28 })
      expect(store().timelineSnapGuide).toBeNull()

      fire(window, 'pointermove', 208, 20, { ctrlKey: true, metaKey: true })
      expect(item('one')).toMatchObject({ startFrame: 15, endFrame: 30 })
      expect(store().timelineSnapGuide?.frame).toBe(30)
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      })
      expect(item('one')).toMatchObject({ startFrame: 5, endFrame: 20 })
      expect(store().timelineSnapGuide).toBeNull()
      expect(store().timelineTrimFrame).toBeNull()
    })

    it('标题整条拖动时也能用尾部吸到画面末尾', () => {
      act(() => {
        useWorkbenchStore.setState({
          timeline: loadTimeline({
            ...store().timeline,
            textClips: [{ id: 'title', text: '标题', style: 'title', startFrame: 70, endFrame: 90 }],
          }).timeline,
        })
      })
      fire(text('title'), 'pointerdown', 200, 20)
      fire(window, 'pointermove', 227, 20)
      expect(item('title')).toMatchObject({ startFrame: 100, endFrame: 120 })
      expect(store().timelineSnapGuide?.frame).toBe(120)
      fire(window, 'pointerup', 227, 20)
      expect(store().timelineSnapGuide).toBeNull()
    })
  })
})

describe('到边自己滚', () => {
  it('越近越快，贴着边和拖出边一样快；窄的时候中间留着不滚', () => {
    const right = [850, 900, 950, 1000, 1200].map((x) => edgeSpeed(x, 0, 1000, 100))
    expect(right).toEqual([0, 0, 450, 900, 900])
    expect(edgeSpeed(50, 0, 1000, 100)).toBe(-450)
    expect(edgeSpeed(60, 0, 120, 100)).toBe(0)
  })

  it('滚过去的那一截算进走了多远；按下时就在边上、往回拖的不滚', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => frames.push(next))
    vi.stubGlobal('cancelAnimationFrame', () => { frames.length = 0 })
    const scroller = document.createElement('div')
    Object.defineProperty(scroller, 'clientWidth', { value: 1000 })
    const scrolled = vi.fn()
    const tick = (times: number) => { for (let i = 0; i < times; i += 1) frames.shift()?.(1000 + i * 20) }
    const edges = followEdges(scroller, { clientX: 500, clientY: 0 }, scrolled)
    edges.move({ clientX: 1000, clientY: 0 })
    tick(4)
    scroller.dispatchEvent(new Event('scroll'))
    expect([scroller.scrollLeft, edges.travelled().x, scrolled.mock.calls.length]).toEqual([69, 569, 1])
    edges.move({ clientX: 500, clientY: 0 })
    tick(2)
    expect(scroller.scrollLeft).toBeLessThanOrEqual(87)
    edges.stop()

    scroller.scrollLeft = 0
    const inward = followEdges(scroller, { clientX: 990, clientY: 0 }, scrolled)
    inward.move({ clientX: 940, clientY: 0 })
    tick(3)
    expect(scroller.scrollLeft).toBe(0)
    inward.stop()
  })
})
