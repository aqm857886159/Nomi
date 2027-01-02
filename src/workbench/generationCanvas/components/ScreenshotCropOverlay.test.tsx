// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AssetImportError } from '../../../../electron/shared/contracts/assetImportResult'
import { ScreenshotCropOverlay } from './ScreenshotCropOverlay'

const calls = vi.hoisted(() => ({
  close: vi.fn(), persist: vi.fn(), add: vi.fn(), update: vi.fn(),
  revoke: vi.fn(), draw: vi.fn(), encode: vi.fn(),
  failureText: vi.fn((key: string) => key),
}))
vi.mock('@mantine/hooks', () => ({ useElementSize: () => ({ ref: null, width: 600, height: 600 }) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../../../design/modalInputLayer', () => ({ useModalInputLayer: () => {} }))
vi.mock('../../shortcutSurface', () => ({ canvasLayerMayHandleInput: () => true }))
vi.mock('../../observability/userText', () => ({ userFailureText: calls.failureText }))
vi.mock('../adapters/assetImportAdapter', () => ({ isProjectImportCancellation: () => false }))
vi.mock('../adapters/persistNodeImage', () => ({ persistNodeMediaFile: calls.persist }))
vi.mock('../nodes/nodeSizing', () => ({ computeMediaMetaPatch: () => null }))
vi.mock('../store/generationCanvasStore', () => ({
  useGenerationCanvasStore: { getState: () => ({ addNode: calls.add, updateNode: calls.update }) },
}))

let root: Root
let controller: AbortController
const commit = () => document.querySelector<HTMLButtonElement>('[data-screenshot-commit]')!
const image = () => document.querySelector('img')!
const frame = () => image().parentElement!
const source = new Blob(['full synthetic image'], { type: 'image/png' })
const selected = new Blob(['crop'], { type: 'image/png' })

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:preview'
    static revokeObjectURL = calls.revoke
  })
  calls.add.mockReturnValue({ id: 'new' })
  calls.persist.mockResolvedValue({ url: 'nomi-local://stored', previewState: 'ready' })
  calls.encode.mockImplementation((done: BlobCallback) => done(selected))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: calls.draw } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(calls.encode)
  document.body.innerHTML = '<div class="workbench-generation__canvas"></div>'
  controller = new AbortController()
  const project = {
    signal: controller.signal,
    assertCurrent: () => controller.signal.throwIfAborted(),
    binding: { projectId: 'a', immutableProjectUuid: 'uuid-a', projectGeneration: 1 },
  }
  root = createRoot(document.createElement('div'))
  await act(async () => {
    root.render(<ScreenshotCropOverlay capture={source} project={project} basePosition={{ x: 1, y: 2 }} onClose={calls.close} />)
  })
})

afterEach(() => {
  act(() => root.unmount())
  expect(calls.revoke).toHaveBeenCalledWith('blob:preview')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

function loaded() {
  Object.defineProperties(image(), { naturalWidth: { value: 1000 }, naturalHeight: { value: 500 } })
  act(() => { image().dispatchEvent(new Event('load')) })
  // The 600px square preview has 150px letterboxes. Only the middle 300px is image.
  expect(frame().style.top).toBe('150px')
  expect(frame().style.height).toBe('300px')
  frame().getBoundingClientRect = () => new DOMRect(0, 150, 600, 300)
  frame().setPointerCapture = vi.fn()
}

function point(type: string, x: number, y: number, target = frame()) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y })
  Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: 1 } })
  act(() => { target.dispatchEvent(event) })
}

function narrow() {
  point('pointerdown', 150, 225)
  point('pointermove', 350, 280)
  point('pointerup', 153, 375)
  point('lostpointercapture', 153, 375)
  point('pointermove', 500, 380)
}

it('does not save an undecodable image or convert an interrupted or zero-area drag to full screen', async () => {
  expect(commit().disabled).toBe(true)
  act(() => { image().dispatchEvent(new Event('error')) })
  expect(commit().disabled).toBe(true)
  loaded()
  point('pointerdown', 12, 160)
  point('pointerup', 12, 160)
  expect(commit().disabled).toBe(true)
  point('pointerdown', 12, 160)
  point('pointermove', 280, 320)
  point('lostpointercapture', 280, 320)
  expect(commit().disabled).toBe(true)
  await act(async () => { commit().click() })
  expect(calls.persist).not.toHaveBeenCalled()
  expect(calls.add).not.toHaveBeenCalled()
})

