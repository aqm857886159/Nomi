// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AutoSavePrefs, AutoSaveSettings } from '../../../electron/shared/contracts/autoSave'
import { AutoSaveSection } from './AutoSaveSection'

vi.mock('react-i18next', async (original) => ({
  ...await original<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))

let root: Root
let host: HTMLDivElement
let saved: AutoSaveSettings
const getAutoSavePrefs = vi.fn(async () => saved)
const setAutoSavePrefs = vi.fn(async (next: AutoSavePrefs) => (saved = { ...next, folderMissing: false }))
const pickSaveDir = vi.fn(async () => ({ dir: '' }))

async function open(settings: AutoSaveSettings): Promise<void> {
  saved = settings
  vi.stubGlobal('nomiDesktop', { assets: { getAutoSavePrefs, setAutoSavePrefs, pickSaveDir } })
  await act(async () => root.render(<MantineProvider><AutoSaveSection /></MantineProvider>))
}
const toggle = () => host.querySelector<HTMLInputElement>('input[type=checkbox]')!
const click = (element: HTMLElement) => act(async () => element.click())
const problem = () => host.querySelector('[data-auto-save-problem]')?.textContent ?? null
const shownPath = () => host.querySelector('[data-auto-save-path]')?.textContent

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  getAutoSavePrefs.mockClear()
  setAutoSavePrefs.mockClear()
  pickSaveDir.mockReset().mockResolvedValue({ dir: '' })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })

it('以前开过的人打开就看见开着、存到哪；关掉再打开还是原来的文件夹', async () => {
  await open({ enabled: true, dir: '/out/成片', folderMissing: false })
  expect(toggle().checked).toBe(true)
  expect(shownPath()).toBe('/out/成片')
  expect(problem()).toBeNull()
  await click(toggle())
  expect(setAutoSavePrefs).toHaveBeenCalledWith({ enabled: false, dir: '/out/成片' })
  expect(toggle().checked).toBe(false)
  expect(shownPath()).toBeUndefined()
  await click(toggle())
  expect(pickSaveDir).not.toHaveBeenCalled()
  expect(shownPath()).toBe('/out/成片')
})

it('默认关；没选过文件夹就打开 → 先选文件夹，取消则仍关着、什么都不写', async () => {
  await open({ enabled: false, dir: '', folderMissing: false })
  expect(toggle().checked).toBe(false)
  await click(toggle())
  expect(pickSaveDir).toHaveBeenCalledOnce()
  expect(setAutoSavePrefs).not.toHaveBeenCalled()
  expect(toggle().checked).toBe(false)
  pickSaveDir.mockResolvedValue({ dir: '/out/new' })
  await click(toggle())
  expect(setAutoSavePrefs).toHaveBeenCalledExactlyOnceWith({ enabled: true, dir: '/out/new' })
  expect(toggle().checked).toBe(true)
  expect(shownPath()).toBe('/out/new')
})

it('文件夹不在了要说出来；另选一个就不说了', async () => {
  await open({ enabled: true, dir: '/out/gone', folderMissing: true })
  expect(problem()).toBe('settings.autoSave.folderMissing')
  pickSaveDir.mockResolvedValue({ dir: '/out/new' })
  await click(host.querySelector<HTMLElement>('button')!)
  expect(problem()).toBeNull()
  expect(shownPath()).toBe('/out/new')
})

it('写不进设置 → 开关停在原样，说没改成', async () => {
  await open({ enabled: true, dir: '/out/成片', folderMissing: false })
  setAutoSavePrefs.mockRejectedValueOnce(new Error('EACCES'))
  await click(toggle())
  expect(toggle().checked).toBe(true)
  expect(problem()).toBe('settings.autoSave.saveFailed')
})

it('读失败时不显示假开关，重试读回原设置，期间不写也不选目录', async () => {
  getAutoSavePrefs.mockRejectedValueOnce(new Error('EBUSY'))
  await open({ enabled: true, dir: '/out/原目录', folderMissing: false })
  expect(problem()).toBe('settings.autoSave.readFailed')
  expect(toggle()).toBeNull()
  const retry = host.querySelector('button')!
  expect(retry.textContent).toContain('common.retry')
  await click(retry)
  expect(getAutoSavePrefs).toHaveBeenCalledTimes(2)
  expect(toggle().checked).toBe(true)
  expect(shownPath()).toBe('/out/原目录')
  expect(problem()).toBeNull()
  expect(setAutoSavePrefs).not.toHaveBeenCalled()
  expect(pickSaveDir).not.toHaveBeenCalled()
})
