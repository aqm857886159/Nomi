import { useLayoutEffect } from 'react'
import { create } from 'zustand'
import { declareStoreLifetime } from '../project/storeLifetime'

/**
 * 任务中心浮层此刻在视口里的真实矩形（UxU1AgentTopbar 板 task-center.compact-non-overlap）。
 * 右侧 Agent 停靠栏（AssistantPane）与紧凑小窗（AgentFloat）读它并自动向下让出 8px 净空，
 * 在几何源头保证任务中心与 Agent 永不发生遮挡或重叠（surface-collision === 0）。
 */
export type TaskCenterOverlayRect = Readonly<{
  top: number
  bottom: number
  left: number
  right: number
}>

type TaskCenterOverlayState = {
  rect: TaskCenterOverlayRect | null
  openRequestSeq: number
}

export const useTaskCenterOverlayStore = create<TaskCenterOverlayState>(() => ({
  rect: null,
  openRequestSeq: 0,
}))

declareStoreLifetime({
  store: 'useTaskCenterOverlayStore',
  fields: { rect: 'window', openRequestSeq: 'window' },
})

export function setTaskCenterOverlayRect(next: TaskCenterOverlayRect | null): void {
  const prev = useTaskCenterOverlayStore.getState().rect
  if (prev === next) return
  if (
    prev &&
    next &&
    prev.top === next.top &&
    prev.bottom === next.bottom &&
    prev.left === next.left &&
    prev.right === next.right
  ) {
    return
  }
  useTaskCenterOverlayStore.setState({ rect: next })
}

export function useTaskCenterOverlayRect(panelNode: HTMLElement | null): void {
  useLayoutEffect(() => {
    if (!panelNode) {
      setTaskCenterOverlayRect(null)
      return undefined
    }
    const syncRect = () => {
      const box = panelNode.getBoundingClientRect()
      if (box.width <= 0 || box.height <= 0) {
        setTaskCenterOverlayRect(null)
        return
      }
      setTaskCenterOverlayRect({
        top: Math.round(box.top),
        bottom: Math.round(box.bottom),
        left: Math.round(box.left),
        right: Math.round(box.right),
      })
    }
    syncRect()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncRect) : null
    observer?.observe(panelNode)
    window.addEventListener('resize', syncRect)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', syncRect)
      setTaskCenterOverlayRect(null)
    }
  }, [panelNode])
}
