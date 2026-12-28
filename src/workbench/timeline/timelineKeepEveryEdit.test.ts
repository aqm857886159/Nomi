import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TIMELINE_OPERATIONS, timelineOperationSchema, type ModelTimelineOperation } from '../../../electron/shared/timeline/timelineOperations'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createTimelineHistory } from '../history/historyMiddleware'
import { readCurrentWorkbenchProjectContent } from '../project/workbenchProjectContent'
import { useWorkbenchStore } from '../workbenchStore'
import { executeTimelineWriteTarget } from './agent/timelineCapabilityTarget'
import { timelineRevision, type TimelineOperation } from './kernel/timelineKernel'
import { newerClip } from './kernel/timelineNewerFile.testkit'
import { loadTimeline } from './kernel/timelineSavedForm'
import { commitTimelineEdit } from './timelineCommit'
import type { TimelineClip } from './timelineTypes'

// 「操作 × 放在哪」全表：新版 Nomi 在每样东西上（连同它里面的每一层）各写了一个记号，用这一版做一个操作再存，
// 除了这个操作本来就该删掉、该变两份的，记号一个不少，还在原来那样东西上，也没有两样东西用同一个编号。

/** 操作名直接从操作类型推出来，不另抄：内核或模型的操作表多一个，下面那张表缺一行，类型检查就红。 */
type OperationName<O = TimelineOperation> = O extends { kind: infer K extends string; action: infer A extends string } ? `${K} ${A}` : O extends { kind: infer K extends string } ? K : never
/**
 * gone / twice / apart：这个操作按规矩删掉、变两份、两头拉开了的东西（用它的记号称呼）。
 * agent：模型那边写法不同的（它写来源编号，不写备好的片段）。没写又过不了模型那张表的，只走手动。
 */
type Case = {
  does: string; edit: (tail: (id: string) => string) => TimelineOperation[]; agent?: (tail: (id: string) => string) => ModelTimelineOperation[]
  gone?: string[]; twice?: string[]; apart?: string[]
}

const newerFile = () => mark({
  version: 2, fps: 30, aspect: '16:9', aspectAuthority: 'explicit', resolution: '2160p', quality: 'standard', scale: 1, playheadFrame: 0,
  markers: [{ frame: 45 }],
  tracks: [
    { id: 'videoTrack', type: 'video', label: '主画面', locked: true, clips: ['a', 'b', 'c', 'd', 'e'].map((id, at) => newerClip(id, 'video', at * 60, at * 60 + 60, look())) },
    { id: 'imageTrack', type: 'image', label: '图片轨', hidden: true, clips: [newerClip('pic', 'image', 0, 300, { framing: { fit: 'cover' } })] },
    { id: 'trk_9', kind: 'audio', label: '配乐', muted: true, clips: [newerClip('song', 'audio', 0, 200), newerClip('storyboard-caption-new', 'audio', 200, 300)] },
    { id: 'audioTrack', type: 'audio', label: '音频轨', muted: true, clips: [newerClip('voice', 'audio', 130, 170, look())] },
  ],
  textClips: [
    { id: 't1', text: '第一句', style: 'caption', startFrame: 0, endFrame: 40, position: { x: 0.5, y: 0.8 } },
    { ref: 'title-card', startFrame: 40, endFrame: 60 },
    { id: 't2', text: '第二句', style: 'karaoke', startFrame: 65, endFrame: 85, position: { x: 0.5, y: 0.8 } },
  ],
  transitions: [
    { fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 6 },
    { fromClipId: 'b', toClipId: 'c', type: 'glitch', durationFrames: 8, curve: { ease: 'in' } },
    { fromClipId: 'c', toClipId: 'd', type: 'fade', durationFrames: 4 },
    { fromClipId: 'd', toClipId: 'e', type: 'cut' },
    { fromClipId: 'song', toClipId: 'storyboard-caption-new', type: 'crossfade' },
  ],
}, 'file') as SavedFile
const look = () => ({ audio: { gainDb: -6, muted: false, fadeInFrames: 5, fadeOutFrames: 5 }, framing: { fit: 'cover', scale: 1.2 }, blend: { mode: 'screen' } })
/** 每一层对象都写上 mark：自己的名字；里面那层接在后面（a.audio）。 */
function mark(value: unknown, name: string): unknown {
  if (Array.isArray(value)) return value.map((item) => mark(item, item.id ?? item.ref ?? (item.fromClipId ? `${item.fromClipId}>${item.toClipId}` : 'marker')))
  return value && typeof value === 'object' ? { ...Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, mark(entry, `${name}.${key}`)])), mark: name } : value
}

