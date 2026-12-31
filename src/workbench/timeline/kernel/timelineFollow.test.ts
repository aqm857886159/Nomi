import { describe, expect, it } from 'vitest'
import { createTimelineHistory } from '../../history/historyMiddleware'
import { useWorkbenchStore } from '../../workbenchStore'
import { timelineNotes, timelineReceipt } from '../agent/timelineReceipt'
import { commitTimelineEdit } from '../timelineCommit'
import type { TimelineClip, TimelineState, TimelineTransition } from '../timelineTypes'
import { editTimeline, type TimelineOperation } from './timelineKernel'
import { loadTimeline, saveTimeline, type KernelTimeline } from './timelineSavedForm'

// 一条规矩：挪、裁、删、插一镜之后，每句字幕、每张图片、每段配音仍压在它原来那一镜上，铺底的配乐不乱跑，一步撤销全回来。
// 每行写整张时间表：没写到的轨必须一帧不变。什么都不做会红，全部拦下也会红。

/** video 是主行（图片没被盖住就也在主行里），image 是垫在底下的那一行。写进去的都照老文件的样子：图片在图片格子里，归哪行由读入去定。 */
type Lanes = { video?: string; image?: string; audio?: string; text?: string }
type Span = { id: string; startFrame: number; endFrame: number }

const parse = (lane = ''): Span[] => lane.split('|').map((item) => item.trim()).filter(Boolean).map((item) => {
  const [id, range] = item.split(' ')
  const [startFrame, endFrame] = range.split('-').map(Number)
  return { id, startFrame, endFrame }
})
const print = (spans: readonly Span[]) => [...spans].sort((a, b) => a.startFrame - b.startFrame || a.id.localeCompare(b.id)).map((item) => `${item.id} ${item.startFrame}-${item.endFrame}`).join(' | ')

function clip(type: TimelineClip['type'], { id, startFrame, endFrame }: Span): TimelineClip {
  return { id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0 }
}
const film = (lanes: Lanes, transitions: TimelineTransition[] = []): KernelTimeline => loadTimeline({
  tracks: (['image', 'video', 'audio'] as const).map((type) => ({ id: `${type}Track`, type, clips: parse(lanes[type]).map((span) => clip(type, span)) })),
  textClips: parse(lanes.text).map((span) => ({ ...span, text: span.id, style: 'caption' })),
  transitions,
}).timeline
const laneOf = (timeline: TimelineState, type: 'image' | 'video' | 'audio') => timeline.tracks.find((track) => track.id === `${type}Track`)?.clips ?? []
/** 这一段在哪一行，那一行都有谁。 */
const mates = (timeline: TimelineState, id: string) => timeline.tracks.find((track) => track.clips.some((item) => item.id === id))!
const table = (timeline: TimelineState): Required<Lanes> => ({
  video: print(laneOf(timeline, 'video')), image: print(laneOf(timeline, 'image')), audio: print(laneOf(timeline, 'audio')), text: print(timeline.textClips),
})

const live = () => useWorkbenchStore.getState().timeline
const saved = (timeline: KernelTimeline) => JSON.stringify(saveTimeline(timeline, null))
function open(timeline: KernelTimeline): void {
  useWorkbenchStore.setState({ timeline, timelinePlayheadFrame: timeline.playheadFrame, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [], detachedTimelineClips: {} })
}
const commit = (operations: TimelineOperation[]) => useWorkbenchStore.setState((state) => commitTimelineEdit(state, operations) ?? state)
/** 回执里这一类的那句话。 */
const noted = (timeline: KernelTimeline, operations: TimelineOperation[], kind: string) =>
  timelineNotes(timeline, operations, editTimeline(timeline, operations)).filter((note) => note.includes(kind)).join('\n')
const NO_ROOM = 'No room at their own place'

const ABC: Lanes = { video: 'a 0-100 | b 100-200 | c 200-300', text: 'ta 10-60 | tb 110-160 | tc 210-260' }
const ABCD: Lanes = { video: 'a 0-100 | b 100-200 | c 200-300 | d 300-400' }
/** 中间那一镜是图片，没被视频盖住，自己算一镜。 */
const PICTURE_SHOT: Lanes = { video: 'a 0-100 | c 200-300', image: 'p 100-200', text: 'ta 10-60 | tp 110-160 | tc 210-260' }
/** 镜头长短不一，配乐和背景图铺满全片：过半压在第 1 镜上，也不归它。 */
const LONG: Lanes = { video: 'a 0-300 | b 300-450', image: 'bg 0-450', audio: 'm 0-450', text: 'ta 10-60 | tb 310-360' }
const LONG_THREE: Lanes = { video: 'a 0-300 | b 300-420 | c 420-540', image: 'bg 0-540', audio: 'm 0-540', text: 'ta 10-60 | tb 310-360 | tc 430-480' }
/** 第 1 镜的配音和图片从 0 起，拖进第 2 镜不到一半。 */
const SPILL: Lanes = { video: 'a 0-300 | b 300-450', image: 'pa 0-360', audio: 'va 0-360' }
/** 空当里有一句字幕。 */
const GAP: Lanes = { video: 'a 0-100 | b 150-250', text: 'ta 10-60 | tg 110-140 | tb 160-200' }
/** 配乐盖着前三镜，第 4 镜有配音；第 4 镜够短，拖到 0 就排最前。 */
const MUSIC_THEN_VOICE: Lanes = { video: 'a 0-90 | b 90-160 | c 160-200 | d 200-260' }
const D_FIRST = 'd 0-60 | a 60-150 | b 150-220 | c 220-260'

const move = (clipId: string, startFrame: number): TimelineOperation[] => [{ kind: 'move', clipId, startFrame }]
const cut = (clipIds: string[]): TimelineOperation[] => [{ kind: 'remove', clipIds, ripple: true }]
const lift = (clipIds: string[]): TimelineOperation[] => [{ kind: 'remove', clipIds }]
const trim = (edge: 'left' | 'right', deltaFrame: number, clipId = 'b'): TimelineOperation[] => [{ kind: 'trim', clipId, edge, deltaFrame }]
const trimClose = (edge: 'left' | 'right', deltaFrame: number, clipId = 'b'): TimelineOperation[] => [{ kind: 'trim', clipId, edge, deltaFrame, ripple: true }]
const insert = (id: string, duration: number, startFrame: number): TimelineOperation[] =>
  [{ kind: 'place', sequence: [{ clip: clip('video', { id, startFrame: 0, endFrame: duration }) }], startFrame }]

/** yielded：回执里点名「没待在该在的位置、或长短变了」的那几段。不写就是一句都不该有。 */
type Row = [name: string, before: Lanes, operations: TimelineOperation[], after: Lanes, yielded?: string]

