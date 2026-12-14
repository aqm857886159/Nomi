// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLocalAssetPreview } from './useLocalAssetPreview'

function Probe({ url, onValue }: { url: string; onValue: (value: string) => void }) {
  const preview = useLocalAssetPreview(url)
  onValue(preview)
  return null
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('useLocalAssetPreview', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    delete (window as { nomiDesktop?: unknown }).nomiDesktop
    container = document.createElement('div')
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    delete (window as { nomiDesktop?: unknown }).nomiDesktop
    vi.unstubAllGlobals()
  })

  it('does not cache missing bridge, rejection, or empty preview so later mounts can recover', async () => {
    const url = 'nomi-local://project-a/clip-retry.mp4'
    let latest = ''

    // 1. Bridge absent: returns empty without poisoning the cache.
    await act(async () => { root.render(<Probe url={url} onValue={(v) => { latest = v }} />) })
    await flushMicrotasks()
    expect(latest).toBe('')

    // 2. Rejecting bridge: still does not permanently cache Promise<''>.
    const ensurePreview = vi.fn()
      .mockRejectedValueOnce(new Error('ffmpeg busy'))
      .mockResolvedValueOnce({ thumbnailUrl: '' })
      .mockResolvedValueOnce({ thumbnailUrl: 'nomi-local://project-a/clip-retry.jpg' })
    window.nomiDesktop = { assets: { ensurePreview } } as unknown as Window['nomiDesktop']

    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => { root.render(<Probe url={url} onValue={(v) => { latest = v }} />) })
    await flushMicrotasks()
    expect(latest).toBe('')
    expect(ensurePreview).toHaveBeenCalledTimes(1)

    // 3. Empty thumbnailUrl response: also evicted so next mount retries.
    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => { root.render(<Probe url={url} onValue={(v) => { latest = v }} />) })
    await flushMicrotasks()
    expect(latest).toBe('')
    expect(ensurePreview).toHaveBeenCalledTimes(2)

    // 4. Recovery succeeds and caches the resolved preview.
    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => { root.render(<Probe url={url} onValue={(v) => { latest = v }} />) })
    await flushMicrotasks()
    expect(latest).toBe('nomi-local://project-a/clip-retry.jpg')
    expect(ensurePreview).toHaveBeenCalledTimes(3)

    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => { root.render(<Probe url={url} onValue={(v) => { latest = v }} />) })
    await flushMicrotasks()
    expect(latest).toBe('nomi-local://project-a/clip-retry.jpg')
    expect(ensurePreview).toHaveBeenCalledTimes(3)
  })
})
