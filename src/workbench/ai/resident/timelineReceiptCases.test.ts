// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TIMELINE_OPERATIONS } from '../../../../electron/shared/timeline/timelineOperations'
import i18n from '../../../i18n'
import { zhTimelineEditor } from '../../../i18n/locales/timelineEditor'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { createTimelineHistory } from '../../history/historyMiddleware'
import { liveTimelineAgentStep } from '../../timeline/agent/timelineAgentEdits'
import { executeTimelineWriteTarget } from '../../timeline/agent/timelineCapabilityTarget'
import { timelineEditBands } from '../../timeline/agent/timelinePlanPreview'
import { timelineRevision } from '../../timeline/kernel/timelineKernel'
import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import type { TimelineClip } from '../../timeline/timelineTypes'
import type { StoryboardDesign } from '../../workbenchTypes'
import { useWorkbenchStore } from '../../workbenchStore'
import { collapseV4Flow } from '../v4/agentPanelV4Collapse'
import { showTimelineReceiptChange, timelineReceiptFacts } from './timelineReceipt'

// 画布上那一镜的文件长 5 秒；真去打开文件由走查管。
vi.mock('../../timeline/buildGenerationNodeTimelineClip', async (original) => ({
  ...await original<object>(),
  measureClip: async (clip: TimelineClip) => ({ ...clip, frameCount: 150, endFrame: clip.startFrame + 150 }),
}))

// Agent 改完，创作者手里只有四样：那一行字、播放头停在哪、哪几处标亮、撤几下能回去。
// 期望全是对着片子手写的，没有一格从操作参数里抄。
// 片子：开场 0–8 秒、近景 8–12 秒、回望 12–16 秒，每份素材 20 秒、都从第 2 秒放起；30 帧 = 1 秒。
const shot = (id: string, label: string, startFrame: number, endFrame: number, sourceAspectRatio?: number) => ({
  id, type: 'video', sourceNodeId: `node-${id}`, label, startFrame, endFrame,
  frameCount: 600, offsetStartFrame: 60, offsetEndFrame: 540 - (endFrame - startFrame),
  ...(sourceAspectRatio ? { sourceAspectRatio } : {}),
})
const line = (id: string, text: string, startFrame: number, endFrame: number) => ({ id, text, style: 'caption', startFrame, endFrame })
const seam = (fromClipId: string, toClipId: string) => ({ id: `${fromClipId}-${toClipId}`, fromClipId, toClipId, type: 'dissolve', durationFrames: 15 })
const TWO_LINES = [line('cap-b', '她推门', 300, 350), line('cap-c', '她回头', 380, 430)]
type Film = { music?: boolean; lines?: ReturnType<typeof line>[]; seams?: ReturnType<typeof seam>[]; ratio?: number }
const film = ({ music, lines = TWO_LINES, seams = [], ratio }: Film) => loadTimeline({
  version: 1, fps: 30, scale: 1,
  tracks: [
    { id: 'videoTrack', type: 'video', label: '', clips: [shot('a', '开场', 0, 240, ratio), shot('b', '近景', 240, 360, ratio), shot('c', '回望', 360, 480, ratio)] },
    { id: 'audioTrack', type: 'audio', label: '', clips: music ? [{ ...shot('bgm', '配乐', 0, 480), type: 'audio' }] : [] },
  ],
  textClips: lines, transitions: seams,
}).timeline

type Case = Film & {
  name: string
  does: Record<string, unknown>[]
  /** 那一行里的几句，一句不多、一句不少。 */
  says: string[]
  /** 播放头停在第几帧；'stays' = 什么都没变，留在原处，也没有撤销。 */
  lands: number | 'stays'
  /** 标亮的几处，写起始帧。跟着镜头一起删掉的字幕也标。 */
  marks: number[]
}
const trim = (clipId: string, edge: 'left' | 'right', deltaFrame: number, ripple?: boolean) => ({ kind: 'trim', clipId, edge, deltaFrame, ...(ripple ? { ripple } : {}) })
const setSeam = (fromClipId: string, toClipId: string, type: string, durationFrames?: number) => ({ kind: 'transition', action: 'set', fromClipId, toClipId, type, ...(durationFrames ? { durationFrames } : {}) })
const cutSeam = (fromClipId: string, toClipId: string) => ({ kind: 'transition', action: 'remove', fromClipId, toClipId })
const remove = (clipIds: string[], ripple = true) => ({ kind: 'remove', clipIds, ripple })
const words = (clipId: string, patch: Record<string, unknown>) => ({ kind: 'text', action: 'edit', clipId, ...patch })
const NEW = { sourceId: 'n-new' }
const SAME = zhTimelineEditor.agentPlan.unchanged

