// 从模型那扇门进：写一条 edit_timeline，看时间轴真的变成什么样、模型读到什么回执。只有打开媒体文件那一步是替身。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority } from '../capabilityCore/canvasReadSurfaceRegistry'
import { createMainCapabilityExecutorRegistry } from '../capabilityCore/capabilityExecutorRegistry'
import { createPiTimelineWriteTransportAdapter } from '../capabilityCore/timelineTransportAdapters'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { createTimelineHistory } from '../../src/workbench/history/historyMiddleware'
import { executeTimelineWriteTarget, type TimelineWriteTargetExecution } from '../../src/workbench/timeline/agent/timelineCapabilityTarget'
import { timelineRevision } from '../../src/workbench/timeline/kernel/timelineKernel'
import { loadTimeline } from '../../src/workbench/timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { createLaneExtendedDesktopPorts, type LaneExtendedDesktopPortsInput } from './laneExtendedDesktopPorts'

const LENGTHS: Record<string, number> = { a: 15, b: 5, c: 15, d: 15, short: 3, s: 12 }
const secondsOf = (url: string) => LENGTHS[/\/([a-z]+)\.\w+$/.exec(url)?.[1] ?? ''] ?? null
vi.mock('../../src/media/videoDurationProbe', () => ({
  readVideoMetadata: async (url: string) => { const durationSeconds = secondsOf(url); return durationSeconds ? { durationSeconds, aspectRatio: 16 / 9 } : null },
  readImageAspectRatio: async (url: string) => url.includes('gone') ? null : 16 / 9,
}))
vi.mock('../../src/media/audioDurationProbe', () => ({ readAudioDurationSeconds: async (url: string) => secondsOf(url) }))

const shot = (letter: string, type: 'video' | 'audio' | 'image' = 'video', extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id: `node-${letter}`, title: letter, kind: type, categoryId: type === 'audio' ? 'audio' : 'shots', status: 'success', position: { x: 0, y: 0 },
  result: { id: `node-${letter}-r1`, type, url: `nomi-local://asset/project-a/${letter}.${type === 'audio' ? 'mp3' : 'mp4'}`, createdAt: 1 }, ...extra,
})
const video = (letter: string, startFrame: number, endFrame: number, frameCount: number, offsetStartFrame = 0) => ({
  id: `clip-${letter}`, type: 'video', sourceNodeId: `node-${letter}`, label: letter, url: `nomi-local://asset/project-a/${letter}.mp4`,
  startFrame, endFrame, frameCount, offsetStartFrame, offsetEndFrame: frameCount - offsetStartFrame - (endFrame - startFrame),
})

const timeline = () => useWorkbenchStore.getState().timeline
const clips = () => timeline().tracks.flatMap((track) => track.clips).map(({ id, startFrame, endFrame }) => `${id} ${startFrame}-${endFrame}`)
const texts = () => timeline().textClips.map(({ text, startFrame, endFrame }) => `${text} ${startFrame}-${endFrame}`)

