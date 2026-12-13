// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { NomiBrowserAssetPopover } from './NomiBrowserAssetPopover'

// 浏览器素材抽取设置「保存失败」：落盘写失败时，素材浮窗里就地出失败说明；成功不出。
describe('NomiBrowserAssetPopover 抽取设置保存失败', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  const mount = async (write: () => Promise<unknown>): Promise<void> => {
    ;(window as unknown as { nomiDesktop?: unknown }).nomiDesktop = {
      browser: { readPromptExtractionSettings: async () => ({ settings: null }), writePromptExtractionSettings: write },
    }
    await act(async () => root.render(
      <MantineProvider><NomiBrowserAssetPopover opened projectId="p1" onOpenChange={() => undefined} /></MantineProvider>,
    ))
  }
  const saveSettings = async (): Promise<void> => {
    const open = document.querySelector(`button[aria-label="${i18n.t('browserAssets.promptExtractionSettings')}"]`) as HTMLButtonElement
    await act(async () => { open.click() })
    const save = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === i18n.t('browserAssets.extraction.save')) as HTMLButtonElement
    await act(async () => { save.click() })
    await act(async () => { await Promise.resolve() })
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

  it('保存写失败：就地出失败说明', async () => {
    let failing = false
    await mount(async () => { if (failing) throw new Error('disk full'); return undefined })
    failing = true // 挂载时的「默认值落盘」不算；只让用户点保存那次失败
    await saveSettings()
    expect(document.querySelector('[data-browser-asset-feedback]')?.textContent).toBe(i18n.t('browserAssets.saveFailed'))
  })

  it('保存成功：不出失败说明', async () => {
    await mount(async () => undefined)
    await saveSettings()
    expect(document.querySelector('[data-browser-asset-feedback]')).toBeNull()
  })
})
