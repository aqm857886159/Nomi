// 从模型那扇门进的一条时间轴通道：真的工具、真的审批次序、真的渲染端读口和写口。只有项目登记是替身。
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority } from '../../electron/capabilityCore/canvasReadSurfaceRegistry'
import { openAndCommit } from '../../electron/capabilityCore/canvasReadSurfaceTestSupport'
import { createMainCapabilityExecutorRegistry } from '../../electron/capabilityCore/capabilityExecutorRegistry'
import { createPiTimelineReadTransportAdapter, createPiTimelineWriteTransportAdapter } from '../../electron/capabilityCore/timelineTransportAdapters'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { createTimelineHistory } from '../../src/workbench/history/historyMiddleware'
import { executeTimelineWriteTarget, type TimelineWriteTargetExecution } from '../../src/workbench/timeline/agent/timelineCapabilityTarget'
import { readTimelineSurface } from '../../src/workbench/timeline/agent/timelineFilm'
import { loadTimeline } from '../../src/workbench/timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { createLaneEditMemory } from '../../electron/agentLane/laneEditMemory'
import { createLaneExtendedDesktopPorts, type LaneExtendedDesktopPortsInput } from '../../electron/agentLane/laneExtendedDesktopPorts'
import { laneFailureOfThrown } from '../../electron/shared/agentLane/laneToolContract'
import { LaneDomainFailure, type LaneToolDescriptor, type LaneToolOutcome } from '../../electron/agentLane/laneRuntimePort'
import { createTimelineLaneTools } from '../../electron/agentLane/laneTimelineTools'

export const shot = (letter: string, type: 'video' | 'audio' | 'image' = 'video', extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id: `node-${letter}`, title: letter, kind: type, categoryId: type === 'audio' ? 'audio' : 'shots', status: 'success', position: { x: 0, y: 0 },
  result: { id: `node-${letter}-r1`, type, url: `nomi-local://asset/project-a/${letter}.${type === 'audio' ? 'mp3' : 'mp4'}`, createdAt: 1 }, ...extra,
})
const video = (letter: string, startFrame: number, endFrame: number, frameCount: number, offsetStartFrame = 0) => ({
  id: `clip-${letter}`, type: 'video', sourceNodeId: `node-${letter}`, label: letter, url: `nomi-local://asset/project-a/${letter}.mp4`,
  startFrame, endFrame, frameCount, offsetStartFrame, offsetEndFrame: frameCount - offsetStartFrame - (endFrame - startFrame),
})

/** 三段视频首尾相接、一个标题、一条字幕，撤销历史是空的。 */
export function seedTimeline(): void {
  useWorkbenchStore.setState({
    timeline: loadTimeline({ version: 1, fps: 30, tracks: [{ type: 'video', clips: [video('a', 0, 240, 450), video('b', 240, 360, 150), video('c', 360, 480, 450, 300)] }],
      textClips: [{ id: 'title', style: 'title', text: '归途', startFrame: 0, endFrame: 30 }, { id: 'caption', style: 'caption', text: '旧字幕', startFrame: 250, endFrame: 290 }] }).timeline,
    timelineHistory: createTimelineHistory(),
  })
  useGenerationCanvasStore.setState({ nodes: [shot('a'), shot('b'), shot('c'), shot('d'), shot('short'), shot('s', 'audio')], edges: [] })
}

export const timeline = () => useWorkbenchStore.getState().timeline
export const clips = () => timeline().tracks.flatMap((track) => track.clips).map(({ id, startFrame, endFrame }) => `${id} ${startFrame}-${endFrame}`)
export const texts = () => timeline().textClips.map(({ text, startFrame, endFrame }) => `${text} ${startFrame}-${endFrame}`)

// 调用编号在整个项目里各不相同，和真模型给的一样。
let calls = 0

/** 打开一条对话。`beside` 是和时间轴工具并排的别的工具（画布、文稿），`extra` 是别的读口（看素材）。 */
export async function openTimelineLane(beside: readonly LaneToolDescriptor[] = [], extra: object = {}) {
  const owners = createSurfaceOwnerAuthority()
  const owner = owners.capture({ contents: {}, frame: {}, webContentsId: 1, processId: 2, frameRoutingId: 3, origin: 'file://', isLive: () => true })
  let sequence = 0
  let readable = true
  const registry = createCanvasReadSurfaceRegistry({ ownerAuthority: owners, randomId: () => `id-${++sequence}`, resolveProjectIdentity: async () => ({
    projectId: 'project-a', immutableProjectUuid: '00000000-0000-4000-8000-000000000001', projectGeneration: 1, canonicalRootPath: '/p', canonicalRootDigest: 'root' }) })
  const { binding } = await openAndCommit(registry, owner, { projectId: 'project-a', suspension: registry.suspend(owner, { surfaceInstanceId: 'surface' }) })
  const executor = createMainCapabilityExecutorRegistry({
    resolveCanvasReadPort: async () => ({ read: async () => ({}) }),
    resolveTimelineReadPort: async () => ({ read: async ({ input, signal }) => {
      if (!readable) throw new Error('读不到')
      return readTimelineSurface({ input: input as Parameters<typeof readTimelineSurface>[0]['input'], projectId: 'project-a', signal })
    } }),
    resolveTimelineWritePort: async () => ({ write: async (request) => executeTimelineWriteTarget({ ...request, projectId: 'project-a', assertCurrent: () => undefined } as unknown as TimelineWriteTargetExecution) }),
  })
  const shared = { registry, session: registry.openProjectSession(owner, binding), requestId: 'request', executor }
  const timelineRead = createPiTimelineReadTransportAdapter(shared)
  const memory = createLaneEditMemory()
  const ports = createLaneExtendedDesktopPorts({ ...extra, binding, memory, timelineRead, timelineWrite: createPiTimelineWriteTransportAdapter(shared),
    generation: () => undefined, receipts: { read: () => null } } as unknown as LaneExtendedDesktopPortsInput)
  const tools = [...createTimelineLaneTools({ read: async ({ operation, ...args }, { toolCallId, signal }) => {
    const decision = await timelineRead.tryExecute({ toolCallId, toolName: operation, args }, signal)
    if (!decision?.ok) throw new Error(decision?.code)
    return decision.result
  } }), ...beside, ...ports.tools].map(memory.watch)
  const { signal } = new AbortController()
  return {
    tools, toolLifecycle: ports.toolLifecycle,
    /** 时间轴这会儿读得到、读不到。 */
    setReadable(value: boolean) { readable = value },
    /** 照真实的次序走一次：预检、批准、执行、收尾。同一个 turnId 就是同一轮。 */
    async call(toolName: string, args: unknown = {}, turnId = 'turn-1'): Promise<LaneToolOutcome> {
      const call = { toolName, toolCallId: `call-${++calls}`, args }
      try {
        await ports.toolLifecycle.prepare(call, signal)
        await ports.toolLifecycle.approved(call, async () => undefined, { turnId } as Parameters<typeof ports.toolLifecycle.approved>[2])
        return await tools.find(({ name }) => name === toolName)!.execute(args, { toolCallId: call.toolCallId, signal })
      } catch (error) {
        if (error instanceof LaneDomainFailure) return { ok: false, failure: laneFailureOfThrown(toolName, error) }
        throw error
      } finally { ports.toolLifecycle.settled(call) }
    },
  }
}
