import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

const persistMock = vi.hoisted(() => vi.fn())
vi.mock('../adapters/persistNodeImage', () => ({ persistNodeImageBlob: persistMock }))
vi.mock('../../project/projectCanvasReadSurface', () => ({
  withProjectAction: (run: (project: { binding: { projectId: string }; assertCurrent: () => void; signal: AbortSignal }) => unknown) =>
    run({ binding: { projectId: 'p-1' }, assertCurrent() {}, signal: new AbortController().signal }),
}))

import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { clearHistory as __resetGenerationCanvasHistoryForTests } from '../events/canvasPatchHistory'
import { buildContactSheetNode } from './buildContactSheetNode'

const imageNode = (id: string, x: number): GenerationCanvasNode => ({
  id,
  kind: 'image',
  title: id,
  prompt: '',
  categoryId: 'shots',
  position: { x, y: 0 },
  status: 'success',
  result: { id: `res-${id}`, type: 'image', url: `nomi-local://asset/p/${id}.png`, createdAt: 1 },
})

describe('buildContactSheetNode atomic undo & finished status (Items 35 & 69)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    __resetGenerationCanvasHistoryForTests()
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [imageNode('shot-1', 0), imageNode('shot-2', 400)],
      edges: [],
      groups: [],
      selectedNodeIds: ['shot-1', 'shot-2'],
    })
    persistMock.mockResolvedValue({
      media: { url: 'nomi-local://asset/p/contact-sheet.png' },
      localOnly: false,
    })
    vi.stubGlobal('document', {})
    vi.stubGlobal('Image', class { onload?: () => void; naturalWidth = 320; naturalHeight = 180; set src(_url: string) { this.onload?.() } })
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() { return { fillRect() {}, fillText() {}, drawImage() {} } }
      convertToBlob() { return Promise.resolve(new Blob(['png'], { type: 'image/png' })) }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('creates a finished success contact sheet in one atomic undo step so one undo removes it completely', async () => {
    const feedback = vi.fn()
    const ok = await buildContactSheetNode(['shot-1', 'shot-2'], feedback)
    expect(ok).toBe(true)
    expect(feedback).not.toHaveBeenCalled()

    const afterCreate = useGenerationCanvasStore.getState().nodes
    expect(afterCreate).toHaveLength(3)
    const sheet = afterCreate.find((candidate) => candidate.id !== 'shot-1' && candidate.id !== 'shot-2')
    expect(sheet).toBeDefined()
    expect(sheet?.status).toBe('success')
    expect(sheet?.result?.url).toBe('nomi-local://asset/p/contact-sheet.png')
    expect(sheet?.meta?.source).toBe('contact-sheet')

    // One Cmd+Z removes the entire contact sheet card — never leaving an empty idle card behind.
    useGenerationCanvasStore.getState().undo()
    expect(useGenerationCanvasStore.getState().nodes.map((n) => n.id)).toEqual(['shot-1', 'shot-2'])

    // One Redo brings back the finished contact sheet intact.
    useGenerationCanvasStore.getState().redo()
    const restored = useGenerationCanvasStore.getState().nodes.find((n) => n.id === sheet!.id)
    expect(restored?.status).toBe('success')
    expect(restored?.result?.url).toBe('nomi-local://asset/p/contact-sheet.png')
    expect(restored?.meta?.source).toBe('contact-sheet')
  })
})