const CASES: Case[] = [
  { name: '开头剪短', does: [trim('b', 'left', 30)], says: ['「近景」开头收紧 1.00 秒'], lands: 270, marks: [270] },
  { name: '开头剪短，后面跟着合拢', does: [trim('b', 'left', 30, true)], says: ['「近景」开头收紧 1.00 秒，后面往前合拢', '顺带挪了 1 段 · 2 条字幕跟着挪'], lands: 240, marks: [240] },
  { name: '一段结尾剪短，下一段开头放长', does: [trim('a', 'right', -60), trim('b', 'left', -30)], says: ['「开场」结尾收紧 2.00 秒', '「近景」开头延长 1.00 秒'], lands: 0, marks: [0, 210] },
  { name: '结尾剪短', does: [trim('b', 'right', -30)], says: ['「近景」结尾收紧 1.00 秒', '1 条字幕跟着变短'], lands: 240, marks: [240] },
  { name: '结尾放长，被下一镜挡住', does: [trim('b', 'right', 600)], says: [SAME, '「近景」要拉长 20.00 秒，只拉了 0.00 秒：碰到「回望」了'], lands: 'stays', marks: [] },
  { name: '结尾放长，素材不够', does: [trim('c', 'right', 600)], says: ['「回望」要拉长 20.00 秒，只拉了 14.00 秒：素材到头了'], lands: 360, marks: [360] },
  { name: '结尾放长，后面让开', does: [trim('b', 'right', 30, true)], says: ['「近景」结尾延长 1.00 秒，后面往后顺移', '顺带挪了 1 段 · 1 条字幕跟着挪'], lands: 240, marks: [240] },
  { name: '结尾剪短，字幕被挤着往前', does: [trim('b', 'right', -80)], says: ['「近景」结尾收紧 2.67 秒', '1 条字幕跟着挪'], lands: 240, marks: [240] },
  { name: '结尾剪短，一条字幕只变短、一条往前挪', lines: [line('cap-1', '她推门', 250, 300), line('cap-2', '门开了', 310, 350)], does: [trim('b', 'right', -50)], says: ['「近景」结尾收紧 1.67 秒', '1 条字幕跟着挪 · 1 条字幕跟着变短'], lands: 240, marks: [240] },
  { name: '中间剪掉一截（切、切、删）', does: [{ kind: 'split', clipId: 'a', atFrame: 60 }, { kind: 'split', clipId: 'a-split', atFrame: 120 }, remove(['a-split'])], says: ['「开场」中间剪掉 2.00 秒，后面往前合拢', '顺带挪了 2 段 · 2 条字幕跟着挪'], lands: 0, marks: [0, 60] },
  { name: '切一刀，两半都留着', does: [{ kind: 'split', clipId: 'a', atFrame: 60 }], says: ['「开场」在 0:02.00 切开'], lands: 0, marks: [0, 60] },
  { name: '切开，只留后半', does: [{ kind: 'split', clipId: 'a', atFrame: 60 }, remove(['a'])], says: ['「开场」开头收紧 2.00 秒，后面往前合拢', '顺带挪了 2 段 · 2 条字幕跟着挪'], lands: 0, marks: [0] },
  { name: '切开，后半调小声', does: [{ kind: 'split', clipId: 'a', atFrame: 60 }, { kind: 'clip-audio', clipId: 'a-split', audio: { gainDb: -6 } }], says: ['「开场」在 0:02.00 切开', '「开场 第 2 段」音量 -6 dB'], lands: 0, marks: [0, 60] },
  { name: '切完再删前面一镜：切点说合拢以后的', does: [{ kind: 'split', clipId: 'c', atFrame: 420 }, remove(['a'])], says: ['删掉「开场」，后面往前合拢', '「回望」在 0:06.00 切开', '顺带挪了 1 段 · 2 条字幕跟着挪'], lands: 0, marks: [0, 120, 180] },
  { name: '整体往前（剪短并合拢）', does: [trim('a', 'right', -30, true)], says: ['「开场」结尾收紧 1.00 秒，后面往前合拢', '顺带挪了 2 段 · 2 条字幕跟着挪'], lands: 0, marks: [0] },
  { name: '整体往后（一段一段挪）', does: [{ kind: 'move', clipId: 'c', startFrame: 390 }, { kind: 'move', clipId: 'b', startFrame: 270 }], says: ['「近景」挪到 0:09.00', '「回望」挪到 0:13.00', '2 条字幕跟着挪'], lands: 270, marks: [270, 390] },
  { name: '挪到另一段前面', does: [{ kind: 'move', clipId: 'c', beforeClipId: 'b' }], says: ['「回望」挪到 0:08.00', '顺带挪了 1 段 · 2 条字幕跟着挪'], lands: 240, marks: [240] },
  { name: '加转场，没写多长', does: [setSeam('a', 'b', 'dissolve')], says: ['「开场」到「近景」加叠化 0.50 秒'], lands: 240, marks: [240] },
  { name: '换一种转场', seams: [seam('b', 'c')], does: [setSeam('b', 'c', 'fade', 30)], says: ['「近景」到「回望」换成闪黑 1.00 秒'], lands: 360, marks: [360] },
  { name: '换成直接切', seams: [seam('b', 'c')], does: [setSeam('b', 'c', 'cut')], says: ['「近景」到「回望」换成直接切'], lands: 360, marks: [360] },
  { name: '去掉转场', seams: [seam('b', 'c')], does: [cutSeam('b', 'c')], says: ['「近景」到「回望」去掉转场'], lands: 360, marks: [360] },
  { name: '两处转场只去掉前一处', seams: [seam('a', 'b'), seam('b', 'c')], does: [cutSeam('a', 'b')], says: ['「开场」到「近景」去掉转场'], lands: 240, marks: [240] },
  { name: '去掉本来就没有的转场', does: [cutSeam('b', 'c')], says: [SAME], lands: 'stays', marks: [] },
  { name: '同一个转场再写一遍', seams: [seam('b', 'c')], does: [setSeam('b', 'c', 'dissolve', 15)], says: [SAME], lands: 'stays', marks: [] },
  { name: '剪开以后转场放不出来', seams: [seam('a', 'b')], does: [trim('a', 'right', -60)], says: ['「开场」结尾收紧 2.00 秒', '「开场」到「近景」没挨着，转场放不出来'], lands: 0, marks: [0] },
  { name: '音量写成原来的', does: [{ kind: 'clip-audio', clipId: 'b', audio: { gainDb: 0 } }], says: [SAME], lands: 'stays', marks: [] },
  { name: '取景写成原来的', does: [{ kind: 'clip-framing', clipId: 'b', framing: { scale: 1 } }], says: [SAME], lands: 'stays', marks: [] },
  { name: '字幕写成原来的', does: [words('cap-b', { text: '她推门' })], says: [SAME], lands: 'stays', marks: [] },
  { name: '挪开又挪回', does: [{ kind: 'move', clipId: 'c', startFrame: 600 }, { kind: 'move', clipId: 'c', startFrame: 360 }], says: [SAME], lands: 'stays', marks: [] },
  { name: '删最后一镜，它前面有转场', seams: [seam('b', 'c')], does: [remove(['c'])], says: ['删掉「回望」', '跟着删掉「她回头」'], lands: 359, marks: [360, 360] },
  { name: '有整条配乐，删最后一镜', music: true, does: [remove(['c'])], says: ['删掉「回望」', '跟着删掉「她回头」'], lands: 359, marks: [360, 360] },
  { name: '有整条配乐，最后一镜剪短', music: true, does: [trim('c', 'right', -30)], says: ['「回望」结尾收紧 1.00 秒'], lands: 360, marks: [360] },
  { name: '删中间一镜，空着', does: [remove(['b'], false)], says: ['删掉「近景」'], lands: 239, marks: [240] },
  { name: '删中间一镜，合拢', does: [remove(['b'])], says: ['删掉「近景」，后面往前合拢', '跟着删掉「她推门」', '顺带挪了 1 段 · 1 条字幕跟着挪'], lands: 240, marks: [240, 240] },
  { name: '连删两镜', does: [remove(['a', 'b'])], says: ['删掉「开场」「近景」，后面往前合拢', '跟着删掉「她推门」', '顺带挪了 1 段 · 1 条字幕跟着挪'], lands: 0, marks: [0, 0, 0] },
  { name: '连删最后两镜', does: [remove(['b', 'c'])], says: ['删掉「近景」「回望」', '跟着删掉「她推门」「她回头」'], lands: 239, marks: [240, 240, 240, 240] },
  { name: '全删光', does: [remove(['a', 'b', 'c'])], says: ['删掉「开场」「近景」「回望」', '跟着删掉「她推门」「她回头」'], lands: 0, marks: [0, 0, 0, 0, 0] },
  { name: '删一条字幕', does: [remove(['cap-b'], false)], says: ['删掉字幕「她推门」'], lands: 300, marks: [300] },
  { name: '写了很长的淡出又剪短', does: [{ kind: 'clip-audio', clipId: 'b', audio: { gainDb: -6, fadeOutFrames: 100 } }, trim('b', 'right', -90)], says: ['「近景」结尾收紧 3.00 秒', '「近景」音量 -6 dB · 淡出 1.00 秒', '1 条字幕跟着挪'], lands: 240, marks: [240] },
  { name: '静音加淡入', music: true, does: [{ kind: 'clip-audio', clipId: 'bgm', audio: { muted: true, fadeInFrames: 45 } }], says: ['「配乐」静音 · 淡入 1.50 秒'], lands: 0, marks: [0] },
  { name: '字幕拉长碰到下一条', does: [words('cap-b', { startFrame: 300, endFrame: 420 })], says: ['「她推门」停在 0:10.00 到 0:12.67，要的是 0:10.00 到 0:14.00：「她回头」在那里'], lands: 300, marks: [300] },
  { name: '加的字幕没地方放，占着那里的后来又删了', lines: [line('cap-b', '她推门', 300, 350)], does: [{ kind: 'text', action: 'add', id: 'intro', text: '归途', style: 'caption', startFrame: 335, endFrame: 365 }, remove(['cap-b'], false)], says: ['删掉字幕「她推门」', '在 0:11.67 添加字幕体「归途」', '「归途」停在 0:11.67 到 0:12.67，要的是 0:11.17 到 0:12.17：当时那里被占着'], lands: 300, marks: [300, 350] },
  { name: '同一条字幕改两次', does: [words('cap-b', { text: '甲' }), words('cap-b', { text: '乙' })], says: ['字幕「她推门」：改成「乙」'], lands: 300, marks: [300] },
  { name: '一条字幕一次改几样', does: [words('cap-b', { text: '门开了', style: 'title', scale: 1.5, endFrame: 370 })], says: ['字幕「她推门」：改成「门开了」 · 标题体 · 0:10.00 到 0:12.33 · 缩放至 150%'], lands: 300, marks: [300] },
  { name: '加一条字幕', does: [{ kind: 'text', action: 'add', id: 'intro', text: '归途', style: 'title', startFrame: 30, endFrame: 90 }], says: ['在 0:01.00 添加标题体「归途」'], lands: 30, marks: [30] },
  { name: '取景', does: [{ kind: 'clip-framing', clipId: 'c', framing: { fit: 'cover', scale: 1.2, offsetX: -0.2 } }], says: ['调整「回望」取景：去掉黑边 · 缩放至 120% · 水平偏移 -20%'], lands: 360, marks: [360] },
  { name: '接到片尾', music: true, does: [{ kind: 'place', items: [{ ...NEW, sourceEndFrame: 90 }] }], says: ['放上「雨夜」：0:16.00 到 0:19.00'], lands: 480, marks: [480] },
  { name: '一次放两段', does: [{ kind: 'place', items: [{ ...NEW, sourceEndFrame: 90 }, { ...NEW, sourceStartFrame: 90 }] }], says: ['放上 2 段，共 5.00 秒'], lands: 480, marks: [480, 570] },
  { name: '想放的地方被占着', does: [{ kind: 'place', items: [{ ...NEW, sourceEndFrame: 90 }], startFrame: 270 }], says: ['「雨夜」停在 0:08.00 到 0:11.00，要的是 0:09.00 到 0:12.00：「近景」在那里', '顺带挪了 2 段 · 2 条字幕跟着挪'], lands: 240, marks: [240] },
  { name: '插进有转场的接缝', seams: [seam('b', 'c')], does: [{ kind: 'place', items: [{ ...NEW, sourceEndFrame: 90 }], beforeClipId: 'c' }], says: ['放上「雨夜」：0:12.00 到 0:15.00', '「近景」到「回望」的转场没了', '顺带挪了 1 段 · 1 条字幕跟着挪'], lands: 360, marks: [360] },
  { name: '换素材，长短不变', does: [{ kind: 'replace', clipId: 'b', ...NEW }], says: ['「近景」换成「雨夜」，位置和时长没动'], lands: 240, marks: [240] },
  { name: '换素材又剪短', does: [{ kind: 'replace', clipId: 'b', ...NEW }, trim('b', 'right', -30)], says: ['「近景」换成「雨夜」', '「近景」结尾收紧 1.00 秒', '1 条字幕跟着变短'], lands: 240, marks: [240] },
  { name: '这一镜重拍了，换上新的一条', does: [{ kind: 'replace', clipId: 'b', sourceId: 'node-b' }], says: ['「近景」换成刚拍的这一条，位置和时长没动'], lands: 240, marks: [240] },
  { name: '换成另一张卡，恰好同名', does: [{ kind: 'replace', clipId: 'b', sourceId: 'n-twin' }], says: ['「近景」换成另一条同名的，位置和时长没动'], lands: 240, marks: [240] },
  { name: '同一份素材改从别处放起', does: [{ kind: 'replace', clipId: 'b', sourceStartFrame: 150 }], says: ['「近景」改从素材第 5.00 秒放起，位置和时长没动'], lands: 240, marks: [240] },
  { name: '改画幅成竖版，点出露黑边的三段', ratio: 16 / 9, does: [{ kind: 'aspect', aspectRatio: '9:16' }], says: ['画幅改成 9:16。3 段上下露黑边：开场、近景、回望'], lands: 0, marks: [0, 240, 360] },
  { name: '改画幅但本来就是 16:9', does: [{ kind: 'aspect', aspectRatio: '16:9' }], says: [SAME], lands: 'stays', marks: [] },
]

