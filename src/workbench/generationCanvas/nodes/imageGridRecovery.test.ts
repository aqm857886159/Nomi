import { act, createElement } from 'react'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { appendEvents, readRecoveryTail, resetEventLogStateForTests, setEventLogProjectDirResolverForTests } from '../../../../electron/events/eventLogRepository'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import { withProjectAction, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { emitCanvasGesture, setCanvasEventProjectIdProvider, settleCanvasEventAppends, type CanvasShadowEvent } from '../events/canvasEventEmitter'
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

it('recovers the complete result-bearing crop group when the append after the twentieth event fails', async () => {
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
  let appendCalls = 0
  const append = vi.fn(async (id: string, events: CanvasShadowEvent[]) => {
    appendCalls++
    const diskError = appendCalls === 2 ? vi.spyOn(fs, 'appendFileSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('fixture disk full'), { code: 'ENOSPC' })
    }) : undefined
    try {
      return { lastSeq: appendEvents(id, events).at(-1)?.seq ?? 0 }
    } finally { diskError?.mockRestore() }
  })
  const importNativeFile = vi.fn(async (file: File) => ({
    ok: true,
    asset: { id: file.name, name: file.name, data: { url: 'nomi-local://asset/cut-recovery/' + file.name } },
  }))
  vi.stubGlobal('window', { nomiDesktop: { events: { append }, assets: { importNativeFile } } })
  setCanvasEventProjectIdProvider(() => projectId)
  read().restoreSnapshot({
    nodes: [{ id: 'source', title: 'Source', kind: 'image', categoryId: 'shots', position: { x: 0, y: 0 }, status: 'success',
      result: { id: 'original', type: 'image', url: 'nomi-local://asset/cut-recovery/source.png', createdAt: 1 } }],
    edges: [], groups: [],
  }, projectId)
  const checkpoint = read().readDocumentSnapshot()
  let editing!: ReturnType<typeof useNodeImageEditing>
  const feedback = vi.fn()
  function Harness() {
    const node = useGenerationCanvasStore(state => state.nodes.find(item => item.id === 'source')!)
    editing = useNodeImageEditing(node, { width: 320, height: 180 }, feedback)
    return null
  }
  try {
    await act(async () => renderer.render(createElement(Harness)))
    await act(async () => {
      for (let index = 0; index < 19; index++) read().updateNode('source', { title: 'Source ' + index })
      editing.openEdit({ rows: 1, cols: 2 })
    })
    expect(append).not.toHaveBeenCalled()
    await act(async () => editing.handleEditConfirm({ rect: { x: 0, y: 0, w: 1, h: 1 }, cols: [0.5], rows: [] }))
    expect(feedback.mock.calls).toEqual([])
    expect(importNativeFile).toHaveBeenCalledTimes(2)
    expect(read().nodes).toHaveLength(3)
    expect(append.mock.calls[0]?.[1]).toHaveLength(20)
    expect(append.mock.calls[0]?.[1].at(-1)).toMatchObject({ type: 'canvas.snapshot.restored' })
    emitCanvasGesture([{ type: 'canvas.node.updated', payload: { nodeId: 'source', patch: { title: 'saw disk full' } } }])
    await settleCanvasEventAppends(projectId)
    expect(append).toHaveBeenCalledTimes(2)
    expect(await append.mock.results[0]?.value).toEqual({ lastSeq: 20 })
    expect(await append.mock.results[1]?.value).toEqual({ lastSeq: 0 })

    const tail = readRecoveryTail(projectId, 0)
    await act(async () => {
      read().restoreSnapshot(checkpoint, projectId)
      read().applyEventTail(tail)
    })
    const tiles = read().nodes.filter(node => node.id !== 'source')
    expect(tiles).toHaveLength(2)
    expect(tiles.map(node => node.status)).toEqual(['success', 'success'])
    expect(tiles.every(node => node.result?.url && node.history?.[0]?.id === node.result.id)).toBe(true)
    expect(read().groups.map(group => group.nodeIds)).toEqual([tiles.map(node => node.id)])
    expect(read().nodes.find(node => node.id === 'source')).toMatchObject({ title: 'Source 18', status: 'success', result: { id: 'original' } })
  } finally {
    await act(async () => renderer.close())
    setCanvasEventProjectIdProvider(() => null)
    resetEventLogStateForTests()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
