// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { createEmptyStoryboardPlan } from '../generationCanvas/agent/storyboardPlan'
import { editShot } from '../generationCanvas/agent/storyboardPlanEdits'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { createDefaultWorkbenchDocument, type StoryboardDesign, type WorkbenchDocument } from '../workbenchTypes'
import {
  createAndOpenCreationDocument,
  resetCreationEditorFocusForTests,
  useCreationEditorFocusStore,
} from './creationEditorFocus'
import {
  deriveDesignShotPreview,
  deriveDocumentExcerpt,
  deriveStoryboardRowStatus,
  isDocsDrawerBlankProject,
  isUntouchedStarterStoryboard,
  visibleDocStoryboardDesigns,
} from './creationDocsDrawerModel'
import DocumentListSidebar from './DocumentListSidebar'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

function makeDoc(id: string, title: string, text = '', updatedAt = 10): WorkbenchDocument {
  return {
    id,
    version: 1,
    title,
    contentJson: text
      ? { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }
      : { type: 'doc', content: [] },
    updatedAt,
  }
}

function makeDesign(
  id: string,
  documentId: string,
  title: string,
  shotCount: number,
  opts?: { committed?: boolean; sourceUpdatedAt?: number; shotKinds?: readonly ('image' | 'video')[] },
): StoryboardDesign {
  return {
    id,
    documentId,
    title,
    committed: opts?.committed ?? false,
    status: opts?.committed ? 'committed' : 'draft',
    sourceDocumentUpdatedAt: opts?.sourceUpdatedAt ?? 10,
    createdAt: 10,
    updatedAt: 10,
    plan: {
      title,
      profileKey: 'genre.short-drama',
      anchors: [],
      scenes: [{ id: 's1', title: 'S1' }],
      shots: Array.from({ length: shotCount }, (_, idx) => ({
        index: idx + 1,
        shotId: `shot-${idx + 1}`,
        sceneId: 's1',
        shotKind: opts?.shotKinds?.[idx] ?? 'image',
        durationSec: 3,
        anchorIds: [],
        prompt: `Shot ${idx + 1}`,
      })),
    },
  }
}

function makeShotNode(
  id: string,
  designId: string,
  shotId: string,
  result?: { type: 'image' | 'video'; url: string; thumbnailUrl?: string },
): GenerationCanvasNode {
  return {
    id,
    kind: result?.type === 'video' ? 'video' : 'image',
    title: id,
    categoryId: 'shots',
    position: { x: 0, y: 0 },
    size: { width: 200, height: 320 },
    meta: { storyboardDesignId: designId, shotId },
    result: result
      ? { id: `res-${id}`, type: result.type, url: result.url, thumbnailUrl: result.thumbnailUrl, createdAt: 1 }
      : undefined,
  } as unknown as GenerationCanvasNode
}

