// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { expect, it, vi } from 'vitest'
import { NOMI_OPEN_APIMART_CONNECT_EVENT } from '../../../ui/onboarding/apimartConnectRoute'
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