const REORDER: Row[] = [
  ['①配乐从 0 铺到片尾，第 1 镜拖到片尾：字幕各跟各的，配乐一帧不动', { ...ABC, audio: 'm 0-300' }, move('a', 250),
    { video: 'b 0-100 | c 100-200 | a 200-300', text: 'tb 10-60 | tc 110-160 | ta 210-260' }],
  ['正好拖到片尾那一帧：和拖过片尾一样排到最后，不在开头留空当', ABC, move('a', 300),
    { video: 'b 0-100 | c 100-200 | a 200-300', text: 'tb 10-60 | tc 110-160 | ta 210-260' }],
  ['配音早开头几帧，它那一镜排到最前：从第 0 帧开始，长短不变', { ...ABC, audio: 'vb 90-190' }, move('b', 0),
    { video: 'b 0-100 | a 100-200 | c 200-300', text: 'tb 10-60 | ta 110-160 | tc 210-260', audio: 'vb 0-100' }],
  ['④配音比镜头长出半秒，换次序照样跟着', { ...ABC, audio: 'vb 100-215 | vc 220-280' }, move('c', 0),
    { video: 'c 0-100 | a 100-200 | b 200-300', text: 'tc 10-60 | ta 110-160 | tb 210-260', audio: 'vc 20-80 | vb 200-315' }],
  ['配音和配乐同一处开头：配音先占，配乐往后让', { ...MUSIC_THEN_VOICE, audio: 'm 0-200 | vd 200-250' }, move('d', 0),
    { video: D_FIRST, audio: 'vd 0-50 | m 50-250' }, 'm'],
  ['配音落在配乐中间：配音让到配乐后面', { ...MUSIC_THEN_VOICE, audio: 'm 0-200 | vd 210-250' }, move('d', 0),
    { video: D_FIRST, audio: 'm 0-200 | vd 200-240' }, 'vd'],
  ['配音撞上另一段配音：先开头的先占，后一段让到它后面', { ...ABC, audio: 'va 0-110 | vc 200-260' }, move('a', 140),
    { video: 'b 0-100 | a 100-200 | c 200-300', text: 'tb 10-60 | ta 110-160 | tc 210-260', audio: 'va 100-210 | vc 210-270' }, 'vc'],
  ['主行里的图片和视频一个排法：拖到图片那儿就换到它后面，垫在下面的图片跟着', { video: 'a 0-100 | b 100-200', image: 'pb 110-190 | p 300-400' }, move('b', 300),
    { video: 'a 0-100 | p 200-300 | b 300-400', image: 'pb 310-390' }],
  ['空当里的字幕不归谁，跟着整体平移', GAP, move('b', 0), { video: 'b 0-100 | a 100-200', text: 'tb 10-50 | ta 110-160 | tg 210-240' }],
  ['⑤图片垫在一段视频下面，换次序后还垫着', { ...ABC, image: 'pb 110-190' }, move('b', 250),
    { video: 'a 0-100 | c 100-200 | b 200-300', image: 'pb 210-290', text: 'ta 10-60 | tc 110-160 | tb 210-260' }],
  ['跨几段的背景图不动', { ...ABC, image: 'bg 0-300' }, move('a', 250),
    { video: 'b 0-100 | c 100-200 | a 200-300', text: 'tb 10-60 | tc 110-160 | ta 210-260' }],
  ['10+5 秒，第 1 镜拖到最后：铺满全片的配乐和背景图不动', LONG, move('a', 450), { video: 'b 0-150 | a 150-450', text: 'tb 10-60 | ta 160-210' }],
  ['10+4+4 秒，第 1 镜拖到最后：铺满全片的配乐和背景图不动', LONG_THREE, move('a', 540),
    { video: 'b 0-120 | c 120-240 | a 240-540', text: 'tb 10-60 | tc 130-180 | ta 250-300' }],
  ['第 1 镜的配音和图片从 0 起、拖进第 2 镜不到一半：照旧跟着走', SPILL, move('a', 450), { video: 'b 0-150 | a 150-450', image: 'pa 150-510', audio: 'va 150-510' }],
  ['声音盖住第 2 镜正好一半：算铺底，不动', { video: SPILL.video, audio: 'm 0-375' }, move('a', 450), { video: 'b 0-150 | a 150-450' }],
  ['老项目里两段视频叠着，配音盖住两段：叠着的那段不算别的镜头，照旧跟着走', { video: 'a 0-100 | b 20-60 | c 100-200', audio: 'va 0-90' }, move('a', 200),
    { video: 'b 0-40 | c 40-140 | a 140-240', audio: 'va 140-230' }],
  ['图片自己算一镜：前面的视频拖走，它和它的字幕一起补上来', PICTURE_SHOT, move('a', 250),
    { video: 'p 0-100 | c 100-200 | a 200-300', image: '', text: 'tp 10-60 | tc 110-160 | ta 210-260' }],
  ['拖自己算一镜的图片：和拖视频一样换次序，后面那镜补上来', PICTURE_SHOT, move('p', 300), { video: 'a 0-100 | c 100-200 | p 200-300', text: 'ta 10-60 | tc 110-160 | tp 210-260' }],
  ['⑥拖图片不带视频，照样能叠到另一段视频下面', { ...ABC, image: 'pb 110-190' }, move('pb', 10), { image: 'pb 10-90' }],
  ['两镜的字幕叠到一起：各跟各的镜头，两条都在，谁都不变短', { ...ABC, text: 'ta 0-50 | tb 150-220 | tc 230-260' }, move('a', 140),
    { video: 'b 0-100 | a 100-200 | c 200-300', text: 'tb 50-120 | ta 100-150 | tc 230-260' }],
  ['老项目里两段视频叠着，把后一镜拖进去：叠着的当一整段，排到它前面', { video: 'a 0-100 | b 90-200 | c 200-300', text: 'tb 110-160' }, move('c', 40),
    { video: 'c 0-100 | a 100-200 | b 190-300', text: 'tb 210-260' }],
  ['老项目里两段视频叠着，把下面那段拖到最后：只收真正空出来的时间', { video: 'a 0-100 | b 20-60 | c 100-200', text: 'tc 110-160' }, move('a', 200),
    { video: 'b 0-40 | c 40-140 | a 140-240', text: 'tc 50-100' }],
]

const INSERT: Row[] = [
  ['中间插一镜：后面的字幕和配音一起后推', { ...ABC, audio: 'vb 110-170' }, insert('n', 60, 100),
    { video: 'a 0-100 | n 100-160 | b 160-260 | c 260-360', text: 'ta 10-60 | tb 170-220 | tc 270-320', audio: 'vb 170-230' }],
  ['最前面插一镜：从第 0 帧开始的背景图不动，从中间开始的跟着后移', { ...ABCD, image: 'open 0-200 | bg 200-400' }, insert('n', 60, 0),
    { video: 'n 0-60 | a 60-160 | b 160-260 | c 260-360 | d 360-460', image: 'open 0-200 | bg 260-460' }],
  ['最前面插一镜：从 0 起的配乐不动', { ...ABC, audio: 'm 0-300' }, insert('n', 60, 0),
    { video: 'n 0-60 | a 60-160 | b 160-260 | c 260-360', text: 'ta 70-120 | tb 170-220 | tc 270-320' }],
  ['插入处之后才开始的铺底跟着平移', { ...ABCD, audio: 'm 110-390' }, insert('n', 60, 100),
    { video: 'a 0-100 | n 100-160 | b 160-260 | c 260-360 | d 360-460', audio: 'm 170-450' }],
  ['铺底正好从插入处开始：跟着后移，还从第 2 镜响起', { ...ABCD, audio: 'm 100-380' }, insert('n', 60, 100),
    { video: 'a 0-100 | n 100-160 | b 160-260 | c 260-360 | d 360-460', audio: 'm 160-440' }],
  ['插入自带字幕的一镜：前一镜的字幕拖过了插入处，两条都在，前一条不变短', { ...ABC, text: 'ta 60-130 | tb 140-190' },
    [{ kind: 'place', startFrame: 100, sequence: [{ clip: clip('video', { id: 'n', startFrame: 0, endFrame: 60 }), caption: { id: 'tn', sourceNodeId: 'node-n', text: 'tn', style: 'caption' } }] }],
    { video: 'a 0-100 | n 100-160 | b 160-260 | c 260-360', text: 'ta 60-130 | tn 100-160 | tb 200-250' }],
  ['老项目里两段视频叠着，往叠着的地方插：插到这一叠的外面', { video: 'a 0-100 | b 90-200 | c 200-300' }, insert('n', 60, 110),
    { video: 'a 0-100 | b 90-200 | n 200-260 | c 260-360' }],
]