const REST = 77
let turn = 0
async function agentDoes(operations: Case['does'], turnId = `turn-${turn += 1}`) {
  const receipt = `case-${turn += 1}`
  const baseRevision = timelineRevision(useWorkbenchStore.getState().timeline)
  const result = await executeTimelineWriteTarget({
    projectId: 'project-a', receiptProposalId: receipt, approvalId: `approval-${receipt}`, actionHash: 'a'.repeat(64),
    turnId, signal: new AbortController().signal, assertCurrent: () => undefined,
    input: { operation: 'apply_edit_plan', planId: receipt, summary: 'Edit', baseRevision, operations: operations as never },
    target: { kind: 'timeline', clipIds: [] }, preconditions: { timeline: { revision: baseRevision } },
  })
  return { receipt, result }
}
const rowOf = (receipt: string, locale: 'zh-CN' | 'en' = 'zh-CN') => {
  const fixed = i18n.getFixedT(locale)
  return timelineReceiptFacts(new Map([['call', receipt]]), liveTimelineAgentStep()?.metadata.receiptProposalId, (key, values) => String(fixed(key as never, values as never)))('call')
}
const linesOf = (receipt: string, locale?: 'zh-CN' | 'en') => {
  const row = rowOf(receipt, locale)!
  if (row.output !== undefined) return row.output.split('\n').map((text) => text.replace(/^- /, ''))
  return row.summary !== undefined ? [row.summary] : []
}
const depth = () => useWorkbenchStore.getState().timelineHistory.entries.pastStates.length
const marks = () => timelineEditBands(liveTimelineAgentStep()?.changes ?? []).map(({ startFrame }) => startFrame)

