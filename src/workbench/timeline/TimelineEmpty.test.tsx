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

// 一段都没有时，创作者看一眼就知道下一步点哪里：有出片的写清几个、一点就排；没有的说清缺什么、带去画布。

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const arrange = vi.fn()
const node = (number: number, rest: Partial<GenerationCanvasNode> = {}) => ({
  id: `node-${number}`, kind: 'video', title: '', position: { x: 0, y: 0 }, status: 'success',
  meta: { storyboardDesignId: 'design', shotId: `shot-${number}` }, result: { id: 'r', type: 'video', url: `nomi-local://${number}`, createdAt: 1 }, ...rest,
}) as GenerationCanvasNode
const notYet = (number: number) => node(number, { status: 'idle', result: undefined })
const design = (id: string) => ({ id, title: id, plan: { title: id, anchors: [], shots: [1, 2, 3].map((index) => ({ index, shotId: `shot-${index}` })) } }) as unknown as StoryboardDesign

let root: Root
let host: HTMLElement
const kind = () => host.querySelector<HTMLElement>('[data-timeline-empty]')!.dataset.timelineEmpty
const buttons = () => [...host.querySelectorAll('button')]
const show = (nodes: GenerationCanvasNode[], onCanvas = false) => {
  useGenerationCanvasStore.setState({ nodes, edges: [] })
  act(() => root.render(<MantineProvider><TimelineEmpty onCanvas={onCanvas} onArrange={arrange} /></MantineProvider>))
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

describe('有出片的镜头', () => {
  it('一颗按钮写清排几个，只数出了片的；点一下就排', () => {
    show([node(1), node(2), notYet(3)])
    expect(kind()).toBe('ready')
    expect(buttons().map((button) => button.textContent)).toEqual(['按顺序排好 2 个镜头'])
    act(() => buttons()[0].click())
    expect(arrange).toHaveBeenCalledTimes(1)
  })

  it('预览页说也能从左边拖；生成页左边没有素材栏，不说', () => {
    show([node(1)])
    expect(host.textContent).toContain(i18n.t('timelineEditor.empty.dragFromLeft'))
    show([node(1)], true)
    expect(host.textContent).not.toContain(i18n.t('timelineEditor.empty.dragFromLeft'))
  })
})

describe('一个出片的都没有', () => {
  it('说清还没有镜头，「去画布」真的带去生成页', () => {
    show([notYet(1)])
    expect(kind()).toBe('none')
    expect(host.textContent).toContain(i18n.t('timelineEditor.empty.title'))
    expect(host.textContent).toContain(i18n.t('timelineEditor.empty.dragOwn'))
    useWorkbenchStore.setState({ workspaceMode: 'preview' })
    expect(buttons().map((button) => button.textContent)).toEqual(['去画布'])
    act(() => buttons()[0].click())
    expect(useWorkbenchStore.getState().workspaceMode).toBe('generation')
    expect(arrange).not.toHaveBeenCalled()
  })

  it('已经在生成页，不再叫人去生成页', () => {
    show([notYet(1)], true)
    expect(buttons()).toEqual([])
    expect(host.textContent).toContain(i18n.t('timelineEditor.empty.title'))
  })

  it('有两份分镜又没选是哪份：说要先选，不说成没有镜头', () => {
    useWorkbenchStore.setState({ storyboardDesignsByDocumentId: { doc: [design('design'), design('other')] } })
    show([node(1), node(2, { meta: { storyboardDesignId: 'other', shotId: 'shot-2' } })])
    expect(kind()).toBe('none')
    expect(host.textContent).toContain(i18n.t('timelineEditor.storyboardScopeRequired'))
    expect(host.textContent).not.toContain(i18n.t('timelineEditor.empty.title'))
    expect(buttons()).toEqual([])
  })
})
