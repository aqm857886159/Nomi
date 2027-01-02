import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { AssetImportError } from '../../../../electron/shared/contracts/assetImportResult'
import { useGenerationPageLayerTenants } from '../../generation/pageLayerContext'
import { useWorkbenchStore } from '../../workbenchStore'
import { applyStarterFlowToCanvas } from '../../library/libraryStarterFlows'
import { viewedAspect } from '../../timeline/composition'
import { clearHistory } from '../events/canvasPatchHistory'
import { readClipNodeMeta, clipNodeTimeline } from '../nodes/clipNodeModel'
import { DIRECTOR_PROJECT_META_KEY } from '../nodes/director/model/directorNodeMeta'
import { normalizeDirectorProject } from '../nodes/director/model/directorProject'
import { useNodePromptFocusStore } from '../nodes/nodePromptFocus'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { applyCanvasExample } from './applyCanvasExample'
import { prepareCanvasExample, type CanvasExampleImportProgress } from './canvasExampleAssets'
import { CANVAS_EXAMPLES, showCanvasExamples, type CanvasExample } from './canvasExamplesModel'

// 只替换最后的磁盘回执。随包文件、剪辑装配、导演台、手动连线总闸和撤销都走产品实现。
const { write, missingFiles } = vi.hoisted(() => ({ write: vi.fn(), missingFiles: vi.fn() }))
vi.mock('../../api/assetUploadApi', async original => ({
  ...(await original<typeof import('../../api/assetUploadApi')>()), importWorkbenchLocalAssetFile: write,
}))

const project = {
  binding: { projectId: 'test', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 },
  signal: new AbortController().signal, assertCurrent: () => undefined,
}
const state = () => useGenerationCanvasStore.getState()
const position = { x: 120, y: 380 }
const prepare = (id: CanvasExample, active = () => true) => prepareCanvasExample(id, project, active, i18n.t)
const place = async (id: CanvasExample) => {
  const plan = await prepare(id)
  if (!plan) throw new Error(`No plan for ${id}`)
  applyCanvasExample(plan, position)
}