beforeEach(() => {
  useWorkbenchStore.setState({ timeline: film({}), timelinePlayheadFrame: REST, timelineHistory: createTimelineHistory(), storyboardDesignsByDocumentId: {} })
  useGenerationCanvasStore.setState({ nodes: [['n-new', '雨夜', 'rain'], ['node-b', '近景', 'retake'], ['n-twin', '近景', 'twin']].map(([id, title, file]) => ({
    id, kind: 'video', title, prompt: '', position: { x: 0, y: 0 }, status: 'success',
    result: { id: `r-${id}`, type: 'video', url: `nomi-local://asset/project-a/assets/${file}.mp4`, createdAt: 1 },
  })) as never, edges: [] })
})

describe('Agent 改完时间轴，创作者看到的', () => {
  it.each(CASES)('$name', async ({ does, says, lands, marks: marked, ...shape }) => {
    const before = film(shape)
    useWorkbenchStore.setState({ timeline: before })
    const { receipt, result } = await agentDoes(does)
    const stays = lands === 'stays'
    expect(result).toMatchObject({ ok: true, applied: !stays })
    expect(linesOf(receipt)).toEqual(says)
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(stays ? REST : lands)
    expect(marks()).toEqual(marked)
    expect(depth()).toBe(stays ? 0 : 1)
    const row = rowOf(receipt)!
    if (says.length <= 1) {
      expect(row.summary).toBe(says[0])
      expect(row.output).toBeUndefined()
    } else {
      expect(row.summary).toBeUndefined()
      expect(row.output).toBe(says.map((text) => `- ${text}`).join('\n'))
    }
    expect([row.undoable, row.jumpable]).toEqual(stays ? [undefined, undefined] : [true, true])
    expect('changeId' in result).toBe(!stays)
    // 「撤销这 N 处」数的是要它改的，不数被带着动的；有一处没照要求，或者什么都没变，就不给数。
    const asked = says.filter((text) => !/^顺带|^跟着删掉|^\d+ 条字幕|转场没了$|放不出来$/.test(text))
    expect(row.changes).toBe(stays || asked.some((text) => /停在|只拉了/.test(text)) ? undefined : asked.length)
    // 没变也一样：这一行直接看得见，不藏进「用了 N 个工具」。
    const shown = { kind: 'tool' as const, receipt: { action: 'timeline' as const, label: '', status: 'output-available' as const, ...row } }
    expect(collapseV4Flow([shown], (key) => key)).toEqual([shown])
    expect(row.expanded).toBe(true)
    // 编号是我们自己的，两种语言都不露；英文和中文说的是同样几句。
    const english = linesOf(receipt, 'en')
    expect(english).toHaveLength(says.length)
    for (const id of ['a-split', 'c-split', 'cap-', 'n-new', 'node-', 'clip-', 'agentPlan', '{{', 'undefined', 'NaN']) expect(`${linesOf(receipt).join()} ${english.join()}`).not.toContain(id)
    if (stays) { expect(useWorkbenchStore.getState().timeline).toBe(before); return }
    useWorkbenchStore.setState({ timelinePlayheadFrame: REST })
    showTimelineReceiptChange(receipt)
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(lands)
  })

  // 新加一种操作却没有一条「创作者看到什么」，这里就红。
  it('应用内的每一种操作都在上面', () => {
    const inApp = Object.entries(TIMELINE_OPERATIONS).filter(([, row]) => row.tools.length).map(([kind]) => kind)
    const covered = new Set(CASES.flatMap(({ does }) => does.map(({ kind }) => kind)))
    expect(inApp.filter((kind) => !covered.has(kind))).toEqual([])
  })
})

