import React from 'react'

export type NomiColorScheme = 'light' | 'dark'
export type NomiColorSchemePreference = 'light' | 'dark' | 'system'

export type NomiColorSchemeContextValue = {
  colorScheme: NomiColorScheme
  /** 用户当前偏好：显式 light / dark，或未锁定（system / 天黑自动暗）。 */
  preference: NomiColorSchemePreference
  isDark: boolean
  /** 用户显式选择（写盘，OS 偏好从此不再覆盖）。 */
  setColorScheme: (scheme: NomiColorScheme) => void
  /** 清除显式存储，恢复跟随自动策略。 */
  setColorSchemePreference: (preference: NomiColorSchemePreference) => void
  toggleColorScheme: () => void
  /**
   * 全屏暗色面（导演台）声明「我这一屏必须是暗的」，返回释放函数；多处叠加按计数生效。
   * 走声明而不是自己写 DOM：主题的唯一写入者是 provider，且「天黑自动暗」每分钟会核对一次，
   * 谁绕过去自己 setAttribute，都会在 60 秒内被改回来。
   */
  acquireForcedDark: () => () => void
}

export const STORAGE_KEY = 'nomi-color-scheme'
export const DEFAULT_COLOR_SCHEME: NomiColorScheme = 'light'

export const NomiColorSchemeContext = React.createContext<NomiColorSchemeContextValue | null>(null)

export function normalizeColorScheme(value: unknown): NomiColorScheme {
  return value === 'dark' ? 'dark' : DEFAULT_COLOR_SCHEME
}

// 「天黑自动暗」时间窗（本地时间）：傍晚 18:00 起用暗色，清晨 7:00 起回浅色。
// 用户反馈「浅色晚上睁不开眼」→ 默认按时间走、与 macOS 外观无关（用户拍板 2026-06-24）。
export const NIGHT_START_HOUR = 18
export const NIGHT_END_HOUR = 7

export function getTimeBasedColorScheme(now: Date = new Date()): NomiColorScheme {
  const hour = now.getHours()
  const isNight = hour >= NIGHT_START_HOUR || hour < NIGHT_END_HOUR
  return isNight ? 'dark' : 'light'
}

/** 读用户显式存储；无（首次/未选过）返回 null —— 调用方再决定回退到时间策略。 */
export function readStoredColorScheme(): NomiColorScheme | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    return raw === 'dark' || raw === 'light' ? raw : null
  } catch {
    return null
  }
}

export function hasStoredColorScheme(): boolean {
  return readStoredColorScheme() !== null
}

/** 初始方案：用户选过 → 用存储；否则按本地时间（天黑自动暗）。 */
export function resolveInitialColorScheme(): NomiColorScheme {
  return readStoredColorScheme() ?? getTimeBasedColorScheme()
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

export function persistColorScheme(scheme: NomiColorScheme): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, normalizeColorScheme(scheme))
  } catch {
    // 存储失败忽略：内存态本会话仍生效。
  }
}

export function clearStoredColorScheme(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(STORAGE_KEY)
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
