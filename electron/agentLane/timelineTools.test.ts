// 从模型那扇门进：调一个改时间轴的工具，看时间轴真的变成什么样、模型读到什么回执、被拒时读到哪句话。只有列素材库和打开媒体文件这两步是替身。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { executeTimelineWriteTarget, type TimelineWriteTargetExecution } from '../../src/workbench/timeline/agent/timelineCapabilityTarget'
import { viewedAspect } from '../../src/workbench/timeline/composition'
import { editTimeline, timelineRevision } from '../../src/workbench/timeline/kernel/timelineKernel'
import { loadTimeline, saveTimeline } from '../../src/workbench/timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import type { z } from 'zod'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { openLane } from './laneHost.mjs'
import { toPublishedJsonSchema } from '../shared/agentCapabilities/modelVisibleJsonSchema'
import { issuesFromZod, renderToolInputIssue } from '../shared/agentLane/toolInputIssues'
import { timelineEditPlanModelSchema, timelineEditPlanSchema } from '../shared/agentCapabilities/timelineRead'
import { TIMELINE_RECEIPT_LIMIT } from '../shared/agentCapabilities/timelineWrite'
import { TIMELINE_TOOLS, type TimelineToolName } from '../shared/timeline/timelineTools'
import { clips, openTimelineLane, seedTimeline, shot, texts, timeline } from '../../tests/setup/timelineLane'

const LENGTHS: Record<string, number> = { a: 15, b: 5, c: 15, d: 15, e: 15, f: 15, short: 3, exact: 4, s: 12, alt: 4 }
const secondsOf = (url: string) => LENGTHS[/\/([a-z]+)\.\w+$/.exec(url)?.[1] ?? ''] ?? null
vi.mock('../../src/media/videoDurationProbe', () => ({
  readVideoMetadata: async (url: string) => { const durationSeconds = secondsOf(url); return durationSeconds ? { durationSeconds, aspectRatio: 16 / 9 } : null },
  readImageAspectRatio: async (url: string) => url.includes('gone') ? null : 16 / 9,
}))
const SOUND = { id: 'asset-9', name: '雨声.mp3', kind: 'audio', projectId: 'project-a', renderUrl: 'nomi-local://asset/project-a/s.mp3', relativePath: 'assets/s.mp3',
  dto: { id: 'asset-9', name: '雨声.mp3', projectId: 'project-a', data: { mediaType: 'audio', url: 'nomi-local://asset/project-a/s.mp3', relativePath: 'assets/s.mp3' } } }
vi.mock('../../src/workbench/timeline/agent/mediaToolCall', async (original) => ({ ...await original<object>(), projectMediaAssets: async () => [SOUND] }))
vi.mock('../../src/media/audioDurationProbe', () => ({ readAudioDurationSeconds: async (url: string) => secondsOf(url) }))

type Args<T extends TimelineToolName> = z.input<(typeof TIMELINE_TOOLS)[T]['schema']>
type Receipt = { changed: { op: string; clipId: string; startFrame: number; endFrame: number }[]; notes?: string[] }
/** 做成了的一次，交回回执。 */
async function edit<T extends TimelineToolName>(tool: T, args: Args<T>, lane?: Awaited<ReturnType<typeof openTimelineLane>>): Promise<Receipt> {
  const outcome = await (lane ?? await openTimelineLane()).call(tool, args)
  if (!outcome.ok) throw new Error(JSON.stringify(outcome))
  return JSON.parse(outcome.text) as Receipt
}
/** 被拒的一次，交回模型读到的那句话；顺带确认时间轴一处没动。 */
async function refusal<T extends TimelineToolName>(tool: T, args: Args<T>): Promise<string> {
  const [before, undoable] = [timelineRevision(timeline()), useWorkbenchStore.getState().timelineHistory.entries.pastStates.length]
  const outcome = await (await openTimelineLane()).call(tool, args)
  expect([timelineRevision(timeline()), useWorkbenchStore.getState().timelineHistory.entries.pastStates.length]).toEqual([before, undoable])
  if (outcome.ok) throw new Error(`没有拒绝：${outcome.text}`)
  const { message, issues } = outcome.failure
  // 句子里已经说全了，不再跟一行「哪个字段不对」。
  expect(issues).toBeUndefined()
  expect(message).toMatch(/^Nothing was changed\. .+ Next: /)
  return message.slice('Nothing was changed. '.length)
}
const item = (id: string) => timeline().tracks.flatMap((track) => track.clips).find((clip) => clip.id === id)
/** 放一段旁白，交回它的编号。 */
const narration = async (startFrame?: number) => (await edit('add_clips', { clips: [{ sourceId: 'node-s', sourceEndFrame: 90, startFrame }] })).changed[0].clipId
const START = ['clip-a 0-240', 'clip-b 240-360', 'clip-c 360-480']
beforeEach(seedTimeline)

describe('add_clips', () => {
  it('备选的前 3 秒接到片尾，回执说清落在哪', async () => {
    const receipt = await edit('add_clips', { clips: [{ sourceId: 'node-d', sourceEndFrame: 90 }] })
    const added = timeline().tracks.flatMap((track) => track.clips).at(-1)
    expect(added).toMatchObject({ sourceNodeId: 'node-d', url: 'nomi-local://asset/project-a/d.mp4', startFrame: 480, endFrame: 570, offsetStartFrame: 0, offsetEndFrame: 360 })
    expect(clips().slice(0, 3)).toEqual(START)
    expect(receipt).toMatchObject({ ok: true, applied: true, timelineId: 'main', totalFrames: 570, durationSeconds: 19, changed: [{ op: 'place', clipId: added?.id, sourceId: 'node-d', startFrame: 480, endFrame: 570, time: '16.00–19.00 s' }] })
  })

  it('六个镜头按顺序上空时间轴：首尾相接，各带各的字幕，回执不说漏了谁', async () => {
    const letters = ['a', 'b', 'c', 'd', 'e', 'f']
    useWorkbenchStore.setState({ timeline: loadTimeline({ version: 1, fps: 30, tracks: [], textClips: [] }).timeline })
    useGenerationCanvasStore.setState({ nodes: letters.map((letter, index) => shot(letter, 'video', { meta: { subtitle: `第 ${index + 1} 句` } })) })
    const receipt = await edit('add_clips', { clips: letters.map((letter) => ({ sourceId: `node-${letter}`, sourceEndFrame: 60 })) })
    expect(timeline().tracks.flatMap((track) => track.clips).map(({ sourceNodeId, startFrame, endFrame }) => `${sourceNodeId} ${startFrame}-${endFrame}`))
      .toEqual(letters.map((letter, index) => `node-${letter} ${index * 60}-${index * 60 + 60}`))
    expect(texts()).toEqual(letters.map((_letter, index) => `第 ${index + 1} 句 ${index * 60}-${index * 60 + 60}`))
    expect(receipt).toMatchObject({ totalFrames: 360, revision: timelineRevision(timeline()) })
    expect(JSON.stringify(receipt)).not.toContain('not on the timeline')
  })

  it('同一条消息查六镜都未命中，下一次请求收到六条指引，照着把六镜放上时间轴', async ({ onTestFinished }) => {
    const nodes = [...'abcdef'].map((letter) => shot(letter))
    useGenerationCanvasStore.setState({ nodes })
    useWorkbenchStore.setState({ timeline: loadTimeline({ version: 1, fps: 30, tracks: [], textClips: [] }).timeline })
    const projectDir = makeTempDir('nomi-lookup-batch-')
    onTestFinished(() => cleanupTestTemp(projectDir))
    const lookups = nodes.map(({ id }) => ({ id: `lookup-${id}`, name: 'inspect_media', arguments: { assetId: id } }))
    const http = await createHttpFixture([
      { type: 'tool', calls: lookups },
      { type: 'tool', calls: [{ id: 'place', name: 'add_clips', arguments: { clips: nodes.map(({ id }) => ({ sourceId: id, sourceEndFrame: 60 })) } }] },
      { type: 'text', text: 'done' },
    ])
    onTestFinished(http.close)
    const ports = await openTimelineLane([], { phase4: { tryExecuteRead: async ({ args: { assetId } }: { args: { assetId: string } }) => ({
      ok: false, code: 'media_not_found', message: `Canvas shot: write ${assetId} as sourceId in add_clips.` }) } })
    const lane = await openLane({ projectDir, fetch: globalThis.fetch, systemPrompt: 'Edit the timeline.',
      model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
      tools: ports.tools.filter((tool) => ['inspect_media', 'add_clips'].includes(tool.name)), toolLifecycle: ports.toolLifecycle })
    onTestFinished(() => lane.close())
    await lane.execute({ kind: 'prompt', text: '把六个镜头按顺序剪到时间轴上。' })
    expect(http.requests).toHaveLength(3)
    const messages = http.requests[1]!.body.messages as { role: string; tool_call_id?: string; content: string }[]
    expect(messages.filter((message) => message.role === 'tool')).toMatchObject(lookups.map(({ id, arguments: { assetId } }) => ({
      tool_call_id: id, content: expect.stringContaining(`write ${assetId} as sourceId in add_clips`) })))
    expect(timeline().tracks.flatMap((track) => track.clips.map((clip) => clip.sourceNodeId))).toEqual(nodes.map((node) => node.id))
  }, 60_000)

  it('旁白默认从头放，写了起点的只管自己；别的一处不动', async () => {
    const { changed } = await edit('add_clips', { clips: [{ sourceId: 'node-s', sourceEndFrame: 90, startFrame: 390 }, { sourceId: 'node-s', sourceEndFrame: 60 }] })
    expect(clips()).toEqual([...START, `${changed.find(({ startFrame }) => startFrame === 0)?.clipId} 0-60`, `${changed.find(({ startFrame }) => startFrame > 0)?.clipId} 390-480`])
  })

  it('那里已经有声音：不盖掉、不推开，拒绝并给出第一个放得下的位置', async () => {
    const opening = await narration()
    expect(await refusal('add_clips', { clips: [{ sourceId: 'node-d' }, { sourceId: 'node-s', sourceEndFrame: 60, startFrame: 60 }] })).toMatch(new RegExp(`^clips\\[1\\]: .*${opening} \\(0-90\\).*put it at frame 90`))
  })

  it('一个来源找不到、一个还没生成：整批不动，照它写的那一条一次点名', async () => {
    useGenerationCanvasStore.setState({ nodes: [shot('d'), shot('s', 'audio'), shot('e', 'video', { status: 'idle', result: undefined })] })
    expect(await refusal('add_clips', { clips: [{ sourceId: 'node-d' }, { sourceId: 'node-s', startFrame: 0 }, { sourceId: 'node-x' }, { sourceId: 'node-e' }] }))
      .toMatch(/^clips\[2\]: No shot or asset is called node-x\. Next: .*clips\[3\]: node-e has no finished picture/)
  })

  // 视频没出、首帧图出好了：说出哪张能先放，照它写就放得上去。角色图、别的镜头的首帧图、没出好的首帧图都不提。
  it('视频还没出、首帧图有了：点出那张图，照着写就占住这一镜', async () => {
    const notReady = { status: 'idle' as const, result: undefined }
    const frame = { meta: { storyboardKeyframe: true } }
    const from = (letter: string, target: string, mode: 'first_frame' | 'reference' = 'first_frame') => ({ id: `${letter}-${target}`, source: `node-${letter}`, target: `node-${target}`, mode })
    useGenerationCanvasStore.setState({
      nodes: [
        shot('who', 'image', { categoryId: 'cast' }), shot('ref', 'image'), shot('pf', 'image', { ...frame }), shot('qf', 'image', { ...frame, ...notReady }),
        shot('p', 'video', { shotIndex: 1, ...notReady }), shot('q', 'video', { shotIndex: 2, ...notReady }),
      ],
      edges: [from('who', 'p'), from('ref', 'p', 'reference'), from('pf', 'p'), from('who', 'q'), from('qf', 'q')],
    })
    const said = await refusal('add_clips', { clips: [{ sourceId: 'node-p' }, { sourceId: 'node-q' }] })
    expect(said).toMatch(/^clips\[0\]: node-p has no finished picture, video or sound\. Next: write node-pf to hold its place/)
    expect(said).toMatch(/clips\[1\]: node-q has no finished picture, video or sound\. Next: generate it first/)
    expect(said).not.toMatch(/node-(who|ref|qf)/)
    const { changed: [{ clipId }] } = await edit('add_clips', { clips: [{ sourceId: 'node-pf' }] })
    expect(clips()).toContain(`${clipId} 480-570`)
  })

  it.each([['版本编号', 'node-d-r1', 'd'], ['镜头:版本', 'node-d:node-d-r1', 'd'], ['素材编号', 'asset-9', 's'], ['素材路径', 'asset:assets/s.mp3', 's']])('来源写成%s也认', async (_name, sourceId, letter) => {
    const { changed: [{ clipId }] } = await edit('add_clips', { clips: [{ sourceId, sourceEndFrame: 30 }] })
    expect(item(clipId)?.url).toMatch(new RegExp(`/${letter}\\.mp[34]$`))
  })
})

