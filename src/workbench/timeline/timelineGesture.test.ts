import { createTimelineHistory } from '../history/historyMiddleware'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginPointerSession, isTimelineGestureActive, revertCapturedTimelineEdit } from './timelineGesture'
import { useWorkbenchStore } from '../workbenchStore'
import { createDefaultTimeline } from './timelineMath'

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
    event: { pointerId: 1, currentTarget: target },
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

  it.each([0, 90])('commits only net movement after a drag ending at frame %i', end => {
    const base = createDefaultTimeline()
    const origin = clip('a', 0)
    const timeline = { ...base, tracks: base.tracks.map(track => track.type === 'image' ? { ...track, clips: [origin] } : track) }
    useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory() })
    const store = useWorkbenchStore.getState()
    const token = store.captureTimelineUndo()
    store.moveTimelineClip(origin.id, 90, { commit: false })
    store.moveTimelineClip(origin.id, end, { commit: false })
    store.commitTimelineClipDrag([origin], token)
    store.timelineHistory.finishGesture(token)
    expect(useWorkbenchStore.getState().persistRevision).toBe(store.persistRevision + Number(end !== 0))
    expect(store.timelineHistory.entries.pastStates).toHaveLength(Number(end !== 0))
    if (end) {
      store.undoTimeline()
      expect(useWorkbenchStore.getState().timeline.tracks).toEqual(timeline.tracks)
    }
  })

  it('restores the pre-gesture timeline and leaves no redo entry', () => {
    const base = createDefaultTimeline()
    const original = { ...base, tracks: base.tracks.map((track) => track.type === 'image' ? { ...track, clips: [clip('a', 0)] } : track) }
    useWorkbenchStore.setState({ timeline: original, timelineHistory: createTimelineHistory() })
    const store = useWorkbenchStore.getState()
    const captured = store.captureTimelineUndo()
    store.moveTimelineClip('a', 90, { commit: false })
    expect(useWorkbenchStore.getState().timeline).not.toBe(original)
    revertCapturedTimelineEdit(captured)
    const after = useWorkbenchStore.getState()
    expect(after.timeline).toBe(original)
    expect(after.timelineHistory.entries.pastStates).toHaveLength(0)
    expect(after.timelineHistory.entries.futureStates).toHaveLength(0)
  })

  it('does nothing when the gesture never changed anything (never undoes an unrelated edit)', () => {
    const base = createDefaultTimeline()
    const earlier = { ...base, fps: 25 }
    useWorkbenchStore.setState({ timeline: base, timelineHistory: createTimelineHistory() })
    useWorkbenchStore.getState().timelineHistory.record(earlier, base)
    revertCapturedTimelineEdit(undefined)
    const after = useWorkbenchStore.getState()
    expect(after.timeline).toBe(base)
    expect(after.timelineHistory.entries.pastStates.map(entry => entry.value)).toEqual([earlier])
  })
})
