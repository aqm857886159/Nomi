import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { trackAccepts, type TimelineClip, type TimelineState } from '../timelineTypes'
import { editTimeline, validateTimeline } from './timelineKernel'
import { TIMELINE_MAX_SCALE } from './timelineGeometry'
import type { TimelineOperation } from './timelineOperationRules'
import { useWorkbenchStore } from '../../workbenchStore'
import { createDefaultTimeline, loadTimeline, saveTimeline, type KernelTimeline } from './timelineSavedForm'

const load = (saved: unknown): KernelTimeline => loadTimeline(saved).timeline
/** 打开再存回去：盘上那份变成什么样。 */
const reopen = (saved: unknown) => {
  const { timeline, unread } = loadTimeline(saved)
  return saveTimeline(timeline, unread)
}
function videoTrackClips(timeline: KernelTimeline): TimelineClip[] {
  return timeline.tracks.find((t) => t.id === 'videoTrack')!.clips
}

describe('timeline composition fields', () => {
  it('fills incomplete timelines and strips unsupported settings without dropping tracks', () => {
    const defaults = { aspects: ['16:9'], aspectAuthority: 'default', resolution: '1080p', quality: 'standard' }
    expect(createDefaultTimeline()).toMatchObject(defaults)
    const legacy = { tracks: [{ id: 'imageTrack', type: 'image', label: '图片轨', clips: [
      { id: 'still', type: 'image', sourceNodeId: 'node-still', label: 'still', startFrame: 0, endFrame: 30, frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0 },
    ] }] }
    const normalized = load({ ...legacy, aspect: 'bad', aspectAuthority: 'auto', resolution: 'source', quality: 'max' })
    expect(normalized).toMatchObject(defaults)
    expect(videoTrackClips(normalized)).toEqual(legacy.tracks[0].clips)
  })

  it('keeps the serialized composition profile through repeated normalization', () => {
    const profile = { aspect: '4:3', aspectAuthority: 'storyboard', resolution: '720p', quality: 'small' }
    expect(reopen(reopen(profile))).toMatchObject(profile)
  })
})

describe('读入 — video/audio 裁剪不变量（回归）', () => {
  // video/audio 的 frameCount 是素材全长，可见窗口 = endFrame - startFrame 可小于它。
  // 旧 normalizeClip 用 Math.max(endFrame, startFrame + frameCount) 会把可见 endFrame
  // 撑回素材全长，导致裁剪/分割过的 clip 在存→读后膨胀、压住相邻 clip。
  it('裁剪过的 video clip 读入后 endFrame 不被 frameCount 撑大', () => {
    const input = {
      tracks: [
        {
          id: 'videoTrack', type: 'video',
          clips: [
            { id: 'c1', sourceNodeId: 'n1', type: 'video', startFrame: 10, endFrame: 40, frameCount: 100, offsetStartFrame: 20, offsetEndFrame: 50 },
          ],
        },
      ],
    }
    const c1 = videoTrackClips(load(input)).find((c) => c.id === 'c1')!
    expect(c1.endFrame).toBe(40)        // 旧代码会算成 110
    expect(c1.frameCount).toBe(100)     // 素材全长原样保留
    expect(c1.offsetStartFrame).toBe(20)
    expect(c1.offsetEndFrame).toBe(50)
  })

  it('image clip（frameCount == 可见窗口）endFrame 不变', () => {
    const input = { tracks: [{ id: 'imageTrack', type: 'image', clips: [
      { id: 'i1', sourceNodeId: 'n', type: 'image', startFrame: 0, endFrame: 90, frameCount: 90 },
    ] }] }
    const i1 = videoTrackClips(load(input))[0]
    expect(i1.endFrame).toBe(90)
    expect(i1.frameCount).toBe(90)
  })

  it('未裁剪 video（frameCount == 可见窗口）endFrame 不变', () => {
    const input = { tracks: [{ id: 'videoTrack', type: 'video', clips: [
      { id: 'v1', sourceNodeId: 'n', type: 'video', startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0 },
    ] }] }
    const v1 = videoTrackClips(load(input))[0]
    expect(v1.endFrame).toBe(60)
    expect(v1.frameCount).toBe(60)
  })
})

