import { describe, expect, it } from 'vitest'
import { rememberTimelineAgentEdit } from '../../timeline/agent/timelineAgentEdits'
import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import { timelineReceiptFacts } from './timelineReceipt'

const t = (key: string, values?: Record<string, unknown>) => `${key}(${JSON.stringify(values ?? {})})`
const before = loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: [{ id: 'clip-b', type: 'video', sourceNodeId: 'n', label: '近景', startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0 }] }], textClips: [] }).timeline

describe('聊天里的时间轴回执', () => {
  rememberTimelineAgentEdit('receipt-a', before, [{ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -15 }], 0)
  const ids = new Map([['call-a', 'receipt-a'], ['call-old', 'receipt-from-last-session']])

  it('列出改了哪几处、能跳过去看；只有还能一键撤的那一步带撤销', () => {
    const live = timelineReceiptFacts(ids, 'receipt-a', t)('call-a')
    expect(live).toMatchObject({ jumpable: true, undoable: true, expanded: true })
    expect(live?.summary).toContain('近景')
    const past = timelineReceiptFacts(ids, undefined, t)('call-a')
    expect(past?.summary).toContain('近景')
    expect(past).not.toHaveProperty('undoable')
  })

  it('没照要求落下的，同一行里说停在哪、为什么', () => {
    rememberTimelineAgentEdit('receipt-b', before, [{ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: 30 }], 0)
    const facts = timelineReceiptFacts(new Map([['call-b', 'receipt-b']]), 'receipt-b', t)('call-b')
    expect(facts?.summary).toContain('missLonger')
    expect(facts?.summary).toContain('why_source_end')
    expect(facts?.output).toBe(`- ${facts?.summary}`)
  })

  it('这次会话之外的旧回执不编内容', () => {
    expect(timelineReceiptFacts(ids, 'receipt-a', t)('call-old')).toBeUndefined()
    expect(timelineReceiptFacts(ids, 'receipt-a', t)('call-unknown')).toBeUndefined()
  })
})
