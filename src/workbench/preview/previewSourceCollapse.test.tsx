// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resources } from '../../i18n/resources'
import { collapseAgent, openAgent, setPreviewCardFits } from '../../ui/app-shell/shell/agentFormStore'
import { EditingBatchProvider } from '../assets/EditingDropZone'
import { createLayoutHistory } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import { EDITING_PANEL_DEFAULTS } from './panelLayout'
import PreviewWorkspace from './PreviewWorkspace'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../timeline/TimelinePanel', () => ({ default: () => <div data-track /> }))
vi.mock('./TimelinePreview', () => ({ default: () => <div data-stage /> }))
vi.mock('./inspector/PreviewInspector', () => ({ default: () => <div data-inspector /> }))
vi.mock('../AssistantPane', () => ({ AssistantPane: () => null }))

type ObserverEntry = { target: Element; callback: ResizeObserverCallback }

describe('剪辑页片库收起：整个消失，原地展开，焦点往返，窄窗自动归零', () => {
  let host: HTMLDivElement
  let root: Root
  let previous: ReturnType<typeof useWorkbenchStore.getState>
  let locale: ReturnType<typeof createInstance>
  const observers = new Set<ObserverEntry>()
  let rowWidth = 1372

  function setRowWidth(next: number) {
    rowWidth = next
    act(() => {
      for (const entry of observers) {
        entry.callback([] as ResizeObserverEntry[], {} as ResizeObserver)
      }
    })
  }

  beforeEach(async () => {
    observers.clear()
    rowWidth = 1372
    previous = useWorkbenchStore.getState()
    setPreviewCardFits(true)
    openAgent('preview')
    useWorkbenchStore.setState({
      editingPanelLayout: EDITING_PANEL_DEFAULTS,
      editingLegacyCustom: false,
      editingPanelHistory: createLayoutHistory(),
      editingSourceOpenedNow: false,
      previewSourceTab: 'shots',
    })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
    vi.stubGlobal('ResizeObserver', class {
      private entry: ObserverEntry | null = null
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe(target: Element) {
        if (target.querySelector('#editing-surface-stage-row')) {
          Object.defineProperty(target, 'clientWidth', { configurable: true, get: () => rowWidth })
          Object.defineProperty(target, 'clientHeight', { configurable: true, get: () => 500 })
        }
        this.entry = { target, callback: this.callback }
        observers.add(this.entry)
      }
      unobserve() {}
      disconnect() {
        if (this.entry) observers.delete(this.entry)
      }
    })
    locale = createInstance()
    await locale.init({ lng: 'zh-CN', resources, fallbackLng: false })
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    useWorkbenchStore.setState(previous)
    vi.unstubAllGlobals()
  })

  const renderWorkspace = () => act(async () => root.render(
    <I18nextProvider i18n={locale}>
      <MantineProvider env="test">
        <EditingBatchProvider active>
          <PreviewWorkspace active />
        </EditingBatchProvider>
      </MantineProvider>
    </I18nextProvider>,
  ))

  const collapseButton = () => host.querySelector<HTMLButtonElement>('[data-preview-source-collapse="true"]')
  const expandButton = () => host.querySelector<HTMLButtonElement>('[data-preview-source-expand="true"]')
  const sourcePanel = () => host.querySelector('#editing-surface-source')
  const stageRowSeparators = () => host.querySelectorAll('#editing-surface-stage-row > [role="separator"]')

  it('收起后不留竖条和分隔线、无片库拖放落点；展开钮只在收起时出现且点后展开，焦点往返', async () => {
    await renderWorkspace()
    expect(sourcePanel()).not.toBeNull()
    expect(stageRowSeparators()).toHaveLength(1)
    expect(expandButton()).toBeNull()
    expect(host.querySelector('[data-editing-import="source"]')).not.toBeNull()
    expect(host.querySelector('[data-editing-import="stage"]')).not.toBeNull()

    collapseButton()!.focus()
    await act(async () => collapseButton()!.click())

    expect(sourcePanel()).toBeNull()
    expect(host.querySelector('.workbench-panel-rail')).toBeNull()
    expect(stageRowSeparators()).toHaveLength(0)
    expect(host.querySelector('[data-editing-import="source"]')).toBeNull()
    expect(host.querySelector('[data-editing-import="stage"]')).not.toBeNull()

    const expand = expandButton()
    expect(expand).not.toBeNull()
    expect(expand!.closest('[data-editing-import="stage"]')).not.toBeNull()
    expect(expand!.getAttribute('aria-label')).toBe(locale.t('previewSource.expand'))
    expect(expand!.getAttribute('title')).toBe(locale.t('previewSource.expand'))
    expect(expand!.className).toContain('left-3')
    expect(expand!.className).toContain('top-3')
    expect(expand!.className).toContain('bg-nomi-paper')
    expect(document.activeElement).toBe(expand)

    await act(async () => expand!.click())

    expect(sourcePanel()).not.toBeNull()
    expect(stageRowSeparators()).toHaveLength(1)
    expect(expandButton()).toBeNull()
    expect(document.activeElement).toBe(collapseButton())
  })

  it('窗口窄到自动让位时片库也整个收起且出现展开钮；拉宽后自动回来', async () => {
    collapseAgent('preview')
    await renderWorkspace()
    expect(sourcePanel()).not.toBeNull()
    expect(expandButton()).toBeNull()

    // 700 宽窗口：row = 632，片库让到 240 仍守不住 480，自动收起为 0。
    setRowWidth(632)
    expect(sourcePanel()).toBeNull()
    expect(stageRowSeparators()).toHaveLength(0)
    expect(expandButton()).not.toBeNull()

    // 拉宽回 1000（row = 932）：片库自动回来，展开钮消失。
    setRowWidth(932)
    expect(sourcePanel()).not.toBeNull()
    expect(stageRowSeparators()).toHaveLength(1)
    expect(expandButton()).toBeNull()
  })

  it('老项目存着片库收起：打开即无片库、无分隔线，原地可展开', async () => {
    useWorkbenchStore.getState().restoreEditingPanelLayout({
      ...EDITING_PANEL_DEFAULTS,
      visibility: { source: false },
    })
    await renderWorkspace()

    expect(sourcePanel()).toBeNull()
    expect(stageRowSeparators()).toHaveLength(0)
    expect(expandButton()).not.toBeNull()
  })
})
