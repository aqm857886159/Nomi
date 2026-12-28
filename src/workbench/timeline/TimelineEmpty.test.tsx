// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import type { StoryboardDesign } from '../workbenchTypes'
import { loadTimeline } from './kernel/timelineSavedForm'
import { TimelineEmpty } from './TimelineEmpty'

// 图 30 剪辑第一次：有出片的镜头直接半透明排在标尺下面、最右给「按顺序排上」；一个都没有时只留安静的拖入提示，不再出「去画布」。

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const arrange = vi.fn()
const node = (number: number, rest: Partial<GenerationCanvasNode> = {}) => ({
  id: `node-${number}`, kind: 'video', title: '', position: { x: 0, y: 0 }, status: 'success',
  meta: { storyboardDesignId: 'design', shotId: `shot-${number}` },
  result: { id: 'r', type: 'video', url: `nomi-local://${number}`, thumbnailUrl: `nomi-local://${number}.jpg`, durationSeconds: 5, createdAt: 1 },
  ...rest,
}) as GenerationCanvasNode
const notYet = (number: number) => node(number, { status: 'idle', result: undefined })
const design = (id: string) => ({ id, title: id, plan: { title: id, anchors: [], shots: [1, 2, 3].map((index) => ({ index, shotId: `shot-${index}` })) } }) as unknown as StoryboardDesign

let root: Root
let host: HTMLElement
const kind = () => host.querySelector<HTMLElement>('[data-timeline-empty]')!.dataset.timelineEmpty
const buttons = () => [...host.querySelectorAll('button')]
const ghosts = () => [...host.querySelectorAll<HTMLElement>('[data-timeline-empty-ghost]')]
const show = (nodes: GenerationCanvasNode[], onCanvas = false, viewportWidth = 960) => {
  useGenerationCanvasStore.setState({ nodes, edges: [] })
  act(() => root.render(<MantineProvider><TimelineEmpty onCanvas={onCanvas} onArrange={arrange} viewportWidth={viewportWidth} /></MantineProvider>))
}

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  arrange.mockClear()
  useWorkbenchStore.setState({ timeline: loadTimeline(null).timeline, activeStoryboardId: null, storyboardDesignsByDocumentId: { doc: [design('design')] } })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('有出片的镜头（图 30 半透明待排）', () => {
  it('按出片镜号半透明排开，最右一颗「按顺序排上」，点一下就排', () => {
    show([node(1), node(2), notYet(3)])
    expect(kind()).toBe('ready')
    expect(ghosts().map((el) => el.dataset.timelineEmptyGhost)).toEqual(['node-1', 'node-2'])
    expect(buttons().map((button) => button.textContent)).toEqual([i18n.t('timelineEditor.empty.arrangeInOrder')])
    act(() => buttons()[0].click())
    expect(arrange).toHaveBeenCalledTimes(1)
  })

  it('预览页左下写拖入自己的视频或音乐；生成页紧贴画布时不写这句', () => {
    show([node(1)])
    expect(host.textContent).toContain(i18n.t('timelineEditor.empty.dragOwn'))
    show([node(1)], true)
    expect(host.textContent).not.toContain(i18n.t('timelineEditor.empty.dragOwn'))
  })

  it('待排镜头很多时按可见宽裁齐，不把轨道撑出屏幕', () => {
    const many = Array.from({ length: 12 }, (_, index) => node(index + 1))
    show(many, false, 360)
    expect(ghosts().length).toBeGreaterThan(0)
    expect(ghosts().length).toBeLessThan(12)
    expect(buttons().map((button) => button.textContent)).toEqual([i18n.t('timelineEditor.empty.arrangeInOrder')])
  })
})

describe('一个出片的都没有', () => {
  it('只留安静的一句拖入提示，不再出「去画布」按钮', () => {
    show([notYet(1)])
    expect(kind()).toBe('none')
    expect(host.textContent).toContain(i18n.t('timelineEditor.empty.dragOwn'))
    expect(buttons()).toEqual([])
    expect(arrange).not.toHaveBeenCalled()
  })

  it('有两份分镜又没选是哪份：说要先选分镜', () => {
    useWorkbenchStore.setState({ storyboardDesignsByDocumentId: { doc: [design('design'), design('other')] } })
    show([node(1), node(2, { meta: { storyboardDesignId: 'other', shotId: 'shot-2' } })])
    expect(kind()).toBe('none')
    expect(host.textContent).toContain(i18n.t('timelineEditor.storyboardScopeRequired'))
    expect(buttons()).toEqual([])
  })
})
