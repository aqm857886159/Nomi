import React from 'react'
import type { StageDockRect } from './selectionToolbarPlacement'
import {
  BOTTOM_DOCK_SELECTOR,
  collectBottomDockRects,
  resolveBottomDockScope,
} from '../../generation/workspaceBottomDocks'

function sameRects(a: readonly StageDockRect[], b: readonly StageDockRect[]): boolean {
  if (a.length !== b.length) return false
  return a.every((rect, index) => {
    const next = b[index]
    return (
      Math.abs(rect.left - next.left) < 1 &&
      Math.abs(rect.top - next.top) < 1 &&
      Math.abs(rect.right - next.right) < 1 &&
      Math.abs(rect.bottom - next.bottom) < 1
    )
  })
}


/**
 * 量出底部停靠区此刻在 stage 坐标系里占了哪几块。
 *
 * **现量、不写常数**：这排东西的高度由 CSS 决定（胶囊的字号、缩略图开没开、批量条有没有出现），
 * 抄一份数字进 TS 就是「尺寸双真相源」——本仓 `w2-heavy-path/zero-debt` 专门有一条门岗在拦这种写法。
 *
 * 什么时候重量：**停靠区的几何只会因为外壳布局变而变**，所以只订两件事——
 *  · `ResizeObserver`：舞台/画布容器变大小（拉窗口、Agent 面板宽度、时间轴展开收起都会走这里）；
 *  · `MutationObserver({ childList })`：停靠区自己挂上来或摘下去。
 *    只订**直接子节点**是关键：这四块全都是画布容器或 stage 的直接孩子，
 *    而 React Flow 的节点虚拟化在更深的 `.react-flow` 里翻腾，碰不到这两份名单——
 *    否则平移画布时每一帧都要重量一次。
 *
 * `active` 是省电闸：只有选择浮条真的在这一屏时才订阅、才量。
 */
export function useCanvasBottomDockRects(
  hostRef: React.RefObject<HTMLElement | null>,
  active: boolean,
): readonly StageDockRect[] {
  const [layoutRevision, setLayoutRevision] = React.useState(0)
  const [rects, setRects] = React.useState<readonly StageDockRect[]>([])

  React.useEffect(() => {
    const host = hostRef.current
    if (!active || !host) return undefined
    if (typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') return undefined
    const scope = resolveBottomDockScope(host)
    let frame = 0
    let scheduled = false
    const watchedDocks = new Set<Element>()
    const watchedContainers = new Set<Element>()
    const request = () => {
      if (scheduled) return
      scheduled = true
      frame = window.requestAnimationFrame(() => {
        scheduled = false
        frame = 0
        sync()
        setLayoutRevision((revision) => revision + 1)
      })
      if (!scheduled) frame = 0
    }
    const resize = new ResizeObserver(request)
    resize.observe(scope)
    resize.observe(host)
    const mutation = new MutationObserver(() => {
      sync()
      request()
    })
    const sync = () => {
      const currentDocks = new Set(Array.from(scope.querySelectorAll(BOTTOM_DOCK_SELECTOR)))
      for (const dock of watchedDocks) {
        if (!currentDocks.has(dock)) {
          resize.unobserve?.(dock)
          watchedDocks.delete(dock)
        }
      }
      for (const dock of currentDocks) {
        if (!watchedDocks.has(dock)) {
          resize.observe(dock)
          watchedDocks.add(dock)
        }
      }
      for (const container of Array.from(scope.querySelectorAll('[data-generation-corner-column], [data-canvas-bottom-row]'))) {
        if (!watchedContainers.has(container)) {
          mutation.observe(container, { childList: true })
          watchedContainers.add(container)
        }
      }
    }
    mutation.observe(scope, { childList: true })
    if (scope !== host) mutation.observe(host, { childList: true })
    sync()
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      resize.disconnect()
      mutation.disconnect()
    }
  }, [active, hostRef])

  React.useLayoutEffect(() => {
    const host = hostRef.current
    if (!active || !host) {
      setRects((previous) => (previous.length ? [] : previous))
      return
    }
    const stage = host.getBoundingClientRect()
    if (!(stage.width > 0 && stage.height > 0)) return
    const next: StageDockRect[] = collectBottomDockRects(host, stage)
    setRects((previous) => (sameRects(previous, next) ? previous : next))
  }, [active, hostRef, layoutRevision])

  return rects
}
