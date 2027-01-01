import React from 'react'
import type { Editor } from '@tiptap/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssetImportError } from '../../../../electron/shared/contracts/assetImportResult'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import type { ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useNodeMentionSource, type ReferenceImportRetry } from './useNodeMentionSource'

const mocks = vi.hoisted(() => ({
  context: undefined as ProjectExecutionContext | undefined,
  importFile: vi.fn<(file: File, nodeId: string, context: ProjectExecutionContext) => Promise<string>>(),
  insertWhenReady: vi.fn<(editor: Editor, selection: Promise<unknown>, kind: string) => void>(),
}))

vi.mock('./useNodeAssetDrop', () => ({ importNodeReferenceFile: mocks.importFile }))
vi.mock('../../assets/insertAssetMentionWhenReady', () => ({ insertAssetMentionWhenReady: mocks.insertWhenReady }))
vi.mock('../../project/projectCanvasReadSurface', async original => ({
  ...await original<object>(),
  withProjectAction: (run: (project: ProjectExecutionContext) => unknown) => mocks.context && run(mocks.context),
}))

const shot: GenerationCanvasNode = { id: 'shot-01', kind: 'video', title: 'Shot 01', position: { x: 0, y: 0 }, prompt: '' }
const graph = { nodes: [shot], edges: [] }
const editor = { isDestroyed: false, isEditable: true } as Editor
const noSpace = new AssetImportError({ code: 'capability_execution_failed', reason: 'no-disk-space' })
const savedUrl = 'nomi-local://asset/sandbox/picture.png'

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
  const access = { latestNode: () => activeNode, updateNode: vi.fn() }

  function Host() {
    source = useNodeMentionSource(shot, feedback, access, graph, editor)
    return null
  }

  beforeEach(() => {
    vi.resetAllMocks()
    current = true
    activeNode = shot
    retry = undefined
    mocks.context = {
      binding: { projectId: 'sandbox', immutableProjectUuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', projectGeneration: 1 },
      assertCurrent: () => { if (!current) throw new Error('closed fixture project') },
    } as ProjectExecutionContext
    renderer = createReactTestRenderer()
    renderer.render(<Host />)
  })

  afterEach(() => { renderer.close() })

  it('留住中文文件，只在用户点重试时发一次，并复用原文件和项目', async () => {
    const file = new File(['fixture'], '一张图.png', { type: 'image/png' })
    const choice = selectFile(file)
    mocks.importFile.mockRejectedValueOnce(noSpace).mockResolvedValueOnce(savedUrl)

    source.onUpload(choice)
    const firstSelection = mocks.insertWhenReady.mock.calls[0]![1]
    await expect(firstSelection).resolves.toBeNull()
    expect(choice.target.value).toBe('')
    expect(mocks.importFile).toHaveBeenCalledTimes(1)
    const action = retry!
    expect(action.fileName).toBe(file.name)

    action.run()
    action.run()
    await expect(mocks.insertWhenReady.mock.calls[1]![1]).resolves.toMatchObject({ url: savedUrl })
    expect(mocks.importFile).toHaveBeenCalledTimes(2)
    expect(mocks.importFile).toHaveBeenLastCalledWith(file, shot.id, mocks.context)
    expect(retry).toBeUndefined()
  })

  it.each(['project', 'node'])('原 %s 失效后不能重试到别处', async expired => {
    mocks.importFile.mockRejectedValueOnce(noSpace)
    source.onUpload(selectFile(new File(['fixture'], 'picture.png', { type: 'image/png' })))
    await expect(mocks.insertWhenReady.mock.calls[0]![1]).resolves.toBeNull()
    expect(retry).toBeDefined()

    if (expired === 'project') current = false
    else activeNode = undefined
    retry?.run()
    expect(mocks.importFile).toHaveBeenCalledTimes(1)
  })
})
