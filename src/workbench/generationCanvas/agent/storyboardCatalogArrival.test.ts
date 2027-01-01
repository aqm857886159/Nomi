// 助手写分镜时目录还在读（刚打开项目、刚换型号、刚接新家）：等它到，不能当成「型号不在目录」拒掉。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildAgentModelEntries } from './availableModels'
import { applyCanvasToolCall } from './applyCanvasToolCall'
import { useWorkbenchStore } from '../../workbenchStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { notifyModelOptionsRefresh, resetCatalogStoreForTests } from '../../../config/modelCatalogCache'
import { recommendationRowsForOptions, recommendationSnapshotForRows } from '../../../../tests/parity/generationRecommendations.testkit'

const option = { value: 'imagen-4', modelKey: 'imagen-4', vendor: 'google', label: 'Imagen 4', kind: 'image' as const }
const rows = recommendationRowsForOptions([option])
const snapshot = { revision: 1, vendors: [{ key: 'google', name: 'Google', enabled: true, authType: 'none' }], models: rows, mappings: [], generationRecommendations: recommendationSnapshotForRows(rows) }
const late = () => new Promise(resolve => setTimeout(() => resolve(snapshot), 2000))

beforeEach(() => {
  resetCatalogStoreForTests()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useWorkbenchStore.getState().hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'doc', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }], 'doc')
  useWorkbenchStore.getState().hydrateStoryboardDesigns({})
})
afterEach(() => { vi.unstubAllGlobals() })

const plan = { title: 't', anchors: [{ id: 'hero', kind: 'character' as const, carrier: 'visual' as const, name: '林晚', description: '短发', referenceUrl: 'https://example.com/a.png', referenceKind: 'image' as const }],
  shots: [{ index: 1, shotKind: 'image' as const, prompt: '雨夜', durationSec: 0, anchorIds: ['hero'] }] }

describe('目录快照晚到，分镜照写', () => {
  it.each([['晚 2 秒到', false], ['读到一半目录又换了', true]] as const)('%s', async (_name, refreshed) => {
    const read = vi.fn(late)
    vi.stubGlobal('window', { nomiDesktop: { modelCatalog: { snapshot: read, listAgentModels: async () => ({ revision: 'r1', entries: buildAgentModelEntries([option]) }) } }, addEventListener: () => {}, removeEventListener: () => {}, setTimeout, clearTimeout })
    if (refreshed) setTimeout(() => notifyModelOptionsRefresh('all'), 500)
    await expect(applyCanvasToolCall('propose_storyboard_plan', plan)).resolves.toMatchObject({ status: 'applied' })
    expect(useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc).toHaveLength(1)
  })
})
