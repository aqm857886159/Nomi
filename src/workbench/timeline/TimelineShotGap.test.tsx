// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { TooltipProvider } from '../../design/tooltip'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import type { StoryboardDesign } from '../workbenchTypes'
import { loadTimeline } from './kernel/timelineSavedForm'
import { TimelineShotGaps } from './TimelineShotGap'
import type { TimelineClip } from './timelineTypes'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
const generate = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../creation/storyboard/exec/storyboardGenerateShot', () => ({ generateStoryboardShot: generate }))

const GAP_FRAMES = 60
const clip = (number: number, startFrame: number) => ({
  id: `c-${number}`, type: 'video', sourceNodeId: `node-${number}`, label: '', url: `nomi-local://${number}`,
  startFrame, endFrame: startFrame + 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0,
}) as TimelineClip
const node = (number: number, rest: Partial<GenerationCanvasNode> = {}) => ({
  id: `node-${number}`, kind: 'video', title: '', position: { x: 0, y: 0 }, status: 'success',
  meta: { storyboardDesignId: 'design', shotId: `shot-${number}` }, result: { id: 'r', type: 'video', url: `nomi-local://${number}`, createdAt: 1 }, ...rest,
}) as GenerationCanvasNode

let root: Root
let host: HTMLElement
const gap = () => host.querySelector<HTMLElement>('[data-shot-gap]')!
/** 把空档画成多宽，再从屏幕上读：写了什么、有没有带边的钮、整个框是不是一颗钮。 */
async function draw(width: number, height = 84, nodes = [node(2), node(4)]) {
  const timeline = loadTimeline({
    version: 1, fps: 30, scale: (width + 1) / GAP_FRAMES, playheadFrame: 0, textClips: [], transitions: [],
    tracks: [{ id: 'video', type: 'video', label: '', clips: [clip(2, 0), clip(4, 60 + GAP_FRAMES)] }],
  }).timeline
  useWorkbenchStore.setState({ timeline })
  useGenerationCanvasStore.setState({ nodes })
  await act(async () => root.render(
    <MantineProvider><TooltipProvider><TimelineShotGaps track={timeline.tracks.find((track) => track.id === 'videoTrack')!} height={height} onFailure={() => {}} /></TooltipProvider></MantineProvider>,
  ))
  return { text: (gap().textContent ?? '').replaceAll('\u00a0', ' '), chip: gap().querySelector('button')?.textContent ?? '', whole: gap().tagName === 'BUTTON' }
}

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  generate.mockClear()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  useWorkbenchStore.setState({ storyboardDesignsByDocumentId: { doc: [{ id: 'design', title: '', plan: { title: '', anchors: [], shots: [2, 3, 4].map((index) => ({ index, shotId: `shot-${index}` })) } } as unknown as StoryboardDesign] } })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  useWorkbenchStore.setState(useWorkbenchStore.getInitialState())
  useGenerationCanvasStore.setState(useGenerationCanvasStore.getInitialState())
})

describe('缺镜的空档窄下去：先丢「还没有」，「生成」留到最后', () => {
  it.each([
    [160, '镜 03 还没有生成镜 03', '生成镜 03', false],
    [60, '镜 03 还没有生成', '生成', false],
    [46, '镜 03 还没有生成', '生成', false],
    [42, '镜 03生成', '', true],
    [40, '03', '', true],
    [26, '03', '', true],
    [10, '', '', true],
  ])('中文 %ipx', async (width, text, chip, whole) => {
    expect(await draw(width)).toEqual({ text, chip, whole })
  })

  it.each([
    [160, 'Shot 03 not readyGenerate Shot 03', 'Generate Shot 03', false],
    [90, 'Shot 03 not readyGenerate', 'Generate', false],
    [60, 'Shot 03Generate', '', true],
    [40, '03', '', true],
  ])('英文 %ipx', async (width, text, chip, whole) => {
    await i18n.changeLanguage('en')
    expect(await draw(width)).toEqual({ text, chip, whole })
  })

  it('矮的行（图片）左右排，也是先丢「还没有」', async () => {
    expect(await draw(160, 44)).toMatchObject({ text: '镜 03 还没有生成镜 03', chip: '生成镜 03' })
    expect(await draw(140, 44)).toMatchObject({ text: '镜 03 还没有生成', chip: '生成' })
    expect(await draw(92, 44)).toMatchObject({ text: '镜 03生成', chip: '生成' })
  })

  it('任何宽度都点得到「生成」：有钮点钮，没有钮点框', async () => {
    for (let width = 10; width <= 300; width += 10) {
      await draw(width)
      generate.mockClear()
      await act(async () => (gap().querySelector('button') ?? gap()).click())
      expect(generate, `${width}px`).toHaveBeenCalledTimes(1)
      expect(generate).toHaveBeenCalledWith(expect.objectContaining({ documentId: 'doc', designId: 'design', shotId: 'shot-3' }))
    }
  })

  it('正在生成的那一镜没有钮，点框也不会再生成一次', async () => {
    const running = node(3, { status: 'running', result: undefined, runs: [{ id: 'r', status: 'running', startedAt: 1, updatedAt: 1 }] as GenerationCanvasNode['runs'] })
    for (const width of [160, 60, 26]) {
      expect(await draw(width, 84, [node(2), running, node(4)])).toMatchObject({ chip: '', whole: false })
      await act(async () => gap().click())
    }
    expect(generate).not.toHaveBeenCalled()
  })
})