describe('insert_clips', () => {
  it('插到回望前面：后面的镜头和它的字幕一起让位，回执说清谁动了', async () => {
    const later = { id: 'later', style: 'caption', text: '回望', startFrame: 400, endFrame: 460 }
    useWorkbenchStore.setState({ timeline: loadTimeline({ ...timeline(), textClips: [...timeline().textClips, later] }).timeline })
    const receipt = await edit('insert_clips', { beforeClipId: 'clip-c', clips: [{ sourceId: 'node-d', sourceStartFrame: 30, sourceEndFrame: 120 }] })
    expect(clips()).toEqual([...START.slice(0, 2), `${receipt.changed[0].clipId} 360-450`, 'clip-c 450-570'])
    expect(texts()).toEqual(['归途 0-30', '旧字幕 250-290', '回望 490-550'])
    expect(receipt).toMatchObject({ pushed: [{ clipId: 'clip-c', startFrame: 450, wasStartFrame: 360 }], captionsMoved: [{ clipId: 'later', startFrame: 490, wasStartFrame: 400 }] })
  })

  it('图片和视频混着插：排在同一个先后里，图片也被推开', async () => {
    useGenerationCanvasStore.setState({ nodes: [shot('d'), shot('p', 'image')] })
    const [still, tail] = (await edit('add_clips', { clips: [{ sourceId: 'node-p', sourceEndFrame: 45 }, { sourceId: 'node-d', sourceEndFrame: 60 }] })).changed
    const receipt = await edit('insert_clips', { beforeClipId: still.clipId, clips: [{ sourceId: 'node-d', sourceEndFrame: 30 }] })
    expect(clips()).toEqual(expect.arrayContaining([`${receipt.changed[0].clipId} 480-510`, `${still.clipId} 510-555`, `${tail.clipId} 555-615`]))
    expect(receipt).toMatchObject({ pushed: expect.arrayContaining([expect.objectContaining({ clipId: still.clipId, startFrame: 510 })]) })
  })
})

describe('move_clips', () => {
  it('回望挪到开场前面：只写在谁前面，不算帧', async () => {
    const receipt = await edit('move_clips', { moves: [{ clipId: 'clip-c', beforeClipId: 'clip-a' }] })
    expect(clips()).toEqual(['clip-c 0-120', 'clip-a 120-360', 'clip-b 360-480'])
    expect(receipt).toMatchObject({ changed: [{ op: 'move', clipId: 'clip-c', startFrame: 0 }], pushed: [{ clipId: 'clip-a', startFrame: 120 }, { clipId: 'clip-b', startFrame: 360 }] })
  })

  it('两段旁白对调：中间一步压着、最后不压，不拒绝', async () => {
    const [first, second] = [await narration(), await narration(90)]
    await edit('move_clips', { moves: [{ clipId: first, startFrame: 90 }, { clipId: second, startFrame: 0 }] })
    expect(clips()).toEqual([...START, `${second} 0-90`, `${first} 90-180`])
  })

  it('两条点了不存在的编号：两条都点名，没错的那条不提', async () => {
    const said = await refusal('move_clips', { moves: [{ clipId: 'ghost-1', startFrame: 0 }, { clipId: 'clip-a', beforeClipId: 'end' }, { clipId: 'ghost-2', startFrame: 0 }] })
    expect(said).toMatch(/^moves\[0\]: Clip not found: ghost-1\..*moves\[2\]: Clip not found: ghost-2\./)
    expect(said).not.toContain('moves[1]')
  })
})

describe('remove_clips · split_clips', () => {
  it('去掉近景并合拢；不写 ripple 就留着空', async () => {
    await edit('remove_clips', { clipIds: ['clip-b'], ripple: true })
    expect(clips()).toEqual(['clip-a 0-240', 'clip-c 240-360'])
    const lane = await openTimelineLane()
    expect(await lane.call('read_timeline')).toMatchObject({ ok: true, text: expect.stringContaining('归途') })
    await edit('remove_clips', { clipIds: ['clip-a', 'title'] }, lane)
    expect([clips(), texts()]).toEqual([['clip-c 240-360'], []])
  })

  it('同一段切两刀，次序不讲究：三段都在原处，回执给出新编号；切错的那刀照它写的位置点名', async () => {
    const { changed } = await edit('split_clips', { splits: [{ clipId: 'clip-a', atFrame: 90 }, { clipId: 'clip-a', atFrame: 150 }] })
    expect(clips().map((clip) => clip.split(' ')[1])).toEqual(['0-90', '90-150', '150-240', '240-360', '360-480'])
    expect(changed.map(({ clipId }) => clipId)).toEqual(expect.arrayContaining(clips().slice(1, 3).map((clip) => clip.split(' ')[0])))
    expect(await refusal('split_clips', { splits: [{ clipId: 'clip-b', atFrame: 300 }, { clipId: 'clip-b', atFrame: 900 }] })).toMatch(/^splits\[1\]: /)
  })
})