type Item = Record<string, unknown> & { id: string; mark: string; fromClipId: string; toClipId: string }
type SavedFile = Record<string, unknown> & { tracks: Array<Record<string, unknown> & { clips: Item[] }>; textClips: Item[]; transitions: Item[] }
const marksIn = (value: unknown): string[] => typeof value !== 'object' || !value ? [] : Object.entries(value)
  .flatMap(([key, entry]) => key === 'mark' ? [String(entry)] : marksIn(entry))
/** 五个位置上各有哪些记号，照文件里的先后。 */
const marksAt = ({ tracks, textClips, transitions, ...top }: SavedFile) => ({
  片段: tracks.flatMap((track) => marksIn(track.clips)),
  转场: marksIn(transitions),
  字幕: marksIn(textClips),
  整条轨: tracks.flatMap(({ clips: _clips, ...track }) => marksIn(track)),
  项目顶层: marksIn(top),
})
type Marks = ReturnType<typeof marksAt>
const at = (marks: Marks, change: (list: string[], position: keyof Marks) => string[]) =>
  Object.fromEntries(Object.entries(marks).map(([position, list]) => [position, change(list, position as keyof Marks)]))
const belongs = (name: string) => (item: string) => item === name || item.startsWith(`${name}.`)

const swapped = { id: 'other', type: 'video', sourceNodeId: 'node-new', label: '重做', startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0, url: 'nomi-local://asset/project/assets/new' } satisfies TimelineClip
const placed: TimelineClip = { ...swapped, id: 'placed' }
const still: TimelineClip = { ...swapped, type: 'image', sourceNodeId: 'node-still' }
const song: TimelineClip = { ...swapped, id: 'placed-song', type: 'audio', sourceNodeId: 'node-song' }
/** 台词那条字幕想要的编号，看不到的配乐轨上已经有一段在用。 */
const line = { id: 'storyboard-caption-new', sourceNodeId: 'node-new', text: '台词', style: 'caption' } as const
const canvasNode = (id: string, kind: 'video' | 'image' | 'audio', meta: Record<string, unknown> = {}) => ({
  id, kind, title: id, status: 'success', position: { x: 0, y: 0 }, meta,
  result: { id: `${id}-r1`, type: kind, url: `nomi-local://asset/project/assets/${id}`, durationSeconds: 2, createdAt: 1 },
}) as GenerationCanvasNode

