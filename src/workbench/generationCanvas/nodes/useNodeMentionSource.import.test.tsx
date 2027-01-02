import React from 'react'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Editor } from '@tiptap/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssetImportFailure } from '../../../../electron/shared/contracts/assetImportResult'
import { captureAssetWriteContext } from '../../../../electron/assets/assetWriteContext'
import { importLocalFile, type LocalFileImportPayload } from '../../../../electron/assets/localFileImport'
import { listProjectAssets } from '../../../../electron/assets/projectAssetStore'
import { readProjectAsync, saveProject } from '../../../../electron/projects/repository'
import { buildWorld } from '../../../../tests/world'
import i18n from '../../../i18n'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import type { ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import type { WorkbenchProjectPayload } from '../../project/projectRecordSchema'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { currentReferenceUrls } from './mentionCandidates'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useNodeMentionSource, type ReferenceImportRetry } from './useNodeMentionSource'

const mocks = vi.hoisted(() => ({
  context: undefined as ProjectExecutionContext | undefined,
  importFile: vi.fn<(file: File, payload: LocalFileImportPayload) => Promise<unknown>>(),
  insertWhenReady: vi.fn<(editor: Editor, selection: Promise<{ url: string; index: () => unknown } | null>, kind: string) => void>(),
}))

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }))
vi.mock('../../assets/insertAssetMentionWhenReady', () => ({ insertAssetMentionWhenReady: mocks.insertWhenReady }))
vi.mock('../../project/projectCanvasReadSurface', async original => ({
  ...await original<object>(),
  withProjectAction: (run: (project: ProjectExecutionContext) => unknown) => mocks.context && run(mocks.context),
}))

const shot: GenerationCanvasNode = { id: 'shot-01', kind: 'video', title: 'Shot 01', position: { x: 0, y: 0 }, prompt: '',
  meta: { modelKey: 'MiniMax-H3', modelVendor: 'apimart', archetype: { id: 'minimax-h3-apimart' } } }
const graph = { nodes: [shot], edges: [] }
const editor = { isDestroyed: false, isEditable: true } as Editor
const failed = (reason: AssetImportFailure['reason']) => ({ ok: false, failure: { code: 'capability_execution_failed', reason } })
const canvas = useGenerationCanvasStore.getState

function selectFile(file: File): React.ChangeEvent<HTMLInputElement> {
  return { target: { files: [file], value: file.name } } as unknown as React.ChangeEvent<HTMLInputElement>
}