describe('读入 — clip audio compatibility', () => {
  it('keeps old clips without an audio object unchanged', () => {
    const out = load({ tracks: [{ id: 'videoTrack', type: 'video', clips: [
      { id: 'legacy', sourceNodeId: 'node', type: 'video', startFrame: 0, endFrame: 30, frameCount: 30 },
    ] }] })
    expect(videoTrackClips(out)[0]).not.toHaveProperty('audio')
  })

  it('normalizes persisted clip audio without attaching it to images', () => {
    const video = load({ tracks: [{ id: 'videoTrack', type: 'video', clips: [
      {
        id: 'video', sourceNodeId: 'node', type: 'video', startFrame: 0, endFrame: 10, frameCount: 10,
        audio: { gainDb: -100, muted: true, fadeInFrames: 8, fadeOutFrames: 8 },
      },
    ] }] })
    expect(videoTrackClips(video)[0].audio).toEqual({ gainDb: -60, muted: true, fadeInFrames: 8, fadeOutFrames: 2 })

    const image = load({ tracks: [{ id: 'imageTrack', type: 'image', clips: [
      {
        id: 'image', sourceNodeId: 'node', type: 'image', startFrame: 0, endFrame: 10, frameCount: 10,
        audio: { gainDb: -6, muted: true, fadeInFrames: 2, fadeOutFrames: 2 },
      },
    ] }] })
    expect(videoTrackClips(image)[0]).toMatchObject({ type: 'image' })
    expect(videoTrackClips(image)[0]).not.toHaveProperty('audio')
  })
})

describe('读入 — 归一化与清洗', () => {
  it('非对象输入回退到默认时间轴', () => {
    expect(load(null)).toEqual(createDefaultTimeline())
    expect(load('garbage')).toEqual(createDefaultTimeline())
    expect(load(42)).toEqual(createDefaultTimeline())
  })

  it('重复 id 的文字 clip 读入时分开（自愈已损坏工程）：先到的不变，后面的接 ~2', () => {
    const input = { textClips: [
      { id: 'text-1-abc', style: 'caption', text: '甲', startFrame: 0, endFrame: 90 },
      { id: 'text-1-abc', style: 'caption', text: '乙', startFrame: 100, endFrame: 190 },
    ] }
    const out = load(input)
    expect(out.textClips).toHaveLength(2)
    expect(out.textClips.map((c) => c.id)).toEqual(['text-1-abc', 'text-1-abc~2'])
    // 两条文本各自保留，不被合并/串改
    expect(out.textClips.map((c) => c.text).sort()).toEqual(['乙', '甲'])
  })

  it('缺少 id 或 sourceNodeId 的 clip 不进时间轴', () => {
    const input = { tracks: [{ id: 'videoTrack', type: 'video', clips: [
      { sourceNodeId: 'n', type: 'video', startFrame: 0, endFrame: 10 },     // 缺 id
      { id: 'no-src', type: 'video', startFrame: 0, endFrame: 10 },          // 缺 sourceNodeId
      { id: 'ok', sourceNodeId: 'n', type: 'video', startFrame: 0, endFrame: 10 },
    ] }] }
    expect(videoTrackClips(load(input)).map((c) => c.id)).toEqual(['ok'])
  })

  it('startFrame 负数归零、浮点向下取整', () => {
    const input = { tracks: [{ id: 'videoTrack', type: 'video', clips: [
      { id: 'neg', sourceNodeId: 'n', type: 'video', startFrame: -5, endFrame: 10 },
      { id: 'frac', sourceNodeId: 'n', type: 'video', startFrame: 4.9, endFrame: 30 },
    ] }] }
    const byId = Object.fromEntries(videoTrackClips(load(input)).map((c) => [c.id, c]))
    expect(byId.neg.startFrame).toBe(0)
    expect(byId.frac.startFrame).toBe(4)
  })

  it('同轨 clip 按 startFrame 升序排列', () => {
    const input = { tracks: [{ id: 'videoTrack', type: 'video', clips: [
      { id: 'b', sourceNodeId: 'n', type: 'video', startFrame: 50, endFrame: 60 },
      { id: 'a', sourceNodeId: 'n', type: 'video', startFrame: 10, endFrame: 20 },
    ] }] }
    expect(videoTrackClips(load(input)).map((c) => c.id)).toEqual(['a', 'b'])
  })

  it('类型与轨道不匹配的 clip 不进时间轴', () => {
    const input = { tracks: [{ id: 'videoTrack', type: 'video', clips: [
      { id: 'img', sourceNodeId: 'n', type: 'image', startFrame: 0, endFrame: 10 },
    ] }] }
    expect(videoTrackClips(load(input))).toEqual([])
  })

  it('只保留明确的转场元数据，不把非法时长冒充转场', () => {
    const out = load({
      tracks: [],
      transitions: [
        { fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 6 },
        { fromClipId: 'b', toClipId: 'c', type: 'cut' },
        { fromClipId: 'c', toClipId: 'd', type: 'fade', durationFrames: 0 },
      ],
    })
    expect(out.transitions?.map(({ unseen: _unseen, ...item }) => item)).toEqual([
      { fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 6 },
      { fromClipId: 'b', toClipId: 'c', type: 'cut' },
      { fromClipId: 'c', toClipId: 'd', type: 'fade' },
    ])
  })
})