async function callTool(operations: unknown[]) {
  const owners = createSurfaceOwnerAuthority()
  const owner = owners.capture({ contents: {}, frame: {}, webContentsId: 1, processId: 2, frameRoutingId: 3, origin: 'file://', isLive: () => true })
  let sequence = 0
  const registry = createCanvasReadSurfaceRegistry({ ownerAuthority: owners, randomId: () => `id-${++sequence}`, resolveProjectIdentity: async () => ({
    projectId: 'project-a', immutableProjectUuid: '00000000-0000-4000-8000-000000000001', projectGeneration: 1, canonicalRootPath: '/p', canonicalRootDigest: 'root' }) })
  const suspension = registry.suspend(owner, { surfaceInstanceId: 'surface' })
  const { binding } = await registry.commitCanvasRead(owner, { projectId: 'project-a', suspension })
  const executor = createMainCapabilityExecutorRegistry({
    resolveCanvasReadPort: async () => ({ read: async () => ({}) }),
    resolveTimelineWritePort: async () => ({ write: async (request) => executeTimelineWriteTarget({ ...request, projectId: 'project-a', assertCurrent: () => undefined } as unknown as TimelineWriteTargetExecution) }),
  } as Parameters<typeof createMainCapabilityExecutorRegistry>[0])
  const timelineWrite = createPiTimelineWriteTransportAdapter({ registry, session: registry.openProjectSession(owner, binding), requestId: 'request', executor })
  const lane = createLaneExtendedDesktopPorts({ binding, timelineWrite, generation: () => undefined, receipts: { read: () => null } } as unknown as LaneExtendedDesktopPortsInput)
  const signal = new AbortController().signal
  const call = { toolName: 'edit_timeline', toolCallId: 'call-1', args: { baseRevision: timelineRevision(timeline()), summary: '剪一下', operations } }
  const tool = lane.tools.find(({ name }) => name === call.toolName)!
  await lane.toolLifecycle.prepare(call, signal)
  await lane.toolLifecycle.approved(call, async () => undefined)
  return tool.execute(call.args, { toolCallId: call.toolCallId, signal })
}

const edit = async (operations: unknown[]) => {
  const outcome = await callTool(operations)
  if (!outcome.ok) throw new Error(JSON.stringify(outcome))
  return JSON.parse(outcome.text) as Record<string, unknown>
}

beforeEach(() => {
  useWorkbenchStore.setState({
    timeline: loadTimeline({ version: 1, fps: 30, tracks: [{ type: 'video', clips: [video('a', 0, 240, 450), video('b', 240, 360, 150), video('c', 360, 480, 450, 300)] }],
      textClips: [{ id: 'title', style: 'title', text: '归途', startFrame: 0, endFrame: 30 }, { id: 'caption', style: 'caption', text: '旧字幕', startFrame: 250, endFrame: 290 }] }).timeline,
    timelineHistory: createTimelineHistory(),
  })
  useGenerationCanvasStore.setState({ nodes: [shot('a'), shot('b'), shot('c'), shot('d'), shot('short'), shot('s', 'audio')], edges: [] })
})

/** 被拒时模型读到的那句话；顺带确认时间轴一处没动。 */
async function refusal(operations: unknown[]): Promise<string> {
  const before = timelineRevision(timeline())
  const outcome = await callTool(operations)
  expect(timelineRevision(timeline())).toBe(before)
  expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toHaveLength(0)
  if (outcome.ok) throw new Error(`没有拒绝：${outcome.text}`)
  return JSON.stringify(outcome)
}

describe('place', () => {
  it('把备选的前 3 秒接到片尾，回执说清落在哪', async () => {
    const receipt = await edit([{ kind: 'place', items: [{ sourceId: 'node-d', sourceEndFrame: 90 }] }])
    const added = timeline().tracks.flatMap((track) => track.clips).at(-1)
    expect(added).toMatchObject({ sourceNodeId: 'node-d', url: 'nomi-local://asset/project-a/d.mp4', startFrame: 480, endFrame: 570, offsetStartFrame: 0, offsetEndFrame: 360 })
    expect(clips().slice(0, 3)).toEqual(['clip-a 0-240', 'clip-b 240-360', 'clip-c 360-480'])
    expect(receipt).toMatchObject({ ok: true, applied: true, timelineId: 'main', totalFrames: 570,
      changed: [{ op: 'place', clipId: added?.id, sourceId: 'node-d', startFrame: 480, endFrame: 570 }] })
  })

  it('有一个来源找不到、一个还没生成：整批不动，两个一次点名', async () => {
    useGenerationCanvasStore.setState({ nodes: [shot('d'), shot('e', 'video', { status: 'idle', result: undefined })] })
    await refusal([{ kind: 'place', items: [{ sourceId: 'node-d' }, { sourceId: 'node-x' }, { sourceId: 'node-e' }] }])
  })
})
