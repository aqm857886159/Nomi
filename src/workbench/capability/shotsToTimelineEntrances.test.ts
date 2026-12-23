import { beforeEach, describe, expect, it } from 'vitest'
import { resetAdoptionRegistry } from '../adoption/adoptionProposalRegistry'
import { arrangeStoryboardToTimeline } from '../generationCanvas/agent/sendStoryboardToTimeline'
import { sendFrameToTimeline } from '../generationCanvas/agent/sendFrameToTimeline'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createTimelineHistory } from '../history/historyMiddleware'
import { createProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { timelineContentOf } from '../timeline/kernel/timelineKernel'
import { loadTimeline } from '../timeline/kernel/timelineSavedForm'
import type { TimelineClip } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import { handleCapabilityApply } from './capabilityApplyHandler'

// 不经过 Agent 也能把镜头排上时间轴的三个入口。给 Agent 用的旧操作删了，这三处照旧能用。

const shot = (id: string, shotIndex: number): GenerationCanvasNode => ({
  id, kind: 'video', shotIndex, title: id, status: 'success', position: { x: shotIndex * 400, y: 0 },
  result: { id: `r-${id}`, type: 'video', url: `nomi-local://${id}.mp4`, durationSeconds: 2, createdAt: 1 },
}) as GenerationCanvasNode

const clip = (id: string, startFrame: number, endFrame: number, type: 'video' | 'audio' = 'video'): TimelineClip => ({
  id, type, sourceNodeId: `node-${id}`, label: id, url: `nomi-local://${id}.media`,
  startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0,
})

const ENTRANCES: Array<[string, () => Promise<unknown>]> = [
  ['预览页「按顺序排好」', () => arrangeStoryboardToTimeline()],
  ['画布「整框进时间轴」', () => sendFrameToTimeline('frame')],
  ['自动成片排片', async () => {
    const session = createProjectSessionTestHarness()
    try {
      await session.open('project-arrange')
      return await handleCapabilityApply('production.arrange', { projectId: 'project-arrange', shotNodeIds: ['one', 'two'] })
    } finally { session.dispose() }
  }],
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
