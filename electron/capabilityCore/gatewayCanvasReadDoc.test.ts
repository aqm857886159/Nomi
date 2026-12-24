import fs from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createProjectGateway } from './gateway'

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
