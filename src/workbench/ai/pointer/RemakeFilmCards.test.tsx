// 两张大卡上点得动的几样：挑新旧、换进片子、导出。画面和字由实验室样张看。
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { onPreviewExportRequested } from '../../preview/previewExportRequest'
import { selectViewedAspect } from '../../timeline/composition'
import type { TimelineClip } from '../../timeline/timelineTypes'
import { useWorkbenchStore } from '../../workbenchStore'
import { createReactTestRenderer } from '../v4/testReactRenderer'
import { RemakeFilmCard, RemakeTakeCard } from './RemakeFilmCards'

type Host = { type: string; props: Record<string, unknown> }
const take = (id: string, createdAt: number): GenerationNodeResult => ({ id, type: 'video', url: `nomi-local://${id}.mp4`, thumbnailUrl: `nomi-local://${id}.jpg`, createdAt })
const node = (id: string, shotIndex: number, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id, kind: 'video', title: id, prompt: '', position: { x: 0, y: 0 }, status: 'success', shotIndex, categoryId: 'shots', ...extra,
  meta: { learnedFrom: { tableNodeId: 'table', rowIds: [] }, aspect_ratio: '9:16' },
})
const twice = node('a', 1, { result: take('new', 2), history: [take('new', 2), take('old', 1)] })
const current = () => useGenerationCanvasStore.getState().nodes.find((item) => item.id === 'a')?.result?.id
const cut = () => useWorkbenchStore.getState().timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.sourceNodeId === 'a')
const say = vi.fn()

function put(nodes: GenerationCanvasNode[], clipUrl?: string): void {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes, edges: [], groups: [] }, 'project-film')
  useWorkbenchStore.setState((state) => ({ remakeLauncher: say, timeline: { ...state.timeline, tracks: state.timeline.tracks.map((track, index) => index ? track : {
    ...track, clips: clipUrl ? [{ id: 'clip-a', type: 'video', label: 'a', sourceNodeId: 'a', url: clipUrl, startFrame: 0, endFrame: 60, offsetStartFrame: 0, offsetEndFrame: 0, frameCount: 120 } as TimelineClip] : [],
  }) } as typeof state.timeline }))
}

function mount(element: React.ReactElement) {
  const live: Host[] = []
  const renderer = createReactTestRenderer<Host>({ createInstance: (type, props) => { const host = { type, props }; live.push(host); return host } })
  renderer.render(element)
  renderer.flushPassiveEffects()
  const buttons = () => live.filter((host) => host.type === 'button' && !host.props['aria-label'])
  return { renderer, live, press: (index: number) => (buttons()[index]!.props.onClick as () => void)() }
}

const timeline = useWorkbenchStore.getState().timeline
beforeEach(() => say.mockClear())
afterEach(() => { vi.unstubAllGlobals(); useWorkbenchStore.setState({ timeline, remakeLauncher: null, workspaceMode: 'generation' }) })

describe('新旧两条你挑', () => {
  it('还没进片子：还用原来的 = 节点换回那一条，再替他接着说一句（还有镜没拍）', () => {
    put([twice, node('b', 2, { status: 'idle' })])
    const { renderer, press } = mount(<RemakeTakeCard nodeId="a" />)
    try {
      press(0)
      expect(current()).toBe('old')
      expect(say).toHaveBeenCalledTimes(1)
    } finally { renderer.close() }
  })

  it('片子里用着旧的：不点就一帧不动；点「换进片子」只换画面，起点长短不变，不替他说话', () => {
    put([twice, node('b', 2, { status: 'idle' })], 'nomi-local://old.mp4')
    const { renderer, press } = mount(<RemakeTakeCard nodeId="a" />)
    try {
      expect(cut()?.url).toBe('nomi-local://old.mp4')
      press(1)
      expect(cut()).toMatchObject({ url: 'nomi-local://new.mp4', startFrame: 0, endFrame: 60 })
      expect(say).not.toHaveBeenCalled()
    } finally { renderer.close() }
  })
})

describe('片子好了', () => {
  it('点「导出」时预览页还没打开过：先记着，它一打开就接着导，只导一次', () => {
    put([node('a', 1, { result: take('new', 2) })], 'nomi-local://new.mp4')
    const { renderer, press } = mount(<RemakeFilmCard filmName="变色牙膏广告" />)
    const exported = vi.fn()
    vi.stubGlobal('window', new EventTarget())
    try {
      press(0)
      expect(useWorkbenchStore.getState().workspaceMode).toBe('preview')
      const stop = onPreviewExportRequested(exported)
      expect(exported.mock.calls, '导的是卡上写的那种画幅').toEqual([[[selectViewedAspect(useWorkbenchStore.getState())]]])
      press(0)
      expect(exported).toHaveBeenCalledTimes(2)
      stop()
      onPreviewExportRequested(exported)()
      expect(exported).toHaveBeenCalledTimes(2)
    } finally { renderer.close() }
  })
})
