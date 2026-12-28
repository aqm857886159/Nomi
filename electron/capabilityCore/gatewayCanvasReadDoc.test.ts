import fs from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createProjectGateway } from './gateway'
import { setCatalogRowLookup } from './modelAdmissionSchema'
import { ASPECT_EXPLICIT_META_KEY } from '../shared/canvas/aspectExplicit'

const io = vi.hoisted(() => ({
  readProjectAsync: vi.fn(),
  updateProject: vi.fn(),
  requestRenderer: vi.fn(),
  presence: 'closed' as 'open' | 'closed',
}))

vi.mock('../projects/repository', () => ({
  readProjectAsync: io.readProjectAsync,
  updateProject: io.updateProject,
}))

vi.mock('./rendererBridge', () => ({
  requestRenderer: io.requestRenderer,
}))

vi.mock('./canvasReadSurfaceRuntime', () => ({
  canvasReadSurfaceRuntime: { registry: { projectPresence: () => io.presence, lifecycleVersion: () => 0 } },
}))

const RAW_DOCUMENT = {
  nodes: [{
    id: 'node-a',
    kind: 'image',
    title: 'A',
    prompt: 'prompt',
    position: { x: 1, y: 2 },
    result: { id: 'result-a', url: 'https://provider.invalid/a.png', raw: { taskId: 'private-rmw-data' } },
  }],
  edges: [],
  groups: [],
  selectedNodeIds: ['node-a'],
}

describe('ProjectGateway raw canvas document port', () => {
  beforeEach(() => vi.clearAllMocks())

  it('连线画幅只在磁盘路线按需取一次目录，进写队列前取完', async () => {
    const gateway = createProjectGateway('project-a')
    const snapshot = vi.fn(() => () => ({}))
    const base: Awaited<ReturnType<typeof gateway.readDoc>> = { nodes: [
      RAW_DOCUMENT.nodes[0],
      { id: 'v', title: 'video', kind: 'video', position: { x: 1, y: 2 }, meta: { modelKey: 'viduq3', modelVendor: 'apimart' } },
    ], edges: [] }
    const edges = [{ id: 'e', source: 'node-a', target: 'v', mode: 'first_frame' }]
    setCatalogRowLookup(snapshot)
    try {
      io.presence = 'open'
      io.requestRenderer.mockResolvedValue(undefined)
      await gateway.apply({ ...base, edges }, base)
      expect(io.requestRenderer).toHaveBeenCalledOnce()
      expect(io.updateProject).not.toHaveBeenCalled()
      expect.soft(snapshot).not.toHaveBeenCalled()
      io.presence = 'closed'
      io.updateProject.mockResolvedValue({ payload: {} })
      const chosen = { ...base, nodes: base.nodes.map(node => node.kind === 'video'
        ? { ...node, meta: { ...node.meta, [ASPECT_EXPLICIT_META_KEY]: true } } : node) }
      await gateway.apply({ ...chosen, edges }, chosen)
      expect.soft(snapshot).not.toHaveBeenCalled()
      await gateway.apply({ ...base, edges }, base)
      expect(io.updateProject).toHaveBeenCalledTimes(2)
      expect(snapshot).toHaveBeenCalledOnce()
      expect(snapshot.mock.invocationCallOrder[0]).toBeLessThan(io.updateProject.mock.invocationCallOrder[1])
    } finally {
      setCatalogRowLookup(undefined)
    }
  })

  it('does not relabel an external canvas edit as a delayed renderer save', async () => {
    io.presence = 'closed'
    const onDisk = { payload: { generationCanvas: structuredClone(RAW_DOCUMENT), generationCanvasScopeStamp: { epoch: 'renderer', seq: 4 } } }
    io.readProjectAsync.mockResolvedValue(onDisk)
    let saved = onDisk.payload
    io.updateProject.mockImplementation(async (_id: string, change: (current: typeof onDisk) => typeof onDisk) => (saved = change(structuredClone(onDisk)).payload))
    const gateway = createProjectGateway('project-a')
    const base = await gateway.readDoc()
    await gateway.apply({ ...base, nodes: base.nodes.map(node => ({ ...node, prompt: 'external edit' })) }, base)
    expect(saved.generationCanvas.nodes[0].prompt).toBe('external edit')
    expect(saved.generationCanvasScopeStamp).toBeUndefined()
  })

  it('keeps disk and renderer raw reads for write read-modify-write without becoming canvas.read projection', async () => {
    io.readProjectAsync.mockResolvedValue({ payload: { generationCanvas: structuredClone(RAW_DOCUMENT) } })
    io.requestRenderer.mockResolvedValue(structuredClone(RAW_DOCUMENT))

    const gateway = createProjectGateway('project-a')
    io.presence = 'closed'
    const disk = await gateway.readDoc()
    io.presence = 'open'
    const renderer = await gateway.readDoc()

    // Domain repair adds a stable number while retaining the private RMW payload.
    const repaired = { ...RAW_DOCUMENT, nodes: [{ ...RAW_DOCUMENT.nodes[0], shotIndex: 1 }] }
    expect(disk).toEqual(repaired)
    expect(renderer).toEqual(repaired)
    expect(JSON.stringify(disk)).toContain('private-rmw-data')
    expect(JSON.stringify(renderer)).toContain('private-rmw-data')
    expect(io.readProjectAsync).toHaveBeenCalledExactlyOnceWith('project-a')
    expect(io.requestRenderer).toHaveBeenCalledWith(
      'canvas.read-doc',
      { projectId: 'project-a' },
      15_000,
    )
  })

  it('binds only the private renderer RMW op to readDocumentSnapshot', () => {
    const source = fs.readFileSync(
      new URL('../../src/workbench/capability/capabilityApplyHandler.ts', import.meta.url),
      'utf8',
    )

    expect(source).toMatch(/case 'canvas\.read-doc':\s*return useGenerationCanvasStore\.getState\(\)\.readDocumentSnapshot\(\)/)
    expect(source).not.toMatch(/case 'canvas\.read':/)
  })
})