const EDITS: Record<OperationName, Case[]> = {
  move: [
    { does: '挪远', edit: () => [{ kind: 'move', clipId: 'e', startFrame: 500 }], gone: ['d>e'] },
    { does: '换次序', edit: () => [{ kind: 'move', clipId: 'e', startFrame: 0 }], gone: ['d>e'] },
    { does: '排到某一镜前面', edit: () => [{ kind: 'move', clipId: 'e', beforeClipId: 'a' }], gone: ['d>e'] },
  ],
  remove: [
    { does: '留空当', edit: () => [{ kind: 'remove', clipId: 'e' }], gone: ['e', 'd>e'] },
    { does: '靠拢', edit: () => [{ kind: 'remove', clipIds: ['a'], ripple: true }], gone: ['a', 'a>b', 't1'] },
  ],
  split: [
    { does: '切转场前面那一镜', edit: (tail) => [{ kind: 'split', clipId: tail('b'), atFrame: 110 }, { kind: 'split', clipId: 'a', atFrame: 30 }], twice: ['a', 'b'] },
    { does: '切转场后面那一镜', edit: () => [{ kind: 'split', clipId: 'e', atFrame: 270 }], twice: ['e'] },
    { does: '连着切三刀', edit: (tail) => [
      { kind: 'split', clipId: tail('c'), atFrame: 160, rightClipId: 'c-x' }, { kind: 'split', clipId: 'c-x', atFrame: 170, rightClipId: 'c-y' }, { kind: 'split', clipId: 'voice', atFrame: 150 },
    ], twice: ['c', 'c', 'voice'] },
  ],
  trim: [
    { does: '裁两头', edit: (tail) => [{ kind: 'trim', clipId: tail('b'), edge: 'right', deltaFrame: -5 }, { kind: 'trim', clipId: 'a', edge: 'left', deltaFrame: 5 }], apart: ['b>c'] },
    { does: '裁短，后面跟着合拢', edit: (tail) => [{ kind: 'trim', clipId: tail('b'), edge: 'right', deltaFrame: -5, ripple: true }, { kind: 'trim', clipId: 'a', edge: 'left', deltaFrame: 5, ripple: true }] },
  ],
  'source-window': [{ does: '换用素材的哪一段', edit: () => [{ kind: 'source-window', clipId: 'e', sourceStartFrame: 10, sourceEndFrame: 40 }] }],
  // 各轨一起挪，横跨那一帧的背景图先拿走。
  ripple: [{ does: '从某一帧起整体挪', edit: () => [{ kind: 'remove', clipId: 'pic' }, { kind: 'ripple', fromFrame: 240, deltaFrame: 30 }], gone: ['pic', 'd>e'] }],
  'transition set': [
    { does: '换成认得的类型', edit: (tail) => [{ kind: 'transition', action: 'set', fromClipId: tail('b'), toClipId: 'c', type: 'dissolve' }] },
    { does: '只改时长', edit: (tail) => [{ kind: 'transition', action: 'set', fromClipId: tail('b'), toClipId: 'c', type: 'cut', durationFrames: 3 }, { kind: 'transition', action: 'set', fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 9 }] },
  ],
  'transition remove': [{ does: '删转场', edit: (tail) => [{ kind: 'transition', action: 'remove', fromClipId: tail('b'), toClipId: 'c' }], gone: ['b>c'] }],
  'caption-look': [{ does: '整片字幕换色', edit: () => [{ kind: 'caption-look', clipId: 't1', applyToAll: true, edit: { color: '#ffaa22' } }] }],
  'spoken-captions': [{ does: '听出来的字幕一次上齐', edit: () => [{ kind: 'spoken-captions', lines: [{ text: '你好', sourceNodeId: 'node-a', startFrame: 200, endFrame: 215 }, { text: '再见', startFrame: 215, endFrame: 230 }] }] }],
  'text add': [{ does: '加一条', edit: () => [{ kind: 'text', action: 'add', id: 't9', text: '新的', style: 'caption', startFrame: 200, endFrame: 230 }] }],
  'text edit': [
    { does: '改字', edit: () => [{ kind: 'text', action: 'edit', clipId: 't2', text: '改过' }] },
    { does: '样式、时间、位置一次改完', edit: () => [{ kind: 'text', action: 'edit', clipId: 't2', style: 'title', startFrame: 190, endFrame: 220, position: { x: 0.2, y: 0.3 }, scale: 1.5 }] },
  ],
  'text style': [{ does: '换样式', edit: () => [{ kind: 'text', action: 'style', clipId: 't2', style: 'title' }] }],
  'text time': [{ does: '改时间', edit: () => [{ kind: 'text', action: 'time', clipId: 't2', startFrame: 190, endFrame: 220 }] }],
  'text layout': [{ does: '挪位置、放大', edit: () => [{ kind: 'text', action: 'layout', clipId: 't2', position: { x: 0.2, y: 0.3 }, scale: 1.5 }] }],
  'text remove': [{ does: '删字幕', edit: () => [{ kind: 'text', action: 'remove', clipId: 't2' }], gone: ['t2'] }],
  'clip-audio': [{ does: '改声音', edit: () => [{ kind: 'clip-audio', clipId: 'a', audio: { gainDb: -3 } }, { kind: 'clip-audio', clipId: 'voice', audio: { muted: true } }] }],
  'clip-framing': [{ does: '改取景', edit: () => [{ kind: 'clip-framing', clipId: 'a', framing: { scale: 2 } }, { kind: 'clip-framing', clipId: 'pic', framing: { fit: 'contain' } }] }],
  aspect: [{ does: '换画幅', edit: () => [{ kind: 'aspect', aspectRatio: '9:16', authority: 'explicit' }], agent: () => [{ kind: 'aspect', aspectRatio: '9:16' }] }],
  'aspect-away': [{ does: '加两种画幅再去掉一种', edit: () => [{ kind: 'aspect', aspectRatio: '9:16', authority: 'explicit' }, { kind: 'aspect', aspectRatio: '1:1', authority: 'explicit' }, { kind: 'aspect-away', aspectRatio: '1:1' }] }],
  'close-gap': [{
    does: '挪开末镜再收掉空当', edit: () => [{ kind: 'move', clipId: 'e', startFrame: 500 }, { kind: 'close-gap', atFrame: 260 }], gone: ['d>e'],
  }],
  paste: [{
    does: '贴别的镜头到接缝，不把原转场挪给它', gone: ['a>b'],
    edit: () => [{ kind: 'paste', atFrame: 60, clipboard: { span: placed, pictures: [{ clip: placed }], riders: [] } }],
  }],
  duplicate: [
    { does: '复制一镜', edit: () => [{ kind: 'duplicate', clipId: 'a' }], twice: ['a'] },
    { does: '复制字幕', edit: () => [{ kind: 'duplicate', clipId: 't2' }], twice: ['t2'] },
  ],
  shift: [{ does: '几段一起拖', edit: () => [{ kind: 'shift', clipIds: ['e'], deltaFrame: 200 }], gone: ['d>e'] }],
  'mute-track': [{ does: '整轨静音', edit: () => [{ kind: 'mute-track', trackId: 'videoTrack', muted: true }, { kind: 'mute-track', trackId: 'audioTrack', muted: true }] }],
  place: [
    {
      does: '一串插到某一镜前面，带台词和转场',
      edit: () => [{ kind: 'place', beforeClipId: 'c', sequence: [{ clip: placed, caption: line, transition: { type: 'fade', durationFrames: 6 } }, { clip: { ...placed, id: 'placed-2' } }] }],
      agent: () => [{ kind: 'place', beforeClipId: 'c', items: [{ sourceId: 'node-new', clipId: 'placed' }, { sourceId: 'node-new', clipId: 'placed-2', sourceEndFrame: 40 }] }],
      gone: ['b>c'],
    },
    { does: '接到片尾', edit: () => [{ kind: 'place', sequence: [{ clip: placed, caption: line }] }], agent: () => [{ kind: 'place', items: [{ sourceId: 'node-new' }] }] },
    { does: '放一段声音', edit: () => [{ kind: 'place', startFrame: 300, sequence: [{ clip: song }] }], agent: () => [{ kind: 'place', startFrame: 300, items: [{ sourceId: 'node-song' }] }] },
    { does: '拖到空位上，接一条转场', edit: () => [{ kind: 'place', clips: [{ clip: placed, startFrame: 300 }], transitions: [{ fromClipId: 'e', toClipId: 'placed', type: 'fade' }] }] },
  ],
  replace: [
    { does: '换画面', edit: (tail) => [{ kind: 'replace', clipId: tail('b'), clip: swapped }], agent: (tail) => [{ kind: 'replace', clipId: tail('b'), sourceId: 'node-new' }] },
    { does: '换上重新生成的结果，比原来短', edit: () => [{ kind: 'replace', clipId: 'e', clip: { ...swapped, endFrame: 40, frameCount: 40 }, regenerated: true }] },
    { does: '同一条素材改从别处放起', edit: () => [{ kind: 'trim', clipId: 'e', edge: 'right', deltaFrame: -20 }, { kind: 'replace', clipId: 'e', sourceStartFrame: 10 }] },
    // 图片没有声音，调过的音量跟着去掉；换到另一条画面轨，接它的转场也去掉。背景图先拿走，给它腾位置。
    {
      does: '视频换成图片', gone: ['pic', 'd>e', 'e.audio'],
      edit: () => [{ kind: 'remove', clipId: 'pic' }, { kind: 'replace', clipId: 'e', clip: still }],
      agent: () => [{ kind: 'remove', clipId: 'pic' }, { kind: 'replace', clipId: 'e', sourceId: 'node-still' }],
    },
    {
      does: '换成图片再换回视频', gone: ['pic', 'd>e', 'e.audio'],
      edit: () => [{ kind: 'remove', clipId: 'pic' }, { kind: 'replace', clipId: 'e', clip: still }, { kind: 'replace', clipId: 'e', clip: swapped }],
      agent: () => [{ kind: 'remove', clipId: 'pic' }, { kind: 'replace', clipId: 'e', sourceId: 'node-still' }, { kind: 'replace', clipId: 'e', sourceId: 'node-new' }],
    },
  ],
}

