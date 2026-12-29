import React from 'react'

export type NomiColorScheme = 'light' | 'dark'
export type NomiColorSchemePreference = 'light' | 'dark' | 'system'

export type NomiColorSchemeContextValue = {
  colorScheme: NomiColorScheme
  /** 已选偏好；从未选择时返回按时间算出的明暗。 */
  preference: NomiColorSchemePreference
  isDark: boolean
  /** 用户显式选择（写盘，OS 偏好从此不再覆盖）。 */
  setColorScheme: (scheme: NomiColorScheme) => void
  /** 显式选择跟随系统或固定明暗。 */
  setColorSchemePreference: (preference: NomiColorSchemePreference) => void
  toggleColorScheme: () => void
  /**
   * 全屏暗色面（导演台）声明「我这一屏必须是暗的」，返回释放函数；多处叠加按计数生效。
   * 主题只由 provider 写入，暗色锁生效期间仍跟踪底层偏好。
   */
  acquireForcedDark: () => () => void
}

const STORAGE_KEY = 'nomi-color-scheme'
const DEFAULT_COLOR_SCHEME: NomiColorScheme = 'light'

export const NomiColorSchemeContext = React.createContext<NomiColorSchemeContextValue | null>(null)

export function normalizeColorScheme(value: unknown): NomiColorScheme {
  return value === 'dark' ? 'dark' : DEFAULT_COLOR_SCHEME
}

// 「天黑自动暗」时间窗（本地时间）：傍晚 18:00 起用暗色，清晨 7:00 起回浅色。
// 用户反馈「浅色晚上睁不开眼」→ 默认按时间走、与 macOS 外观无关（用户拍板 2026-06-24）。
const NIGHT_START_HOUR = 18
const NIGHT_END_HOUR = 7

export function getTimeBasedColorScheme(now: Date = new Date()): NomiColorScheme {
  const hour = now.getHours()
  const isNight = hour >= NIGHT_START_HOUR || hour < NIGHT_END_HOUR
  return isNight ? 'dark' : 'light'
}

/** 未选择过的用户保留按时间切换的默认策略。 */
export function readStoredColorScheme(): NomiColorSchemePreference | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    return raw === 'dark' || raw === 'light' || raw === 'system' ? raw : null
  } catch {
    return null
  }
}

export function systemColorSchemeQuery(): MediaQueryList | undefined {
  return typeof window === 'undefined' ? undefined : window.matchMedia?.('(prefers-color-scheme: dark)')
}

export function resolveInitialColorScheme(preference = readStoredColorScheme()): NomiColorScheme {
  if (preference === 'system') return systemColorSchemeQuery()?.matches ? 'dark' : 'light'
  return preference ?? getTimeBasedColorScheme()
}

/** 把方案落到 document（dataset + Mantine 属性 + color-scheme）。不写存储——跟随系统时不该污染用户选择。 */
export function applyNomiColorScheme(scheme: NomiColorScheme): void {
  if (typeof document === 'undefined') return
  const normalized = normalizeColorScheme(scheme)
  const root = document.documentElement
  root.dataset.theme = normalized
  root.dataset.nomiColorScheme = normalized
  root.setAttribute('data-mantine-color-scheme', normalized)
  root.style.colorScheme = normalized
}

export function persistColorScheme(scheme: NomiColorSchemePreference): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, scheme)
  } catch {
    // 存储失败忽略：内存态本会话仍生效。
  }
}

/** 预渲染钉死属性，让 tailwind base 的 [data-mantine-color-scheme="dark"] 即刻命中，避免首帧闪。 */
export function primeNomiColorScheme(): NomiColorScheme {
  const scheme = resolveInitialColorScheme()
  applyNomiColorScheme(scheme)
  return scheme
}

export function useNomiColorScheme(): NomiColorSchemeContextValue {
  const context = React.useContext(NomiColorSchemeContext)
  if (!context) {
    throw new Error('useNomiColorScheme must be used within NomiColorSchemeProvider')
  }
  return context
}
