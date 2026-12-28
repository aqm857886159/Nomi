// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NomiSelect } from '../../design/NomiSelect'
import i18n from '../../i18n'
import { NomiColorSchemeProvider } from '../../theme/NomiColorSchemeProvider'
import { SettingsDialog } from '../settings/SettingsDialog'
import { useSettingsDialogController } from '../settings/useSettingsDialogController'
import { modelVisibilityFooterAction } from './useDedupedModelSelect'

const options = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B', more: true },
  { value: 'c', label: 'C', more: true },
  { value: 'd', label: 'D', more: true },
]

function Menu({ onChange }: { onChange: () => void }) {
  const settings = useSettingsDialogController()
  return (
    <>
      <NomiSelect
        ariaLabel="Model"
        value="b"
        options={options}
        onChange={onChange}
        footerAction={modelVisibilityFooterAction({ hiddenCount: 3, rows: new Map() })}
      />
      {settings.opened && (
        <SettingsDialog
          initialTab={settings.initialTab}
          initialSection={settings.initialSection}
          onClose={settings.closeSettings}
        />
      )}
    </>
  )
}

describe('model menu actions', () => {
  let root: ReturnType<typeof createRoot>
  let host: HTMLDivElement
  const originalLanguage = i18n.language
  const scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    if (scrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoView)
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    vi.unstubAllGlobals()
    await i18n.changeLanguage(originalLanguage)
  })

  it('Escape closes only the open model menu before it can dismiss the parent detail', async () => {
    await act(async () => root.render(
      <NomiColorSchemeProvider>
        <MantineProvider env="test"><Menu onChange={vi.fn()} /></MantineProvider>
      </NomiColorSchemeProvider>,
    ))
    const trigger = host.querySelector('button')!
    trigger.focus()
    await act(async () => trigger.click())
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const outer = vi.fn()
    const escape = () => trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
    window.addEventListener('keydown', outer)
    try {
      await act(async () => { escape() })
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
      expect(outer).not.toHaveBeenCalled()
      await act(async () => { escape() })
      expect(outer).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener('keydown', outer)
    }
  })

  it.each([
    ['zh-CN', '更多', '展开更多模型（2）', '管理显示与排序 · 已隐藏 3'],
    ['en', 'More', 'Show 2 more models', 'Manage models · 3 hidden'],
  ])('%s expands only the remaining rows and opens sorting directly', async (locale, shared, expand, manage) => {
    await i18n.changeLanguage(locale)
    expect(i18n.t('onboardingProviders.modelControls.more')).toBe(shared)
    const onChange = vi.fn()
    await act(async () => root.render(
      <NomiColorSchemeProvider>
        <MantineProvider env="test"><Menu onChange={onChange} /></MantineProvider>
      </NomiColorSchemeProvider>,
    ))
    const trigger = host.querySelector('button')!
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    await act(async () => trigger.click())
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const list = document.querySelector('[data-nomi-select-dropdown] [role="listbox"]')!
    const more = list.querySelector<HTMLButtonElement>('[data-nomi-select-expand]')!
    expect(more.textContent).toBe(expand)
    expect(list.querySelectorAll('[role="option"]')).toHaveLength(2)
    await act(async () => more.click())
    expect(list.querySelectorAll('[role="option"]')).toHaveLength(4)
    expect(list.querySelector('[data-nomi-select-expand]')).toBeNull()

    const footer = document.querySelector<HTMLButtonElement>('[data-board="picker.hidden-footer"]')!
    expect(footer.parentElement).toBe(list.parentElement)
    expect(footer.textContent).toBe(manage)
    await act(async () => footer.click())
    expect(onChange).not.toHaveBeenCalled()
    const subpage = document.querySelector<HTMLElement>('[data-settings-section="model-box-subpage"]')!
    expect(subpage).toBeTruthy()
    expect(document.querySelector('[data-settings-section="ai-models"]')).toBeNull()
    await act(async () => {
      subpage.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(document.querySelector('[data-settings-section="ai-models"]')).toBeTruthy()
    // Switching tabs manually must not replay the initial deep link.
    for (const tab of ['file', 'ai']) {
      const button = document.querySelector<HTMLButtonElement>(`[data-settings-tab-id="${tab}"]`)!
      await act(async () => button.click())
      expect(button.getAttribute('aria-current')).toBe('page')
    }
    expect(document.querySelector('[data-settings-section="ai-models"]')).toBeTruthy()
  })
})
