// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { TiptapEditorHTMLElement } from '@tiptap/core'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { ConfirmDialogHost } from '../../design/confirmDialog'
import TimelinePreview from '../preview/TimelinePreview'
import { createDefaultTimeline } from '../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../workbenchStore'
import type { WorkbenchDocument } from '../workbenchTypes'
import WorkbenchEditor from './WorkbenchEditor'

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

describe('WorkbenchEditor empty-starter pass-through contract (C-01)', () => {
  const originalResizeObserver = globalThis.ResizeObserver
  const originalMatchMedia = window.matchMedia
  const originalElementFromPoint = document.elementFromPoint
  let container: HTMLDivElement | null = null
  let root: Root | null = null
  let initialDocuments = useWorkbenchStore.getState().workbenchDocuments
  let initialActiveDocumentId = useWorkbenchStore.getState().activeDocumentId
  let initialLauncher = useWorkbenchStore.getState().storyboardPlannerLauncher

  beforeEach(async () => {
    ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
    if (!globalThis.ResizeObserver) {
      globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver
    }
    if (!document.elementFromPoint) {
      document.elementFromPoint = () => document.body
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
    initialLauncher = state.storyboardPlannerLauncher
    const emptyDoc: WorkbenchDocument = {
      id: 'doc-empty-starter-test',
      version: 1,
      title: '空白原稿',
      contentJson: { type: 'doc', content: [] },
      updatedAt: 1,
    }
    useWorkbenchStore.setState({
      workbenchDocuments: [emptyDoc],
      activeDocumentId: emptyDoc.id,
      storyboardPlannerLauncher: () => {},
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
      storyboardPlannerLauncher: initialLauncher,
    })
    globalThis.ResizeObserver = originalResizeObserver
    window.matchMedia = originalMatchMedia
    document.elementFromPoint = originalElementFromPoint
  })

  async function mountEditor(withDialog = false) {
    await act(async () => {
      root!.render(<MantineProvider env="test"><WorkbenchEditor />{withDialog && <ConfirmDialogHost />}</MantineProvider>)
    })
    return container!.querySelector<TiptapEditorHTMLElement>('.tiptap')!.editor!
  }

  const INLINE_MARK_MATRIX = ['strike', 'bold', 'italic', 'code', 'highlight', 'underline', 'link'] as const

  it.each(INLINE_MARK_MATRIX)(
    'supports %s before typing in a legacy empty document, including undo and redo',
    async (mark) => {
      const editor = await mountEditor()
      act(() => {
        if (mark === 'code') {
          // Inline code is a menu-only action in the creation toolbar.
          editor.chain().focus().toggleCode().run()
        } else if (mark === 'underline') {
          editor.chain().focus().toggleUnderline().run()
        } else if (mark === 'link') {
          // 仍兼容有地址的存储标记。工具栏要先问地址，另测取消和实际写入。
          editor.chain().focus().setLink({ href: 'https://example.test/old' }).run()
        } else {
          container!.querySelector<HTMLButtonElement>(`[data-rich-text-action="${mark}"]`)!.click()
        }
      })

      // Exercise StarterKit's Mod-z key binding. A stored mark alone adds no undo step.
      const mac = /Mac|iP(hone|ad|od)/.test(navigator.platform)
      const undoKey = new KeyboardEvent('keydown', { key: 'z', metaKey: mac, ctrlKey: !mac })
      const pressUndo = () => editor.view.someProp('handleKeyDown', handle => handle(editor.view, undoKey))
      act(() => { expect(pressUndo()).toBeFalsy() })
      expect(editor.isActive(mark)).toBe(true)
      expect(useWorkbenchStore.getState().workbenchDocuments[0].updatedAt).toBe(1)
      act(() => { editor.view.dispatch(editor.state.tr.insertText('稿')) })
      const typed = editor.getJSON()
      expect(typed.content?.[0].content?.[0]).toMatchObject({ text: '稿', marks: [{ type: mark }] })
      act(() => { expect(pressUndo()).toBe(true) })
      expect(editor.getJSON()).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] })
      act(() => { expect(editor.commands.redo()).toBe(true) })
      expect(editor.getJSON()).toEqual(typed)
    },
  )

  const address = () => document.querySelector<HTMLInputElement>('[data-confirm-dialog-input]')!
  const apply = () => document.querySelector<HTMLButtonElement>('[data-confirm-dialog-confirm]')!
  const openLink = async () => act(async () => {
    container!.querySelector<HTMLButtonElement>('[data-rich-text-action="link"]')!.click()
  })
  const fill = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(address(), value)
    address().dispatchEvent(new Event('input', { bubbles: true }))
  })
  const press = async (key: string) => act(async () => {
    address().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  })
  const href = 'https://example.test/one'

  it('选字后取消链接不写正文，合法确认只改原词，光标在链接内也能改和移除', async () => {
    const editor = await mountEditor(true)
    act(() => {
      editor.commands.insertContent('甲乙丙丁')
      editor.commands.setTextSelection({ from: 2, to: 4 })
    })
    const initial = editor.state
    await openLink()
    expect(editor.state.doc).toBe(initial.doc)
    expect(address()).toBeTruthy()
    await fill(href)
    await press('Escape')
    expect(editor.state.doc).toBe(initial.doc)
    expect(editor.state.selection.eq(initial.selection)).toBe(true)
    await openLink()
    for (const bad of ['https://', 'javascript:alert(1)', '//example.test', 'https://u:p@example.test/']) {
      await fill(bad)
      expect(apply().disabled).toBe(true)
      await press('Enter')
      expect(editor.state.doc).toBe(initial.doc)
    }
    await fill(href)
    await press('Enter')
    expect(editor.getText()).toBe('甲乙丙丁')
    const link = () => container!.querySelector('.tiptap a')
    expect(link()?.textContent).toBe('乙丙')
    expect(link()?.getAttribute('href')).toBe(href)
    act(() => { editor.commands.setTextSelection(3) })
    await openLink()
    expect(address().value).toBe(href)
    await fill(href + '/two')
    await act(async () => { apply().click() })
    expect(link()?.getAttribute('href')).toBe(href + '/two')
    act(() => { editor.commands.setTextSelection(3) })
    await openLink()
    await fill('')
    await act(async () => { apply().click() })
    expect(link()).toBeNull()
    expect(editor.getText()).toBe('甲乙丙丁')
  })

  it('空光标确认地址才插入一条可撤销链接，下一字是正文；等待时换选区不能错写', async () => {
    const editor = await mountEditor(true)
    await openLink()
    expect(editor.isActive('link')).toBe(false)
    expect(editor.can().undo()).toBe(false)
    expect(apply().disabled).toBe(true)
    await fill(href)
    await press('Enter')
    expect(editor.getText()).toBe(href)
    expect(container!.querySelector('.tiptap a')?.textContent).toBe(href)
    act(() => { editor.view.dispatch(editor.state.tr.insertText('稿')) })
    expect(editor.getText()).toBe(href + '稿')
    expect(container!.querySelector('.tiptap a')?.textContent).toBe(href)
    const typed = editor.getJSON()
    act(() => { expect(editor.commands.undo()).toBe(true) })
    expect(editor.getText()).not.toBe(href + '稿')
    act(() => { expect(editor.commands.redo()).toBe(true) })
    expect(editor.getJSON()).toEqual(typed)
    act(() => { editor.commands.setTextSelection(editor.state.doc.content.size - 1) })
    await openLink()
    await fill(href + '/wrong')
    act(() => { editor.commands.setTextSelection(2) })
    const before = editor.state.doc
    await press('Enter')
    expect(editor.state.doc).toBe(before)
  })

  it('keeps an equivalent external empty document out of editing history', async () => {
    const initial = useWorkbenchStore.getState().workbenchDocuments[0]
    act(() => {
      useWorkbenchStore.getState().setWorkbenchDocument({
        ...initial, contentJson: { type: 'doc', content: [{ type: 'paragraph' }] },
      })
    })
    const editor = await mountEditor()
    expect(editor.can().undo()).toBe(false)
    act(() => { useWorkbenchStore.getState().setWorkbenchDocument(initial) })
    expect(editor.getJSON()).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] })
    expect(editor.can().undo()).toBe(false)
  })

  it.each(['split', 'make', 'edit', 'sample'])('starts %s in the real document without sending and undoes the example in one step', async kind => {
    const launch = vi.fn()
    useWorkbenchStore.setState({ storyboardPlannerLauncher: launch })
    const editor = await mountEditor()
    const button = () => container!.querySelector<HTMLButtonElement>(`[data-example="${kind}"]`)
    expect(button()).not.toBeNull()
    await act(async () => { button()!.click() })
    expect(button()).toBeNull()
    expect(launch).not.toHaveBeenCalled()
    const { doc, selection } = editor.state
    expect(doc.childCount).toBe(kind === 'edit' ? 1 : 3)
    expect(doc.textContent).not.toBe('')
    expect(doc.textBetween(selection.from, selection.to)).toBe(
      kind === 'make' || kind === 'edit' ? doc.lastChild!.textContent : '',
    )
    expect(Boolean(document.querySelector('[data-rewrite-status="menu"]'))).toBe(kind === 'edit')
    expect(container!.querySelector<HTMLButtonElement>('[data-document-storyboard]')!.disabled).toBe(false)
    await act(async () => { expect(editor.commands.undo()).toBe(true) })
    expect(editor.getText()).toBe('')
    expect(button()).not.toBeNull()
  })

  it('keeps the gutter and starter background available for writing while exposing the four example actions', async () => {
    await mountEditor()

    const scrollHost = container!.querySelector<HTMLElement>('.workbench-editor__scroll')
    const tiptap = container!.querySelector<HTMLElement>('[data-creation-editor="true"] .tiptap[contenteditable="true"]')
    expect(scrollHost).not.toBeNull()
    expect(tiptap).not.toBeNull()
    expect(scrollHost!.classList.contains('cursor-text')).toBe(true)

    // Clicking in the outer scroll gutter outside the 680px .workbench-editor__content column focuses .tiptap
    act(() => {
      scrollHost!.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 24, clientY: 180 }),
      )
    })
    expect(document.activeElement).toBe(tiptap)

    // Blur and verify synthetic click on the <EditorContent> wrapper outside .tiptap also focuses .tiptap
    act(() => {
      tiptap!.blur()
    })
    expect(document.activeElement).not.toBe(tiptap)
    const editorContentWrapper = tiptap!.parentElement!
    act(() => {
      editorContentWrapper.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
    })
    expect(document.activeElement).toBe(tiptap)

    const starter = container!.querySelector<HTMLElement>('[data-board="u3.creation.empty-starter"]')
    expect(starter).not.toBeNull()
    expect(starter!.classList.contains('pointer-events-none')).toBe(true)
    const choices = Array.from(starter!.querySelectorAll('button'))
    expect(choices.map(item => item.dataset.example)).toEqual(['split', 'make', 'edit', 'sample'])
    expect(Array.from(starter!.querySelectorAll('.pointer-events-auto, [role="button"]'))).toEqual(choices)
    expect(tiptap!.querySelector('[data-placeholder]')?.getAttribute('data-placeholder')).toBe(i18n.t('creationAi.editor.placeholder'))

    const toolbarSplitButton = container!.querySelector<HTMLButtonElement>('[data-document-storyboard]')
    expect(toolbarSplitButton).not.toBeNull()
    expect(toolbarSplitButton!.disabled).toBe(true)

    await act(async () => {
      useWorkbenchStore.getState().setWorkbenchDocument({
        id: 'doc-empty-starter-test',
        version: 1,
        title: '空白原稿',
        contentJson: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: '第一场：雨夜渔港。' }] }],
        },
        updatedAt: 2,
      })
    })

    expect(container!.querySelector('[data-board="u3.creation.empty-starter"]')).toBeNull()
    expect(toolbarSplitButton!.disabled).toBe(false)
  })

  it('ignores native scrollbar mousedown/click when blurred and preserves drag-selection ending in the outer gutter', async () => {
    await act(async () => {
      useWorkbenchStore.getState().setWorkbenchDocument({
        id: 'doc-empty-starter-test',
        version: 1,
        title: '空白原稿',
        contentJson: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: '第一场：雨夜渔港。' }] }],
        },
        updatedAt: 2,
      })
      root!.render(
        <MantineProvider env="test">
          <WorkbenchEditor />
        </MantineProvider>,
      )
    })

    const scrollHost = container!.querySelector<HTMLDivElement>('.workbench-editor__scroll')!
    const tiptap = container!.querySelector<HTMLElement>('[data-creation-editor="true"] .tiptap[contenteditable="true"]')!
    const editorContentWrapper = tiptap.parentElement!

    // Simulate an 816x600 scroll container with a 16px right vertical scrollbar (clientWidth = 800)
    scrollHost.getBoundingClientRect = () => new DOMRect(0, 0, 816, 600)
    Object.defineProperty(scrollHost, 'clientWidth', { value: 800, configurable: true })
    Object.defineProperty(scrollHost, 'clientHeight', { value: 600, configurable: true })

    act(() => {
      tiptap.blur()
    })
    expect(document.activeElement).not.toBe(tiptap)

    // 1. mousedown + click on vertical scrollbar (clientX = 808 >= 800) must NOT focus .tiptap
    act(() => {
      scrollHost.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 808, clientY: 200 }))
      scrollHost.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: 808, clientY: 200 }))
    })
    expect(document.activeElement).not.toBe(tiptap)

    // 2. Standalone click on vertical scrollbar while blurred + collapsed must NOT focus .tiptap
    act(() => {
      scrollHost.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: 808, clientY: 200 }))
    })
    expect(document.activeElement).not.toBe(tiptap)

    // 3. Drag-selection starting inside .tiptap (or starting in the gutter) and releasing click on outer gutter wrapper must NOT collapse selection
    const textNode = tiptap.querySelector('p')?.firstChild
    expect(textNode).not.toBeNull()
    const selectPrefix = () => {
      const range = document.createRange()
      range.setStart(textNode!, 0)
      range.setEnd(textNode!, 3)
      const selection = window.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
    }

    act(() => {
      tiptap.focus()
      tiptap.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 300, clientY: 120 }))
      selectPrefix()
      editorContentWrapper.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: 40, clientY: 120 }))
      editorContentWrapper.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: 40, clientY: 120 }))
    })
    expect(window.getSelection()?.isCollapsed).toBe(false)
    expect(window.getSelection()?.toString()).toBe('第一场')

    act(() => {
      editorContentWrapper.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 40, clientY: 120 }))
      selectPrefix()
      editorContentWrapper.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: 40, clientY: 120 }))
      editorContentWrapper.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: 40, clientY: 120 }))
    })
    expect(window.getSelection()?.isCollapsed).toBe(false)
    expect(window.getSelection()?.toString()).toBe('第一场')
  })

  it('hides u3.creation.empty-starter for <hr>, empty <table>, and empty <pre> codeBlock while keeping splitDocument disabled until text exists', async () => {
    await act(async () => {
      useWorkbenchStore.getState().setWorkbenchDocument({
        id: 'doc-empty-starter-test',
        version: 1,
        title: '空白原稿',
        contentJson: {
          type: 'doc',
          content: [{ type: 'horizontalRule' }, { type: 'paragraph' }],
        },
        updatedAt: 2,
      })
      root!.render(
        <MantineProvider env="test">
          <WorkbenchEditor />
        </MantineProvider>,
      )
    })

    const tiptap = container!.querySelector<HTMLElement>('[data-creation-editor="true"] .tiptap[contenteditable="true"]')!
    const toolbarSplitButton = container!.querySelector<HTMLButtonElement>('[data-document-storyboard]')!
    expect(tiptap.querySelector('hr')).not.toBeNull()
    expect(container!.querySelector('[data-board="u3.creation.empty-starter"]')).toBeNull()
    expect(toolbarSplitButton.disabled).toBe(true)

    // Empty 3x3 table (Tiptap editor.isEmpty returns true here, so structural check must hide empty-starter)
    const emptyCell = { type: 'tableCell', content: [{ type: 'paragraph' }] }
    const emptyRow = { type: 'tableRow', content: [emptyCell, emptyCell, emptyCell] }
    await act(async () => {
      useWorkbenchStore.getState().setWorkbenchDocument({
        id: 'doc-empty-starter-test',
        version: 1,
        title: '空白原稿',
        contentJson: {
          type: 'doc',
          content: [{ type: 'table', content: [emptyRow, emptyRow, emptyRow] }],
        },
        updatedAt: 3,
      })
    })
    expect(tiptap.querySelector('table')).not.toBeNull()
    expect(tiptap.querySelectorAll('td')).toHaveLength(9)
    expect(container!.querySelector('[data-board="u3.creation.empty-starter"]')).toBeNull()
    expect(toolbarSplitButton.disabled).toBe(true)

    // Empty <pre><code> codeBlock (Tiptap editor.isEmpty also returns true here)
    await act(async () => {
      useWorkbenchStore.getState().setWorkbenchDocument({
        id: 'doc-empty-starter-test',
        version: 1,
        title: '空白原稿',
        contentJson: {
          type: 'doc',
          content: [{ type: 'codeBlock' }],
        },
        updatedAt: 4,
      })
    })
    expect(tiptap.querySelector('pre')).not.toBeNull()
    expect(container!.querySelector('[data-board="u3.creation.empty-starter"]')).toBeNull()
    expect(toolbarSplitButton.disabled).toBe(true)
  })

  it('keeps the empty preview pass-through with no actions', async () => {
    const timeline = createDefaultTimeline()
    await act(async () => {
      root!.render(<TimelinePreview aspectRatio="16:9" fps={timeline.fps} playheadFrame={0} timeline={timeline} />)
    })
    const canvas = container!.querySelector('.workbench-preview-player__canvas')!
    expect(canvas.querySelector('[data-board="u3.preview.empty-stage"]')).not.toBeNull()
    expect(canvas.classList.contains('pointer-events-none')).toBe(true)
    expect(canvas.classList.contains('pointer-events-auto')).toBe(false)
    expect(canvas.querySelector('.pointer-events-auto, button, [role="button"]')).toBeNull()
  })
})
