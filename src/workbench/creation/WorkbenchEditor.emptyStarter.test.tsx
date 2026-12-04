// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import i18n from '../../i18n'
import { useWorkbenchStore } from '../workbenchStore'
import WorkbenchEditor from './WorkbenchEditor'

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

describe('WorkbenchEditor empty-starter pass-through contract (C-01)', () => {
  const originalResizeObserver = globalThis.ResizeObserver
  const originalMatchMedia = window.matchMedia
  let container: HTMLDivElement | null = null
  let root: Root | null = null
  let initialDocuments = useWorkbenchStore.getState().workbenchDocuments
  let initialActiveDocumentId = useWorkbenchStore.getState().activeDocumentId

  beforeEach(async () => {
    ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
    if (!globalThis.ResizeObserver) {
      globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver
    }
    if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
      Range.prototype.getClientRects = () => [] as unknown as DOMRectList
      Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0)
    }
    if (!window.matchMedia) {
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        configurable: true,
        value: (query: string) => ({
          matches: false,
          media: query,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        }),
      })
    }
    await i18n.changeLanguage('zh-CN')
    const state = useWorkbenchStore.getState()
    initialDocuments = state.workbenchDocuments
    initialActiveDocumentId = state.activeDocumentId
    const emptyDoc = {
      id: 'doc-empty-starter-test',
      title: '空白原稿',
      contentJson: { type: 'doc', content: [] },
      updatedAt: 1,
    }
    useWorkbenchStore.setState({
      workbenchDocuments: [emptyDoc],
      activeDocumentId: emptyDoc.id,
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    container?.remove()
    container = null
    useWorkbenchStore.setState({
      workbenchDocuments: initialDocuments,
      activeDocumentId: initialActiveDocumentId,
    })
    globalThis.ResizeObserver = originalResizeObserver
    window.matchMedia = originalMatchMedia
  })

  it('renders u3.creation.empty-starter as pure pointer-events-none without splitDocument CTA while keeping .tiptap focusable, and hides once text exists', async () => {
    await act(async () => {
      root!.render(
        <MantineProvider env="test">
          <WorkbenchEditor />
        </MantineProvider>,
      )
    })

    const tiptap = container!.querySelector<HTMLElement>('[data-creation-editor="true"] .tiptap[contenteditable="true"]')
    expect(tiptap).not.toBeNull()
    act(() => {
      tiptap!.focus()
    })
    expect(document.activeElement).toBe(tiptap)

    const starter = container!.querySelector<HTMLElement>('[data-board="u3.creation.empty-starter"]')
    expect(starter).not.toBeNull()
    expect(starter!.classList.contains('pointer-events-none')).toBe(true)
    expect(starter!.textContent?.trim()).toBe(i18n.t('creationAi.editor.placeholder'))
    expect(tiptap!.querySelector('[data-placeholder]')?.getAttribute('data-placeholder') ?? '').toBe('')

    const subtree = [starter!, ...Array.from(starter!.querySelectorAll<HTMLElement>('*'))]
    const autoIntercepts = subtree.filter((node) => node.classList.contains('pointer-events-auto'))
    expect(autoIntercepts).toHaveLength(0)

    const interactiveChildren = starter!.querySelectorAll('button, a, input, select, textarea, [role="button"], [tabindex]')
    expect(interactiveChildren).toHaveLength(0)

    const toolbarSplitButton = container!.querySelector<HTMLButtonElement>('[data-document-storyboard]')
    expect(toolbarSplitButton).not.toBeNull()
    expect(toolbarSplitButton!.disabled).toBe(true)

    await act(async () => {
      useWorkbenchStore.getState().setWorkbenchDocument({
        id: 'doc-empty-starter-test',
        title: '空白原稿',
        contentJson: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: '第一场：雨夜渔港。' }] }],
        },
        updatedAt: 2,
      })
    })

    expect(container!.querySelector('[data-board="u3.creation.empty-starter"]')).toBeNull()
  })

  it('enforces pass-through structure across U-3 empty-state cues in WorkbenchEditor and TimelinePreview', () => {
    const readSource = (relPath: string) => fs.readFileSync(path.join(process.cwd(), relPath), 'utf8')
    const editorSource = readSource('src/workbench/creation/WorkbenchEditor.tsx')
    const previewSource = readSource('src/workbench/preview/TimelinePreview.tsx')

    const creationStarterBlock = editorSource.slice(
      editorSource.indexOf('data-board="u3.creation.empty-starter"'),
    )
    expect(creationStarterBlock).toContain('data-board="u3.creation.empty-starter"')
    expect(creationStarterBlock).not.toContain('pointer-events-auto')
    expect(creationStarterBlock).not.toContain('splitDocument')

    const previewEmptyBlock = previewSource.slice(
      previewSource.indexOf('data-board="u3.preview.empty-stage"'),
      previewSource.indexOf('playbackError ?'),
    )
    expect(previewEmptyBlock).toContain('data-board="u3.preview.empty-stage"')
    expect(previewEmptyBlock).not.toContain('pointer-events-auto')
    expect(previewEmptyBlock).not.toMatch(/<button\b|<WorkbenchButton\b|<DesignButton\b/)
  })
})