describe('set_clip_properties', () => {
  it('一条里裁头、定长、调音量、取景一起写；另一条只调音量，别的一样不动', async () => {
    await edit('set_clip_properties', { items: [{ clipId: 'clip-a', trimStartFrames: 40, durationFrames: 90, ripple: true, gainDb: -6, fit: 'cover' }, { clipId: 'clip-b', gainDb: -12 }] })
    expect(clips()).toEqual(['clip-a 0-90', 'clip-b 90-210', 'clip-c 210-330'])
    expect(item('clip-a')).toMatchObject({ offsetStartFrame: 40, audio: { gainDb: -6 }, framings: { '16:9': { fit: 'cover' } } })
    expect(item('clip-b')).toMatchObject({ audio: { gainDb: -12 } })
    expect(item('clip-b')?.framings).toBeUndefined()
  })

  it('素材不够长不算错：能给多少给多少，回执说清差在哪', async () => {
    const { notes } = await edit('set_clip_properties', { items: [{ clipId: 'clip-b', durationFrames: 180, ripple: true }] })
    expect(clips()[1]).toBe('clip-b 240-390')
    expect(notes?.join()).toContain('clip-b got 1.00 s of the requested 2.00 s longer: the source ends there')
  })
})

describe('swap_clip_media', () => {
  it('近景换成备选：位置和长度不动，字幕不动，回执说清多出几帧没放进来', async () => {
    const receipt = await edit('swap_clip_media', { clipId: 'clip-b', sourceId: 'node-d' })
    expect(clips()).toEqual(START)
    expect(item('clip-b')).toMatchObject({ sourceNodeId: 'node-d', url: shot('d').result?.url, frameCount: 450, offsetStartFrame: 0, offsetEndFrame: 330 })
    expect(texts()).toEqual(['归途 0-30', '旧字幕 250-290'])
    expect(receipt).toMatchObject({ changed: [{ op: 'replace', clipId: 'clip-b', sourceId: 'node-d', startFrame: 240, endFrame: 360 }], notes: ['End of the new source left out, because a replaced clip keeps its length (1): clip-b 11.00 s'] })
    expect(receipt).not.toHaveProperty('pushed')
  })

  it('同一条素材换一段放，调好的音量和取景还在', async () => {
    await edit('set_clip_properties', { items: [{ clipId: 'clip-a', gainDb: -6, fit: 'cover' }] })
    await edit('swap_clip_media', { clipId: 'clip-a', sourceStartFrame: 210 })
    expect(item('clip-a')).toMatchObject({ startFrame: 0, endFrame: 240, offsetStartFrame: 210, offsetEndFrame: 0, audio: { gainDb: -6 }, framings: { '16:9': { fit: 'cover' } } })
  })

  it('视频换成图片、再换回视频：都在原来的位置', async () => {
    useGenerationCanvasStore.setState({ nodes: [shot('a'), { ...shot('d', 'image'), id: 'node-p' }] })
    await edit('swap_clip_media', { clipId: 'clip-b', sourceId: 'node-p' })
    expect(item('clip-b')).toMatchObject({ type: 'image', startFrame: 240, endFrame: 360 })
    await edit('swap_clip_media', { clipId: 'clip-b', sourceId: 'node-a', sourceStartFrame: 30 })
    expect(item('clip-b')).toMatchObject({ type: 'video', startFrame: 240, endFrame: 360, offsetStartFrame: 30 })
    expect(texts()).toEqual(['归途 0-30', '旧字幕 250-290'])
  })

  it('素材不够长：照拒绝里说的先缩短，再换就成；起点太靠后、声音换画面，各说各的出路', async () => {
    expect(await refusal('swap_clip_media', { clipId: 'clip-b', sourceId: 'node-d', sourceStartFrame: 400 })).toContain('write sourceStartFrame 330 or lower')
    expect(await refusal('swap_clip_media', { clipId: 'clip-b', sourceId: 'node-s' })).toContain('use a source of the same kind, or remove clip-b and add this one')
    expect(await refusal('swap_clip_media', { clipId: 'clip-b', sourceId: 'node-short' })).toContain('first shorten clip-b to 90 frames')
    await edit('set_clip_properties', { items: [{ clipId: 'clip-b', durationFrames: 90 }] })
    await edit('swap_clip_media', { clipId: 'clip-b', sourceId: 'node-short' })
    expect(item('clip-b')).toMatchObject({ sourceNodeId: 'node-short', startFrame: 240, endFrame: 330 })
  })
})

describe('转场和文字', () => {
  it('叠化加上去，写 cut 就去掉', async () => {
    const seam = { fromClipId: 'clip-a', toClipId: 'clip-b' }
    await edit('set_transitions', { items: [{ ...seam, type: 'dissolve', durationFrames: 15 }] })
    expect(timeline().transitions).toEqual([expect.objectContaining({ ...seam, type: 'dissolve', durationFrames: 15 })])
    await edit('set_transitions', { items: [{ ...seam, type: 'cut' }] })
    expect(timeline().transitions ?? []).toEqual([])
  })

  it('字幕单改颜色保留预设，换预设清除旧颜色', async () => {
    const lane = await openTimelineLane()
    const preset = 'punch-yellow-stroke'
    const { changed } = await edit('add_texts', { texts: [{ text: '灯亮了', startFrame: 300, endFrame: 330, style: 'caption', preset, color: '#123456' }] }, lane)
    const clipId = changed[0].clipId
    const look = () => timeline().textClips.find(clip => clip.id === clipId)?.look
    expect(look()).toEqual({ preset, color: '#123456' })
    await edit('update_texts', { items: [{ clipId, color: '#abcdef' }] }, lane)
    expect(look()).toEqual({ preset, color: '#abcdef' })
    await edit('update_texts', { items: [{ clipId, preset: 'soft-glow-nobg' }] }, lane)
    expect(look()).toEqual({ preset: 'soft-glow-nobg' })
  })

  it('加两条字幕：各有各的编号，回执给出来，拿着就能改；只写了高低的，左右还在正中', async () => {
    const lane = await openTimelineLane()
    expect(await lane.call('read_timeline', { startFrame: 0, endFrame: 30 })).toMatchObject({ ok: true, text: expect.stringContaining('归途') })
    const { changed } = await edit('add_texts', { texts: [{ text: '灯亮了', startFrame: 300, endFrame: 330, style: 'caption' }, { text: '完', startFrame: 420, endFrame: 480, style: 'title', y: 0.2 }] }, lane)
    expect(changed.map(row => row.clipId)).toEqual(timeline().textClips.slice(2).map(clip => clip.id))
    expect(texts()).toEqual(['归途 0-30', '旧字幕 250-290', '灯亮了 300-330', '完 420-480'])
    expect(timeline().textClips.at(-1)).toMatchObject({ position: { x: 0.5, y: 0.2 } })
    await edit('update_texts', { items: [{ clipId: changed[0].clipId, text: '回来了' }, { clipId: 'title', scale: 1.5 }] }, lane)
    expect(texts()).toEqual(['归途 0-30', '旧字幕 250-290', '回来了 300-330', '完 420-480'])
    expect(timeline().textClips[0]).toMatchObject({ scale: 1.5 })
    await edit('update_texts', { items: [{ clipId: changed[1].clipId, y: 0.3 }] }, lane)
    expect(timeline().textClips.at(-1)).toMatchObject({ position: { x: 0.5, y: 0.3 } })
  })
})