vi.mock('../project/projectCanvasReadSurface', async (importOriginal) => ({
  ...await importOriginal<typeof import('../project/projectCanvasReadSurface')>(),
  isProjectExecutionContextCurrent: () => true,
}))
vi.mock('../../media/videoDurationProbe', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../media/videoDurationProbe')>(),
  readImageAspectRatio: async () => 1.5,
  readVideoMetadata: async () => ({ durationSeconds: 2, aspectRatio: undefined }),
}))
vi.mock('../../media/audioDurationProbe', () => ({ readAudioDurationSeconds: async () => 2 }))

const store = () => useWorkbenchStore.getState()
const savedNow = () => readCurrentWorkbenchProjectContent().timeline as unknown as SavedFile
const approval = { projectId: 'p', receiptProposalId: 'r', approvalId: 'a', actionHash: 'a'.repeat(64), signal: new AbortController().signal, assertCurrent: () => undefined }

/** 两条路都真的改到工作台里；改不成就是红：「全部拦下」过不了。 */
type Edits = readonly (TimelineOperation | ModelTimelineOperation)[]
const ROUTES: Record<'手动' | 'Agent', (operations: Edits) => Promise<void>> = {
  手动: async (operations) => {
    const next = commitTimelineEdit(store(), operations as TimelineOperation[])
    expect(next).not.toBeNull()
    useWorkbenchStore.setState(next!)
  },
  Agent: async (operations) => {
    const revision = timelineRevision(store().timeline)
    const input = { operation: 'apply_edit_plan' as const, planId: 'plan', summary: 'edit', baseRevision: revision, operations: operations.map((operation) => timelineOperationSchema.parse(operation)) }
    const target = { kind: 'timeline' as const, clipIds: store().timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.id)) }
    expect(await executeTimelineWriteTarget({ ...approval, input, target, preconditions: { timeline: { revision } } })).toMatchObject({ ok: true, applied: true })
  },
}
/** 「先切过」：后三条转场前面那一镜都切过一刀，指着的编号全换了；配音复制过一段。 */
const STARTS: Record<string, { before: TimelineOperation[]; tail: (id: string) => string; twice: string[] }> = {
  刚打开: { before: [], tail: (id) => id, twice: [] },
  先切过: {
    before: [['b', 90], ['c', 150], ['d', 210]].map(([clipId, atFrame]) => ({ kind: 'split', clipId: String(clipId), atFrame: Number(atFrame), rightClipId: `${clipId}2` }) as const).concat([{ kind: 'duplicate', clipId: 'voice' }] as never[]),
    tail: (id) => `${id}2`, twice: ['b', 'c', 'd', 'voice'],
  },
}

