// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { notifications, notificationsStore } from '@mantine/notifications'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { ApimartConnectPage } from './ApimartConnectPage'
import { ApimartConnectedHint } from './ApimartConnectedHint'
import { APIMART_REGISTER_URL } from './apimartConnectRoute'
import { presentConnectionStatus } from '../../../electron/shared/modelStatusPresentation'
import { ModelAccountCard } from './ModelAccountCard'
import { getKnownVendor } from '../../config/knownVendors'

let root: Root
const save = vi.fn()
const recheck = vi.fn()
const modelAccount = vi.fn()
const back = vi.fn()
const balance = (remainCredits: number) => ({ remainCredits, reportedBalance: null, unlimited: false })
const received = (account: number, quota: number) => ({
  status: 'received', checkedKeyId: 'original', accountBalance: balance(account), keyQuota: balance(quota),
})

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: true }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('nomiDesktop', {
    modelCatalog: { upsertVendorApiKey: save, recheckApimartBalance: recheck },
    onboarding: { modelAccount },
  })
  vi.spyOn(window, 'open').mockReturnValue(null)
  await i18n.changeLanguage('en')
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(async () => {
  act(() => root.unmount())
  notifications.clean()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  await i18n.changeLanguage('zh-CN')
})

async function submit(result: unknown) {
  save.mockResolvedValue(result)
  recheck.mockResolvedValue(result)
  await act(async () => root.render(<MantineProvider env="test">
    <ApimartConnectPage originLabel="Projects" onBack={vi.fn()} onSaved={back} />
    <ApimartConnectedHint />
  </MantineProvider>))
  const input = document.querySelector<HTMLInputElement>('#apimart-connect-key-input')!
  const enter = () => act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
  input.value = 'sk-loopback'
  await enter()
  expect(input.value).toBe('')
  expect(save).toHaveBeenCalledOnce()
  return enter
}

function clickExternal(button: HTMLElement, path: string) {
  expect(button).toBeTruthy()
  act(() => { button.click(); button.click() })
  expect(window.open).toHaveBeenCalledOnce()
  expect(window.open).toHaveBeenCalledWith(`https://apimart.ai${path}${new URL(APIMART_REGISTER_URL).search}`, '_blank', 'noopener')
}

it.each([
  ['zh-CN', '额度为 0'],
  ['en', 'limit is 0'],
])('shows actionable Key quota recovery in %s and rechecks the saved key', async (locale, reason) => {
  await i18n.changeLanguage(locale)
  const enter = await submit(received(52, 0))
  const section = document.querySelector('[data-apimart-key-section]')!
  expect(section.textContent).toContain(reason)
  const button = (label: string) => Array.from(section.querySelectorAll('button')).find(b => b.textContent === label)!
  clickExternal(button(i18n.t('modelSetup.apimartVerification.manageKey')), '/keys')
  await act(async () => button(i18n.t('modelSetup.apimartVerification.recheck')).click())
  expect(recheck).toHaveBeenCalledOnce()
  recheck.mockResolvedValue(received(52, 5))
  await enter()
  expect(recheck).toHaveBeenCalledTimes(2)
  expect(save).toHaveBeenCalledOnce()
  act(() => { vi.advanceTimersByTime(450) })
  expect(back).toHaveBeenCalledOnce()
  expect(document.querySelector('[data-apimart-connected]')?.textContent).toContain('52')
  expect(notificationsStore.getState().notifications).toHaveLength(0)
})

it('opens the same debounced key management page for a rejected key', async () => {
  await submit({ status: 'invalid', checkedKeyId: 'original' })
  clickExternal(document.querySelector('[data-apimart-key-error="invalid"] button')!, '/keys')
})

it('rechecks topup on empty Enter and debounces billing', async () => {
  const enter = await submit(received(0, 5))
  await enter()
  expect(recheck).toHaveBeenCalledOnce()
  expect(save).toHaveBeenCalledOnce()
  clickExternal(document.querySelector('[data-apimart-topup] [data-decision-group] > :last-child button')!, '/billing')
})

it.each([
  ['zh-CN', 'Key 已保存，余额暂时无法读取'],
  ['en', 'Key saved, balance temporarily unavailable'],
])('announces the saved key on return when both readings are missing (%s)', async (locale, message) => {
  await i18n.changeLanguage(locale)
  await submit({ status: 'received', checkedKeyId: 'original', accountBalance: null, keyQuota: null })
  act(() => { vi.advanceTimersByTime(450) })
  expect(back).toHaveBeenCalledOnce()
  const notices = notificationsStore.getState().notifications
  expect(notices).toHaveLength(1)
  expect(renderToStaticMarkup(<>{notices[0].message}</>)).toContain(message)
  expect(document.querySelector('[data-apimart-connected]')).toBeNull()
})

it.each(['amount', 'stale', 'error'])('keeps billing accessible for account state %s', async state => {
  if (state === 'error') modelAccount.mockRejectedValue(new Error('offline'))
  else modelAccount.mockResolvedValue({
    accountCredits: null, reportedBalance: 0.75, accountStaleSince: state === 'stale' ? 123456 : null, unlimited: true,
  })
  await act(async () => root.render(<MantineProvider env="test">
    <ModelAccountCard vendor="apimart" platform={getKnownVendor('apimart')!.home!} status={presentConnectionStatus({ signedInAccount: true, models: [] })} name="APIMart" onReplaceKey={vi.fn()} onAddress={vi.fn()}
      onManage={vi.fn()} onDisconnect={vi.fn()} onUsage={vi.fn()} readOnly={false} />
  </MantineProvider>))
  const row = document.querySelector('[data-model-account-balance-row]')!
  expect(row.querySelector('strong')?.textContent).toBe(state === 'error' ? 'Unavailable' : '0.75 (unit unavailable)')
  const retry = Array.from(row.querySelectorAll('button')).find(b => b.textContent === 'Retry')
  expect(Boolean(retry)).toBe(state !== 'amount')
  const topup = row.querySelector<HTMLAnchorElement>('a')!
  expect(topup.textContent).toBe('Top up')
  clickExternal(topup, '/billing')
  if (retry) {
    await act(async () => retry.click())
    expect(modelAccount).toHaveBeenLastCalledWith('apimart', true)
  }
})
