import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetAdoptionRegistry } from '../adoption/adoptionProposalRegistry'
import { arrangeStoryboardToTimeline } from '../generationCanvas/agent/sendStoryboardToTimeline'
import { sendFrameToTimeline } from '../generationCanvas/agent/sendFrameToTimeline'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createTimelineHistory } from '../history/historyMiddleware'
import { createProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { timelineContentOf, timelineRevision } from '../timeline/kernel/timelineKernel'
import { loadTimeline } from '../timeline/kernel/timelineSavedForm'
import type { TimelineClip } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import { handleCapabilityApply } from './capabilityApplyHandler'

// 单测里没有浏览器，读不出视频多长；这几镜都是 2 秒。
vi.mock('../../media/videoDurationProbe', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../media/videoDurationProbe')>(),
  readVideoMetadata: async () => ({ durationSeconds: 2, aspectRatio: undefined }),
}))

// 不经过 Agent 也能把镜头排上时间轴的三个入口。给 Agent 用的旧操作删了，这三处照旧能用。

const shot = (id: string, shotIndex: number): GenerationCanvasNode => ({
  id, kind: 'video', shotIndex, title: id, status: 'success', position: { x: shotIndex * 400, y: 0 },
  result: { id: `r-${id}`, type: 'video', url: `nomi-local://${id}.mp4`, durationSeconds: 2, createdAt: 1 },
}) as GenerationCanvasNode

const clip = (id: string, startFrame: number, endFrame: number, type: 'video' | 'audio' = 'video'): TimelineClip => ({
  id, type, sourceNodeId: `node-${id}`, label: id, url: `nomi-local://${id}.media`,
  startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0,
})

async function arrangeForProduction() {
  const session = createProjectSessionTestHarness()
  try {
    await session.open('project-arrange')
    return await handleCapabilityApply('production.arrange', { projectId: 'project-arrange', shotNodeIds: ['one', 'two'] })
  } finally { session.dispose() }
}

const ENTRANCES: Array<[string, () => Promise<unknown>]> = [
  ['预览页「按顺序排好」', () => arrangeStoryboardToTimeline()],
  ['画布「整框进时间轴」', () => sendFrameToTimeline('frame')],
  ['自动成片排片', arrangeForProduction],
]

const live = () => useWorkbenchStore.getState().timeline
const lane = (id: string) => live().tracks.find((track) => track.id === id)!.clips.map((item) => `${item.sourceNodeId} ${item.startFrame}-${item.endFrame}`)

function open(video: TimelineClip[], audio: TimelineClip[] = []) {
  const timeline = loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: video }, { id: 'audioTrack', type: 'audio', clips: audio }] }).timeline
  useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory() })
  useGenerationCanvasStore.setState({
    edges: [], nodes: [shot('two', 2), shot('one', 1)],
    groups: [{ id: 'frame', name: 'frame', nodeIds: ['two', 'one'] }] as never,
  })
  return timeline
}

beforeEach(() => resetAdoptionRegistry())

it('排片回执保留镜头来源、字幕和明确写下的转场，不给普通接缝补转场', async () => {
  open([clip('old', 0, 30)])
  useGenerationCanvasStore.setState({ nodes: [
    { ...shot('one', 1), meta: { subtitle: '海边', transition: { type: 'dissolve', durationFrames: 6 } } },
    shot('two', 2),
  ] })
  await expect(arrangeForProduction()).resolves.toMatchObject({ timelineContract: {
    fps: 30, durationFrames: 150,
    clips: [
      { shotId: 'node-old', startFrame: 0, endFrame: 30 },
      { shotId: 'one', startFrame: 30, endFrame: 90 },
      { shotId: 'two', startFrame: 90, endFrame: 150 },
    ],
    subtitles: [{ text: '海边', style: 'caption', startFrame: 30, endFrame: 90 }],
    transitions: [{ fromShotId: 'one', toShotId: 'two', type: 'dissolve', durationFrames: 6 }],
  } })
})

it('production.arrange rejects whenever batch apply is not ok even when total > 0', async () => {
  open([clip('old', 0, 30)])
  await expect(arrangeForProduction()).resolves.toMatchObject({ arranged: 2, total: 2 })
  useWorkbenchStore.getState().undoTimeline()
  useGenerationCanvasStore.setState({ nodes: [shot('two', 2), { ...shot('one', 1), result: { ...shot('one', 1).result!, createdAt: 2 } }] })
  await expect(arrangeForProduction()).rejects.toThrow(/artifact_version_changed/)
})

describe.each(ENTRANCES)('%s', (_name, send) => {
  it('两镜按顺序接在后面，一步撤销回到原样', async () => {
    const before = open([clip('old', 0, 90)])
    await send()
    expect(lane('videoTrack')).toEqual(['node-old 0-90', 'one 90-150', 'two 150-210'])
    useWorkbenchStore.getState().undoTimeline()
    expect(timelineContentOf(live())).toEqual(timelineContentOf(before))
  })

  it('配乐比画面长 10 秒：紧接最后一个画面，中间没有黑场，配乐一帧不动', async () => {
    open([clip('old', 0, 90)], [clip('music', 0, 390, 'audio')])
    await send()
    expect(lane('videoTrack')).toEqual(['node-old 0-90', 'one 90-150', 'two 150-210'])
    expect(lane('audioTrack')).toEqual(['node-music 0-390'])
  })

  it('时间轴上只有配乐：从第 0 帧开始放', async () => {
    open([], [clip('music', 30, 390, 'audio')])
    await send()
    expect(lane('videoTrack')).toEqual(['one 0-60', 'two 60-120'])
    expect(lane('audioTrack')).toEqual(['node-music 30-390'])
  })
})

// 弹不出确认框的外部助手，接片尾不问人（见 electron/capabilityCore/mcpTimelineConfirmation.ts）。敢不问，靠的是这一条：创作者按一次撤销就全退。
it('外部助手一笔里接两次、同一镜写两遍：照它写的顺序放，创作者撤销一步退掉整笔', async () => {
  const before = open([clip('old', 0, 90)], [clip('music', 0, 390, 'audio')])
  const session = createProjectSessionTestHarness()
  try {
    await session.open('project-outside')
    await expect(handleCapabilityApply('timeline.write', {
      projectId: 'project-outside', operation: 'apply',
      plan: {
        planId: 'p-1', baseRevision: timelineRevision(live()), summary: 's',
        operations: [{ kind: 'place', items: [{ sourceId: 'two' }, { sourceId: 'one' }] }, { kind: 'place', items: [{ sourceId: 'two' }] }],
      },
    })).resolves.toMatchObject({ ok: true, applied: true })
    expect(lane('videoTrack')).toEqual(['node-old 0-90', 'two 90-150', 'one 150-210', 'two 210-270'])
    expect(lane('audioTrack')).toEqual(['node-music 0-390'])
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toHaveLength(1)
    useWorkbenchStore.getState().undoTimeline()
    expect(timelineContentOf(live())).toEqual(timelineContentOf(before))
  } finally { session.dispose() }
})
