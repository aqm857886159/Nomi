import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetAdoptionRegistry } from '../adoption/adoptionProposalRegistry'
import { materializeShotRow } from '../creation/storyboard/exec/storyboardRowActions'
import { arrangeStoryboardToTimeline } from '../generationCanvas/agent/sendStoryboardToTimeline'
import { stableShotId } from '../generationCanvas/agent/storyboardPlan'
import { editShot, insertShotAt, moveShot } from '../generationCanvas/agent/storyboardPlanEdits'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createTimelineHistory } from '../history/historyMiddleware'
import { createProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { arrangeScope, listArrangeableShots } from '../timeline/arrangeableShots'
import { loadTimeline } from '../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../workbenchStore'
import { handleCapabilityApply } from './capabilityApplyHandler'

vi.mock('../../media/videoDurationProbe', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../media/videoDurationProbe')>(),
  readVideoMetadata: async () => ({ durationSeconds: 5, aspectRatio: undefined }),
}))
vi.mock('../generationCanvas/agent/availableModels', async (importOriginal) => ({
  ...await importOriginal<typeof import('../generationCanvas/agent/availableModels')>(),
  resolveStoryboardImageDefault: async () => ({}), resolveStoryboardVideoDefault: async () => ({}), listAvailableModelsForAgent: async () => [],
}))

// 片子的先后跟分镜走，不跟出片的先后走。镜头照他真做的那样来：分镜里改顺序，一镜一镜放上画布、出片。

const PROJECT = 'project-order'
const doc = 'doc'
const plan = (designId: string) => useWorkbenchStore.getState().storyboardDesignsByDocumentId[doc]!.find(({ id }) => id === designId)!.plan
const edit = (designId: string, change: Parameters<ReturnType<typeof useWorkbenchStore.getState>['editStoryboardPlan']>[1]) =>
  useWorkbenchStore.getState().editStoryboardPlan({ documentId: doc, designId }, change)

function open(designs: Record<string, readonly string[]>) {
  useWorkbenchStore.setState({ timeline: loadTimeline({}).timeline, timelineHistory: createTimelineHistory(), activeStoryboardId: Object.keys(designs)[0] })
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useWorkbenchStore.getState().hydrateWorkbenchDocuments([{ id: doc, version: 1, title: doc, contentJson: { type: 'doc', content: [] }, updatedAt: 1 }], doc)
  useWorkbenchStore.getState().hydrateStoryboardDesigns({ [doc]: Object.entries(designs).map(([id, words]) => ({
    id, documentId: doc, title: id, committed: false, status: 'draft' as const, sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1,
    plan: { title: id, anchors: [], shots: words.map((prompt, at) => ({ index: at + 1, shotId: `s${at + 1}`, shotKind: 'video' as const, durationSec: 5, anchorIds: [], prompt })) },
  })) })
}

const finish = (nodeId: string) => useGenerationCanvasStore.getState().updateNode(nodeId, {
  status: 'success', result: { id: `r-${nodeId}`, type: 'video', url: `nomi-local://asset/p/${nodeId}.mp4`, durationSeconds: 5, createdAt: 1 },
})
/** 把这几镜一镜一镜放上画布、出好片。 */
async function shoot(designId: string, ...prompts: string[]) {
  for (const prompt of prompts) {
    const shot = plan(designId).shots.find((candidate) => candidate.prompt === prompt)!
    finish((await materializeShotRow({ initiator: 'user', documentId: doc, designId, plan: plan(designId) }, shot, null)).shotNodeId)
  }
}
/** 不进分镜，直接在画布上加一张视频卡。 */
function addLoose(prompt: string) {
  finish(useGenerationCanvasStore.getState().addNode({ kind: 'video', title: '', prompt, categoryId: 'shots' }).id)
}

const words = (nodeId: string | undefined) => useGenerationCanvasStore.getState().nodes.find(({ id }) => id === nodeId)?.prompt
const clips = () => useWorkbenchStore.getState().timeline.tracks.flatMap((track) => track.clips).sort((one, other) => one.startFrame - other.startFrame)
const film = () => clips().map(({ sourceNodeId }) => words(sourceNodeId))
/** 点之前那排半透明的预览。 */
const preview = () => listArrangeableShots(useGenerationCanvasStore.getState(), arrangeScope(useWorkbenchStore.getState())).shots.map(({ nodeId }) => words(nodeId))

