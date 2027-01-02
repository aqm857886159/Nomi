// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import type { SendCost } from '../../generationCanvas/spend/useSendCost'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { createTimelineHistory } from '../../history/historyMiddleware'
import { executeTimelineWriteTarget } from '../../timeline/agent/timelineCapabilityTarget'
import { timelineRevision } from '../../timeline/kernel/timelineKernel'
import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../workbenchStore'
import PreviewInspector from './PreviewInspector'

const cost = vi.hoisted(() => ({ now: {} as SendCost, asked: [] as string[] }))
const regenerate = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('../../generationCanvas/spend/useSendCost', () => ({ useSendCost: (node: { id: string }) => { cost.asked.push(node.id); return cost.now } }))
vi.mock('../../generationCanvas/runner/generationRunController', () => ({ regenerateNodeInPlace: regenerate }))
vi.mock('../../../media/useFilmstrip', async (original) => ({ ...await original<typeof import('../../../media/useFilmstrip')>(), useFilmstrip: () => null }))

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const store = useWorkbenchStore.getState
const take = (versionNo: number, seconds = 5) => ({ id: `r${versionNo}`, type: 'video', url: `nomi-local://asset/p/v${versionNo}.mp4`, durationSeconds: seconds, versionNo, createdAt: versionNo })
const setNode = (patch: Record<string, unknown> = {}) => useGenerationCanvasStore.setState({ nodes: [{
  id: 'n1', kind: 'video', title: '雨夜', prompt: '', position: { x: 0, y: 0 }, status: 'success',
  history: [take(3), take(2), take(1)], result: take(3), resultVersionMax: 3, ...patch,
}] as never, edges: [] })
const film = () => loadTimeline({ fps: 30, tracks: [{ id: 'videoTrack', type: 'video', clips: [
  { id: 'c1', type: 'video', sourceNodeId: 'n1', label: '雨夜', url: take(2).url, startFrame: 0, endFrame: 135, frameCount: 150, offsetStartFrame: 0, offsetEndFrame: 15 },
] }], textClips: [{ id: 'line', text: '走吧', style: 'caption', startFrame: 0, endFrame: 60 }] }).timeline
const clip = () => store().timeline.tracks.flatMap((track) => track.clips)[0]!
const tiles = () => [...document.querySelectorAll<HTMLButtonElement>('[data-clip-take]')]
const tile = (id: number | 'new') => document.querySelector<HTMLButtonElement>(`[data-clip-take="${id}"]`)!
const changed = () => [...document.querySelectorAll<HTMLElement>('[data-changed-value]')].map((node) => [node.querySelector('s')!.textContent, node.querySelector('input')?.value ?? node.lastChild!.textContent])

let root: Root
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  regenerate.mockClear()
  cost.now = { credits: '≈17.72', unit: 'credits', description: '按公开价' }
  cost.asked = []
  setNode()
  useWorkbenchStore.setState({ timeline: film(), timelineHistory: createTimelineHistory(), selectedTimelineClipIds: ['c1'] })
  root = createRoot(document.body.appendChild(document.createElement('div')))
  act(() => root.render(<MantineProvider><PreviewInspector /></MantineProvider>))
})
afterEach(() => { act(() => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals() })

describe('这一镜的版本', () => {
  it('旧的在左、新的在右，最右边是「再出一版」；片子里用着的那一版标出来', () => {
    // 从右往左排：写在前面的画在右边，放不下时滚动条的起点就停在最新的那头。
    expect(tiles().map((entry) => entry.dataset.clipTake)).toEqual(['new', '3', '2', '1'])
    expect(tiles().filter((entry) => entry.getAttribute('aria-pressed') === 'true')).toEqual([tile(2)])
  })

  it('点第 1 版：只换片子里的这一段，长短不变；撤一下回来；画布上的主图不动', () => {
    act(() => tile(1).click())
    expect(clip()).toMatchObject({ id: 'c1', url: take(1).url, startFrame: 0, endFrame: 135 })
    expect(tile(1).getAttribute('aria-pressed')).toBe('true')
    expect(useGenerationCanvasStore.getState().nodes[0]!.result?.id).toBe('r3')
    act(() => store().undoTimeline())
    expect(clip().url).toBe(take(2).url)
  })

  it('那一版短：素材只用 90 帧，剪好的 135 帧不变', () => {
    act(() => setNode({ history: [take(3), take(2), take(1, 3)] }))
    act(() => tile(1).click())
    expect(clip()).toMatchObject({ startFrame: 0, endFrame: 135, frameCount: 90 })
  })

  it('再出一版：先写要花多少，点了走画布上重新生成的那条路', async () => {
    expect(cost.asked).toContain('n1')
    expect(tile('new').textContent).toBe('≈17.72再出一版')
    await act(async () => { tile('new').click(); await vi.dynamicImportSettled() })
    expect(regenerate).toHaveBeenCalledWith('n1', { initiator: 'user' })
  })

  it('查不到价写「价未知」，不写 0；正在出的时候点不动', () => {
    cost.now = { credits: '价未知', unit: 'none' }
    act(() => setNode({ status: 'running' }))
    expect(tile('new').disabled).toBe(true)
    expect(tile('new').textContent).toContain('正在出')
    act(() => setNode())
    expect(tile('new').textContent).toBe('价未知再出一版')
  })

  it('导进来的素材只有一份，这一排不出', () => {
    act(() => setNode({ kind: 'asset', history: [take(1)], result: take(1) }))
    expect(tiles()).toEqual([])
  })
})

describe('Nomi 刚改过的数', () => {
  const agentDoes = (...operations: Record<string, unknown>[]) => act(async () => {
    const baseRevision = timelineRevision(store().timeline)
    const result = await executeTimelineWriteTarget({
      projectId: 'p', receiptProposalId: 'r', approvalId: 'a', actionHash: 'a'.repeat(64), turnId: 't',
      signal: new AbortController().signal, assertCurrent: () => undefined,
      input: { operation: 'apply_edit_plan', planId: 'r', summary: 'Edit', baseRevision, operations: operations as never },
      target: { kind: 'timeline', clipIds: [] }, preconditions: { timeline: { revision: baseRevision } },
    })
    expect(result).toMatchObject({ ok: true, applied: true })
  })
  const trim = { kind: 'trim', clipId: 'c1', edge: 'right', deltaFrame: -30 } as const

  it('改到的标蓝，旧的划掉写在前面；没改到的不标；撤掉就没了', async () => {
    await agentDoes(trim, { kind: 'clip-audio', clipId: 'c1', audio: { gainDb: -6.02 } })
    expect(changed()).toEqual([['4.50', '3.50 秒'], ['100', '50%']])
    act(() => store().undoTimeline())
    expect(changed()).toEqual([])
  })

  it('选着别的，不标；创作者自己又改了，不再标', async () => {
    await agentDoes(trim)
    act(() => store().setTimelineSelection(['line']))
    expect(changed()).toEqual([])
    act(() => { store().setTimelineSelection(['c1']) })
    expect(changed()).toHaveLength(1)
    act(() => store().setTimelineClipAudio(['c1'], { gainDb: -20 }))
    expect(changed()).toEqual([])
  })
})
