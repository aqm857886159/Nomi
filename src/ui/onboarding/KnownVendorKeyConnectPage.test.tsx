// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getKnownVendor, type KnownVendor } from '../../config/knownVendors'
import i18n from '../../i18n'
import { VendorOnboardCard } from './VendorOnboardCard'
import { KnownVendorKeyConnectPage } from './KnownVendorKeyConnectPage'

const write = vi.fn()
const saved = vi.fn()
let root: Root
beforeEach(async () => {
  await i18n.changeLanguage('en')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('nomiDesktop', { modelCatalog: { upsertVendorApiKey: write } })
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function mount(directory: KnownVendor, credentialMaterialSaved = false) {
  act(() => root.render(<MantineProvider env="test">
    <KnownVendorKeyConnectPage directory={directory} vendorName="Platform" models={[]}
      credentialMaterialSaved={credentialMaterialSaved} onBack={() => {}} onSaved={saved} />
  </MantineProvider>))
}
const inputs = () => Array.from(document.querySelectorAll('input'))
function fill(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function click(label: string) {
  const button = Array.from(document.querySelectorAll('button')).find(node => node.textContent === label)
  expect(button, label).toBeDefined()
  await act(async () => button!.click())
}

it('only submits complete speech credentials and masks the saved fields', async () => {
  const directory = getKnownVendor('volcengine-speech')!
  mount(directory)
  expect(inputs().map(field => field.getAttribute('aria-label'))).toEqual(['Platform App ID', 'Platform Access Token'])
  const [id, token] = inputs()
  expect([id.type, token.type]).toEqual(['text', 'password'])
  expect(id.hasAttribute('data-model-settings-autofocus')).toBe(true)
  for (const field of directory.credentialFields!) expect(document.body.textContent).toContain(field.hint)
  fill(token, ' token ')
  await click(i18n.t('onboardingProviders.keyOnly.save'))
  expect(document.activeElement).toBe(id)
  expect(id.getAttribute('aria-invalid')).toBe('true')
  expect(token.hasAttribute('aria-invalid')).toBe(false)
  fill(token, '  ')
  fill(id, ' id ')
  await click(i18n.t('onboardingProviders.keyOnly.save'))
  expect(document.activeElement).toBe(token)
  expect(document.body.textContent).toContain(i18n.t('onboardingProviders.vendorCard.fillAllCredentials'))
  expect(write).not.toHaveBeenCalled()
  fill(token, ' token ')
  const reveal = document.querySelector<HTMLButtonElement>('button[aria-controls="' + token.id + '"]')
  expect(reveal).toBeTruthy()
  act(() => reveal!.click())
  expect(token.type).toBe('text')
  await click(i18n.t('onboardingProviders.keyOnly.save'))
  expect(write).toHaveBeenCalledExactlyOnceWith(directory.vendorKey, { apiKey: 'id:token', enabled: false })
  expect(saved).toHaveBeenCalledOnce()
  expect(inputs().every(input => input.disabled && input.type === 'password')).toBe(true)
  expect(inputs().some(input => /id|token/.test(input.value))).toBe(false)
  expect(document.querySelector('button[aria-controls]')).toBeNull()
  await click(i18n.t('onboardingProviders.keyOnly.replaceKey'))
  expect(inputs().map(field => [field.value, field.type])).toEqual([['', 'text'], ['', 'password']])
})

it('uses another platform’s labels, field order, secret flags and separator', async () => {
  mount({
    ...getKnownVendor('kie')!,
    vendorKey: 'test-platform',
    credentialJoin: '|',
    credentialFields: [
      { key: 'tenantSecret', label: 'Secret', secret: true, placeholder: '' },
      { key: 'region', label: 'Region', placeholder: '' },
      { key: 'account', label: 'Account', placeholder: '' },
    ],
  })
  expect(inputs().map(field => [field.getAttribute('aria-label'), field.type])).toEqual([
    ['Platform Secret', 'password'], ['Platform Region', 'text'], ['Platform Account', 'text'],
  ])
  const [secret, region, account] = inputs()
  fill(account, ' a ')
  fill(secret, ' s ')
  await click(i18n.t('onboardingProviders.keyOnly.save'))
  expect(document.activeElement).toBe(region)
  expect(write).not.toHaveBeenCalled()
  fill(region, ' r ')
  await click(i18n.t('onboardingProviders.keyOnly.save'))
  expect(write).toHaveBeenCalledExactlyOnceWith('test-platform', { apiKey: 's|r|a', enabled: false })
})

it('keeps a stored single key masked and allows replacing it', async () => {
  mount(getKnownVendor('kie')!, true)
  expect(inputs()).toHaveLength(1)
  expect(inputs()[0].disabled).toBe(true)
  expect(inputs()[0].type).toBe('password')
  await click(i18n.t('onboardingProviders.keyOnly.replaceKey'))
  expect(inputs()[0].value).toBe('')
  fill(inputs()[0], ' fixture ')
  await click(i18n.t('onboardingProviders.keyOnly.save'))
  expect(write).toHaveBeenCalledExactlyOnceWith('kie', { apiKey: 'fixture', enabled: false })
})

it('keeps the old credential stored and associates a rejected replacement with the inputs', async () => {
  mount(getKnownVendor('volcengine-speech')!, true)
  await click(i18n.t('onboardingProviders.keyOnly.replaceKey'))
  const [id, token] = inputs()
  fill(id, 'fixture-id')
  fill(token, 'fixture-value')
  write.mockRejectedValueOnce(new Error('401'))
  await click(i18n.t('onboardingProviders.keyOnly.save'))
  expect(saved).not.toHaveBeenCalled()
  expect(document.querySelector('[data-vendor-key-stored]')?.getAttribute('data-vendor-key-stored')).toBe('yes')
  for (const field of inputs()) {
    expect(field.disabled).toBe(false)
    expect(field.getAttribute('aria-invalid')).toBe('true')
    const descriptions = field.getAttribute('aria-describedby')!.split(' ').map(id => document.getElementById(id)?.textContent)
    expect(descriptions.join(' ')).toContain('401')
  }
})

it('validates the same fields when replacing from the connected detail card', async () => {
  const directory = getKnownVendor('volcengine-speech')!
  act(() => root.render(<MantineProvider env="test">
    <VendorOnboardCard directory={directory} vendorName="Platform" baseUrl="" hasApiKey
      models={[]} detailMode onChanged={saved} />
  </MantineProvider>))
  await click(i18n.t('onboardingProviders.vendorCard.replace'))
  const [id, token] = inputs()
  fill(id, ' card ')
  await click(i18n.t('onboardingProviders.vendorCard.unlock'))
  expect(document.activeElement).toBe(token)
  expect(write).not.toHaveBeenCalled()
  fill(token, ' value ')
  await click(i18n.t('onboardingProviders.vendorCard.unlock'))
  expect(write).toHaveBeenCalledExactlyOnceWith(directory.vendorKey, { apiKey: 'card:value', enabled: false })
})

it('starts with fresh fields when the open page switches platforms', async () => {
  const directory = getKnownVendor('volcengine-speech')!
  mount(directory)
  const [id, token] = inputs()
  fill(id, 'first-platform')
  fill(token, 'first-fixture')
  act(() => document.querySelector<HTMLButtonElement>('button[aria-controls="' + token.id + '"]')!.click())
  mount({ ...directory, vendorKey: 'second-platform' })
  expect(inputs().map(field => [field.value, field.type])).toEqual([['', 'text'], ['', 'password']])
  expect(write).not.toHaveBeenCalled()
})