it('locks the narrow region at pointerup, saving just those pixels once before creating a card', async () => {
  loaded()
  narrow()
  expect(commit().disabled).toBe(false)
  expect(calls.persist).not.toHaveBeenCalled()
  await act(async () => { commit().click(); commit().click() })
  expect(calls.draw).toHaveBeenCalledWith(image(), 250, 125, 5, 250, 0, 0, 5, 250)
  expect(calls.persist).toHaveBeenCalledOnce()
  expect(calls.persist.mock.calls[0][0].size).toBe(selected.size)
  const context = calls.persist.mock.calls[0][2]
  expect(context.binding).toMatchObject({ projectId: 'a', immutableProjectUuid: 'uuid-a', projectGeneration: 1 })
  expect(context.signal.aborted).toBe(false)
  expect(calls.persist).toHaveBeenCalledBefore(calls.add)
  expect(calls.add).toHaveBeenCalledOnce()
  expect(calls.update).toHaveBeenCalledWith('new', expect.objectContaining({
    result: expect.objectContaining({ url: 'nomi-local://stored', previewState: 'ready' }),
  }), { history: false })
  expect(calls.close).toHaveBeenCalledOnce()
})

it('only imports the whole image on an untouched preview after confirmation', async () => {
  loaded()
  expect(calls.persist).not.toHaveBeenCalled()
  await act(async () => { commit().click() })
  expect(calls.draw).not.toHaveBeenCalled()
  expect(calls.persist.mock.calls[0][0].size).toBe(source.size)
  expect(calls.add).toHaveBeenCalledOnce()
})

it.each(['encode', 'disk', 'exception'])('keeps the selection open on %s failure and allows a retry', async fault => {
  loaded()
  narrow()
  if (fault === 'encode') calls.encode.mockImplementationOnce((done: BlobCallback) => done(null))
  const diskFailure = new AssetImportError({ code: 'capability_execution_failed', reason: 'no-disk-space' })
  if (fault === 'disk') calls.persist.mockRejectedValueOnce(diskFailure)
  if (fault === 'exception') calls.persist.mockRejectedValueOnce(new Error('not writable'))
  await act(async () => { commit().click() })
  if (fault === 'encode') expect(calls.persist).not.toHaveBeenCalled()
  expect(calls.add).not.toHaveBeenCalled()
  expect(calls.close).not.toHaveBeenCalled()
  expect(document.querySelector('[role="status"]')?.textContent).toContain('saveFailed')
  if (fault === 'disk') expect(calls.failureText).toHaveBeenCalledWith('generationCommon.screenshot.saveFailed', diskFailure, null)
  await act(async () => { commit().click() })
  expect(calls.persist.mock.lastCall?.[0].size).toBe(selected.size)
  expect(calls.add).toHaveBeenCalledOnce()
})

it.each(['encode', 'disk'])('does not publish or close a replacement project when %s completes late', async phase => {
  loaded()
  narrow()
  if (phase === 'encode') calls.encode.mockImplementationOnce((done: BlobCallback) => { controller.abort(); done(selected) })
  else calls.persist.mockImplementationOnce(async () => { controller.abort(); return { url: 'nomi-local://old' } })
  await act(async () => { commit().click() })
  if (phase === 'encode') expect(calls.persist).not.toHaveBeenCalled()
  else expect(calls.persist.mock.calls[0][2].signal.aborted).toBe(true)
  expect(calls.add).not.toHaveBeenCalled()
  expect(calls.update).not.toHaveBeenCalled()
  expect(calls.close).not.toHaveBeenCalled()
})

it('requires a fresh selection when a drag starts in the letterbox', async () => {
  loaded()
  point('pointerdown', 165, 120, frame().parentElement!)
  point('pointermove', 200, 270)
  point('pointerup', 400, 350)
  expect(commit().disabled).toBe(true)
  await act(async () => { commit().click() })
  expect(calls.persist).not.toHaveBeenCalled()
  narrow()
  expect(commit().disabled).toBe(false)
})

it('aborts only the pending import when a second hotkey or read-only mode removes the overlay', async () => {
  loaded()
  let finish!: () => void
  calls.persist.mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ url: 'nomi-local://late' })
  }))
  await act(async () => { commit().click() })
  const { signal } = calls.persist.mock.calls[0][2]
  expect(signal.aborted).toBe(false)
  act(() => root.render(null))
  expect(signal.aborted).toBe(true)
  expect(controller.signal.aborted).toBe(false)
  await act(async () => { finish() })
  expect(calls.add).not.toHaveBeenCalled()
  expect(calls.update).not.toHaveBeenCalled()
  expect(calls.close).not.toHaveBeenCalled()
})