describe('字幕回执只代表这条对话实际收到的那段字', () => {
  const add = { texts: [{ text: '灯亮了', startFrame: 300, endFrame: 330, style: 'caption' }] } as const
  const change = (clipId: string) => ({ items: [{ clipId, text: '回来了' }] })

  it('同一轮从实际收到的新增回执取编号，下一次调用直接改成', async ({ onTestFinished }) => {
    const projectDir = makeTempDir('nomi-added-caption-')
    onTestFinished(() => cleanupTestTemp(projectDir))
    let receivedId: string | undefined
    const http = await createHttpFixture([
      { type: 'tool', calls: [{ id: 'add', name: 'add_texts', arguments: add }] },
      { type: 'deferred', beforeReply: async () => {
        const messages = http.requests.at(-1)?.body.messages as { role: string; tool_call_id?: string; content: string }[]
        const receipt = messages.find(message => message.role === 'tool' && message.tool_call_id === 'add')
        receivedId = receipt && (JSON.parse(receipt.content.split('\n')[0]) as Receipt).changed[0].clipId
        return receivedId ? { type: 'tool', calls: [{ id: 'edit', name: 'update_texts', arguments: change(receivedId) }] }
          : { type: 'text', text: '没有收到编号' }
      } },
      { type: 'text', text: '完成' },
    ])
    onTestFinished(http.close)
    const { tools, toolLifecycle } = await openTimelineLane()
    const lane = await openLane({ projectDir, fetch: globalThis.fetch, systemPrompt: 'Edit the timeline.',
      model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
      tools: tools.filter(tool => ['add_texts', 'update_texts'].includes(tool.name)), toolLifecycle })
    onTestFinished(() => lane.close())
    await lane.execute({ kind: 'prompt', text: '加上灯亮了，再改成回来了。' })
    expect(http.requests).toHaveLength(3)
    expect(lane.projection().parts.flatMap(part => part.kind === 'tool' ? [part.toolCall.status] : [])).toEqual(['completed', 'completed'])
    expect(timeline().textClips.at(-1)).toMatchObject({ id: receivedId, text: '回来了' })
  }, 60_000)

  it('不能用新增字幕的回执改未读的旧字幕，回给现状后可以续改', async () => {
    const lane = await openTimelineLane()
    expect(await lane.call('add_texts', add)).toMatchObject({ ok: true })
    const before = timelineRevision(timeline())
    // 只是没看过：普通结果，不记失败；一个字不写。
    const shown = await lane.call('update_texts', change('caption'))
    if (!shown.ok) throw new Error('没看过被当成失败')
    expect(shown.text).toContain('not seen this yet, so nothing was changed')
    expect(shown.text).not.toMatch(/user edited|user changed/i)
    expect(shown.text).toContain('旧字幕')
    expect(timelineRevision(timeline())).toBe(before)
    expect(await lane.call('update_texts', change('caption'))).toMatchObject({ ok: true })
    expect(texts()).toEqual(['归途 0-30', '回来了 250-290', '灯亮了 300-330'])
  })

  it('同批实际加上但回执没列出编号的那段字不能凭空续改', async () => {
    const lane = await openTimelineLane()
    const batch = Array.from({ length: TIMELINE_RECEIPT_LIMIT + 1 }, (_, i) => ({
      style: 'caption' as const, text: `第${i}句`, startFrame: 500 + i * 30, endFrame: 530 + i * 30,
    }))
    const { changed } = await edit('add_texts', { texts: batch }, lane)
    expect(changed).toHaveLength(TIMELINE_RECEIPT_LIMIT)
    const listed = new Set(changed.map(row => row.clipId))
    const omitted = timeline().textClips.slice(2).filter(clip => !listed.has(clip.id))
    expect(omitted).toHaveLength(1)
    const before = timelineRevision(timeline())
    expect(await lane.call('update_texts', change(omitted[0].id))).toMatchObject({ ok: true,
      text: expect.stringMatching(new RegExp('nothing was changed[\\s\\S]*' + omitted[0].text)) })
    expect(timelineRevision(timeline())).toBe(before)
  })

  it('新增后创作者手改同一段，保留手写内容并告知变动', async () => {
    const lane = await openTimelineLane()
    const { changed: [{ clipId }] } = await edit('add_texts', { texts: [...add.texts] }, lane)
    useWorkbenchStore.getState().updateTimelineTextClip(clipId, '手写的灯光')
    const refused = await lane.call('update_texts', change(clipId))
    expect(refused).toMatchObject({ ok: false, failure: { code: 'timeline_edited_since_seen',
      message: expect.stringContaining('The user edited'), now: expect.stringContaining('手写的灯光') } })
    expect(texts().at(-1)).toBe('手写的灯光 300-330')
  })

  it('没人动过，读到现有字幕后一次就改成', async () => {
    const lane = await openTimelineLane()
    expect(await lane.call('read_timeline')).toMatchObject({ ok: true, text: expect.stringContaining('旧字幕') })
    expect(await lane.call('update_texts', change('caption'))).toMatchObject({ ok: true })
    expect(texts()).toEqual(['归途 0-30', '回来了 250-290'])
  })

  it('首页没有的字幕也必须先看到，跨页混改整批保留，收到该页后一次写入', async () => {
    const pages = Array.from({ length: 6 }, (_, i) => ({
      id: `long-${i}`, style: 'caption', text: 'a'.repeat(10_000), startFrame: 500 + i * 30, endFrame: 530 + i * 30,
    }))
    const last = { id: 'last', style: 'caption', text: '末页原文', startFrame: 700, endFrame: 730 }
    useWorkbenchStore.setState({ timeline: loadTimeline({ ...timeline(), textClips: [...timeline().textClips, ...pages, last] }).timeline })
    const lane = await openTimelineLane()
    const first = await lane.call('read_timeline')
    if (!first.ok) throw new Error('首页读取失败')
    expect(first.text).toContain('旧字幕')
    expect(first.text).not.toContain(last.text)
    const args = { items: [...change('caption').items, ...change(last.id).items] }
    const before = timelineRevision(timeline())
    expect(await lane.call('update_texts', args)).toMatchObject({ ok: true,
      text: expect.stringMatching(new RegExp('nothing was changed[\\s\\S]*' + last.text)) })
    expect(timelineRevision(timeline())).toBe(before)
    expect(await lane.call('update_texts', args)).toMatchObject({ ok: true })
    expect([texts()[1], texts().at(-1)]).toEqual(['回来了 250-290', '回来了 700-730'])
  })

  it.each(['truncated', 'wrong-call', 'other-session'])('回执没交付给这一轮时，猜中编号也不能写 (%s)', async mode => {
    const lane = await openTimelineLane()
    const prepare = vi.spyOn(lane.toolLifecycle, 'prepare')
    await lane.toolLifecycle.modelInput('original', [])
    const added = await lane.call('add_texts', add)
    if (!added.ok) throw new Error('没有加上字幕')
    const { toolCallId } = prepare.mock.calls[0][0]
    await lane.toolLifecycle.modelInput(mode === 'other-session' ? 'other' : 'original', [{
      role: 'toolResult', toolCallId: mode === 'wrong-call' ? 'other' : toolCallId,
      content: [{ type: 'text', text: mode === 'truncated' ? added.text.slice(0, -1) : added.text }],
    }])
    const { changed: [{ clipId }] } = JSON.parse(added.text) as Receipt
    expect(await lane.call('update_texts', change(clipId))).toMatchObject({ ok: true, text: expect.stringContaining('nothing was changed') })
    expect(texts().at(-1)).toBe('灯亮了 300-330')
  })
})

describe('写错了，那句话照它写的那一处说，并给出能照做的下一步', () => {
  const SHOTS = 'clip-a, clip-b, clip-c'
  it.each<[string, TimelineToolName, (sound: string) => object, (sound: string) => string]>([
    ['要的那一段超出素材', 'add_clips', () => ({ clips: [{ sourceId: 'node-d', sourceEndFrame: 900 }] }), () => 'clips[0]: node-d has 450 frames. Next: keep sourceStartFrame below 450 and sourceEndFrame at most 450.'],
    ['插到旁白前面', 'insert_clips', (sound) => ({ beforeClipId: sound, clips: [{ sourceId: 'node-d' }] }), (sound) => `beforeClipId: ${sound} is sound, and only pictures have an order. Next: name a picture as beforeClipId.`],
    ['旁白没有先后', 'move_clips', (sound) => ({ moves: [{ clipId: sound, beforeClipId: 'clip-a' }] }), (sound) => `moves[0]: ${sound} is sound, and only pictures have an order. Next: write startFrame 0 instead of beforeClipId.`],
    ['写成画布上的编号', 'remove_clips', () => ({ clipIds: ['node-b'] }), (sound) => `clipIds: Clip not found: node-b. The timeline has ${SHOTS}, ${sound}, title, caption. Next: use one of the clip ids listed here.`],
    ['切点不在这一段里', 'split_clips', () => ({ splits: [{ clipId: 'clip-a', atFrame: 300 }] }), () => 'splits[0]: clip-a runs 0-240 and 300 is not inside it. Next: write atFrame from 1 to 239.'],
    ['音量超出范围', 'set_clip_properties', () => ({ items: [{ clipId: 'clip-a', gainDb: 6 }] }), () => 'items[0]: gainDb 6 is out of range. Next: write gainDb from -60 to 0.'],
    ['素材不够长', 'swap_clip_media', () => ({ clipId: 'clip-b', sourceId: 'node-short' }), () => 'The source has 90 frames from its frame 0 on, and clip-b is 120 long: 30 short. Next: pick a longer source, or first shorten clip-b to 90 frames.'],
    ['两段没挨着、中间放着一段', 'set_transitions', () => ({ items: [{ fromClipId: 'clip-a', toClipId: 'clip-c', type: 'dissolve' }] }), () => 'items[0]: No transition fits between clip-a (video, 0-240) and clip-c (video, 360-480): not contiguous. Next: These two clips do not touch (120 frames between them). Use two clips where one starts exactly where the other ends; if nothing sits between these two, close the gap first.'],
    ['起止写反', 'add_texts', () => ({ texts: [{ text: '灯亮了', startFrame: 330, endFrame: 270, style: 'caption' }] }), () => 'texts[0]: Text cannot run from 330 to 270. Next: write an endFrame after startFrame.'],
    ['改字写了镜头编号', 'update_texts', () => ({ items: [{ clipId: 'clip-a', text: '回来了' }] }), () => 'items[0]: Text not found: clip-a. The timeline has title, caption. Next: use one of the text ids listed here.'],
  ])('%s', async (_name, tool, args, said) => {
    const sound = await narration()
    expect(await refusal(tool, args(sound) as never)).toBe(said(sound))
  })

  it('两段没挨着、中间真是空的', async () => {
    const tracks = timeline().tracks.map((track) => ({ ...track, clips: track.clips.filter((clip) => clip.id !== 'clip-b') }))
    useWorkbenchStore.setState({ timeline: loadTimeline({ ...timeline(), tracks }).timeline })
    expect(await refusal('set_transitions', { items: [{ fromClipId: 'clip-a', toClipId: 'clip-c', type: 'dissolve' }] })).toBe(
      'items[0]: No transition fits between clip-a (video, 0-240) and clip-c (video, 360-480): not contiguous. Next: These two clips do not touch (120 frames between them). Use two clips where one starts exactly where the other ends; if nothing sits between these two, close the gap first.')
  })

  it.each<[string, TimelineToolName, object, string]>([
    ['两种位置都写', 'move_clips', { moves: [{ clipId: 'clip-c', beforeClipId: 'clip-a', startFrame: 0 }] }, 'write exactly one of beforeClipId and startFrame'],
    ['两种位置都没写', 'move_clips', { moves: [{ clipId: 'clip-c' }] }, 'write exactly one of beforeClipId and startFrame'],
    ['只写了编号', 'set_clip_properties', { items: [{ clipId: 'clip-a' }] }, 'write at least one of durationFrames, trimStartFrames'],
    ['只写了 ripple', 'set_clip_properties', { items: [{ clipId: 'clip-a', ripple: true }] }, 'write at least one of durationFrames, trimStartFrames'],
    ['换成什么没写', 'swap_clip_media', { clipId: 'clip-b' }, 'write at least one of sourceId, sourceStartFrame'],
    ['改什么没写', 'update_texts', { items: [{ clipId: 'title' }] }, 'write at least one of text, '],
    ['多写一格', 'remove_clips', { clipIds: ['clip-a'], trackId: 'v1' }, 'Unrecognized key: \\"trackId\\"'],
  ])('%s：参数这一关就过不了，那句话说清要写什么', async (_name, tool, args, said) => {
    expect(TIMELINE_TOOLS[tool].schema.safeParse(args).success).toBe(false)
    await expect((await openTimelineLane()).call(tool, args)).rejects.toThrow(said)
    expect(clips()).toEqual(START)
  })
})

