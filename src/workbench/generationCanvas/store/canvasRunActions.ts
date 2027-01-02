import type { GenerationNodeRunRecord } from '../model/generationCanvasTypes'
import { dismissedFailure, landedRecord, nodeProgressChangesRecovery, nodeRunOutcomePatch, projectNodeDisplay, type LandedNodeOutcome } from './nodeRunOutcome'
import { makeRoomForGrownResult, markResultLanded } from './makeRoomForGrownResult'
import { createRunId } from './canvasIds'
import { bumpPersistRevision } from './canvasGuards'
import { writtenRecord, type NodeWriteback } from './nodeWriteback'
import { resolveAspectUpdates } from './resolveInsertionPosition'
import { getRunDurationSeconds, mergeRunRecord } from './runRecordHelpers'
import { emitCanvasGesture } from '../events/canvasEventEmitter'
import type { CanvasRunActions, CanvasSliceCreator } from './canvasStoreTypes'

// S5-a3 run 域记账 = 终态收敛:setNodeProgress(每 1.5s 轮询 tick)不入日志(§4.3 瞬态;换了任务编号或状态的那一报除外),
// 终态 action 发后态整节点(canvas.node.run-updated)——内部时间戳逻辑再复杂,后态都构造性精确;
// 重放在终态收敛(重放到中途的日志不会出僵尸 running,这正是重启后想要的)。
// 生成结果 / 文本定稿落地时事件另带 `landed`(结局原样):撤销/重做靠它把落地重新叠回,不许撤掉(钱已花)。
export const createCanvasRunActions: CanvasSliceCreator<CanvasRunActions> = (set, get) => {
  const emitRunUpdated = (nodeId: string, landed?: LandedNodeOutcome) => {
    const node = get().nodes.find((candidate) => candidate.id === nodeId)
    if (node) emitCanvasGesture([{ type: 'canvas.node.run-updated', payload: { node, ...(landed ? { landed } : {}) } }], { source: 'runtime' })
  }
  // 后台写回：不开撤销步；记下它改了哪几项，撤销 / 重做和出图落地一样叠回。
  const writeBack = (nodeId: string, { patch: asked, screenOnly }: NodeWriteback) => {
    const before = get().nodes.find((candidate) => candidate.id === nodeId)
    if (!before) return
    const patch = asked.meta ? resolveAspectUpdates(get().nodes, [{ nodeId, patch: asked }])[0].patch : asked
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      Object.assign(node, patch)
      if (!screenOnly) bumpPersistRevision(state)
    })
    const after = get().nodes.find((candidate) => candidate.id === nodeId)
    if (after && !screenOnly) emitRunUpdated(nodeId, writtenRecord(before, after))
    if (patch.meta) makeRoomForGrownResult(set, get, before)
  }
  // 一次运行的结局（结果 / 定稿之外）都从这一个口进：按自己的运行记录号收账，显示从记录算（nodeRunOutcome）。
  const applyRunOutcome: CanvasRunActions['applyRunOutcome'] = (nodeId, outcome) => {
    if (outcome.kind === 'writeback') return writeBack(nodeId, outcome)
    let durable = false
    let landed: LandedNodeOutcome | undefined
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      const patch = nodeRunOutcomePatch(node, outcome)
      if (Object.keys(patch).length === 0) return
      if (patch.contentJson) landed = { kind: 'content', contentJson: patch.contentJson }
      durable = !outcome.transient && (outcome.kind !== 'progress' || nodeProgressChangesRecovery(node, patch))
      Object.assign(node, patch)
      if (durable) bumpPersistRevision(state)
    })
    // 换任务编号、换运行状态既存盘也写日志，断开重开靠它找回付费结果。百分比、心跳和未达终态的后台续查是瞬态。
    // 正在写的字要存盘、但不入日志：一批一条的话，盘上那份收了尾，重开时尾巴又把它盖回半篇。
    if (durable && outcome.kind !== 'text') emitRunUpdated(nodeId, landed)
  }
  return {
  setNodeStatus: (nodeId, status, error) => {
    applyRunOutcome(nodeId, { kind: 'status', status, error })
  },
  applyRunOutcome: (nodeId, outcome) => applyRunOutcome(nodeId, outcome),
  // 收起失败卡（2026-08-24 用户反馈：「下面是生了视频的，有这个报错窗口在，就一直看不了原本的视频」）。
  // 失败卡是 absolute inset-0 铺满正文的**遮罩**，节点的 result 一直好端端在下面——错误态只是把它挡住了。
  // 所以「关掉」不是删数据，而是把节点放回它本来的样子：有产物 → success（片子露出来），没有 → idle。
  // 错误原文不丢：它在 runs[0] 里（任务日志/生成记录仍查得到），此处只动 node.status/node.error 这层展示态。
  dismissNodeError: (nodeId) => {
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node || node.status !== 'error') return
      Object.assign(node, dismissedFailure(node))
      bumpPersistRevision(state)
    })
    emitRunUpdated(nodeId)
  },
  setNodeProgress: (nodeId, progress) => {
    applyRunOutcome(nodeId, { kind: 'progress', progress })
  },
  appendNodeRun: (nodeId, run) => {
    const now = Date.now()
    const nextRun: GenerationNodeRunRecord = {
      ...run,
      id: run.id ?? createRunId(nodeId),
      startedAt: run.startedAt ?? now,
      updatedAt: run.updatedAt ?? now,
    }
    const normalizedRun = {
      ...nextRun,
      durationSeconds: getRunDurationSeconds(nextRun),
    }
    applyRunOutcome(nodeId, { kind: 'run-started', run: normalizedRun })
    return normalizedRun
  },
  trackNodeRun: (nodeId, runId, patch) => {
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      const runIndex = (node.runs || []).findIndex((entry) => entry.id === runId)
      if (runIndex < 0) return
      const nextRuns = [...(node.runs || [])]
      nextRuns[runIndex] = mergeRunRecord(nextRuns[runIndex], patch)
      // 显示从记录算（D5），不再只在「改的是第一条」时跟着动。
      Object.assign(node, projectNodeDisplay(node, nextRuns))
      node.runs = nextRuns
      bumpPersistRevision(state)
    })
    emitRunUpdated(nodeId)
  },
  addNodeResult: (nodeId, result, mediaDimensions, runId) => {
    const outcome: LandedNodeOutcome = { kind: 'result', result, ...(mediaDimensions ? { mediaDimensions } : {}), ...(runId ? { runId } : {}) }
    let changed = false
    let landed: LandedNodeOutcome | undefined
    const before = get().nodes.find((candidate) => candidate.id === nodeId)
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      const patch = nodeRunOutcomePatch(node, outcome)
      if (Object.keys(patch).length === 0) return
      landed = landedRecord(outcome, patch)
      Object.assign(node, patch)
      bumpPersistRevision(state)
      changed = true
    })
    if (!changed || !before) return
    emitRunUpdated(nodeId, landed)
    markResultLanded(nodeId)
    makeRoomForGrownResult(set, get, before)
  },
  holdRunOutcome: (nodeId, outcome) => {
    // 节点在就不是「暂存」：调用方应走对应的落地动作。
    if (get().nodes.some((candidate) => candidate.id === nodeId)) return
    // 不改画布（节点不在），按 nodeId 暂存：任何一扇门把节点带回来时由统一提交口（canvasDocumentCommit）按顺序落上去。
    set((state) => {
      state.heldNodeOutcomes = { ...state.heldNodeOutcomes, [nodeId]: [...(state.heldNodeOutcomes[nodeId] ?? []), outcome] }
    })
  },
  }
}
