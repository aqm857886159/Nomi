import { afterEach, describe, expect, it, vi } from 'vitest'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { rememberTimelineAgentEdit } from '../../timeline/agent/timelineAgentEdits'
import type { ResolvedOperation } from '../../timeline/agent/resolveTimelinePlan'
import type { TimelineState } from '../../timeline/timelineTypes'
import { editTimeline } from '../../timeline/kernel/timelineKernel'
import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import { laneClient } from '../lane/laneClient'
import { showTimelineReceiptChange, timelineReceiptFacts, timelineReceiptOnScreen } from './timelineReceipt'

const t = (key: string, values?: Record<string, unknown>) => `${key}(${JSON.stringify(values ?? {})})`
const before = loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: [{ id: 'clip-b', type: 'video', sourceNodeId: 'n', label: '近景', startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0 }] }], textClips: [] }).timeline

/** 这一次调用照这几个操作改完，记下来。 */
const remember = (id: string, from: TimelineState, operations: ResolvedOperation[], turnId = id) =>
  rememberTimelineAgentEdit(id, { turnId, operations, states: [from, ...editTimeline(from, operations).steps] })

describe('聊天里的时间轴回执', () => {
  const history = useWorkbenchStore.getState().timelineHistory
  const step = (state: 'latest' | 'buried' | 'undone') => ({ state, changeIds: ['timeline:v1:receipt-a'] })
  const stepOf = vi.spyOn(history, 'stepOf').mockReturnValue(step('buried'))
  afterEach(() => {
    stepOf.mockReturnValue(step('buried'))
    useGenerationCanvasStore.setState({ nodes: [], edges: [] })
    useWorkbenchStore.setState({ storyboardDesignsByDocumentId: {} })
  })

  remember('receipt-a', before, [{ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -15 }])
  const ids = new Map([['call-a', 'receipt-a'], ['call-old', 'receipt-from-last-session']])

  it('列出改了哪几处、能跳过去看；只有还能一键撤的那一步带撤销', () => {
    const live = timelineReceiptFacts(ids, 'receipt-a', t)('call-a')
    expect(live).toMatchObject({ jumpable: true, undoable: true, expanded: true })
    expect(live?.summary).toContain('近景')
    expect(live?.output).toBeUndefined()
    const past = timelineReceiptFacts(ids, undefined, t)('call-a')
    expect(past?.summary).toContain('近景')
    expect(past?.output).toBeUndefined()
    expect(past).not.toHaveProperty('undoable')
  })

  it('要的没全给：同一行里说停在哪、为什么', () => {
    const spare = { ...before, tracks: before.tracks.map((track) => ({ ...track, clips: track.clips.map((item) => ({ ...item, frameCount: 70, offsetEndFrame: 10 })) })) }
    remember('receipt-b', spare, [{ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: 30 }])
    stepOf.mockReturnValue({ state: 'latest', changeIds: ['timeline:v1:receipt-b'] })
    const facts = timelineReceiptFacts(new Map([['call-b', 'receipt-b']]), 'receipt-b', t)('call-b')
    expect(facts?.summary).toContain('missLonger')
    expect(facts?.summary).toContain('why_source_end')
    expect(facts?.output).toBeUndefined()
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
    remember('receipt-a', before, [{ kind: 'text', action: 'add', id: 'late', text: '完', style: 'caption', startFrame: 600, endFrame: 660 }])
    useWorkbenchStore.setState({ timeline: loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: [{ id: 'clip-b', type: 'video', sourceNodeId: 'n', label: '近景', startFrame: 0, endFrame: 360, frameCount: 360, offsetStartFrame: 0, offsetEndFrame: 0 }] }], textClips: [] }).timeline })
    showTimelineReceiptChange('receipt-a')
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(359)
  })

  it('点「查看」：选中改到的那一段；改掉的已经不在了，就不动现在选中的', () => {
    useWorkbenchStore.setState({ timeline: before, selectedTimelineClipIds: [] })
    remember('receipt-a', before, [{ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -15 }])
    showTimelineReceiptChange('receipt-a')
    expect(useWorkbenchStore.getState().selectedTimelineClipIds).toEqual(['clip-b'])
    useWorkbenchStore.setState({ timeline: loadTimeline({}).timeline, selectedTimelineClipIds: [] })
    remember('receipt-a', before, [{ kind: 'remove', clipIds: ['clip-b'] }])
    showTimelineReceiptChange('receipt-a')
    expect(useWorkbenchStore.getState().selectedTimelineClipIds).toEqual([])
  })

  it('选着一段时，只有最近那一问一答的回执算看得见；什么都没选，整条对话里的都算', () => {
    const say = (entryId: string) => ({ kind: 'user', entryId })
    const projection = vi.spyOn(laneClient, 'projection').mockReturnValue({ parts: [say('old'), say('last')] } as never)
    useWorkbenchStore.setState({ workspaceMode: 'preview', projectAgentDockCollapsed: false, timeline: before, selectedTimelineClipIds: [] })
    expect(['old', 'last', 'elsewhere'].map(timelineReceiptOnScreen)).toEqual([true, true, false])
    useWorkbenchStore.setState({ selectedTimelineClipIds: ['clip-b'] })
    expect(['old', 'last'].map(timelineReceiptOnScreen)).toEqual([false, true])
    useWorkbenchStore.setState({ workspaceMode: 'generation' })
    expect(timelineReceiptOnScreen('old')).toBe(true)
    projection.mockRestore()
  })

  it('删掉带字幕的镜头：那一行写出跟着删掉的字幕名，只是挪了位置的不写', () => {
    const shot = (id: string, label: string, startFrame: number) => ({ id, type: 'video', sourceNodeId: id, label, startFrame, endFrame: startFrame + 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0 })
    const caption = (id: string, text: string, startFrame: number) => ({ id, text, style: 'caption', startFrame, endFrame: startFrame + 30 })
    const full = loadTimeline({
      tracks: [{ id: 'videoTrack', type: 'video', clips: [shot('open', '开场', 0), shot('near', '近景', 60)] }],
      textClips: [caption('title', '归途', 0), caption('old', '旧字幕', 30), caption('later', '回望', 70)],
    }).timeline
    const operations = [{ kind: 'remove' as const, clipIds: ['open'], ripple: true }]
    expect(editTimeline(full, operations).timeline.textClips.map(clip => clip.id)).toEqual(['later'])
    remember('receipt-a', full, operations)
    const facts = timelineReceiptFacts(ids, 'receipt-a', t)('call-a')!
    expect(facts.summary).toBeUndefined()
    const along = facts.output!.split('\n').find(line => line.includes('removedAlong'))
    expect(along).toContain('归途')
    expect(along).toContain('旧字幕')
    expect(along).not.toContain('回望')
    expect(along).not.toContain('开场')
  })

  it('画布分镜编号镜头：回执直接显示镜号而不是旧标题或节点 ID', () => {
    useGenerationCanvasStore.setState({
      nodes: [{
        id: 'node-shot-3', kind: 'video', categoryId: 'shots', shotIndex: 3, title: '镜头 3',
        prompt: '', position: { x: 0, y: 0 }, status: 'success',
      }] as never,
      edges: [],
    })
    const numbered = loadTimeline({
      tracks: [{
        id: 'videoTrack', type: 'video',
        clips: [{ id: 'clip-shot-3', type: 'video', sourceNodeId: 'node-shot-3', label: 'node-shot-3', startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0 }],
      }],
      textClips: [],
    }).timeline
    remember('receipt-shot', numbered, [{ kind: 'trim', clipId: 'clip-shot-3', edge: 'right', deltaFrame: -30 }])
    stepOf.mockReturnValue({ state: 'latest', changeIds: ['timeline:v1:receipt-shot'] })
    const facts = timelineReceiptFacts(new Map([['call-shot', 'receipt-shot']]), 'receipt-shot', t)('call-shot')!
    expect(facts.summary).toContain(JSON.stringify('generationList.shot({"index":"03"})'))
    expect(facts.summary).not.toContain('node-shot-3')
    expect(facts.summary).not.toContain('镜头 3')
    expect(facts.output).toBeUndefined()
  })

  it('这次会话之外的旧回执不编内容', () => {
    expect(timelineReceiptFacts(ids, 'receipt-a', t)('call-old')).toBeUndefined()
    expect(timelineReceiptFacts(ids, 'receipt-a', t)('call-unknown')).toBeUndefined()
  })
})