it('参数一眼看得完：没有分支、没有随便填的格子、最多两层；外部那张整表只改个名字过不了这一关', () => {
  const layers = (node: unknown): number => node && typeof node === 'object' ? Math.max(0, ...Object.values(node).map(layers)) + Number('properties' in node) : 0
  const problems = (schema: z.ZodType) => {
    const published = toPublishedJsonSchema(schema)
    const text = JSON.stringify(published)
    return [/"(anyOf|oneOf|allOf|\$ref)":/.test(text) && '有分支', /"additionalProperties":(?!false)/.test(text) && '随便填', layers(published) > 2 && '太深'].filter(Boolean)
  }
  for (const { name, schema } of Object.values(TIMELINE_TOOLS)) expect(problems(schema), name).toEqual([])
  expect(problems(timelineEditPlanModelSchema)).toContain('有分支')
})

it('一轮里用了四个工具：一步撤回，逐字节回到动手之前', async () => {
  const [before, lane] = [timelineRevision(timeline()), await openTimelineLane()]
  expect(await lane.call('read_timeline')).toMatchObject({ ok: true, text: expect.stringContaining('归途') })
  for (const [tool, args] of [['add_clips', { clips: [{ sourceId: 'node-d' }] }], ['remove_clips', { clipIds: ['clip-b'], ripple: true }], ['set_clip_properties', { items: [{ clipId: 'clip-a', durationFrames: 90, ripple: true }] }], ['update_texts', { items: [{ clipId: 'title', text: '回家' }] }]] as const) {
    expect(await lane.call(tool, args)).toMatchObject({ ok: true })
  }
  expect(timeline().textClips.find(clip => clip.id === 'title')?.text).toBe('回家')
  expect(await lane.call('undo')).toMatchObject({ ok: true })
  expect(timelineRevision(timeline())).toBe(before)
})

// 一批里跨种类的写法只剩外部客户端有：它看到的还是「第几步」。
describe('外部客户端的一整批', () => {
  const refused = async (operations: unknown[]) => {
    const revision = timelineRevision(timeline())
    const result = await executeTimelineWriteTarget({ projectId: 'project-a', receiptProposalId: 'receipt', approvalId: 'approval', actionHash: 'a'.repeat(64), signal: new AbortController().signal, assertCurrent: () => undefined,
      input: { operation: 'apply_edit_plan', planId: 'plan', summary: 'Edit', baseRevision: revision, operations }, target: { kind: 'timeline', clipIds: [] }, preconditions: { timeline: { revision } } } as unknown as TimelineWriteTargetExecution)
    expect(timelineRevision(timeline())).toBe(revision)
    return ('diagnostics' in result ? result.diagnostics ?? [] : []).map(({ message }) => message)
  }

  it('几步点了不存在的编号，一次说全；要等前面那步才有的编号，不算找不到', async () => {
    expect(await refused([{ kind: 'move', clipId: 'ghost-1', startFrame: 0 }, { kind: 'trim', clipId: 'clip-a', edge: 'right', deltaFrame: -30 }, { kind: 'remove', clipIds: ['ghost-2'] }, { kind: 'replace', clipId: 'ghost-3', sourceId: 'node-d' }]))
      .toEqual([expect.stringMatching(/^Operation 1 \(move ghost-1\): /), expect.stringMatching(/^Operation 3 \(remove\): .*ghost-2/), expect.stringMatching(/^Operation 4 \(replace ghost-3\): /)])
    expect(await refused([{ kind: 'place', items: [{ sourceId: 'node-x', clipId: 'new' }] }, { kind: 'move', clipId: 'new', beforeClipId: 'clip-a' }, { kind: 'clip-audio', clipId: 'ghost', audio: { muted: true } }]))
      .toEqual([expect.stringMatching(/^Operation 1 \(place\): /), expect.stringMatching(/^Operation 3 \(clip-audio ghost\): /)])
  })

  it('整批做完才看出压着了：只说压着，后面做过的步骤不当成错', async () => {
    const sound = (startFrame: number) => ({ kind: 'place', startFrame, items: [{ sourceId: 'node-s', sourceEndFrame: 60 }] })
    expect(await refused([sound(0), sound(30), { kind: 'remove', clipIds: ['caption'] }])).toEqual([expect.stringMatching(/^Operation 2 \(place\): /)])
  })
})

it('I135-range · 读首页不能混删末页字幕，收到该页后同一批能删', async () => {
  const pages = Array.from({ length: 6 }, (_, i) => ({
    id: 'page-' + i, style: 'caption', text: 'a'.repeat(10_000), startFrame: 500 + i * 30, endFrame: 530 + i * 30,
  }))
  const last = { id: 'last', style: 'caption', text: '末页原文', startFrame: 700, endFrame: 730 }
  useWorkbenchStore.setState({ timeline: loadTimeline({ ...timeline(), textClips: [...timeline().textClips, ...pages, last] }).timeline })
  const lane = await openTimelineLane()
  const first = await lane.call('read_timeline')
  if (!first.ok) throw new Error('首页读取失败')
  expect(first.text).not.toContain(last.text)
  const before = timelineRevision(timeline())
  const batch = { clipIds: ['title', 'last'] }
  expect(await lane.call('remove_clips', batch)).toMatchObject({ ok: true, text: expect.stringMatching(/nothing was changed[\s\S]*末页原文/) })
  expect(timelineRevision(timeline())).toBe(before)
  await edit('remove_clips', batch, lane)
  expect(timeline().textClips.map(row => row.id)).toEqual(['caption', ...pages.map(row => row.id)])
})

it('I135-range · 新增回执只证明写过的轴，不能代替看全布局', async () => {
  const lane = await openTimelineLane()
  const { changed: [{ clipId }] } = await edit('add_texts', {
    texts: [{ text: '未写横轴', style: 'title', startFrame: 500, endFrame: 530, y: 0.2 }],
  }, lane)
  await edit('update_texts', { items: [{ clipId, y: 0.3 }] }, lane)
  expect(timeline().textClips.at(-1)?.position).toEqual({ x: 0.5, y: 0.3 })
  expect(await lane.call('remove_clips', { clipIds: [clipId] })).toMatchObject({ ok: true, text: expect.stringContaining('nothing was changed') })
  expect(timeline().textClips.at(-1)?.id).toBe(clipId)
  await edit('remove_clips', { clipIds: [clipId] }, lane)
  expect(timeline().textClips.some(item => item.id === clipId)).toBe(false)
})

