// @vitest-environment jsdom
// 目标：愿意先试的人在「关于」里打开抢先体验，当场就去看有没有新版；装上以后退得回来；预览版和网页里没有这个开关。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EMPTY_UPDATE_MEMORY, UPDATER_INITIAL_STATE, type UpdaterState } from '../../../electron/shared/updateReminder'
import i18n from '../../i18n'
import { resetUpdateStoreForTests } from '../../ui/app-shell/updateStore'
import { AboutSection } from './AboutSection'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
let root: ReturnType<typeof createRoot>
const toggle = () => document.querySelector<HTMLInputElement>('[data-about-early-access] input')
const rollback = () => document.querySelector<HTMLElement>('[data-about-rollback]')

async function open(options: { state?: Partial<UpdaterState>; memory?: Partial<typeof EMPTY_UPDATE_MEMORY>; preview?: boolean } = {}) {
  let memory = { ...EMPTY_UPDATE_MEMORY, ...options.memory }
  const update = {
    appInfo: async () => ({ version: '0.26.0', platform: 'win32', arch: 'x64', canAutoInstall: true, canCheckUpdates: !options.preview }),
    snapshot: async () => ({ state: { ...UPDATER_INITIAL_STATE, ...options.state }, memory }),
    onEvent: () => () => {},
    check: vi.fn(async () => ({ ok: true })),
    setEarlyAccess: vi.fn(async (earlyAccess: boolean) => (memory = { ...memory, earlyAccess })),
    openRollback: vi.fn(async () => (memory = { ...memory, earlyAccess: false })),
  }
  Object.assign(window, { nomiDesktop: { update } })
  await act(async () => root.render(<MantineProvider><AboutSection onClose={() => {}} /></MantineProvider>))
  return update
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  resetUpdateStoreForTests()
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
  Reflect.deleteProperty(window, 'nomiDesktop')
  vi.unstubAllGlobals()
})

it('打开：记住，并且当场去看一次；关掉：只记住', async () => {
  const update = await open()
  expect(toggle()!.checked).toBe(false)
  expect(rollback()).toBeNull()
  await act(async () => toggle()!.click())
  expect(update.setEarlyAccess).toHaveBeenLastCalledWith(true)
  expect(toggle()!.checked).toBe(true)
  expect(update.check).toHaveBeenCalledOnce()
  await act(async () => toggle()!.click())
  expect(toggle()!.checked).toBe(false)
  expect(update.check).toHaveBeenCalledOnce()
})

it('正在下载时打开：不打断下载', async () => {
  const update = await open({ state: { phase: 'downloading', percent: 40, latestVersion: '0.27.0' } })
  await act(async () => toggle()!.click())
  expect(toggle()!.checked).toBe(true)
  expect(update.check).not.toHaveBeenCalled()
})

it('有上一版可退：点一下打开那一版的安装包，开关也跟着关上', async () => {
  const update = await open({ memory: { earlyAccess: true, rollbackVersion: '0.25.1' } })
  expect(rollback()!.textContent).toContain(i18n.t('about.rollback', { version: '0.25.1' }))
  await act(async () => (rollback()!.closest('button') ?? rollback()!.querySelector('button') ?? rollback()!).click())
  expect(update.openRollback).toHaveBeenCalledOnce()
  expect(toggle()!.checked).toBe(false)
})

it('预览版不收更新：没有这个开关', async () => {
  await open({ preview: true })
  expect(document.body.textContent).toContain(i18n.t('about.previewUpdatesDisabled'))
  expect(toggle()).toBeNull()
})
