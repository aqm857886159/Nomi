// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { ComfyuiLocalCard } from './ComfyuiLocalCard'
import { CodexLocalImageCard } from './CodexLocalImageCard'
import { connectionHomeStatus } from './modelSettingsHomeState'
import { LocalModelCard } from './LocalModelCard'

const first = 'http://127.0.0.1:1234/v1'
const second = 'http://127.0.0.1:11434/v1'
const onChanged = vi.fn()
let root: Root
let host: HTMLDivElement

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function click(key: string) {
  const button = Array.from(host.querySelectorAll('button')).find((element) => element.textContent?.trim() === i18n.t(key))
  expect(button).toBeDefined()
  act(() => button?.click())
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: true }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  await i18n.changeLanguage('en')
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

function render(card: React.ReactElement | null) {
  return act(async () => root.render(<MantineProvider env="test">{card}</MantineProvider>))
}

it('keeps the latest ComfyUI result when an older request for the same address finishes last', async () => {
  const old = deferred<{ ok: true; summary: string }>()
  const probe = vi.fn()
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce({ ok: true, summary: 'Middle instance' })
    .mockResolvedValueOnce({ ok: true, summary: 'Current instance' })
  vi.stubGlobal('nomiDesktop', { modelCatalog: { probeComfyui: probe } })
  const card = (baseUrl: string) => <ComfyuiLocalCard enabled baseUrl={baseUrl} models={[]} onChanged={onChanged} detailMode />
  await render(card(first))
  await render(card(second))
  await render(card(first))
  await act(async () => old.resolve({ ok: true, summary: 'Old instance' }))
  expect(host.textContent).toContain('Current instance')
  expect(host.textContent).not.toContain('Old instance')
})

it('does not save a ComfyUI address when an enable probe settles after unmount', async () => {
  const old = deferred<{ ok: true; summary: string }>()
  const upsertVendor = vi.fn()
  vi.stubGlobal('nomiDesktop', { modelCatalog: { probeComfyui: () => old.promise, upsertVendor } })
  await render(<ComfyuiLocalCard enabled={false} baseUrl={first} models={[]} onChanged={onChanged} detailMode />)
  click('onboardingProviders.comfyLocal.enableButton')
  await render(null)
  await act(async () => old.resolve({ ok: true, summary: 'Old instance' }))
  expect(upsertVendor).not.toHaveBeenCalled()
})

it('does not show an old endpoint result for the same local model after a connection change', async () => {
  const old = deferred<{ verdict: 'agent' }>()
  const probeLocalTextCapability = vi.fn()
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce({ verdict: 'chat-only' })
  vi.stubGlobal('nomiDesktop', { modelCatalog: {
    probeLocalTextEndpoints: async () => ({ hits: [{ id: 'lmstudio', label: 'LM Studio', baseUrl: first, models: ['same'] }] }),
    upsertVendor: vi.fn(), upsertModel: vi.fn(), probeLocalTextCapability,
  } })
  const models = [{ modelKey: 'same', labelZh: 'same', enabled: true }]
  const card = (baseUrl: string, enabled = true) => {
    const props = { baseUrl, enabled, models: enabled ? models : [], onChanged, detailMode: true }
    return <LocalModelCard {...props} />
  }
  await render(card('', false))
  click('onboardingProviders.localModel.connect')
  expect(probeLocalTextCapability).toHaveBeenCalledWith({ baseUrl: first, modelId: 'same' })
  await render(card(first))
  await render(card(second))
  await render(card(first))
  await act(async () => old.resolve({ verdict: 'agent' }))
  expect(host.textContent).toContain(i18n.t('onboardingProviders.localModel.capability.unknown'))
  expect(host.textContent).not.toContain(i18n.t('onboardingProviders.localModel.capability.agent'))
  await render(card(second))
  click('onboardingProviders.localModel.connect')
  await render(card(first))
  expect(host.textContent).toContain(i18n.t('onboardingProviders.localModel.capability.chatOnly'))
})

it('keeps the Codex off switch without promising generation after login is lost', async () => {
  vi.stubGlobal('nomiDesktop', { modelCatalog: { upsertVendor: vi.fn() } })
  const card = (ready: boolean) => {
    const availability = ready ? { usable: true } as const : { usable: false, reason: 'connection_required' } as const
    const modelStatus = connectionHomeStatus({ models: [{ availability }] })
    return <CodexLocalImageCard enabled modelStatus={modelStatus} onChanged={onChanged} detailMode />
  }
  await render(card(true))
  expect(host.textContent).toContain(i18n.t('onboardingProviders.codexImage.readyTitle'))
  await render(card(false))
  expect(host.textContent).not.toContain(i18n.t('onboardingProviders.codexImage.readyTitle'))
  expect(host.textContent).toContain(i18n.t('onboardingProviders.codexImage.turnOff'))
  expect(host.querySelector('[data-model-status="notConnected"]')).not.toBeNull()
})

it('keeps saved local rows manageable but counts only the models actually served', async () => {
  vi.stubGlobal('nomiDesktop', { modelCatalog: { upsertVendor: vi.fn(), probeLocalTextEndpoints: async () => ({ hits: [] }) } })
  const offline = { modelKey: 'old', labelZh: 'Missing Model', enabled: true, availability: { usable: false, reason: 'connection_required' } as const }
  const online = { modelKey: 'present', labelZh: 'Present Model', enabled: true, availability: { usable: true } as const }
  await render(<LocalModelCard enabled baseUrl={first} models={[offline, online]} onChanged={onChanged} detailMode />)
  expect(host.querySelectorAll('[data-model-status="ready"]')).toHaveLength(2)
  expect(host.querySelectorAll('[data-model-status="notConnected"]')).toHaveLength(1)
  await render(<LocalModelCard enabled baseUrl={first} models={[offline]} onChanged={onChanged} detailMode />)
  expect(host.querySelector('[data-model-status="ready"]')).toBeNull()
  expect(host.querySelectorAll('[data-model-status="notConnected"]')).toHaveLength(2)
  expect(host.textContent).toContain(offline.labelZh)
  expect(host.textContent).toContain(i18n.t('onboardingProviders.localModel.disconnect'))
})
