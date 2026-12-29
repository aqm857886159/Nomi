import os from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { applyCanvasNodePatch } from '../../../electron/projects/projectCanvasWrite'
import { openPersistenceFixture } from '../../../tests/fixtures/openPersistenceSession'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { persistActiveWorkbenchProjectNow } from './workbenchProjectSession'

vi.mock('../../design', () => ({ confirmDialog: async () => true }))
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }))

const canvas = useGenerationCanvasStore.getState

// A denied final save intentionally keeps its dirty owner for recovery. End this renderer
// with its own isolated Vitest file, without clearing the owner or faking a successful save.
describe('closing a conflicted v0.24.1 edit', () => {
  it('a dirty draft cannot borrow the rename revision to overwrite a delivery during close', async () => {
    const { original, hydrated, service, save, readDisk, dispose } = await openPersistenceFixture('A', undefined, record => {
      record.payload.generationCanvas.nodes[0]!.prompt = 'first cut'
    })
    const nodeId = canvas().nodes[0]!.id
    canvas().updateNodePrompt(nodeId, 'local edit')
    await applyCanvasNodePatch({ projectId: original.id, nodeId, patch: { prompt: 'delivered elsewhere' } })
    const delivered = readDisk()
    const renamed = await service.renameInSession(hydrated, 'Second cut')
    expect(renamed?.parentRevision).toBe(delivered.revision)
    await expect(persistActiveWorkbenchProjectNow('close')).rejects.toThrow('project_binding_stale')
    await expect(dispose()).rejects.toThrow('project_binding_stale')
    expect(save.mock.calls.at(-1)?.[1]).toMatchObject({ kind: 'content', baseRevision: original.revision })
    expect(readDisk()).toMatchObject({ name: 'Second cut', revision: renamed?.revision, payload: delivered.payload })
    expect(canvas().nodes.find(n => n.id === nodeId)?.prompt).toBe('local edit')
  })
})
