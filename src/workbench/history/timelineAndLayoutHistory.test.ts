import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { showUndoToast } from '../../utils/showUndoToast'
import { createWorkbenchAdoptionPorts } from '../adoption/adoptionStorePorts'
import { TimelineAgentReceiptEffect } from '../ai/resident/TimelineAgentReceiptEffect'
import { laneClient } from '../ai/lane/laneClient'
import { timelineReceiptFacts, undoTimelineReceipt } from '../ai/resident/timelineReceipt'
import { executeTimelineWriteTarget } from '../timeline/agent/timelineCapabilityTarget'
import { editTimeline, timelineRevision } from '../timeline/kernel/timelineKernel'
import { useWorkbenchStore } from '../workbenchStore'
import { editingLayoutNow } from '../preview/editingPanelLayoutSlice'
import { registerPreviewLayoutHistoryShortcut } from './historyMiddleware'
import { registerTimelineHistoryShortcut } from '../timeline/timelineShortcuts'
import { registerHistoryShortcut, resetShortcutSurfaceForTest } from '../shortcutSurface'
import { releaseWorkbenchProjectRuntimeState } from '../project/releaseWorkbenchProjectSession'
import { workbenchStoreLifetime } from '../workbenchStoreLifetime'

vi.mock('../../utils/showUndoToast', () => ({ showUndoToast: vi.fn() }))
const state = useWorkbenchStore.getState

beforeEach(() => workbenchStoreLifetime.releaseProject!())
afterEach(() => vi.unstubAllGlobals())

