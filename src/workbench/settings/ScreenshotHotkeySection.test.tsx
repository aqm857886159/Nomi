// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { ScreenshotHotkeySection } from './ScreenshotHotkeySection'

const status = { enabled: false, accelerator: 'Alt+Shift+Q', registered: false, screenAccess: 'granted' }

describe('ScreenshotHotkeySection', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  const mount = async (set: () => Promise<unknown>, platform = 'win32'): Promise<void> => {
    ;(window as unknown as { nomiDesktop?: unknown }).nomiDesktop = { platform, screenshot: { get: async () => status, set } }
    await act(async () => root.render(<MantineProvider><ScreenshotHotkeySection /></MantineProvider>))
  }
  const toggle = async (): Promise<HTMLInputElement> => {
    const input = container.querySelector('input[type="checkbox"]') as HTMLInputElement
    await act(async () => { input.click() })
    return input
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
    vi.unstubAllGlobals()
  })

  it.each([
    ['darwin', '⌥⇧Q', '⌘⌥Q'],
    ['win32', 'Alt+Shift+Q', 'Ctrl+Alt+Q'],
    ['linux', 'Alt+Shift+Q', 'Ctrl+Alt+Q'],
  ])('%s 按平台显示快捷键，提交原始组合键', async (platform, label, command) => {
    const set = vi.fn(async () => ({ ...status, enabled: true, registered: true }))
    await mount(set, platform)
    expect(container.textContent).toContain(label)
    await toggle()
    const option = container.querySelector<HTMLElement>('[data-screenshot-accelerator="CommandOrControl+Alt+Q"]')!
    expect(option.textContent).toContain(command)
    await act(async () => option.click())
    expect(set).toHaveBeenLastCalledWith({ enabled: true, accelerator: 'CommandOrControl+Alt+Q' })
  })

  it('主进程设置失败：开关留在原值，就地出失败说明', async () => {
    await mount(async () => { throw new Error('register failed') })
    const input = await toggle()
    expect(input.checked).toBe(false)
    const alert = container.querySelector('[data-screenshot-warning="set-failed"]')
    expect(alert?.textContent).toBe(i18n.t('settings.general.screenshotEnableFailed'))
  })

  it('设置成功：开关到新值，不出失败说明', async () => {
    await mount(async () => ({ ...status, enabled: true, registered: true }))
    const input = await toggle()
    expect(input.checked).toBe(true)
    expect(container.querySelector('[data-screenshot-warning="set-failed"]')).toBeNull()
  })
})
