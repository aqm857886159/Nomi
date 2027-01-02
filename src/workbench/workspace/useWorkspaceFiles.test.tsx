// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { notifyWorkspaceFilesChanged, useWorkspaceFiles } from './useWorkspaceFiles'

const listFiles = vi.fn(async () => ({ items: [], truncated: false }))
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); Reflect.deleteProperty(window, 'nomiDesktop') })

describe('useWorkspaceFiles', () => {
  it('在场时别处导入了文件会重列，连着导几十个只重列一次', async () => {
    vi.useFakeTimers()
    Object.assign(window, { nomiDesktop: { workspace: { listFiles } } })
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    function Panel() { useWorkspaceFiles('project-a'); return null }
    const root = createRoot(document.createElement('div'))
    await act(async () => { root.render(createElement(Panel)) })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(listFiles).toHaveBeenCalledTimes(1)
    await act(async () => {
      for (let index = 0; index < 40; index += 1) {
        notifyWorkspaceFilesChanged()
        await vi.advanceTimersByTimeAsync(50)
      }
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(listFiles).toHaveBeenCalledTimes(2)
    await act(async () => { root.unmount() })
  })
})
