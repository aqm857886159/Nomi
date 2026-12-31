import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, onTestFinished } from 'vitest'
import { applyStarterFlowToCanvas } from '../../library/libraryStarterFlows'
import type { ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { applyCanvasToolCall } from '../agent/applyCanvasToolCall'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { computeMediaMetaPatch, resolveNodeVisualSize } from '../nodes/nodeSizing'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

// 摆卡时一张卡占多大只有一处说了算：旁边是竖图时，助手摆卡、复制、粘贴、模板落下都不压它；打开老项目一张都不挪。
import { registerCanvasViewMeasure } from '../store/canvasVisibleArea'
vi.mock('../agent/availableModels', async (importOriginal) => ({
  ...await importOriginal<typeof import('../agent/availableModels')>(),
  listAvailableModelsForAgent: vi.fn(async () => []),
}))
vi.mock('../../project/projectCanvasReadSurface', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../project/projectCanvasReadSurface')>(),
  isProjectExecutionContextCurrent: () => true,
}))
let imported = 0
vi.mock('../nodes/clipNodeUpload', () => ({
  importClipNodeAsset: async (file: File) => ({
    asset: { id: `a${++imported}`, name: file.name, kind: 'image', source: 'project', renderUrl: `nomi-local://asset/project-a/${imported}-288x504.jpg`, origin: { source: 'project', projectId: 'project-a', relativePath: file.name } },
    error: null,
  }),
}))
vi.mock('./../adapters/persistNodeImage', () => ({ dataUrlToFile: (_data: string, name: string) => ({ name, type: 'image/jpeg' }) }))

class FakeImage {
  naturalWidth = 0
  naturalHeight = 0
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  set src(url: string) {
    const match = /(\d+)x(\d+)/.exec(url)
    queueMicrotask(() => {
      if (!match) return this.onerror?.()
      this.naturalWidth = Number(match[1])
      this.naturalHeight = Number(match[2])
      this.onload?.()
    })
  }
  removeAttribute() {}
}
beforeAll(() => { vi.stubGlobal('Image', FakeImage) })
afterAll(() => { vi.unstubAllGlobals() })

const PORTRAIT = { width: 1080, height: 1920 }
/** 竖图素材卡在老项目里的样子：存盘尺寸是素材卡默认的 340×280，画出来是高高一张。 */
function portrait(id: string, x: number, y: number, size: GenerationCanvasNode['size'] = { width: 340, height: 280 }): GenerationCanvasNode {
  const result = { id: `${id}-r`, type: 'image' as const, url: `nomi-local://asset/project-a/${id}.png`, createdAt: 1 }
  return {
    id, kind: 'asset', title: id, prompt: '', categoryId: 'shots', position: { x, y }, size, result, history: [result], status: 'success',
    meta: computeMediaMetaPatch({ resultType: 'image', meta: {}, ...PORTRAIT })!.meta,
  }
}

const canvas = () => useGenerationCanvasStore.getState()
const open = (nodes: GenerationCanvasNode[]) => canvas().restoreSnapshot({ nodes, edges: [], groups: [] })
type Box = { id: string; kind: string; position: { x: number; y: number }; size?: { width: number; height: number }; meta?: unknown; result?: unknown }

/** 画出来的框两两相交的那几对里，沾到本次新建卡的。 */
function pressed(nodes: readonly Box[], isNew: (node: Box) => boolean): string[] {
  const boxes = nodes.map((node) => ({ node, ...node.position, ...resolveNodeVisualSize(node as GenerationCanvasNode) }))
  const hits: string[] = []
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    if (!isNew(a.node) && !isNew(b.node)) return
    if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) hits.push(`${a.node.id}×${b.node.id}`)
  }))
  return hits
}
const fresh = (...old: string[]) => (node: Box) => !old.includes(node.id)
const wall = () => [portrait('p1', 0, 0), portrait('p2', 420, 0), portrait('p3', 0, 620), portrait('p4', 420, 620)]

