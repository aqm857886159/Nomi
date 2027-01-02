// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import tailwindConfig from '../../../tailwind.config'
import i18n from '../../i18n'
import { TooltipProvider } from '../../design/tooltip'
import PreviewInspector from '../preview/inspector/PreviewInspector'
import { useWorkbenchStore } from '../workbenchStore'
import { loadTimeline } from './kernel/timelineSavedForm'
import { withTimelineView } from './kernel/timelineKernel'
import { TimelineClipHead } from './TimelineClipLayers'
import { TimelineRuler } from './TimelineRuler'
import TimelineTextTrack from './TimelineTextTrack'
import TimelineTrack from './TimelineTrack'
import type { TimelineClip, TimelineTransition } from './timelineTypes'
import { resolveTimelineTransitionFeedback } from './timelineVisualFeedback'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

function readAddBaseLayers() {
  const layers: Record<string, Record<string, string>> = {}
  const noop = () => {}
  for (const entry of tailwindConfig.plugins ?? []) {
    const handler = typeof entry === 'function' ? entry : (entry as { handler?: unknown })?.handler
    if (typeof handler !== 'function') continue
    ;(handler as (api: Record<string, unknown>) => void)({
      addBase: (obj: Record<string, Record<string, string>>) => {
        for (const [selector, decls] of Object.entries(obj)) {
          layers[selector] = { ...(layers[selector] ?? {}), ...decls }
        }
      },
      addUtilities: noop,
      addComponents: noop,
      addVariant: noop,
      matchUtilities: noop,
      theme: () => undefined,
      config: () => undefined,
      e: (s: string) => s,
    })
  }
  return layers
}

let root: Root
let host: HTMLElement

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  Element.prototype.scrollIntoView = () => {}
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  useWorkbenchStore.setState(useWorkbenchStore.getInitialState())
})

