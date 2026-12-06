import { createContext, useContext } from 'react'
import type { SettingsTab } from '../../../../workbench/settings/SettingsDialog'

export type Tab = SettingsTab
export type Option = 'A' | 'B' | 'C'
export type Scenario = 'normal' | 'long' | 'empty' | 'loading' | 'error'
interface Options {
  option: Option
  scenario: Scenario
  page: string
  en: boolean
  t: (zh: string, en: string) => string
  theme: 'light' | 'dark'
  setTheme: (v: 'light' | 'dark' | 'system') => void
  setEn: (v: boolean) => void
  go: (id: string, title: string) => void
  back: () => void
  tabTo: (tab: Tab, destination?: { page: string; title: string }) => void
}
export const OptionsContext = createContext<Options | null>(null)
export function useOptions() {
  const context = useContext(OptionsContext)
  if (!context) throw new Error('Settings specimen needs its Lab host')
  return context
}
