/**
 * 「已存上」「已存成《…》」那一行的唯一出处。放在组件外：另存之后人会换页，新页面上还得看得到。
 * 另存一份和打开冲突副本是同一件事（同一段拷贝），盘里放不下几个素材也在这里说同一句话。
 * 这个文件不依赖别的模块：两条路都能叫它，不会绕成环。
 */
export type Settled = Readonly<
  | { key: 'studio.saveRecovered'; name: string }
  /** copyId 有值 = 人现在不在副本里，给一颗「打开」。 */
  | { key: 'studio.saveCopied'; name: string; omitted: number; copyId?: string }
>

const RECOVERED_MS = 8_000
let settled: Settled | null = null
let timer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

export const settledSnapshot = (): Settled | null => settled
export function subscribeSettled(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** 「已存上」过一会儿自己消失；「已存成」留着，它是人找到那份副本的路。 */
export function announceSettled(next: Settled | null): void {
  if (timer) clearTimeout(timer)
  timer = next?.key === 'studio.saveRecovered' ? setTimeout(() => announceSettled(null), RECOVERED_MS) : null
  settled = next
  listeners.forEach((listener) => listener())
}
