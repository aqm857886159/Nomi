// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getKnownVendor, type KnownVendor } from '../../config/knownVendors'
import i18n from '../../i18n'
import { VendorOnboardCard } from './VendorOnboardCard'
import { KnownVendorKeyConnectPage } from './KnownVendorKeyConnectPage'
import { CustomVendorManage } from './CustomVendorManage'
import { OnboardingWizard } from './OnboardingWizard'
import { confirmAndDeleteVendor } from './vendorDeleteAction'

const confirmDialog = vi.hoisted(() => vi.fn())
vi.mock('../../design', async importOriginal => ({
  ...await importOriginal<typeof import('../../design')>(),
  confirmDialog,
}))

const write = vi.fn()
const saved = vi.fn()
const privateValue = 'fixture-key-PRIVATE'
const rejected = () => { throw new Error(privateValue) }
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
  write.mockRejectedValueOnce(new Error('401 Unauthorized ' + privateValue))
  await click(i18n.t('onboardingProviders.keyOnly.save'))
  expect(saved).not.toHaveBeenCalled()
  expect(document.querySelector('[data-vendor-key-stored]')?.getAttribute('data-vendor-key-stored')).toBe('yes')
  for (const field of inputs()) {
    expect(field.disabled).toBe(false)
    expect(field.getAttribute('aria-invalid')).toBe('true')
    const descriptions = field.getAttribute('aria-describedby')!.split(' ').map(id => document.getElementById(id)?.textContent)
    expect(descriptions.join(' ')).toContain(i18n.t('generationCommon.observability.error.auth.reason'))
    expect(descriptions.join(' ')).not.toContain(privateValue)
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

function mountCard(custom: boolean, connected: boolean, catalog: object) {
  vi.stubGlobal('nomiDesktop', { modelCatalog: catalog })
  const props = { vendorName: 'Platform', hasApiKey: connected, baseUrl: 'https://fixture.invalid', onChanged: saved }
  act(() => root.render(<MantineProvider env="test">
    {custom ? <CustomVendorManage {...props} vendorKey="custom" modelCount={1} fieldLossNoticeAt="2026-10-01" />
      : <VendorOnboardCard {...props} directory={getKnownVendor('kie')!} models={[]} detailMode />}
  </MantineProvider>))
}

function expectFeedback(heading: string) {
  expect(document.body.textContent).not.toContain(privateValue)
  expect(document.body.textContent).toContain(heading)
  expect(saved).not.toHaveBeenCalled()
}

it.each([true, false])('does not publish a failed credential write (custom=%s)', async custom => {
  mountCard(custom, true, { upsertVendorApiKey: rejected })
  await click(i18n.t('onboardingProviders.vendorCard.replace'))
  fill(inputs()[0], privateValue)
  await click(i18n.t(custom ? 'onboardingProviders.vendorCard.save' : 'onboardingProviders.vendorCard.unlock'))
  expectFeedback(i18n.t('modelSetup.saveFailed'))
  await click(i18n.t('common.cancel'))
  expect(document.body.textContent).not.toContain(i18n.t('modelSetup.saveFailed'))
  await click(i18n.t('onboardingProviders.vendorCard.replace'))
  expect(inputs()[0].value).toBe('')
})

it.each([true, false])('distinguishes cancellation from a refused disconnect (custom=%s)', async custom => {
  const clearVendorApiKey = vi.fn(rejected)
  mountCard(custom, true, { clearVendorApiKey })
  confirmDialog.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const label = i18n.t('onboardingProviders.vendorCard.disconnect')
  await click(label)
  expect(clearVendorApiKey).not.toHaveBeenCalled()
  expect(document.body.textContent).not.toContain(i18n.t('onboardingProviders.failure.disconnect'))
  await click(label)
  expect(clearVendorApiKey).toHaveBeenCalledOnce()
  expectFeedback(i18n.t('onboardingProviders.failure.disconnect'))
})

it('keeps local address validation and hides rejected address details', async () => {
  const upsertVendor = vi.fn(rejected)
  mountCard(true, true, { upsertVendor })
  await click(i18n.t('onboardingProviders.customVendor.editAddress'))
  fill(inputs()[0], 'incomplete')
  await click(i18n.t('onboardingProviders.vendorCard.save'))
  expectFeedback(i18n.t('onboardingProviders.vendorCard.invalidAddress'))
  expect(upsertVendor).not.toHaveBeenCalled()
  fill(inputs()[0], 'https://fixture.invalid/new')
  await click(i18n.t('onboardingProviders.vendorCard.save'))
  expect(upsertVendor).toHaveBeenCalledExactlyOnceWith({ key: 'custom', baseUrlHint: 'https://fixture.invalid/new' })
  expectFeedback(i18n.t('modelSetup.saveFailed'))
})

it('retains the field-loss notice after a refused acknowledgement', async () => {
  mountCard(true, true, { upsertVendor: rejected })
  await click(i18n.t('runtime.design.gotIt'))
  expect(document.querySelector('[data-vendor-field-loss-notice]')).toBeTruthy()
  expectFeedback(i18n.t('modelSetup.saveFailed'))
})

it('returns a safe delete failure only after confirming, never for cancel', async () => {
  const deleteVendor = vi.fn(rejected)
  vi.stubGlobal('nomiDesktop', { modelCatalog: { deleteVendor } })
  const args = { vendorKey: 'custom', vendorName: 'Platform', modelCount: 1, onChanged: saved }
  confirmDialog.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  expect(await confirmAndDeleteVendor(args)).toEqual({ deleted: false })
  expect(deleteVendor).not.toHaveBeenCalled()
  const result = await confirmAndDeleteVendor(args)
  expect(deleteVendor).toHaveBeenCalledExactlyOnceWith('custom')
  expect(result.deleted).toBe(false)
  expect(result.error).not.toContain(privateValue)
  expect(result.error).toContain(i18n.t('onboardingProviders.drawer.deleteVendorDialog.failed'))
  expect(result.error).toContain(i18n.t('generationCommon.production.description.submissionUnknown'))
  expect(saved).not.toHaveBeenCalled()
})

const session = { config: { name: 'Example', baseUrl: 'https://fixture.invalid' }, revision: 6, stage: 'needs_credential' }
async function mountWizard(onboarding: object, handoff = false) {
  const close = vi.fn()
  vi.stubGlobal('nomiDesktop', { onboarding })
  await act(async () => root.render(<MantineProvider env="test">
    <OnboardingWizard opened presentation="page" onClose={close} onConnectionConfigured={saved}
      initialPreset="custom" integrationSessionId={handoff ? 's1' : undefined} />
  </MantineProvider>))
  if (!handoff) {
    fill(inputs()[0], session.config.name)
    fill(inputs()[1], session.config.baseUrl)
  }
  fill(document.querySelector<HTMLInputElement>('input[type="password"]')!, privateValue)
  await click(i18n.t('modelSetup.saveConnection'))
  return close
}

it.each(['rejected', 'returned', 'credential'])('hides private connection failures with one save title (%s)', async source => {
  const close = await mountWizard({
    integrationSessionGet: async () => session,
    integrationSessionSaveCredential: rejected,
    httpConnectionConfigure: source === 'rejected' ? rejected : async () => ({ ok: false, error: privateValue }),
  }, source === 'credential')
  expectFeedback(i18n.t('generationCommon.production.description.submissionUnknown'))
  expect(document.querySelector('[role="alert"]')?.textContent?.split(i18n.t('modelSetup.saveFailed'))).toHaveLength(2)
  expect(close).not.toHaveBeenCalled()
})

it('reports the local session state and cannot save credentials to a retired handoff', async () => {
  const saveCredential = vi.fn()
  await mountWizard({ integrationSessionGet: async () => ({ ...session, stage: 'configured' }),
    integrationSessionSaveCredential: saveCredential }, true)
  expectFeedback(i18n.t('modelSetup.integrationUnavailable'))
  expect(saveCredential).not.toHaveBeenCalled()
})

it('still recognizes the existing generic connection failure without a field code', async () => {
  await mountWizard({ httpConnectionConfigure: async () => ({ ok: false, error: 'Connection configuration failed' }) })
  expectFeedback(i18n.t('modelSetup.saveFailedHint'))
})

it.each([
  ['api-key-missing', 'onboardingProviders.vendorCard.pasteApiKeyFirst'],
  ['base-url-invalid', 'onboardingProviders.vendorCard.invalidAddress'],
  ['proxy-url-invalid', 'modelSetup.invalidProxyUrl'],
  ['CREDENTIAL_MISSING', 'modelSetup.existingConnectionError.CREDENTIAL_MISSING'],
  ['NO_MODELS_SELECTED', 'modelSetup.existingConnectionError.NO_MODELS_SELECTED'],
  ['request-header-invalid', 'generationCommon.observability.error.requestHeaderInvalid.hint'],
  ['constructor', 'generationCommon.production.description.submissionUnknown'],
] as const)('retains only the local field advice for %s', async (validation, key) => {
  await mountWizard({ httpConnectionConfigure: async () => ({ ok: false, validation, error: privateValue }) })
  expectFeedback(i18n.t(key))
})

it('does not initiate a credential write after leaving during the revision read', async () => {
  let finish!: (value: typeof session) => void
  const get = vi.fn().mockResolvedValueOnce(session).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const saveCredential = vi.fn()
  const close = await mountWizard({ integrationSessionGet: get, integrationSessionSaveCredential: saveCredential }, true)
  act(() => root.render(null))
  await act(async () => finish(session))
  expect(saveCredential).not.toHaveBeenCalled()
  expect(saved).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
})

it('does not close the next page when a credential save completes after leaving', async () => {
  let finish!: () => void
  const saveCredential = vi.fn(() => new Promise<void>(resolve => { finish = resolve }))
  const close = await mountWizard({ integrationSessionGet: async () => session, integrationSessionSaveCredential: saveCredential }, true)
  expect(saveCredential).toHaveBeenCalledExactlyOnceWith({ sessionId: 's1', expectedRevision: 6, apiKey: privateValue })
  act(() => root.render(null))
  await act(async () => finish())
  expect(saved).toHaveBeenCalledOnce()
  expect(close).not.toHaveBeenCalled()
})
