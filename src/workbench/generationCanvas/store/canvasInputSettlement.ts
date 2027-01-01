import type { GenerationCanvasState } from './canvasStoreTypes'

type InputsBeforeSettlement = Pick<GenerationCanvasState, 'nodes' | 'edges'>
type ProjectSettledInputs = (previous: InputsBeforeSettlement) => void

// 画布完成一次真实输入提交后才通知工作台。组合层登记处理方；两个状态仓的模块初始化顺序不影响登记。
let projector: ProjectSettledInputs | undefined

export function registerCanvasInputSettlement(project: ProjectSettledInputs): void {
  projector = project
}

export function notifyCanvasInputSettlement(previous: InputsBeforeSettlement): void {
  projector?.(previous)
}
