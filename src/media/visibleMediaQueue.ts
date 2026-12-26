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
  const reads = viewers.get(url)
  if (!reads) return false
  for (const read of reads) {
    if (read()) return true
  }
  return false
}

/** 名额到手才看视口，滚动不用重新排队。同一档按到达次序，画面与声音各有自己的名额。 */
export function visibleMediaQueue(concurrency: number) {
  const limit = pLimit(concurrency)
  const pending: Array<{ url: string; run: () => Promise<void> }> = []
  return function schedule<T>(url: string, load: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const run = async () => {
        try {
          resolve(await load())
        } catch (error) {
          reject(error)
        }
      }
      pending.push({ url, run })
      void limit(() => {
        const index = pending.findIndex((job) => visibleNow(job.url))
        return pending.splice(Math.max(0, index), 1)[0]!.run()
      })
    })
  }
}
