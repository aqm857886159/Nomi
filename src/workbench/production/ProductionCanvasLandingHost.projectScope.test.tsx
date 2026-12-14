import React from 'react'
import { encodeStructuredErrorMessage } from '../../../electron/shared/vendorFailure'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  read: vi.fn(),
  command: vi.fn(),
  open: vi.fn(async () => []),
  poll: vi.fn(),
}))
const logs = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn() }))

vi.mock('../api/taskApi', () => ({ canvasOpenRuns: api.open, pollCanvasShotRun: api.poll }))
vi.mock('./productionRunApi', () => ({ productionRunApi: api }))
vi.mock('../../desktop/rendererLog', () => ({ logRendererWarn: logs.warn, logRendererError: logs.error }))

import { ProductionCanvasLandingHost } from './ProductionCanvasLandingHost'
import { createProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { emitProductionCanvasSignal } from './productionCanvasSignals'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'

const node = (id: string): GenerationCanvasNode => ({
  id,
  kind: 'image',
  title: id,
  position: { x: 0, y: 0 },
  prompt: id,
  categoryId: 'shots',
  meta: { productionRunId: 'run-a', productionShotId: 'shot-a' },
})

function browserContainer(): { container: HTMLElement; restore: () => void } {
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  const document = {
    nodeType: 9,
    documentElement: { namespaceURI: 'http://www.w3.org/1999/xhtml' },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    defaultView: null as unknown,
    activeElement: null as unknown,
  }
  class FakeHTMLElement {}
  class FakeHTMLIFrameElement extends FakeHTMLElement {}
  const window = {
    document,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    localStorage: { getItem: () => null },
    setInterval,
    clearInterval,
    HTMLElement: FakeHTMLElement,
    HTMLIFrameElement: FakeHTMLIFrameElement,
  }
  document.defaultView = window
  const container = {
    nodeType: 1,
    nodeName: 'DIV',
    tagName: 'DIV',
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: document,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    firstChild: null,
  } as unknown as HTMLElement
  document.activeElement = container
  vi.stubGlobal('window', window)
  vi.stubGlobal('document', document)
  return { container, restore: () => { vi.stubGlobal('window', previousWindow); vi.stubGlobal('document', previousDocument) } }
}

describe('ProductionCanvasLandingHost project-scoped signal routing', () => {
  let root: Root | undefined
  let restoreBrowser: (() => void) | undefined

  beforeEach(() => {
    api.open.mockReset().mockResolvedValue([])
    api.poll.mockReset()
    api.read.mockResolvedValue({ runId: 'run-a', projectId: 'project-a', revision: 1, status: 'running', jobs: [], gates: [] })
    api.command.mockResolvedValue({ run: {}, events: [] })
    logs.warn.mockReset()
    logs.error.mockReset()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] }, 'project-a')
    const browser = browserContainer()
    restoreBrowser = browser.restore
    root = createRoot(browser.container)
  })

  afterEach(async () => {
    await act(async () => root?.unmount())
    restoreBrowser?.()
  })

  it('F1: recovery reads once after project hydration, even when the host mounted before open', async () => {
    const session = createProjectSessionTestHarness()
    try {
      await act(async () => { root!.render(React.createElement(ProductionCanvasLandingHost, { projectId: null })) })
      expect(api.open).not.toHaveBeenCalled()
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [{ ...node('orphan'), status: 'running' }], edges: [], groups: [] }, 'project-a')
      api.open.mockResolvedValueOnce([{ nodeId: 'orphan', runId: 'canvas-old', runRecordId: 'old', startedAt: 1, jobId: 'job', reason: 'needs_reconcile', hasTaskId: false }] as never)
      await act(async () => { await session.open('project-a') })
      expect(api.open).toHaveBeenCalledExactlyOnceWith({ projectId: 'project-a' })
      expect(useGenerationCanvasStore.getState().nodes[0]).toMatchObject({ status: 'error', error: expect.stringContaining('submission-unknown') })
    } finally { session.dispose() }
  })

  it('reopens a saved HTTP 503 with the original quote and skips recovery polling while the core is unavailable', async () => {
    const session = createProjectSessionTestHarness()
    try {
      const saved = encodeStructuredErrorMessage({ httpStatus: 503, upstreamMsg: 'No available channel', category: 'server' }, 'HTTP 503')
      const run = { id: 'saved-run', taskId: 'paid-task', status: 'recoverable' as const, error: saved, startedAt: 1, updatedAt: 2 }
      const shot = { ...node('saved-shot'), meta: { modelVendor: 'relay', modelKey: 'm' }, status: 'recoverable' as const, error: saved, runs: [run] }
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [shot], edges: [], groups: [] }, 'project-a')
      const failure = encodeStructuredErrorMessage({ code: 'core_starting', reason: 'core_starting' }, 'capability core is starting')
      api.open.mockRejectedValueOnce(new Error(`Error invoking remote method 'nomi:tasks:canvas-open-runs': Error: ${failure}`))
      api.poll.mockRejectedValueOnce(new Error('capability core is starting'))
      await act(async () => { root!.render(React.createElement(ProductionCanvasLandingHost, { projectId: null })) })
      await act(async () => { await session.open('project-a') })
      expect(api.open).toHaveBeenCalledExactlyOnceWith({ projectId: 'project-a' })
      expect(api.poll).not.toHaveBeenCalled()
      expect(useGenerationCanvasStore.getState().nodes[0]).toMatchObject({ status: 'recoverable', error: saved, runs: [run] })
    } finally { session.dispose() }
  })

  it('keeps a delayed A report on A while B host drops and logs A signals, including B undo/redo', async () => {
    let resolveCommand!: (value: { run: object; events: unknown[] }) => void
    api.command.mockImplementationOnce(() => new Promise((resolve) => { resolveCommand = resolve }))

    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node('a-node')], edges: [], groups: [] }, 'project-a')
    await act(async () => {
      root!.render(React.createElement(ProductionCanvasLandingHost, { projectId: 'project-a' }))
      await Promise.resolve()
    })

    useGenerationCanvasStore.getState().deleteNode('a-node')
    await Promise.resolve()
    expect(api.read).toHaveBeenCalledWith('project-a', 'run-a')

    useGenerationCanvasStore.setState({ projectId: 'project-b' })
    await act(async () => {
      root!.render(React.createElement(ProductionCanvasLandingHost, { projectId: 'project-b' }))
      await Promise.resolve()
    })
    emitProductionCanvasSignal({ kind: 'detach', projectId: 'project-a', nodes: [node('foreign')] })
    useGenerationCanvasStore.getState().undo()
    useGenerationCanvasStore.getState().redo()
    await Promise.resolve()

    expect(logs.warn).toHaveBeenCalledWith('production-canvas-signal-project-mismatch', expect.objectContaining({ signalProjectId: 'project-a', hostProjectId: 'project-b' }))
    expect(api.command).toHaveBeenCalledTimes(1)
    expect(api.command.mock.calls[0]?.[0]).toBe('project-a')
    expect(api.command.mock.calls.some((call: unknown[]) => call[0] === 'project-b')).toBe(false)

    resolveCommand({ run: {}, events: [] })
    await act(async () => { await Promise.resolve() })
  })
})