const REMOVE: Row[] = [
  ['②靠拢删第 1 镜：它的字幕一起删，后面的跟着靠，配乐还在', { ...ABC, audio: 'm 0-300' }, cut(['a']),
    { video: 'b 0-100 | c 100-200', text: 'tb 10-60 | tc 110-160' }],
  ['③第 5 镜的配音，靠拢删第 2 镜后仍压在第 5 镜上', { video: `${ABCD.video} | e 400-500`, audio: 've 420-480' }, cut(['b']),
    { video: 'a 0-100 | c 100-200 | d 200-300 | e 300-400', audio: 've 320-380' }],
  ['⑦三镜各配一段等长配音，靠拢删第 1 镜：后两段仍压在自己那一镜上', { ...ABC, audio: 'va 0-100 | vb 100-200 | vc 200-300' }, cut(['a']),
    { video: 'b 0-100 | c 100-200', text: 'tb 10-60 | tc 110-160', audio: 'vb 0-100 | vc 100-200' }],
  ['靠拢删时空当里的字幕跟着空当走', GAP, cut(['a']), { video: 'b 50-150', text: 'tg 10-40 | tb 60-100' }],
  ['靠拢删视频：垫在它下面的图片一起删，后面那张跟着靠', { ...ABC, image: 'pb 110-190 | pc 210-290' }, cut(['b']),
    { video: 'a 0-100 | c 100-200', image: 'pc 110-190', text: 'ta 10-60 | tc 110-160' }],
  ['靠拢删视频：背景图不删，也不算占着那段时间', { ...ABC, image: 'bg 0-300' }, cut(['b']), { video: 'a 0-100 | c 100-200', text: 'ta 10-60 | tc 110-160' }],
  ['10+5 秒，靠拢删第 1 镜：铺满全片的配乐和背景图还在', LONG, cut(['a']), { video: 'b 0-150', text: 'tb 10-60' }],
  ['10+4+4 秒，靠拢删第 1 镜：铺满全片的配乐和背景图还在', LONG_THREE, cut(['a']), { video: 'b 0-120 | c 120-240', text: 'tb 10-60 | tc 130-180' }],
  ['长图片上叠着两镜短的，靠拢删图片：垫着两镜的配乐还在', { video: 'b 30-120 | c 120-150', image: 'p 10-300', audio: 'm 0-210' }, cut(['p']), { video: 'b 10-100 | c 100-130', image: '' }],
  ['靠拢删第 1 镜：它的配音和图片拖进第 2 镜不到一半，一起删', SPILL, cut(['a']), { video: 'b 0-150', image: '', audio: '' }],
  ['从中间开始、垫着两镜的背景图，前面靠拢删一镜：还垫着原来那两镜', { ...ABCD, image: 'bg 100-300' }, cut(['a']),
    { video: 'b 0-100 | c 100-200 | d 200-300', image: 'bg 0-200' }],
  ['靠拢删第 1 镜：在它之后才开始的铺底和背景图跟着平移', { ...ABCD, image: 'bg 110-390', audio: 'm 110-390' }, cut(['a']),
    { video: 'b 0-100 | c 100-200 | d 200-300', image: 'bg 10-290', audio: 'm 10-290' }],
  ['铺底从被删那一镜中间开始：落到接缝处，长短不变', { ...ABCD, audio: 'm 150-400' }, cut(['b']),
    { video: 'a 0-100 | c 100-200 | d 200-300', audio: 'm 100-350' }],
  ['铺底正好从被删那一镜的末尾开始：跟到接缝处', { ...ABCD, audio: 'm 100-380' }, cut(['a']),
    { video: 'b 0-100 | c 100-200 | d 200-300', audio: 'm 0-280' }],
  ['只收真正空出来的时间，还有图片镜头占着的不收', { ...PICTURE_SHOT, image: 'p 80-200' }, cut(['a']),
    { video: 'c 120-220', image: 'p 0-120', text: 'tp 30-80 | tc 130-180' }],
  ['老项目里两段视频叠着、同一帧开头，靠拢删长的：没点名的那段还在', { video: 'a 0-100 | b 0-60 | c 100-200', text: 'tc 110-160' }, cut(['a']),
    { video: 'b 0-60 | c 60-160', text: 'tc 70-120' }],
  ['只删一段配音：画面还占着那段时间，谁都不靠', { ...ABC, audio: 'va 10-60 | vb 110-160' }, cut(['va']), { audio: 'vb 110-160' }],
  ['镜头和它的配音一起选中靠拢删：不再拒绝', { ...ABC, audio: 'vb 110-160 | vc 210-260' }, cut(['b', 'vb']),
    { video: 'a 0-100 | c 100-200', text: 'ta 10-60 | tc 110-160', audio: 'vc 110-160' }],
  ['删完全部接紧：字幕照同一张对照走', { video: 'a 0-100 | b 150-250 | c 300-400', text: 'ta 10-60 | tb 160-200 | tc 310-360' }, [{ kind: 'remove', clipId: 'b', closeAllGaps: true }],
    { video: 'a 0-100 | c 100-200', text: 'ta 10-60 | tc 110-160' }],
  ['⑧留空当删：字幕、图片、配音一概不动', { ...ABC, image: 'pb 110-190', audio: 'vb 110-160' }, lift(['b']), { video: 'a 0-100 | c 200-300' }],
  ['⑧留空当删完再放一镜进去：字幕和配音正好压在新镜上', { ...ABC, audio: 'vb 110-160' }, [...lift(['b']), ...insert('n', 100, 100)],
    { video: 'a 0-100 | n 100-200 | c 200-300' }],
]

