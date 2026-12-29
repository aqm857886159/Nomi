import { workspaceInputSurfaceIsActive } from '../shortcutSurface'
// 时间轴 / 剪辑节点里「一次按住指针的手势」的生命周期——唯一一份。
//
// 为什么收在这里：片段移动、裁剪手柄、拖播放头在 5 个地方各写了一遍「capture + window 监听 + 收尾」，
// 写全的只有 ClipNodeTimeline 的两处；TimelineClip 只摘了 pointerup（系统打断后卡在拖动态、监听泄漏），
// ClipNodeTimeline 的 scrub 没处理 blur / lostpointercapture / Esc。同一类事，补法各不相同，
// 下一处新手势抄哪一份就是掷硬币。现在只有一种收尾语义：
//   · 松手（pointerup）        → 提交（onCommit）
//   · 其它一切终止             → 回到拖之前（onCancel）：pointercancel、窗口失焦 blur、
//                                 丢失 pointer capture、页面隐藏、Esc、组件卸载
//   · 两种情况之后都只调一次 onEnd，用来清 React 状态
//
// 为什么不用 @use-gesture/react：它把 pointercancel 当成普通松手（走 pointerUp → 提交半截拖动），
// 不处理 blur / lostpointercapture / Esc；时间轴的编辑是「松手才落盘、打断必须回滚」，
// 要把这三格补齐、再把 cancel 与 release 分开，包装层不比这里短。评估记录见
// docs/plan/2026-10-09-clip-gesture-ownership.md「现成库评估」。
// 打断监听复用画布已有的租约（canvasDraggingFlag.beginCanvasDragging，active:false 不升旗），
// 不另写第二套 blur / pointercancel / lostpointercapture / visibilitychange 监听。
import React from 'react'
import { CANVAS_DRAGGING_OWNER, beginCanvasDragging } from '../generationCanvas/components/canvasDraggingFlag'
import { useWorkbenchStore } from '../workbenchStore'
import { followEdges } from './timelineEdgeScroll'
import { refusedWhileLookingBack } from './timelineCommit'

type PointerSessionEndReason = 'release' | 'interrupted' | 'escape' | 'dispose'

export type PointerSessionInput = {
  /** 触发手势的 pointerdown（React 合成事件或原生事件都行）。 */
  event: { pointerId: number; clientX: number; clientY: number; currentTarget: EventTarget | null }
  /** travelled = 从按下到现在走了多远，时间轴自己滚过去的那一截也算。 */
  onMove?: (event: PointerEvent, travelled: { x: number; y: number }) => void
  /** 只有松手会走到这里。 */
  onCommit?: (event: PointerEvent) => void
  /** 除松手外的所有终止：状态必须回到按下之前。 */
  onCancel?: (reason: Exclude<PointerSessionEndReason, 'release'>) => void
  /** 两条路径之后各调一次；用来清 React 状态与监听外的临时量。 */
  onEnd?: () => void
}

export type PointerSession = {
  readonly active: boolean
  /** 外部主动收尾（例如宿主节点被删）。等同于被打断。 */
  cancel: (reason?: Exclude<PointerSessionEndReason, 'release'>) => void
}

// 有几条手势正按着：面板据此在拖动中冻结自动适配缩放（比例一变，同样的鼠标位移就折成不同帧数、
// 片段也在鼠标底下挪走）。松手 / 被打断后再适配一次。
let activeSessionCount = 0
const activeListeners = new Set<() => void>()
function bumpActiveSessions(delta: 1 | -1): void {
  activeSessionCount += delta
  activeListeners.forEach((listener) => listener())
}
function subscribeActiveSessions(listener: () => void): () => void {
  activeListeners.add(listener)
  return () => { activeListeners.delete(listener) }
}
export function isTimelineGestureActive(): boolean {
  return activeSessionCount > 0
}
export function useTimelineGestureActive(): boolean {
  return React.useSyncExternalStore(subscribeActiveSessions, isTimelineGestureActive, () => false)
}

export function beginPointerSession(input: PointerSessionInput): PointerSession {
  const { pointerId } = input.event
  const target = input.event.currentTarget instanceof Element ? input.event.currentTarget : null
  let finished = false
  bumpActiveSessions(1)

  try { target?.setPointerCapture(pointerId) } catch { /* 元素已离开文档：没有 capture 也能靠 window 监听收尾 */ }

  // 没有触发元素也要装上打断监听（租约只在有 origin 时才监听 window）：挂到 body 上。
  const lease = beginCanvasDragging(target ?? document.body, CANVAS_DRAGGING_OWNER.timelineGesture, {
    pointerId,
    active: false,
    onCancel: () => finish('interrupted', null),
  })

  let lastMove: PointerEvent | null = null
  // 按在时间轴的轨道区里才跟着边滚；别处用这份生命周期的手势（画布上的剪辑卡、属性栏的滑杆）没有它。
  const edges = followEdges(target?.closest<HTMLElement>('.workbench-timeline__tracks') ?? null, input.event, () => { if (lastMove) send(lastMove) })
  const send = (event: PointerEvent) => {
    if (finished) return
    lastMove = event
    edges.move(event)
    input.onMove?.(event, edges.travelled())
  }
  const handleMove = (event: PointerEvent) => {
    if (event.pointerId !== pointerId || finished) return
    if (!workspaceInputSurfaceIsActive(target)) { finish('interrupted', null); return }
    send(event)
  }
  const handleUp = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return
    finish(workspaceInputSurfaceIsActive(target) ? 'release' : 'interrupted', event)
  }
  // ⌘ / Ctrl / ⌥ 按下松开不产生指针事件：用最后一次的位置重放一遍，拖到一半也立刻生效。
  const handleModifier = (event: KeyboardEvent) => {
    if (!['Meta', 'Control', 'Alt'].includes(event.key) || !lastMove) return
    const { clientX, clientY } = lastMove
    const { metaKey, ctrlKey, shiftKey, altKey } = event
    send({ pointerId, clientX, clientY, metaKey, ctrlKey, shiftKey, altKey, preventDefault: () => {} } as PointerEvent)
  }
  const handleKeyDown = (event: KeyboardEvent) => {
    handleModifier(event)
    if (!workspaceInputSurfaceIsActive(target) || event.key !== 'Escape') return
    event.preventDefault()
    finish('escape', null)
  }

  function finish(reason: PointerSessionEndReason, upEvent: PointerEvent | null): void {
    if (finished) return
    finished = true
    edges.stop()
    bumpActiveSessions(-1)
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', handleUp)
    window.removeEventListener('keydown', handleKeyDown, true)
    window.removeEventListener('keyup', handleModifier, true)
    lease.release()
    try { if (target?.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId) } catch { /* 已丢失 */ }
    try {
      if (reason === 'release' && upEvent) input.onCommit?.(upEvent)
      else if (reason !== 'release') input.onCancel?.(reason)
    } finally {
      input.onEnd?.()
    }
  }

  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', handleUp)
  window.addEventListener('keydown', handleKeyDown, true)
  window.addEventListener('keyup', handleModifier, true)

  return {
    get active() { return !finished },
    cancel: (reason = 'interrupted') => finish(reason, null),
  }
}

