// ComfyUI ws 进度事件 → 画布节点（P 轨渲染层桥，镜像 reviewEventBridge 的 init-once 形态）。
// 主进程 comfyuiProgressSocket 推 {kind: progress|preview|queue|done}；这里翻成
// setNodeProgress 的报数栏（文案必经 narrate 注册表，S2 纪律）+ 预览帧写会话级瞬态 store（绝不持久化）。
import { getDesktopBridge } from '../../desktop/bridge'
import { useGenerationCanvasStore } from './store/generationCanvasStore'
import { useNodeLivePreviewStore } from './store/nodeLivePreviewStore'
import { narrateProgress } from '../observability/narrate'

type ComfyuiProgressEventLike = {
  nodeId?: string
  promptId?: string
  kind?: string
  percent?: number
  currentClass?: string
  startedNodes?: number
  totalNodes?: number
  queueAhead?: number
  previewDataUrl?: string
}

let unsubscribe: (() => void) | null = null

export function initComfyuiProgressBridge(): void {
  if (unsubscribe) return
  const on = getDesktopBridge()?.tasks?.onComfyuiProgress
  if (!on) return
  unsubscribe = on((raw) => {
    const event = raw as ComfyuiProgressEventLike
    const nodeId = (event?.nodeId || '').trim()
    if (!nodeId) return
    const previews = useNodeLivePreviewStore.getState()
    if (event.kind === 'done') {
      previews.clearPreview(nodeId)
      return
    }
    const store = useGenerationCanvasStore.getState()
    const node = store.nodes.find((n) => n.id === nodeId)
    // 迟到帧（已取消/已终态）直接丢，别把 idle 节点又抬回 running。
    if (!node || (node.status !== 'running' && node.status !== 'queued')) return
    if (event.kind === 'preview' && event.previewDataUrl) {
      previews.setPreview(nodeId, event.previewDataUrl)
      return
    }
    // ws 是 ComfyUI 自己报的事实：只写报数那一栏（整份替换这一栏）。轮询的心跳在另一栏，谁也盖不掉谁；
    // 任务号与取消路径是这次运行的身份，运行器拿到回执时已经写过，这里不用再带。
    if (event.kind === 'queue') {
      store.setNodeProgress(nodeId, { report: {
        phase: 'comfyui-queued',
        narrationContext: { queueAhead: event.queueAhead },
        message: narrateProgress('comfyui-queued', { queueAhead: event.queueAhead }),
      } })
      return
    }
    if (event.kind === 'progress') {
      const narrationContext = { currentClass: event.currentClass, startedNodes: event.startedNodes, totalNodes: event.totalNodes }
      store.setNodeProgress(nodeId, { report: {
        phase: 'comfyui-node',
        narrationContext,
        ...(typeof event.percent === 'number' ? { percent: event.percent } : {}),
        message: narrateProgress('comfyui-node', narrationContext),
      } })
    }
  })
}
