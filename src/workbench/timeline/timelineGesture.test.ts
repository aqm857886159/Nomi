import { createTimelineHistory } from '../history/historyMiddleware'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginPointerSession, isTimelineGestureActive } from './timelineGesture'
import { useWorkbenchStore } from '../workbenchStore'
import { createDefaultTimeline, loadTimeline, type KernelTimeline } from './kernel/timelineSavedForm'
import { pictureRows } from './timelineTypes'
import { withTimelineView } from './kernel/timelineKernel'

class FakeElement extends EventTarget {
  captured = new Set<number>()
  inputActive = true
  isConnected = true
  closest(selector: string): FakeElement | null {
    if (selector === '[data-workspace-input-active="true"]') return this.inputActive ? this : null
    if (selector === '[data-workspace-input-active="false"]') return this.inputActive ? null : this
    return null
  }
  setPointerCapture(id: number) { this.captured.add(id) }
  hasPointerCapture(id: number) { return this.captured.has(id) }
  releasePointerCapture(id: number) {
    // 真实 DOM 里 lostpointercapture 会冒泡到 window；EventTarget 桩不冒泡，直接派给 window。
    if (this.captured.delete(id)) window.dispatchEvent(Object.assign(new Event('lostpointercapture'), { pointerId: id }))
  }
}

function pointerEvent(type: string, pointerId = 1, extra: Record<string, unknown> = {}): Event {
  return Object.assign(new Event(type, { bubbles: true }), { pointerId, clientX: 0, clientY: 0, ...extra })
}

let win: EventTarget
beforeEach(() => {
  win = new EventTarget()
  vi.stubGlobal('window', win)
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
  vi.stubGlobal('Element', FakeElement)
})
const liveSessions: Array<{ cancel: (reason?: 'dispose') => void }> = []
afterEach(() => {
  // 模块级「手势中」计数：每个用例收掉自己起的会话，不留给下一条。
  liveSessions.splice(0).forEach((session) => session.cancel('dispose'))
  vi.unstubAllGlobals()
})

function start() {
  const target = new FakeElement()
  const calls: string[] = []
  const session = beginPointerSession({
    event: { pointerId: 1, clientX: 0, clientY: 0, currentTarget: target },
    onMove: () => calls.push('move'),
    onCommit: () => calls.push('commit'),
    onCancel: (reason) => calls.push(`cancel:${reason}`),
    onEnd: () => calls.push('end'),
  })
  liveSessions.push(session)
  return { target, calls, session }
}

describe('gesture-active flag (auto-fit freeze while a gesture is held)', () => {
  it('is on from press until release, and until an interrupted session ends', () => {
    expect(isTimelineGestureActive()).toBe(false)
    start()
    expect(isTimelineGestureActive()).toBe(true)
    win.dispatchEvent(pointerEvent('pointerup'))
    expect(isTimelineGestureActive()).toBe(false)
    const b = start()
    expect(isTimelineGestureActive()).toBe(true)
    b.session.cancel('dispose')
    expect(isTimelineGestureActive()).toBe(false)
  })
})

