// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { DEFAULT_AUTOMATION_POLICY_SETTINGS } from '../../../electron/shared/contracts/automationPolicyContract'
import { MantineProvider } from '@mantine/core'
import { NomiColorSchemeProvider } from '../../theme/NomiColorSchemeProvider'
import { SettingsDialog } from './SettingsDialog'

// UXC-002 的渲染面：写主进程失败时，设置页上真的出现失败说明，且开关回到原值；成功路径不出说明。
describe('SettingsDialog 自动化权限开关失败', () => {
  let root: ReturnType<typeof createRoot>
  let container: HTMLDivElement
  const mount = async (set: () => Promise<unknown>): Promise<HTMLInputElement> => {
    ;(window as unknown as { nomiDesktop?: unknown }).nomiDesktop = {
      settings: { automationPolicy: { get: async () => ({ ...DEFAULT_AUTOMATION_POLICY_SETTINGS }), set } },
    }
    await act(async () => root.render(<NomiColorSchemeProvider><MantineProvider><SettingsDialog initialTab="ai" onClose={() => undefined} /></MantineProvider></NomiColorSchemeProvider>))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    return document.querySelector(`input[type="checkbox"][aria-label="${i18n.t('settings.ai.upload.anonymousPrompt')}"]`) as HTMLInputElement
  }
  const click = async (input: HTMLInputElement): Promise<void> => {
    await act(async () => { input.click(); await new Promise((resolve) => setTimeout(resolve, 0)) })
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    delete (window as unknown as { nomiDesktop?: unknown }).nomiDesktop
    container.remove()
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
  })

  it('写失败：开关回原值，页面上出现失败说明', async () => {
    const input = await mount(async () => { throw new Error('ipc down') })
    expect(input).toBeTruthy()
    const before = input.checked
    await click(input)
    expect(input.checked).toBe(before)
    expect(document.querySelector('[data-automation-policy-error]')?.textContent).toBe(i18n.t('settings.ai.policyWriteFailed'))
  })

  it('写成功：开关到新值，不出失败说明', async () => {
    const input = await mount(async (...args: unknown[]) => args[0] ?? { ...DEFAULT_AUTOMATION_POLICY_SETTINGS })
    const before = input.checked
    await click(input)
    expect(document.querySelector('[data-automation-policy-error]')).toBeNull()
    expect(input.checked).not.toBe(before)
  })
})