/**
 * 组件持有手势的方式：开始时登记，卸载时（片段被删、面板关闭）把没结束的手势按「被打断」收掉。
 * 同一个组件同一时刻只会有一个活动手势，新手势开始会先收掉旧的。
 */
export function usePointerSession(): (input: PointerSessionInput) => PointerSession {
  const activeRef = React.useRef<PointerSession | null>(null)
  React.useEffect(() => () => {
    activeRef.current?.cancel('dispose')
    activeRef.current = null
  }, [])
  return React.useCallback((input) => {
    activeRef.current?.cancel('interrupted')
    const session = beginPointerSession(input)
    activeRef.current = session
    return session
  }, [])
}

type TimelineEditSessionInput = {
  event: { pointerId: number; clientX: number; clientY: number; currentTarget: EventTarget | null }
  /** 每次移动都从按下之前的时间轴重算，所以这里传总位移对应的结果，不传增量。滑块自己有 onChange，不用传。 */
  onMove?: PointerSessionInput['onMove']
  /** 按下那一刻就算开始：滑块点一下轨道，值当场就跳了。 */
  fromPress?: boolean
  /** 挪多少像素以内还算点击。 */
  clickSlop?: number
  /** 松了手，已经落成一步撤销之后。 */
  onRelease?: () => void
  onCancel?: () => void
  onEnd?: () => void
}

/**
 * 拖动改时间轴内容的手势全走这里：真动了才记下按下之前的时间轴，松手落成一步撤销并落盘一次；
 * 拖回原位、被打断都等于没拖过。
 */
export function useTimelineEditSession(): (input: TimelineEditSessionInput) => void {
  const startSession = usePointerSession()
  return React.useCallback(({ event, onMove, fromPress = false, clickSlop = 0, onRelease, onCancel, onEnd }) => {
    const store = useWorkbenchStore.getState
    const { clientX: startX, clientY: startY } = event
    let token: symbol | undefined
    startSession({
      event,
      onMove: (move, travelled) => {
        if (!token && clickSlop && Math.max(Math.abs(move.clientX - startX), Math.abs(move.clientY - startY)) <= clickSlop) return
        // 在看留过的那一版：拖不动，顶上那句话说为什么；只点一下照常挪播放头。
        if (refusedWhileLookingBack(store())) return
        token ??= store().captureTimelineUndo()
        onMove?.(move, travelled)
      },
      onCommit: () => {
        if (token) store().commitTimelineGesture(token)
        onRelease?.()
      },
      onCancel: () => {
        if (token) store().cancelTimelineGesture(token)
        onCancel?.()
      },
      onEnd: () => {
        store().timelineHistory.finishGesture(token)
        onEnd?.()
      },
    })
    if (fromPress && !refusedWhileLookingBack(store())) token = store().captureTimelineUndo()
  }, [startSession])
}

/** 改时间轴内容的滑杆：按住拖一次算一步撤销。把返回的几样原样交给滑杆。 */
export function useTimelineSlider(onChange: (value: number) => void): Readonly<{
  onPointerDown: (event: React.PointerEvent) => void
  onChange: (value: number) => void
  onChangeEnd: () => void
}> {
  const startEditSession = useTimelineEditSession()
  // 滑杆的数晚一帧才到。松手那一刻已经记好撤销，拖过之后再来的那一下就不收，不然会多出一步；按了 Esc 则一直不收到松手为止。
  const press = React.useRef<'idle' | 'pressed' | 'moved' | 'closed'>('idle')
  return {
    onPointerDown: (event) => {
      press.current = 'pressed'
      startEditSession({
        event,
        fromPress: true,
        onCancel: () => { press.current = 'closed' },
        onEnd: () => { press.current = press.current === 'pressed' ? 'idle' : 'closed' },
      })
    },
    onChange: (value) => {
      if (press.current === 'closed') return
      if (press.current === 'pressed') press.current = 'moved'
      onChange(value)
    },
    onChangeEnd: () => { requestAnimationFrame(() => { if (press.current === 'closed') press.current = 'idle' }) },
  }
}