const TRIM: Row[] = [
  ['10+5 秒，裁第 2 镜的尾：铺满全片的配乐和背景图不动', LONG, trim('right', -50), { video: 'a 0-300 | b 300-400' }],
  ['10+4+4 秒，裁第 1 镜的头：铺满全片的配乐和背景图不动', LONG_THREE, [{ kind: 'trim', clipId: 'a', edge: 'left', deltaFrame: 5 }], { video: 'a 5-300 | b 300-420 | c 420-540' }],
  ['左裁：裁掉那截里开头的字幕挪到新开头，长短不变；配音不动', { ...ABC, audio: 'vb 110-170' }, trim('left', 30),
    { video: 'a 0-100 | b 130-200 | c 200-300', text: 'ta 10-60 | tb 130-180 | tc 210-260' }, 'tb'],
  ['左裁：两句都挤到新开头，就在这一镜里平分', { ...ABC, text: 'tb 110-130 | tb2 140-170' }, trim('left', 60),
    { video: 'a 0-100 | b 160-200 | c 200-300', text: 'tb 160-180 | tb2 180-200' }, 'tb tb2'],
  ['右裁：裁掉那截里开头的字幕挪到在新末尾结束', { ...ABC, text: 'tb 150-180' }, trim('right', -60), { video: 'a 0-100 | b 100-140 | c 200-300', text: 'tb 110-140' }, 'tb'],
  ['末镜右裁到字幕中间：尾巴跟着收到新镜尾（#249）', { video: 'a 0-90 | b 90-180', text: 'tb 100-140' }, trim('right', -60),
    { video: 'a 0-90 | b 90-120', text: 'tb 100-120' }, 'tb'],
  ['后面还有镜头，右裁到字幕中间：同样收到新镜尾，后镜和其字幕不动', { video: 'a 0-90 | b 90-180 | c 180-270', text: 'tb 100-140 | tc 190-230' }, trim('right', -60),
    { video: 'a 0-90 | b 90-120 | c 180-270', text: 'tb 100-120 | tc 190-230' }, 'tb'],
  ['右裁到只剩 5 帧（不足半秒）：开头往前补到半秒（15 帧）', { video: 'a 0-90 | b 90-180', text: 'tb 115-155' }, trim('right', -60),
    { video: 'a 0-90 | b 90-120', text: 'tb 105-120' }, 'tb'],
  ['右裁到不足半秒且往前补碰镜首：最多补到这一镜开头', { video: 'a 0-90 | b 90-180', text: 'tb 95-140' }, trim('right', -80),
    { video: 'a 0-90 | b 90-100', text: 'tb 90-100' }, 'tb'],
  ['字幕原本比半秒短，右裁到尾巴中间：开头往前补但不拉长', { video: 'a 0-90 | b 90-180', text: 'tb 115-125' }, trim('right', -60),
    { video: 'a 0-90 | b 90-120', text: 'tb 110-120' }, 'tb'],
  ['本来就跨到下一镜的字幕：右裁到字幕中间不动', { video: 'a 0-90 | b 90-180 | c 180-270', text: 'tb 100-200' }, trim('right', -60),
    { video: 'a 0-90 | b 90-120 | c 180-270', text: 'tb 100-200' }],
  ['末镜原本就拖出片尾的独立字幕：右裁到字幕中间不动', { video: 'a 0-90 | b 90-180', text: 'tb 100-200' }, trim('right', -60),
    { video: 'a 0-90 | b 90-120', text: 'tb 100-200' }],
  ['右裁撞上：前一条让到不足半秒，开头往前补够', { ...ABC, text: 'tb 120-140 | tb2 170-190' }, trim('right', -50),
    { video: 'a 0-100 | b 100-150 | c 200-300', text: 'tb 115-130 | tb2 130-150' }, 'tb tb2'],
  ['右裁撞上：补到这一镜开头还不够，平分', { ...ABC, text: 'tb 110-130 | tb2 150-180' }, trim('right', -60),
    { video: 'a 0-100 | b 100-140 | c 200-300', text: 'tb 100-120 | tb2 120-140' }, 'tb tb2'],
  ['一镜里五句字幕，裁得只剩一句的地方：先后不变，一句接一句往前让', { video: 'b 0-300', text: 't1 60-75 | t2 100-130 | t3 150-180 | t4 200-214 | t5 250-280' }, trim('right', -200),
    { video: 'b 0-100', text: 't1 11-26 | t2 26-41 | t3 41-56 | t4 56-70 | t5 70-100' }, 't1 t2 t3 t4 t5'],
  ['名下有两句字幕，最短裁到两帧', { ...ABC, text: 'tb 110-130 | tb2 150-180' }, trim('right', -99),
    { video: 'a 0-100 | b 100-102 | c 200-300', text: 'tb 100-101 | tb2 101-102' }, 'tb tb2'],
  ['Agent 改素材起止：起点不动，字幕同右裁', { ...ABC, text: 'tb 150-180' }, [{ kind: 'source-window', clipId: 'b', sourceStartFrame: 20, sourceEndFrame: 60 }],
    { video: 'a 0-100 | b 100-140 | c 200-300', text: 'tb 110-140' }, 'tb'],
  ['图片镜头上叠着一段短视频，裁掉图片的头：两句字幕各跟各的，都不变短', { image: 'b 6-89', video: 'v 20-36', text: 'tb 12-24 | tv 24-36' }, trim('left', 37),
    { image: 'b 43-89', text: 'tv 24-36 | tb 43-55' }, 'tb'],
  ['老项目里叠着的一镜换结果：不会被压在上面的那段挤成一帧', { video: 'a 0-100 | b 0-60' }, [{ kind: 'replace', clipId: 'a', clip: clip('video', { id: 'a', startFrame: 0, endFrame: 140 }) }],
    { video: 'a 0-100 | b 0-60' }],
  ['画布上重新生成的更短：只动那一镜，字幕、图片、配音一帧不动', { ...ABC, text: 'tb 150-180', image: 'pb 110-190', audio: 'vb 110-160' }, [{ kind: 'replace', clipId: 'b', clip: clip('video', { id: 'b', startFrame: 0, endFrame: 40 }), regenerated: true }],
    { video: 'a 0-100 | b 100-140 | c 200-300' }],
]

const TRIM_RIPPLE: Row[] = [
  ['裁短片尾并合拢：后面的镜头、字幕、配音靠拢，铺满全片的配乐不动', { ...ABC, audio: 'm 0-300' }, trimClose('right', -50),
    { video: 'a 0-100 | b 100-150 | c 150-250', text: 'ta 10-60 | tb 110-150 | tc 160-210' }, 'tb'],
  ['后一镜的配音早开头几帧：跟着它那一镜靠拢，早几帧还是早几帧', { ...ABC, audio: 'vc 190-280' }, trimClose('right', -50),
    { video: 'a 0-100 | b 100-150 | c 150-250', text: 'ta 10-60 | tb 110-150 | tc 160-210', audio: 'vc 140-230' }, 'tb'],
  ['裁掉片头并合拢：这一镜起点不动，画面里的字幕和配音跟着往前', { ...ABC, text: 'ta 10-60 | tb 140-180 | tc 210-260', audio: 'vb 135-190' }, trimClose('left', 30),
    { video: 'a 0-100 | b 100-170 | c 170-270', text: 'ta 10-60 | tb 110-150 | tc 180-230', audio: 'vb 105-160' }],
  ['图片镜头加长并推开：后面的镜头和字幕往后，前面的不动', PICTURE_SHOT, trimClose('right', 50, 'p'),
    { video: 'a 0-100 | p 100-250 | c 250-350', text: 'ta 10-60 | tp 110-160 | tc 260-310' }],
  ['空当里的字幕也跟着靠拢', { video: 'a 0-100 | b 100-200 | c 250-350', text: 'tg 210-240' }, trimClose('right', -20),
    { video: 'a 0-100 | b 100-180 | c 230-330', text: 'tg 190-220' }],
]
const OTHERS: Row[] = [
  ['一批里放、换、删都有：后推、原地不动、一起删，字幕、配音、图片各照各的规则走', { ...ABC, audio: 'vb 110-170', image: 'pc 210-290' },
    [...insert('n', 60, 100), { kind: 'replace', clipId: 'b', clip: clip('video', { id: 'other', startFrame: 0, endFrame: 200 }) }, ...cut(['a'])],
    { video: 'n 0-60 | b 60-160 | c 160-260', text: 'tb 70-120 | tc 170-220', audio: 'vb 70-130', image: 'pc 170-250' }],
  ['切开：什么都不挪', { ...ABC, audio: 'vb 110-160' }, [{ kind: 'split', clipId: 'b', atFrame: 150 }], { video: 'a 0-100 | b 100-150 | b-split 150-200 | c 200-300' }],
  ['成组移：选中镜头的字幕和配音自动跟着，落点上原有的字幕不动', { ...ABC, text: `${ABC.text} | tg 340-370`, audio: 'vc 220-280' }, [{ kind: 'shift', clipIds: ['b', 'c'], deltaFrame: 100 }],
    { video: 'a 0-100 | b 200-300 | c 300-400', text: 'ta 10-60 | tb 210-260 | tc 310-360 | tg 340-370', audio: 'vc 320-380' }],
  ['老项目里长镜头叠着几段短的：后半段的字幕照样认得长镜头', { video: 'a 0-1000 | b 10-20 | c 30-40 | d 50-60', text: 'ta 500-540' }, [{ kind: 'shift', clipIds: ['a', 'b', 'c', 'd'], deltaFrame: 100 }],
    { video: 'a 100-1100 | b 110-120 | c 130-140 | d 150-160', text: 'ta 600-640' }],
  ['字幕开头处图片和视频重叠：归视频', { video: 'a 0-100 | c 200-300', image: 'p 60-200', text: 'tx 70-90' }, [{ kind: 'shift', clipIds: ['a'], deltaFrame: 20 }],
    { video: 'a 20-120 | c 200-300', text: 'tx 90-110' }],
  ['ripple：横跨起点的配乐留在原地，不再整个拒绝', { ...ABC, audio: 'm 0-300' }, [{ kind: 'ripple', fromFrame: 100, deltaFrame: 50 }],
    { video: 'a 0-100 | b 150-250 | c 250-350', text: 'ta 10-60 | tb 160-210 | tc 260-310' }],
  ['ripple 从第 0 帧起：铺在片头的背景图和配乐一样不动', { video: 'a 0-34 | b 34-66', image: 'bg 0-97', audio: 'm 0-97' }, [{ kind: 'ripple', fromFrame: 0, deltaFrame: 56 }],
    { video: 'a 56-90 | b 90-122' }],
  ['ripple：图片、字幕、配音照样跟', { ...ABC, image: 'pc 210-290', audio: 'vb 110-170' }, [{ kind: 'ripple', fromFrame: 100, deltaFrame: 50 }],
    { video: 'a 0-100 | b 150-250 | c 250-350', image: 'pc 260-340', text: 'ta 10-60 | tb 160-210 | tc 260-310', audio: 'vb 160-220' }],
  ['ripple：配音早开头几帧、起点切到它，还是跟着它那一镜', { ...ABC, audio: 'vb 90-190' }, [{ kind: 'ripple', fromFrame: 100, deltaFrame: 50 }],
    { video: 'a 0-100 | b 150-250 | c 250-350', text: 'ta 10-60 | tb 160-210 | tc 260-310', audio: 'vb 140-240' }],
]

