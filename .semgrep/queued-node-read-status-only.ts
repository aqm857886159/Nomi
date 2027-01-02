// 规则 queued-node-read-status-only 的测试夹具

type CanvasNode = { status?: 'idle' | 'queued' | 'running' | 'success' | 'error' }
type ComfyJob = { status?: 'queued' | 'running' | 'done' }
declare function isGenerationNodeBusy(node: CanvasNode | undefined): boolean

export function badReadNodeStatus(node: CanvasNode | null) {
  // ruleid: queued-node-read-status-only
  return node?.status === 'queued' || node?.status === 'running'
}

export function badReadExecNodeStatus(exec: { node?: CanvasNode }) {
  // ruleid: queued-node-read-status-only
  return exec.node?.status === 'running' || exec.node?.status === 'queued'
}

export function goodAskOwner(node: CanvasNode | undefined) {
  // ok: queued-node-read-status-only
  return isGenerationNodeBusy(node)
}

// 合法：键名、状态名碰巧一样，但说的是外部任务/记录，不是画布节点
export function goodUnrelatedJobStatus(job: ComfyJob, run: ComfyJob) {
  // ok: queued-node-read-status-only
  const a = job.status === 'queued' || job.status === 'running'
  // ok: queued-node-read-status-only
  const b = run.status === 'running' || run.status === 'queued'
  return a || b
}
