// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyPushedCatalogSnapshot, resetCatalogStoreForTests } from '../../config/modelCatalogCache'
import { useHasTextModel } from './useHasTextModel'

function Reader() {
  const { hasTextModel } = useHasTextModel()
  return <span>{String(hasTextModel)}</span>
}

const usableText = { vendorKey: 'local-text', modelKey: 'fixture-chat', kind: 'text', availability: { usable: true } }
const disconnectedText = { ...usableText, availability: { usable: false, reason: 'connection_required' } }
const offlineSpeech = { vendorKey: 'local-speech', modelKey: 'whisper', kind: 'audio', availability: { usable: true } }
const pausedText = { ...usableText, availability: { usable: false, reason: 'model_paused' } }
const chatOnly = { ...usableText, meta: { supportsToolCalls: false } }

function catalog(revision: number, models: unknown[]) {
  return { revision, models, vendors: [], mappings: [], health: null }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail })
  // The other renderer implementation never requests this mock response.
  void promise.catch(() => undefined)
  return { promise, resolve, reject }
}

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  resetCatalogStoreForTests()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  window.localStorage.clear()
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

it.each(['late success', 'late rejection'])('keeps the mounted readers disconnected after a catalog push and %s', async (outcome) => {
  const earlierSnapshot = deferred<ReturnType<typeof catalog>>()
  const earlierBrain = deferred<{ ok: true; brain: { vendor: string; modelKey: string } }>()
  const snapshot = vi.fn(() => earlierSnapshot.promise)
  const textBrain = vi.fn().mockImplementationOnce(() => earlierBrain.promise)
    .mockImplementationOnce(() => earlierBrain.promise).mockResolvedValue({ ok: true, brain: null })
  vi.stubGlobal('nomiDesktop', { modelCatalog: { snapshot }, promptLibrary: { textBrain } })

  await act(async () => root.render(<><Reader /><Reader /></>))
  expect(host.textContent).toBe('nullnull')
  await act(async () => { applyPushedCatalogSnapshot(catalog(2, [disconnectedText, offlineSpeech])) })
  expect(host.textContent).toBe('falsefalse')

  await act(async () => {
    if (outcome === 'late rejection') {
      earlierSnapshot.reject(new Error('Earlier catalog reply failed'))
      earlierBrain.reject(new Error('Earlier text brain reply failed'))
    } else {
      earlierSnapshot.resolve(catalog(1, [usableText]))
      earlierBrain.resolve({ ok: true, brain: { vendor: usableText.vendorKey, modelKey: usableText.modelKey } })
    }
  })
  expect(host.textContent).toBe('falsefalse')
  expect(snapshot).toHaveBeenCalledOnce()
  expect(textBrain).not.toHaveBeenCalled()
})

it('keeps a failed initial read unknown and updates mounted and remounted readers from the live catalog', async () => {
  const snapshot = vi.fn().mockRejectedValue(new Error('Catalog read failed'))
  vi.stubGlobal('nomiDesktop', { modelCatalog: { snapshot } })

  await act(async () => root.render(<Reader />))
  expect(host.textContent).toBe('null')
  await act(async () => { applyPushedCatalogSnapshot(catalog(2, [offlineSpeech, pausedText, chatOnly])) })
  expect(host.textContent).toBe('false')
  await act(async () => { applyPushedCatalogSnapshot(catalog(3, [usableText])) })
  expect(host.textContent).toBe('true')

  await act(async () => root.render(null))
  await act(async () => { applyPushedCatalogSnapshot(catalog(4, [disconnectedText])) })
  await act(async () => root.render(<Reader />))
  expect(host.textContent).toBe('false')
  expect(snapshot).toHaveBeenCalledOnce()
})

it('keeps the web preview enabled without a desktop bridge', async () => {
  vi.stubGlobal('nomiDesktop', undefined)
  await act(async () => root.render(<Reader />))
  expect(host.textContent).toBe('true')
})
