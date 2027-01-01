// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { NOMI_OPEN_APIMART_CONNECT_EVENT, openApimartConnect, openApimartConnectForShot } from '../../../ui/onboarding/apimartConnectRoute'
import InlineParameterBar from './InlineParameterBar'
import { EmptyModelCatalogControl } from './InlineParameterBarParts'

it.each(['catalog_empty', 'kind_empty'] as const)('opens APIMart directly with the model picker hidden (%s)', async status => {
  const container = document.createElement('div')
  const root = createRoot(container)
  const connect = vi.fn()
  const settings = vi.fn()
  window.addEventListener(NOMI_OPEN_APIMART_CONNECT_EVENT, connect)
  window.addEventListener('nomi-open-settings', settings)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  try {
    await act(async () => root.render(<MantineProvider env="test">
      <EmptyModelCatalogControl status={status} hideModel wrap={false} options={[]} onModelPick={vi.fn()} />
    </MantineProvider>))
    await act(async () => container.querySelector('button')!.click())
    expect(connect).toHaveBeenCalledTimes(1)
    expect(settings).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener(NOMI_OPEN_APIMART_CONNECT_EVENT, connect)
    window.removeEventListener('nomi-open-settings', settings)
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it('空目录的连接按钮和模型菜单各交接同一张卡一次；通用入口不带上一张卡的词', async () => {
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const shot = { kind: 'image' as const, prompt: '玻璃窗的倒影', price: { rowId: 'card', request: null } }
  const received: unknown[] = []
  const receive = (event: Event) => { received.push((event as CustomEvent).detail) }
  window.addEventListener(NOMI_OPEN_APIMART_CONNECT_EVENT, receive)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  const hadScrollIntoView = 'scrollIntoView' in Element.prototype
  Element.prototype.scrollIntoView ??= () => undefined
  try {
    await act(async () => root.render(<MantineProvider env="test">
      <InlineParameterBar modelOptions={[]} modelCatalogStatus={{ status: 'kind_empty', message: '' }}
        renderedControls={[]} selectedModelOption={null} archetype={null} meta={{}}
        onModelChange={vi.fn()} onCatalogControlChange={vi.fn()} onParameterControlChange={vi.fn()}
        footer={{ send: { ariaLabel: 'gen', disabled: true, onClick: vi.fn() }, onConnectModel: () => openApimartConnectForShot(shot) }} />
    </MantineProvider>))
    await act(async () => container.querySelector<HTMLButtonElement>('[data-composer-connect]')!.click())
    const model = i18n.t('generationCommon.parameters.model')
    await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${model}"]`)!.click())
    await act(async () => document.querySelector<HTMLElement>('[data-nomi-select-option-label]')!.click())
    openApimartConnect()
    expect(received).toEqual([shot, shot, null])
  } finally {
    window.removeEventListener(NOMI_OPEN_APIMART_CONNECT_EVENT, receive)
    await act(async () => root.unmount())
    if (!hadScrollIntoView) Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    container.remove()
    vi.unstubAllGlobals()
  }
})
