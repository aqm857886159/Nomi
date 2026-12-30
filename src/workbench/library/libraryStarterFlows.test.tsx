// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { FIRST_FILM_MEDIA, FIRST_FILM_STILLS, firstFilmRuntimeUrl } from '../../../electron/shared/firstFilm'
import eggThumb from '../creation/assets/egg.jpg'
import { captureCanvasWorkflowTemplate, type CanvasWorkflowTemplate } from '../generationCanvas/plugins/canvasWorkflowTemplates'
import { deriveUserWorkflowPreviewStrip, parseImportedWorkflowJson } from './libraryStarterFlows'
import { WorkflowLibraryContent } from './WorkflowLibraryContent'
import { deleteWorkflowLibraryEntry, markWorkflowLibraryEntryUsed, readWorkflowLibrary, saveWorkflowToLibrary, updateWorkflowLibraryEntry } from './workflowLibrary'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({ t: (key: string, args?: { name?: string }) => args?.name ?? key, i18n: { language: 'zh-CN' } }),
}))

function makeTemplate(id = 'flow-1', name = '冬禾 四镜'): CanvasWorkflowTemplate {
  return {
    id,
    name,
    schemaVersion: 1,
    createdAt: 1,
    updatedAt: 1,
    nodes: [
      {
        sourceId: 'src-1',
        relativePosition: { x: 0, y: 0 },
        node: {
          id: 'src-1',
          kind: 'asset',
          categoryId: 'shots',
          title: 'Product',
          prompt: '',
          position: { x: 0, y: 0 },
          meta: { assetUrl: 'nomi-local://asset/p1/product.png' },
        },
      },
      {
        sourceId: 'out-1',
        relativePosition: { x: 300, y: 0 },
        node: {
          id: 'out-1',
          kind: 'image',
          categoryId: 'shots',
          title: 'Scene 1',
          prompt: 'scene 1',
          position: { x: 300, y: 0 },
          meta: {},
          result: { id: 'r1', createdAt: 1, type: 'image', url: 'nomi-local://asset/p1/scene1.png' },
        },
      },
      {
        sourceId: 'out-2',
        relativePosition: { x: 300, y: 200 },
        node: {
          id: 'out-2',
          kind: 'image',
          categoryId: 'shots',
          title: 'Scene 2',
          prompt: 'scene 2',
          position: { x: 300, y: 200 },
          meta: {},
          result: { id: 'r2', createdAt: 1, type: 'image', url: 'nomi-local://asset/p1/scene2.png' },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'src-1', target: 'out-1' },
      { id: 'e2', source: 'src-1', target: 'out-2' },
    ],
    groups: [],
  }
}

describe('Flows drawer starter flows and user sections', () => {
  afterEach(() => {
    localStorage.clear()
    document.body.innerHTML = ''
  })

  it('shows three ready-made before-after starter cards without search or headings when Mine is empty in drawer mode', () => {
    const toolbar = document.createElement('div')
    const container = document.createElement('div')
    document.body.append(toolbar, container)
    const root = createRoot(container)
    try {
      act(() => root.render(<WorkflowLibraryContent projectId="p1" compact showHeader={false} toolbarHost={toolbar} />))
      expect(toolbar.querySelector('[data-workflow-import]')).not.toBeNull()
      expect(container.querySelector('input[type="search"]')).toBeNull()
      expect(container.querySelector('[data-workflow-section="mine"]')).toBeNull()
      const starters = container.querySelectorAll('[data-board="flows-drawer.starter-card"]')
      expect(starters).toHaveLength(3)
      for (const card of starters) {
        expect(card.querySelectorAll('img').length).toBeGreaterThanOrEqual(4)
      }
      const thumbs = (id: string) => Array.from(container.querySelectorAll(`[data-starter-flow="${id}"] img`), (el) => el.getAttribute('src'))
      expect(thumbs('starter-product-three-scenes')).toEqual(
        [FIRST_FILM_MEDIA.product.file, ...FIRST_FILM_STILLS.shots].map(firstFilmRuntimeUrl),
      )
      expect(thumbs('starter-person-every-shot').at(-1)).toBe(eggThumb)
      const film = thumbs('starter-three-pics-vertical-film')
      expect(film[3]).toBe(film[0])
    } finally {
      act(() => root.unmount())
    }
  })

  it('shows search, Mine, and Ready-made sections when user workflows exist and supports no-match reset', () => {
    saveWorkflowToLibrary({ template: makeTemplate('u1', '冬禾 四镜'), sourceProjectName: '冬禾护手霜' })
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      act(() => root.render(<WorkflowLibraryContent projectId="p1" compact showHeader={false} />))
      const search = container.querySelector<HTMLInputElement>('input[type="search"]')
      expect(search).not.toBeNull()
      expect(container.querySelector('[data-workflow-section="mine"] [data-board="flows-drawer.user-card"]')).not.toBeNull()
      expect(container.querySelectorAll('[data-workflow-section="starters"] [data-board="flows-drawer.starter-card"]')).toHaveLength(3)

      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'zzznomatch404')
        search!.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(container.textContent).toContain('libraries.workflow.noMatch')
      const reset = [...container.querySelectorAll('button')].find((btn) => btn.textContent === 'libraries.layout.resetFilters')
      expect(reset).toBeDefined()
      act(() => reset!.click())
      expect(search!.value).toBe('')
      expect(container.querySelector('[data-workflow-section="mine"]')).not.toBeNull()
    } finally {
      act(() => root.unmount())
    }
  })

  it('filters saved workflows in the compact drawer and leaves no hidden filter after deleting the last one', () => {
    saveWorkflowToLibrary({ template: makeTemplate('used') })
    saveWorkflowToLibrary({ template: makeTemplate('starred') })
    markWorkflowLibraryEntryUsed('used')
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const cardIds = () => Array.from(container.querySelectorAll('[data-workflow-section="mine"] article'), card => card.getAttribute('data-workflow-card'))
    const select = (key: string) => {
      const tab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(button => button.textContent === `libraries.workflow.${key}`)
      expect(tab).toBeDefined()
      act(() => tab!.click())
      expect(tab!.getAttribute('aria-selected')).toBe('true')
    }
    try {
      act(() => root.render(<WorkflowLibraryContent projectId="p1" compact showHeader={false} />))
      act(() => container.querySelector<HTMLButtonElement>('[data-workflow-card="starred"] [aria-label="libraries.workflow.favorite"]')!.click())
      select('recent')
      expect(cardIds()).toEqual(['used'])
      expect(container.querySelector('[data-starter-flow]')).toBeNull()
      select('favorites')
      expect(cardIds()).toEqual(['starred'])
      expect(container.querySelector('[data-starter-flow]')).toBeNull()
      select('all')
      expect(cardIds()).toHaveLength(2)
      expect(container.querySelectorAll('[data-starter-flow]')).toHaveLength(3)

      select('favorites')
      act(() => { deleteWorkflowLibraryEntry('used') })
      act(() => { deleteWorkflowLibraryEntry('starred') })
      expect(container.querySelector('[role="tablist"]')).toBeNull()
      expect(container.querySelectorAll('[data-starter-flow]')).toHaveLength(3)
      act(() => { saveWorkflowToLibrary({ template: makeTemplate('fresh') }) })
      expect(cardIds()).toEqual(['fresh'])
    } finally {
      act(() => root.unmount())
    }
  })

  it('imports another copy without overwriting a saved workflow or its favorite', () => {
    const original = makeTemplate('shared-id', 'Original')
    saveWorkflowToLibrary({ template: original, sourceProjectId: 'source', now: 1 })
    updateWorkflowLibraryEntry(original.id, { favorite: true }, 2)
    const [before] = readWorkflowLibrary()
    expect(before).toMatchObject({ favorite: true, sourceProjectId: 'source' })
    const result = parseImportedWorkflowJson(JSON.stringify({ template: makeTemplate(original.id, 'Copy') }))
    if (!result.ok) throw new Error('Failed to import a valid copy')
    expect(saveWorkflowToLibrary(result)).not.toBeNull()
    const entries = readWorkflowLibrary()
    expect(entries.find(entry => entry.id === original.id)).toEqual(before)
    expect(entries).toHaveLength(2)
    expect(entries.find(entry => entry.id !== original.id)?.template.name).toBe('Copy')
  })

  it('rejects a broken graph before the first preview or copy can read it', () => {
    const template = makeTemplate()
    for (const invalid of [
      { ...template, edges: [null] },
      { ...template, edges: [{ id: 'e', source: 'src-1', target: 'missing' }] },
      { ...template, nodes: [template.nodes[0], template.nodes[0]], edges: [] },
      { ...template, nodes: [], edges: [] },
      { ...template, assets: [{ sourceUrl: 'nomi-local://asset/p1/product.png', sourceProjectId: 'p2', relativePath: 'other.png', name: 'other.png' }] },
    ]) expect(parseImportedWorkflowJson(JSON.stringify(invalid))).toEqual({ ok: false })
    expect(parseImportedWorkflowJson(JSON.stringify(template)).ok).toBe(true)
  })

  it('restores all starter cards when removing the last search match also hides search', () => {
    saveWorkflowToLibrary({ template: makeTemplate('u1', 'only-mine') })
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      act(() => root.render(<WorkflowLibraryContent projectId="p1" compact showHeader={false} />))
      const search = container.querySelector<HTMLInputElement>('input[type="search"]')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'only-mine')
        search.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(container.querySelector('[data-workflow-card="u1"]')).not.toBeNull()
      expect(container.querySelectorAll('[data-starter-flow]')).toHaveLength(0)
      act(() => { deleteWorkflowLibraryEntry('u1') })
      expect(container.querySelector('input[type="search"]')).toBeNull()
      expect(container.querySelectorAll('[data-starter-flow]')).toHaveLength(3)
    } finally {
      act(() => root.unmount())
    }
  })

  it('keeps three connected pictures on the input side and uses the first cut as the saved film cover', () => {
    const base = makeTemplate().nodes[0].node
    const inputs = ['foam.webp', 'timer.jpg', 'egg.jpg'].map((id) => ({
      ...base, id, meta: {},
      result: { id, createdAt: 1, type: 'image' as const, url: `nomi-local://asset/p1/assets/${id}` },
    }))
    const clips = inputs.map(({ id, result }) => ({
      id, sourceNodeId: id, type: 'image', label: id, url: result.url, durationSeconds: 5, trimStart: 0, trimEnd: 5,
    }))
    const cut = { ...base, kind: 'clip' as const, id: 'cut', meta: { clip: { aspectRatio: '9:16', clips } } }
    const nodes = [...inputs, cut]
    const edges = inputs.map(({ id }) => ({ id: `to-cut-${id}`, source: id, target: cut.id }))
    const template = captureCanvasWorkflowTemplate(nodes, edges, nodes.map(({ id }) => id), 'Vertical', 'vertical', 1)!
    saveWorkflowToLibrary({ template, sourceProjectId: 'p1' })
    const saved = readWorkflowLibrary()[0].template
    expect(deriveUserWorkflowPreviewStrip(saved)).toEqual({
      inputs: clips.map(({ url }) => ({ src: url })),
      outputs: [{ src: clips[0].url, playBadge: true }],
    })
    expect(saved).toEqual(template)
  })

  it('does not turn another input or a copied asset into a result for an unfinished flow', () => {
    const template = makeTemplate()
    const [first, second, target] = template.nodes
    const pending = { ...target, node: { ...target.node, result: undefined, meta: { referenceImageUrls: [second.node.result!.url] } } }
    const strip = deriveUserWorkflowPreviewStrip({
      ...template, nodes: [first, second, pending],
      edges: [first, second].map(({ sourceId }) => ({ id: sourceId, source: sourceId, target: target.sourceId })),
      assets: [{ sourceUrl: 'nomi-local://asset/p1/other.jpg', sourceProjectId: 'p1', relativePath: 'other.jpg', name: 'other.jpg' }],
    })
    expect(strip.inputs.map(({ src }) => src)).toEqual(['nomi-local://asset/p1/product.png', 'nomi-local://asset/p1/scene1.png'])
    expect(strip.outputs).toEqual([])
  })

  it('derives input-to-output preview strips from saved workflow templates and validates imported JSON fail-closed', () => {
    const strip = deriveUserWorkflowPreviewStrip(makeTemplate())
    expect(strip.inputs.map((t) => t.src)).toEqual(['nomi-local://asset/p1/product.png'])
    expect(strip.outputs.map((t) => t.src)).toEqual(['nomi-local://asset/p1/scene1.png', 'nomi-local://asset/p1/scene2.png'])

    const ok = parseImportedWorkflowJson(JSON.stringify({ name: '导入测试', template: makeTemplate('imp-1', '导入测试') }))
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.name).toBe('导入测试')

    expect(parseImportedWorkflowJson('{bad json')).toEqual({ ok: false })
    expect(parseImportedWorkflowJson(JSON.stringify({ name: 'missing-template' }))).toEqual({ ok: false })
  })
})