describe('add_voiceovers 与 replace_clip_audio（#475 旁白与换音）', () => {
  it('两段重叠旁白叠在现有背景音乐上：精确落帧并分配到独立声音行，复用空闲次声音行', async () => {
    useGenerationCanvasStore.setState({
      nodes: [shot('a'), shot('b'), shot('c'), shot('d'), shot('short', 'audio'), shot('s', 'audio')],
    })
    const bgmId = (await edit('add_clips', { clips: [{ sourceId: 'node-s', sourceEndFrame: 300, startFrame: 0 }] })).changed[0].clipId
    const receipt = await edit('add_voiceovers', {
      items: [
        { sourceId: 'node-short', startFrame: 30 },
        { sourceId: 'node-short', startFrame: 60 },
      ],
    })
    expect(receipt.changed).toHaveLength(2)
    const audioTracks = timeline().tracks.filter((track) => track.type === 'audio')
    expect(audioTracks).toHaveLength(3)
    expect(audioTracks[0].clips.map((c) => `${c.id} ${c.startFrame}-${c.endFrame}`)).toEqual([`${bgmId} 0-300`])
    expect(audioTracks[1].clips.map((c) => `${c.startFrame}-${c.endFrame}`)).toEqual(['30-120'])
    expect(audioTracks[2].clips.map((c) => `${c.startFrame}-${c.endFrame}`)).toEqual(['60-150'])
    // 第 2 条声音行在 180-270 空闲：下一段旁白复用它，不开第 4 行
    await edit('add_voiceovers', { items: [{ sourceId: 'node-short', startFrame: 180 }] })
    const afterReuse = timeline().tracks.filter((track) => track.type === 'audio')
    expect(afterReuse).toHaveLength(3)
    expect(afterReuse[1].clips.map((c) => `${c.startFrame}-${c.endFrame}`)).toEqual(['30-120', '180-270'])
  })

  it('replace_clip_audio 替换叠层视频声音：静音原视频、画面不动、新声音精确对齐并从 0 帧截齐', async () => {
    await edit('move_clips', { moves: [{ clipId: 'clip-b', startFrame: 60, layer: 1 }] })
    const beforeVideo = item('clip-b')!
    expect(beforeVideo.startFrame).toBe(60)
    expect(beforeVideo.endFrame).toBe(180)
    const receipt = await edit('replace_clip_audio', { clipId: 'clip-b', sourceId: 'node-s' })
    const afterVideo = item('clip-b')!
    expect(afterVideo).toMatchObject({
      startFrame: beforeVideo.startFrame,
      endFrame: beforeVideo.endFrame,
      sourceNodeId: beforeVideo.sourceNodeId,
      audio: { muted: true },
    })
    const addedAudio = timeline().tracks.filter((t) => t.type === 'audio').flatMap((t) => t.clips)
    expect(addedAudio).toHaveLength(1)
    expect(addedAudio[0]).toMatchObject({
      sourceNodeId: 'node-s',
      startFrame: 60,
      endFrame: 180,
      offsetStartFrame: 0,
      offsetEndFrame: 240,
    })
    expect(receipt).toMatchObject({ appliedOperationCount: 1 })
  })

  it('等长音频（120 === 120）可一次替换成功', async () => {
    useGenerationCanvasStore.setState({
      nodes: [shot('a'), shot('b'), shot('c'), shot('d'), shot('exact', 'audio'), shot('s', 'audio')],
    })
    await edit('replace_clip_audio', { clipId: 'clip-b', sourceId: 'node-exact' })
    const addedAudio = timeline().tracks.filter((t) => t.type === 'audio').flatMap((t) => t.clips)
    expect(addedAudio).toHaveLength(1)
    expect(addedAudio[0]).toMatchObject({ sourceNodeId: 'node-exact', startFrame: 240, endFrame: 360, offsetStartFrame: 0, offsetEndFrame: 0 })
  })

  it('异常路径整批不落盘：声音太短、非音频来源、非视频目标、第二条旁白出错均精确归因', async () => {
    useGenerationCanvasStore.setState({
      nodes: [shot('a'), shot('b'), shot('c'), shot('d'), shot('short', 'audio'), shot('s', 'audio'), shot('pic', 'image')],
    })
    const soundId = await narration(0)
    const tooShort = await refusal('replace_clip_audio', { clipId: 'clip-b', sourceId: 'node-short' })
    expect(tooShort).toContain('30 short')
    expect(tooShort).not.toMatch(/^items\[/)
    expect(item('clip-b')?.audio?.muted).not.toBe(true)
    expect(await refusal('add_voiceovers', { items: [{ sourceId: 'node-pic', startFrame: 0 }] }))
      .toMatch(/^items\[0\]: node-pic is image, not audio/)
    const nonAudio = await refusal('replace_clip_audio', { clipId: 'clip-b', sourceId: 'node-d' })
    expect(nonAudio).toMatch(/^node-d is video, not audio/)
    const nonVideo = await refusal('replace_clip_audio', { clipId: soundId, sourceId: 'node-s' })
    expect(nonVideo).toMatch(new RegExp(`^${soundId} is audio`))
    expect(await refusal('add_voiceovers', { items: [{ sourceId: 'node-s', startFrame: 120 }, { sourceId: 'node-d', startFrame: 180 }] }))
      .toMatch(/^items\[1\]: node-d is video, not audio/)
  })

  it('同一计划里先移动/裁剪视频再 replace_clip_audio，按更新后的范围对齐且回放报 appliedOperationCount', async () => {
    const revision = timelineRevision(timeline())
    const request = {
      projectId: 'project-a',
      receiptProposalId: 'receipt-475',
      approvalId: 'approval-475',
      actionHash: 'b'.repeat(64),
      signal: new AbortController().signal,
      assertCurrent: () => undefined,
      input: {
        operation: 'apply_edit_plan',
        planId: 'plan-475',
        summary: 'Move, trim then replace audio',
        baseRevision: revision,
        operations: [
          { kind: 'move', clipId: 'clip-b', startFrame: 60, layer: 1 },
          { kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -30 },
          { kind: 'replace-clip-audio', clipId: 'clip-b', sourceId: 'node-s' },
        ],
      },
      target: { kind: 'timeline', clipIds: [] },
      preconditions: { timeline: { revision } },
    } as unknown as TimelineWriteTargetExecution
    const first = await executeTimelineWriteTarget(request)
    expect(first).toMatchObject({ applied: true, appliedOperationCount: 3 })
    expect(item('clip-b')).toMatchObject({ startFrame: 60, endFrame: 150, audio: { muted: true } })
    const addedAudio = timeline().tracks.filter((t) => t.type === 'audio').flatMap((t) => t.clips)
    expect(addedAudio).toHaveLength(1)
    expect(addedAudio[0]).toMatchObject({ startFrame: 60, endFrame: 150 })
    const afterRevision = timelineRevision(timeline())
    const replay = await executeTimelineWriteTarget(request)
    expect(replay).toMatchObject({ applied: false, replayed: true, appliedOperationCount: 3 })
    expect(timelineRevision(timeline())).toBe(afterRevision)
    expect(timeline().tracks.filter((t) => t.type === 'audio').flatMap((t) => t.clips)).toHaveLength(1)
  })

  it('混有前序非法切分、换音与后续缺失来源时，不吞掉前序内核错误且保留原条目归因', async () => {
    const revision = timelineRevision(timeline())
    const result = await executeTimelineWriteTarget({
      projectId: 'project-a',
      receiptProposalId: 'receipt-475-mixed',
      approvalId: 'approval-475-mixed',
      actionHash: 'c'.repeat(64),
      signal: new AbortController().signal,
      assertCurrent: () => undefined,
      input: {
        operation: 'apply_edit_plan',
        planId: 'plan-475-mixed',
        summary: 'Invalid split + replace + missing voiceover',
        baseRevision: revision,
        operations: [
          { kind: 'place-voiceovers', items: [{ sourceId: 'node-s', startFrame: 0 }] },
          { kind: 'split', clipId: 'clip-b', atFrame: 999 },
          { kind: 'replace-clip-audio', clipId: 'clip-b', sourceId: 'node-s' },
          { kind: 'place-voiceovers', items: [{ sourceId: 'node-missing', startFrame: 30 }] },
        ],
      },
      target: { kind: 'timeline', clipIds: [] },
      preconditions: { timeline: { revision } },
    } as unknown as TimelineWriteTargetExecution)
    expect(timelineRevision(timeline())).toBe(revision)
    const diagnostics = 'diagnostics' in result ? result.diagnostics ?? [] : []
    expect(diagnostics.some((d) => d.operationIndex === 1 && !d.code.endsWith('_not_found'))).toBe(true)
    expect(diagnostics.some((d) => d.operationIndex === 3 && d.path === 'operations.3.items.0.sourceId')).toBe(true)
  })

  it('外部 MCP timelineEditPlanSchema 接受标准操作，拒绝内部操作 place-voiceovers 与 replace-clip-audio', () => {
    const base = { planId: 'p', summary: 's', baseRevision: 'r' }
    const mute = { kind: 'clip-audio', clipId: 'clip-b', audio: { muted: true } }
    expect(timelineEditPlanSchema.safeParse({ ...base, operations: [mute] }).success).toBe(true)
    expect(timelineEditPlanSchema.safeParse({ ...base, operations: [{ ...mute, audioPairClipId: 'other' }] }).success).toBe(false)
    expect(timelineEditPlanSchema.safeParse({
      ...base,
      operations: [{ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -30 }],
    }).success).toBe(true)
    expect(timelineEditPlanSchema.safeParse({
      ...base,
      operations: [{ kind: 'place-voiceovers', items: [{ sourceId: 'node-s', startFrame: 0 }] }],
    }).success).toBe(false)
    expect(timelineEditPlanSchema.safeParse({
      ...base,
      operations: [{ kind: 'replace-clip-audio', clipId: 'clip-b', sourceId: 'node-s' }],
    }).success).toBe(false)
  })

  it('反例 1：一次 add_voiceovers 放 9 段重叠旁白，回执 note 有界不爆 capability_receipt_unresolved，9 段全在 changed 且一步撤销', async () => {
    useGenerationCanvasStore.setState({
      nodes: [shot('a'), shot('b'), shot('c'), shot('d'), shot('short', 'audio'), shot('s', 'audio')],
    })
    const before = timeline()
    const receipt = await edit('add_voiceovers', {
      items: [
        { sourceId: 'node-short', startFrame: 0 },
        { sourceId: 'node-short', startFrame: 90 },
        { sourceId: 'node-short', startFrame: 180 },
        { sourceId: 'node-short', startFrame: 270 },
        { sourceId: 'node-s', startFrame: 0 },
        { sourceId: 'node-s', startFrame: 15 },
        { sourceId: 'node-s', startFrame: 30 },
        { sourceId: 'node-s', startFrame: 45 },
        { sourceId: 'node-s', startFrame: 60 },
      ],
    })
    expect(receipt.changed).toHaveLength(9)
    for (const note of receipt.notes ?? []) {
      expect(note.length).toBeLessThanOrEqual(1_000)
    }
    const saved = loadTimeline(saveTimeline(timeline(), null)).timeline
    const audioClips = saved.tracks.filter((track) => track.type === 'audio').flatMap((track) => track.clips)
    expect(audioClips).toHaveLength(9)
    expect(audioClips.map((c) => `${c.startFrame}-${c.endFrame}`).sort()).toEqual([
      '0-360', '0-90', '15-375', '180-270', '270-360', '30-390', '45-405', '60-420', '90-180',
    ])
    useWorkbenchStore.getState().undoTimeline()
    expect(timeline().tracks.filter((track) => track.type === 'audio').flatMap((track) => track.clips))
      .toEqual(before.tracks.filter((track) => track.type === 'audio').flatMap((track) => track.clips))
  })

  it('换声不能按可自定的片段编号删除另一段独立音频', async () => {
    const id = 'audio-for-clip-b'
    const revision = timelineRevision(timeline())
    const plan = timelineEditPlanSchema.parse({
      planId: 'opening-music', baseRevision: revision, summary: 'Place opening music',
      operations: [{ kind: 'place', startFrame: 0, items: [{ clipId: id, sourceId: 'asset-9', sourceEndFrame: 90 }] }],
    })
    const placed = await executeTimelineWriteTarget({
      projectId: 'project-a', receiptProposalId: 'receipt-opening-music', approvalId: 'approval-opening-music',
      actionHash: 'a'.repeat(64), signal: new AbortController().signal, assertCurrent: () => undefined,
      input: { operation: 'apply_edit_plan', ...plan },
      target: { kind: 'timeline', clipIds: [] }, preconditions: { timeline: { revision } },
    } as unknown as TimelineWriteTargetExecution)
    expect(placed).toMatchObject({ applied: true })
    expect(item(id)).toMatchObject({ type: 'audio', startFrame: 0, endFrame: 90 })
    expect(item('clip-b')).toMatchObject({ type: 'video', startFrame: 240, endFrame: 360 })
    expect(item('clip-b')?.audio?.muted).not.toBe(true)
    const openingMusic = structuredClone(item(id))
    useGenerationCanvasStore.setState(({ nodes }) => ({ nodes: [...nodes, shot('alt', 'audio')] }))
    expect(await refusal('replace_clip_audio', { clipId: 'clip-b', sourceId: 'node-alt' })).toContain(id)
    expect(item(id)).toEqual(openingMusic)
  })

  it('换声配对经保存和重新打开仍然有效，原位换音保留手调音量', async () => {
    await edit('replace_clip_audio', { clipId: 'clip-b', sourceId: 'node-s' })
    const audioId = timeline().tracks.find((track) => track.type === 'audio')!.clips[0]!.id
    await edit('set_clip_properties', { items: [{ clipId: audioId, gainDb: -6 }] })
    const saved = saveTimeline(timeline(), null)
    seedTimeline()
    useWorkbenchStore.setState({ timeline: loadTimeline(saved).timeline })
    useGenerationCanvasStore.setState(({ nodes }) => ({ nodes: [...nodes, shot('alt', 'audio')] }))
    await edit('replace_clip_audio', { clipId: 'clip-b', sourceId: 'node-alt' })
    expect(timeline().tracks.flatMap((track) => track.clips).filter((clip) => clip.type === 'audio'))
      .toMatchObject([{ id: audioId, sourceNodeId: 'node-alt', startFrame: 240, endFrame: 360, audio: { gainDb: -6 } }])
    useWorkbenchStore.getState().undoTimeline()
    expect(item(audioId)).toMatchObject({ sourceNodeId: 'node-s', audio: { gainDb: -6 } })
    useWorkbenchStore.getState().redoTimeline()
    expect(item(audioId)).toMatchObject({ sourceNodeId: 'node-alt', audio: { gainDb: -6 } })
  })

  it.each(['video', 'audio'])('换声配对中的 %s 被单独换过素材，编号与区间都没变也不误替换', async (kind) => {
    await edit('replace_clip_audio', { clipId: 'clip-b', sourceId: 'node-s' })
    const audioId = timeline().tracks.find((track) => track.type === 'audio')!.clips[0]!.id
    useGenerationCanvasStore.setState(({ nodes }) => ({ nodes: [...nodes, shot('alt', 'audio'), shot('exact', 'audio')] }))
    await edit('swap_clip_media', kind === 'video' ? { clipId: 'clip-b', sourceId: 'node-d' } : { clipId: audioId, sourceId: 'node-alt' })
    expect(item('clip-b')?.audio?.muted).toBe(true)
    expect(item(audioId)).toMatchObject({ startFrame: 240, endFrame: 360 })
    expect(await refusal('replace_clip_audio', { clipId: 'clip-b', sourceId: 'node-exact' })).toContain(audioId)
  })

  it('反例 2：同一视频二次 replace_clip_audio 只替换上次替换项并保留独立配乐，撤销重做一致；未归属的已静音重叠音频明确拒收', async () => {
    useGenerationCanvasStore.setState({
      nodes: [shot('a'), shot('b'), shot('c'), shot('d'), shot('alt', 'audio'), shot('exact', 'audio'), shot('s', 'audio')],
    })
    const lane = await openTimelineLane()
    const callInTurn = async <T extends TimelineToolName>(tool: T, args: Args<T>, turnId: string): Promise<Receipt> => {
      const outcome = await lane.call(tool, args, turnId)
      if (!outcome.ok) throw new Error(JSON.stringify(outcome))
      return JSON.parse(outcome.text) as Receipt
    }
    const bgmId = (await callInTurn('add_clips', { clips: [{ sourceId: 'node-s', sourceEndFrame: 360, startFrame: 0 }] }, 'turn-bgm')).changed[0].clipId
    await callInTurn('replace_clip_audio', { clipId: 'clip-b', sourceId: 'node-alt' }, 'turn-replace-1')
    await callInTurn('replace_clip_audio', { clipId: 'clip-b', sourceId: 'node-exact' }, 'turn-replace-2')

    const audibleAt300 = () => timeline().tracks
      .filter((t) => t.type === 'audio')
      .flatMap((t) => t.clips)
      .filter((c) => c.startFrame <= 300 && c.endFrame > 300 && !c.audio?.muted)
      .map((c) => c.sourceNodeId)
      .sort()
    expect(item('clip-b')?.audio?.muted).toBe(true)
    expect(audibleAt300()).toEqual(['node-exact', 'node-s'])
    // 撤销第二轮 → 回到 alt + s；重做 → 回到 exact + s
    useWorkbenchStore.getState().undoTimeline()
    expect(audibleAt300()).toEqual(['node-alt', 'node-s'])
    useWorkbenchStore.getState().redoTimeline()
    expect(audibleAt300()).toEqual(['node-exact', 'node-s'])
    // 独立配乐原封不动
    expect(item(bgmId)).toMatchObject({ sourceNodeId: 'node-s', startFrame: 0, endFrame: 360 })

    // 另一视频 clip-c（360-480）已静音且已有未归属的精确同长音频：不按重叠误删，明确点名拒收
    await callInTurn('set_clip_properties', { items: [{ clipId: 'clip-c', muted: true }] }, 'turn-mute')
    const unattributedId = (await callInTurn('add_clips', { clips: [{ sourceId: 'node-exact', startFrame: 360, sourceEndFrame: 120 }] }, 'turn-other')).changed[0].clipId
    const ambiguous = await refusal('replace_clip_audio', { clipId: 'clip-c', sourceId: 'node-alt' })
    expect(ambiguous).toContain(unattributedId)
    expect(item(unattributedId)).toBeTruthy()
  })

  it('反例 3：未出片视频节点带首帧图 node-pf 时，声音入口绝不建议用图片首帧占位，画面入口仍建议 node-pf', async () => {
    const notReady = { status: 'idle' as const, result: undefined }
    const frame = { meta: { storyboardKeyframe: true } }
    useGenerationCanvasStore.setState({
      nodes: [
        shot('a'), shot('b'), shot('c'), shot('d'),
        shot('pf', 'image', { ...frame }),
        shot('p', 'video', { shotIndex: 1, ...notReady }),
      ],
      edges: [{ id: 'pf-p', source: 'node-pf', target: 'node-p', mode: 'first_frame' }],
    })
    const voiceoverErr = await refusal('add_voiceovers', { items: [{ sourceId: 'node-p', startFrame: 0 }] })
    expect(voiceoverErr).not.toContain('node-pf')
    expect(voiceoverErr).toContain('audio')
    const replaceErr = await refusal('replace_clip_audio', { clipId: 'clip-b', sourceId: 'node-p' })
    expect(replaceErr).not.toContain('node-pf')
    expect(replaceErr).toContain('audio')
    const pictureErr = await refusal('add_clips', { clips: [{ sourceId: 'node-p' }] })
    expect(pictureErr).toContain('write node-pf to hold its place')
  })
})

describe('set_aspect_ratio（#488 三条必过反例 + 幂等）', () => {
  it('同一轮改竖版并剪短第一镜，一步撤销、一步重做整轮', async () => {
    useWorkbenchStore.getState().setTimelinePlayhead(0)
    const lane = await openTimelineLane()
    const saved = () => JSON.stringify(saveTimeline(timeline(), null))
    const before = saved()
    await edit('set_aspect_ratio', { aspectRatio: '9:16' }, lane)
    await edit('set_clip_properties', { items: [{ clipId: 'clip-a', durationFrames: 90, ripple: true }] }, lane)
    expect(viewedAspect(timeline())).toBe('9:16')
    expect(clips()).toEqual(['clip-a 0-90', 'clip-b 90-210', 'clip-c 210-330'])
    const after = saved()
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toHaveLength(1)
    useWorkbenchStore.getState().undoTimeline()
    expect(saved()).toBe(before)
    useWorkbenchStore.getState().redoTimeline()
    expect(saved()).toBe(after)
  })

  it('反例 1：传错值 9x16 被拒，时间轴不动，且错误说明列出全部 7 个合法值', async () => {
    const before = timelineRevision(timeline())
    const parsed = TIMELINE_TOOLS.set_aspect_ratio.schema.safeParse({ aspectRatio: '9x16' })
    expect(parsed.success).toBe(false)
    if (!parsed.success) {
      const rendered = issuesFromZod(parsed.error.issues, { aspectRatio: '9x16' }).map(renderToolInputIssue).join('\n')
      for (const ratio of ['16:9', '9:16', '1:1', '4:5', '3:4', '4:3', '21:9']) {
        expect(rendered).toContain(ratio)
      }
      expect(rendered).toContain('Did you mean "9:16"')
    }
    await expect((await openTimelineLane()).call('set_aspect_ratio', { aspectRatio: '9x16' })).rejects.toThrow(/aspectRatio/)
    expect(timelineRevision(timeline())).toBe(before)
    expect(viewedAspect(timeline())).toBe('16:9')
  })

  it('反例 2：改画幅后再调取景，一步撤回同时恢复画幅和构图', async () => {
    const [beforeRev, lane] = [timelineRevision(timeline()), await openTimelineLane()]
    const beforeFramings = timeline().tracks.flatMap((t) => t.clips).map((c) => c.framings)
    const read1 = await lane.call('read_timeline')
    expect(read1).toMatchObject({ ok: true, text: expect.stringContaining('"aspectRatio":"16:9"') })

    const switched = await edit('set_aspect_ratio', { aspectRatio: '9:16' }, lane) as Receipt & { aspectRatio?: string; applied?: boolean }
    expect(switched.aspectRatio).toBe('9:16')
    expect(switched.applied).toBe(true)
    expect(switched.notes?.[0]).toContain('top/bottom black bars')
    expect(switched.notes?.[0]).toContain('clip-a (a)')
    expect(viewedAspect(timeline())).toBe('9:16')

    await edit('set_clip_properties', { items: [{ clipId: 'clip-a', fit: 'cover' }] }, lane)
    expect(item('clip-a')?.framings?.['9:16']?.fit).toBe('cover')
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toHaveLength(1)

    expect(await lane.call('undo')).toMatchObject({ ok: true })
    expect(timelineRevision(timeline())).toBe(beforeRev)
    expect(viewedAspect(timeline())).toBe('16:9')
    expect(timeline().tracks.flatMap((t) => t.clips).map((c) => c.framings)).toEqual(beforeFramings)
  })

  it('反例 3：已手调过取景的镜头在切画幅后保留原手调参数（不被覆盖）', async () => {
    const manual16x9 = { fit: 'cover' as const, scale: 1.5, offsetX: 0.12, offsetY: -0.08 }
    const manualEvery = { fit: 'cover' as const, scale: 1.25, offsetX: -0.05, offsetY: 0.04 }
    const framed = editTimeline(useWorkbenchStore.getState().timeline, [{ kind: 'clip-framing', clipId: 'clip-a', framing: manual16x9 }]).timeline
    const saved = saveTimeline(framed, null)
    useWorkbenchStore.setState({
      timeline: loadTimeline({
        ...saved,
        tracks: saved.tracks.map((track) => ({
          ...track,
          clips: (track.clips ?? []).map((clip) => (clip as { id?: string }).id === 'clip-b'
            ? { ...(clip as Record<string, unknown>), framingIn: { every: manualEvery } }
            : clip),
        })),
      }).timeline,
    })
    const lane = await openTimelineLane()
    await edit('set_aspect_ratio', { aspectRatio: '9:16' }, lane)
    expect(viewedAspect(timeline())).toBe('9:16')
    expect(item('clip-a')?.framings?.['16:9']).toEqual(manual16x9)
    expect(item('clip-b')?.framings?.every).toEqual(manualEvery)
    // 再切回片子里已有的 16:9 视角：不新增重复画幅，手调取景仍完好。
    const back = await edit('set_aspect_ratio', { aspectRatio: '16:9' }, lane) as Receipt & { aspectRatio?: string; applied?: boolean }
    expect(back.applied).toBe(true)
    expect(back.aspectRatio).toBe('16:9')
    expect(viewedAspect(timeline())).toBe('16:9')
    expect(item('clip-a')?.framings?.['16:9']).toEqual(manual16x9)
  })

  it('反例 4：看着历史版本时，助手切已有画幅和调取景都落在现在这条片子上', async () => {
    const store = useWorkbenchStore.getState
    const old = loadTimeline(structuredClone(timeline())).timeline
    store().setCompositionAspect('9:16')
    store().viewCompositionAspect('16:9')
    expect(timeline().aspects).toContain('9:16')
    expect(viewedAspect(timeline())).toBe('16:9')

    store().openTimelineVersions()
    store().viewTimelineVersion('old', old)
    try {
      const preview = store().timelineVersionsOpen?.viewed
      expect(preview?.id).toBe('old')
      expect(viewedAspect(preview!.timeline)).toBe('16:9')
      const undoBefore = [...store().timelineHistory.entries.pastStates]
      const revisionBefore = timelineRevision(timeline())
      const lane = await openTimelineLane()

      const switched = await lane.call('set_aspect_ratio', { aspectRatio: '9:16' })
      if (!switched.ok) throw new Error(JSON.stringify(switched))
      expect(JSON.parse(switched.text)).toMatchObject({ applied: true, aspectRatio: '9:16' })
      expect(switched.nextAction?.userSees).toContain('9:16')
      expect(switched.nextAction?.userSees).toMatch(/no undo step/i)
      expect(switched.nextAction?.userSees).not.toMatch(/nothing .*changed|one undo|marked|highlight/i)
      const read = await lane.call('read_timeline')
      expect(read).toMatchObject({ ok: true, text: expect.stringContaining('"aspectRatio":"9:16"') })
      expect(viewedAspect(timeline())).toBe('9:16')
      expect(timelineRevision(timeline())).toBe(revisionBefore)
      expect(store().timelineHistory.entries.pastStates).toEqual(undoBefore)
      expect(store().timelineVersionsOpen?.viewed).toBe(preview)

      await edit('set_clip_properties', { items: [{ clipId: 'clip-a', fit: 'cover' }] }, lane)
      expect(item('clip-a')?.framings?.['9:16']?.fit).toBe('cover')
      expect(item('clip-a')?.framings?.['16:9']).toBeUndefined()
      expect(store().timelineVersionsOpen?.viewed).toBe(preview)
      expect(viewedAspect(preview!.timeline)).toBe('16:9')
      expect(store().timelineHistory.entries.pastStates).toHaveLength(undoBefore.length + 1)
    } finally {
      store().closeTimelineVersions()
    }
  })

  it('幂等：本来就是 16:9 时再改 16:9，什么都不改、不入撤销栈', async () => {
    const before = timelineRevision(timeline())
    const lane = await openTimelineLane()
    const receipt = await edit('set_aspect_ratio', { aspectRatio: '16:9' }, lane) as Receipt & { applied?: boolean; changeId?: string }
    expect(receipt.applied).toBe(false)
    expect(receipt.changeId).toBeUndefined()
    expect(receipt.notes).toEqual(['Already 16:9; nothing on the timeline changed'])
    expect(timelineRevision(timeline())).toBe(before)
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toHaveLength(0)
  })
})
