// 从模型那扇门进：写一条 edit_timeline，看时间轴真的变成什么样、模型读到什么回执。只有列素材库和打开媒体文件这两步是替身。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { openLane } from './laneHost.mjs'
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority } from '../capabilityCore/canvasReadSurfaceRegistry'
import { openAndCommit } from '../capabilityCore/canvasReadSurfaceTestSupport'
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

const LENGTHS: Record<string, number> = { a: 15, b: 5, c: 15, d: 15, e: 15, f: 15, short: 3, s: 12 }
const secondsOf = (url: string) => LENGTHS[/\/([a-z]+)\.\w+$/.exec(url)?.[1] ?? ''] ?? null
vi.mock('../../src/media/videoDurationProbe', () => ({
  readVideoMetadata: async (url: string) => { const durationSeconds = secondsOf(url); return durationSeconds ? { durationSeconds, aspectRatio: 16 / 9 } : null },
  readImageAspectRatio: async (url: string) => url.includes('gone') ? null : 16 / 9,
}))
const SOUND = { id: 'asset-9', name: '雨声.mp3', kind: 'audio', projectId: 'project-a', renderUrl: 'nomi-local://asset/project-a/s.mp3', relativePath: 'assets/s.mp3',
  dto: { id: 'asset-9', name: '雨声.mp3', projectId: 'project-a', data: { mediaType: 'audio', url: 'nomi-local://asset/project-a/s.mp3', relativePath: 'assets/s.mp3' } } }
vi.mock('../../src/workbench/timeline/agent/mediaToolCall', async (original) => ({ ...await original<object>(), projectMediaAssets: async () => [SOUND] }))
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

async function timelinePorts() {
  const owners = createSurfaceOwnerAuthority()
  const owner = owners.capture({ contents: {}, frame: {}, webContentsId: 1, processId: 2, frameRoutingId: 3, origin: 'file://', isLive: () => true })
  let sequence = 0
  const registry = createCanvasReadSurfaceRegistry({ ownerAuthority: owners, randomId: () => `id-${++sequence}`, resolveProjectIdentity: async () => ({
    projectId: 'project-a', immutableProjectUuid: '00000000-0000-4000-8000-000000000001', projectGeneration: 1, canonicalRootPath: '/p', canonicalRootDigest: 'root' }) })
  const suspension = registry.suspend(owner, { surfaceInstanceId: 'surface' })
  const { binding } = await openAndCommit(registry, owner, { projectId: 'project-a', suspension })
  const executor = createMainCapabilityExecutorRegistry({
    resolveCanvasReadPort: async () => ({ read: async () => ({}) }),
    resolveTimelineWritePort: async () => ({ write: async (request) => executeTimelineWriteTarget({ ...request, projectId: 'project-a', assertCurrent: () => undefined } as unknown as TimelineWriteTargetExecution) }),
  } as Parameters<typeof createMainCapabilityExecutorRegistry>[0])
  const timelineWrite = createPiTimelineWriteTransportAdapter({ registry, session: registry.openProjectSession(owner, binding), requestId: 'request', executor })
  const phase4 = {
    tryExecuteRead: async ({ args: { assetId } }: { args: { assetId: string } }) => ({
      ok: false, code: 'media_not_found', message: `Canvas shot: write ${assetId} as sourceId in edit_timeline.`,
    }),
  }
  return createLaneExtendedDesktopPorts({ binding, timelineWrite, phase4, generation: () => undefined, receipts: { read: () => null } } as unknown as LaneExtendedDesktopPortsInput)
}

let calls = 0
async function callTool(operations: unknown[]) {
  const lane = await timelinePorts()
  const signal = new AbortController().signal
  const call = { toolName: 'edit_timeline', toolCallId: `call-${++calls}`, args: { baseRevision: timelineRevision(timeline()), summary: '剪一下', operations } }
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
  const { message, issues } = outcome.failure
  // 句子里已经说全了，不再跟一行「哪个字段不对」。
  expect(issues).toBeUndefined()
  expect(message).toMatch(/^Nothing was changed\. Operation \d+ \(.+\): .+ Next: /)
  return message
}

