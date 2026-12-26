import pLimit from 'p-limit'

const viewers = new Map<string, Set<() => boolean>>()

/** 同一份素材可能剪成了几段。任何一段看得见，共用的请求就排到前面。 */
export function watchMediaVisibility(url: string, visible: () => boolean): () => void {
  const reads = viewers.get(url) ?? new Set<() => boolean>()
  viewers.set(url, reads)
  reads.add(visible)
  return () => {
    reads.delete(visible)
    if (!reads.size) viewers.delete(url)
  }
}

function visibleNow(url: string): boolean {
  for (const read of viewers.get(url) ?? []) {
    try {
      if (read()) return true
    } catch {
      // 单个视口失效不应阻断其他片段或请求。
    }
  }
  return false
}

/** 名额到手才看视口，滚动不用重新排队。同一档按到达次序，画面与声音各有自己的名额。 */
export function visibleMediaQueue(concurrency: number) {
  const limit = pLimit(concurrency)
  const pending: Array<{ url: string; serial: boolean; run: () => Promise<void> }> = []
  let serialRunning = false

  async function dispatch() {
    const ready = serialRunning ? pending.filter((job) => !job.serial) : pending
    const next = ready.find((job) => visibleNow(job.url)) ?? ready[0]
    if (!next) return
    pending.splice(pending.indexOf(next), 1)
    if (next.serial) serialRunning = true
    await next.run()
    if (next.serial) {
      serialRunning = false
      // 只剩串行任务时，空闲名额已归还，串行解锁后要重新调度。
      if (pending.length) void limit(dispatch)
    }
  }

  return function schedule<T>(url: string, load: () => Promise<T>, serial = false): Promise<T> {
    return new Promise((resolve, reject) => {
      const run = () => Promise.resolve().then(load).then(resolve, reject)
      pending.push({ url, serial, run })
      void limit(dispatch)
    })
  }
}
