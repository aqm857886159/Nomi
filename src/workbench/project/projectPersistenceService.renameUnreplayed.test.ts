import os from 'node:os'
import { expect, it, vi } from 'vitest'
import { applyCanvasNodePatch } from '../../../electron/projects/projectCanvasWrite'
import { openPersistenceFixture } from '../../../tests/fixtures/openPersistenceSession'
import { settleCanvasEventAppends } from '../generationCanvas/events/canvasEventEmitter'
import { promptPatch } from '../generationCanvas/store/canvasAutoReference'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { flushPendingWorkbenchProjectSaves, persistActiveWorkbenchProjectNow } from './workbenchProjectSession'

vi.mock('../../design', () => ({ confirmDialog: async () => true }))
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }))

// This renderer deliberately ends with a failed draft. Keep it isolated from other owners.
it('a new canvas save cannot retire the previous opening’s document edit missing from replay', async () => {
  const { original, hydrated, service, save, readDisk, dispose, reopen, bind } = await openPersistenceFixture('A')
  const { id } = original
  const canvas = useGenerationCanvasStore.getState
  const workbench = useWorkbenchStore.getState
  const node = canvas().nodes[0]!
  const paper = workbench().workbenchDocuments[0]!
  const contentJson = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'only in the outgoing draft' }] }] }
  const livePaper = () => workbench().workbenchDocuments.find(entry => entry.id === paper.id)
  const visible = () => canvas().nodes.find(entry => entry.id === node.id)!
  await expect(applyCanvasNodePatch({ projectId: id, nodeId: node.id, patch: { prompt: 'delivered elsewhere' } }))
    .resolves.toEqual({ applied: true })
  const renamed = await service.renameInSession(hydrated, 'Client cut')
  if (!renamed) throw new Error('Expected a rename receipt')
  workbench().setWorkbenchDocument({ ...paper, contentJson, updatedAt: paper.updatedAt + 1 })
  canvas().updateNode(node.id, promptPatch(node, canvas().nodes, 'first edit'))
  await expect(persistActiveWorkbenchProjectNow()).rejects.toThrow('project_binding_stale')
  await expect(dispose()).rejects.toThrow('project_binding_stale')
  await settleCanvasEventAppends(id)
  const draft = structuredClone(save.mock.calls.at(-1)?.[1])
  expect(draft).toMatchObject({
    kind: 'content', baseRevision: original.revision,
    payload: { workbenchDocuments: expect.arrayContaining([expect.objectContaining({ id: paper.id, contentJson })]) },
  })

  const restored = await reopen()
  if (!restored) throw new Error('Expected to reopen the same project')
  expect(visible().prompt).toBe('first edit')
  expect(livePaper()?.contentJson).toEqual(paper.contentJson)
  expect(livePaper()?.contentJson).not.toEqual(contentJson)
  // Only this opening is flushed here, as with its own autosave queue.
  const finish = bind(restored)
  canvas().updateNode(node.id, promptPatch(visible(), canvas().nodes, 'second edit'))
  await finish()
  const durable = readDisk()
  expect(durable).toMatchObject({ id, name: 'Client cut', revision: renamed.revision + 1 })
  expect(durable.payload.generationCanvas.nodes.find(entry => entry.id === node.id)?.prompt).toBe('second edit')
  expect(durable.payload.workbenchDocuments?.find(entry => entry.id === paper.id)?.contentJson).toEqual(paper.contentJson)
  const afterSave = save.mock.calls.length
  await expect(flushPendingWorkbenchProjectSaves()).rejects.toThrow('project_binding_stale')
  expect(save.mock.calls.slice(afterSave)).toEqual([[id, draft]])
  expect(readDisk()).toEqual(durable)
})
