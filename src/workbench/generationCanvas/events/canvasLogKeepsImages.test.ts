// 换图的三处（上传、截图裁剪、网页图存成本机文件）都在真 store 上走一遍，看日志里留下什么、撤销回到哪。
// 日志原样写字，图片的 base64 就不能进去：一张图几 MB，一次上传写两遍；存好的本机地址又必须进去，不然断开重开还是旧链接。
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

const fixture = vi.hoisted(() => ({
  opened: null as null | ((project: unknown) => void), saved: null as null | ((saved: unknown) => void), store: vi.fn(),
}))
vi.mock('../../project/projectCanvasReadSurface', async (original) => ({
  ...await original<typeof import('../../project/projectCanvasReadSurface')>(),
  isProjectExecutionContextCurrent: () => true,
  subscribeProjectOpened: (listener: (project: unknown) => void) => { fixture.opened = listener; return () => {} },
}))
vi.mock('../adapters/persistNodeImage', () => ({ persistNodeMediaFile: fixture.store }))
vi.mock('../runner/resultAssetLocalization', async (original) => ({
  ...await original<typeof import('../runner/resultAssetLocalization')>(),
  saveRemoteMedia: () => new Promise(() => {}),
  subscribeRemoteMediaSaved: (listener: (saved: unknown) => void) => { fixture.saved = listener; return () => {} },
}))

import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { clearHistory as __resetGenerationCanvasHistoryForTests } from './canvasPatchHistory'
import { setCanvasEventSinkForTests, type CanvasShadowEvent } from './canvasEventEmitter'
import { useNodeImageUpload } from '../adapters/useNodeImageUpload'
import { useAssetImportProgressStore } from '../store/assetImportProgressStore'
import { initResultMediaBackfillBridge } from '../resultMediaBackfillBridge'

const PICTURE = 'blob:temporary-image-preview'
const project = { binding: { projectId: 'p' }, signal: new AbortController().signal, assertCurrent() {} } as unknown as ProjectExecutionContext
const store = () => useGenerationCanvasStore.getState()
const card = () => store().nodes[0]
let logged: CanvasShadowEvent[] = []

function open(partial: Partial<GenerationCanvasNode> = {}): void {
  store().restoreSnapshot({ nodes: [{ id: 'card', kind: 'image', title: 'card', categoryId: 'shots', position: { x: 0, y: 0 }, meta: {}, ...partial }], edges: [], groups: [] })
  __resetGenerationCanvasHistoryForTests()
  logged = []
}
beforeEach(() => {
  vi.stubGlobal('window', globalThis)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue(PICTURE)
  setCanvasEventSinkForTests((batch) => logged.push(...batch))
})
afterEach(() => { setCanvasEventSinkForTests(null); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('卡片上传一张图', () => {
  const upload = () => {
    let run!: ReturnType<typeof useNodeImageUpload>
    renderToString(createElement(() => { run = useNodeImageUpload('card', 'test'); return null }))
    run.upload(new File(['x'], 'a.png', { type: 'image/png' }), project)
  }

  it('先看到图，存好才记日志；⌘Z 一步回到上传前', async () => {
    open()
    let done!: (media: unknown) => void
    fixture.store.mockReturnValue(new Promise((resolve) => { done = resolve }))
    const revision = store().persistRevision
    upload()
    expect(useAssetImportProgressStore.getState().byNode.card?.previewUrl).toBe(PICTURE)
    expect(card().result).toBeUndefined()
    expect([logged.length, store().persistRevision]).toEqual([0, revision])
    done({ url: 'nomi-local://asset/p/a.png' })
    await vi.waitFor(() => expect(card().result?.url).toBe('nomi-local://asset/p/a.png'))
    expect(JSON.stringify(logged)).toContain('nomi-local://asset/p/a.png')
    expect(JSON.stringify(logged)).not.toContain(PICTURE)
    expect(JSON.stringify(logged)).not.toContain('base64')
    store().undo()
    expect(card().result).toBeUndefined()
  })

  it.each([['回说没存成', () => Promise.resolve(null)], ['直接报错', () => Promise.reject(new Error('disk'))]])('图存不成（%s）：原卡可重试，预览不进日志和存盘', async (_name, outcome) => {
    open()
    fixture.store.mockImplementation(outcome)
    const revision = store().persistRevision
    upload()
    await vi.waitFor(() => expect(card().meta?.uploadStatus).toBe('failed'))
    expect(store().persistRevision).toBeGreaterThan(revision)
    expect(card()).toMatchObject({ status: 'error', meta: { retryableImport: true } })
    expect(card().result).toBeUndefined()
    expect(JSON.stringify(logged)).not.toContain(PICTURE)
  })
})

it('网页图存成本机文件：新地址进日志，不占创作者的一步撤销', () => {
  const remote = { id: 'r', type: 'image' as const, url: 'https://cdn.example/a.png', createdAt: 1 }
  open({ result: remote, history: [remote], status: 'success' })
  const dispose = initResultMediaBackfillBridge(null)
  fixture.opened!(project)
  store().captureHistory()
  store().moveNode('card', { x: 9, y: 9 })
  logged = []
  fixture.saved!({ projectId: 'p', sourceUrl: remote.url, kind: 'image', asset: { id: 'a', name: 'a', data: { url: 'nomi-local://asset/p/a.png' } } })
  expect(card().result?.url).toBe('nomi-local://asset/p/a.png')
  expect(JSON.stringify(logged)).toContain('nomi-local://asset/p/a.png')
  store().undo()
  expect(card().position).toEqual({ x: 0, y: 0 })
  expect(card().result?.url).toBe('nomi-local://asset/p/a.png')
  dispose()
})
