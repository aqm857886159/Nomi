// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { DEFAULT_AUTOMATION_POLICY_SETTINGS } from '../../../electron/shared/contracts/automationPolicyContract'
import type { AutomationPolicySettings } from '../../../electron/shared/contracts/automationPolicyContract'
import { useAutomationPolicyWrite } from './automationPolicyWrite'

// 自动化权限开关：主进程写失败时，开关回到写之前的值，并就地说明失败；成功路径不出失败说明。
let api: { policy: AutomationPolicySettings; update: ReturnType<typeof useAutomationPolicyWrite>['update']; error: string | null }

function Harness(): null {
  const [policy, setPolicy] = React.useState<AutomationPolicySettings>(DEFAULT_AUTOMATION_POLICY_SETTINGS as AutomationPolicySettings)
  const { update, error } = useAutomationPolicyWrite(policy, setPolicy, true)
  api = { policy, update, error }
  return null
}

describe('useAutomationPolicyWrite', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  const setBridge = (set: (next: AutomationPolicySettings) => Promise<AutomationPolicySettings>): void => {
    ;(window as unknown as { nomiDesktop?: unknown }).nomiDesktop = { settings: { automationPolicy: { set } } }
  }

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    container = document.createElement('div')
    root = createRoot(container)
    await act(async () => root.render(<Harness />))
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    delete (window as unknown as { nomiDesktop?: unknown }).nomiDesktop
    vi.unstubAllGlobals()
  })

  it('写主进程失败：开关回到原值，并给出失败说明（zh / en 都有）', async () => {
    setBridge(async () => { throw new Error('ipc down') })
    const before = api.policy.systemNotifications
    await act(async () => { api.update({ systemNotifications: !before }); await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(api.policy.systemNotifications).toBe(before)
    expect(api.error).toBe(i18n.t('settings.ai.policyWriteFailed'))
    expect(i18n.t('settings.ai.policyWriteFailed', { lng: 'en' })).not.toMatch(/[\u3400-\u9fff]/)
  })

  it('写成功：开关停在新值，不出失败说明；之后的失败说明在下一次成功时清掉', async () => {
    const before = api.policy.systemNotifications
    setBridge(async () => { throw new Error('x') })
    await act(async () => { api.update({ systemNotifications: !before }); await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(api.error).not.toBeNull()
    setBridge(async (next) => next)
    await act(async () => { api.update({ systemNotifications: !before }); await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(api.policy.systemNotifications).toBe(!before)
    expect(api.error).toBeNull()
  })
})
