import React, { type JSX } from 'react'
import {
  applyNomiColorScheme,
  getTimeBasedColorScheme,
  systemColorSchemeQuery,
  NomiColorSchemeContext,
  normalizeColorScheme,
  persistColorScheme,
  readStoredColorScheme,
  resolveInitialColorScheme,
  type NomiColorScheme,
  type NomiColorSchemeContextValue,
  type NomiColorSchemePreference,
} from './colorScheme'

export function NomiColorSchemeProvider({ children }: { children: React.ReactNode }): JSX.Element {
  const [choice, setPreferenceState] = React.useState(readStoredColorScheme)
  const [colorScheme, setColorSchemeState] = React.useState<NomiColorScheme>(() => resolveInitialColorScheme(choice))
  // 未明确选择时显示当前生效的明暗，避免把按时段切换标成「跟随系统」。
  const preference = choice ?? colorScheme

  const setColorScheme = React.useCallback((scheme: NomiColorScheme) => {
    const normalized = normalizeColorScheme(scheme)
    persistColorScheme(normalized) // 显式选择即写盘——OS 偏好从此不再覆盖。
    setPreferenceState(normalized)
    setColorSchemeState(normalized)
  }, [])

  const setColorSchemePreference = React.useCallback((next: NomiColorSchemePreference) => {
    if (next === 'system') {
      persistColorScheme(next)
      setPreferenceState('system')
      setColorSchemeState(resolveInitialColorScheme(next))
      return
    }
    setColorScheme(next)
  }, [setColorScheme])

  // 暗色锁：导演台这类「本身就是暗房」的全屏面按下它，离开即释放。计数是因为可能嵌套/重挂。
  const [darkLocks, setDarkLocks] = React.useState(0)
  const acquireForcedDark = React.useCallback(() => {
    setDarkLocks((count) => count + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      setDarkLocks((count) => Math.max(0, count - 1))
    }
  }, [])

  // 有效方案：锁优先。用户偏好与「天黑自动暗」照常在底下更新，释放后立刻回到它。
  const effectiveScheme: NomiColorScheme = darkLocks > 0 ? 'dark' : colorScheme

  React.useEffect(() => {
    applyNomiColorScheme(effectiveScheme)
  }, [effectiveScheme])

  React.useEffect(() => {
    if (choice === 'system') {
      const media = systemColorSchemeQuery()
      if (!media) return
      const sync = () => setColorSchemeState(media.matches ? 'dark' : 'light')
      media.addEventListener('change', sync)
      sync()
      return () => media.removeEventListener('change', sync)
    }
    if (choice !== null || typeof window === 'undefined') return
    const id = window.setInterval(() => setColorSchemeState(getTimeBasedColorScheme()), 60_000)
    return () => window.clearInterval(id)
  }, [choice])

  // 对外给的是**有效方案**（Mantine / 组件按它渲染），setColorScheme 仍写用户偏好那一层。
  const value = React.useMemo<NomiColorSchemeContextValue>(() => ({
    colorScheme: effectiveScheme,
    preference,
    isDark: effectiveScheme === 'dark',
    setColorScheme,
    setColorSchemePreference,
    toggleColorScheme: () => setColorScheme(effectiveScheme === 'dark' ? 'light' : 'dark'),
    acquireForcedDark,
  }), [acquireForcedDark, effectiveScheme, preference, setColorScheme, setColorSchemePreference])

  return (
    <NomiColorSchemeContext.Provider value={value}>
      {children}
    </NomiColorSchemeContext.Provider>
  )
}
