import { afterEach, beforeEach, expect, it } from 'vitest'
import { resetAdoptionRegistry } from '../adoption/adoptionProposalRegistry'
import { arrangeStoryboardToTimeline } from '../generationCanvas/agent/sendStoryboardToTimeline'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { countArrangeableShots } from './arrangeableShots'

// 按钮上写「按顺序排好 N 个镜头」。N 不能自己另数一遍：这里真去排一次，和排进去的段数对。

const node = (number: number, rest: Partial<GenerationCanvasNode> = {}) => ({
  id: `node-${number}`, kind: 'image', shotIndex: number, title: '', position: { x: 0, y: 0 }, status: 'success',
  result: { id: `r-${number}`, type: 'image', url: `nomi-local://asset/p/${number}.png`, createdAt: 1 }, ...rest,
}) as GenerationCanvasNode
const count = () => countArrangeableShots(useGenerationCanvasStore.getState(), useWorkbenchStore.getState())
const onTimeline = () => useWorkbenchStore.getState().timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.sourceNodeId))

beforeEach(resetAdoptionRegistry)
afterEach(() => {
  useWorkbenchStore.setState(useWorkbenchStore.getInitialState())
  useGenerationCanvasStore.setState(useGenerationCanvasStore.getInitialState())
})

it('写几个就排进去几个；已经在时间轴上的、还没出片的都不算；排完就没得排了', async () => {
  useGenerationCanvasStore.setState({ edges: [], nodes: [node(2)] })
  await arrangeStoryboardToTimeline()
  expect(onTimeline()).toEqual(['node-2'])

  useGenerationCanvasStore.setState({ nodes: [node(1), node(2), node(3), node(4, { status: 'idle', result: undefined })] })
  expect(count()).toEqual({ count: 2 })
  await arrangeStoryboardToTimeline()
  expect(onTimeline()).toEqual(['node-2', 'node-1', 'node-3'])
  expect(count()).toEqual({ count: 0, blocked: 'timelineEditor.toolbar.allArranged' })
})

it('一个出片的都没有：说没有，不写 0 个', () => {
  useGenerationCanvasStore.setState({ edges: [], nodes: [node(1, { status: 'idle', result: undefined })] })
  expect(count()).toEqual({ count: 0, blocked: 'timelineEditor.noShots' })
})
