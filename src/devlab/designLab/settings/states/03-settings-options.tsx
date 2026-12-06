import React from 'react'
import type { LabState } from '../../labScreen'
import { SettingsOptions } from '../options/SettingsOptions'

export const SETTINGS_OPTION_STATES: readonly LabState[] = [
  {
    id: 'settings-options',
    name: '设置栏 · A / B / C 方案对比',
    source: '#1586 · #1836 设置栏普查 §1–3',
    mirrors: 'none',
    coverage: 'component-only',
    render: () => <SettingsOptions />,
  },
]