describe.each([['换次序', REORDER], ['插入', INSERT], ['删除', REMOVE], ['裁剪和换素材', TRIM], ['裁剪并合拢', TRIM_RIPPLE], ['切开、成组移、ripple', OTHERS]])('跟着镜头走：%s', (_group, rows) => {
  it.each(rows)('%s', (_name, before, operations, after, yielded) => {
    const base = film(before)
    const untouched = saved(base)
    const result = editTimeline(base, operations)
    expect(result.diagnostics.filter((item) => item.severity === 'error')).toEqual([])
    expect(table(result.timeline)).toEqual({ ...table(base), ...Object.fromEntries(Object.entries(after).map(([lane, spans]) => [lane, print(parse(spans))])) })
    expect([...noted(base, operations, NO_ROOM).matchAll(/(\S+) (?:shortened|moved) to/g)].map(([, id]) => id).join(' ')).toBe(yielded ?? '')
    // 传进来的那份不许改；工作台里做同一件事，一步撤销逐字节回到原样。
    expect(saved(base)).toBe(untouched)
    open(base)
    commit(operations)
    expect(table(live())).toEqual(table(result.timeline))
    useWorkbenchStore.getState().undoTimeline()
    expect(saved(live())).toBe(untouched)
  })
})

describe('跟着镜头走：其余', () => {
  it('ripple 起点切在画面中间：照旧拒绝，一处不动', () => {
    const base = film({ ...ABC, audio: 'm 0-300' })
    const result = editTimeline(base, [{ kind: 'ripple', fromFrame: 150, deltaFrame: 50 }])
    expect(result.ok).toBe(false)
    expect(result.diagnostics[0].code).toBe('ripple_inside_clip')
    expect(result.timeline).toBe(base)
  })

  it('回执说清一起删了几段、一起挪了几段', () => {
    const base = film({ ...ABC, image: 'pa 10-90', audio: 'va 0-60 | vb 100-160 | vc 200-260' })
    const result = editTimeline(base, cut(['a']))
    const { changed, pushed, captionsMoved, captionsRemoved } = timelineReceipt(base, result.timeline, cut(['a']), result, [])
    const ids = (list: readonly { clipId: string }[] = []) => list.map(({ clipId }) => clipId).sort().join(' ')
    expect([changed, pushed, captionsMoved, captionsRemoved].map(ids)).toEqual(['a pa va', 'b c vb vc', 'tb tc', 'ta'])
  })

  it('回执说清谁被压短、谁挪开了，现在几秒到几秒：字幕、声音、图片同一句话；条数多时写前五条和总数', () => {
    const yielded = (lanes: Lanes, operations: TimelineOperation[]) => noted(film(lanes), operations, NO_ROOM)
    expect(yielded({ ...ABC, text: 'tb 120-140 | tb2 170-190' }, trim('right', -50)))
      .toBe('No room at their own place (2): tb shortened to 3.83–4.33 s; tb2 moved to 4.33–5.00 s')
    expect(yielded({ ...MUSIC_THEN_VOICE, audio: 'm 0-200 | vd 210-250' }, move('d', 0))).toBe('No room at their own place (1): vd moved to 6.67–8.00 s')
    expect(yielded({ video: 'b 0-300', text: 't1 160-170 | t2 180-190 | t3 200-210 | t4 220-230 | t5 240-250 | t6 260-270 | t7 280-290' }, trim('right', -230)))
      .toBe('No room at their own place (7): t1 moved to 0.00–0.33 s; t2 moved to 0.33–0.67 s; t3 moved to 0.67–1.00 s; t4 moved to 1.00–1.33 s; t5 moved to 1.33–1.67 s; …')
  })

  it('回执说清声音比最后一个画面长出多少；这次没让它更长就不说', () => {
    const base = film({ ...ABC, audio: 'm 0-300' })
    expect(noted(base, cut(['a']), 'past the last picture')).toMatch(/\bm\b.*\b3\.33 s/)
    expect(noted(base, [...cut(['a']), ...cut(['b'])], 'past the last picture')).toMatch(/\bm\b.*\b6\.67 s/)
    expect(noted(film({ ...ABC, audio: 'm 0-350' }), move('a', 250), 'past the last picture')).toBe('')
  })

  it('一起删掉的图片带着的转场也一起删，不会因此整步被拒', () => {
    const base = film({ ...ABC, image: 'pb 100-200 | pc 200-300' }, [{ fromClipId: 'pb', toClipId: 'pc', type: 'dissolve', durationFrames: 6 }])
    const result = editTimeline(base, cut(['b']))
    expect(result.ok).toBe(true)
    expect(result.timeline.transitions).toEqual([])
  })

  it('拖着裁：每一下都从按下时重算，拖回去字幕也回原位，松手只占一步撤销', () => {
    const base = film(ABC)
    open(base)
    const store = useWorkbenchStore.getState()
    const token = store.captureTimelineUndo()
    store.resizeTimelineClip('b', 'right', -95)
    expect(table(live()).text).toBe('ta 10-60 | tb 100-105 | tc 115-165')
    store.resizeTimelineClip('b', 'right', -95, { keepGap: true })
    expect(table(live()).text).toBe('ta 10-60 | tb 100-105 | tc 210-260')
    store.resizeTimelineClip('b', 'right', 0)
    expect(table(live())).toEqual(table(base))
    store.resizeTimelineClip('b', 'right', -95)
    store.commitTimelineGesture(token)
    store.timelineHistory.finishGesture(token)
    store.undoTimeline()
    expect(saved(live())).toBe(saved(base))
  })
})

