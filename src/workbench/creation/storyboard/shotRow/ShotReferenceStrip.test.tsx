// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { expect, it, vi } from 'vitest'
import { TooltipProvider } from '../../../../design'
import ShotReferenceStrip from './ShotReferenceStrip'

it('shows the four saved character references without a model and allows removing one', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const bindings = ['headshot', 'full-body', 'expressions', 'turnaround'].map(name => ({
    url: `https://example.test/${name}.webp`,
    name,
  }))
  const onRemove = vi.fn()
  try {
    await act(async () => {
      root.render(
        <MantineProvider env="test"><TooltipProvider>
          <ShotReferenceStrip mode={null} bindings={{ image_ref: bindings }} showAllBindings
            onEdit={() => null} onRemove={onRemove} canSwitchMode={false}
            notice={{ message: null, show: vi.fn(), showRefused: vi.fn(), clear: vi.fn() }}
            layout={{ placement: 'below', width: 240 }} />
        </TooltipProvider></MantineProvider>,
      )
    })
    expect([...host.querySelectorAll('[data-storyboard-ref-thumb]')].map(tile => tile.getAttribute('title')))
      .toEqual(bindings.map(binding => binding.name))
    expect(host.querySelector('[data-storyboard-ref-add]')).toBeNull()
    const remove = host.querySelector<HTMLButtonElement>('[data-storyboard-ref-thumb="3"] [data-asset-tile-remove]')
    expect(remove).toBeTruthy()
    await act(async () => { remove?.click() })
    expect(onRemove).toHaveBeenCalledWith('image_ref', bindings[2]?.url)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
