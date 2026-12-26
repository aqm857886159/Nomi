// 画布持久化/分类的纯守卫与小工具。从 generationCanvasStore.ts 抽出。
import type { CategoryId } from '../model/generationCanvasTypes'
import type { CanvasScopeStamp } from '../../../../electron/shared/canvas/canvasNodeScopeSnapshot'

export type CanvasMutationOptions = {
  history?: boolean
  /**
   * `storyboard-projection`：分镜表投影到画布，不算创作者改了镜头。
   * `runtime`：程序补的事实（网页图存成了本机文件）：照样存盘、进日志，但不占撤销、也不算创作者改的。
   */
  origin?: 'storyboard-projection' | 'runtime'
} & (
  // 存盘的一定进日志：断开重开时项目文件要靠日志补齐，「存了盘、不记日志」会被重放盖掉，所以类型上写不出来。
  | { persist?: boolean; emit?: true }
  // 只在屏幕上：拖动中的位置、存好之前先闪一下的图。落定的那一笔另写。
  | { persist: false; emit: false }
)

export function shouldPersistCanvasMutation(options?: CanvasMutationOptions): boolean {
  return options?.persist !== false
}

export function shouldEmitCanvasMutation(options?: CanvasMutationOptions): boolean {
  return options?.emit !== false
}

// 注意：这是 store 本地语义的 isCategoryId（自定义分类启用后不再限内置 5 个），
// 与 project/projectCategoryMigration.ts 的白名单版本不同，不可互换。
export function isCategoryId(value: unknown): value is CategoryId {
  return typeof value === 'string' && value.trim().length > 0
}

// Project hydration can reset persistRevision. Keep the renderer clock outside the document.
const CANVAS_SCOPE_EPOCH = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
let canvasScopeSeq = 0

export function readCanvasScopeStamp(): CanvasScopeStamp {
  return { epoch: CANVAS_SCOPE_EPOCH, seq: canvasScopeSeq }
}

export function bumpPersistRevision(state: { persistRevision: number }): void {
  state.persistRevision += 1
  canvasScopeSeq += 1
}

/** 摘除会话态（版本叠展态等），用于项目存盘、快照装载归一化、事件尾巴恢复与工作流模板保存/实例化，防止重开或模板粘贴后残留展开态。 */
export function stripEphemeralNodeViewState<T extends { resultStackOpen?: unknown; resultStackSide?: unknown }>(node: T): T {
  if (node.resultStackOpen === undefined && node.resultStackSide === undefined) return node
  const { resultStackOpen: _open, resultStackSide: _side, ...persisted } = node
  return persisted as T
}

export function stripEphemeralTemplateViewState<
  T extends { nodes: readonly { node: { resultStackOpen?: unknown; resultStackSide?: unknown } }[] },
>(template: T): T {
  let changed = false
  const nodes = template.nodes.map((entry) => {
    const cleaned = stripEphemeralNodeViewState(entry.node)
    if (cleaned === entry.node) return entry
    changed = true
    return { ...entry, node: cleaned }
  })
  return changed ? { ...template, nodes } : template
}
