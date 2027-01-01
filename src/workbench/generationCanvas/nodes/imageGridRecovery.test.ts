import { act, createElement } from 'react'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { appendEvents, readRecoveryTail, resetEventLogStateForTests, setEventLogProjectDirResolverForTests } from '../../../../electron/events/eventLogRepository'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import type { ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { setCanvasEventProjectIdProvider, settleCanvasEventAppends, type CanvasShadowEvent } from '../events/canvasEventEmitter'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useNodeImageEditing } from './useNodeImageEditing'

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }))
vi.mock('../../project/projectCanvasReadSurface', async original => ({
  ...await original<typeof import('../../project/projectCanvasReadSurface')>(),
  withProjectAction: (run: (project: ProjectExecutionContext) => unknown) => run({
    signal: new AbortController().signal,
    binding: { projectId: 'cut-recovery', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 },
    assertCurrent() {},
  }),
}))

it.each(['resume', 'replace'] as const)('progressive split keeps the landed tile when the next step is %s', async outcome => {
  const projectId = 'cut-recovery'
  const read = useGenerationCanvasStore.getState
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-cut-recovery-'))
  const renderer = createReactTestRenderer()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('Image', class {
    onload?: () => void
    naturalWidth = 100
    naturalHeight = 100
    set src(_url: string) { this.onload?.() }
  })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 100, height: 100, close() {} }))
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage() {} } }
    async convertToBlob() { return new Blob(['crop-fixture']) }
  })
  setEventLogProjectDirResolverForTests(() => root)
  const append = vi.fn(async (id: string, events: CanvasShadowEvent[]) => ({
    lastSeq: appendEvents(id, events).at(-1)?.seq ?? 0,
  }))
  let reachedSecond!: () => void
  let finishSecond!: () => void
  const secondStarted = new Promise<void>(resolve => { reachedSecond = resolve })
  const secondGate = new Promise<void>(resolve => { finishSecond = resolve })
  const importNativeFile = vi.fn(async (file: File) => {
    if (importNativeFile.mock.calls.length === 2) {
      reachedSecond()
      await secondGate
      if (outcome === 'resume') {
        return { ok: false, failure: { code: 'capability_execution_failed', reason: 'no-disk-space' } }
      }
    }
    return { ok: true, asset: { id: file.name, name: file.name, data: { url: 'nomi-local://asset/cut-recovery/' + file.name } } }
  })
  vi.stubGlobal('window', { nomiDesktop: { events: { append }, assets: { importNativeFile } } })
  setCanvasEventProjectIdProvider(() => projectId)
  const original = { id: 'original', type: 'image' as const, url: 'nomi-local://asset/cut-recovery/source.png', createdAt: 1 }
  read().restoreSnapshot({
    nodes: [
      { id: 'source', title: 'Source', kind: 'image', categoryId: 'shots', position: { x: 0, y: 0 },
        status: 'success', result: original },
      { id: 'neighbor', title: 'Neighbor', kind: 'text', categoryId: 'shots', position: { x: 0, y: 300 } },
    ],
    edges: [], groups: [],
  }, projectId)
  const checkpoint = read().readDocumentSnapshot()
  let editing!: ReturnType<typeof useNodeImageEditing>
  let running: Promise<void> | undefined
  const feedback = vi.fn()
  const tiles = () => read().nodes.filter(node => node.meta?.sourceNodeId === 'source')
  const selection = { rect: { x: 0, y: 0, w: 1, h: 1 }, cols: [0.5], rows: [] }
  function Harness() {
    const node = useGenerationCanvasStore(state => state.nodes.find(item => item.id === 'source')!)
    editing = useNodeImageEditing(node, { width: 320, height: 180 }, feedback)
    return null
  }
  try {
    await act(async () => renderer.render(createElement(Harness)))
    await act(async () => editing.openEdit({ rows: 1, cols: 2 }))
    await act(async () => {
      running = editing.handleEditConfirm(selection)
      await Promise.race([secondStarted, running.then(() => { throw new Error('edit finished before reaching second tile') })])
    })
    const first = tiles()[0]
    expect(tiles()).toHaveLength(1)
    expect(first).toMatchObject({ status: 'success', result: { type: 'image' } })
    await settleCanvasEventAppends(projectId)
    expect(append.mock.calls[0]?.[1]).toEqual([
      expect.objectContaining({ type: 'canvas.node.added', payload: { node: expect.objectContaining({ id: first.id, result: first.result }) } }),
    ])

    const replacement = { ...original, id: 'replacement', url: 'nomi-local://asset/cut-recovery/replacement.png' }
    await act(async () => {
      read().updateNode('neighbor', { title: 'Edited in parallel' })
      if (outcome === 'replace') read().updateNode('source', { result: replacement, status: 'success' })
      finishSecond()
      await running
    })
    expect(tiles().map(node => node.id)).toEqual([first.id])
    if (outcome === 'replace') {
      expect(read().nodes.find(node => node.id === 'source')).toMatchObject({ status: 'success', result: replacement })
      expect(read().groups).toEqual([])
      expect(feedback).not.toHaveBeenCalled()
      return
    }

    expect(editing.editGrid).toEqual({ rows: 1, cols: 2 })
    expect(feedback).toHaveBeenCalledOnce()
    await act(async () => editing.handleEditConfirm(selection))
    const filenames = importNativeFile.mock.calls.map(([file]) => file.name)
    expect(filenames).toHaveLength(3)
    expect(filenames[0]).not.toBe(filenames[1])
    expect(filenames[2]).toBe(filenames[1])
    expect(tiles().map(node => node.id)[0]).toBe(first.id)
    expect(tiles()).toHaveLength(2)
    const assertComplete = () => {
      expect(read().groups.map(group => group.nodeIds)).toEqual([tiles().map(node => node.id)])
      expect(tiles().map(node => node.status)).toEqual(['success', 'success'])
      expect(tiles().every(node => node.result?.url && node.history?.[0]?.id === node.result.id)).toBe(true)
      expect(read().nodes.find(node => node.id === 'source')?.result).toEqual(original)
      expect(read().nodes.find(node => node.id === 'neighbor')?.title).toBe('Edited in parallel')
    }
    assertComplete()
    await settleCanvasEventAppends(projectId)
    const frozenTail = readRecoveryTail(projectId, 0)
    await act(async () => read().undo())
    expect(tiles()).toEqual([])
    expect(read().groups).toEqual([])
    expect(read().nodes.find(node => node.id === 'neighbor')?.title).toBe('Edited in parallel')
    await act(async () => {
      read().restoreSnapshot(checkpoint, projectId)
      read().applyEventTail(frozenTail)
    })
    assertComplete()
  } finally {
    finishSecond()
    await running?.catch(() => undefined)
    await act(async () => renderer.close())
    await settleCanvasEventAppends(projectId)
    setCanvasEventProjectIdProvider(() => null)
    resetEventLogStateForTests()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
