import React from 'react'
import { BOTTOM_DOCK_SELECTOR, resolveBottomDockScope } from '../../generation/workspaceBottomDocks'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { selectCanvasNodeById } from '../store/canvasNodeGenerationIndex'
import { COMPOSER_ROOT_SELECTOR } from '../reactFlow/canvasLayerOrder'
import { resolveNodeVisualSize, safeNodePosition } from '../nodes/nodeSizing'

// 选中卡片的样片行也含价格、操作和拒绝原因，生成框在屏外时仍要给它让位。
const EDITING_SURFACES = `${COMPOSER_ROOT_SELECTOR}, .generation-canvas-v2-node[data-selected="true"] [data-sample-row]`
const SHADOW_MARGIN = 24
type Rect = { left: number; top: number; right: number; bottom: number }

export type CanvasChromeOcclusionController = {
  beginPause: (token: string) => void
  endPause: (token: string) => void
  isPaused: () => boolean
  notifySettled: () => void
  notifyComposerChange: () => void
  subscribe: (listener: () => void) => () => void
}

/**
 * 协调器：用框架原生手势起止（onMoveStart/End、onNodeDragStart/Stop、缩放滑杆 pointerdown/up、动画起止）
 * 与 ComposerAnchor 挂载回调代替 stage 子树及 viewport style 变更监听，确保缩放/平移帧内零测量。
 */