describe('同一轮里试了几次', () => {
  it('第一次被挡住、什么都没变，第二次做成：只留一行，不再说没做到', async () => {
    const first = await agentDoes([trim('b', 'right', 30)], 'turn-same')
    expect(linesOf(first.receipt)[0]).toBe(SAME)
    const second = await agentDoes([trim('b', 'right', 30, true)], 'turn-same')
    expect(rowOf(first.receipt)).toEqual({ summary: undefined })
    expect(linesOf(second.receipt)).toEqual(['「近景」结尾延长 1.00 秒，后面往后顺移', '顺带挪了 1 段 · 1 条字幕跟着挪'])
    expect(depth()).toBe(1)
  })

  it('做成以后又做了一次没变的：前一行和撤销照旧，后一行只说没有变化', async () => {
    const first = await agentDoes([trim('b', 'right', -30)], 'turn-same')
    const second = await agentDoes([cutSeam('a', 'b')], 'turn-same')
    expect(linesOf(second.receipt)).toEqual([SAME])
    expect(rowOf(second.receipt)).not.toHaveProperty('undoable')
    expect(rowOf(first.receipt)).toMatchObject({ undoable: true, jumpable: true })
    expect(depth()).toBe(1)
  })

  it('两次都做成：一行说完两次，撤一下全退', async () => {
    const before = timelineRevision(useWorkbenchStore.getState().timeline)
    const first = await agentDoes([trim('b', 'right', -30)], 'turn-same')
    const second = await agentDoes([setSeam('a', 'b', 'dissolve')], 'turn-same')
    expect(rowOf(first.receipt)).toEqual({ summary: undefined })
    expect(linesOf(second.receipt)).toEqual(['「近景」结尾收紧 1.00 秒', '「开场」到「近景」加叠化 0.50 秒', '1 条字幕跟着变短'])
    useWorkbenchStore.getState().undoTimeline()
    expect(timelineRevision(useWorkbenchStore.getState().timeline)).toBe(before)
  })

  it('带镜号与分镜表的镜头：中英文回执都显示秒数和规范镜号，不露帧数、节点 ID 或旧全局号', async () => {
    const design = (id: string, title: string, count: number): StoryboardDesign => ({
      id, documentId: 'doc', title, committed: true, status: 'draft', createdAt: 1, updatedAt: 1, sourceDocumentUpdatedAt: 1,
      plan: {
        title, anchors: [],
        shots: Array.from({ length: count }, (_, index) => ({
          shotId: `${id}-s${index + 1}`, index: index + 1, shotKind: 'video', durationSec: 4, anchorIds: [], prompt: `p${index + 1}`,
        })),
      },
    })
    useWorkbenchStore.setState({
      storyboardDesignsByDocumentId: { doc: [design('rain', '雨夜', 3)] },
      timeline: loadTimeline({
        version: 1, fps: 30, scale: 1,
        tracks: [
          {
            id: 'videoTrack', type: 'video', label: '',
            clips: [{
              id: 'clip-s3', type: 'video', sourceNodeId: 'node-rain-3', label: '镜头 7',
              startFrame: 0, endFrame: 120, frameCount: 300, offsetStartFrame: 30, offsetEndFrame: 150,
            }],
          },
          { id: 'audioTrack', type: 'audio', label: '', clips: [] },
        ],
        textClips: [], transitions: [],
      }).timeline,
    })
    useGenerationCanvasStore.setState({
      nodes: [
        {
          id: 'node-rain-3', kind: 'video', categoryId: 'shots', shotIndex: 7, title: '镜头 3',
          prompt: '', position: { x: 0, y: 0 }, status: 'success',
          meta: { storyboardDesignId: 'rain', shotId: 'rain-s3' },
          result: { id: 'r-rain-3', type: 'video', url: 'nomi-local://asset/project-a/assets/s3.mp4', createdAt: 1 },
        },
        {
          id: 'n-new', kind: 'video', categoryId: 'shots', shotIndex: 2, title: '巷口',
          prompt: '', position: { x: 0, y: 0 }, status: 'success',
          meta: { storyboardDesignId: 'rain', shotId: 'rain-s2' },
          result: { id: 'r-rain-2', type: 'video', url: 'nomi-local://asset/project-a/assets/s2.mp4', createdAt: 1 },
        },
      ] as never,
      edges: [],
    })

    const trimmed = await agentDoes([trim('clip-s3', 'left', 30)])
    const zhTrim = rowOf(trimmed.receipt, 'zh-CN')!
    const enTrim = rowOf(trimmed.receipt, 'en')!
    expect(zhTrim.summary).toBe('「镜 03」开头收紧 1.00 秒')
    expect(zhTrim.output).toBeUndefined()
    expect(enTrim.summary).toBe('Tighten the head of “Shot 03” by 1.00s')
    expect(enTrim.output).toBeUndefined()
    expect(`${zhTrim.summary} ${enTrim.summary}`).not.toMatch(/30|镜头 7|node-rain-3|clip-s3/)

    const replaced = await agentDoes([{ kind: 'replace', clipId: 'clip-s3', ...NEW }])
    expect(rowOf(replaced.receipt, 'zh-CN')?.summary).toBe('「镜 03」换成「镜 02 · 巷口」，位置和时长没动')
    expect(rowOf(replaced.receipt, 'en')?.summary).toBe('Replace “Shot 03” with “Shot 02 · 巷口”, same position and length')
  })
})
