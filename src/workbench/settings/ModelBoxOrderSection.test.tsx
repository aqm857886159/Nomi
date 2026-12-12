// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'
import { zhRuntime } from '../../i18n/locales/runtime'
import { ModelBoxOrderSection } from './ModelBoxOrderSection'

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('ModelBoxOrderSection', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    notifyModelOptionsRefresh('all')
    container = document.createElement('div')
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    delete (window as { nomiDesktop?: unknown }).nomiDesktop
    vi.unstubAllGlobals()
  })

  it('加载中或目录读取失败时不整块藏成 null，而是诚实显示读取中或失败原因', async () => {
    window.nomiDesktop = {
      modelCatalog: {
        listModels: () => new Promise(() => {}),
        listVendors: () => new Promise(() => {}),
        health: () => new Promise(() => {}),
        listMappings: async () => [],
      },
    } as unknown as Window['nomiDesktop']

    await act(async () => { root.render(<ModelBoxOrderSection />) })
    expect(container.querySelector('[data-model-box-order="loading"]')).not.toBeNull()
    expect(container.textContent).toContain(zhRuntime.modelCatalog.loading)

    window.nomiDesktop = {
      modelCatalog: {
        listModels: async () => { throw new Error('catalog ipc failed') },
        listVendors: async () => [],
        health: async () => ({
          ok: true,
          counts: { vendors: 0, enabledVendors: 0, models: 0, enabledModels: 0, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 },
          byKind: [],
          issues: [],
        }),
        listMappings: async () => [],
      },
    } as unknown as Window['nomiDesktop']
    await act(async () => { notifyModelOptionsRefresh('all') })
    await flushMicrotasks()
    expect(container.querySelector('[data-model-box-order="error"]')).not.toBeNull()
    expect(container.textContent).toContain('catalog ipc failed')

    window.nomiDesktop = {
      modelCatalog: {
        listModels: async () => [],
        listVendors: async () => [],
        health: async () => ({
          ok: false,
          counts: { vendors: 0, enabledVendors: 0, models: 0, enabledModels: 0, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 },
          byKind: [],
          issues: [{ code: 'catalog_empty', severity: 'error', message: 'empty' }],
        }),
        listMappings: async () => [],
      },
    } as unknown as Window['nomiDesktop']
    await act(async () => { notifyModelOptionsRefresh('all') })
    await flushMicrotasks()
    expect(container.innerHTML).toBe('')
  })
})
