import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { readEvents, readRecoveryTail } from '../../../electron/events/eventLogRepository'
import { applyCanvasNodePatch } from '../../../electron/projects/projectCanvasWrite'
import { openPersistenceFixture } from '../../../tests/fixtures/openPersistenceSession'
import { setCanvasEventProjectIdProvider, settleCanvasEventAppends } from '../generationCanvas/events/canvasEventEmitter'
import { removeNodeResult } from '../generationCanvas/model/nodeResultLifecycle'
import { promptPatch } from '../generationCanvas/store/canvasAutoReference'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { nodeRunOutcomePatch } from '../generationCanvas/store/nodeRunOutcome'
import { listLocalProjects } from './projectRepository'
import { saveBeforeProjectExit } from './useProjectWindowLifecycle'
import { flushPendingWorkbenchProjectSaves, persistActiveWorkbenchProjectNow } from './workbenchProjectSession'

vi.mock('../../design', () => ({ confirmDialog: async () => true }))
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }))

it('recovers the composer edit and its Undo over a delivery, without reviving a removed version', async () => {
  const canvas = useGenerationCanvasStore.getState
  const { original, rootPath, dispose, reopen, readDisk } = await openPersistenceFixture('A', undefined, record => {
    record.payload.generationCanvas.nodes[0]!.prompt = 'at open'
  })
  // Keep real gesture logging, without a second manifest writer racing the replay under test.
  await dispose()
  const { id } = original
  const cursor = original.payload.generationCanvasLastSeq
  const node = canvas().nodes[0]!
  if (!cursor || !node.result) throw new Error('Expected an existing result and cursor')
  const current = () => canvas().nodes.find(entry => entry.id === node.id)!
  const relative = 'assets/generated/late-delivery.png'
  const target = path.join(rootPath, relative)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.copyFileSync(path.resolve('tests/ux/fixtures/test-upload.png'), target, fs.constants.COPYFILE_EXCL)
  const result = { id: 'late-delivery', type: 'image' as const, url: 'nomi-local://asset/' + id + '/' + relative, createdAt: Date.now() }
  const patch = nodeRunOutcomePatch(node, { kind: 'result', result })
  await expect(applyCanvasNodePatch({ projectId: id, nodeId: node.id, patch })).resolves.toEqual({ applied: true })
  const delivered = readDisk()
  const text = 'local edit '.repeat(500)
  canvas().updateNode(node.id, promptPatch(node, canvas().nodes, text))
  await settleCanvasEventAppends(id)
  const typed = readRecoveryTail(id, cursor)
  expect(typed.at(-1)).toMatchObject({ type: 'canvas.node.updated', payload: { patch: { prompt: text } } })
  canvas().undo()
  await settleCanvasEventAppends(id)
  expect(readEvents(id).at(-1)).toMatchObject({ type: 'canvas.snapshot.restored', source: 'user' })
  expect(current()).toMatchObject({ prompt: 'at open', result: node.result })
  await reopen()
  expect(current()).toMatchObject({ prompt: 'at open', result })
  canvas().applyEventTail(typed)
  expect(current()).toMatchObject({ prompt: text, result })
  expect(current().history?.filter(item => item.id === result.id)).toHaveLength(1)

  // Same maximum, but an intentional choice. Undo and redo leave a real checkpoint on disk.
  canvas().setNodeMainResult(node.id, node.result.id)
  const remove = removeNodeResult(current(), result.id)
  if (!remove) throw new Error('Expected the delivered version')
  canvas().captureHistory()
  canvas().updateNode(node.id, remove)
  canvas().undo()
  expect(current().history?.some(item => item.id === result.id)).toBe(true)
  canvas().redo()
  await settleCanvasEventAppends(id)
  await reopen()
  expect(current().result?.id).toBe(node.result.id)
  expect(current().history?.some(item => item.id === result.id)).toBe(false)
  expect(readDisk()).toEqual(delivered)
})

