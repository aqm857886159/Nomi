import { afterEach, beforeEach, expect, it } from 'vitest'
import { resetAdoptionRegistry } from '../adoption/adoptionProposalRegistry'
import { arrangeStoryboardToTimeline } from '../generationCanvas/agent/sendStoryboardToTimeline'
import { createEmptyStoryboardPlan } from '../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import i18n from '../../i18n'
import type { StoryboardDesign } from '../workbenchTypes'
import { arrangedMessage, arrangeMenuItem, arrangeScope, countArrangeableShots } from './arrangeableShots'

// 按钮上写「按顺序排好 N 个镜头」。N 不能自己另数一遍：这里真去排一次，和排进去的段数对。

const node = (number: number, rest: Partial<GenerationCanvasNode> = {}) => ({
  id: `node-${number}`, kind: 'image', shotIndex: number, title: '', position: { x: 0, y: 0 }, status: 'success',
  result: { id: `r-${number}`, type: 'image', url: `nomi-local://asset/p/${number}.png`, createdAt: 1 }, ...rest,
}) as GenerationCanvasNode
const count = () => countArrangeableShots(useGenerationCanvasStore.getState(), arrangeScope(useWorkbenchStore.getState()))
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
  expect(arrangeMenuItem()).toMatchObject({ disabled: true, disabledReason: i18n.t('timelineEditor.noShots') })
})

it('新建空白项目：正看着的是那份没写过的分镜，画布上做好的镜头照样数得到、排得进', async () => {
  useWorkbenchStore.setState({
    activeStoryboardId: 'starter',
    storyboardDesignsByDocumentId: { doc: [{ id: 'starter', title: '', plan: createEmptyStoryboardPlan() } as StoryboardDesign] },
  })
  useGenerationCanvasStore.setState({ edges: [], nodes: [node(1), node(2)] })
  expect(count()).toEqual({ count: 2 })
  const { sent } = await arrangeStoryboardToTimeline({ storyboardDesignId: 'starter' })
  expect(onTimeline()).toEqual(['node-1', 'node-2'])
  expect(arrangedMessage(sent.length)).toBe('已把 2 个镜头按镜序排进时间轴')
})

it('只出好一部分：出好的先排，说清还差哪几镜；用首帧图占着的不算差，都齐了就不提', async () => {
  const shot = (number: number, rest: Partial<GenerationCanvasNode> = {}) => node(number, { meta: { storyboardDesignId: 'd1', shotId: `s${number}` }, ...rest })
  const waiting = { status: 'idle', result: undefined } as const
  useWorkbenchStore.setState({ storyboardDesignsByDocumentId: { doc: [{ id: 'd1', title: '雨夜', plan: { title: '', anchors: [], shots: [1, 2, 3, 4, 5, 6].map((index) => ({ index, shotId: `s${index}` })) } } as unknown as StoryboardDesign] } })
  // 镜 03 只有首帧图，镜 04 在画布上还没出，镜 05、06 连节点都还没有。
  useGenerationCanvasStore.setState({
    nodes: [shot(1), shot(2), shot(3, { kind: 'video', ...waiting }), shot(3, { id: 'frame-3', meta: { storyboardDesignId: 'd1', shotId: 's3', storyboardKeyframe: true } }), shot(4, waiting)],
    edges: [{ id: 'e', source: 'frame-3', target: 'node-3', mode: 'first_frame' }],
  })
  const { sent } = await arrangeStoryboardToTimeline()
  expect(onTimeline()).toEqual(['node-1', 'node-2', 'frame-3'])
  expect(arrangedMessage(sent.length)).toBe('已把 3 个镜头按镜序排进时间轴，镜\u00a004–06 还没有')
  await i18n.changeLanguage('en')
  expect(arrangedMessage(sent.length)).toBe('Arranged 3 shots on the timeline in shot order. Shots\u00a004–06 not ready.')
  await i18n.changeLanguage('zh-CN')

  useWorkbenchStore.setState({ storyboardDesignsByDocumentId: { doc: [{ id: 'd1', title: '雨夜', plan: { title: '', anchors: [], shots: [1, 2, 3].map((index) => ({ index, shotId: `s${index}` })) } } as unknown as StoryboardDesign] } })
  expect(arrangedMessage(sent.length)).toBe('已把 3 个镜头按镜序排进时间轴')
})

it('copy-to-备选：按钮计数与排片都只算「分镜」页 3 个镜头（角色/场景/道具/声音页也回退到分镜页）', async () => {
  useGenerationCanvasStore.setState({
    edges: [],
    nodes: [node(1, { categoryId: 'shots' }), node(2, { categoryId: 'shots' }), node(3, { categoryId: 'shots' })],
  })
  const copied = useGenerationCanvasStore.getState().copyNodeToCategory('node-1', 'cat-6')
  expect(copied?.categoryId).toBe('cat-6')
  expect(copied?.shotIndex).toBe(4)

  for (const activeCategoryId of ['shots', 'cast', 'scene', 'prop', 'audio']) {
    useWorkbenchStore.setState({ activeCategoryId })
    expect(count()).toEqual({ count: 3 })
  }
  useWorkbenchStore.setState({ activeCategoryId: 'shots' })
  await arrangeStoryboardToTimeline()
  expect(onTimeline()).toEqual(['node-1', 'node-2', 'node-3'])
})

it('多集分页：切到「第二集」自定义页时，按钮计数与排片都只算第二集的 2 个镜头', async () => {
  useGenerationCanvasStore.setState({
    edges: [],
    nodes: [
      node(1, { id: 'ep1-1', categoryId: 'shots' }),
      node(2, { id: 'ep1-2', categoryId: 'shots' }),
      node(3, { id: 'ep1-3', categoryId: 'shots' }),
      node(4, { id: 'ep2-1', categoryId: 'cat-6' }),
      node(5, { id: 'ep2-2', categoryId: 'cat-6' }),
    ],
  })
  useWorkbenchStore.setState({ activeCategoryId: 'cat-6' })
  expect(count()).toEqual({ count: 2 })
  await arrangeStoryboardToTimeline()
  expect(onTimeline()).toEqual(['ep2-1', 'ep2-2'])
})
