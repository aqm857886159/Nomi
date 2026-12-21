import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer } from '../ai/v4/testReactRenderer'

const mockState = vi.hoisted(() => ({
  list: vi.fn(),
  listener: null as (() => void) | null,
  unsubscribe: vi.fn(),
  push: vi.fn(),
  remove: vi.fn(),
}))

vi.mock('../../i18n', () => ({
  default: { t: (key: string, params?: Record<string, string>) => `${key}:${params?.name ?? ''}` },
}))
vi.mock('../../ui/toast', () => ({
  useToastStore: {
    getState: () => ({
      push: mockState.push,
      remove: mockState.remove,
    }),
  },
}))

import { useIntegrationSelfCheckNotice } from './useIntegrationSelfCheckNotice'

function Host(): null {
  useIntegrationSelfCheckNotice()
  return null
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('useIntegrationSelfCheckNotice', () => {
  let renderer: ReturnType<typeof createReactTestRenderer>

  beforeEach(() => {
    mockState.list.mockReset()
    mockState.listener = null
    mockState.unsubscribe.mockReset()
    mockState.push.mockReset()
    mockState.remove.mockReset()
    vi.stubGlobal('window', {
      nomiDesktop: {
        onboarding: {
          integrationHandoffList: mockState.list,
          integrationHandoffSubscribe: (fn: () => void) => {
            mockState.listener = fn
            return mockState.unsubscribe
          },
        },
      },
      dispatchEvent: vi.fn(),
    })
    renderer = createReactTestRenderer({
      createInstance: () => ({}),
      commitUpdate: () => {},
    })
  })

  afterEach(() => {
    renderer.close()
    vi.unstubAllGlobals()
  })

  it('removes the background notice toast once the verification handoff leaves the queue', async () => {
    mockState.list.mockResolvedValueOnce([
      {
        requestId: 'req-zombie-1',
        target: 'verification',
        sessionId: 'sess-1',
        revision: 1,
        ownerClientId: 'nomi',
        createdAt: '2026-12-21T00:00:00.000Z',
        display: { name: 'Local ComfyUI' },
      },
    ])
    renderer.render(<Host />)
    await tick()
    renderer.flushPassiveEffects()
    await tick()

    expect(mockState.push).toHaveBeenCalledWith(expect.objectContaining({
      id: 'integration-confirm:req-zombie-1',
      reason: 'pending-confirmation',
    }))

    mockState.list.mockResolvedValueOnce([])
    mockState.listener?.()
    await tick()
    await tick()

    expect(mockState.remove).toHaveBeenCalledWith('integration-confirm:req-zombie-1')
  })
})