// Leave the failed owner registered across the switch, just like a real renderer.
it('a stale first gesture after a delivery and rename cannot hide the result on reopen or the next save', async () => {
  const canvas = useGenerationCanvasStore.getState
  const { original, hydrated, rootPath, save, readDisk, dispose, reopen, bind, service, projects, guard } =
    await openPersistenceFixture('A', undefined, record => {
      record.payload.generationCanvas.nodes[0]!.prompt = 'at open'
    })
  const { id, immutableProjectUuid, projectGeneration } = original
  if (!immutableProjectUuid || !projectGeneration) throw new Error('Expected a bound project')
  expect(original.payload.generationCanvasLastSeq).toBeGreaterThan(0)
  const node = canvas().nodes[0]!
  const visible = () => canvas().nodes.find(entry => entry.id === node.id)
  const stored = () => readDisk().payload.generationCanvas.nodes.find(entry => entry.id === node.id)
  const relative = 'assets/generated/rename/after-open.png'
  const file = path.join(rootPath, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.copyFileSync(path.resolve('tests/ux/fixtures/test-upload.png'), file, fs.constants.COPYFILE_EXCL)
  const result = { id: 'new-image', type: 'image' as const, url: 'nomi-local://asset/' + id + '/' + relative, createdAt: Date.now() }
  const patch = nodeRunOutcomePatch(node, { kind: 'result', result })
  await expect(applyCanvasNodePatch({ projectId: id, nodeId: node.id, patch,
    expectedBinding: { projectId: id, immutableProjectUuid, projectGeneration } })).resolves.toEqual({ applied: true })
  const delivered = readDisk()
  expect(stored()?.result).toMatchObject(result)
  expect(readEvents(id).at(-1)).toMatchObject({ source: 'system', type: 'canvas.node.updated' })
  const receipt = await service.renameInSession(hydrated, 'Client cut')
  if (!receipt) throw new Error('Expected a rename receipt')
  expect(receipt.parentRevision).toBe(delivered.revision)
  expect((await listLocalProjects()).find(row => row.id === id)).toMatchObject({ name: 'Client cut', revision: receipt.revision })
  expect(visible()?.result?.id).not.toBe(result.id)

  // First gesture in the stale window occurs AFTER the system patch, not before it.
  canvas().updateNode(node.id, promptPatch(node, canvas().nodes, 'local edit'))
  await expect(persistActiveWorkbenchProjectNow()).rejects.toThrow('project_binding_stale')
  await expect(dispose()).rejects.toThrow('project_binding_stale')
  expect(save.mock.calls.at(-1)?.[1]).toMatchObject({ kind: 'content', baseRevision: original.revision })
  expect(readDisk()).toMatchObject({ name: 'Client cut', revision: receipt.revision, payload: delivered.payload })
  await settleCanvasEventAppends(id)

  const beforeRecovery = save.mock.calls.length
  await expect(flushPendingWorkbenchProjectSaves()).rejects.toThrow('project_binding_stale')
  expect(save.mock.calls.slice(beforeRecovery)).toEqual([
    [id, expect.objectContaining({ kind: 'content', baseRevision: original.revision })],
  ])

  const other = projects.find(entry => entry.name.startsWith('项目B'))!
  const otherBefore = other.read()
  setCanvasEventProjectIdProvider(() => other.id)
  const away = await service.hydrateProject(other.id, guard)
  if (!away) throw new Error('Expected to switch projects')
  await bind(away)()
  setCanvasEventProjectIdProvider(() => id)
  const restored = await reopen()
  if (!restored) throw new Error('Expected to reopen the same project')
  expect(restored.payload.generationCanvas.nodes.find(entry => entry.id === node.id)?.result).toMatchObject(result)
  expect(visible()).toMatchObject({ prompt: 'local edit', result })
  expect(readDisk()).toMatchObject({ name: 'Client cut', revision: receipt.revision, payload: delivered.payload })
  const finish = vi.fn(bind(restored))
  const start = save.mock.calls.length
  try {
    // Composer blur, before the timer, a direct unbind or a shutdown drain can persist this edit.
    canvas().updateNode(node.id, promptPatch(visible()!, canvas().nodes, 'next edit'))
    const acknowledged = await persistActiveWorkbenchProjectNow().catch((error: unknown) => error)
    const expected = { id, name: 'Client cut', revision: receipt.revision + 1 }
    expect.soft(acknowledged).toMatchObject(expected)
    expect.soft(save.mock.calls.slice(start)).toEqual([
      [id, expect.objectContaining({ kind: 'content', baseRevision: receipt.revision })],
    ])
    expect.soft(readDisk()).toMatchObject(expected)
    expect.soft(stored()).toMatchObject({ prompt: 'next edit', result })
    expect.soft(stored()?.history?.map(item => item.id)).toEqual(expect.arrayContaining([node.result!.id, result.id]))

    // The library action must be able to complete before any shutdown handler runs.
    expect.soft(await saveBeforeProjectExit(finish).catch((error: unknown) => error)).toBeUndefined()
    expect.soft(finish).toHaveBeenCalledOnce()
    expect.soft(await flushPendingWorkbenchProjectSaves().catch((error: unknown) => error)).toBeUndefined()
    expect.soft(save.mock.calls.slice(start).filter(([, command]) => command.kind === 'content')).toHaveLength(1)
    expect.soft(readDisk()).toMatchObject(expected)
    expect.soft(stored()).toMatchObject({ prompt: 'next edit', result })
    expect(other.read()).toEqual(otherBefore)
  } finally {
    if (finish.mock.calls.length === 0) await finish()
  }
})