const arrange = (storyboardDesignId?: string) => arrangeStoryboardToTimeline({ storyboardDesignId })
const produce = () => handleCapabilityApply('production.arrange', { projectId: PROJECT, shotNodeIds: useGenerationCanvasStore.getState().nodes.map(({ id }) => id) })
const ENTRANCES: Array<[string, () => Promise<unknown>]> = [['点「按顺序排好」', () => arrange('水')], ['助手自动成片', produce]]

beforeEach(async () => {
  resetAdoptionRegistry()
  const session = createProjectSessionTestHarness()
  await session.open(PROJECT)
  useGenerationCanvasStore.setState({ projectId: PROJECT })
  return () => session.dispose()
})

describe.each(ENTRANCES)('%s', (_name, send) => {
  it('分镜没动过，先出第 3 镜再出第 1、2 镜：片子还是 1、2、3', async () => {
    open({ 水: ['开门', '倒水', '喝水'] })
    await shoot('水', '喝水', '开门', '倒水')
    expect(preview()).toEqual(['开门', '倒水', '喝水'])
    await send()
    expect(film()).toEqual(['开门', '倒水', '喝水'])
  })

  it('三镜出完，在 1 和 2 中间插一镜再出：新的那镜排在第 2 个，不在片尾', async () => {
    open({ 水: ['开门', '倒水', '喝水'] })
    await shoot('水', '开门', '倒水', '喝水')
    edit('水', (latest) => insertShotAt(latest, 1))
    const added = stableShotId(plan('水').shots[1])
    edit('水', (latest) => editShot(latest, added, () => ({ prompt: '拿杯子', shotKind: 'video', durationSec: 5 })))
    await shoot('水', '拿杯子')
    expect(preview()).toEqual(['开门', '拿杯子', '倒水', '喝水'])
    await send()
    expect(film()).toEqual(['开门', '拿杯子', '倒水', '喝水'])
  })

  it('三镜出完，把第 3 镜拖到最前：片子从它开始', async () => {
    open({ 水: ['开门', '倒水', '喝水'] })
    await shoot('水', '开门', '倒水', '喝水')
    edit('水', (latest) => moveShot(latest, 2, 0))
    expect(preview()).toEqual(['喝水', '开门', '倒水'])
    await send()
    expect(film()).toEqual(['喝水', '开门', '倒水'])
  })
})

it('没进分镜的卡和分镜的镜一起排：它待在原来的位置，分镜那几镜之间按分镜排', async () => {
  open({ 水: ['开门', '倒水', '喝水'] })
  addLoose('片头')
  await shoot('水', '喝水')
  addLoose('空镜')
  await shoot('水', '开门', '倒水')
  await produce()
  expect(film()).toEqual(['片头', '开门', '空镜', '倒水', '喝水'])
})

it('两份分镜的镜交错着上画布：先排哪份哪份在前，各按各的顺序，不穿插', async () => {
  open({ 水: ['开门', '倒水', '喝水'], 雨: ['撑伞', '过街'] })
  await shoot('雨', '过街')
  await shoot('水', '喝水', '开门')
  await shoot('雨', '撑伞')
  await shoot('水', '倒水')
  await arrange('水')
  await arrange('雨')
  expect(film()).toEqual(['开门', '倒水', '喝水', '撑伞', '过街'])
})

it('时间轴上已经排好、剪过的不动：换了分镜顺序、补了一镜再点，只把新的接在后面', async () => {
  open({ 水: ['开门', '倒水', '喝水'] })
  await shoot('水', '开门', '倒水')
  await arrange('水')
  const [first] = clips()
  useWorkbenchStore.getState().resizeTimelineClip(first.id, 'right', -30)
  const before = structuredClone(clips())
  expect(before[0].endFrame).toBe(first.endFrame - 30)

  edit('水', (latest) => moveShot(latest, 1, 0))
  await shoot('水', '喝水')
  await arrange('水')
  expect(clips().slice(0, 2)).toEqual(before)
  expect(film()).toEqual(['开门', '倒水', '喝水'])
})
