import * as React from 'react'
import { getVendorPreference, setVendorPreference } from '../api/vendorPreferenceApi'
let order: readonly string[] = []
let loaded = false
let promise: Promise<void> | null = null
const listeners = new Set<() => void>()
/** 内容没变就留着原来那份引用：按引用比的界面不会因为又读了一次而重算。 */
function keep(next: readonly string[]): void {
  loaded = true
  if (next.length === order.length && next.every((key, index) => key === order[index])) return
  order = next
  for (const listener of listeners) listener()
}
/**
 * 报价、点头、真发之前现读一次，同时刷新界面用的那份：三处落同一家。
 * 没有界面挂着时（助手直接问价），缓存可能还没读过；只看缓存会把用户排过的顺序当成没排过。
 */
export async function readVendorPreferenceOrder(): Promise<readonly string[]> {
  keep((await getVendorPreference()).orderedVendorKeys)
  return order
}
function loadVendorPreference(): Promise<void> {
  if (loaded) return Promise.resolve()
  return promise ??= readVendorPreferenceOrder().then(() => undefined).finally(() => { promise = null })
}
export function useVendorPreferenceOrder(): readonly string[] {
  React.useEffect(() => { void loadVendorPreference() }, [])
  return React.useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener) }, () => order, () => order)
}
export async function saveVendorPreferenceOrder(next: readonly string[]): Promise<void> {
  keep((await setVendorPreference(next)).orderedVendorKeys)
}
/** 非 React 的纯派生层读同一份缓存（与 useVendorPreferenceOrder 同源），用于「旧数据落哪家」的同一把尺。 */
export function peekVendorPreferenceOrder(): readonly string[] { return order }