describe('读入 — fps derive（不再钉死 30）', () => {
  it('携带合法 fps 时按输入 derive，不被抹成 30', () => {
    expect(load({ fps: 24, tracks: [] }).fps).toBe(24)
    expect(load({ fps: 60, tracks: [] }).fps).toBe(60)
    expect(load({ fps: 23.976, tracks: [] }).fps).toBe(23.976)
  })

  it('缺省/非法/非正 fps 回退默认 30', () => {
    expect(load({ tracks: [] }).fps).toBe(30)
    expect(load({ fps: 0, tracks: [] }).fps).toBe(30)
    expect(load({ fps: -5, tracks: [] }).fps).toBe(30)
    expect(load({ fps: Number.NaN, tracks: [] }).fps).toBe(30)
    expect(load({ fps: 'garbage', tracks: [] }).fps).toBe(30)
  })

  it('字符串数字 fps 被接受（持久化兜底）', () => {
    expect(load({ fps: '25', tracks: [] }).fps).toBe(25)
  })

  it('默认时间轴 fps 为 30', () => {
    expect(createDefaultTimeline().fps).toBe(30)
  })
})

describe('读入 — 字幕', () => {
  it('旧工程无 textClips → []', () => {
    expect(load({ version: 1, fps: 30, scale: 1, playheadFrame: 0, tracks: [] }).textClips).toEqual([])
  })

  it('字体、位置、缩放读得回来；旧字幕没有就不挂', () => {
    const { textClips } = load({ textClips: [
      { id: 'a', text: '甲', style: 'title', startFrame: 0, endFrame: 30, position: { x: 0.2, y: 0.8 }, scale: 1.5, fontFamily: 'kaiti' },
      { id: 'b', text: '乙', style: 'caption', startFrame: 30, endFrame: 60 },
    ] })
    expect(textClips.find((c) => c.id === 'a')).toMatchObject({ position: { x: 0.2, y: 0.8 }, scale: 1.5, fontFamily: 'kaiti' })
    expect(textClips.find((c) => c.id === 'b')?.position).toBeUndefined()
  })

  it('按 startFrame 排序，没有编号的不进时间轴', () => {
    const { textClips } = load({ textClips: [
      { id: 'a', text: '甲', style: 'title', startFrame: 50, endFrame: 80 },
      { id: 'b', text: '乙', style: 'caption', startFrame: 0, endFrame: 30 },
      { id: '', text: 'x', style: 'caption', startFrame: 0, endFrame: 10 },
    ] })
    expect(textClips.map((c) => c.id)).toEqual(['b', 'a'])
  })
})

