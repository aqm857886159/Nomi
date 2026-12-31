// Local task cancellation shares one node registry; each backend owns its actual interrupt.
// 取消语义：① 新服定向 jobs cancel，旧服只安全删除排队项 ② 本地登记 nodeId → 轮询下一 tick
// 抛 LocalTaskCancelledError（免费查询即刻停，不等 20min 硬超时）③ setNodeStatus(id,'idle') 走
// 既有 cancelled 语义（canvasRunActions：最新 run 标 cancelled、节点回 idle，不进红色错误桶）。
import { getDesktopBridge } from '../../../desktop/bridge'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useNodeLivePreviewStore } from '../store/nodeLivePreviewStore'
import { taskCancelRoute, type TaskCancelRoute } from '../model/taskCancelRoute'
import { notify } from '../../../ui/notificationPolicy'
import i18n from '../../../i18n'

/** 叫停了的卡。值 = 主进程说「从没发出去」的那一次的运行记录号；别的停法没有这个事实，记 undefined。 */
const cancelRequested = new Map<string, string | undefined>()
/** 正在等主进程回音的 await（查结果、提交、落地）：停止请求一到就通知它们，不等下一轮轮询。 */
const cancelListeners = new Map<string, Set<() => void>>()

function markTaskCancelRequested(nodeId: string, neverSentRunId?: string): void {
  cancelRequested.set(nodeId, neverSentRunId)
  for (const listener of [...(cancelListeners.get(nodeId) ?? [])]) listener()
}

/**
 * 订阅这个节点的「停止」请求（已经请求过就立刻回调一次），返回退订函数。
 *
 * 为什么要它（2026-09-28）：以前取消只是在集合里记一笔，轮询在每一轮开头问一次——节点卡在一次永远不返回的
 * 查结果 IPC 上时，「下一轮」永远不来，停止按钮按了等于没按。现在正在等的那个 await 订阅这里，一叫停立刻结束。
 */
export function onTaskCancelRequested(nodeId: string, listener: () => void): () => void {
  if (cancelRequested.has(nodeId)) {
    listener()
    return () => {}
  }
  let listeners = cancelListeners.get(nodeId)
  if (!listeners) {
    listeners = new Set()
    cancelListeners.set(nodeId, listeners)
  }
  listeners.add(listener)
  return () => {
    const current = cancelListeners.get(nodeId)
    if (!current) return
    current.delete(listener)
    if (current.size === 0) cancelListeners.delete(nodeId)
  }
}

/** 主进程停住了供应商从没收下的那一次：叫醒正在等它的那一头，由运行控制器收尾（卡回到点之前的样子）。 */
export function stopUnsentTask(nodeId: string, runRecordId: string): void {
  markTaskCancelRequested(nodeId, runRecordId)
}

/** 这一次是不是主进程亲口说过「从没发出去」。 */
export function isTaskNeverSent(nodeId: string, runRecordId: string): boolean {
  return cancelRequested.get(nodeId) === runRecordId
}

export class LocalTaskCancelledError extends Error {
  /**
   * textKept = 不是谁喊停的：字写完了，但原文这段时间改过，没有替换。
   * neverSent = 主进程说这一次供应商从没收下（停在同意、停在排队），所以它从来不是一次运行。
   */
  constructor(readonly textKept = false, readonly neverSent = false) {
    super('已取消')
    this.name = 'LocalTaskCancelledError'
  }
}

export function isLocalTaskCancelledError(error: unknown): error is LocalTaskCancelledError {
  return error instanceof Error && error.name === 'LocalTaskCancelledError'
}

export function isTaskCancelRequested(nodeId: string): boolean {
  return cancelRequested.has(nodeId)
}

export function clearTaskCancel(nodeId: string): void {
  cancelRequested.delete(nodeId)
}

type CancelPresent = (message: string) => void
type CancelTarget = { id: string; status?: string; progress?: { cancel?: TaskCancelRoute } | null }
type CancelPaths = { [Via in TaskCancelRoute['via']]: (node: CancelTarget, route: Extract<TaskCancelRoute, { via: Via }>, present: CancelPresent) => void }

/**
 * 停不下来时的那句话归各自的路：ComfyUI 的话只给 ComfyUI，本机任务（antigravity、本机处理器……）说本机任务。
 * 以前本机任务那条路借用了 ComfyUI 的话，创作者停一张本机生成的图却看到「没能确认 ComfyUI 已取消任务」。
 */
type CancelNotice =
  | 'generationCommon.comfyuiCancel.failed'
  | 'generationCommon.comfyuiCancel.queueOnly'
  | 'generationCommon.localTaskCancel.failed'