describe('timeline and layout session history', () => {
  it('retains exactly the last 30 timeline edits in both directions', () => {
    const id = state().addTimelineTextClip('caption', 0)
    for (let n = 1; n <= 32; n++) state().updateTimelineTextClip(id, String(n))
    for (let n = 31; n >= 2; n--) {
      state().undoTimeline()
      expect(state().timeline.textClips[0].text).toBe(String(n))
    }
    state().undoTimeline()
    expect(state().timeline.textClips[0].text).toBe('2')
    for (let n = 3; n <= 32; n++) {
      state().redoTimeline()
      expect(state().timeline.textClips[0].text).toBe(String(n))
    }
  })

  it('coalesces a continuous trim, discards a cancelled trim and ignores an empty gesture', () => {
    const id = state().addTimelineTextClip('caption', 0)
    const before = state().timeline
    state().captureTimelineUndo()
    for (const end of [10, 11, 12]) state().retimeTimelineTextClip(id, 0, end)
    const trimmed = state().timeline
    expect(trimmed.textClips[0].endFrame).toBe(12)
    state().undoTimeline()
    expect(state().timeline).toBe(before)
    state().redoTimeline()
    expect(state().timeline).toBe(trimmed)
    const captured = state().captureTimelineUndo()
    state().retimeTimelineTextClip(id, 0, 20)
    state().cancelTimelineGesture(captured)
    state().redoTimeline()
    state().cancelTimelineGesture(undefined)
    expect(state().timeline).toBe(trimmed)
    state().undoTimeline()
    expect(state().timeline).toBe(before)
  })

  it('cancelling a trim preserves an existing redo and a late cancel cannot roll back another session', () => {
    const id = state().addTimelineTextClip('caption', 0)
    state().updateTimelineTextClip(id, 'later')
    state().undoTimeline()
    const original = state().timeline
    const token = state().captureTimelineUndo()
    state().retimeTimelineTextClip(id, 0, 12)
    state().cancelTimelineGesture(token)
    expect(state().timeline).toBe(original)
    state().redoTimeline()
    expect(state().timeline.textClips[0].text).toBe('later')
    workbenchStoreLifetime.releaseProject!()
    const nextId = state().addTimelineTextClip('caption', 0)
    const nextToken = state().captureTimelineUndo()
    state().retimeTimelineTextClip(nextId, 0, 18)
    state().cancelTimelineGesture(token)
    expect(state().timeline.textClips[0].endFrame).toBe(18)
    state().cancelTimelineGesture(nextToken)
    expect(state().timeline.textClips[0].endFrame).not.toBe(18)
  })

  it('clears retained timeline and layout history instances when the project closes', () => {
    const { timelineHistory, editingPanelHistory } = state()
    state().addTimelineTextClip('caption', 0)
    state().showEditingPanel('source', false)
    expect(timelineHistory.entries.pastStates).toHaveLength(1)
    expect(editingPanelHistory.entries.pastStates).toHaveLength(1)
    releaseWorkbenchProjectRuntimeState()
    expect(timelineHistory.entries.pastStates).toHaveLength(0)
    expect(editingPanelHistory.entries.pastStates).toHaveLength(0)
    expect(state().timelineHistory).not.toBe(timelineHistory)
    expect(state().editingPanelHistory).not.toBe(editingPanelHistory)
  })

  it('compensates a failed adoption without a ghost undo or a lost redo at capacity', () => {
    const id = state().addTimelineTextClip('caption', 0)
    for (let n = 1; n <= 32; n++) state().updateTimelineTextClip(id, String(n))
    state().undoTimeline()
    const base = state().timeline
    const workbenchAdoptionPorts = createWorkbenchAdoptionPorts()
    workbenchAdoptionPorts.commitTimeline(editTimeline(base, [{ kind: 'text', action: 'remove', clipId: id }]).timeline, base)
    expect(workbenchAdoptionPorts.restoreTimeline(base)).toBe(true)
    state().redoTimeline()
    expect(state().timeline.textClips[0].text).toBe('32')
    for (let n = 31; n >= 2; n--) {
      state().undoTimeline()
      expect(state().timeline.textClips[0].text).toBe(String(n))
    }
  })

  it('retains 20 layout edits and excludes hydration and live drag widths', () => {
    state().restoreEditingPanelLayout({ ...state().editingPanelLayout, sourceWidth: 300 })
    state().syncEditingPanelSize({ sourceWidth: 301 })
    expect(state().undoEditingPanelLayout()).toBe(false)
    for (let width = 302; width <= 323; width++) state().writeEditingPanelLayoutFromAgent({ sourceWidth: width })
    for (let width = 322; width >= 303; width--) {
      expect(state().undoEditingPanelLayout()).toBe(true)
      expect(state().editingPanelLayout.sourceWidth).toBe(width)
    }
    expect(state().undoEditingPanelLayout()).toBe(false)
  })

  it('undoes only the targeted preview command: both cards come back, the timeline keeps its own steps', () => {
    state().addTimelineTextClip('caption', 0)
    state().writeEditingPanelLayoutFromAgent({ visibility: { source: false, rightCard: false } })
    expect(editingLayoutNow(state()).visibility).toEqual({ source: false, rightCard: false })
    state().undoEditingPanelLayout()
    expect(editingLayoutNow(state()).visibility).toEqual({ source: true, rightCard: true })
    expect(state().timeline.textClips).toHaveLength(1)
    const layout = state().editingPanelLayout
    state().undoTimeline()
    expect(state().timeline.textClips).toHaveLength(0)
    expect(state().editingPanelLayout).toBe(layout)
  })

  it.each([true, false])('routes each keyboard chord once with both preview targets populated (layout registered first = %s)', layoutFirst => {
    const win = new EventTarget()
    vi.stubGlobal('window', win)
    vi.stubGlobal('HTMLElement', class {})
    const surface = { closest: (selector: string) => selector.includes('="false"') ? null : surface } as unknown as Element
    const layout = () => registerPreviewLayoutHistoryShortcut({ current: surface }, state)
    const timeline = () => registerTimelineHistoryShortcut(() => surface, state().undoTimeline, state().redoTimeline)
    const off = (layoutFirst ? [layout, timeline] : [timeline, layout]).map(register => register())
    const press = (key: string, modifiers: Partial<KeyboardEvent>) => {
      const event = new Event('keydown', { cancelable: true })
      Object.defineProperty(event, 'key', { value: key })
      Object.assign(event, modifiers)
      win.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    try {
      const id = state().addTimelineTextClip('caption', 0)
      state().showEditingPanel('source', false)
      press('z', { metaKey: true })
      expect(state().editingPanelLayout.visibility.source).toBe(true)
      expect(state().timeline.textClips).toHaveLength(1)
      state().showEditingPanel('source', false)
      state().timelineHistory.activate()
      state().writeEditingPanelLayoutFromAgent({ sourceWidth: 380 })
      press('z', { ctrlKey: true })
      expect(state().timeline.textClips).toHaveLength(0)
      expect(state().editingPanelLayout.visibility.source).toBe(false)
      state().editingPanelHistory.activate()
      press('z', { metaKey: true, shiftKey: true })
      expect(state().timeline.textClips).toHaveLength(0)
      expect(state().editingPanelLayout.visibility.source).toBe(false)
      state().timelineHistory.activate()
      press('y', { ctrlKey: true })
      expect(state().timeline.textClips[0].id).toBe(id)
      press('z', { metaKey: true })
      press('Z', { ctrlKey: true, shiftKey: true })
      expect(state().timeline.textClips[0].id).toBe(id)
      const director = vi.fn()
      off.push(registerHistoryShortcut('director', () => true, director))
      press('z', { metaKey: true })
      expect(director).toHaveBeenCalledOnce()
      expect(state().timeline.textClips[0].id).toBe(id)
    } finally {
      off.forEach(unregister => unregister())
      resetShortcutSurfaceForTest()
    }
  })

  it('takes its undone mark from the history, through undo, redo and a later edit', async () => {
    const history = state().timelineHistory
    const commit = async (id: string, changeId: string) => {
      const base = state().timeline
      const revision = timelineRevision(base)
      await executeTimelineWriteTarget({
        projectId: 'A', target: { kind: 'timeline', clipIds: [] }, preconditions: { timeline: { revision } },
        receiptProposalId: changeId, approvalId: 'approval', actionHash: 'a'.repeat(64),
        signal: new AbortController().signal, assertCurrent() {},
        input: { operation: 'apply_edit_plan', planId: id, summary: id, baseRevision: revision,
          operations: [{ kind: 'text', action: 'add', id, style: 'caption', text: id, startFrame: 0, endFrame: 12 }] },
      })
      return `timeline:v1:${changeId}`
    }
    const first = await commit('one', 'receipt-one')
    expect(history.stepOf(first)).toMatchObject({ state: 'latest' })
    state().undoTimeline()
    expect(history.stepOf(first)).toMatchObject({ state: 'undone' })
    state().redoTimeline()
    expect(history.stepOf(first)).toMatchObject({ state: 'latest' })
    expect(history.entries.pastStates.at(-1)?.metadata?.changeId).toBe(first)
    state().undoTimeline()
    const second = await commit('two', 'receipt-two')
    expect(history.stepOf(first)).toMatchObject({ state: 'undone' })
    expect(history.stepOf(second)).toMatchObject({ state: 'latest' })
  })

  it('leaves a later hand edit alone when the receipt undo is pressed', async () => {
    const history = state().timelineHistory
    const base = state().timeline
    const revision = timelineRevision(base)
    await executeTimelineWriteTarget({
      projectId: 'A', target: { kind: 'timeline', clipIds: [] }, preconditions: { timeline: { revision } },
      receiptProposalId: 'hand-covered', approvalId: 'approval', actionHash: 'a'.repeat(64),
      signal: new AbortController().signal, assertCurrent() {}, turnId: 'turn-hand',
      input: { operation: 'apply_edit_plan', planId: 'hand', summary: 'hand', baseRevision: revision,
        operations: [{ kind: 'text', action: 'add', id: 'hand', style: 'caption', text: 'hand', startFrame: 0, endFrame: 12 }] },
    })
    const changeId = 'timeline:v1:hand-covered'
    state().removeTimelineClips(['hand'], false)
    const byHand = state().timeline
    expect(history.stepOf(changeId)).toMatchObject({ state: 'latest' })
    expect(undoTimelineReceipt('hand-covered')).toBe(false)
    expect(state().timeline).toEqual(byHand)
    state().undoTimeline()
    expect(undoTimelineReceipt('hand-covered')).toBe(true)
    expect(history.stepOf(changeId)).toMatchObject({ state: 'undone' })
  })

  it('lists on one receipt row exactly what that row’s undo takes back', async () => {
    const t = (key: string, values?: Record<string, unknown>) => `${key}(${JSON.stringify(values ?? {})})`
    const commit = async (id: string, turnId: string) => {
      const revision = timelineRevision(state().timeline)
      // 每条占自己的地方；撞在一起，回执会说被谁占着，那是另一回事。
      const startFrame = state().timeline.textClips.length * 12
      await executeTimelineWriteTarget({
        projectId: 'A', target: { kind: 'timeline', clipIds: [] }, preconditions: { timeline: { revision } },
        receiptProposalId: id, approvalId: 'approval', actionHash: 'a'.repeat(64),
        signal: new AbortController().signal, assertCurrent() {}, turnId,
        input: { operation: 'apply_edit_plan', planId: id, summary: id, baseRevision: revision,
          operations: [{ kind: 'text', action: 'add', id, style: 'caption', text: id, startFrame, endFrame: startFrame + 12 }] },
      })
    }
    await commit('earlier-turn', 'turn-x')
    const beforeTurn = state().timeline
    for (const id of ['first-call', 'second-call', 'third-call']) await commit(id, 'turn-y')
    // 同一轮里失败的那次（版本过期，没落盘）。
    await executeTimelineWriteTarget({
      projectId: 'A', target: { kind: 'timeline', clipIds: [] }, preconditions: { timeline: { revision: 'stale' } },
      receiptProposalId: 'failed-call', approvalId: 'approval', actionHash: 'a'.repeat(64),
      signal: new AbortController().signal, assertCurrent() {}, turnId: 'turn-y',
      input: { operation: 'apply_edit_plan', planId: 'failed-call', summary: 'failed', baseRevision: 'stale',
        operations: [{ kind: 'text', action: 'add', id: 'failed-call', style: 'caption', text: 'failed-call', startFrame: 0, endFrame: 12 }] },
    })
    const calls = new Map(['earlier-turn', 'first-call', 'second-call', 'failed-call', 'third-call'].map(id => [id, id]))
    const row = timelineReceiptFacts(calls, 'third-call', t)
    const listed = row('third-call')!.output!
    expect(listed.split('\n')).toHaveLength(3)
    for (const id of ['first-call', 'second-call', 'third-call']) expect(listed).toContain(id)
    expect(listed).not.toContain('earlier-turn')
    expect(listed).not.toContain('failed-call')
    expect(row('first-call')).toEqual({ summary: undefined })
    expect(row('second-call')).toEqual({ summary: undefined })
    expect(row('failed-call')).toBeUndefined()
    expect(row('earlier-turn')).not.toHaveProperty('undoable')
    expect(undoTimelineReceipt('third-call')).toBe(true)
    expect(state().timeline).toEqual(beforeTurn)
  })

  it.each([
    ['收起了聊天', true, 'turn-1', true],
    ['开着的是别的对话', false, 'turn-other', true],
    ['回执就在眼前', false, 'turn-1', false],
  ])('%s：提示弹不弹', async (name, collapsed, shownEntry, toasts) => {
    const doc = Object.assign(new EventTarget(), { activeElement: null })
    const container = Object.assign(new EventTarget(), { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', ownerDocument: doc })
    vi.stubGlobal('window', { HTMLIFrameElement: class {} })
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const shown = vi.spyOn(laneClient, 'projection').mockReturnValue({ parts: [{ kind: 'user', entryId: shownEntry }] } as never)
    useWorkbenchStore.setState({ projectAgentDockCollapsed: collapsed })
    const root = createRoot(container as unknown as HTMLElement)
    try {
      await act(() => root.render(React.createElement(TimelineAgentReceiptEffect)))
      vi.mocked(showUndoToast).mockClear()
      const revision = timelineRevision(state().timeline)
      await act(async () => {
        await executeTimelineWriteTarget({
          projectId: 'A', turnId: 'turn-1', target: { kind: 'timeline', clipIds: [] }, preconditions: { timeline: { revision } },
          receiptProposalId: `seen-${name.length}-${String(collapsed)}-${shownEntry}`, approvalId: 'approval', actionHash: 'a'.repeat(64),
          signal: new AbortController().signal, assertCurrent() {},
          input: { operation: 'apply_edit_plan', planId: 'seen', summary: 'seen', baseRevision: revision,
            operations: [{ kind: 'text', action: 'add', id: 'seen', style: 'caption', text: 'seen', startFrame: 0, endFrame: 12 }] },
        })
      })
      expect(vi.mocked(showUndoToast).mock.calls.length).toBe(toasts ? 1 : 0)
    } finally {
      await act(() => root.unmount())
      shown.mockRestore()
      useWorkbenchStore.setState({ projectAgentDockCollapsed: false })
    }
  })

  it('binds the receipt and capability to the current head, project and revision', async () => {
    // This effect renders no DOM. It needs a React root to observe the actual store.
    const doc = Object.assign(new EventTarget(), { activeElement: null })
    const container = Object.assign(new EventTarget(), { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', ownerDocument: doc })
    vi.stubGlobal('window', { HTMLIFrameElement: class {} })
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const root = createRoot(container as unknown as HTMLElement)
    try {
      await act(() => root.render(React.createElement(TimelineAgentReceiptEffect)))
      const revision = timelineRevision(state().timeline)
      const request = {
        projectId: 'A', target: { kind: 'timeline' as const, clipIds: [] },
        preconditions: { timeline: { revision } }, receiptProposalId: 'receipt', approvalId: 'approval',
        actionHash: 'a'.repeat(64), signal: new AbortController().signal, assertCurrent() {},
        input: { operation: 'apply_edit_plan' as const, planId: 'caption', summary: 'Add caption', baseRevision: revision,
          operations: [{ kind: 'text' as const, action: 'add' as const, id: 'caption', style: 'caption' as const, text: 'first', startFrame: 0, endFrame: 12 }] },
      }
      const apply = () => executeTimelineWriteTarget(request)
      await act(async () => { expect(await apply()).toMatchObject({ applied: true }) })
      expect(await apply()).toMatchObject({ replayed: true })
      const receipt = vi.mocked(showUndoToast).mock.lastCall![0]
      const after = state().timeline
      const expectedRevision = timelineRevision(after)
      const undo = (projectId: string) => executeTimelineWriteTarget({ ...request, projectId,
        preconditions: { timeline: { revision: expectedRevision } },
        input: { operation: 'undo_timeline_edit', changeId: 'timeline:v1:receipt', expectedRevision } })
      expect(receipt.isUndoable!()).toBe(true)
      expect(await undo('B')).toMatchObject({ code: 'undo_token_invalid' })
      // 内容变了、但没占撤销（画布那边引起的改动就是这样）
      useWorkbenchStore.setState({ timeline: editTimeline(after, [{ kind: 'text', action: 'edit', clipId: 'caption', startFrame: 24, endFrame: 36 }]).timeline })
      expect(receipt.isUndoable!()).toBe(false)
      expect(await undo('A')).toMatchObject({ code: 'undo_stale_revision' })
      // Same content again, but another edit owns the head.
      await act(() => { state().captureTimelineUndo(); useWorkbenchStore.setState({ timeline: after }) })
      expect(receipt.isUndoable!()).toBe(false)
      expect(await undo('A')).toMatchObject({ code: 'undo_stale_revision' })
      await act(() => { workbenchStoreLifetime.releaseProject!(); useWorkbenchStore.setState({ timeline: after }) })
      expect(await undo('A')).toMatchObject({ code: 'undo_token_invalid' })
    } finally {
      await act(() => root.unmount())
    }
  })
})