beforeEach(() => {
  useGenerationCanvasStore.setState({ edges: [], nodes: [canvasNode('node-new', 'video', { dialogue: '台词', transition: { type: 'fade', durationFrames: 6 } }), canvasNode('node-still', 'image'), canvasNode('node-song', 'audio')] })
  useWorkbenchStore.setState({ timelineHistory: createTimelineHistory(), detachedTimelineClips: {} })
  store().setTimeline(newerFile())
})

describe('操作 × 放在哪：新版写的东西一样不少', () => {
  const rows = Object.entries(EDITS).flatMap(([name, cases]) => cases.flatMap(({ edit, agent = edit, ...entry }) => Object.entries(STARTS).flatMap(([start, from]) => [
    { name, start, route: '手动' as const, operations: edit(from.tail), ...entry },
    ...(agent(from.tail).every((operation) => timelineOperationSchema.safeParse(operation).success) ? [{ name, start, route: 'Agent' as const, operations: agent(from.tail), ...entry }] : []),
  ])))

  it('模型那张表里的每种操作，下面都真有 Agent 走的一行', () => {
    const walked = rows.flatMap(({ route, operations }) => route === 'Agent' ? operations.map(({ kind }) => String(kind)) : [])
    expect([...new Set(walked)].sort()).toEqual([...new Set(Object.keys(TIMELINE_OPERATIONS).map((row) => row.replace('-by-part', '')))].sort())
  })

  it.each(rows)('$name $does（$start，$route）', async ({ start, route, operations, gone = [], twice = [], apart = [] }) => {
    const { before, twice: already } = STARTS[start]
    if (before.length > 0) await ROUTES.手动(before)
    const from = savedNow()
    await ROUTES[route](operations)
    const saved = savedNow()

    // 记号：该删的删、该变两份的变两份，别的一个不少，先后不变（转场按接缝认，列表里的先后没有意义）。
    const [was, now] = [marksAt(newerFile()), marksAt(saved)]
    const expected = at(was, (list) => {
      const left = [...list]
      for (const name of new Set(gone.flatMap((item) => list.filter(belongs(item))))) left.splice(left.indexOf(name), 1)
      return [...left, ...[...already, ...twice].flatMap((item) => [...new Set(list.filter(belongs(item)))])].sort()
    })
    expect(at(now, (list) => [...list].sort())).toEqual(expected)
    const order = (marks: Marks) => at(marks, (list, position) => position === '转场' ? [] : [...new Set(list)].filter((name) => now[position].includes(name)))
    expect(order(now)).toEqual(order(was))

    // 转场还在原来那条接缝上，认不出的类型只有亲手换过才变；同一条接缝不出两条。
    const clips = new Map(saved.tracks.flatMap((track) => track.clips).map((clip) => [clip.id, clip]))
    const authored = saved.transitions.filter((item) => item.mark)
    expect(authored.map(({ fromClipId, toClipId }) => [clips.get(fromClipId), clips.get(toClipId)])
      .map(([left, right]) => ({ seam: `${left?.mark}>${right?.mark}`, touching: left?.endFrame === right?.startFrame })))
      .toEqual(authored.map((item) => ({ seam: item.mark, touching: !apart.includes(item.mark) })))
    const retyped = operations.some((operation) => operation.kind === 'transition' && operation.action === 'set' && operation.type !== 'cut' && operation.toClipId === 'c')
    expect(authored.find((item) => item.mark === 'b>c')?.type).toBe(gone.includes('b>c') ? undefined : retyped ? 'dissolve' : 'glitch')
    const seams = saved.transitions.map((item) => `${item.fromClipId}>${item.toClipId}`)
    expect(new Set(seams).size).toBe(seams.length)
    const ids = [...saved.tracks.flatMap((track) => track.clips), ...saved.textClips].flatMap((item) => item.id ?? [])
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([])

    // 存下来的就是改后的那一份；再开再存、撤销、重做都对得上。
    const again = loadTimeline(saved).timeline
    expect(timelineRevision(again)).toBe(timelineRevision(store().timeline))
    expect(JSON.stringify(saved)).not.toContain('"unseen"')
    store().undoTimeline()
    expect(JSON.stringify(savedNow())).toBe(JSON.stringify(from))
    store().redoTimeline()
    expect(JSON.stringify(savedNow())).toBe(JSON.stringify(saved))
    store().setTimeline(saved)
    expect(JSON.stringify(savedNow())).toBe(JSON.stringify(saved))
  })
})