function reporter(node: CancelTarget, present: CancelPresent) {
  return (notice: CancelNotice) => notify({
    identity: `task-cancel:${node.id}`, reason: notice, level: 'inline', present, message: i18n.t(notice), type: 'warning',
  })
}

/** 每条停的路点下去怎么收尾：各管各的，不合成公共尾巴（ComfyUI 立刻回空闲、本机任务等确认、本机处理不改状态）。 */
const CANCEL_PATHS: CancelPaths = {
  // 本机处理不是一次「任务」，是一段跑在本机的处理：只放下登记，编排每批之间会问 isTaskCancelRequested。
  // **这里不改节点状态**：收摊要做的事是把那个还没出片的派生节点删掉（startVideoDepthDerivation），在这里翻成 idle 只会留下一张永远空着的卡。
  'local-processing': (node) => {
    markTaskCancelRequested(node.id)
    useNodeLivePreviewStore.getState().clearPreview(node.id)
  },
  // 本机任务：主进程确认取消了才回空闲；确认回来时这张卡已经换了一次运行，就不碰它。
  'local-job': (node, route, present) => {
    const report = reporter(node, present)
    const tasks = getDesktopBridge()?.tasks
    void tasks?.cancel?.(route.jobId).then((result) => {
      if (!result.ok) return report('generationCommon.localTaskCancel.failed')
      const store = useGenerationCanvasStore.getState()
      const current = store.nodes.find((candidate) => candidate.id === node.id)
      const currentRoute = taskCancelRoute(current)
      if (currentRoute?.via !== 'local-job' || currentRoute.jobId !== route.jobId) return
      if (current?.status === 'running') markTaskCancelRequested(node.id)
      store.setNodeStatus(node.id, 'idle')
    }).catch(() => report('generationCommon.localTaskCancel.failed'))
  },
  // ComfyUI：按这次的 prompt 打断（旧服只能删排队项，如实说），轮询与等待即刻停，卡回空闲。
  'comfyui-interrupt': (node, route, present) => {
    const report = reporter(node, present)
    const tasks = getDesktopBridge()?.tasks
    markTaskCancelRequested(node.id)
    void tasks?.comfyuiInterrupt?.(route.promptId)
      .then((result) => {
        // 旧服（没有 jobs 接口）只保证摘得掉排队项：如实说正在跑的可能会在本机跑完。结局类型主进程、preload、这里共用一份（contracts/comfyuiCancelResult）。
        if (result.mode === 'legacy') report('generationCommon.comfyuiCancel.queueOnly')
        else if (!result.ok) report('generationCommon.comfyuiCancel.failed')
      })
      .catch(() => report('generationCommon.comfyuiCancel.failed'))
      .finally(() => { void tasks?.comfyuiUnwatch?.(route.promptId).catch(() => undefined) })
    useNodeLivePreviewStore.getState().clearPreview(node.id)
    useGenerationCanvasStore.getState().setNodeStatus(node.id, 'idle')
  },
  // 文本运行：还没发出去 = 撤回（运行控制器不调执行者）；流开着 = 运行器把它接到 abort（主进程 cancelTextStream）。卡都回空闲。
  'text-stream': (node) => {
    markTaskCancelRequested(node.id)
    useGenerationCanvasStore.getState().setNodeStatus(node.id, 'idle')
  },
}

/**
 * 停止钮（画布遮罩、文本卡、任务中心）的唯一入口：这次运行声明了哪条停的路就走哪条（model/taskCancelRoute）；
 * 没声明就什么也不做——按钮本来就只在 taskCancelRoute 不为空时出现，和这里读的是同一个函数。
 */
export function requestTaskCancel(node: CancelTarget, present: CancelPresent): void {
  const route = taskCancelRoute(node)
  if (!route) return
  present('')
  ;(CANCEL_PATHS[route.via] as (node: CancelTarget, route: TaskCancelRoute, present: CancelPresent) => void)(node, route, present)
}

/** 提交拿到 prompt_id 后登记 ws 进度（fire-and-forget：桥不在/失败 = 没有进度，轮询照常兜底）。 */
export async function watchComfyuiProgress(payload: {
  promptId: string
  nodeId: string
  projectId?: string
  taskKind?: string
  modelKey?: string | null
  /** 多实例：跑这个任务的那台 ComfyUI 的 vendorKey。 */
  vendorKey?: string
}): Promise<boolean> {
  try {
    const result = await getDesktopBridge()?.tasks?.comfyuiWatch?.(payload)
    return Boolean(result?.ok)
  } catch {
    return false
  }
}

export function unwatchComfyuiProgress(promptId: string): void {
  void getDesktopBridge()?.tasks?.comfyuiUnwatch?.(promptId).catch(() => undefined)
}
