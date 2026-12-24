/**
 * 假的窗口隔离层：和 Electron 的 contextBridge 一样，把值复制一遍再交过去。
 * 规矩见 https://www.electronjs.org/docs/latest/api/context-bridge ：基本类型原样过；数组和普通对象逐格复制；
 * 函数变成代理（来回的参数、返回值、Promise 也过这一遍）；类实例丢掉原型，只剩自己身上可枚举的格子——
 * 所以 AbortSignal 过去是个空壳，`throwIfAborted` 没了。
 * 单测直接按引用传，会把这种坏法全放过去：Agent 的四条写就是这样三轮都没抓到。
 */
export function acrossContextBridge<T>(value: T): T {
  return copy(value) as T
}

function copy(value: unknown): unknown {
  if (typeof value === 'function') return (...args: unknown[]) => copy((value as (...args: unknown[]) => unknown)(...args.map(copy)))
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Promise) return value.then(copy, (error) => { throw error })
  if (value instanceof Error) return new Error(value.message)
  if (Array.isArray(value)) return value.map(copy)
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, copy(entry)]))
}