describe('place', () => {
  it('同一条消息查六镜都未命中，下一次请求收到六条指引，照着把六镜放上时间轴', async ({ onTestFinished }) => {
    const nodes = [...'abcdef'].map(letter => shot(letter))
    useGenerationCanvasStore.setState({ nodes })
    useWorkbenchStore.setState({ timeline: loadTimeline({ version: 1, fps: 30, tracks: [], textClips: [] }).timeline })
    const projectDir = makeTempDir('nomi-lookup-batch-')
    onTestFinished(() => cleanupTestTemp(projectDir))
    const lookups = nodes.map(({ id }) => ({ id: `lookup-${id}`, name: 'look_at_media', arguments: { assetId: id } }))
    const http = await createHttpFixture([
      { type: 'tool', calls: lookups },
      { type: 'tool', calls: [{ id: 'place', name: 'edit_timeline', arguments: {
        baseRevision: timelineRevision(timeline()), summary: '按顺序排好六镜',
        operations: [{ kind: 'place', items: nodes.map(({ id }) => ({ sourceId: id, sourceEndFrame: 60 })) }],
      } }] },
      { type: 'text', text: 'done' },
    ])
    onTestFinished(http.close)
    const ports = await timelinePorts()
    const lane = await openLane({ projectDir, fetch: globalThis.fetch, systemPrompt: 'Edit the timeline.',
      model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
      tools: ports.tools.filter(tool => ['look_at_media', 'edit_timeline'].includes(tool.name)), toolLifecycle: ports.toolLifecycle })
    onTestFinished(() => lane.close())
    await lane.execute({ kind: 'prompt', text: '把六个镜头按顺序剪到时间轴上。' })
    expect(http.requests).toHaveLength(3)
    const messages = http.requests[1]!.body.messages as { role: string; tool_call_id?: string; content: string }[]
    expect(messages.filter(message => message.role === 'tool')).toMatchObject(lookups.map(({ id, arguments: { assetId } }) => ({
      tool_call_id: id, content: expect.stringContaining(`write ${assetId} as sourceId in edit_timeline`),
    })))
    expect(timeline().tracks.flatMap(track => track.clips.map(clip => clip.sourceNodeId))).toEqual(nodes.map(node => node.id))
  }, 60_000)

  it('把备选的前 3 秒接到片尾，回执说清落在哪', async () => {
    const receipt = await edit([{ kind: 'place', items: [{ sourceId: 'node-d', sourceEndFrame: 90 }] }])
    const added = timeline().tracks.flatMap((track) => track.clips).at(-1)
    expect(added).toMatchObject({ sourceNodeId: 'node-d', url: 'nomi-local://asset/project-a/d.mp4', startFrame: 480, endFrame: 570, offsetStartFrame: 0, offsetEndFrame: 360 })
    expect(clips().slice(0, 3)).toEqual(['clip-a 0-240', 'clip-b 240-360', 'clip-c 360-480'])
    expect(receipt).toMatchObject({ ok: true, applied: true, timelineId: 'main', totalFrames: 570,
      changed: [{ op: 'place', clipId: added?.id, sourceId: 'node-d', startFrame: 480, endFrame: 570 }] })
  })

  it('六个镜头按顺序上空时间轴：首尾相接，各带各的字幕，回执不说漏了谁', async () => {
    const letters = ['a', 'b', 'c', 'd', 'e', 'f']
    useWorkbenchStore.setState({ timeline: loadTimeline({ version: 1, fps: 30, tracks: [], textClips: [] }).timeline })
    useGenerationCanvasStore.setState({ nodes: letters.map((letter, index) => shot(letter, 'video', { meta: { subtitle: `第 ${index + 1} 句` } })) })
    const receipt = await edit([{ kind: 'place', items: letters.map((letter) => ({ sourceId: `node-${letter}`, sourceEndFrame: 60 })) }])
    expect(timeline().tracks.flatMap((track) => track.clips).map(({ sourceNodeId, startFrame, endFrame }) => `${sourceNodeId} ${startFrame}-${endFrame}`))
      .toEqual(letters.map((letter, index) => `node-${letter} ${index * 60}-${index * 60 + 60}`))
    expect(texts()).toEqual(letters.map((_letter, index) => `第 ${index + 1} 句 ${index * 60}-${index * 60 + 60}`))
    expect(receipt).toMatchObject({ totalFrames: 360, revision: timelineRevision(timeline()) })
    expect(JSON.stringify(receipt)).not.toContain('not on the timeline')
  })

  it('插到回望前面：后面的镜头和它的字幕一起让位，回执说清谁动了', async () => {
    const later = { id: 'later', style: 'caption', text: '回望', startFrame: 400, endFrame: 460 }
    useWorkbenchStore.setState({ timeline: loadTimeline({ ...timeline(), textClips: [...timeline().textClips, later] }).timeline })
    const receipt = await edit([{ kind: 'place', beforeClipId: 'clip-c', items: [{ sourceId: 'node-d', sourceStartFrame: 30, sourceEndFrame: 120 }] }])
    expect(clips().filter((clip) => clip.startsWith('clip-c') || clip.includes('360-'))).toEqual([expect.stringMatching(/ 360-450$/), 'clip-c 450-570'])
    expect(texts()).toEqual(['归途 0-30', '旧字幕 250-290', '回望 490-550'])
    expect(receipt).toMatchObject({ pushed: [{ clipId: 'clip-c', startFrame: 450, wasStartFrame: 360 }], captionsMoved: [{ clipId: 'later', startFrame: 490, wasStartFrame: 400 }] })
  })

  it('图片和视频混着插：排在同一个先后里，图片也被推开', async () => {
    useGenerationCanvasStore.setState({ nodes: [shot('d'), shot('p', 'image')] })
    await edit([{ kind: 'place', items: [{ sourceId: 'node-p', sourceEndFrame: 45, clipId: 'still' }, { sourceId: 'node-d', sourceEndFrame: 60, clipId: 'tail' }] }])
    const receipt = await edit([{ kind: 'place', beforeClipId: 'still', items: [{ sourceId: 'node-d', sourceEndFrame: 30, clipId: 'inserted' }] }])
    expect(clips()).toEqual(expect.arrayContaining(['inserted 480-510', 'still 510-555', 'tail 555-615']))
    expect(receipt).toMatchObject({ pushed: expect.arrayContaining([expect.objectContaining({ clipId: 'still', startFrame: 510 })]) })
  })

  it('旁白默认从头放，写了起点就从那里放；别的一处不动', async () => {
    await edit([{ kind: 'place', items: [{ sourceId: 'node-s', sourceEndFrame: 90, clipId: 'opening' }] }])
    await edit([{ kind: 'place', startFrame: 390, items: [{ sourceId: 'node-s', sourceEndFrame: 90, clipId: 'closing' }] }])
    expect(clips()).toEqual(['clip-a 0-240', 'clip-b 240-360', 'clip-c 360-480', 'opening 0-90', 'closing 390-480'])
  })

  it('那里已经有声音：不盖掉、不推开，拒绝并给出第一个放得下的位置', async () => {
    await edit([{ kind: 'place', items: [{ sourceId: 'node-s', sourceEndFrame: 90, clipId: 'opening' }] }])
    useWorkbenchStore.setState({ timelineHistory: createTimelineHistory() })
    const said = await refusal([{ kind: 'place', startFrame: 60, items: [{ sourceId: 'node-s', sourceEndFrame: 60 }] }])
    expect(said).toContain('opening (0-90)')
    expect(said).toContain('write startFrame 90')
  })

  it('有一个来源找不到、一个还没生成：整批不动，两个按写的先后一次点名', async () => {
    useGenerationCanvasStore.setState({ nodes: [shot('d'), shot('e', 'video', { status: 'idle', result: undefined })] })
    const said = await refusal([{ kind: 'place', items: [{ sourceId: 'node-d' }, { sourceId: 'node-x' }, { sourceId: 'node-e' }] }])
    expect(said).toMatch(/Operation 1 \(place\): No shot or asset is called node-x\. Next: .*Operation 1 \(place\): node-e has no finished picture/)
  })

  // 视频没出、首帧图出好了：说出哪张能先放，照它写就放得上去。角色图、别的镜头的首帧图、没出好的首帧图都不提。
  it('视频还没出、首帧图有了：点出那张图，照着写就占住这一镜', async () => {
    const notReady = { status: 'idle' as const, result: undefined }
    const frame = { meta: { storyboardKeyframe: true } }
    const from = (letter: string, target: string, mode: 'first_frame' | 'reference' = 'first_frame') => ({ id: `${letter}-${target}`, source: `node-${letter}`, target: `node-${target}`, mode })
    useGenerationCanvasStore.setState({
      nodes: [
        shot('who', 'image', { categoryId: 'characters' }), shot('ref', 'image'), shot('pf', 'image', { ...frame }), shot('qf', 'image', { ...frame, ...notReady }),
        shot('p', 'video', { shotIndex: 1, ...notReady }), shot('q', 'video', { shotIndex: 2, ...notReady }),
      ],
      edges: [from('who', 'p'), from('ref', 'p', 'reference'), from('pf', 'p'), from('who', 'q'), from('qf', 'q')],
    })
    const said = await refusal([{ kind: 'place', items: [{ sourceId: 'node-p' }, { sourceId: 'node-q' }] }])
    expect(said).toMatch(/node-p has no finished picture, video or sound\. Next: write node-pf to hold its place/)
    expect(said).toMatch(/node-q has no finished picture, video or sound\. Next: generate it first/)
    expect(said).not.toMatch(/node-(who|ref|qf)/)
    await edit([{ kind: 'place', items: [{ sourceId: 'node-pf', clipId: 'held' }] }])
    expect(clips()).toContain('held 480-570')
  })

  it('要的那一段超出素材：说清素材有多长', async () => {
    expect(await refusal([{ kind: 'place', items: [{ sourceId: 'node-short', sourceEndFrame: 120 }] }])).toContain('node-short has 90 frames')
  })

  it.each([['版本编号', 'node-d-r1', 'd'], ['镜头:版本', 'node-d:node-d-r1', 'd'], ['素材编号', 'asset-9', 's'], ['素材路径', 'asset:assets/s.mp3', 's']])('来源写成%s也认', async (_name, sourceId, letter) => {
    await edit([{ kind: 'place', items: [{ sourceId, sourceEndFrame: 30, clipId: 'new' }] }])
    expect(timeline().tracks.flatMap((track) => track.clips).find(({ id }) => id === 'new')?.url).toMatch(new RegExp(`/${letter}\\.mp[34]$`))
  })
})

