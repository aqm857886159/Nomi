import { act, createElement, useEffect } from 'react'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { appendEvents, readRecoveryTail, resetEventLogStateForTests, setEventLogProjectDirResolverForTests } from '../../../../electron/events/eventLogRepository'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import type { ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { setCanvasEventProjectIdProvider, settleCanvasEventAppends, type CanvasShadowEvent } from '../events/canvasEventEmitter'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useNodeImageEditing, type NodeInlineFailure } from './useNodeImageEditing'
import i18n from '../../../i18n'

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }))
vi.mock('../../project/projectCanvasReadSurface', async original => ({
  ...await original<typeof import('../../project/projectCanvasReadSurface')>(),
  withProjectAction: (run: (project: ProjectExecutionContext) => unknown) => run({
    signal: new AbortController().signal,
    binding: { projectId: 'cut-recovery', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 },
    assertCurrent() {},
  }),
}))

async function verifySplit(outcome: 'focus' | 'resume' | 'replace' | 'undo' | 'redo-mid-save' | 'step-evicted') {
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
  const failsFifth = outcome !== 'focus' && outcome !== 'replace'
  let reachedResumeSave!: () => void
  let finishResumeSave!: () => void
  const resumeSaving = new Promise<void>(resolve => { reachedResumeSave = resolve })
  const resumeGate = new Promise<void>(resolve => { finishResumeSave = resolve })
  const pauseOn = outcome === 'focus' ? 3 : failsFifth ? 5 : 2
  const importNativeFile = vi.fn(async (file: File) => {
    if (outcome === 'redo-mid-save' && importNativeFile.mock.calls.length === 6) {
      reachedResumeSave()
      await resumeGate
    }
    if (importNativeFile.mock.calls.length === pauseOn) {
      reachedSecond()
      await secondGate
      if (failsFifth) {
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
    edges: [], groups: [], selectedNodeIds: ['source'],
  }, projectId)
  read().selectNode('source')
  const checkpoint = read().readDocumentSnapshot()
  let editing!: ReturnType<typeof useNodeImageEditing>
  let running: Promise<void> | undefined
  const feedback = vi.fn()
  let failure: NodeInlineFailure | null = null
  const tiles = () => read().nodes.filter(node => node.meta?.sourceNodeId === 'source')
  const selection = { rect: { x: 0, y: 0, w: 1, h: 1 }, cols: [1 / 3, 2 / 3], rows: [1 / 3, 2 / 3] }
  function Harness() {
    const node = useGenerationCanvasStore(state => state.nodes.find(item => item.id === 'source')!)
    const selected = useGenerationCanvasStore(state => state.selectedNodeIds.includes('source'))
    editing = useNodeImageEditing(node, { width: 320, height: 180 }, feedback, undefined, next => { failure = next })
    const { cancelEdit, editGrid } = editing
    useEffect(() => { if (!selected && editGrid) cancelEdit() }, [cancelEdit, editGrid, selected])
    return null
  }
  try {
    await act(async () => renderer.render(createElement(Harness)))
    await act(async () => editing.openEdit({ rows: 3, cols: 3 }))
    await act(async () => {
      running = editing.handleEditConfirm(selection)
      await Promise.race([secondStarted, running.then(() => { throw new Error(`edit finished before reaching tile ${pauseOn}`) })])
    })
    const landed = tiles().map(node => node.id)
    const first = tiles()[0]
    expect(landed).toHaveLength(pauseOn - 1)
    expect(first).toMatchObject({ status: 'success', result: { type: 'image' } })
    await settleCanvasEventAppends(projectId)
    expect(append.mock.calls.flatMap(([, events]) => events)).toContainEqual(
      expect.objectContaining({ type: 'canvas.node.added', payload: { node: expect.objectContaining({ id: first.id, result: first.result }) } }),
    )

    const replacement = { ...original, id: 'replacement', url: 'nomi-local://asset/cut-recovery/replacement.png' }
    await act(async () => {
      read().selectNode('neighbor')
      read().captureHistory()
      read().moveNode('neighbor', { x: 80, y: 360 })
      if (outcome === 'replace') read().updateNode('source', { result: replacement, status: 'success' })
    })
    await act(async () => {
      finishSecond()
      await running
    })
    if (outcome === 'replace') {
      expect(tiles().map(node => node.id)).toEqual(landed)
      expect(read().nodes.find(node => node.id === 'source')).toMatchObject({ status: 'success', result: replacement })
      expect(read().groups).toEqual([])
      expect(feedback).not.toHaveBeenCalled()
      expect(failure).toBeNull()
      return
    }

    const source = () => read().nodes.find(node => node.id === 'source')!
    const neighbor = () => read().nodes.find(node => node.id === 'neighbor')!
    const cellsOf = () => tiles().map(node => `${node.meta?.gridRow}:${node.meta?.gridColumn}`)
    if (outcome === 'undo') {
      const stalled = failure as NodeInlineFailure | null
      // 两步撤销：先撤掉挪卡，再撤掉已经切好的 4 张。
      await act(async () => read().undo())
      await act(async () => read().undo())
      expect(tiles()).toEqual([])
      expect(stalled?.currentMessage?.()).toContain(i18n.t('generationCommon.imageToolbar.splitIncomplete', { done: 0, remaining: 9 }))
      // 点一次就切满，不白点、不跳过撤掉的 4 格。
      await act(async () => stalled?.onRetry?.())
      expect(tiles()).toHaveLength(9)
      expect(new Set(cellsOf()).size).toBe(9)
      await act(async () => { read().redo(); read().redo() })
      expect(tiles()).toHaveLength(9)
      expect(new Set(cellsOf()).size).toBe(9)
      return
    }
    if (outcome === 'redo-mid-save') {
      const stalled = failure as NodeInlineFailure | null
      await act(async () => read().undo())
      await act(async () => read().undo())
      // 接着切的第一张还在存盘时按重做：撤掉的 4 张回来了，不许再落一份。
      let resumed: unknown
      await act(async () => { resumed = stalled?.onRetry?.(); await resumeSaving })
      await act(async () => { read().redo(); read().redo() })
      expect(tiles()).toHaveLength(4)
      await act(async () => { finishResumeSave(); await resumed })
      expect(tiles()).toHaveLength(9)
      expect(new Set(cellsOf()).size).toBe(9)
      return
    }
    if (outcome === 'step-evicted') {
      // 切到一半以后又做了很多步，那一批被挤出撤销记录：不是撤销，点一次照样切满。
      await act(async () => { for (let i = 0; i < 81; i += 1) { read().captureHistory(); read().moveNode('neighbor', { x: i, y: 300 }) } })
      await act(async () => (failure as NodeInlineFailure | null)?.onRetry?.())
      expect(tiles()).toHaveLength(9)
      expect(new Set(cellsOf()).size).toBe(9)
      return
    }
    if (outcome === 'resume') {
      expect(tiles().map(node => node.id)).toEqual(landed)
      expect(source().status).toBe('success')
      expect(source().progress).toBeUndefined()
      expect(failure).toMatchObject({
        message: expect.stringContaining(i18n.t('generationCommon.imageToolbar.splitIncomplete', { done: 4, remaining: 5 })),
        retryLabel: i18n.t('generationCommon.imageToolbar.resumeSplit'),
      })
      const resume = failure as NodeInlineFailure | null
      expect(typeof resume?.onRetry).toBe('function')
      await act(async () => read().deleteNode(first.id))
      expect(tiles().map(node => node.id)).toEqual(landed.slice(1))
      await act(async () => resume?.onRetry?.())
      const visibleBeforeUndo = tiles().map(node => node.id)
      await act(async () => read().undo())
      expect(tiles()).toHaveLength(9)
      expect(tiles().map(node => node.id)).toContain(first.id)
      expect(visibleBeforeUndo).toHaveLength(8)
      expect(visibleBeforeUndo).not.toContain(first.id)
      expect(neighbor().position).toEqual({ x: 80, y: 360 })
    }
    const filenames = importNativeFile.mock.calls.map(([file]) => file.name)
    expect(filenames).toHaveLength(outcome === 'resume' ? 10 : 9)
    expect(new Set(filenames).size).toBe(9)
    if (outcome === 'resume') expect(filenames[4]).toBe(filenames[5])
    expect(tiles().slice(0, landed.length).map(node => node.id)).toEqual(landed)
    expect(tiles()).toHaveLength(9)
    expect(read().selectedNodeIds).toEqual(['neighbor'])
    expect(editing.editGrid).toBeNull()
    const assertComplete = () => {
      const liveTiles = tiles()
      const groupMembers = outcome === 'resume' ? liveTiles.filter(node => node.id !== first.id) : liveTiles
      expect(read().groups.map(group => group.nodeIds)).toEqual([groupMembers.map(node => node.id)])
      expect(new Set(liveTiles.map(node => `${node.meta?.gridRow}:${node.meta?.gridColumn}`)).size).toBe(9)
      expect(tiles().every(node => node.status === 'success')).toBe(true)
      expect(tiles().every(node => node.result?.url && node.history?.[0]?.id === node.result.id)).toBe(true)
      expect(source()).toMatchObject({ status: 'success', result: original })
      expect(source().progress).toBeUndefined()
      expect(neighbor().position).toEqual({ x: 80, y: 360 })
    }
    assertComplete()
    await settleCanvasEventAppends(projectId)
    const frozenTail = readRecoveryTail(projectId, 0)
    await act(async () => read().undo())
    expect(neighbor().position).toEqual({ x: 0, y: 300 })
    expect(tiles()).toHaveLength(9)
    await act(async () => read().undo())
    expect(tiles()).toEqual([])
    expect(read().groups).toEqual([])
    await act(async () => {
      read().restoreSnapshot(checkpoint, projectId)
      read().applyEventTail(frozenTail)
    })
    assertComplete()
  } finally {
    finishSecond()
    finishResumeSave()
    await running?.catch(() => undefined)
    await act(async () => renderer.close())
    await settleCanvasEventAppends(projectId)
    setCanvasEventProjectIdProvider(() => null)
    resetEventLogStateForTests()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

it('does not lose a confirmed split on deselection', async () => {
  await verifySplit('focus')
})

it('resumes only missing tiles after a failed write and drops late tiles after replacement', async () => {
  await verifySplit('resume')
  await verifySplit('replace')
})

it('cuts all nine in one click after the partial batch was undone, and redo adds no copies', async () => {
  await verifySplit('undo')
})

it('adds no second copy when the batch is redone while the resumed tile is still saving', async () => {
  await verifySplit('redo-mid-save')
})

it('still finishes in one click when later edits pushed the batch out of undo history', async () => {
  await verifySplit('step-evicted')
})