describe('时间轴 427：点过头的四处改动', () => {
  it('1. 颜色压下来：画面行去绿、配乐与字幕压淡、选中片段头不反黑', () => {
    const layers = readAddBaseLayers()
    const light = layers[':root']
    const dark = layers[':root[data-mantine-color-scheme="dark"]']
    expect(light['--workbench-video-head']).toBe('color-mix(in srgb, var(--nomi-ink) 7%, var(--nomi-paper))')
    expect(light['--workbench-video-wave-bg']).toBe('color-mix(in srgb, var(--nomi-ink) 3%, var(--nomi-paper))')
    expect(light['--workbench-video-wave']).toBe('color-mix(in srgb, var(--nomi-ink) 50%, var(--nomi-paper))')
    expect(light['--workbench-audio-head']).toBe('color-mix(in srgb, var(--workbench-audio) 11%, var(--nomi-paper))')
    expect(light['--workbench-text-head']).toBe('color-mix(in srgb, var(--workbench-text) 15%, var(--nomi-paper))')
    expect(dark['--workbench-video-wave']).toBeUndefined()

    const clip: TimelineClip = {
      id: 'c1', type: 'video', sourceNodeId: 'n1', label: '外面没下雨',
      startFrame: 0, endFrame: 135, frameCount: 135, offsetStartFrame: 0, offsetEndFrame: 0,
    }
    act(() => root.render(
      <MantineProvider>
        <TimelineClipHead
          clip={clip}
          name={{ storyboard: '', shot: '镜 09', number: '09', title: '外面没下雨' }}
          duration="0:04.50"
          left={0}
          width={220}
          height={20}
          selected
          state={{ kind: 'ready', wrong: false, title: '', detail: '', url: '' }}
        />
      </MantineProvider>,
    ))
    const head = host.querySelector<HTMLElement>('[data-clip-layer="head"]')!
    expect(head.className).not.toContain('bg-nomi-ink')
    expect(head.className).toContain('bg-workbench-video-head')
  })

  it('2. 字幕条按真实时长，短句文字自然露出不截断，紧贴下一句时向左避让', () => {
    const { timeline } = loadTimeline({
      version: 1, fps: 30, playheadFrame: 0,
      tracks: [{ id: 'videoTrack', type: 'video', label: '', clips: [] }],
      textClips: [
        { id: 't1', text: '最便宜的', style: 'caption', startFrame: 100, endFrame: 120 },
        { id: 't2', text: '二十五', style: 'caption', startFrame: 120, endFrame: 140 },
      ],
    })
    act(() => useWorkbenchStore.setState({ timeline: withTimelineView(timeline, { scale: 1 }), selectedTimelineClipIds: [] }))
    act(() => root.render(
      <MantineProvider><TooltipProvider><TimelineTextTrack /></TooltipProvider></MantineProvider>,
    ))
    const bar1 = host.querySelector<HTMLElement>('[data-text-clip-id="t1"]')!
    const label1 = host.querySelector<HTMLElement>('[data-text-clip-label="t1"]')!
    const label2 = host.querySelector<HTMLElement>('[data-text-clip-label="t2"]')!
    expect(Number.parseFloat(bar1.style.width)).toBe(19)
    expect(label1).not.toBeNull()
    expect(label1.textContent).toBe('最便宜的')
    expect(label2.textContent).toBe('二十五')
    // t1 右边紧挨着 t2（bar2Left=120），文字应向左退让，不压住 t2。
    expect(Number.parseFloat(label1.style.left)).toBeLessThan(100)
  })

  it('3. 接缝在右边选：点空接缝零写入零撤销、选中邻片仍可点接缝、无浮层且无 ClipTransitionFields', async () => {
    const { timeline } = loadTimeline({
      version: 1, fps: 30, playheadFrame: 0, textClips: [], transitions: [] as TimelineTransition[],
      tracks: [{
        id: 'videoTrack', type: 'video', label: '',
        clips: [
          { id: 'a', type: 'video', sourceNodeId: 'n1', label: '最后一行空白', startFrame: 0, endFrame: 100, frameCount: 100, offsetStartFrame: 0, offsetEndFrame: 0 },
          { id: 'b', type: 'video', sourceNodeId: 'n2', label: '外面没下雨', startFrame: 100, endFrame: 200, frameCount: 100, offsetStartFrame: 0, offsetEndFrame: 0 },
        ],
      }],
    })
    act(() => useWorkbenchStore.setState({ timeline: withTimelineView(timeline, { scale: 2 }), selectedTimelineClipIds: ['a'] }))
    const redraw = () => {
      const state = useWorkbenchStore.getState()
      const track = state.timeline.tracks.find((item) => item.id === 'videoTrack')!
      act(() => root.render(
        <MantineProvider><TooltipProvider>
          <TimelineTrack track={track} role="main" layer={0} transitionFeedback={resolveTimelineTransitionFeedback(state.timeline.tracks, state.timeline.transitions)} onFeedback={() => {}} />
          <PreviewInspector />
        </TooltipProvider></MantineProvider>,
      ))
    }
    redraw()

    // 选中片段时不再出现旧 ClipTransitionFields
    expect(host.querySelector('[data-inspector-transition]')).toBeNull()

    // 选中邻片时接缝仍可点击（不加 pointer-events-none）
    const seam = host.querySelector<HTMLButtonElement>('[data-timeline-seam="add"]')!
    expect(seam.className).not.toContain('pointer-events-none')

    const stepsBefore = useWorkbenchStore.getState().timelineHistory.entries.pastStates.length
    act(() => seam.click())
    redraw()

    // 点空接缝：不弹 dialog、不写轴、不入撤销栈，右边出现接缝属性三张卡
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(useWorkbenchStore.getState().timeline.transitions ?? []).toEqual([])
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates.length).toBe(stepsBefore)
    expect(host.querySelector<HTMLElement>('[data-testid="preview-inspector-object"]')?.dataset.objectType).toBe('seam')

    const dissolveBtn = host.querySelector<HTMLButtonElement>('[data-seam-transition-option="dissolve"]')!
    const cutBtn = host.querySelector<HTMLButtonElement>('[data-seam-transition-option="cut"]')!
    const fadeBtn = host.querySelector<HTMLButtonElement>('[data-seam-transition-option="fade"]')!
    expect(cutBtn.textContent).toContain(i18n.t('timelineEditor.transition.types.cut'))
    expect(dissolveBtn.textContent).toContain(i18n.t('timelineEditor.transition.types.dissolve'))
    expect(fadeBtn.textContent).toContain(i18n.t('timelineEditor.transition.types.fade'))
    expect(i18n.t('timelineEditor.transition.types.cut')).toBe('直接切')
    expect(i18n.t('timelineEditor.transition.types.dissolve')).toBe('叠化')
    expect(i18n.t('timelineEditor.transition.types.fade')).toBe('闪黑')

    // 点叠化写入 1 步撤销；再点直接切移除转场（不再有重复的删除转场按钮）
    act(() => dissolveBtn.click())
    redraw()
    expect(useWorkbenchStore.getState().timeline.transitions).toHaveLength(1)
    expect(useWorkbenchStore.getState().timeline.transitions![0].type).toBe('dissolve')
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates.length).toBe(stepsBefore + 1)

    act(() => host.querySelector<HTMLButtonElement>('[data-seam-transition-option="cut"]')!.click())
    redraw()
    expect(useWorkbenchStore.getState().timeline.transitions ?? []).toEqual([])
  })

  it('4. 「+添加」在标尺左头带文字标签，菜单含画面、声音、字幕、标题卡', () => {
    const contentRef = { current: null }
    act(() => root.render(
      <MantineProvider><TooltipProvider>
        <TimelineRuler contentRef={contentRef} width={600} fps={30} scale={1} onBeginScrub={() => {}} onAdd={() => {}} />
      </TooltipProvider></MantineProvider>,
    ))
    const addBtn = host.querySelector<HTMLButtonElement>('[data-timeline-add]')!
    expect(addBtn.textContent).toContain(i18n.t('timelineEditor.add.title'))
    act(() => { addBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })) })
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((el) => el.dataset.menuItem)
    expect(items).toEqual(['add-picture', 'add-sound', 'add-text', 'add-title'])
  })
})
