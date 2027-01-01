import { APIMART_MIRROR_DOMAINS } from '../../../electron/shared/vendorDomains'
import { APIMART_REGISTER_URL } from '../../config/knownVendors'
import type { CanvasConnectShot } from './apimartCanvasConnectShot'
import { readChecklist, trackOnboardingStep } from '../../workbench/onboarding/onboardingState'

/** 连接页只给主账号保存凭据，不会同时接通它的其他同源账号。 */
export const APIMART_CONNECT_VENDOR_KEY = 'apimart'
export const NOMI_OPEN_APIMART_CONNECT_EVENT = 'nomi-open-apimart-connect'

export { APIMART_MIRROR_DOMAINS, APIMART_REGISTER_URL }

export function buildApimartUrl(path: '/keys' | '/billing'): string {
  const url = new URL(APIMART_REGISTER_URL)
  url.pathname = path
  return url.href
}

export function buildApimartMirrorUrl(domain: (typeof APIMART_MIRROR_DOMAINS)[number]): string {
  const url = new URL(APIMART_REGISTER_URL)
  url.hostname = domain
  return url.href
}

/** 打开「连接 APIMart」整窗大页（E0 唯一入口事件；已打开时只聚焦，不开第二个）。 */
export function openApimartConnect(): void {
  openApimartConnectForShot()
}

/** 画布卡片信息只随本次事件交给整窗页。通用按钮不转发 React 点击事件。 */
export function openApimartConnectForShot(shot?: CanvasConnectShot): void {
  if (!readChecklist().model) trackOnboardingStep({ step: 'setup_opened', providerClass: 'builtin' })
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(NOMI_OPEN_APIMART_CONNECT_EVENT, { detail: shot }))
  }
}

export function subscribeApimartConnect(open: (shot?: CanvasConnectShot) => void): () => void {
  const receive = (event: Event) => open((event as CustomEvent<CanvasConnectShot | null>).detail ?? undefined)
  window.addEventListener(NOMI_OPEN_APIMART_CONNECT_EVENT, receive)
  return () => window.removeEventListener(NOMI_OPEN_APIMART_CONNECT_EVENT, receive)
}

export type OpenModelSettingsOptions = {
  scrollToNetwork?: boolean
}

let pendingScrollToNetwork = false

export function consumePendingModelNetworkScroll(): boolean {
  const next = pendingScrollToNetwork
  pendingScrollToNetwork = false
  return next
}

/** 打开「设置 › 模型」首页（别家服务 / 隐藏模型 / 网络代理深链共用）。 */
export function openModelSettingsHome(options?: OpenModelSettingsOptions): void {
  if (!options?.scrollToNetwork && !readChecklist().model) {
    trackOnboardingStep({ step: 'setup_opened', providerClass: 'custom' })
  }
  if (options?.scrollToNetwork) pendingScrollToNetwork = true
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: 'models' } }))
  }
}

/** 系统默认浏览器打开外链（electron windowNavigation 统一转 shell.openExternal），带 1 秒防连点。 */
export function openExternalUrlWithDebounce(
  url: string,
  lastOpenedAtRef: { current: number },
  debounceMs = 1000,
  now = Date.now(),
): boolean {
  if (now - lastOpenedAtRef.current < debounceMs) return false
  lastOpenedAtRef.current = now
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener')
  }
  return true
}
export const APIMART_CONNECTED_EVENT = 'nomi-apimart-connected'

const apimartOpenedAtKey = 'nomi:apimart:opened-at'

export function readApimartOpenedAt(): number {
  try {
    const at = Number(window.localStorage.getItem(apimartOpenedAtKey))
    return Number.isFinite(new Date(at).getTime()) && at > 0 ? at : 0
  } catch { return 0 }
}

export function persistApimartOpenedAt(at: number): void {
  try {
    if (at) window.localStorage.setItem(apimartOpenedAtKey, String(at))
    else window.localStorage.removeItem(apimartOpenedAtKey)
  } catch { /* Keep the in-memory timestamp when storage is unavailable. */ }
}