describe('pointer session lifecycle', () => {
  it('captures the pointer and commits once on release', () => {
    const { target, calls, session } = start()
    expect(target.captured.has(1)).toBe(true)
    win.dispatchEvent(pointerEvent('pointermove'))
    win.dispatchEvent(pointerEvent('pointerup'))
    win.dispatchEvent(pointerEvent('pointerup'))
    expect(calls).toEqual(['move', 'commit', 'end'])
    expect(session.active).toBe(false)
    expect(target.captured.size).toBe(0)
  })

  it.each(['pointermove', 'pointerup'])('a hidden owner cancels rather than mutating or committing on %s', (type) => {
    const { target, calls, session } = start()
    target.inputActive = false
    win.dispatchEvent(pointerEvent(type))
    expect(calls).toEqual(['cancel:interrupted', 'end'])
    expect(session.active).toBe(false)
  })

  it('ignores other pointers', () => {
    const { calls } = start()
    win.dispatchEvent(pointerEvent('pointermove', 2))
    win.dispatchEvent(pointerEvent('pointerup', 2))
    expect(calls).toEqual([])
  })

  it.each([
    ['pointercancel', () => win.dispatchEvent(pointerEvent('pointercancel'))],
    ['window blur', () => win.dispatchEvent(new Event('blur'))],
    ['lost pointer capture', (target: FakeElement) => target.releasePointerCapture(1)],
    ['Escape', () => win.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape', preventDefault() {} }))],
  ] as const)('reverts and ends cleanly on %s', (_name, interrupt) => {
    const { target, calls, session } = start()
    win.dispatchEvent(pointerEvent('pointermove'))
    interrupt(target)
    expect(calls).toEqual(['move', 'cancel:' + (_name === 'Escape' ? 'escape' : 'interrupted'), 'end'])
    expect(session.active).toBe(false)
    // 打断之后，再动鼠标 / 松手都不再有任何回调：不会卡在拖动中，也不会补一次提交。
    win.dispatchEvent(pointerEvent('pointermove'))
    win.dispatchEvent(pointerEvent('pointerup'))
    expect(calls).toHaveLength(3)
  })

  it('cancels a still-active session when its owner disposes it', () => {
    const { calls, session } = start()
    session.cancel('dispose')
    session.cancel('dispose')
    expect(calls).toEqual(['cancel:dispose', 'end'])
  })

  it('does not treat the browser-initiated capture release after pointerup as an interruption', () => {
    const { target, calls } = start()
    win.dispatchEvent(pointerEvent('pointerup'))
    target.dispatchEvent(pointerEvent('lostpointercapture'))
    win.dispatchEvent(pointerEvent('lostpointercapture'))
    expect(calls).toEqual(['commit', 'end'])
  })
})

describe('reverting an interrupted workbench timeline edit', () => {
  const clip = (id: string, startFrame: number) => ({
    id, type: 'image' as const, sourceNodeId: id, label: id, startFrame, endFrame: startFrame + 30,
    frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0, url: 'data:image/png;base64,AAAA',
  })

  const withClipA = (): KernelTimeline => loadTimeline({ tracks: [{ id: 'imageTrack', type: 'image', clips: [clip('a', 0)] }] }).timeline

  it.each([0, 90])('commits only net movement after a drag ending at frame %i', end => {
    const timeline = withClipA()
    useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory() })
    const store = useWorkbenchStore.getState()
    const token = store.captureTimelineUndo()
    store.dragTimelineClipTo('a', 90)
    store.dragTimelineClipTo('a', end)
    store.commitTimelineGesture(token)
    store.timelineHistory.finishGesture(token)
    expect(useWorkbenchStore.getState().persistRevision).toBe(store.persistRevision + Number(end !== 0))
    expect(store.timelineHistory.entries.pastStates).toHaveLength(Number(end !== 0))
    if (end) {
      store.undoTimeline()
      expect(useWorkbenchStore.getState().timeline.tracks).toEqual(timeline.tracks)
    }
  })

  it('restores the pre-gesture timeline and leaves no redo entry', () => {
    const original = withClipA()
    useWorkbenchStore.setState({ timeline: original, timelineHistory: createTimelineHistory() })
    const store = useWorkbenchStore.getState()
    const captured = store.captureTimelineUndo()
    store.dragTimelineClipTo('a', 90)
    expect(useWorkbenchStore.getState().timeline).not.toBe(original)
    store.cancelTimelineGesture(captured)
    const after = useWorkbenchStore.getState()
    expect(after.timeline).toBe(original)
    expect(after.timelineHistory.entries.pastStates).toHaveLength(0)
    expect(after.timelineHistory.entries.futureStates).toHaveLength(0)
  })

  it('does nothing when the gesture never changed anything (never undoes an unrelated edit)', () => {
    const base = createDefaultTimeline()
    const earlier = withTimelineView(base, { scale: 2 })
    useWorkbenchStore.setState({ timeline: base, timelineHistory: createTimelineHistory() })
    useWorkbenchStore.getState().timelineHistory.record(earlier, base)
    useWorkbenchStore.getState().cancelTimelineGesture(undefined)
    const after = useWorkbenchStore.getState()
    expect(after.timeline).toBe(base)
    expect(after.timelineHistory.entries.pastStates.map(entry => entry.value)).toEqual([earlier])
  })

  // 每次移动都从按下之前重算：拖过头再拖回来，等于没拖过头（以前是一小步一小步累加，手柄和鼠标会错开）
  it('recomputes every move from where the pointer went down', () => {
    const video = { ...clip('v', 60), type: 'video' as const, frameCount: 90, offsetStartFrame: 30, offsetEndFrame: 30 }
    const original = loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: [video] }] }).timeline
    useWorkbenchStore.setState({ timeline: original, timelineHistory: createTimelineHistory() })
    const store = useWorkbenchStore.getState()
    const token = store.captureTimelineUndo()
    for (const delta of [10, 500, -5]) store.resizeTimelineClip('v', 'right', delta)
    store.commitTimelineGesture(token)
    store.timelineHistory.finishGesture(token)
    expect(useWorkbenchStore.getState().timeline.tracks[1].clips).toMatchObject([{ startFrame: 60, endFrame: 85, offsetEndFrame: 35 }])
    expect(store.timelineHistory.entries.pastStates).toHaveLength(1)
    store.undoTimeline()
    expect(useWorkbenchStore.getState().timeline.tracks).toEqual(original.tracks)
  })

  it('stops writing once something else edited the timeline mid-drag, and keeps that edit', () => {
    useWorkbenchStore.setState({ timeline: withClipA(), timelineHistory: createTimelineHistory() })
    const store = useWorkbenchStore.getState()
    const token = store.captureTimelineUndo()
    store.dragTimelineClipTo('a', 90)
    const textId = store.addTimelineTextClip('caption', 0)
    store.dragTimelineClipTo('a', 200)
    store.commitTimelineGesture(token)
    store.cancelTimelineGesture(token)
    store.timelineHistory.finishGesture(token)
    const { timeline } = useWorkbenchStore.getState()
    expect(timeline.textClips.map((item) => item.id)).toEqual([textId])
    expect(pictureRows(timeline)[0].clips[0].startFrame).toBe(90)
  })

  it('松手时已经没有进行中的手势：不多记一次「有改动」', () => {
    useWorkbenchStore.setState({ timeline: withClipA(), timelineHistory: createTimelineHistory() })
    const store = useWorkbenchStore.getState()
    const revision = () => useWorkbenchStore.getState().persistRevision
    const interrupted = store.captureTimelineUndo()
    store.dragTimelineClipTo('a', 90)
    store.cancelTimelineGesture(interrupted)
    const afterCancel = revision()
    store.commitTimelineGesture(interrupted)
    expect(revision()).toBe(afterCancel)

    // 拖到一半别处改了时间轴：那次改动已经连同拖动的结果记过一次
    const overtaken = store.captureTimelineUndo()
    store.dragTimelineClipTo('a', 90)
    store.addTimelineTextClip('caption', 0)
    expect(revision()).toBe(afterCancel + 1)
    store.commitTimelineGesture(overtaken)
    store.timelineHistory.finishGesture(overtaken)
    expect(revision()).toBe(afterCancel + 1)

    // 正常拖动照旧记一次；拿着上一次的凭据松手，不算这一次松手
    const live = store.captureTimelineUndo()
    store.dragTimelineClipTo('a', 200)
    store.commitTimelineGesture(overtaken)
    expect(revision()).toBe(afterCancel + 1)
    store.commitTimelineGesture(live)
    store.timelineHistory.finishGesture(live)
    expect(revision()).toBe(afterCancel + 2)
  })

  // 拖着一段的时候，画布上另一段的节点被删了：接着拖不会把它盖回来
  it('a canvas change that lands mid-drag survives the rest of the drag', () => {
    const timeline = loadTimeline({ tracks: [{ id: 'imageTrack', type: 'image', clips: [clip('a', 0), clip('b', 100)] }] }).timeline
    useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory() })
    const store = useWorkbenchStore.getState()
    const token = store.captureTimelineUndo()
    store.dragTimelineClipTo('a', 40)
    store.reconcileTimelineForDeletedNodes(['b'])
    store.dragTimelineClipTo('a', 60)
    store.commitTimelineGesture(token)
    store.timelineHistory.finishGesture(token)
    expect(pictureRows(useWorkbenchStore.getState().timeline)[0].clips.map((item) => [item.id, item.startFrame])).toEqual([['a', 60]])
  })
})