describe('拒绝时一次说全', () => {
  it('两步点了不存在的编号：两步都点名，没错的那步不提', async () => {
    const said = await refusal([
      { kind: 'move', clipId: 'ghost-1', startFrame: 0 },
      { kind: 'trim', clipId: 'clip-a', edge: 'right', deltaFrame: -30 },
      { kind: 'remove', clipIds: ['ghost-2'] },
      { kind: 'replace', clipId: 'ghost-3', sourceId: 'node-d' },
    ])
    expect(said.match(/Operation \d+ \(/g)).toEqual(['Operation 1 (', 'Operation 3 (', 'Operation 4 ('])
    expect(said).toMatch(/ghost-1.*ghost-2.*ghost-3/)
  })

  it('来源不对和编号不对一起说；要等前面那步才有的编号，不算找不到', async () => {
    const said = await refusal([
      { kind: 'place', items: [{ sourceId: 'node-x', clipId: 'new' }] },
      { kind: 'move', clipId: 'new', beforeClipId: 'clip-a' },
      { kind: 'clip-audio', clipId: 'ghost', audio: { muted: true } },
    ])
    expect(said.match(/Operation \d+ \(/g)).toEqual(['Operation 1 (', 'Operation 3 ('])
  })

  it('整批做完才看出压着了：只说压着，后面做过的步骤不当成错', async () => {
    const said = await refusal([
      { kind: 'place', startFrame: 0, items: [{ sourceId: 'node-s', sourceEndFrame: 60, clipId: 'one' }] },
      { kind: 'place', startFrame: 30, items: [{ sourceId: 'node-s', sourceEndFrame: 60, clipId: 'two' }] },
      { kind: 'remove', clipIds: ['caption'] },
    ])
    expect(said.match(/Operation \d+ \(/g)).toEqual(['Operation 2 ('])
  })
})

describe('move', () => {
  it('回望挪到开场前面：只写在谁前面，不算帧', async () => {
    const receipt = await edit([{ kind: 'move', clipId: 'clip-c', beforeClipId: 'clip-a' }])
    expect(clips()).toEqual(['clip-c 0-120', 'clip-a 120-360', 'clip-b 360-480'])
    expect(receipt).toMatchObject({ changed: [{ op: 'move', clipId: 'clip-c', startFrame: 0 }], pushed: [{ clipId: 'clip-a', startFrame: 120 }, { clipId: 'clip-b', startFrame: 360 }] })
  })

  it.each([['都写了', { beforeClipId: 'clip-a', startFrame: 0 }], ['都没写', {}]])('两种位置%s：拒绝', async (_name, position) => {
    await expect(callTool([{ kind: 'move', clipId: 'clip-c', ...position }])).rejects.toThrow('write exactly one of beforeClipId and startFrame')
    expect(clips()).toEqual(['clip-a 0-240', 'clip-b 240-360', 'clip-c 360-480'])
  })

  it('同一批里中间一步压着、最后不压：不拒绝', async () => {
    await edit([{ kind: 'place', items: [{ sourceId: 'node-s', sourceEndFrame: 90, clipId: 'old' }] }])
    await edit([{ kind: 'place', items: [{ sourceId: 'node-s', sourceStartFrame: 90, sourceEndFrame: 180, clipId: 'new' }] }, { kind: 'remove', clipIds: ['old'] }])
    expect(clips()).toEqual(['clip-a 0-240', 'clip-b 240-360', 'clip-c 360-480', 'new 0-90'])
  })
})

describe('replace', () => {
  const only = (id: string) => timeline().tracks.flatMap((track) => track.clips).find((clip) => clip.id === id)
  it('近景换成备选：位置和长度不动，字幕不动，回执说清多出几帧没放进来', async () => {
    const receipt = await edit([{ kind: 'replace', clipId: 'clip-b', sourceId: 'node-d' }])
    expect(clips()).toEqual(['clip-a 0-240', 'clip-b 240-360', 'clip-c 360-480'])
    expect(only('clip-b')).toMatchObject({ sourceNodeId: 'node-d', url: shot('d').result?.url, frameCount: 450, offsetStartFrame: 0, offsetEndFrame: 330 })
    expect(texts()).toEqual(['归途 0-30', '旧字幕 250-290'])
    expect(receipt).toMatchObject({ changed: [{ op: 'replace', clipId: 'clip-b', sourceId: 'node-d', startFrame: 240, endFrame: 360 }], notes: ['End of the new source left out, because a replaced clip keeps its length (1): clip-b 330 frames'] })
    expect(receipt).not.toHaveProperty('pushed')
  })

  it('同一条素材换一段放，调好的音量和取景还在', async () => {
    await edit([{ kind: 'clip-audio', clipId: 'clip-a', audio: { gainDb: -6 } }, { kind: 'clip-framing', clipId: 'clip-a', framing: { fit: 'cover' } }])
    await edit([{ kind: 'replace', clipId: 'clip-a', sourceStartFrame: 210 }])
    expect(only('clip-a')).toMatchObject({ startFrame: 0, endFrame: 240, offsetStartFrame: 210, offsetEndFrame: 0, audio: { gainDb: -6 }, framing: { fit: 'cover' } })
  })

  it('视频换成图片、再换回视频：都在原来的位置', async () => {
    const still = shot('d', 'image')
    useGenerationCanvasStore.setState({ nodes: [shot('a'), { ...still, id: 'node-p' }] })
    await edit([{ kind: 'replace', clipId: 'clip-b', sourceId: 'node-p' }])
    expect(only('clip-b')).toMatchObject({ type: 'image', startFrame: 240, endFrame: 360 })
    await edit([{ kind: 'replace', clipId: 'clip-b', sourceId: 'node-a', sourceStartFrame: 30 }])
    expect(only('clip-b')).toMatchObject({ type: 'video', startFrame: 240, endFrame: 360, offsetStartFrame: 30 })
    expect(texts()).toEqual(['归途 0-30', '旧字幕 250-290'])
  })

  it('90 帧的素材放不满 120 帧：拒绝，说清差 30 帧和怎么改；照着改就成', async () => {
    const before = timeline()
    expect(await refusal([{ kind: 'replace', clipId: 'clip-b', sourceId: 'node-short' }])).toMatch(/90 frames .* 30 short\. .*trim clip-b on the right by deltaFrame -30/)
    expect(timeline()).toBe(before)
    await edit([{ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -30 }, { kind: 'replace', clipId: 'clip-b', sourceId: 'node-short' }])
    expect(only('clip-b')).toMatchObject({ sourceNodeId: 'node-short', startFrame: 240, endFrame: 330 })
  })

  it('起点太靠后：说最晚能从哪一帧放起', async () => {
    expect(await refusal([{ kind: 'replace', clipId: 'clip-b', sourceId: 'node-d', sourceStartFrame: 400 }])).toContain('write sourceStartFrame 330 or lower')
  })

  it('声音换画面：拒绝，指到放上去那个操作', async () => {
    expect(await refusal([{ kind: 'replace', clipId: 'clip-b', sourceId: 'node-s' }])).toContain('use place to add it')
  })

  it('来源和起点都没写：拒绝', async () => {
    await expect(callTool([{ kind: 'replace', clipId: 'clip-b' }])).rejects.toThrow('write sourceId, sourceStartFrame or both')
  })
})
