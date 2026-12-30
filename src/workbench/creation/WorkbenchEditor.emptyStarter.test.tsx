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
import SelectionGeneratePopover from './SelectionGeneratePopover'
import DocumentListSidebar from './DocumentListSidebar'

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

  async function mountEditor(withDialog = false, assistantOpen = false) {
    await act(async () => {
      root!.render(<MantineProvider env="test"><WorkbenchEditor assistantOpen={assistantOpen} />{withDialog && <ConfirmDialogHost />}</MantineProvider>)
    })
    return container!.querySelector<TiptapEditorHTMLElement>('.tiptap')!.editor!
  }

  it('skips binding selection listeners to an unmounted editor until the next live draft', async () => {
    const stale = await mountEditor()
    await act(async () => { root!.render(null) })
    stale.destroy()
    expect(stale.isDestroyed).toBe(true)
    for (const selectedText of ['', '上一稿']) {
      await act(async () => {
        root!.render(<SelectionGeneratePopover editor={stale} selectedText={selectedText}
          selectionVersion={0} launchStoryboard={null} />)
      })
      expect(container!.querySelector('.workbench-selection-popover')).toBeNull()
    }
    const next = await mountEditor()
    act(() => { next.commands.insertContent('下一稿') })
    expect(next.view.dom.textContent).toBe('下一稿')
  })

  const writingCases = [{ locale: 'zh-CN' }, { locale: 'en' }]

  it.each(writingCases)('writing scope: a single first-line cue ($locale)', async ({ locale }) => {
    await i18n.changeLanguage(locale)
    const editor = await mountEditor()
    const body = editor.view.dom
    const starter = '[data-board="u3.creation.empty-starter"]'
    const expectBlank = () => {
      const cues = body.querySelectorAll('.is-editor-empty[data-placeholder]')
      expect(cues).toHaveLength(1)
      expect(cues[0]).toBe(body.querySelector(':scope > p:first-child'))
      const placeholder = cues[0].getAttribute('data-placeholder')
      expect(placeholder).toBe(i18n.t('creationAi.editor.placeholder'))
      const label = container!.querySelector('[data-document-storyboard]')!.textContent!.trim()
      expect(label).not.toBe('')
      expect(placeholder).toContain(locale === 'en' ? `“${label}”` : `「${label}」`)
      expect(editor.getText()).toBe('')
      expect(container!.querySelectorAll(starter)).toHaveLength(1)
      expect(container!.querySelectorAll(starter + ' button[data-example]')).toHaveLength(4)
    }
    expectBlank()
    expect(editor.can().undo()).toBe(false)
    expect(useWorkbenchStore.getState().workbenchDocuments[0].updatedAt).toBe(1)
    act(() => { editor.view.dispatch(editor.state.tr.insertText('A')) })
    expect(body.querySelector('[data-placeholder]')).toBeNull()
    expect(container!.querySelector(starter)).toBeNull()
    expect(editor.getText()).toBe('A')
    act(() => { expect(editor.commands.undo()).toBe(true) })
    expectBlank()
  })

  it.each(writingCases)('writing scope: dense A/B/C keeps both actions usable ($locale)', async ({ locale }) => {
    await i18n.changeLanguage(locale)
    const launch = vi.fn()
    useWorkbenchStore.setState({ storyboardPlannerLauncher: launch })
    const editor = await mountEditor()
    act(() => { editor.commands.setContent('<p>A</p><p>B</p><p>C</p>') })
    const rect = (y: number, h: number) => new DOMRect(0, y, 700, h)
    // C 的底边在 228。视口只余 16，不够放工具条，单句时下方仍能放下。
    container!.querySelector<HTMLElement>('.workbench-editor')!.getBoundingClientRect = () => rect(0, 244)
    container!.querySelector<HTMLElement>('.workbench-editor__scroll')!.getBoundingClientRect = () => rect(92, 152)
    editor.view.dom.querySelectorAll('p').forEach((p, i) => {
      p.getBoundingClientRect = () => rect(116 + i * 42, 28)
    })
    vi.spyOn(editor.view, 'coordsAtPos').mockImplementation(pos => rect(pos <= 2 ? 120 : 162, 20))
    act(() => { editor.commands.setTextSelection({ from: 4, to: 5 }) })
    const draft = container!.querySelector<HTMLButtonElement>('[data-document-storyboard]')!
    const selection = container!.querySelector<HTMLButtonElement>('[data-selection-action="storyboard"]')!
    const part = i18n.t('creationAi.selection.storyboard', { lng: locale })
    expect.soft(draft.textContent).toBe(i18n.t('creationAi.editor.splitDocument', { lng: locale }))
    expect.soft(selection.textContent).toBe(part)
    expect.soft(selection.getAttribute('aria-label')).toBe(part)
    const fullAction = i18n.t('creationAi.editor.splitDocumentTitle', { lng: locale })
    expect.soft(draft.title).toBe(fullAction)
    expect.soft(draft.getAttribute('aria-label')).toBe(fullAction)
    expect.soft(selection.title).toBe(i18n.t('creationAi.selection.storyboardTitle', { lng: locale }))
    expect.soft(draft.querySelector('svg.tabler-icon-layout-rows')).not.toBeNull()
    expect.soft(selection.closest('[data-placement]')?.getAttribute('data-placement')).toBe('dock')
    act(() => { draft.click() })
    expect(launch.mock.calls).toEqual([['A\n\nB\n\nC']])
    launch.mockClear()
    act(() => { selection.click() })
    expect(launch.mock.calls).toEqual([['B']])
    act(() => {
      editor.commands.setContent('<p>A</p>')
      editor.commands.setTextSelection({ from: 1, to: 2 })
    })
    expect(container!.querySelector('.workbench-selection-popover')?.getAttribute('data-placement')).toBe('bottom')
  })

  it('dock clearance: avoid the capsule only when it covers a button, without changing the selection', async () => {
    const editor = await mountEditor()
    act(() => { editor.commands.setContent('<p>ABC</p>') })
    const shell = container!
    shell.setAttribute('data-shell-content', '')
    const layer = document.createElement('div')
    layer.setAttribute('data-shell-agent-layer', '')
    shell.append(layer)
    const box = shell.querySelector<HTMLElement>('.workbench-editor')!
    box.getBoundingClientRect = () => new DOMRect(60, 44, 632, 668)
    box.querySelector('.workbench-editor__scroll')!.getBoundingClientRect = () => new DOMRect(60, 92, 632, 620)
    editor.view.dom.firstElementChild!.getBoundingClientRect = () => new DOMRect(102, 90, 548, 700)
    vi.spyOn(editor.view, 'coordsAtPos').mockImplementation(pos => new DOMRect(102 + pos, 330, 0, 20))
    act(() => { editor.commands.setTextSelection({ from: 2, to: 3 }) })
    const bar = box.querySelector<HTMLElement>('[data-placement="dock"]')!
    const video = bar.querySelector<HTMLElement>('[data-selection-action="video"]')!
    const corner = document.createElement('button')
    corner.setAttribute('data-shell-agent-collapsed-capsule', '')
    corner.getBoundingClientRect = () => new DOMRect(636, 656, 36, 36)

    // zh01 14: the button centre still hits, but the rightmost 10.625px are covered.
    bar.getBoundingClientRect = () => new DOMRect(100.375, 668, 551.25, 40)
    video.getBoundingClientRect = () => new DOMRect(564.625, 673, 82, 30)
    await act(async () => { layer.append(corner) })
    const dx = Number.parseFloat(bar.style.translate)
    expect(646.625 + dx).toBeLessThanOrEqual(636)
    expect(100.375 + dx).toBeGreaterThanOrEqual(72)
    await act(async () => { corner.remove() })
    expect(bar.style.translate).toBe('')

    // a01 14: the toolbar background overlaps, the wrapped actions do not.
    bar.getBoundingClientRect = () => new DOMRect(72, 634, 608, 74)
    video.getBoundingClientRect = () => new DOMRect(149, 673, 68, 30)
    await act(async () => { layer.append(corner) })
    expect(bar.style.translate).toBe('')
    expect(bar.style.marginBottom).toBe('')

    // No horizontal room: reserve vertical space, then release it on expansion.
    await act(async () => { corner.remove() })
    video.getBoundingClientRect = () => new DOMRect(590, 673, 82, 30)
    await act(async () => { layer.append(corner) })
    expect(bar.style.translate).toBe('')
    expect(Number.parseFloat(bar.style.marginBottom)).toBeGreaterThanOrEqual(708 - 656)
    await act(async () => { corner.remove() })
    expect(bar.style.marginBottom).toBe('')
    expect(editor.state.selection).toMatchObject({ from: 2, to: 3 })
  })

  async function selectionBesideAssistant() {
    const editor = await mountEditor()
    act(() => { editor.commands.setContent('<p>ABC</p>') })
    const shell = container!
    shell.setAttribute('data-shell-content', '')
    const layer = document.createElement('div')
    layer.setAttribute('data-shell-agent-layer', '')
    shell.append(layer)
    const box = selectionViewport(editor)
    const resize = new Map<Element, () => void>()
    globalThis.ResizeObserver = class implements ResizeObserver {
      readonly notify: () => void
      constructor(callback: ResizeObserverCallback) { this.notify = () => callback([], this) }
      observe(el: Element) { resize.set(el, this.notify) }
      unobserve(el: Element) { resize.delete(el) }
      disconnect() { resize.forEach((fn, el) => { if (fn === this.notify) resize.delete(el) }) }
    }
    const row = editor.view.dom.firstElementChild!
    row.getBoundingClientRect = () => new DOMRect(20, 50, 660, 660)
    act(() => { editor.commands.setTextSelection({ from: 2, to: 3 }) })
    const bar = box.querySelector<HTMLElement>('[data-placement="dock"]')!
    Object.defineProperties(bar, {
      offsetWidth: { get: () => bar.style.maxWidth ? 340 : 560 },
      offsetHeight: { get: () => bar.style.maxWidth ? 74 : 40 },
    })
    bar.getBoundingClientRect = () => new DOMRect(70, 716 - bar.offsetHeight, bar.offsetWidth, bar.offsetHeight)
    bar.querySelector('[data-selection-action="video"]')!.getBoundingClientRect = () => new DOMRect(540, 681, 85, 30)
    return { bar, editor, layer, resize, row }
  }

  it('rechecks nearby and docked actions when the same collapsed capsule grows and shrinks', async () => {
    const { bar, editor, layer, resize, row } = await selectionBesideAssistant()
    const corner = document.createElement('button')
    corner.setAttribute('data-shell-agent-collapsed-capsule', '')
    let width = 36
    corner.getBoundingClientRect = () => new DOMRect(688 - width, 668, width, 52)
    row.getBoundingClientRect = () => new DOMRect(20, 50, 660, 592)
    await act(async () => { layer.append(corner) })
    expect(bar.dataset.placement).toBe('bottom')
    width = 330
    act(() => { resize.get(corner)?.() })
    expect(bar.dataset.placement).toBe('dock')
    expect(Number.parseFloat(bar.style.marginBottom)).toBeGreaterThanOrEqual(716 - 668)
    width = 36
    act(() => { resize.get(corner)?.() })
    expect(bar.dataset.placement).toBe('bottom')
    expect(bar.style.marginBottom).toBe('')
    expect(editor.state.selection).toMatchObject({ from: 2, to: 3 })
  })

  it('leaves a wrapped dock when a single row fits above the floating assistant', async () => {
    const { bar, editor, layer, resize, row } = await selectionBesideAssistant()
    const panel = document.createElement('section')
    panel.setAttribute('data-agent-float', 'creation')
    let top = 152
    panel.getBoundingClientRect = () => new DOMRect(360, top, 340, 720 - top)
    await act(async () => { layer.setAttribute('data-agent-form', 'float'); layer.append(panel) })
    expect(bar.style.maxWidth).toBe('342px')
    expect(bar.offsetHeight).toBe(74)
    row.getBoundingClientRect = () => new DOMRect(20, 50, 660, 210)
    top = 318
    act(() => { resize.get(panel)?.() })
    expect(bar.dataset.placement).toBe('bottom')
    expect(bar.style.maxWidth).toBe('')
    expect(Number.parseFloat(bar.style.top) + bar.offsetHeight).toBeLessThanOrEqual(top)
    expect(editor.state.selection).toMatchObject({ from: 2, to: 3 })
  })

  it.each([
    { width: 1024, lines: 3, wrap: 0, origin: 116, placement: 'bottom' },
    { width: 700, lines: 5, wrap: 28, origin: 116, placement: 'bottom' },
    { width: 700, lines: 6, wrap: 0, origin: 201, placement: 'top' },
    { width: 700, lines: 480, wrap: 0, origin: 116, placement: 'dock' },
  ])('nearby: $lines blocks in $width choose $placement without moving B', async ({ width, lines, wrap, origin, placement }) => {
    const launch = vi.fn()
    useWorkbenchStore.setState({ storyboardPlannerLauncher: launch })
    const editor = await mountEditor()
    act(() => { editor.commands.setContent('<p>A</p><p>B</p>' + '<p>C</p>'.repeat(lines - 2)) })
    const rootBox = container!.querySelector<HTMLElement>('.workbench-editor')!
    const scroll = rootBox.querySelector<HTMLElement>('.workbench-editor__scroll')!
    rootBox.getBoundingClientRect = () => new DOMRect(60, 44, width - 68, 668)
    scroll.getBoundingClientRect = () => new DOMRect(60, 92, width - 68, 620)
    const rows = editor.view.dom.querySelectorAll('p')
    rows.forEach((row, index) => {
      const y = origin + index * 42
      row.getBoundingClientRect = () => {
        if (y > 754) throw new Error('measured beyond the visible blocks')
        return new DOMRect(92, y, width - 132, 28 + (index === lines - 1 ? wrap : 0))
      }
    })
    vi.spyOn(editor.view, 'coordsAtPos').mockImplementation(pos => new DOMRect(92 + pos, origin + 46, 0, 20))
    act(() => { editor.commands.setTextSelection({ from: 4, to: 5 }) })
    const bar = rootBox.querySelector<HTMLElement>('.workbench-selection-popover')!
    expect(bar.dataset.placement).toBe(placement)
    const top = Number.parseFloat(bar.style.top) + rootBox.getBoundingClientRect().top
    if (placement === 'bottom') {
      const gap = top - rows[lines - 1].getBoundingClientRect().bottom
      expect(gap).toBeGreaterThanOrEqual(0)
      expect(gap).toBeLessThan(28)
    } else if (placement === 'top') {
      expect(top).toBeGreaterThanOrEqual(scroll.getBoundingClientRect().top)
      expect(top + 40).toBeLessThanOrEqual(origin)
    }
    expect(scroll.scrollTop).toBe(0)
    expect(editor.state.selection).toMatchObject({ from: 4, to: 5 })
    act(() => { bar.querySelector<HTMLButtonElement>('[data-selection-action="storyboard"]')!.click() })
    expect(launch.mock.calls).toEqual([['B']])
  })

  it.each(writingCases)('writing scope: storyboard drawer uses current UI language ($locale)', async ({ locale }) => {
    await i18n.changeLanguage(locale)
    const saved = useWorkbenchStore.getState()
    try {
      useWorkbenchStore.getState().addStoryboardDesign({ initiator: 'user', documentId: 'doc-empty-starter-test' })
      await act(async () => { root!.render(<MantineProvider env="test"><DocumentListSidebar /></MantineProvider>) })
      const row = container!.querySelector<HTMLElement>('[data-storyboard-row]')!
      expect(row.querySelector('[data-storyboard-title]')?.textContent).toBe(i18n.t('storyboardEditor.planCard.defaultTitle', { lng: locale }))
      expect(container!.querySelector('button[data-add-storyboard]')?.getAttribute('aria-label')).toBe(i18n.t('creationAi.documentList.newStoryboard', { lng: locale }))
      const names = Array.from(row.querySelectorAll('[title], [aria-label]'), el =>
        [el.getAttribute('aria-label'), el.getAttribute('title')].join(' '))
      expect(names.length).toBeGreaterThan(2)
      expect(names.join(' ')).toContain(i18n.t('storyboardEditor.planCard.draft', { lng: locale }))
      if (locale === 'en') expect([row.textContent, ...names].join(' ')).not.toMatch(/\p{Script=Han}/u)
    } finally {
      act(() => { useWorkbenchStore.setState(saved, true) })
    }
  })

  it.each(writingCases)('writing layout: headings, narrow menu and a long draft ($locale)', async ({ locale }) => {
    await i18n.changeLanguage(locale)
    const editor = await mountEditor()
    const outline = () => container!.querySelector<HTMLButtonElement>('[data-writing-outline]')
    const draft = '<h1>A</h1><h2>B</h2><p></p><p>' + '长'.repeat(10000) + '</p>'
    await act(async () => { editor.commands.setContent(draft) })
    expect(outline()).toBeNull()
    act(() => { editor.commands.setTextSelection(7) })
    expect(container!.querySelector('[data-writing-style]')?.textContent).toBe(locale === 'en' ? 'Paragraph' : '正文')
    await act(async () => { editor.commands.setHeading({ level: 3 }); editor.commands.insertContent('C') })
    expect(outline()?.textContent).toBe(locale === 'en' ? 'Outline' : '大纲')
    expect(container!.querySelector('[data-writing-style]')?.textContent).toBe(i18n.t('creationAi.selection.heading3'))
    const scan = vi.spyOn(editor.view.dom, 'querySelectorAll')
    const readText = vi.spyOn(editor, 'getText')
    await act(async () => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1)
      editor.view.dispatch(editor.state.tr.insertText('终'))
    })
    expect(scan.mock.calls.filter(([query]) => query.includes('h1'))).toHaveLength(0)
    expect(readText).not.toHaveBeenCalled()
    await act(async () => { editor.commands.setTextSelection(7); editor.commands.setParagraph() })
    expect(outline()).toBeNull()
  })

  it('updates the outline text without recreating its scroll observer', async () => {
    const observed: Element[] = []
    globalThis.ResizeObserver = class implements ResizeObserver {
      observe(target: Element) { observed.push(target) }
      unobserve() {}
      disconnect() {}
    }
    const editor = await mountEditor()
    const scroll = container!.querySelector<HTMLElement>('.workbench-editor__scroll')!
    Object.defineProperty(scroll, 'clientWidth', { value: 1250 })
    await act(async () => { editor.commands.setContent('<h1>A</h1><h2>B</h2><h3>C</h3>') })
    const registrations = () => observed.filter(node => node === scroll).length
    const count = registrations()
    expect(count).toBeGreaterThan(0)
    await act(async () => { editor.commands.insertContentAt(2, 'BCD') })
    expect(container!.querySelector('nav[data-writing-outline] button')?.textContent).toBe('ABCD')
    expect(registrations()).toBe(count)
  })

  it('writing layout: jump without changing text, collapse with the assistant and use formats from More', async () => {
    const editor = await mountEditor()
    const scroll = container!.querySelector<HTMLElement>('.workbench-editor__scroll')!
    Object.defineProperty(scroll, 'clientWidth', { value: 1250 })
    scroll.getBoundingClientRect = () => new DOMRect(0, 48, 1250, 672)
    await act(async () => { editor.commands.setContent('<h1>A</h1><h2>B</h2><h3>C</h3>') })
    const chapter = editor.view.dom.querySelector('h2')!
    chapter.getBoundingClientRect = () => new DOMRect(250, 600, 740, 32)
    const rail = container!.querySelector<HTMLElement>('nav[data-writing-outline]')!
    const before = editor.getJSON()
    act(() => { rail.querySelectorAll('button')[1].click() })
    expect(scroll.scrollTop).toBe(528)
    expect(rail.querySelector('[aria-current]')?.textContent).toBe('B')
    expect(editor.getJSON()).toEqual(before)
    // 切换助手只改属性，保留同一个编辑器和宿主结构。
    const reopened = await mountEditor(false, true)
    expect(reopened === editor).toBe(true)
    act(() => { editor.commands.setTextSelection({ from: 4, to: 5 }) })
    expect(container!.querySelector('button[data-writing-outline]')).toBeTruthy()
    await act(async () => { container!.querySelector<HTMLButtonElement>('[data-overflow-trigger]')!.click() })
    const items = Array.from(document.querySelectorAll<HTMLElement>('[data-menu-item]'), el => el.dataset.menuItem)
    expect(items).toEqual(['bold', 'italic', 'strike', 'code', 'highlight', 'blockquote', 'horizontal-rule', 'bullet-list', 'ordered-list', 'task-list', 'table', 'link'])
    await act(async () => { document.querySelector<HTMLElement>('[data-menu-item="bold"]')!.click() })
    expect(editor.isActive('bold')).toBe(true)
    expect(editor.getJSON().content?.[1]?.content?.[0]).toMatchObject({ text: 'B', marks: [{ type: 'bold' }] })
  })

  it('writing layout: multi-line range centers on selected glyphs and leaves half a page at the end', async () => {
    const editor = await mountEditor()
    act(() => { editor.commands.setContent('<p>ABC</p><p>DEF</p>') })
    const rootBox = container!.querySelector<HTMLElement>('.workbench-editor')!
    const scroll = rootBox.querySelector<HTMLElement>('.workbench-editor__scroll')!
    rootBox.getBoundingClientRect = () => new DOMRect(30, 0, 1100, 720)
    scroll.getBoundingClientRect = () => new DOMRect(30, 48, 1100, 672)
    const range = vi.spyOn(Range.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(320, 240, 380, 64))
    vi.spyOn(editor.view, 'coordsAtPos').mockImplementation(pos =>
      new DOMRect(330, pos <= 3 ? 240 : 282, 0, 22))
    act(() => { editor.commands.setTextSelection({ from: 2, to: 7 }) })
    const bar = rootBox.querySelector<HTMLElement>('.workbench-selection-popover')!
    expect(Number.parseFloat(bar.style.left) + 30 + 320 / 2).toBe(510)
    range.mockRestore()
    act(() => { editor.commands.setTextSelection(9) })
    vi.spyOn(editor.view, 'hasFocus').mockReturnValue(true)
    vi.mocked(editor.view.coordsAtPos).mockReturnValue(new DOMRect(400, 618, 0, 22))
    await act(async () => {
      editor.view.dispatch(editor.state.tr.insertText('!'))
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    })
    expect(scroll.scrollTop).toBe(640 - (48 + 672 / 2))
  })

  function selectionViewport(editor: Awaited<ReturnType<typeof mountEditor>>) {
    const box = container!.querySelector<HTMLElement>('.workbench-editor')!
    box.getBoundingClientRect = () => new DOMRect(0, 0, 700, 720)
    box.querySelector<HTMLElement>('.workbench-editor__scroll')!.getBoundingClientRect = () => new DOMRect(0, 48, 700, 672)
    vi.spyOn(editor.view, 'coordsAtPos').mockImplementation(pos => new DOMRect(300 + pos * 10, 220, 0, 22))
    return box
  }

  it('writing layout: borrows only visible spacing above a wrapped selection and restores it on collapse', async () => {
    const editor = await mountEditor()
    const box = selectionViewport(editor)
    const scroll = box.querySelector<HTMLElement>('.workbench-editor__scroll')!
    scroll.getBoundingClientRect = () => new DOMRect(0, 92, 700, 628)
    scroll.scrollTop = 183
    act(() => { editor.commands.setContent('<p>A</p><h2>B</h2><p>C</p><p>DEFG</p>') })
    const original = editor.state.doc
    const [edge, heading, previous, selected] = editor.view.dom.children
    edge.getBoundingClientRect = () => new DOMRect(0, 66, 700, 28)
    heading.getBoundingClientRect = () => new DOMRect(0, 116, 700, 34)
    previous.getBoundingClientRect = () => new DOMRect(0, 162, 700, 28)
    selected.getBoundingClientRect = () => new DOMRect(0, 204, 700, 56)
    vi.mocked(editor.view.coordsAtPos).mockImplementation(pos => new DOMRect(300, pos < 13 ? 208 : 236, 0, 20))
    const select = () => act(() => { editor.commands.setTextSelection({ from: 11, to: 13 }) })
    select()
    const bar = () => box.querySelector<HTMLElement>('.workbench-selection-popover')!
    expect(bar().style.top).toBe('158px')
    expect(scroll.style.getPropertyValue('--selection-prev-lift')).toBe('32px')
    expect(scroll.style.getPropertyValue('--selection-prior-lift')).toBe('20px')
    act(() => { editor.commands.setTextSelection(11) })
    expect(scroll.style.getPropertyValue('--selection-prev-lift')).toBe('')
    expect(scroll.style.getPropertyValue('--selection-prior-lift')).toBe('')
    // 再上面一段伸进了让位区。保留原排版，不能为了贴近选区挤掉标题。
    edge.getBoundingClientRect = () => new DOMRect(0, 72, 700, 28)
    select()
    expect(bar().dataset.placement).toBe('bottom')
    expect(scroll.style.getPropertyValue('--selection-prev-lift')).toBe('')
    expect(editor.state.doc).toBe(original)
    expect(scroll.scrollTop).toBe(183)
  })

  async function chooseFormat(mark: string) {
    // 链接确认后 Tiptap 在下一帧把焦点还给正文。等这次归焦完成，再像用户一样打开下一个菜单。
    if (mark === 'link') await act(async () => {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    })
    const trigger = container!.querySelector<HTMLButtonElement>('[data-overflow-trigger]')!
    await act(async () => { trigger.click() })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const item = document.querySelector<HTMLElement>('[data-menu-item="' + mark + '"]')
    expect(item).toBeTruthy()
    await act(async () => { item!.click() })
  }

  it('a context click without pointerup does not block the next selection', async () => {
    const editor = await mountEditor()
    const box = selectionViewport(editor)
    act(() => { editor.commands.setContent('<p>ABC</p>') })
    act(() => { editor.commands.setTextSelection({ from: 1, to: 2 }) })
    expect(box.querySelector('[data-selection-action="storyboard"]')).not.toBeNull()
    act(() => { editor.view.dom.dispatchEvent(new PointerEvent('pointerdown', { button: 2, pointerId: 7, bubbles: true })) })
    act(() => { editor.commands.setTextSelection({ from: 2, to: 4 }) })
    expect(box.querySelector('[data-selection-action="storyboard"]')).not.toBeNull()
  })

  it.each(['pointerup', 'pointercancel'])('only the selecting pointer releases the bar on %s', async end => {
    const editor = await mountEditor()
    const box = selectionViewport(editor)
    act(() => { editor.commands.setContent('<p>ABC</p>') })
    act(() => { editor.view.dom.dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 7, bubbles: true })) })
    for (const to of [2, 3]) {
      act(() => { editor.commands.setTextSelection({ from: 1, to }) })
      expect(box.querySelector('.workbench-selection-popover')).toBeNull()
    }
    act(() => { window.dispatchEvent(new PointerEvent(end, { pointerId: 8 })) })
    expect(box.querySelector('.workbench-selection-popover')).toBeNull()
    act(() => { window.dispatchEvent(new PointerEvent(end, { pointerId: 7 })) })
    expect(box.querySelector('[data-selection-action="storyboard"]')).not.toBeNull()
  })

  it.each(['pointerdown', 'compositionstart'])('switching drafts during %s releases the next draft without an end event', async start => {
    const old = await mountEditor()
    const event = start === 'pointerdown'
      ? new PointerEvent(start, { button: 0, pointerId: 7, bubbles: true })
      : new CompositionEvent(start, { bubbles: true })
    act(() => { old.view.dom.dispatchEvent(event) })
    if (start === 'compositionstart') expect(container!.querySelector('[data-example]')).toBeNull()
    await act(async () => { useWorkbenchStore.getState().addWorkbenchDocument() })
    const next = container!.querySelector<TiptapEditorHTMLElement>('.tiptap')!.editor!
    expect(next).not.toBe(old)
    const box = selectionViewport(next)
    expect.soft(box.querySelector('[data-example]')).not.toBeNull()
    act(() => { next.commands.setContent('<p>ABC</p>') })
    act(() => { next.commands.setTextSelection({ from: 1, to: 3 }) })
    expect(box.querySelector('[data-selection-action="storyboard"]')).not.toBeNull()
  })

  it('writing layout: selected text has local formats and composition suspends the bar', async () => {
    const editor = await mountEditor()
    act(() => { editor.commands.setContent('<p>Morning</p>') })
    const box = selectionViewport(editor)
    act(() => { editor.commands.setTextSelection({ from: 2, to: 6 }) })
    const bar = box.querySelector<HTMLElement>('.workbench-selection-popover')!
    expect([...bar.querySelectorAll<HTMLElement>('[data-rich-text-action]')].map(el => el.dataset.richTextAction))
      .toEqual(['bold', 'italic', 'strike', 'highlight', 'link'])
    act(() => { bar.querySelector<HTMLButtonElement>('[data-rich-text-action="bold"]')!.click() })
    expect(editor.isActive('bold')).toBe(true)
    expect(editor.state.selection).toMatchObject({ from: 2, to: 6 })
    act(() => { editor.view.dom.dispatchEvent(new CompositionEvent('compositionstart')) })
    expect(box.querySelector('.workbench-selection-popover')).toBeNull()
  })

  const INLINE_MARK_MATRIX = ['strike', 'bold', 'italic', 'code', 'highlight', 'underline', 'link'] as const

  it.each(INLINE_MARK_MATRIX)(
    'supports %s before typing in a legacy empty document, including undo and redo',
    async (mark) => {
      const editor = await mountEditor()
      if (mark === 'underline' || mark === 'link') {
        act(() => {
          if (mark === 'underline') editor.chain().focus().toggleUnderline().run()
          // 仍兼容有地址的存储标记。工具栏要先问地址，另测取消和实际写入。
          else editor.chain().focus().setLink({ href: 'https://example.test/old' }).run()
        })
      } else {
        await chooseFormat(mark)
      }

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
  const openLink = async (from: 'selection' | 'more') => {
    if (from === 'more') return chooseFormat('link')
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.workbench-selection-popover [data-rich-text-action="link"]')!.click()
    })
  }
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
    selectionViewport(editor)
    act(() => {
      editor.commands.insertContent('甲乙丙丁')
      editor.commands.setTextSelection({ from: 2, to: 4 })
    })
    const initial = editor.state
    await openLink('selection')
    expect(editor.state.doc).toBe(initial.doc)
    expect(address()).toBeTruthy()
    await fill(href)
    await press('Escape')
    expect(editor.state.doc).toBe(initial.doc)
    expect(editor.state.selection.eq(initial.selection)).toBe(true)
    await openLink('selection')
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
    await openLink('more')
    expect(address().value).toBe(href)
    await fill(href + '/two')
    await act(async () => { apply().click() })
    expect(link()?.getAttribute('href')).toBe(href + '/two')
    act(() => { editor.commands.setTextSelection(3) })
    await openLink('more')
    await fill('')
    await act(async () => { apply().click() })
    expect(link()).toBeNull()
    expect(editor.getText()).toBe('甲乙丙丁')
  })

  it('空光标确认地址才插入一条可撤销链接，下一字是正文；等待时换选区不能错写', async () => {
    const editor = await mountEditor(true)
    await openLink('more')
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
    await openLink('more')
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

    // Clicking in the outer scroll gutter outside the .workbench-editor__content column focuses .tiptap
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