beforeEach(() => {
  clearHistory()
  state().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  useWorkbenchStore.setState({ activeCategoryId: 'shots' })
  missingFiles.mockReset().mockResolvedValue([])
  write.mockReset().mockImplementation(async (file: File) => {
    expect(file.size).toBeGreaterThan(0)
    const id = `asset-${write.mock.calls.length}`
    return { id, name: file.name, data: { url: `nomi-local://asset/test/${id}`, relativePath: file.name } }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  useNodePromptFocusStore.setState({ request: null })
  useGenerationPageLayerTenants.setState({ open: {} })
  useWorkbenchStore.setState({ activeCategoryId: 'shots' })
})

describe('canvas examples', () => {
  it('keeps one guide for an entirely empty writable shots project', () => {
    expect(CANVAS_EXAMPLES).toEqual(['move', 'same', 'fix', 'stage3d', 'cuts', 'join'])
    expect(showCanvasExamples('shots', 0, false)).toBe(true)
    expect(showCanvasExamples('shots', 1, false)).toBe(false)
    expect(showCanvasExamples('shots', 0, true)).toBe(false)
    for (const category of ['cast', 'scene', 'prop', 'audio', 'custom']) {
      expect(showCanvasExamples(category, 0, false)).toBe(false)
    }
  })

  it.each([...CANVAS_EXAMPLES, 'sample'] as const)('prepares %s locally without a model and reverses the whole action once', async id => {
    const before = state().readDocumentSnapshot()
    await place(id)
    const { nodes, edges, selectedNodeIds } = state()
    const source = nodes[0]!
    expect(nodes.every(node => !node.runs?.length && (node.status === 'idle' || node.status === 'success'))).toBe(true)
    if (id === 'move' || id === 'same') {
      const outputs = nodes.slice(1)
      expect(outputs).toHaveLength(id === 'move' ? 1 : 3)
      expect(source.result?.type).toBe('image')
      expect(outputs.every(node => node.kind === (id === 'move' ? 'video' : 'image') && node.prompt && !node.result)).toBe(true)
      expect(edges).toEqual(outputs.map(node => expect.objectContaining({
        source: source.id, target: node.id, mode: id === 'move' ? 'first_frame' : 'reference',
      })))
      if (id === 'move') expect(selectedNodeIds).toEqual([outputs[0]!.id])
    } else if (id === 'fix' || id === 'cuts') {
      expect(source.result?.type).toBe(id === 'fix' ? 'image' : 'video')
      expect(selectedNodeIds).toEqual([source.id])
      expect(useNodePromptFocusStore.getState().request).toMatchObject({ nodeId: source.id, toolbar: id === 'fix' ? 'refine' : 'shot-cuts' })
    } else if (id === 'stage3d') {
      expect(source.kind).toBe('director')
      expect(write).not.toHaveBeenCalled()
      const scene = normalizeDirectorProject(source.meta?.[DIRECTOR_PROJECT_META_KEY], 'test').scenes[0]!
      expect(scene.objects.some(object => object.type === 'character')).toBe(true)
      expect(scene.objects.length).toBeGreaterThan(1)
      expect(Object.keys(source.meta ?? {})).not.toContain('cameraMoveAutoCapture')
      expect(scene.cameras).toHaveLength(1)
      expect(useGenerationPageLayerTenants.getState().open[source.id]?.director).toBe(true)
    } else if (id === 'join') {
      expect(source.kind).toBe('clip')
      const clip = readClipNodeMeta(source.meta)
      expect(clip.clips).toHaveLength(4)
      expect(clip.clips.every(item => item.url.startsWith('nomi-local://'))).toBe(true)
      expect(clipNodeTimeline(clip).tracks[0]?.clips).toHaveLength(4)
    } else {
      expect(nodes.map(node => node.result?.type)).toEqual(['image', 'video'])
      expect(selectedNodeIds).toEqual([])
    }
    state().undo()
    expect(state().readDocumentSnapshot()).toEqual(before)
  })

  it('keeps the three-picture starter and its saved copy linked to exactly three five-second inputs', async () => {
    const before = state().readDocumentSnapshot()
    const verifyClip = (clipId: string) => {
      const { nodes, edges } = state()
      const inputs = edges.filter(edge => edge.target === clipId).map(edge => edge.source)
      expect(new Set(inputs).size).toBe(3)
      const meta = readClipNodeMeta(nodes.find(node => node.id === clipId)!.meta)
      const timeline = clipNodeTimeline(meta)
      const clips = timeline.tracks[0]!.clips
      expect(clips.map(clip => clip.sourceNodeId)).toEqual(inputs)
      expect(clips.map(clip => clip.url)).toEqual(inputs.map(id => nodes.find(node => node.id === id)!.result!.url))
      expect(clips.map(clip => [clip.startFrame, clip.endFrame])).toEqual([[0, 150], [150, 300], [300, 450]])
      expect(viewedAspect(timeline)).toBe('9:16')
    }
    expect(await applyStarterFlowToCanvas('starter-three-pics-vertical-film', project, position, i18n.t)).toBe(true)
    expect(write).toHaveBeenCalledTimes(3)
    const clip = state().nodes.find(node => node.kind === 'clip')!
    verifyClip(clip.id)
    state().undo()
    expect(state().readDocumentSnapshot()).toEqual(before)
    state().redo()
    state().selectAllNodes('shots')
    const template = state().saveSelectedAsWorkflowTemplate('three')!
    const copy = state().instantiateWorkflowTemplateSnapshot(template, { x: 1500, y: 200 })
    const next = copy.find(node => node.kind === 'clip')!
    expect(next.id).not.toBe(clip.id)
    verifyClip(next.id)
    verifyClip(clip.id)
    expect(write).toHaveBeenCalledTimes(3)
  })

  it('leaves the graph alone when an import fails or the guide closes during import', async () => {
    write.mockRejectedValueOnce(new Error('copy failed'))
    await expect(prepare('sample')).rejects.toThrow('copy failed')
    const plan = await prepare('join', () => write.mock.calls.length < 2)
    expect(plan).toBeNull()
    expect(write).toHaveBeenCalledTimes(2)
    expect(state().nodes).toEqual([])
  })

  it('reuses the installed photo after a video failure only within the original project lifetime', async () => {
    vi.stubGlobal('window', { nomiDesktop: { assets: { missingFiles } } })
    const progress: CanvasExampleImportProgress = { owner: null, assets: new Map() }
    const failure = new AssetImportError({ code: 'capability_execution_failed', reason: 'no-disk-space' })
    const controller = new AbortController()
    const makeAttemptContext = () => ({
      ...project, signal: AbortSignal.any([controller.signal]), assertCurrent: () => controller.signal.throwIfAborted(),
    })
    const original = makeAttemptContext()
    write.mockImplementationOnce(async (file: File) => ({
      id: 'original-photo', name: file.name, data: { url: 'nomi-local://asset/test/photo', relativePath: file.name },
    })).mockRejectedValueOnce(failure)
    const attempt = (context = makeAttemptContext()) => prepareCanvasExample('sample', context, () => true, i18n.t, progress)
    await expect(attempt()).rejects.toBe(failure)
    expect(state().nodes).toEqual([])
    expect(write.mock.calls.map(([file]) => file.type)).toEqual(['image/webp', 'video/mp4'])
    await expect(attempt()).resolves.toMatchObject({ source: { id: 'original-photo' }, film: { id: 'asset-3' } })
    expect(write.mock.calls.map(([file]) => file.type)).toEqual(['image/webp', 'video/mp4', 'video/mp4'])
    expect(missingFiles).toHaveBeenCalledExactlyOnceWith({
      urls: ['nomi-local://asset/test/photo'], verifyUploadContent: { projectId: 'test' },
    })
    controller.abort()
    const reopened = { ...original, signal: new AbortController().signal, assertCurrent: () => undefined }
    await expect(attempt(reopened)).resolves.toMatchObject({ source: { id: 'asset-4' }, film: { id: 'asset-5' } })
  })

  it('imports a fresh photo if the asset drawer deleted it after a partial insert', async () => {
    vi.stubGlobal('window', { nomiDesktop: { assets: { missingFiles } } })
    const progress: CanvasExampleImportProgress = { owner: null, assets: new Map() }
    const attempt = () => prepareCanvasExample('sample', project, () => true, i18n.t, progress)
    write.mockImplementationOnce(async (file: File) => ({
      id: 'deleted-photo', name: file.name, data: { url: 'nomi-local://asset/test/deleted', relativePath: file.name },
    })).mockRejectedValueOnce(new AssetImportError({ code: 'capability_execution_failed', reason: 'no-disk-space' }))
    await expect(attempt()).rejects.toMatchObject({ reason: 'no-disk-space' })
    missingFiles.mockResolvedValueOnce(['nomi-local://asset/test/deleted'])
    await expect(attempt()).resolves.toMatchObject({ source: { id: 'asset-3' }, film: { id: 'asset-4' } })
  })

  it('never overwrites a concurrent edit or applies a late plan in another category', async () => {
    const plan = await prepare('same')
    if (!plan) throw new Error('missing plan')
    useWorkbenchStore.setState({ activeCategoryId: 'cast' })
    applyCanvasExample(plan, position)
    expect(state().nodes).toEqual([])
    useWorkbenchStore.setState({ activeCategoryId: 'shots' })
    state().addNode({ kind: 'text', categoryId: 'cast', prompt: 'keep' })
    const before = state().readDocumentSnapshot()
    applyCanvasExample(plan, position)
    expect(state().readDocumentSnapshot()).toEqual(before)
  })
})
