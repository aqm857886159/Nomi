import { beforeEach, describe, expect, it, vi } from 'vitest'

const { toastMock, dispatchEventMock } = vi.hoisted(() => ({
  toastMock: vi.fn(),
  dispatchEventMock: vi.fn(),
}))

vi.mock('../../ui/notificationPolicy', () => ({ notify: toastMock }))

import { handleCapabilityApply } from './capabilityApplyHandler'
import { handleMcpHostSurfaceOp } from './mcpHostSurfaceOps'

describe('MCP desktop effects', () => {
  beforeEach(() => {
    toastMock.mockReset()
    vi.stubGlobal('window', { dispatchEvent: dispatchEventMock })
    dispatchEventMock.mockReset()
  })

  it('opens the model settings route through the existing settings event', async () => {
    await expect(handleCapabilityApply('integration.open-credentials', { sessionId: 'integration-1' }))
      .resolves.toEqual({ opened: true })
    expect(dispatchEventMock).toHaveBeenCalledWith(expect.objectContaining({
      type: 'nomi-open-settings',
    }))
    const event = dispatchEventMock.mock.calls[0][0] as CustomEvent<{ tab: string }>
    expect(event.detail).toEqual({ tab: 'models' })
  })

  it('does not claim the provider was selected if no settings controller handled the event', async () => {
    dispatchEventMock.mockReturnValueOnce(true)
    await expect(handleCapabilityApply('settings.open-model-provider', { provider: 'kie' }))
      .resolves.toEqual({ opened: false, reason: 'window_hidden' })
  })

  it('expires a handled request when its destination never mounts', async () => {
    vi.useFakeTimers()
    try {
      dispatchEventMock.mockReturnValueOnce(false)
      const reply = handleCapabilityApply('settings.open-model-provider', { provider: 'kie' })
      await vi.advanceTimersByTimeAsync(30_000)
      expect(await reply).toEqual({ opened: false, reason: 'timeout' })
    } finally { vi.useRealTimers() }
  })

  it('does not expose the retired automatic repair toast operation', () => {
    expect(handleMcpHostSurfaceOp('host-config.repaired', { clients: ['Claude Code', 'Codex'] })).toBeNull()
    expect(toastMock).not.toHaveBeenCalled()
  })
})
