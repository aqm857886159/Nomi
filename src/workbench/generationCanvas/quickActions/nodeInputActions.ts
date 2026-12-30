import type { AssetRef } from '../../assets/assetTypes'
import { pushUndoSnapshot } from '../events/canvasPatchHistory'
import { withCanvasGestureContext } from '../events/canvasGestureContext'
import type { GenerationCanvasEdgeMode, GenerationNodeKind } from '../model/generationCanvasTypes'
import { resolveCanvasReferenceConnection, resolveMentionReference } from '../model/canvasReferenceConnection'
import { completeNodeConnection } from '../nodes/completeNodeConnection'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { enterCanvasPickMode } from '../store/canvasPickMode'
import { addAssetLibraryNode, importLocalFilesToGenerationCanvas } from '../components/canvasStageDrop'
import { resolveRingMenuPlacement } from './connectionMenuModel'

/**
 * 「给一张卡接东西」的几种动作——两侧拉环菜单、空节点「试试」、点选模式、素材选择器共用这一处，
 * 每个动作都是**一步撤销**（runAsSingleUndoStep），都只搭结构：建空节点 / 连线 / 切生成方式，不生成、不花钱。
 * 连线一律经画布 store 的 connectToNode → resolveCanvasReferenceConnection → validateReferenceEdge 这一道总闸。
 */

const store = () => useGenerationCanvasStore.getState()

/**
 * 一次用户动作 = 一个 Cmd+Z 步（建节点 + 连线 + 切生成方式这类多步动作）：动作开头打一个撤销点，
 * 动作里途经的 store action 自己的撤销点全部压住——和 agent 提议事务、结果拖出成卡（canvasResultDrag）同一个做法，
 * 只用撤销日志现成的两个出口，不改日志本身。fn 只许同步。
 */
export function runAsSingleUndoStep<T>(txnId: string, fn: () => T): T {
  pushUndoSnapshot()
  return withCanvasGestureContext({ source: 'user', txnId, suppressUndoBarriers: true }, fn)
}

let txnSeq = 0
const txn = (label: string) => `${label}-${Date.now()}-${(txnSeq += 1)}`

export type ConnectedNodeRequest = {
  /** 菜单是从哪张卡（或哪个编组）的哪一侧出的。 */
  anchorNodeId: string
  side: 'left' | 'right'
  sourceKind: 'node' | 'group'
  kind: GenerationNodeKind
  /** 新卡落点：拖线松手的那一点（exactPosition）；点「+」出的菜单没有松手点，给卡旁边的期望落点、由 addNode 避让。 */
  position: { x: number; y: number }
  exactPosition: boolean
  categoryId?: string
}

/**
 * 拉环菜单选一项：新建这一类空节点并接上——右「+」新节点在下游，左「+」新节点在上游（本卡收它当输入）。
 * 选中新节点（同「用这个节点生成」）。接不上时由 completeNodeConnection 给人话反馈。返回新节点 id。
 */
export function createConnectedNode(request: ConnectedNodeRequest): string | null {
  return runAsSingleUndoStep(txn('connected-node'), () => {
    const anchor = store().nodes.find((node) => node.id === request.anchorNodeId)
    // 点「+」出的菜单没有松手点：按选中的这一类的尺寸，落在卡那一侧旁边（避让交给 addNode）。
    const position = !request.exactPosition && anchor && request.sourceKind === 'node'
      ? resolveRingMenuPlacement(anchor, request.side, request.kind)
      : request.position
    const created = store().addNode({
      kind: request.kind,
      position,
      categoryId: request.categoryId ?? anchor?.categoryId,
      exactPosition: request.exactPosition,
      select: true,
    })
    if (request.sourceKind === 'group') store().startGroupConnection(request.anchorNodeId, request.side)
    else store().startConnection(request.anchorNodeId, request.side)
    completeNodeConnection(created.id)
    return created.id
  })
}

/**
 * 在一张卡旁边建空的上游节点、按给定边语义接进来（配方用：首帧 / 首尾帧 / 参考图）。`modes[i]` 缺省 = 按目标当前生成方式挑。
 * 不另开撤销步（调用方在自己的 runAsSingleUndoStep 里）。返回新节点 id。
 */
export function addUpstreamNodes(targetId: string, kind: GenerationNodeKind, modes: readonly (GenerationCanvasEdgeMode | undefined)[]): string[] {
  const target = store().nodes.find((node) => node.id === targetId)
  if (!target) return []
  const base = resolveRingMenuPlacement(target, 'left', kind)
  return modes.map((mode, index) => {
    const created = store().addNode({ kind, position: { x: base.x, y: base.y + index * 260 }, categoryId: target.categoryId, select: false })
    store().startConnection(targetId, 'left')
    store().connectToNode(created.id, mode ? { mode } : undefined)
    return created.id
  })
}

/** 已有的一张卡接进目标（点选模式点中 / 素材卡建好之后）：过同一道总闸，一步撤销。 */
function connectExistingInput(sourceId: string, targetId: string): void {
  runAsSingleUndoStep(txn('connect-input'), () => {
    store().startConnection(targetId, 'left')
    completeNodeConnection(sourceId)
  })
}