export function createCanvasChromeOcclusionController(): CanvasChromeOcclusionController {
  const activePauses = new Set<string>()
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of listeners) listener()
  }
  return {
    beginPause(token: string) {
      activePauses.add(token)
    },
    endPause(token: string) {
      if (!activePauses.delete(token)) return
      if (activePauses.size === 0) emit()
    },
    isPaused() {
      return activePauses.size > 0
    },
    notifySettled() {
      if (activePauses.size === 0) emit()
    },
    notifyComposerChange() {
      if (activePauses.size === 0) emit()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const CanvasChromeOcclusionContext = React.createContext<CanvasChromeOcclusionController | null>(null)

export function CanvasChromeOcclusionScope({ children }: { children: React.ReactNode }): React.JSX.Element {
  const controller = React.useMemo(() => createCanvasChromeOcclusionController(), [])
  return React.createElement(CanvasChromeOcclusionContext.Provider, { value: controller }, children)
}

export function useCanvasChromeOcclusionController(): CanvasChromeOcclusionController | null {
  return React.useContext(CanvasChromeOcclusionContext)
}

/**
 * 生成框锚点（ComposerAnchor）报位置：挂上、卸下、以及每次渲染提交后**真实矩形**和上次报的不同，才叫让位重量。
 * 按结果判、不列「哪些输入会挪位置」：出图变高、换比例、下方样片行……哪个引起的都一样抓到
 * （#2005 第 3 轮：出图只挪位置、大小不变，选中节点几何的 store 键先变、生成框 DOM 后挪，量早了一拍，停靠条盖住生成框）。
 * 手势期间（平移 / 缩放 / 拖节点 / 动画，控制器暂停）一次都不读：缩放每帧都重渲锚点那一层；松手由控制器自己补量。
 */
export function useComposerOcclusionReport(ref: React.RefObject<HTMLElement | null>): void {
  const controller = useCanvasChromeOcclusionController()
  const reported = React.useRef<string | null>(null)
  React.useLayoutEffect(() => {
    reported.current = null // 挂上（或换了控制器）：下面那条必报一次
    return () => controller?.notifyComposerChange()
  }, [controller])
  React.useLayoutEffect(() => reportComposerRect(controller, ref.current, reported))
}

/** 上面那个 hook 每次提交后做的事（纯函数，单测钉「变了才报、没变不报、暂停不读」）。 */
export function reportComposerRect(
  controller: Pick<CanvasChromeOcclusionController, 'isPaused' | 'notifyComposerChange'> | null,
  el: Pick<HTMLElement, 'getBoundingClientRect'> | null,
  reported: { current: string | null },
): void {
  if (!controller || !el || controller.isPaused()) return
  const r = el.getBoundingClientRect()
  const key = `${r.left},${r.top},${r.width},${r.height}`
  if (key === reported.current) return
  reported.current = key
  controller.notifyComposerChange()
}

/** 外框控件（含投影外扩范围）被一组生成框压住的部分（相对外框控件自己的左上角）。纯函数，便于单测。 */
export function occludedHoles(dock: Rect, composers: readonly Rect[], margin = SHADOW_MARGIN): Rect[] {
  const holes: Rect[] = []
  const outer = {
    left: dock.left - margin,
    top: dock.top - margin,
    right: dock.right + margin,
    bottom: dock.bottom + margin,
  }
  for (const c of composers) {
    const left = Math.max(outer.left, c.left)
    const top = Math.max(outer.top, c.top)
    const right = Math.min(outer.right, c.right)
    const bottom = Math.min(outer.bottom, c.bottom)
    if (right - left > 0.5 && bottom - top > 0.5) holes.push({ left: left - dock.left, top: top - dock.top, right: right - dock.left, bottom: bottom - dock.top })
  }
  return holes
}

/** 把洞转成 clip-path。外框比盒子大一圈，别把投影一起剪掉；洞用反向缠绕（nonzero 下挖空）。没有洞返回 undefined（不加任何裁剪）。 */
export function clipPathForHoles(width: number, height: number, holes: readonly Rect[]): string | undefined {
  if (holes.length === 0) return undefined
  const m = SHADOW_MARGIN
  const outer = `M${-m} ${-m}H${width + m}V${height + m}H${-m}Z`
  const cut = holes.map((h) => `M${h.left} ${h.top}V${h.bottom}H${h.right}V${h.top}Z`).join('')
  return `path(nonzero,"${outer}${cut}")`
}

/**
 * 「事件触发、合并到一帧」的调度器：schedule() 在同一帧里被叫多少次，下一帧只量一次；没人叫就一次都不量。
 * 纯逻辑（帧函数注入），单测用假帧钉住「静止时零开销」。
 */
export function createFrameCoalescer(measure: () => void, requestFrame: (cb: () => void) => number, cancelFrame: (id: number) => void, isPaused: () => boolean = () => false) {
  let pending = 0
  return {
    schedule() {
      // 暂停期间（画布拖动 / 缩放 / 视口移动中）不排帧；恢复时由结束事件再 schedule 一次。
      if (pending || isPaused()) return
      pending = requestFrame(() => {
        pending = 0
        if (isPaused()) return
        measure()
      })
    },
    dispose() {
      if (pending) cancelFrame(pending)
      pending = 0
    },
  }
}

/**
 * 加节点条 / 缩放簇不许盖在节点生成框上（用户 2026-10-10 验收规则）。
 * 层级做不到（见 canvasLayerOrder.ts 里 chromeDock 的说明），所以把外框控件被生成框压住的那一块用 clip-path 裁掉：
 * 视觉与命中都等同于「生成框在上」。
 * 只在「静止且可能变了」的节点/视口事件上量一次（合并到一帧）：选中变化、选中节点坐标/尺寸变化（键盘微调等）、
 * 生成框挂上/卸下或挪了位置（ComposerAnchor 每次提交后比真实矩形，见 useComposerOcclusionReport）、视口移动/缩放/拖动结束（onMoveEnd / onNodeDragStop / 滑杆松手）、生成框或外框控件自身变大小（去重 ResizeObserver）、窗口缩放。
 * 静止与平移/缩放手势期间零开销——不再挂 stage subtree / viewport style 监听器，也不在手势中读 getBoundingClientRect()。值没变不写 DOM。
 */
export function useCanvasChromeOcclusion(
  ref: React.RefObject<HTMLElement | null>,
  { withAgentCorner = false }: { withAgentCorner?: boolean } = {},
): void {
  const controller = useCanvasChromeOcclusionController()
  const selectionKey = useGenerationCanvasStore((state) => (state.selectedNodeIds.length === 1 ? state.selectedNodeIds[0]! : ''))
  const selectedGeometryKey = useGenerationCanvasStore((state) => {
    const selected = state.selectedNodeIds.length === 1 ? selectCanvasNodeById(state, state.selectedNodeIds[0]) : undefined
    if (!selected) return ''
    const size = resolveNodeVisualSize(selected)
    const position = safeNodePosition(selected)
    return `${selected.id}:${position.x},${position.y},${size.width},${size.height}`
  })

  const coalescerRef = React.useRef<ReturnType<typeof createFrameCoalescer> | null>(null)

  React.useEffect(() => {
    const el = ref.current
    const stage = el?.closest<HTMLElement>('[data-shortcut-surface="canvas"]')
    // 没有节点被选中就没有生成框，不用跑。
    if (!el || !stage || selectionKey === '') return undefined
    // 右下角与加节点条共用这一轮测量。只让纸人整块退让，保留它的位置，避免重新排版后反复出现。
    const corner = withAgentCorner
      ? resolveBottomDockScope(stage).querySelector<HTMLElement>('[data-generation-agent-corner-slot]')
      : null
    let applied: string | undefined
    const apply = (value: string | undefined) => {
      if (value === applied) return
      applied = value
      if (value === undefined) el.style.removeProperty('clip-path')
      else el.style.clipPath = value
    }
    const observedRoots = new Set<Element>()
    const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => coalescer.schedule()) : null
    const syncObservedRoots = (roots: readonly HTMLElement[]) => {
      if (!resizeObserver) return
      const currentSet = new Set<Element>(roots)
      for (const existing of observedRoots) {
        if (!currentSet.has(existing)) {
          resizeObserver.unobserve(existing)
          observedRoots.delete(existing)
        }
      }
      for (const root of roots) {
        if (!observedRoots.has(root)) {
          observedRoots.add(root)
          resizeObserver.observe(root)
        }
      }
    }
    const measure = () => {
      const roots = [...stage.querySelectorAll<HTMLElement>(EDITING_SURFACES)]
      const capsule = corner?.querySelector<HTMLElement>(BOTTOM_DOCK_SELECTOR)
      syncObservedRoots(capsule ? [...roots, capsule] : roots)
      const box = el.getBoundingClientRect()
      const composers: Rect[] = []
      let sampleCovered = false
      for (const node of roots) {
        if (getComputedStyle(node).visibility === 'hidden') continue
        const rect = node.getBoundingClientRect()
        composers.push(rect)
        // 样片行没有生成框的实色背景。局部裁剪会留下半个缩放钮，命中时让这一组整体退让。
        if (node.hasAttribute('data-sample-row') && occludedHoles(box, [rect], 0).length) sampleCovered = true
      }
      const dockVisibility = sampleCovered ? 'hidden' : ''
      if (el.style.visibility !== dockVisibility) el.style.visibility = dockVisibility
      // 阴影相遇不算遮挡。纸人是真按钮，不能只剪去图像而留下点击区域。
      const covered = capsule && occludedHoles(capsule.getBoundingClientRect(), composers, 0).length > 0
      const visibility = covered ? 'hidden' : ''
      if (corner && corner.style.visibility !== visibility) corner.style.visibility = visibility
      apply(clipPathForHoles(box.width, box.height, occludedHoles(box, composers)))
    }
    const coalescer = createFrameCoalescer(
      measure,
      requestAnimationFrame,
      cancelAnimationFrame,
      () => Boolean(controller?.isPaused()) || stage.getAttribute('data-dragging') === 'true',
    )
    coalescerRef.current = coalescer
    resizeObserver?.observe(el)
    if (corner) resizeObserver?.observe(corner)
    const unsubscribeController = controller?.subscribe(coalescer.schedule)
    window.addEventListener('resize', coalescer.schedule)
    coalescer.schedule()
    return () => {
      if (coalescerRef.current === coalescer) coalescerRef.current = null
      coalescer.dispose()
      unsubscribeController?.()
      resizeObserver?.disconnect()
      observedRoots.clear()
      window.removeEventListener('resize', coalescer.schedule)
      if (corner) corner.style.visibility = ''
      el.style.visibility = ''
      apply(undefined)
    }
  }, [controller, ref, selectionKey, withAgentCorner])

  React.useEffect(() => {
    if (selectedGeometryKey) coalescerRef.current?.schedule()
  }, [selectedGeometryKey])
}