describe('DocumentListSidebar（图 12：文稿抽屉）', () => {
  let root: Root | null = null
  let host: HTMLDivElement | null = null

  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    resetCreationEditorFocusForTests()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    const blank = createDefaultWorkbenchDocument()
    useWorkbenchStore.setState({
      workspaceMode: 'generation',
      workbenchDocuments: [blank],
      activeDocumentId: blank.id,
      activeStoryboardId: null,
      storyboardDesignsByDocumentId: {},
    })
  })

  afterEach(async () => {
    if (root) {
      await act(async () => root!.unmount())
      root = null
    }
    host?.remove()
    host = null
    resetCreationEditorFocusForTests()
    await i18n.changeLanguage('zh-CN')
    vi.unstubAllGlobals()
  })

  const mountSidebar = async () => {
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root!.render(
      <MantineProvider>
        <DocumentListSidebar />
      </MantineProvider>,
    ))
  }

  it('空白项目呈现可点空白稿纸，点击即切回创作页并递增编辑器聚焦请求（同文稿重选也触发）', async () => {
    const docId = useWorkbenchStore.getState().workbenchDocuments[0]!.id
    expect(isDocsDrawerBlankProject(useWorkbenchStore.getState().workbenchDocuments, {})).toBe(true)

    await mountSidebar()
    const sheet = host!.querySelector<HTMLButtonElement>('[data-docs-blank-sheet]')
    expect(sheet).not.toBeNull()
    expect(sheet!.textContent).toContain(i18n.t('creationAi.documentList.blankSheetPrompt'))

    await act(async () => { sheet!.click() })
    expect(useWorkbenchStore.getState().workspaceMode).toBe('creation')
    expect(useWorkbenchStore.getState().activeDocumentId).toBe(docId)
    expect(useWorkbenchStore.getState().activeStoryboardId).toBeNull()
    const firstSeq = useCreationEditorFocusStore.getState().request?.seq ?? 0
    expect(firstSeq).toBeGreaterThan(0)
    expect(useCreationEditorFocusStore.getState().request?.documentId).toBe(docId)

    // 已经在创作页且同一篇文稿激活时再次点击，seq 仍严格递增以便抽屉立即收起并重新聚焦。
    await act(async () => { sheet!.click() })
    expect((useCreationEditorFocusStore.getState().request?.seq ?? 0)).toBeGreaterThan(firstSeq)

    // 从别的模式新建文稿也同步切回创作页并发出聚焦请求。
    let created!: WorkbenchDocument
    await act(async () => {
      useWorkbenchStore.setState({ workspaceMode: 'preview' })
      created = createAndOpenCreationDocument()
    })
    expect(useWorkbenchStore.getState().workspaceMode).toBe('creation')
    expect(useWorkbenchStore.getState().activeDocumentId).toBe(created.id)
    expect(useCreationEditorFocusStore.getState().request?.documentId).toBe(created.id)
  })

  it('非空文稿展示标题、正文摘要与单方案缩略条，且绝不把无缩略图的裸视频塞进 img', async () => {
    const doc1 = makeDoc('doc-1', 'Hand Cream 20s', 'By the window, snow outside. She reaches over, knuckles dry.')
    const doc2 = makeDoc('doc-2', 'Client Brief', 'Push 50ml, keep the frame clean.')
    const design1 = makeDesign('d-1', 'doc-1', 'Main', 3, { shotKinds: ['image', 'video', 'video'] })
    const nodes: GenerationCanvasNode[] = [
      makeShotNode('n-1', 'd-1', 'shot-1', { type: 'image', url: 'nomi-local://asset/p/shot1.jpg' }),
      makeShotNode('n-2', 'd-1', 'shot-2', { type: 'video', url: 'nomi-local://asset/p/shot2.mp4', thumbnailUrl: 'nomi-local://asset/p/shot2-poster.jpg' }),
      // 裸视频（无 thumbnailUrl）不得渲染为 <img>
      makeShotNode('n-3', 'd-1', 'shot-3', { type: 'video', url: 'nomi-local://asset/p/raw-only.mp4' }),
    ]

    expect(deriveDocumentExcerpt(doc1.contentJson)).toBe('By the window, snow outside. She reaches over, knuckles dry.')
    expect(deriveDesignShotPreview(design1, nodes)).toEqual({
      shotCount: 3,
      thumbnailUrls: ['nomi-local://asset/p/shot1.jpg', 'nomi-local://asset/p/shot2-poster.jpg'],
    })

    useWorkbenchStore.setState({
      workbenchDocuments: [doc1, doc2],
      activeDocumentId: doc1.id,
      storyboardDesignsByDocumentId: { 'doc-1': [design1] },
    })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes, edges: [], groups: [] })
    await i18n.changeLanguage('en')
    await mountSidebar()

    expect(host!.querySelector('[data-docs-blank-sheet]')).toBeNull()
    const excerpts = [...host!.querySelectorAll('[data-document-excerpt="true"]')].map((el) => el.textContent)
    expect(excerpts).toEqual([
      'By the window, snow outside. She reaches over, knuckles dry.',
      'Push 50ml, keep the frame clean.',
    ])
    const strip = host!.querySelector<HTMLButtonElement>('[data-board="docs-drawer.shot-strip"]')
    expect(strip).not.toBeNull()
    const imgs = [...strip!.querySelectorAll('img')].map((img) => img.getAttribute('src'))
    expect(imgs).toEqual(['nomi-local://asset/p/shot1.jpg', 'nomi-local://asset/p/shot2-poster.jpg'])
    expect(strip!.textContent).toContain(i18n.t('creationAi.documentList.shotCount', { count: 3 }))
    // 无方案的 doc-2 不渲染任何 storyboard 行。
    expect(host!.querySelectorAll('[data-storyboard-row]')).toHaveLength(1)
  })

  it('行内改名在输入法组字期间忽略 Enter/Escape，组字结束后正常提交或取消（E84-09）', async () => {
    const doc = makeDoc('doc-ime', 'Original Title', 'Body text')
    useWorkbenchStore.setState({
      workbenchDocuments: [doc],
      activeDocumentId: doc.id,
      storyboardDesignsByDocumentId: {},
    })
    await mountSidebar()

    const renameBtn = host!.querySelector<HTMLButtonElement>('[data-document-row="doc-ime"] [data-resource-action="rename"]')!
    await act(async () => { renameBtn.click() })
    const input = host!.querySelector<HTMLInputElement>('input')!
    expect(input).not.toBeNull()

    // 组字期间的 Enter / Escape 不得提前关闭输入框。
    await act(async () => {
      const composingEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true })
      input.dispatchEvent(composingEnter)
      const composingEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true })
      input.dispatchEvent(composingEsc)
    })
    expect(host!.querySelector('input')).not.toBeNull()

    // 正常 Escape 放弃改名并保持原标题。
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: false }))
    })
    expect(host!.querySelector('input')).toBeNull()
    expect(useWorkbenchStore.getState().workbenchDocuments[0]?.title).toBe('Original Title')
  })

  it('删掉整份分镜：它名下还没发出去的那一镜当场取消，别的分镜照排', async () => {
    const doc = makeDoc('doc-queue', 'Script', 'Line one', 10)
    useWorkbenchStore.setState({
      workbenchDocuments: [doc],
      activeDocumentId: doc.id,
      storyboardDesignsByDocumentId: { 'doc-queue': [makeDesign('d-gone', doc.id, 'Plan A', 1), makeDesign('d-kept', doc.id, 'Plan B', 1)] },
    })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [makeShotNode('n-gone', 'd-gone', 'shot-1'), makeShotNode('n-kept', 'd-kept', 'shot-1')], edges: [], groups: [] }, 'project-1')
    useGenerationQueueStore.setState({ entries: [], batches: {} })
    useGenerationQueueStore.getState().enqueueBatch([['n-gone', 'n-kept']], 'project-1')
    await mountSidebar()

    await act(async () => {
      host!.querySelector('[data-storyboard-row="d-gone"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    })
    expect(useGenerationQueueStore.getState().entries.map(({ nodeId, state }) => [nodeId, state])).toEqual([['n-gone', 'cancelled'], ['n-kept', 'queued']])
    // 卡还在画布上，他想要随时能再点生成。
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)
  })

  it('方案行状态图标与 data-storyboard-status 共用 designCommittedNow，随画布镜头增删实时同步（E84-10）', async () => {
    const doc = makeDoc('doc-status', 'Script', 'Line one', 10)
    // committed=false 的草稿方案，当画布已有 1 个对应镜头节点（无结果缩略图）时，图标和属性必须同步为 committed。
    const design = makeDesign('d-sync', 'doc-status', 'Plan A', 1, { committed: false, sourceUpdatedAt: 10 })
    const pendingNode = makeShotNode('n-sync', 'd-sync', 'shot-1')

    expect(deriveStoryboardRowStatus(doc, design, [])).toBe('draft')
    expect(deriveStoryboardRowStatus(doc, design, [pendingNode])).toBe('committed')
    expect(deriveStoryboardRowStatus({ updatedAt: 20 }, design, [pendingNode])).toBe('stale')

    useWorkbenchStore.setState({
      workbenchDocuments: [doc],
      activeDocumentId: doc.id,
      storyboardDesignsByDocumentId: { 'doc-status': [design] },
    })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [pendingNode], edges: [], groups: [] })
    await mountSidebar()

    const row = host!.querySelector('[data-storyboard-row="d-sync"]')!
    expect(row.getAttribute('data-storyboard-status')).toBe('committed')
    const indicator = row.querySelector('[data-storyboard-status-indicator]')!
    expect(indicator.getAttribute('data-storyboard-status-indicator')).toBe('committed')
    expect(indicator.className).toContain('text-workbench-success')

    // 删除最后一个镜头节点后，属性和图标同时退回 draft。
    await act(async () => {
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    })
    expect(row.getAttribute('data-storyboard-status')).toBe('draft')
    expect(row.querySelector('[data-storyboard-status-indicator]')?.getAttribute('data-storyboard-status-indicator')).toBe('draft')
  })

  it('新建项目自带的未改动 starter 空方案不挡住空白稿纸与纯文稿卡，点击入口直接打开它', async () => {
    const blankDoc = useWorkbenchStore.getState().workbenchDocuments[0]!
    const starter: StoryboardDesign = {
      id: `starter-${blankDoc.id}`,
      documentId: blankDoc.id,
      title: '',
      plan: createEmptyStoryboardPlan('16:9'),
      committed: false,
      status: 'draft',
      sourceDocumentUpdatedAt: blankDoc.updatedAt,
      createdAt: blankDoc.updatedAt,
      updatedAt: blankDoc.updatedAt,
    }
    expect(isUntouchedStarterStoryboard(starter)).toBe(true)
    expect(visibleDocStoryboardDesigns([starter], null)).toEqual([])
    expect(visibleDocStoryboardDesigns([starter], starter.id)).toEqual([starter])
    expect(isDocsDrawerBlankProject([blankDoc], { [blankDoc.id]: [starter] }, null)).toBe(true)

    useWorkbenchStore.setState({
      workspaceMode: 'generation',
      storyboardDesignsByDocumentId: { [blankDoc.id]: [starter] },
      // 还原 hydrateStoryboardDesigns 载入新项目时的真实初始态：activeStoryboardId 指向 starter，但当前仍在画布页。
      activeStoryboardId: starter.id,
    })
    await mountSidebar()

    // 新项目开抽屉只看得到干净空白稿纸，绝不冒出「未命名项目 + 分镜方案」噪声行。
    expect(host!.querySelector('[data-docs-blank-sheet]')).not.toBeNull()
    expect(host!.querySelectorAll('[data-storyboard-row]')).toHaveLength(0)

    // 悬停新建按钮携带 starter 标记，点击直接打开已有 starter 而不新建第二份空表。
    const starterBtn = host!.querySelector<HTMLButtonElement>(`[data-starter-storyboard-id="${starter.id}"]`)
    expect(starterBtn).not.toBeNull()
    await act(async () => { starterBtn!.click() })
    expect(useWorkbenchStore.getState().workspaceMode).toBe('storyboard')
    expect(useWorkbenchStore.getState().activeStoryboardId).toBe(starter.id)
    expect(useWorkbenchStore.getState().storyboardDesignsByDocumentId[blankDoc.id]).toHaveLength(1)
    // 打开后作为当前活跃方案正常露出方案行。
    expect(host!.querySelector(`[data-storyboard-row="${starter.id}"]`)).not.toBeNull()

    // 回到正文并写字后（starter 仍未改动），抽屉只显示干净文稿卡，不额外挂空方案行。
    await act(async () => {
      useWorkbenchStore.setState({
        workspaceMode: 'creation',
        workbenchDocuments: [makeDoc(blankDoc.id, '客户的需求', '主推 50ml，画面要干净。')],
        activeStoryboardId: null,
      })
    })
    expect(host!.querySelector('[data-docs-blank-sheet]')).toBeNull()
    expect(host!.querySelector('[data-document-excerpt="true"]')?.textContent).toBe('主推 50ml，画面要干净。')
    expect(host!.querySelectorAll('[data-storyboard-row]')).toHaveLength(0)

    // 只改时长、不写提示词也已经开始创作。回画布后旧方案须可见，新建另开一份。
    await act(async () => {
      const store = useWorkbenchStore.getState()
      store.openStoryboardDesign(starter.id, blankDoc.id)
      const saved = store.editStoryboardPlan(
        { documentId: blankDoc.id, designId: starter.id },
        (latest) => editShot(latest, 'shot-1', () => ({ durationSec: 8 })),
      )
      expect(saved?.plan.shots[0]?.durationSec).toBe(8)
      store.setWorkspaceMode('generation')
    })
    expect(host!.querySelector('[data-storyboard-row]')?.getAttribute('data-storyboard-row')).toBe(starter.id)
    const add = host!.querySelector<HTMLButtonElement>('[data-add-storyboard]')!
    expect(add.hasAttribute('data-starter-storyboard-id')).toBe(false)
    await act(async () => { add.click() })
    const state = useWorkbenchStore.getState()
    const plans = state.storyboardDesignsByDocumentId[blankDoc.id]!
    expect(plans).toHaveLength(2)
    expect(plans.find((plan) => plan.id === starter.id)?.plan.shots[0]?.durationSec).toBe(8)
    expect(state.activeStoryboardId).toBe(plans[1]!.id)
  })
})