beforeEach(() => { open([]); imported = 0 })

describe('旁边有竖图时新摆的卡不压它', () => {
  // 画布在屏上、缩小看着、已经有卡时，普通新卡会被挪进看得见的那一块；模板排好的位置不许因此变样。
  it.each(['starter-three-pics-vertical-film', 'starter-product-three-scenes', 'starter-person-every-shot'])('模板落下 %s：画布在屏上也照模板排的放、谁也不压', async (starter) => {
    const project = { binding: { projectId: 'project-a', immutableProjectUuid: 'uuid-a', projectGeneration: 1 }, signal: new AbortController().signal, assertCurrent: () => undefined } as unknown as ProjectExecutionContext
    const drop = async () => {
      open(wall())
      const right = Math.max(...canvas().nodes.map((node) => node.position.x + resolveNodeVisualSize(node).width))
      expect(await applyStarterFlowToCanvas(starter, project, { x: right + 80, y: 80 }, ((key: string) => key) as never)).toBe(true)
      // 画出来以后素材卡会按图的真实比例长高：没记尺寸的补上再量。
      return canvas().nodes.map((node) => node.kind === 'asset'
        ? { ...node, meta: computeMediaMetaPatch({ resultType: 'image', meta: node.meta ?? {}, width: 288, height: 504 })?.meta ?? node.meta }
        : node)
    }
    const positions = (nodes: readonly Box[]) => nodes.map((node) => [node.kind, node.position.x, node.position.y])
    const offScreen = positions(await drop())
    onTestFinished(registerCanvasViewMeasure(() => ({
      stage: { width: 1280, height: 933 }, free: { left: 0, top: 0, width: 1280, height: 840 },
      viewport: { categoryId: 'shots', zoom: 0.2, offset: { x: 0, y: 300 } },
    })))
    const shown = await drop()
    expect(positions(shown)).toEqual(offScreen)
    expect(pressed(shown, fresh('p1', 'p2', 'p3', 'p4'))).toEqual([])
  })

  it('助手摆卡', async () => {
    open(wall())
    await applyCanvasToolCall('create_canvas_nodes', { nodes: [1, 2, 3, 4].map((i) => ({ clientId: `n${i}`, kind: i % 2 ? 'image' : 'video', title: `镜头 ${i}`, prompt: 'p' })) })
    expect(canvas().nodes).toHaveLength(8)
    expect(pressed(canvas().nodes, fresh('p1', 'p2', 'p3', 'p4'))).toEqual([])
  })

  it('复制成变体', () => {
    open(wall())
    canvas().duplicateNodeForRegeneration('p1')
    expect(pressed(canvas().nodes, fresh('p1', 'p2', 'p3', 'p4'))).toEqual([])
  })

  it('复制到另一个分类', () => {
    open([portrait('p1', 0, 0), { ...portrait('c1', 0, 300), categoryId: 'cast' }])
    canvas().copyNodeToCategory('p1', 'cast')
    expect(pressed(canvas().nodes.filter((node) => node.categoryId === 'cast'), fresh('c1'))).toEqual([])
  })

  it('复制粘贴', () => {
    open(wall())
    canvas().selectNodes(['p1', 'p2'])
    canvas().copySelectedNodes()
    canvas().pasteNodes()
    expect(canvas().nodes).toHaveLength(6)
    expect(pressed(canvas().nodes, fresh('p1', 'p2', 'p3', 'p4'))).toEqual([])
  })
})

describe('打开老项目', () => {
  it('已经摆好的卡一张都不挪，互相压着的、没记尺寸的、坐标带小数的都原样', () => {
    const saved = [...wall(), portrait('over', 30.5, 40.25), portrait('bare', 900, 0, undefined)]
    const positions = saved.map((node) => ({ id: node.id, ...node.position }))
    open(structuredClone(saved))
    expect(canvas().nodes.map((node) => ({ id: node.id, ...node.position }))).toEqual(positions)
  })
})