describe('画布上换结果、删节点、恢复节点：换结果可撤销，删和恢复跟画布走，只动那一镜自己', () => {
  /** 第 2 镜 10 秒，上面叠着一张图片、一段配音、三句字幕。 */
  const TEN_SECONDS: Lanes = { video: 'a 0-60 | b 60-360 | c 360-460', image: 'pb 100-300', audio: 'vb 80-340', text: 't1 80-140 | t2 200-260 | t3 290-350' }
  const store = () => useWorkbenchStore.getState()

  it('内核：10 秒换成 5 秒，别的一帧不动；再换回 10 秒也保持 5 秒', () => {
    const swap = (frames: number): TimelineOperation[] => [{ kind: 'replace', clipId: 'b', clip: clip('video', { id: 'b', startFrame: 0, endFrame: frames }), regenerated: true }]
    const base = film(TEN_SECONDS)
    const short = editTimeline(base, swap(150))
    expect(table(short.timeline)).toEqual({ ...table(base), video: 'a 0-60 | b 60-210 | c 360-460' })
    expect(short.diagnostics).toEqual([])
    expect(table(editTimeline(short.timeline, swap(300)).timeline)).toEqual(table(short.timeline))
  })

  it('重新生成：节点换回更短的结果，再换回原来那么长的', () => {
    const base = film(TEN_SECONDS)
    open(base)
    const regenerate = (durationSeconds: number) => store().reconcileTimelineForUpdatedNodes('node-b', { id: `r${durationSeconds}`, type: 'video', url: 'nomi-local://b.mp4', createdAt: 1, durationSeconds })
    regenerate(5)
    expect(table(live())).toEqual({ ...table(base), video: 'a 0-60 | b 60-210 | c 360-460' })
    const shorter = live()
    regenerate(10)
    expect(table(live())).toEqual(table(shorter))
    store().undoTimeline()
    expect(saved(live())).toBe(saved(shorter))
    store().undoTimeline()
    expect(saved(live())).toBe(saved(base))
  })

  it('配乐重新生成成 9 秒：轴上那段跟着变 9 秒，起点不动，别的一帧不动', () => {
    const base = film({ video: 'a 0-460', audio: 'm 10-460' })
    open(base)
    store().reconcileTimelineForUpdatedNodes('node-m', { id: 'r9', type: 'audio', url: 'nomi-local://b.mp3', createdAt: 1, durationSeconds: 9 })
    expect(table(live())).toEqual({ ...table(base), audio: 'm 10-280' })
  })

  it('删掉节点：留出空当，别的一帧不动', () => {
    const base = film(TEN_SECONDS)
    open(base)
    store().reconcileTimelineForDeletedNodes(['node-b'])
    expect(table(live())).toEqual({ ...table(base), video: 'a 0-60 | c 360-460' })
  })

  it('恢复节点：放回原处就和最初一样；原处被占了，它自己让到空位，别的一帧不动', () => {
    const base = film(TEN_SECONDS)
    open(base)
    store().reconcileTimelineForDeletedNodes(['node-b'])
    store().reconcileTimelineForRestoredNodes(['node-b'])
    expect(saved(live())).toBe(saved(base))

    open(base)
    store().reconcileTimelineForDeletedNodes(['node-b'])
    commit(insert('d', 40, 60))
    const taken = table(live())
    expect(taken).toEqual({ ...table(base), video: 'a 0-60 | d 60-100 | c 360-460' })
    store().reconcileTimelineForRestoredNodes(['node-b'])
    expect(table(live())).toEqual({ ...taken, video: 'a 0-60 | d 60-100 | c 360-460 | b 460-760' })
  })
})

// 下面这几条归属规矩是测试自己写的一份，不引用内核的：内核算错时两边对不上。
const overlap = (a: Span, b: Span) => Math.max(0, Math.min(a.endFrame, b.endFrame) - Math.max(a.startFrame, b.startFrame))
/** 至少盖住了这一镜的一半。 */
const covers = (item: Span, shot: Span) => overlap(item, shot) * 2 >= shot.endFrame - shot.startFrame
/** 垫着两镜以上：盖住的镜头里有两镜互不重叠。老项目里叠在一起的只算一镜。 */
const spans = (item: Span, shots: readonly Span[]) => shots.some((one) => covers(item, one) && shots.some((other) => covers(item, other) && overlap(one, other) === 0))
/** 过半压在哪一镜上，又没再盖住别处的镜头一半。 */
const mostlyOn = (item: Span, holders: readonly Span[], shots: readonly Span[]) => spans(item, shots) ? undefined
  : holders.find((shot) => overlap(item, shot) * 2 > item.endFrame - item.startFrame && shots.every((other) => overlap(other, shot) > 0 || !covers(item, other)))
/** 这一段里没被盖住的有几帧：一帧一帧数，叠着的不重复算。 */
const bareFrames = ({ startFrame, endFrame }: Omit<Span, 'id'>, covers: readonly Span[]) => Array.from({ length: Math.max(0, endFrame - startFrame) }, (_, index) => startFrame + index)
  .filter((frame) => !covers.some((cover) => cover.startFrame <= frame && frame < cover.endFrame)).length
const shotsOf = (timeline: TimelineState): TimelineClip[] => {
  const videos = laneOf(timeline, 'video')
  return [...videos, ...laneOf(timeline, 'image').filter((image) => bareFrames(image, videos) * 2 >= image.endFrame - image.startFrame)]
}

/** 共两万步，分给这些固定的种子：只跑一个种子时，漏过三处真问题。红了会报是哪个种子。 */
const SEEDS = [1, 7, 11, 23, 31, 47, 101, 271, 828, 2024, 4099, 65_537, 123_457, 987_654, 1_618_033, 20_261_223]
const STEPS = 20_000 / SEEDS.length