/** 把画布上那几张图接成这几张卡的参考（规则同 @ 一张图：只落参考格，不动首尾帧），一步撤销。放满了就到此为止，不挤掉已经放好的。 */
export function addPictureReferences(targetIds: readonly string[], sourceIds: readonly string[]): void {
  runAsSingleUndoStep(txn('picture-references'), () => {
    for (const targetId of targetIds) {
      for (const sourceId of sourceIds) {
        const { nodes, edges, connectNodes } = store()
        const target = nodes.find((node) => node.id === targetId)
        const plan = target && resolveMentionReference(target, nodes, edges, 'image')
        if (!plan?.ok) break
        connectNodes(sourceId, targetId, plan.edgeMode)
      }
    }
  })
}

/** 这张卡能不能作为输入接进目标：和真正连线走同一个判据（含参考槽容量）。 */
function canConnectInput(sourceId: string, targetId: string): boolean {
  if (sourceId === targetId) return false
  const { nodes, edges } = store()
  const source = nodes.find((node) => node.id === sourceId)
  const target = nodes.find((node) => node.id === targetId)
  if (!source || !target) return false
  if (edges.some((edge) => edge.source === sourceId && edge.target === targetId)) return false
  return resolveCanvasReferenceConnection(source, target, nodes, edges).ok
}

/** 「在画布上点选」一张卡接进这张卡（左「+」菜单、剪辑空态）。点中即连，Esc / 点空白什么都不建。 */
export function pickCanvasInputFor(targetId: string): () => void {
  return enterCanvasPickMode({
    eligible: (nodeId) => canConnectInput(nodeId, targetId),
    onPick: (nodeId) => connectExistingInput(nodeId, targetId),
  })
}

/** 「从素材库添加…」选中一项：在卡左边建一张素材卡（同素材库拖到画布那条建卡路径）并接进来，一步撤销。 */
export function addAssetInput(targetId: string, asset: AssetRef): string | null {
  return runAsSingleUndoStep(txn('asset-input'), () => {
    const target = store().nodes.find((node) => node.id === targetId)
    if (!target) return null
    const created = addAssetLibraryNode(asset, resolveRingMenuPlacement(target, 'left', 'asset'), target.categoryId)
    store().startConnection(targetId, 'left')
    completeNodeConnection(created)
    return created
  })
}

/**
 * 上传完成后把新建的素材卡接进来：**不另起撤销点**（只压住连线自己的撤销屏障、不再 pushUndoSnapshot），
 * 并进导入那一步——Ctrl+Z 一次撤干净「导入 + 连线」。
 */
function connectUploadedInputs(createdIds: readonly string[], targetId: string, undoTxn: string = txn('upload-input')): void {
  withCanvasGestureContext({ source: 'user', txnId: undoTxn, suppressUndoBarriers: true }, () => {
    for (const nodeId of createdIds) {
      store().startConnection(targetId, 'left')
      completeNodeConnection(nodeId)
    }
  })
}

/**
 * 素材选择器里上传当这张卡的输入（左环「给它加输入」、生成框参考行「+」）：走画布现有的本地文件导入（复制进项目 + 建素材卡），
 * 完成就把新卡接进来。
 * - `shouldConnect()` 只许反映**用户**显式取消：上传途中用户把选择器关掉了 → 已导入的留成素材卡、不连线、不还选中
 *   （2026-10-08 设计卡 ★5 中途表）。承载入口的界面卸载不是取消：导入建卡会把选中切到新卡，随选中挂载的生成框因此卸载，
 *   那是这次动作自己造成的（2026-10-27 回归：拿「生成框还挂着」当信号，从生成框上传就从来接不上）。
 * - 选中：导入建卡顺手把它切到了新卡。接上后选中还停在这次建的卡上 = 途中没人动过 → 还回上传前的选中（生成框回到这张卡，
 *   直接看得到新参考），和「从素材库选」不离开目标卡是同一个终态。用户途中自己点了别处就不动。选中是会话层，不进撤销。
 */
export async function addUploadedInput(targetId: string, file: File, options: { shouldConnect: () => boolean }): Promise<void> {
  const target = store().nodes.find((node) => node.id === targetId)
  if (!target) return
  const selectionBefore = [...store().selectedNodeIds]
  // 上传 + 接线是**一个撤销点**：导入自己的每一笔写（建卡 / 进度 / 落盘结果）都在 undoTxn 里压住撤销屏障，接线也进同一个事务，Ctrl+Z 一次撤干净。
  const undoTxn = txn('upload-input')
  const created = await importLocalFilesToGenerationCanvas([file], { basePosition: resolveRingMenuPlacement(target, 'left', 'asset'), categoryId: target.categoryId, undoTxn })
  if (!created.length || !options.shouldConnect()) return
  // 目标卡途中被删：没有可接的，选中也不还给一张不存在的卡。
  if (!store().nodes.some((node) => node.id === targetId)) return
  connectUploadedInputs(created, targetId, undoTxn)
  const { selectedNodeIds } = store()
  if (selectedNodeIds.length > 0 && selectedNodeIds.every((id) => created.includes(id))) store().selectNodes(selectionBefore)
}
