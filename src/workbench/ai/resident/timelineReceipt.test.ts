import { afterEach, describe, expect, it, vi } from 'vitest'
import { useWorkbenchStore } from '../../workbenchStore'
import { collapseV4Flow } from '../v4/agentPanelV4Collapse'
import { previewTimelinePlan } from '../../timeline/agent/timelinePlanPreview'
import { rememberTimelineAgentEdit } from '../../timeline/agent/timelineAgentEdits'
import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import { showTimelineReceiptChange, timelineReceiptFacts } from './timelineReceipt'

const t = (key: string, values?: Record<string, unknown>) => `${key}(${JSON.stringify(values ?? {})})`
const before = loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: [{ id: 'clip-b', type: 'video', sourceNodeId: 'n', label: '近景', startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0 }] }], textClips: [] }).timeline

describe('聊天里的时间轴回执', () => {
  const history = useWorkbenchStore.getState().timelineHistory
  const step = (state: 'latest' | 'buried' | 'undone') => ({ state, changeIds: ['timeline:v1:receipt-a'] })
  const stepOf = vi.spyOn(history, 'stepOf').mockReturnValue(step('buried'))
  afterEach(() => stepOf.mockReturnValue(step('buried')))

  rememberTimelineAgentEdit('receipt-a', before, before, [{ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -15 }], 0)
  const ids = new Map([['call-a', 'receipt-a'], ['call-old', 'receipt-from-last-session']])

  it('列出改了哪几处、能跳过去看；只有还能一键撤的那一步带撤销', () => {
    const live = timelineReceiptFacts(ids, 'receipt-a', t)('call-a')
    expect(live).toMatchObject({ jumpable: true, undoable: true, expanded: true })
    expect(live?.summary).toContain('近景')
    const past = timelineReceiptFacts(ids, undefined, t)('call-a')
    expect(past?.summary).toContain('近景')
    expect(past).not.toHaveProperty('undoable')
  })

  it('撤掉以后那一行留在原处、写「已撤销」、没有可点的东西', () => {
    stepOf.mockReturnValue(step('undone'))
    const facts = timelineReceiptFacts(ids, undefined, t)('call-a')!
    expect(facts).toMatchObject({ undone: true, expanded: true })
    expect(facts.trailing).toContain('agentPanelV4.receiptUndone')
    expect(facts).not.toHaveProperty('undoable')
    expect(facts).not.toHaveProperty('jumpable')
    const row = { kind: 'tool' as const, receipt: { action: 'timeline' as const, label: '改', status: 'output-available' as const, ...facts } }
    const other = { kind: 'tool' as const, receipt: { action: 'read' as const, label: '读', status: 'output-available' as const } }
    expect(collapseV4Flow([other as never, row as never], t)).toContainEqual(row)
  })

  it('改完创作者又手改过：撤销钮和「完成」照旧，带一句「按 ⌘Z」', () => {
    stepOf.mockReturnValue(step('latest'))
    const facts = timelineReceiptFacts(ids, undefined, t)('call-a')!
    expect(facts).toMatchObject({ jumpable: true, undoable: true, expanded: true })
    expect(facts.undoHint).toContain('agentPanelV4.capErrUndoStaleRevisionHint')
    expect(facts).not.toHaveProperty('trailing')
    expect(timelineReceiptFacts(ids, 'receipt-a', t)('call-a')).not.toHaveProperty('undoHint')
  })

  it('记着 20 秒、时间轴后来手动删到 12 秒：点「查看」停在最后一帧', () => {
    rememberTimelineAgentEdit('receipt-a', before, before, [], 600)
    useWorkbenchStore.setState({ timeline: loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: [{ id: 'clip-b', type: 'video', sourceNodeId: 'n', label: '近景', startFrame: 0, endFrame: 360, frameCount: 360, offsetStartFrame: 0, offsetEndFrame: 0 }] }], textClips: [] }).timeline })
    showTimelineReceiptChange('receipt-a')
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(359)
  })

  it('删掉带字幕的镜头：那一行写出跟着删掉的字幕名，只是挪了位置的不写', () => {
    const shot = (id: string, label: string, startFrame: number) => ({ id, type: 'video', sourceNodeId: id, label, startFrame, endFrame: startFrame + 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0 })
    const caption = (id: string, text: string, startFrame: number) => ({ id, text, style: 'caption', startFrame, endFrame: startFrame + 30 })
    const full = loadTimeline({
      tracks: [{ id: 'videoTrack', type: 'video', clips: [shot('open', '开场', 0), shot('near', '近景', 60)] }],
      textClips: [caption('title', '归途', 0), caption('old', '旧字幕', 30), caption('later', '回望', 70)],
    }).timeline
    const operations = [{ kind: 'remove' as const, clipIds: ['open'], ripple: true }]
    const after = previewTimelinePlan(full, operations)!
    expect(after.textClips.map(clip => clip.id)).toEqual(['later'])
    rememberTimelineAgentEdit('receipt-a', full, after, operations, 0)
    const facts = timelineReceiptFacts(ids, 'receipt-a', t)('call-a')!
    const along = facts.output!.split('\n').find(line => line.includes('removedAlong'))
    expect(along).toContain('归途')
    expect(along).toContain('旧字幕')
    expect(along).not.toContain('回望')
    expect(along).not.toContain('开场')
  })

  it('这次会话之外的旧回执不编内容', () => {
    expect(timelineReceiptFacts(ids, 'receipt-a', t)('call-old')).toBeUndefined()
    expect(timelineReceiptFacts(ids, 'receipt-a', t)('call-unknown')).toBeUndefined()
  })
})
