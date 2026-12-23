// 官网活演示的「轨迹」：一只演示光标按拍子去点**真实的**生产控件（不是动画假装点了）。
// 访客自己一碰（真指针 / 键盘 / 滚轮）就交还控制权；暂停、重播、减弱动效都在这里收口。
import { logRendererError } from '../../desktop/rendererLog'
import { create } from 'zustand'
import { declareStoreLifetime } from '../../workbench/project/storeLifetime'

export type DemoBeat = {
  /** 每一拍要点的控件；找不到就大声报错——界面改了而轨迹没跟上，不许悄悄跳过。 */
  target: () => Element | null
  caption: string
  /** 点完后停多久（毫秒），让人看清结果。 */
  hold: number
  /** 只把光标移过去，不点。 */
  hoverOnly?: boolean
  /** 点在目标的哪一点（默认正中）。例如「点画布空白处」点在画布左上角。 */
  point?: (el: Element) => { x: number; y: number }
  /** 点完之后核对结果；返回非空就是这一拍没做成（例如选中的不是目标镜头），整条轨迹停下报错。 */
  verify?: () => string | null
}

/** 演示层自己的遮罩（访客动手前挡住滚轮 / 触摸的那层）带这个标记：轨迹找落点时跳过它。 */
export const DEMO_SHIELD_ATTR = 'data-demo-shield'

type TrackStatus = 'idle' | 'playing' | 'paused' | 'handed-over' | 'done'

type TrackState = {
  status: TrackStatus
  caption: string | null
  cursor: { x: number; y: number; visible: boolean; pressing: boolean }
  error: string | null
  /** 放过至少一次：没放过的演示按钮叫「自动演示」，放过的叫「重播」。 */
  played: boolean
}

export const useDemoTrack = create<TrackState>(() => ({
  status: 'idle',
  caption: null,
  cursor: { x: 0, y: 0, visible: false, pressing: false },
  error: null,
  played: false,
}))

// 演示页就是一个窗口、一个固定的示例项目：轨迹状态活到页面关掉，没有「换项目」这回事。
declareStoreLifetime({
  store: 'useDemoTrack',
  fields: { status: 'window', caption: 'window', cursor: 'window', error: 'window', played: 'window' },
})

let runId = 0
let resumeWaiter: (() => void) | null = null
const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

async function gate(id: number): Promise<boolean> {
  while (useDemoTrack.getState().status === 'paused') {
    await new Promise<void>((resolve) => { resumeWaiter = resolve })
  }
  return id === runId && useDemoTrack.getState().status === 'playing'
}

async function waitMs(id: number, ms: number): Promise<boolean> {
  const step = 100
  for (let elapsed = 0; elapsed < ms; elapsed += step) {
    if (!(await gate(id))) return false
    await sleep(step)
  }
  return gate(id)
}

function center(el: Element): { x: number; y: number } {
  const box = el.getBoundingClientRect()
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
}

async function glide(id: number, to: { x: number; y: number }): Promise<boolean> {
  const from = useDemoTrack.getState().cursor
  const distance = Math.hypot(to.x - from.x, to.y - from.y)
  const duration = Math.min(1100, Math.max(450, distance * 1.1))
  const started = performance.now()
  for (;;) {
    if (!(await gate(id))) return false
    const t = Math.min(1, (performance.now() - started) / duration)
    const eased = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
    useDemoTrack.setState({ cursor: { x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased, visible: true, pressing: false } })
    if (t >= 1) return true
    await sleep(16)
  }
}

/** 那一点上除演示遮罩外最上面的元素——真人点下去会接住事件的那个。 */
export function hitAt(point: { x: number; y: number }): Element | null {
  return document.elementsFromPoint(point.x, point.y).find((el) => !el.closest(`[${DEMO_SHIELD_ATTR}]`)) ?? null
}

/** 在光标所在点派发一次完整的按下—抬起—点击，和真人点击走同一个处理函数。 */
export function pressAt(hit: Element, point: { x: number; y: number }): void {
  const init = { view: window, bubbles: true, cancelable: true, composed: true, clientX: point.x, clientY: point.y, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }
  hit.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }))
  hit.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }))
  hit.dispatchEvent(new PointerEvent('pointerup', init))
  hit.dispatchEvent(new MouseEvent('mouseup', init))
  hit.dispatchEvent(new MouseEvent('click', init))
}

function fail(message: string): void {
  logRendererError('site-demo.track-failed', undefined, { message })
  useDemoTrack.setState({ status: 'done', error: message, caption: null, cursor: { ...useDemoTrack.getState().cursor, visible: false } })
}

export async function playTrack(beats: readonly DemoBeat[], outro: string): Promise<void> {
  const id = ++runId
  useDemoTrack.setState({ status: 'playing', error: null, caption: null, played: true })
  await sleep(600)
  for (const beat of beats) {
    if (!(await gate(id))) return
    const el = beat.target()
    if (!el) return fail(`demo track: target missing for「${beat.caption}」`)
    useDemoTrack.setState({ caption: beat.caption })
    const point = beat.point ? beat.point(el) : center(el)
    if (!(await glide(id, point))) return
    if (!beat.hoverOnly) {
      useDemoTrack.setState({ cursor: { ...point, visible: true, pressing: true } })
      await sleep(140)
      if (!(await gate(id))) return
      // 目标被别的东西盖住（例如展开的提示词面板压在镜头上）时，真人也点不到它：报错，不许点到别处还算过。
      const hit = hitAt(point)
      if (!hit || !el.contains(hit)) return fail(`demo track: target covered for「${beat.caption}」 (hit ${hit?.tagName ?? 'nothing'})`)
      pressAt(hit, point)
      useDemoTrack.setState({ cursor: { ...point, visible: true, pressing: false } })
    }
    if (beat.verify) {
      if (!(await waitMs(id, 350))) return
      const problem = beat.verify()
      if (problem) return fail(`demo track: 「${beat.caption}」 did not take effect: ${problem}`)
    }
    if (!(await waitMs(id, beat.hold))) return
  }
  useDemoTrack.setState({ status: 'done', caption: outro, cursor: { ...useDemoTrack.getState().cursor, visible: false } })
}

/** 谁按的暂停：访客自己按的，滚回视口时不替他继续；只有「滚出视口」造成的暂停才自动续上。 */
type PauseReason = 'visitor' | 'offscreen'
let pausedBy: PauseReason | null = null

export function pauseTrack(reason: PauseReason = 'visitor'): void {
  if (useDemoTrack.getState().status !== 'playing') return
  pausedBy = reason
  useDemoTrack.setState({ status: 'paused' })
}

export function resumeTrack(reason: PauseReason = 'visitor'): void {
  if (useDemoTrack.getState().status !== 'paused') return
  if (reason === 'offscreen' && pausedBy !== 'offscreen') return
  pausedBy = null
  useDemoTrack.setState({ status: 'playing' })
  resumeWaiter?.()
  resumeWaiter = null
}

/** 访客自己动手：停轨迹、收光标、撤掉遮罩，画布完全交给他。 */
export function handOver(outro: string): void {
  const { status } = useDemoTrack.getState()
  if (status === 'handed-over') return
  const wasRunning = status === 'playing' || status === 'paused'
  runId += 1
  resumeWaiter?.()
  resumeWaiter = null
  useDemoTrack.setState({ status: 'handed-over', caption: wasRunning ? outro : null, cursor: { ...useDemoTrack.getState().cursor, visible: false, pressing: false } })
}