describe('跟着镜头走：随机操作', () => {
  it.each(SEEDS)('⑨种子 %i：每一步没点名的视频和铺底不丢、各跟各的镜头、字幕只在自己那一镜变短时才变短、挪动不改总空位、撤销一步逐字节回到原样', { timeout: 60_000 }, (first) => {
    let seed = first
    const pick = (count: number) => { seed = (seed * 16807) % 2147483647; return Math.floor((seed / 2147483647) * count) }
    const randomFilm = (): KernelTimeline => {
      const lanes = { video: [] as Span[], image: [] as Span[], audio: [] as Span[], text: [] as Span[] }
      // 老项目里有同一条轨上叠着的视频：一段长的垫在下面，或者后一段压着前一段的尾巴。
      const stacked = pick(4) === 0
      // 创作者的镜头多半一样长：一半的片子每一镜都是 90 帧。另一半里有的差不多长，有的长短差很多。
      const even = pick(2) === 0
      const uneven = pick(2) === 0
      const backdrop = pick(3) === 0
      if (stacked && pick(2)) lanes.video.push({ id: 'long', startFrame: 0, endFrame: 200 + pick(400) })
      let end = 0
      for (let index = 0; index < 3 + pick(4); index += 1) {
        const startFrame = end + (pick(3) ? 0 : 20 + pick(40))
        const shot = { id: `s${index}`, startFrame, endFrame: startFrame + (even ? 90 : uneven ? 20 + pick(300) : 60 + pick(60)) }
        const lane = pick(5) || backdrop ? 'video' : 'image'
        lanes[lane].push(shot)
        const over = { id: `o${index}`, startFrame: startFrame + 1 + pick(50), endFrame: shot.endFrame - 5 + pick(40) }
        if (stacked && lane === 'video' && pick(2) && over.startFrame < over.endFrame) lanes.video.push(over)
        if (lane === 'video' && !backdrop && !pick(3)) lanes.image.push({ id: `p${index}`, startFrame: startFrame + pick(10), endFrame: shot.endFrame - pick(10) })
        if (startFrame - end > 25) lanes.text.push({ id: `g${index}`, startFrame: end + 5, endFrame: end + 20 })
        lanes.text.push({ id: `t${index}`, startFrame: startFrame + pick(10), endFrame: startFrame + 20 + pick(10) })
        for (let extra = pick(2) * (1 + pick(4)), at = startFrame + 30; extra > 0 && at < shot.endFrame; extra -= 1, at += 6 + pick(20)) lanes.text.push({ id: `u${index}-${extra}`, startFrame: at, endFrame: at + 5 + pick(30) })
        end = shot.endFrame
      }
      const bed = pick(2) ? Math.floor(end * (pick(2) ? 1 : 0.7)) : 0
      if (backdrop) lanes.image.push({ id: 'bg', startFrame: pick(2) * pick(60), endFrame: Math.floor(end * (pick(2) ? 1 : 0.7)) })
      if (bed) lanes.audio.push({ id: 'm', startFrame: pick(2) * pick(60), endFrame: bed })
      for (const shot of [...lanes.video, ...lanes.image.filter((item) => item.id.startsWith('s'))].sort((a, b) => a.startFrame - b.startFrame)) {
        const startFrame = Math.max(shot.startFrame + pick(10), lanes.audio.at(-1)?.endFrame ?? 0)
        if (startFrame < shot.endFrame - 30) lanes.audio.push({ id: `v${shot.id}`, startFrame, endFrame: Math.min(shot.endFrame + 10, startFrame + 25 + pick(80)) })
      }
      lanes.text.sort((a, b) => a.startFrame - b.startFrame).forEach((item, index, all) => { item.endFrame = Math.min(item.endFrame, all[index + 1]?.startFrame ?? item.endFrame) })
      return film(Object.fromEntries(Object.entries(lanes).map(([lane, spans]) => [lane, print(spans)])))
    }

    const captionsClear = ({ textClips }: TimelineState) => textClips.every((item, index) => index === 0 || textClips[index - 1].endFrame <= item.startFrame)
    const accepted = new Map<string, number>()
    let steps = 0
    let movesChecked = 0
    let spanning = 0
    let squeezed = 0
    for (let round = 0; steps < STEPS; round += 1) {
      open(randomFilm())
      expect(captionsClear(live()), '起始就不该有字幕重叠').toBe(true)
      for (let turn = 0; turn < 12 && steps < STEPS; turn += 1, steps += 1) {
        const before = live()
        const shots = shotsOf(before)
        if (shots.length < 2) break
        const shot = shots[pick(shots.length)]
        const seam = shots[pick(shots.length)].startFrame
        const row = (item: TimelineClip) => mates(before, item.id).id
        // 同一条轨上一样长、两边都没叠着别人的另一镜：挪到它开头，两段的中点正好对上。
        const alone = (item: TimelineClip) => mates(before, item.id).clips.every((other) => other.id === item.id || !overlap(item, other))
        const twins = shots.filter((item) => item !== shot && row(item) === row(shot) && item.endFrame - item.startFrame === shot.endFrame - shot.startFrame && alone(item) && alone(shot))
        const mate = twins[pick(Math.max(1, twins.length))]
        const endOf = (timeline: TimelineState) => Math.max(...(timeline.tracks.find(({ id }) => id === row(shot))?.clips ?? []).map((item) => item.endFrame))
        const operations: TimelineOperation[] = [
          // 有时正好是片尾那一帧：吸附过去，或者 Agent 说「挪到最后」，填的就是它。
          { kind: 'move', clipId: shot.id, startFrame: pick(3) ? pick(700) : endOf(before) },
          { kind: 'move', clipId: shot.id, startFrame: mate?.startFrame ?? pick(700) },
          { kind: 'remove', clipIds: [shot.id], ripple: true },
          { kind: 'remove', clipIds: [shot.id] },
          { kind: 'trim', clipId: shot.id, edge: pick(2) ? 'left' : 'right', deltaFrame: pick(81) - 40 },
          { kind: 'trim', clipId: shot.id, edge: pick(2) ? 'left' : 'right', deltaFrame: pick(81) - 40, ripple: true },
          { kind: 'source-window', clipId: shot.id, sourceStartFrame: pick(10), sourceEndFrame: 20 + pick(40) },
          { kind: 'split', clipId: shot.id, atFrame: shot.startFrame + 1 + pick(50) },
          { kind: 'shift', clipIds: [shot.id, shots[pick(shots.length)].id], deltaFrame: pick(81) - 40 },
          { ...insert(`n${round}-${turn}`, 30 + pick(60), seam)[0], ...(pick(2) ? { startFrame: undefined, beforeClipId: shots[pick(shots.length)].id } : {}) } as TimelineOperation,
          { kind: 'ripple', fromFrame: seam, deltaFrame: pick(60) },
          { kind: 'replace', clipId: shot.id, clip: { ...clip(shot.type, { id: shot.id, startFrame: 0, endFrame: 20 + pick(80) }) }, regenerated: true },
        ]
        const operation = operations[pick(operations.length)]
        const report = editTimeline(before, [operation])
        // 撞上了要让开，不能拿拒绝当办法：只有这几种本来就做不成的才许拒。
        const refused = report.diagnostics.filter((item) => item.severity === 'error').map((item) => item.code)
        expect(refused.filter((code) => !['ripple_inside_clip', 'split_out_of_range', 'source_window_unsupported', 'source_window_out_of_range', 'source_window_overlap'].includes(code)), JSON.stringify([operation, table(before)])).toEqual([])
        commit([operation])
        const after = live()
        const ontoMate = mate && operation === operations[1]
        if (ontoMate) {
          const [moved, passed] = [shot.id, mate.id].map((id) => mates(after, id).clips.find((item) => item.id === id)!.startFrame)
          expect(moved > passed, `${shot.id} 挪到一样长的 ${mate.id} 开头，该换到它另一边\n${JSON.stringify(table(before))}\n${JSON.stringify(table(after))}`).toBe(shot.startFrame < mate.startFrame)
        }
        if (after === before) continue
        const name = ontoMate ? 'move 到一样长的邻居开头' : operation.kind === 'remove' ? `remove ${operation.ripple ? '靠拢' : '留空当'}` : operation.kind === 'trim' && operation.ripple ? 'trim 合拢' : operation.kind
        accepted.set(name, (accepted.get(name) ?? 0) + 1)

        const where = `第 ${steps} 步 ${JSON.stringify(operation)}\n之前 ${JSON.stringify(table(before))}\n之后 ${JSON.stringify(table(after))}`
        const said = timelineNotes(before, [operation], report).filter((note) => note.startsWith(NO_ROOM)).join(' ')
        const named = (id: string) => new RegExp(`(^|[^\\w-])${id}([^\\w-]|$)`).test(said)
        // 回执只写前五条和总数。
        const yielded = (id: string) => named(id) || Number(/\((\d+)\)/.exec(said)?.[1] ?? 0) > 5
        const now = new Map<string, Span>([...after.tracks.flatMap((track) => track.clips), ...after.textClips].map((item) => [item.id, item]))
        const closing = operation.kind === 'remove' && operation.ripple
        const inPlace = ['trim', 'source-window', 'split', 'replace'].includes(operation.kind)
        const videos = laneOf(before, 'video')
        const shotNow = now.get(shot.id)
        const longer = operation.kind === 'trim' && operation.ripple ? shotNow!.endFrame - shotNow!.startFrame - shot.endFrame + shot.startFrame : 0
        const fromTail = operation.kind === 'trim' && (!('edge' in operation) || operation.edge === 'right' || shot.type === 'image')
        /** 铺底该落在哪一帧：真正空出来的一帧一帧数，插入和 ripple 从变化处（含）起整体挪，片头那段不动。 */
        const landing = (start: number): number => {
          if (longer < 0) return start - bareFrames({ startFrame: fromTail ? shot.endFrame + longer : shot.startFrame, endFrame: Math.min(start, fromTail ? shot.endFrame : shot.startFrame - longer) }, shots.filter((other) => other !== shot))
          if (longer > 0) return start > 0 && start >= (fromTail ? shot.endFrame : shot.startFrame) ? start + longer : start
          if (closing) return start - bareFrames({ startFrame: shot.startFrame, endFrame: Math.min(start, shot.endFrame) }, shots.filter((other) => other !== shot))
          const from = operation.kind === 'place' ? now.get(`n${round}-${turn}`)!.startFrame : operation.kind === 'ripple' ? operation.fromFrame : Infinity
          if (start === 0 || start < from) return start
          const pushed = shots.find((other) => other.startFrame >= from)
          return start + (operation.kind === 'ripple' ? operation.deltaFrame : pushed ? now.get(pushed.id)!.startFrame - pushed.startFrame : 0)
        }

        // 段长不变，片尾不动就是总空位不变。最后一段自己定片尾，叠着的本来就没空出那么多，都不算。
        if (operation.kind === 'move' && alone(shot) && shot.endFrame < endOf(before)) {
          expect(endOf(after), `总空位变了\n${where}`).toBe(endOf(before))
          movesChecked += 1
        }

        // 没点名的视频一段不少，也不变长短。
        const lengths = (items: readonly Span[]) => items.filter((item) => item.id !== shot.id).map((item) => `${item.id} ${item.endFrame - item.startFrame}`)
        expect(lengths(laneOf(after, 'video')), where).toEqual(expect.arrayContaining(lengths(videos)))
        for (const item of [...laneOf(before, 'audio'), ...laneOf(before, 'image').filter((image) => !shots.includes(image))]) {
          const owner = mostlyOn(item, item.type === 'audio' ? shots : videos, shots)
          const next = now.get(item.id)
          // 这一条不管归谁：盖住两镜以上各一半的，换次序和靠拢删都不许弄丢。
          if (spans(item, shots)) {
            expect(next, `${item.id} 铺着两镜以上，不该消失\n${where}`).toBeDefined()
            if (operation.kind === 'move' || closing) spanning += 1
          }
          if (!next) { expect(closing && owner?.id === shot.id, `${item.id} 不该消失\n${where}`).toBe(true); continue }
          expect(next.endFrame - next.startFrame, `${item.id} 不裁短\n${where}`).toBe(item.endFrame - item.startFrame)
          // 动的就是图片轨时，那条轨先按自己的规则排好，被推开的图片不算跟丢。
          if (yielded(item.id) || row(item as TimelineClip) === row(shot)) continue
          const ownerNow = owner && now.get(owner.id)
          if (owner && ownerNow) expect(next.startFrame, `${item.id} 要跟着 ${owner.id}\n${where}`).toBe(longer !== 0 && owner.id === shot.id ? landing(item.startFrame) : Math.max(0, item.startFrame + (inPlace && longer === 0 ? 0 : ownerNow.startFrame - owner.startFrame)))
          else if (!owner) expect(next.startFrame, `铺底 ${item.id} 落错地方\n${where}`).toBe(landing(item.startFrame))
        }
        /** 这一镜的帧数比挤在这里的字幕还少：一句一帧也放不下。 */
        const packed = (shot: Span) => after.textClips.filter((item) => item.startFrame >= shot.startFrame && item.startFrame <= shot.endFrame).length > shot.endFrame - shot.startFrame
        for (const item of before.textClips) {
          const owner = shots.find((candidate) => item.startFrame >= candidate.startFrame && item.startFrame < candidate.endFrame)
          const next = now.get(item.id)
          if (!next) { expect(closing && owner?.id === shot.id, `${item.id} 不该消失\n${where}`).toBe(true); continue }
          const ownerNow = owner && now.get(owner.id)
          // 短了、挪开了都要说；镜头没挪、字幕也没变，就不提它。
          const [shorter, unchanged] = [next.endFrame - next.startFrame < item.endFrame - item.startFrame, next.startFrame === item.startFrame && next.endFrame === item.endFrame]
          if (shorter) squeezed += 1
          // 别的镜头动了，这一条的长短一帧不许变；同一镜自己的几条，本来没叠着就还不许叠着。
          if (shorter) expect(owner && ownerNow && ownerNow.endFrame - ownerNow.startFrame < owner.endFrame - owner.startFrame, `${item.id} 自己那一镜没变短，它却短了\n${where}`).toBe(true)
          for (const other of before.textClips) {
            const there = now.get(other.id)
            if (other === item || !there || !owner || shots.find((candidate) => other.startFrame >= candidate.startFrame && other.startFrame < candidate.endFrame) !== owner || overlap(item, other) > 0 || (ownerNow && packed(ownerNow))) continue
            expect(overlap(next, there), `${item.id} 和同一镜的 ${other.id} 叠上了\n${where}`).toBe(0)
          }
          if (shorter || (inPlace && longer === 0 && !unchanged)) expect(yielded(item.id), `${item.id} 变了，回执没说：${said}\n${where}`).toBe(true)
          else if (inPlace && longer === 0) expect(named(item.id), `${item.id} 没变，回执多说了：${said}\n${where}`).toBe(false)
          if (operation.kind === 'split' || operation.kind === 'replace') expect(next, where).toEqual(item)
          else if (owner && ownerNow && !packed(ownerNow)) {
            expect(next.startFrame >= ownerNow.startFrame && next.startFrame < ownerNow.endFrame, `${item.id} 要还在 ${owner.id} 上\n${where}`).toBe(true)
            const leftTrim = operation.kind === 'trim' && 'edge' in operation && operation.edge === 'left'
            if (item.endFrame <= owner.endFrame && !leftTrim) expect(next.endFrame <= ownerNow.endFrame, `${item.id} 不该拖出 ${owner.id} 末尾\n${where}`).toBe(true)
          }
        }

        useWorkbenchStore.getState().undoTimeline()
        expect(saved(live()), `撤销没回到原样\n${where}`).toBe(saved(before))
        useWorkbenchStore.getState().redoTimeline()
        expect(saved(live()), where).toBe(saved(after))
      }
    }
    // 每种操作都真的做成过很多次，不是一路被拒。
    expect([...accepted.keys()].sort()).toEqual(['move', 'move 到一样长的邻居开头', 'place', 'remove 留空当', 'remove 靠拢', 'replace', 'ripple', 'shift', 'source-window', 'split', 'trim', 'trim 合拢'])
    expect(Math.min(...accepted.values())).toBeGreaterThan(8)
    expect(movesChecked).toBeGreaterThan(20)
    expect(spanning).toBeGreaterThan(20)
    expect(squeezed).toBeGreaterThan(5)
  })
})