describe('画布上传参考从本机入库失败后可恢复', () => {
  let renderer: ReturnType<typeof createReactTestRenderer>
  let source: ReturnType<typeof useNodeMentionSource>
  let current: boolean
  let activeNode: GenerationCanvasNode | undefined
  let retry: ReferenceImportRetry | undefined
  const feedback = vi.fn((_message: string, action?: ReferenceImportRetry) => { retry = action })
  const access = { latestNode: () => activeNode, updateNode: (id: string, patch: Partial<GenerationCanvasNode>) => {
    canvas().updateNode(id, patch)
    activeNode = canvas().nodes.find(node => node.id === id)
  } }

  function Host() {
    source = useNodeMentionSource(shot, feedback, access, graph, editor)
    return null
  }

  beforeEach(() => {
    vi.resetAllMocks()
    current = true
    canvas().restoreSnapshot({ nodes: [shot], edges: [], groups: [], selectedNodeIds: [] })
    activeNode = shot
    retry = undefined
    mocks.context = {
      binding: { projectId: 'sandbox', immutableProjectUuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', projectGeneration: 1 },
      assertCurrent: () => { if (!current) throw new Error('closed fixture project') },
    } as ProjectExecutionContext
    vi.stubGlobal('window', { nomiDesktop: { assets: { importNativeFile: mocks.importFile } } })
    renderer = createReactTestRenderer()
    renderer.render(<Host />)
  })

  afterEach(() => { renderer.close(); vi.unstubAllGlobals() })

  it('重试原卡上的中文文件，无需重选，关闭再开仍指向同一份原件', async () => {
    const rejected = [
      ['no-disk-space', 'assetLibrary.importFreeProjectDiskThenRetry'],
      ['project-not-writable', 'assetLibrary.importProjectNotWritable'],
      ['source-unreadable', 'assetLibrary.importSourceUnreadable'],
      ['media-write-failed', 'assetLibrary.importWriteFailed'],
    ] as const
    const world = buildWorld({ builtinSeeds: false, projects: [{ id: 'sandbox', name: 'Reference fixture' }] })
    const leave = world.activate()
    try {
      const project = world.projects[0] as { id: string; revision: number }
      const { binding } = await captureAssetWriteContext(project.id)
      mocks.context = { ...mocks.context!, binding }
      const bytes = await fs.readFile(path.join(process.cwd(), 'electron/providerAdapter/__fixtures__/certification-media/valid.png'))
      const file = new File([new Uint8Array(bytes)], '一张图.png', { type: 'image/png' })
      let savedUrl: string | undefined
      for (const [reason, reasonKey] of rejected) {
        mocks.importFile.mockClear()
        mocks.insertWhenReady.mockClear()
        feedback.mockClear()
        const choice = selectFile(file)
        mocks.importFile.mockResolvedValueOnce(failed(reason)).mockImplementationOnce(async (selected, payload) => ({
          ok: true, asset: await importLocalFile({ ...payload, bytes: await selected.arrayBuffer() }),
        }))

        source.onUpload(choice)
        await expect(mocks.insertWhenReady.mock.calls[0]![1]).resolves.toBeNull()
        const message = feedback.mock.lastCall?.[0]
        expect(message, reason).toContain(i18n.t(reasonKey))
        expect(message).not.toContain(reason)
        expect(choice.target.value).toBe('')
        expect(mocks.importFile).toHaveBeenCalledTimes(1)
        const action = retry!
        expect(action.fileName).toBe(file.name)

        action.run()
        action.run()
        const selection = await mocks.insertWhenReady.mock.calls[1]![1]
        expect(selection?.url).toMatch(/^nomi-local:\/\/asset\//)
        expect(mocks.importFile).toHaveBeenCalledTimes(2)
        expect(mocks.importFile).toHaveBeenLastCalledWith(file, expect.objectContaining({ ownerNodeId: shot.id, projectBinding: binding }))
        expect(retry).toBeUndefined()
        savedUrl ??= selection!.url
        expect(selection?.url).toBe(savedUrl)
        expect(selection?.index()).toBe(1)
      }

      const stored = listProjectAssets({ projectId: project.id }).items
      expect(stored).toHaveLength(1)
      expect(stored[0]).toMatchObject({ name: file.name, data: { url: savedUrl } })
      expect(currentReferenceUrls(canvas().nodes[0]!, canvas().nodes, canvas().edges)).toContain(savedUrl)
      await saveProject(project.id, { kind: 'content', baseRevision: project.revision,
        payload: { generationCanvas: canvas().readDocumentSnapshot() } })
      renderer.render(null)
      canvas().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
      const reopened = await readProjectAsync(project.id)
      const snapshot = (reopened?.payload as WorkbenchProjectPayload).generationCanvas
      canvas().restoreSnapshot({ ...snapshot, selectedNodeIds: [] }, project.id)
      expect(currentReferenceUrls(canvas().nodes[0]!, canvas().nodes, canvas().edges)).toContain(savedUrl)
      expect(await fs.readFile(listProjectAssets({ projectId: project.id }).items[0]!.data.absolutePath)).toEqual(bytes)
    } finally {
      leave()
      world.cleanup()
    }
  })

  it.each(['project', 'node'])('原 %s 失效后不能重试到别处', async expired => {
    mocks.importFile.mockResolvedValueOnce(failed('no-disk-space'))
    source.onUpload(selectFile(new File(['fixture'], 'picture.png', { type: 'image/png' })))
    await expect(mocks.insertWhenReady.mock.calls[0]![1]).resolves.toBeNull()
    expect(retry).toBeDefined()

    if (expired === 'project') current = false
    else activeNode = undefined
    retry?.run()
    expect(mocks.importFile).toHaveBeenCalledTimes(1)
  })
})
