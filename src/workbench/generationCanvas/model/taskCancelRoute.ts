/**
 * 一次运行能怎么停 —— 由干活的一方声明，按钮和「点了走哪条」只读这一份（唯一出处）。
 *
 * 2026-12-18 之前按进度阶段名（comfyui-*、本机处理前缀）和任务号前缀猜能不能停：阶段名被轮询那一报盖掉，
 * 停止钮就跟着轮询节拍时有时无。现在能不能停是这次运行自己的事实，跟进度文案无关。
 * 声明是数据（存进进度、跟着运行走），不是函数：进度会进运行记录、投到没打开的项目副本。
 * 每条路点下去怎么收尾，由 runner/localTaskControl 的路由表各管各的。
 */
export type TaskCancelRoute =
  /** ComfyUI：按 prompt_id 打断（新服定向取消，旧服只能删排队项）。 */
  | Readonly<{ via: 'comfyui-interrupt'; promptId: string }>
  /** 本机任务（主进程 LocalTaskJobs 发号的那种）：按任务号取消，确认了才回空闲。 */
  | Readonly<{ via: 'local-job'; jobId: string }>
  /** 文本运行：从排队起就声明（运行控制器）。还没发出去时停 = 撤回、不发；流开着时停 = 掐断主进程那条流。 */
  | Readonly<{ via: 'text-stream' }>
  /** 本机处理（提取深度、直接剪辑）：放下登记，收摊由处理自己做，这里不改节点状态。 */
  | Readonly<{ via: 'local-processing' }>

type CancellableNode = { status?: string; progress?: { cancel?: TaskCancelRoute } | null } | null | undefined

/** 这张卡现在能停吗：在跑、且这次运行声明了停的路。返回那条路，没有就是 null。 */
export function taskCancelRoute(node: CancellableNode): TaskCancelRoute | null {
  if (node?.status !== 'running' && node?.status !== 'queued') return null
  return node.progress?.cancel ?? null
}
