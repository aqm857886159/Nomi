import { describe, expect, it } from 'vitest'
import i18n from '../../../i18n'
import { executeTimelineWriteTarget } from '../../timeline/agent/timelineCapabilityTarget'
import { editTimeline, timelineRevision } from '../../timeline/kernel/timelineKernel'
import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../workbenchStore'
import { showTimelineReceiptChange, timelineReceiptFacts } from './timelineReceipt'

// 改完时间轴以后创作者只有两样凭据：播放头停在哪（有没有东西可看）、回执那句话往哪个方向说。
// 「片子 × 动作」整张表一起过：只有画面、只剪结尾的简单片子量不出配乐和方向两类错。每句话的全文在 timelineReceiptCases.test.ts。

const shot = (id: string, startFrame: number, length: number) => ({
  id, type: 'video', sourceNodeId: id, label: id, startFrame, endFrame: startFrame + length,
  frameCount: length + 120, offsetStartFrame: 60, offsetEndFrame: 60,
})
const sound = (id: string, length: number) => ({
  id, type: 'audio', sourceNodeId: id, label: id, startFrame: 0, endFrame: length,
  frameCount: length, offsetStartFrame: 0, offsetEndFrame: 0,
})
const shots = [shot('a', 0, 240), shot('b', 240, 120), shot('c', 360, 120)]
const film = (visual: unknown[], audio: unknown[] = [], textClips: unknown[] = []) => loadTimeline({
  tracks: [{ id: 'videoTrack', type: 'video', clips: visual }, { id: 'audioTrack', type: 'audio', clips: audio }],
  textClips,
}).timeline

const FILMS = ['只有画面', '有整条配乐', '片尾黑底字幕卡', '旁白比画面长', '中间留空'] as const
const films = {
  只有画面: film(shots),
  有整条配乐: film(shots, [sound('music', 900)]),
  片尾黑底字幕卡: film(shots, [], [{ id: 'card', text: '完', style: 'title', startFrame: 480, endFrame: 540 }]),
  旁白比画面长: film(shots, [sound('voice', 600)]),
  中间留空: film([shot('a', 0, 240), shot('b', 300, 60), shot('c', 360, 120)]),
}

const trim = (clipId: string, edge: 'left' | 'right', deltaFrame: number, ripple = false) => ({ kind: 'trim' as const, clipId, edge, deltaFrame, ripple })
const remove = (...clipIds: string[]) => ({ kind: 'remove' as const, clipIds, ripple: true })
const head = { zh: '开头', en: 'head' }
const tail = { zh: '结尾', en: 'tail' }
const removed = { zh: ['删掉'], en: ['Remove'] }

// 列序同 FILMS。`first` 是 Agent 动手前先做好的一步（开头、结尾要先收过才有得放长）。
const ACTIONS = [
  { name: '删最后一段', ops: [remove('c')], frames: [359, 359, 360, 359, 359], says: removed },
  { name: '连删两段', ops: [remove('b', 'c')], frames: [239, 239, 240, 239, 239], says: removed },
  { name: '剪开头变短', ops: [trim('a', 'left', 30)], frames: [30, 30, 30, 30, 30], says: { zh: [head.zh, '收紧'], en: [head.en, 'Tighten'] } },
  { name: '剪开头变长', first: trim('a', 'left', 30), ops: [trim('a', 'left', -30)], frames: [0, 0, 0, 0, 0], says: { zh: [head.zh, '延长'], en: [head.en, 'Extend'] } },
  { name: '剪结尾变短', ops: [trim('c', 'right', -30)], frames: [360, 360, 360, 360, 360], says: { zh: [tail.zh, '收紧'], en: [tail.en, 'Tighten'] } },
  { name: '剪结尾变长', first: trim('c', 'right', -30), ops: [trim('c', 'right', 30)], frames: [360, 360, 360, 360, 360], says: { zh: [tail.zh, '延长'], en: [tail.en, 'Extend'] } },
  { name: '放长一段，后面整体后移', ops: [trim('b', 'right', 30, true)], frames: [240, 240, 240, 240, 300], says: { zh: ['后面往后顺移'], en: ['later shots move back'] } },
  { name: '剪短一段，后面整体前移', ops: [trim('b', 'right', -30, true)], frames: [240, 240, 240, 240, 300], says: { zh: ['后面往前合拢'], en: ['later shots close the gap'] } },
  { name: '全删光', ops: [remove('a', 'b', 'c')], frames: [0, 0, 0, 0, 0], says: removed },
  { name: '按要求删中间留空', ops: [{ kind: 'remove' as const, clipIds: ['b'] }], frames: [239, 239, 239, 239, 239], says: removed },
]
/** 回执记着 20 秒处，之后创作者手动删掉最后一段再点「查看」。 */
const SHOW_AFTER_HAND_CUT = [359, 359, 419, 359, 359]

let turn = 0
async function agentEdit(operations: readonly unknown[]): Promise<string> {
  turn += 1
  const receipt = `land-${turn}`
  const baseRevision = timelineRevision(useWorkbenchStore.getState().timeline)
  const result = await executeTimelineWriteTarget({
    projectId: 'project-a', receiptProposalId: receipt, approvalId: `approval-${receipt}`, actionHash: 'a'.repeat(64),
    turnId: `turn-${receipt}`, signal: new AbortController().signal, assertCurrent: () => undefined,
    input: { operation: 'apply_edit_plan', planId: receipt, summary: 'Edit', baseRevision, operations: operations as never },
    target: { kind: 'timeline', clipIds: [] }, preconditions: { timeline: { revision: baseRevision } },
  })
  expect(result).toMatchObject({ ok: true, applied: true })
  return receipt
}

function receiptLine(receipt: string, locale: 'zh-CN' | 'en'): string {
  const fixed = i18n.getFixedT(locale)
  const facts = timelineReceiptFacts(new Map([['call', receipt]]), receipt, (key, values) => String(fixed(key as never, values as never)))('call')!
  return (facts.summary ?? facts.output ?? '').split('\n')[0]
}

describe.each(FILMS.map((name, column) => ({ name, column })))('$name', ({ name, column }) => {
  it.each(ACTIONS)('$name：停在看得见东西的地方，回执方向说对', async (action) => {
    useWorkbenchStore.setState({ timeline: films[name] })
    if (action.first) await agentEdit([action.first])
    const receipt = await agentEdit(action.ops)
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(action.frames[column])
    for (const word of action.says.zh) expect(receiptLine(receipt, 'zh-CN')).toContain(word)
    for (const word of action.says.en) expect(receiptLine(receipt, 'en')).toContain(word)
  })

  it('手动删短后点「查看」停在剩下看得见的最后一帧', async () => {
    useWorkbenchStore.setState({ timeline: films[name] })
    // Agent 在 20 秒处加字幕（回执记下那一帧），之后创作者手动删掉这条字幕和最后一段。
    const receipt = await agentEdit([{ kind: 'text', action: 'add', id: 'late', text: 'late', style: 'caption', startFrame: 600, endFrame: 660 }])
    useWorkbenchStore.setState({ timeline: editTimeline(films[name], [remove('c')]).timeline })
    showTimelineReceiptChange(receipt)
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(SHOW_AFTER_HAND_CUT[column])
  })
})
