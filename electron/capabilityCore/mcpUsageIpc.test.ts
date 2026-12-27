import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []), fromWebContents: vi.fn() },
}))

import { BrowserWindow } from 'electron'
import { setMainWindow } from '../appWindowRegistry'
import { mcpUsageRegistry } from './mcpUsageRegistry'
import { createTrailingThrottle, registerMcpUsageIpc } from './mcpUsageIpc'

describe('usage push throttle', () => {
  it('pushes the first change immediately and folds a burst into one trailing push', () => {
    vi.useFakeTimers()
    try {
      const send = vi.fn()
      const throttle = createTrailingThrottle(send, 1000)
      throttle.notify()
      expect(send).toHaveBeenCalledTimes(1)
      for (let i = 0; i < 50; i += 1) throttle.notify()
      expect(send).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(1000)
      expect(send).toHaveBeenCalledTimes(2)
      vi.advanceTimersByTime(5000)
      expect(send).toHaveBeenCalledTimes(2)
    } finally { vi.useRealTimers() }
  })

  it('sends usage only to the registered main window, never to an auxiliary window', async () => {
    const sender = {
      isDestroyed: () => false,
      getURL: () => 'file:///nomi/index.html',
      mainFrame: { url: 'file:///nomi/index.html', routingId: 1 },
      send: vi.fn(),
    }
    const other = vi.fn()
    const main = { id: 1, isDestroyed: () => false, webContents: sender } as unknown as BrowserWindow
    const auxiliary = { id: 2, isDestroyed: () => false, webContents: { send: other } } as unknown as BrowserWindow
    vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([auxiliary, main])
    vi.mocked(BrowserWindow.fromWebContents).mockImplementation((contents) => contents === main.webContents ? main : null)
    setMainWindow(main)
    const dispose = registerMcpUsageIpc()
    try {
      mcpUsageRegistry().connected('codex')
      await vi.waitFor(() => expect(sender.send).toHaveBeenCalledWith('nomi:mcp:usage-changed', expect.objectContaining({ codex: expect.any(Object) })))
      expect(other).not.toHaveBeenCalled()
    } finally {
      dispose()
      setMainWindow(null)
      vi.mocked(BrowserWindow.fromWebContents).mockReset()
      vi.mocked(BrowserWindow.getAllWindows).mockReset()
    }
  })

  it('sends nothing at all while nothing changes', () => {
    vi.useFakeTimers()
    try {
      const send = vi.fn()
      createTrailingThrottle(send, 1000)
      vi.advanceTimersByTime(60_000)
      expect(send).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })
})