const savedClip = (id: string, startFrame: number, endFrame: number, type = 'video', extra: object = {}) => ({
  id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0, ...extra,
})
const savedTimeline = (video: object[], rest: object = {}) => ({
  version: 1, fps: 30, aspect: '16:9', aspectAuthority: 'explicit', resolution: '1080p', quality: 'standard', scale: 1, playheadFrame: 0,
  tracks: [
    { id: 'imageTrack', type: 'image', label: '图片轨', clips: [savedClip('i', 0, 60, 'image')] },
    { id: 'videoTrack', type: 'video', label: '视频轨', clips: video },
    { id: 'audioTrack', type: 'audio', label: '音频轨', clips: [savedClip('m', 0, 200, 'audio', { audio: { gainDb: -6, muted: false, fadeInFrames: 0, fadeOutFrames: 0 } })] },
  ],
  textClips: [{ id: 't', text: '字幕', style: 'caption', startFrame: 0, endFrame: 30 }],
  ...rest,
})

describe('存盘和内存之间换算', () => {
  it('没改过：存回去逐字节相同；存完再读完全相同', () => {
    const saved = savedTimeline(
      [savedClip('a', 0, 60, 'video', { url: 'nomi-local://a.mp4' }), savedClip('b', 60, 120)],
      { transitions: [{ fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 6 }] },
    )
    // 轨道显示名由程序给，不看文件里写的；这里先读一遍拿到今天的写法。
    const today = JSON.stringify(reopen(saved))
    expect(JSON.stringify(reopen(JSON.parse(today)))).toBe(today)
    expect(load(JSON.parse(today))).toEqual(load(saved))
    expect(JSON.parse(today)).toMatchObject({ version: 1, tracks: [{ type: 'image' }, { type: 'video' }, { type: 'audio' }], textClips: saved.textClips })
    expect(JSON.stringify(JSON.parse(today).tracks[1].clips)).toBe(JSON.stringify(saved.tracks[1].clips))
  })

  // 0.24.1 真窗口存下来的项目（tests/fixtures/old-user-data），不是手写的形状。
  it('真实的 0.24.1 项目：片段读得全，存回去轨道和字幕逐字节相同', () => {
    const root = path.resolve('tests/fixtures/old-user-data/projects')
    const files = fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith(path.join('.nomi', 'project.json')))
    const timelines = files.map((file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')).payload?.timeline).filter(Boolean)
    expect(timelines.flatMap((timeline) => timeline.tracks.flatMap((track: { clips: unknown[] }) => track.clips)).length).toBeGreaterThan(0)
    for (const timeline of timelines) {
      const { timeline: opened, unread } = loadTimeline(timeline)
      expect(unread).toBeNull()
      expect(validateTimeline(opened).ok).toBe(true)
      const saved = saveTimeline(opened, unread)
      expect(JSON.stringify([saved.version, saved.fps, saved.scale, saved.playheadFrame, saved.tracks, saved.textClips]))
        .toBe(JSON.stringify([timeline.version, timeline.fps, timeline.scale, timeline.playheadFrame, timeline.tracks, timeline.textClips]))
    }
  })

  it.each(['match_cut', 'whip_pan'])('旧转场 %s 按硬切打开，另存后类型和帧数原样保留', (type) => {
    const original = { fromClipId: 'a', toClipId: 'b', type, durationFrames: 11 }
    const saved = savedTimeline([savedClip('a', 0, 60), savedClip('b', 60, 120)], { transitions: [original] })
    const { timeline, unread } = loadTimeline(saved)
    expect(timeline.transitions).toMatchObject([{ ...original, type: 'cut' }])
    expect(unread?.unrecognized).toContain(type)
    const back = saveTimeline(timeline, unread, 2)
    expect(back.scale).toBe(2)
    expect(back.transitions).toEqual([original])
    expect(reopen(back).transitions).toEqual([original])
  })

  it('认不出的轨、片段、字幕、转场都原样留着，编辑后存回去还在原位', () => {
    const extraTrack = { id: 'overlayTrack', type: 'overlay', label: 'B-roll', locked: true, clips: [savedClip('o', 10, 40, 'video', { url: 'nomi-local://only-here.mp4', blend: 'screen' })] }
    const secondVideo = { id: 'videoTrack-2', type: 'video', label: '视频轨 2', clips: [savedClip('v2', 0, 30)] }
    const saved = savedTimeline([savedClip('a', 0, 60), savedClip('pic', 60, 90, 'image')])
    saved.tracks.splice(1, 0, extraTrack as never)
    saved.tracks.push(secondVideo as never)
    const extraText = { text: '没有编号', style: 'karaoke', startFrame: 0 }
    const extraTransition = { fromClipId: 'a', toClipId: 'pic', type: 'glitch', seed: 7 }
    const { timeline, unread } = loadTimeline({ ...saved, textClips: [...saved.textClips, extraText], transitions: [extraTransition] })
    expect(timeline.tracks.map((track) => track.id)).toEqual(['imageTrack', 'videoTrack', 'videoTrack-2', 'audioTrack'])
    expect(videoTrackClips(timeline).map((clip) => clip.id)).toEqual(['a'])

    const edited = editTimeline(timeline, [{ kind: 'move', clipId: 'a', startFrame: 100 }]).timeline
    const back = saveTimeline(edited, unread)
    expect(back.tracks.map((track) => track.id)).toEqual(['imageTrack', 'overlayTrack', 'videoTrack', 'audioTrack', 'videoTrack-2'])
    expect(back.tracks[1]).toEqual(extraTrack)
    expect(back.tracks[4]).toEqual({ ...secondVideo, clips: [savedClip('v2', 100, 130)] }) // 叠在 a 上面，跟着它挪
    expect(back.tracks[2].clips).toEqual([savedClip('a', 100, 160), savedClip('pic', 60, 90, 'image')])
    expect(back.textClips.at(-1)).toEqual(extraText)
    expect(back.transitions).toEqual([extraTransition])
    expect(reopen(back)).toEqual(back) // 再开一次也不丢、不变多
  })

  it('旧项目里重复的编号：先到的不变，后面的接 ~2、~3，占用的跳过；读几次都一样，转场留在先到的那段', () => {
    const saved = savedTimeline(
      [savedClip('a', 0, 30), savedClip('a', 30, 60), savedClip('a~2', 60, 90), savedClip('a', 90, 120), savedClip('t', 120, 150)],
      { transitions: [{ fromClipId: 'a', toClipId: 'a~2', type: 'cut' }] },
    )
    const opened = load(saved)
    expect(videoTrackClips(opened).map((clip) => clip.id)).toEqual(['a', 'a~3', 'a~2', 'a~4', 't'])
    expect(opened.textClips.map((clip) => clip.id)).toEqual(['t~2'])
    expect(opened.transitions).toEqual([{ fromClipId: 'a', toClipId: 'a~2', type: 'cut' }])
    expect(load(saved)).toEqual(opened)
    expect(load(reopen(saved))).toEqual(opened)
  })

  it('老项目里已经重叠的片段照原样读入，不偷偷挪', () => {
    const saved = savedTimeline([savedClip('a', 0, 100), savedClip('b', 60, 160)])
    expect(videoTrackClips(load(saved)).map((clip) => [clip.startFrame, clip.endFrame])).toEqual([[0, 100], [60, 160]])
  })

  it('多条音频轨（含 audioRole）无损往返，旧单 audioTrack 与未知角色/额外字段都不丢', () => {
    const multi = savedTimeline([], {})
    multi.tracks[2] = { ...multi.tracks[2], audioRole: 'bgm' } as never
    multi.tracks.push(
      { id: 'audioTrack-2', type: 'audio', label: '旁白轨', audioRole: 'voiceover', clips: [savedClip('vo-1', 0, 90, 'audio', { audio: { gainDb: 0, muted: false, fadeInFrames: 0, fadeOutFrames: 0 } })] } as never,
      { id: 'audioTrack-3', type: 'audio', label: '音效轨', audioRole: 'ambience', locked: true, clips: [savedClip('sfx-1', 30, 60, 'audio')] } as never,
    )
    const { timeline, unread } = loadTimeline(multi)
    expect(timeline.tracks.map((track) => [track.id, track.type, track.audioRole])).toEqual([
      ['imageTrack', 'visual', undefined],
      ['videoTrack', 'visual', undefined],
      ['audioTrack', 'audio', 'bgm'],
      ['audioTrack-2', 'audio', 'voiceover'],
      ['audioTrack-3', 'audio', undefined],
    ])
    expect(timeline.tracks[3].clips.map((clip) => clip.id)).toEqual(['vo-1'])
    expect(timeline.tracks[4].clips.map((clip) => clip.id)).toEqual(['sfx-1'])
    expect(unread?.unrecognized).toContain('ambience')
    expect(unread?.unrecognized).toContain('locked')
    expect(saveTimeline(timeline, unread)).toEqual(multi)
    expect(reopen(multi)).toEqual(multi)

    const legacySingle = { tracks: [{ id: 'audioTrack', type: 'audio', label: '音频轨', clips: [savedClip('bgm', 0, 120, 'audio')] }] }
    const openedLegacy = loadTimeline(legacySingle)
    expect(openedLegacy.timeline.tracks.find((track) => track.id === 'audioTrack')?.clips.map((clip) => clip.id)).toEqual(['bgm'])
    const savedLegacy = saveTimeline(openedLegacy.timeline, openedLegacy.unread)
    expect(savedLegacy.tracks.find((track) => track.id === 'audioTrack')).toEqual(legacySingle.tracks[0])
    expect(savedLegacy.tracks.filter((track) => track.type === 'audio').map((track) => track.id)).toEqual(['audioTrack'])
    expect(savedLegacy.tracks.map((track) => track.id)).toEqual(expect.arrayContaining(['imageTrack', 'videoTrack', 'audioTrack']))
    const reopenedLegacy = loadTimeline(savedLegacy)
    expect(saveTimeline(reopenedLegacy.timeline, reopenedLegacy.unread)).toEqual(savedLegacy)
  })
})

describe('改过之后存盘再载入', () => {
  /** 垫在底下的图片，上面那一镜挪走以后再打开就归进主行：两行合起来看，一段不多不少，时间一帧不差。 */
  const pictures = (timeline: TimelineState) => ({
    ...timeline,
    tracks: timeline.tracks.slice(1).map((track, index) => index ? track : { ...track, clips: [...timeline.tracks[0].clips, ...track.clips].sort((left, right) => left.startFrame - right.startFrame || left.id.localeCompare(right.id)) }),
  })
  // 固定种子的随机操作：内核让时间轴走得到的每个样子，都要存得下、读得回。
  it('每一步都逐字段相同，每一行只有它收的那几种，挪动不改总空位', () => {
    let seed = 7
    const pick = (count: number) => { seed = (seed * 16807) % 2147483647; return Math.floor((seed / 2147483647) * count) }
    let timeline = load(savedTimeline([savedClip('a', 0, 60), savedClip('b', 70, 130)]))
    const accepted = new Map<string, number>()
    const endOf = (clipId: string) => Math.max(...timeline.tracks.find((track) => track.clips.some((item) => item.id === clipId))!.clips.map((item) => item.endFrame))
    let movesChecked = 0
    let most = 0
    for (let step = 0; step < 400; step += 1) {
      const clips = timeline.tracks.flatMap((track) => track.clips)
      const clip = clips[pick(clips.length)]
      const fresh = { ...clip, id: `new-${step}` }
      const text = timeline.textClips[pick(timeline.textClips.length)]
      const operations: TimelineOperation[] = [
        { kind: 'move', clipId: clip.id, startFrame: pick(400) },
        { kind: 'move', clipId: clip.id, startFrame: pick(400), layer: pick(7) - 3, ...(pick(2) ? { insert: true } : {}) },
        { kind: 'split', clipId: clip.id, atFrame: clip.startFrame + 1 + pick(40) },
        { kind: 'trim', clipId: clip.id, edge: pick(2) ? 'left' : 'right', deltaFrame: pick(41) - 20 },
        pick(2) ? { kind: 'place', sequence: [{ clip: fresh }], startFrame: pick(400) } : { kind: 'place', clips: [{ clip: fresh, startFrame: pick(400) }] },
        { kind: 'duplicate', clipId: clip.id },
        { kind: 'shift', clipIds: [clip.id], deltaFrame: pick(41) - 20 },
        { kind: 'text', action: 'add', id: `text-${step}`, text: '字', style: 'caption', startFrame: pick(400), endFrame: 400 + pick(60) },
        ...(text ? [{ kind: 'text', action: 'edit', clipId: text.id, startFrame: pick(400), endFrame: 420 } as const] : []),
        ...(clips.length > 6 ? [{ kind: 'remove', clipIds: [clip.id], ripple: Boolean(pick(2)) } as const] : []),
      ]
      const operation = operations[pick(operations.length)]
      const endBefore = endOf(clip.id)
      const overlay = timeline.tracks.slice(2).some((track) => track.type === 'visual' && track.clips.includes(clip))
      const result = editTimeline(timeline, [operation])
      if (!result.ok) continue
      const name = operation.kind === 'text' ? `text ${operation.action}` : operation.kind
      accepted.set(name, (accepted.get(name) ?? 0) + 1)
      timeline = result.timeline
      // 段长不变，片尾就等于总空位。最后一段自己定片尾，挪它不算；主行以外的挤不下会自己开一行，也不算。
      if (operation.kind === 'move' && !('layer' in operation) && !overlay && clip.endFrame < endBefore) {
        expect(endOf(clip.id)).toBe(endBefore)
        movesChecked += 1
      }
      expect(pictures(load(saveTimeline(timeline, null)))).toEqual(pictures(timeline))
      // 三个老格子总在；多出来的画面行都排在主行后头，先是盖在上面的、再是垫在下面的；声音行都在最后。
      expect(timeline.tracks.map((track) => track.id.replace(/-\d+$/, '')).join(' ')).toMatch(/^imageTrack videoTrack( videoTrack)*( underTrack)* audioTrack( audioTrack)*$/)
      expect(timeline.tracks.slice(2).every((track) => track.id === 'audioTrack' || track.clips.length > 0)).toBe(true)
      most = Math.max(most, timeline.tracks.length)
      expect(timeline.tracks.every((track) => track.clips.every((item) => trackAccepts(track, item.type)))).toBe(true)
    }
    // 每种操作都真的做成过几次，不是一路被拒绝
    expect([...accepted.keys()].sort()).toEqual(['duplicate', 'move', 'place', 'remove', 'shift', 'split', 'text add', 'text edit', 'trim'])
    expect(Math.min(...accepted.values())).toBeGreaterThan(5)
    expect(movesChecked).toBeGreaterThan(20)
    expect(most).toBeGreaterThan(5)
  })
})

describe('绕不过内核', () => {
  it('自己拼的时间轴存不进工作台，也存不进项目文件：编译就不过', () => {
    const timeline = createDefaultTimeline()
    const copied = { ...timeline, tracks: [] }
    // @ts-expect-error 展开会丢掉内核的戳
    const stamped: KernelTimeline = copied
    // @ts-expect-error 存盘只收内核给的时间轴
    const save = () => saveTimeline(copied, null)
    // @ts-expect-error 工作台的 timeline 也只收内核给的
    const write = () => useWorkbenchStore.setState({ timeline: copied })
    expect([stamped, save, write]).toHaveLength(3)
  })

  it('旧的那一份规则没有留壳', () => {
    for (const file of ['timelineEdit.ts', 'timelineTextEdit.ts', 'timelinePlacement.ts', 'kernel/timelineInsertInOrder.ts']) {
      expect(fs.existsSync(path.join(__dirname, '..', file)), file).toBe(false)
    }
  })
})

it('keeps unknown caption presets verbatim while older text fields stay readable', () => {
  const clip = { id: 'sub', text: 'hello', style: 'caption', startFrame: 12, endFrame: 45 }
  const look = { preset: ' future-v4 ', color: '#eecc22' }
  const saved = reopen(reopen({ textClips: [{ ...clip, look }] }))
  expect(load(saved).textClips[0]).toMatchObject({ ...clip, look })
  expect(load(reopen({ textClips: [clip] })).textClips[0]).not.toHaveProperty('look')
})

it('keeps caption looks and transitions of the same timeline across save and reopen', () => {
  const start = load(savedTimeline([savedClip('a', 0, 60), savedClip('b', 60, 120), savedClip('c', 120, 180)]))
  const edited = editTimeline(start, [
    { kind: 'text', action: 'add', id: 'sub', text: '一句字幕', style: 'caption', startFrame: 0, endFrame: 60 },
    { kind: 'caption-look', clipId: 'sub', applyToAll: false, edit: { preset: 'punch-yellow-stroke' } },
    { kind: 'caption-look', clipId: 'sub', applyToAll: false, edit: { color: '#ffaa22' } },
    { kind: 'transition', action: 'set', fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 9 },
    { kind: 'transition', action: 'set', fromClipId: 'b', toClipId: 'c', type: 'fade', durationFrames: 6 },
  ])
  if (!edited.ok) throw new Error(JSON.stringify(edited))
  const file = JSON.stringify(saveTimeline(edited.timeline, null))
  const reopened = loadTimeline(JSON.parse(file))
  expect(reopened.unread).toBeNull()
  expect(reopened.timeline.textClips.find((clip) => clip.id === 'sub')?.look).toEqual({ preset: 'punch-yellow-stroke', color: '#ffaa22' })
  expect(reopened.timeline.transitions).toEqual([
    { fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 9 },
    { fromClipId: 'b', toClipId: 'c', type: 'fade', durationFrames: 6 },
  ])
  expect(JSON.stringify(saveTimeline(reopened.timeline, reopened.unread))).toBe(file)
})

describe('时间轴缩放读写', () => {
  it('长片缩放 0.05 原值往返，不产生未读内容', () => {
    const saved = saveTimeline(createDefaultTimeline(), null, 0.05)
    const first = loadTimeline(saved)
    expect(first.timeline.scale).toBe(0.05)
    expect(first.unread).toBeNull()

    const written = saveTimeline(first.timeline, first.unread)
    expect(written.scale).toBe(0.05)
    const second = loadTimeline(written)
    expect(second.timeline.scale).toBe(0.05)
    expect(second.unread).toBeNull()
  })

  it('超过上限的缩放读入后限制到时间轴上限', () => {
    const saved = saveTimeline(createDefaultTimeline(), null, TIMELINE_MAX_SCALE + 1)
    const first = loadTimeline(saved)
    expect(first.timeline.scale).toBe(TIMELINE_MAX_SCALE)

    const second = loadTimeline(saveTimeline(first.timeline, first.unread))
    expect(second.timeline.scale).toBe(TIMELINE_MAX_SCALE)
  })
})
