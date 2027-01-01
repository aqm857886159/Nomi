// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { CatalogConnectionStatus } from '../../../electron/shared/contracts/modelAccessCapabilities'
import { applyPushedCatalogSnapshot, resetCatalogStoreForTests } from '../../config/modelCatalogCache'
import { useOnboardingDrawerCatalog } from './useOnboardingDrawerCatalog'
import type { DreaminaStatus } from './DreaminaMemberCard'

it('updates a mounted drawer between ready catalog snapshots even when Dreamina probe completes late', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let resolveProbe!: (status: DreaminaStatus) => void
  const status = vi.fn(() => new Promise<DreaminaStatus>((resolve) => { resolveProbe = resolve }))
  vi.stubGlobal('nomiDesktop', { modelCatalog: {}, dreamina: { status } })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  let revision = 0
  const publish = (connectionStatus: CatalogConnectionStatus) => {
    expect(applyPushedCatalogSnapshot({
      revision: ++revision,
      vendors: [{ key: 'dreamina', name: 'Dreamina', enabled: true, authType: 'none', connectionStatus }],
      models: [],
      mappings: [],
    })).toBe('applied')
  }
  function Probe() {
    const { dreaminaStatus, vendorMeta, loaded } = useOnboardingDrawerCatalog()
    return <output>{JSON.stringify([loaded, vendorMeta.get('dreamina')?.connectionStatus, dreaminaStatus?.connectionStatus])}</output>
  }
  try {
    act(() => {
      publish('checking')
      root.render(<Probe />)
    })
    expect(host.textContent).toBe('[true,"checking","checking"]')
    act(() => publish('ready'))
    expect(host.textContent).toBe('[true,"ready","ready"]')
    act(() => publish('unreachable'))
    expect(host.textContent).toBe('[true,"unreachable","unreachable"]')

    await act(async () => resolveProbe({
      installed: true, loggedIn: true, notMaestroVip: false, totalCredit: null, vipLevel: '',
    }))
    expect(host.textContent).toBe('[true,"unreachable","unreachable"]')
    act(() => publish('unknown'))
    expect(host.textContent).toBe('[true,"unknown","unknown"]')
    expect(status).toHaveBeenCalledTimes(1)
  } finally {
    act(() => root.unmount())
    host.remove()
    resetCatalogStoreForTests()
    vi.unstubAllGlobals()
  }
})
