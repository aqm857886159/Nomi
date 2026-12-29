import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import * as log from '../../../electron/events/eventLogRepository'
import type { NewNomiEvent } from '../../../electron/events/types'
import { listProjectAssets, writeAsset } from '../../../electron/assets/projectAssetStore'
import { unverifiedLocalUploads } from '../../../electron/assets/localAssetFile'
import { openPersistenceFixture } from '../../../tests/fixtures/openPersistenceSession'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createWorkbenchProjectPersistenceService } from './projectPersistenceService'
import { persistActiveWorkbenchProjectNow } from './workbenchProjectSession'

vi.mock('../../design', () => ({ confirmDialog: async () => true }))
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }))

it('recovers only the same interrupted v1 drop from a shared original without replaying the masked patch', async () => {
  const session = await openPersistenceFixture('A', undefined, record => {
    record.payload.generationCanvas = { nodes: [], edges: [], groups: [] }
    delete record.payload.generationCanvasLastSeq
    delete record.payload.pendingAssetDeletions
  })
  await session.dispose()
  const { id: projectId, payload, revision } = session.readDisk()
  const bytes = fs.readFileSync(path.join(__dirname, '../../../electron/providerAdapter/__fixtures__/certification-media/valid.jpg'))
  await writeAsset(projectId, bytes, 'first.jpg', 'image/jpeg', { kind: 'upload' })
  const asset = listProjectAssets({ projectId, kind: 'upload', limit: 500 }).items.find(item => item.name === 'first.jpg')!
  const txnId = 'asset-import-' + crypto.randomUUID()
  const batch: NewNomiEvent[] = []
  const push = (type: string, data: Record<string, unknown>, txn = txnId) => {
    batch.push({ type, payload: data, id: crypto.randomUUID(), source: 'user', txnId: txn })
  }
  push('canvas.snapshot.restored', { snapshot: payload.generationCanvas })
  const cards = ['shared', 'late', 'other', 'replaced', 'also-late'].map((id, index) => {
    const fileName = id + '.jpg'
    const node = { id, kind: 'asset' as const, title: fileName, position: { x: 300 * index, y: 20 }, status: 'idle' as const, history: [] }
    const start = { status: 'idle' as const, meta: { source: 'local-drop', fileName, uploadStatus: 'uploading' } }
    push('canvas.node.added', { node })
    push('canvas.node.updated', { nodeId: id, patch: start })
    const result = { id: 'asset-' + id + '-' + asset.id, assetId: asset.id, type: 'image' as const, url: asset.data.url,
      raw: { asset }, createdAt: 1 }
    const done = { status: 'success' as const, result, history: [result],
      meta: { source: 'asset-upload', fileName, uploadStatus: 'uploaded', serverAssetId: asset.id } }
    return { node, start, done }
  })
  const finish = (index: number, txn = txnId) => {
    const { node, done } = cards[index]!
    const masked = { ...done.result, url: '<path>', raw: { asset: { ...asset, data: {
      kind: 'upload', contentHash: asset.data.contentHash, size: asset.data.size, contentType: 'image/jpeg', url: '<path>',
    } } } }
    push('canvas.node.updated', { nodeId: node.id, patch: { ...done, result: masked, history: [masked] } }, txn)
  }
  finish(0)
  const savedCount = batch.length
  finish(2, 'asset-import-' + crypto.randomUUID())
  finish(4) // Both later siblings used the same bytes and finished out of canvas order.
  finish(1)
  finish(3)
  push('canvas.node.updated', { nodeId: 'replaced', patch: cards[3]!.start }, 'asset-import-' + crypto.randomUUID())
  // Freeze the old v1 wire format in the isolated log, including masked URLs. The manifest uses the real save.
  const file = path.join(session.rootPath, '.nomi/events/log-0.jsonl')
  const previous = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trimEnd() + '\n' : ''
  const written = log.appendEvents(projectId, batch)
  expect(written).toHaveLength(batch.length)
  const cursor = written[savedCount - 1]!.seq
  fs.writeFileSync(file, previous + written.map(event => JSON.stringify({ ...event, v: 1 })).join('\n') + '\n')
  const nodes = cards.map(({ node, start, done }, index) => ({ ...node, ...(index ? start : done) }))
  await session.save(projectId, { kind: 'content', baseRevision: revision ?? 0, payload: {
    ...payload, generationCanvas: { ...payload.generationCanvas, nodes }, generationCanvasLastSeq: cursor,
  } })
  const manifest = session.bytes()
  const missingFiles = vi.fn(({ urls, verifyUploadContent }: { urls: string[]; verifyUploadContent: { projectId: string } }) =>
    unverifiedLocalUploads(verifyUploadContent.projectId, urls))
  Object.assign(session.events, { legacyUploadReceipts: async (id: string, seq: number) => log.readLegacyUploadReceipts(id, seq) })
  Object.assign(window.nomiDesktop!, { assets: { list: async (input: unknown) => listProjectAssets(input), missingFiles } })
  const opened = await session.reopen()
  if (!opened) throw new Error('project did not reopen')
  expect(log.readRecoveryTail(projectId, cursor)).toEqual([])
  const state = useGenerationCanvasStore.getState()
  const expectCards = (actual: typeof state.nodes) => {
    expect(actual.map(node => [node.id, node.status, node.result?.url])).toEqual([
      ['shared', 'success', asset.data.url], ['late', 'success', asset.data.url],
      ['other', 'error', undefined], ['replaced', 'error', undefined], ['also-late', 'success', asset.data.url],
    ])
    for (const index of [0, 1, 4]) {
      const card = cards[index]!
      const result = { id: card.done.result.id, assetId: asset.id, url: asset.data.url }
      expect(actual[index]).toMatchObject({ position: card.node.position, result, history: [result], meta: { serverAssetId: asset.id } })
    }
    expect(actual.slice(2, 4).every(node => node.meta?.retryableImport === true)).toBe(true)
  }
  expectCards(state.nodes)
  expect(missingFiles).toHaveBeenCalledWith({ urls: [asset.data.url], verifyUploadContent: { projectId } })
  expect(state.canUndo).toBe(false)
  expect(session.bytes()).toBe(manifest)
  const detach = session.bind(opened)
  try {
    state.updateNodePrompt('shared', 'after recovery')
    await persistActiveWorkbenchProjectNow()
  } finally {
    await detach()
  }
  const saved = session.readDisk().payload.generationCanvas
  expect(saved.nodes[0]?.prompt).toBe('after recovery')
  expectCards(saved.nodes)
  state.restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] }, 'empty')
  const fresh = createWorkbenchProjectPersistenceService({ setActiveProject: vi.fn(), isActiveProject: () => true })
  expect(await fresh.hydrateProject(projectId, session.guard)).not.toBeNull()
  expectCards(useGenerationCanvasStore.getState().nodes)
  expect(missingFiles).toHaveBeenCalledTimes(1)
})
