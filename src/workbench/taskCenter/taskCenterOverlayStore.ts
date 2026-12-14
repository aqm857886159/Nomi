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

export const taskCenterOverlayStoreLifetime = declareStoreLifetime({
  store: 'useTaskCenterOverlayStore',
  fields: { rect: 'window', openRequestSeq: 'window' },
})

export function requestTaskCenterOpen(): void {
  useTaskCenterOverlayStore.setState((state) => ({ openRequestSeq: state.openRequestSeq + 1 }))
}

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
