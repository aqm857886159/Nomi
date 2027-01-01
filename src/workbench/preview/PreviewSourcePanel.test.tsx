// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { loadTimeline } from '../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../workbenchStore'
import PreviewSourcePanel from './PreviewSourcePanel'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** 画布上出过片的几镜，每条原片 5 秒。 */
const shots = (count: number) => Array.from({ length: count }, (_, at) => ({
  id: `node-${at + 1}`, kind: 'video', title: `第 ${at + 1} 镜`, position: { x: at * 100, y: 0 },
  result: { id: `r${at + 1}`, type: 'video', url: `https://example.test/${at + 1}.mp4`, thumbnailUrl: `https://example.test/${at + 1}.jpg`, durationSeconds: 5 },
})) as unknown as GenerationCanvasNode[]
const clip = (id: string, node: string, startFrame: number, frames: number) => ({ id, type: 'video', sourceNodeId: node, label: id, startFrame, endFrame: startFrame + frames, frameCount: 150, offsetStartFrame: 0, offsetEndFrame: 150 - frames })
const LINES = [{ id: 'one', text: '外面没下雨', style: 'caption', startFrame: 60, endFrame: 90 }, { id: 'two', text: '走吧', style: 'caption', startFrame: 120, endFrame: 150 }]

let root: Root
async function open(count: number, clips: ReturnType<typeof clip>[] = []) {
  useGenerationCanvasStore.setState({ nodes: shots(count) })
  useWorkbenchStore.setState({ timeline: loadTimeline({ fps: 30, tracks: [{ id: 'videoTrack', type: 'video', clips }], textClips: LINES }).timeline, selectedTimelineClipIds: [], timelinePlayheadFrame: 0, previewSourceTab: 'shots' })
  await act(async () => root.render(<MantineProvider><PreviewSourcePanel onCollapse={() => {}} /></MantineProvider>))
}
const cards = () => [...document.querySelectorAll<HTMLElement>('[data-testid="preview-source-shot"]')]
const seconds = (value: string) => i18n.t('timelinePreview.seconds', { value })

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('片库', () => {
  it('点镜头只预览原片；关闭后焦点回到原卡，加入另用一颗按钮', async () => {
    await open(2, [clip('used', 'node-1', 0, 120)])
    const before = useWorkbenchStore.getState()
    const card = cards()[1]
    card.focus()
    await act(async () => card.click())
    const preview = document.querySelector('[data-asset-preview-dialog="true"]')
    expect(preview?.querySelector('video')?.src).toBe('https://example.test/2.mp4')
    expect(useWorkbenchStore.getState().timeline).toBe(before.timeline)
    expect(useWorkbenchStore.getState().selectedTimelineClipIds).toBe(before.selectedTimelineClipIds)
    await act(async () => preview!.querySelector('button')!.click())
    expect(document.activeElement).toBe(card)
    const addButton = card.parentElement?.querySelector<HTMLButtonElement>('button[data-add-to-timeline]')
    expect(addButton).toBeTruthy()
    // 平时不画「加入」字按钮；右上角 24px 浅圆「+」悬停或聚焦才显，右下角时长始终不动。
    expect(addButton!.textContent?.trim()).toBe('')
    expect(addButton!.className).toContain('size-6')
    expect(addButton!.className).toContain('rounded-full')
    expect(addButton!.className).toContain('bg-nomi-paper/90')
    expect(addButton!.className).toContain('[&>svg]:size-[13px]')
    expect(addButton!.className).toContain('opacity-0')
    expect(addButton!.className).toContain('group-hover/tile:opacity-100')
    expect(addButton!.className).toContain('group-focus-within/tile:opacity-100')
    expect(addButton!.className).toContain('top-[5px]')
    expect(addButton!.className).toContain('right-[5px]')
    expect(addButton!.getAttribute('aria-label')).toBe(i18n.t('timelineEditor.addNamed', { name: '第 2 镜' }))
    const duration = card.querySelector<HTMLElement>('[data-shot-duration]')
    expect(duration?.className).toContain('bottom-[5px]')
    expect(duration?.className).toContain('right-[5px]')
    expect(duration?.className).not.toContain('opacity-0')
    // 名字占满整行，不再给「加入」留右边空当。
    const titleSpan = card.querySelector<HTMLElement>('[data-media-caption="true"]')!
    expect(titleSpan.className).toContain('truncate')
    expect(titleSpan.className).not.toContain('pr-10')
  })

  it.each([1, 12, 40])('%i 镜全在，一镜一格', async (count) => {
    await open(count)
    expect(cards()).toHaveLength(count)
  })

  it('角标写这一镜在片子里用了多久：剪短的写剪短后的，用了两处的加起来；没用上的写原片多长', async () => {
    await open(3, [clip('a', 'node-1', 0, 120), clip('b', 'node-2', 120, 60), clip('c', 'node-2', 180, 45)])
    const [first, second, third] = cards().map((card) => card.textContent)
    expect(first).toContain(seconds('4.00'))
    expect(second).toContain(seconds('3.50'))
    expect(third).toContain(seconds('5.00'))
  })

  it('整个片库每格同宽同高：多数竖用 9:16、多数横或一样多用 16:9，画面全部居中整张放不裁不拉', async () => {
    const sized = (id: string, width: number, height: number, shotIndex?: number) => ({ ...shots(1)[0], id, categoryId: 'shots', shotIndex, meta: { videoWidth: width, videoHeight: height } }) as unknown as GenerationCanvasNode
    const cells = () => [...document.querySelectorAll<HTMLElement>('[data-shot-cell]')].map((group) => `${group.dataset.shotCell} ${group.childElementCount}`)
    await open(0)
    // 2 竖 + 1 横 → 整个片库多数竖，两排都统一 9:16。
    await act(async () => useGenerationCanvasStore.setState({ nodes: [sized('one', 480, 832, 1), sized('two', 720, 1280, 2), sized('sheet', 1200, 896)] }))
    expect(cells()).toEqual(['9:16 2', '9:16 1'])
    // 1 竖 + 1 横 → 一样多用 16:9，画面居中整张放不裁不拉，时长一直在右下角，「+」在右上角。
    await act(async () => useGenerationCanvasStore.setState({ nodes: [sized('one', 480, 832, 1), sized('two', 1280, 720, 2)] }))
    expect(cells()).toEqual(['16:9 2'])
    expect([...document.querySelectorAll('[data-shot-cell] img')].map((image) => image.className)).toEqual([expect.stringContaining('object-contain'), expect.stringContaining('object-contain')])
    for (const card of cards()) {
      const tile = card.parentElement as HTMLElement
      expect(tile.querySelector<HTMLElement>('[data-media-frame="true"]')?.style.aspectRatio).toBe('16 / 9')
      expect(tile.querySelector('button[data-add-to-timeline]')?.className).toContain('top-[5px]')
      expect(card.querySelector<HTMLElement>('[data-shot-duration]')?.className).not.toContain('opacity-0')
    }
  })

  it('多版镜头的「N 版」角标放在上沿、镜号右边，不和右下角时长抢底边', async () => {
    const takes = Array.from({ length: 12 }, (_, i) => ({
      id: `r-${i + 1}`, type: 'video', url: `https://example.test/take-${i + 1}.mp4`, thumbnailUrl: `https://example.test/take-${i + 1}.jpg`, durationSeconds: 5,
    }))
    const multiTake = {
      ...shots(1)[0],
      id: 'node-multi',
      categoryId: 'shots',
      shotIndex: 9,
      meta: { videoWidth: 720, videoHeight: 1280 },
      result: takes[0],
      history: takes,
    } as unknown as GenerationCanvasNode
    await open(0)
    await act(async () => useGenerationCanvasStore.setState({ nodes: [multiTake] }))
    const card = cards()[0]
    const topRow = card.querySelector<HTMLElement>('[data-media-top-row="true"]')
    const shotNum = topRow?.querySelector<HTMLElement>('[data-shot-number="true"]')
    const versions = topRow?.querySelector<HTMLElement>('[data-shot-versions="true"]')
    const duration = card.querySelector<HTMLElement>('[data-shot-duration]')
    expect(topRow?.className).toContain('top-[5px]')
    expect(topRow?.className).not.toContain('bottom-')
    expect(shotNum?.textContent).toBe('09')
    expect(versions?.textContent).toBe(i18n.t('previewSource.shots.versions', { count: 12 }))
    expect(versions?.className).toContain('whitespace-nowrap')
    expect(duration?.className).toContain('bottom-[5px]')
    expect(duration?.className).toContain('right-[5px]')
    expect(topRow?.contains(duration!)).toBe(false)
  })

  it('字幕那一页：点一句就跳过去并选中它', async () => {
    await open(1, [clip('a', 'node-1', 0, 150)])
    await act(async () => useWorkbenchStore.getState().setPreviewSourceTab('captions'))
    await act(async () => document.querySelector<HTMLElement>('[data-caption-line="two"]')!.click())
    expect(useWorkbenchStore.getState()).toMatchObject({ selectedTimelineClipIds: ['two'], timelinePlayheadFrame: 120 })
  })
})
