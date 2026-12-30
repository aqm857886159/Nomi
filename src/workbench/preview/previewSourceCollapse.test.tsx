// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { resources } from '../../i18n/resources'
import { collapseAgent, openAgent, setPreviewCardFits } from '../../ui/app-shell/shell/agentFormStore'
import { EditingBatchProvider } from '../assets/EditingDropZone'
import { createGenerationNode } from '../generationCanvas/model/graphOps'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createLayoutHistory } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import { EDITING_PANEL_DEFAULTS } from './panelLayout'
import PreviewWorkspace from './PreviewWorkspace'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../timeline/TimelinePanel', () => ({ default: () => <div data-track /> }))
vi.mock('./PreviewVideoStage', () => ({ PreviewVideoStage: () => <div data-stage /> }))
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
  const columnHeight = 800
  const stageHeight = 500

  function sizeOf(target: Element): { width: number; height: number } | null {
    if (target.id === 'editing-surface-left') return { width: rowWidth, height: columnHeight }
    if (target.id === 'editing-surface-stage-row') {
      const rightCard = target.parentElement?.querySelector<HTMLElement>('#editing-surface-assistant')
      const rightWidth = rightCard ? Number.parseFloat(rightCard.style.width) || 0 : 0
      return { width: Math.max(0, rowWidth - rightWidth), height: stageHeight }
    }
    if (target.querySelector('#editing-surface-stage-row')) return { width: rowWidth, height: stageHeight }
    if (target.getAttribute('role') === 'separator') {
      const hidden = target.getAttribute('aria-hidden') === 'true'
      return target.getAttribute('aria-orientation') === 'vertical'
        ? { width: hidden ? 0 : 8, height: stageHeight }
        : { width: rowWidth, height: 8 }
    }
    if (target.hasAttribute('data-panel') && target.parentElement) {
      const group = target.parentElement
      const groupSize = sizeOf(group)
      if (!groupSize) return null
      const horizontal = group.id === 'editing-surface-stage-row'
      const separators = [...group.children].filter((child) => child.getAttribute('role') === 'separator')
      const separatorExtent = separators.reduce((sum, sep) => {
        const s = sizeOf(sep)
        return sum + (horizontal ? s?.width ?? 0 : s?.height ?? 0)
      }, 0)
      const available = Math.max(0, (horizontal ? groupSize.width : groupSize.height) - separatorExtent)
      const panels = [...group.children].filter((child): child is HTMLElement => child.hasAttribute('data-panel'))
      const grows = panels.map((panel) => {
        const parsed = Number.parseFloat(panel.style.flexGrow)
        return Number.isFinite(parsed) ? parsed : 1
      })
      const totalGrow = grows.reduce((sum, value) => sum + value, 0)
      const myGrow = grows[panels.indexOf(target as HTMLElement)] ?? 0
      const share = totalGrow > 0 ? (available * myGrow) / totalGrow : available / Math.max(1, panels.length)
      return horizontal ? { width: share, height: groupSize.height } : { width: groupSize.width, height: share }
    }
    return null
  }

  function notifyObservers() {
    for (const entry of observers) {
      const { width, height } = sizeOf(entry.target) ?? { width: 0, height: 0 }
      entry.callback(
        [{
          target: entry.target,
          contentRect: { width, height } as DOMRectReadOnly,
          borderBoxSize: [{ inlineSize: width, blockSize: height }] as unknown as ReadonlyArray<ResizeObserverSize>,
          contentBoxSize: [{ inlineSize: width, blockSize: height }] as unknown as ReadonlyArray<ResizeObserverSize>,
        } as ResizeObserverEntry],
        {} as ResizeObserver,
      )
    }
  }

  function setRowWidth(next: number) {
    rowWidth = next
    act(() => notifyObservers())
  }

  const savedDescriptors: Array<[PropertyKey, PropertyDescriptor | undefined]> = []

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
    savedDescriptors.length = 0
    for (const prop of ['clientWidth', 'clientHeight', 'offsetWidth', 'offsetHeight', 'offsetLeft', 'getBoundingClientRect'] as const) {
      savedDescriptors.push([prop, Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop)])
    }
    Object.defineProperties(HTMLElement.prototype, {
      clientWidth: { configurable: true, get() { return sizeOf(this)?.width ?? 0 } },
      clientHeight: { configurable: true, get() { return sizeOf(this)?.height ?? 0 } },
      offsetWidth: { configurable: true, get() { return sizeOf(this)?.width ?? 0 } },
      offsetHeight: { configurable: true, get() { return sizeOf(this)?.height ?? 0 } },
      // 面板库先按 offsetLeft 再按宽度排相邻控件，坐标都为 0 会把分隔线排在两块面板之前。
      offsetLeft: {
        configurable: true,
        get() {
          if (this.parentElement?.id !== 'editing-surface-stage-row') return 0
          let left = 0
          for (let prev = this.previousElementSibling; prev; prev = prev.previousElementSibling) {
            left += sizeOf(prev)?.width ?? 0
          }
          return left
        },
      },
      getBoundingClientRect: {
        configurable: true,
        value() {
          const { width, height } = sizeOf(this) ?? { width: 0, height: 0 }
          const left = this.offsetLeft
          return { x: left, y: 0, left, top: 0, right: left + width, bottom: height, width, height, toJSON: () => ({}) }
        },
      },
    })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
    vi.stubGlobal('ResizeObserver', class {
      private entry: ObserverEntry | null = null
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe(target: Element) {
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
    for (const [prop, descriptor] of savedDescriptors) {
      if (descriptor) Object.defineProperty(HTMLElement.prototype, prop, descriptor)
      else delete (HTMLElement.prototype as unknown as Record<PropertyKey, unknown>)[prop]
    }
    useWorkbenchStore.setState(previous)
    vi.unstubAllGlobals()
  })

  const renderWorkspace = async () => {
    await act(async () => root.render(
      <I18nextProvider i18n={locale}>
        <MantineProvider env="test">
          <EditingBatchProvider active>
            <PreviewWorkspace active />
          </EditingBatchProvider>
        </MantineProvider>
      </I18nextProvider>,
    ))
    act(() => notifyObservers())
  }

  const collapseButton = () => host.querySelector<HTMLButtonElement>('[data-preview-source-collapse="true"]')
  const expandButton = () => host.querySelector<HTMLButtonElement>('[data-preview-source-expand="true"]')
  const controlBar = () => host.querySelector<HTMLElement>('[data-preview-controls="true"]')
  const sourcePanel = () => host.querySelector<HTMLElement>('#editing-surface-source')
  const previewPanel = () => host.querySelector<HTMLElement>('#editing-surface-preview')
  const stageRowSeparator = () => host.querySelector<HTMLElement>('#editing-surface-stage-row > [role="separator"]')

  it('真宽度下按收起再按展开：不抛错、页面都在；收起后片库宽 0 且不留边框底色、分隔线隐藏禁用、无片库落点；打开钮在播放栏最左边、开着时没有；焦点往返', async () => {
    const { nodes } = useGenerationCanvasStore.getState()
    onTestFinished(() => useGenerationCanvasStore.setState({ nodes }))
    const shot = createGenerationNode({ id: 'reopen-shot', kind: 'video' })
    shot.result = {
      id: 'reopen-result', type: 'video', durationSeconds: 7.25, createdAt: 1,
      url: 'nomi-local://fixture/shot.mp4', thumbnailUrl: 'nomi-local://fixture/shot.jpg',
    }
    useGenerationCanvasStore.setState({ nodes: [shot] })
    const expectShot = () => {
      const card = sourcePanel()?.querySelector('[data-testid="preview-source-shot"][data-node-id="reopen-shot"]')
      expect(card?.querySelector('[data-shot-duration]')?.textContent).toBe(locale.t('timelinePreview.seconds', { value: '7.25' }))
      expect(card?.closest('[data-media-tile]')?.querySelectorAll('button[data-add-to-timeline]')).toHaveLength(1)
    }
    await renderWorkspace()
    expectShot()
    expect(sourcePanel()).not.toBeNull()
    expect(sourcePanel()!.querySelector('.workbench-preview-source')).not.toBeNull()
    expect(Number.parseFloat(sourcePanel()!.style.flexGrow)).toBeGreaterThan(0)
    expect(stageRowSeparator()).not.toBeNull()
    expect(stageRowSeparator()!.getAttribute('aria-hidden')).toBeNull()
    expect(stageRowSeparator()!.getAttribute('aria-disabled')).toBeNull()
    expect(expandButton()).toBeNull()
    expect(controlBar()!.querySelector('[data-preview-source-expand]')).toBeNull()
    expect(controlBar()!.querySelector('div')?.firstElementChild).toBe(controlBar()!.querySelector('[data-preview-timecode]'))
    expect(host.querySelector('[data-editing-import="source"]')).not.toBeNull()
    expect(host.querySelector('[data-editing-import="stage"]')).not.toBeNull()

    collapseButton()!.focus()
    await act(async () => collapseButton()!.click())

    // 页面都在、片库收到 0 且不渲染内容和卡片外框、分隔线宽 0 禁用且读屏跳过。
    expect(previewPanel()).not.toBeNull()
    expect(host.querySelector('[data-stage]')).not.toBeNull()
    expect(sourcePanel()).not.toBeNull()
    expect(Number.parseFloat(sourcePanel()!.style.flexGrow)).toBe(0)
    expect(sourcePanel()!.getBoundingClientRect().width).toBe(0)
    expect(sourcePanel()!.querySelector('.workbench-preview-source')).toBeNull()
    expect(sourcePanel()!.innerHTML).not.toContain('bg-nomi-paper')
    expect(sourcePanel()!.innerHTML).not.toContain('ring-1')
    expect(sourcePanel()!.textContent).toBe('')
    expect(host.querySelector('.workbench-panel-rail')).toBeNull()
    expect(stageRowSeparator()).not.toBeNull()
    expect(stageRowSeparator()!.getAttribute('aria-hidden')).toBe('true')
    expect(stageRowSeparator()!.getAttribute('aria-disabled')).toBe('true')
    expect(stageRowSeparator()!.getAttribute('tabindex')).toBeNull()
    expect(stageRowSeparator()!.className).toContain('w-0')
    expect(stageRowSeparator()!.className).toContain('pointer-events-none')
    expect(host.querySelector('[data-editing-import="source"]')).toBeNull()
    expect(host.querySelector('[data-editing-import="stage"]')).not.toBeNull()

    const expand = expandButton()
    const bar = controlBar()
    expect(expand).not.toBeNull()
    expect(bar).not.toBeNull()
    expect(expand!.closest('[data-preview-controls="true"]')).toBe(bar)
    expect(bar!.querySelector('button')).toBe(expand)
    expect(expand!.nextElementSibling).toBe(bar!.querySelector('[data-preview-timecode]'))
    expect(expand!.getAttribute('aria-label')).toBe(locale.t('previewSource.expand'))
    expect(expand!.getAttribute('title')).toBe(locale.t('previewSource.expand'))
    expect(expand!.className).toContain('size-7')
    expect(expand!.className).not.toContain('bg-nomi-paper')
    expect(expand!.className).not.toContain('absolute')
    expect(document.activeElement).toBe(expand)

    await act(async () => expand!.click())

    expect(previewPanel()).not.toBeNull()
    expect(sourcePanel()!.querySelector('.workbench-preview-source')).not.toBeNull()
    expect(Number.parseFloat(sourcePanel()!.style.flexGrow)).toBeGreaterThan(0)
    expect(stageRowSeparator()!.getAttribute('aria-hidden')).toBeNull()
    expect(stageRowSeparator()!.getAttribute('aria-disabled')).toBeNull()
    expect(expandButton()).toBeNull()
    expect(controlBar()!.querySelector('div')?.firstElementChild).toBe(controlBar()!.querySelector('[data-preview-timecode]'))
    expect(document.activeElement).toBe(collapseButton())
    expectShot()
  })

  it('键盘在片库分隔线上按 Enter 收起，焦点不留在隐藏的分隔线上', async () => {
    await renderWorkspace()
    const separator = stageRowSeparator()!
    expect(separator.getAttribute('aria-controls')).toBe(sourcePanel()!.id)
    expect(sourcePanel()!.offsetWidth).toBeGreaterThan(0)
    act(() => separator.focus())
    expect(document.activeElement).toBe(separator)
    await act(async () => {
      separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    expect(sourcePanel()!.offsetWidth).toBe(0)
    expect(useWorkbenchStore.getState().editingPanelLayout.visibility.source).toBe(false)
    expect(separator.getAttribute('aria-hidden')).toBe('true')
    expect(expandButton()).not.toBeNull()
    expect(document.activeElement).toBe(expandButton())
  })

  it('窗口窄到自动让位时片库收到 0 且出现展开钮、不抛错；拉宽后自动回来', async () => {
    collapseAgent('preview')
    await renderWorkspace()
    expect(sourcePanel()!.querySelector('.workbench-preview-source')).not.toBeNull()
    expect(expandButton()).toBeNull()

    // 700 宽窗口：row = 632，片库让到 240 仍守不住 480，自动收起为 0。
    setRowWidth(632)
    expect(Number.parseFloat(sourcePanel()!.style.flexGrow)).toBe(0)
    expect(sourcePanel()!.getBoundingClientRect().width).toBe(0)
    expect(sourcePanel()!.querySelector('.workbench-preview-source')).toBeNull()
    expect(sourcePanel()!.innerHTML).not.toContain('bg-nomi-paper')
    expect(sourcePanel()!.innerHTML).not.toContain('ring-1')
    expect(sourcePanel()!.textContent).toBe('')
    expect(stageRowSeparator()!.getAttribute('aria-hidden')).toBe('true')
    expect(stageRowSeparator()!.className).toContain('w-0')
    expect(expandButton()).not.toBeNull()

    // 拉宽回 1000（row = 932）：片库自动回来，展开钮消失。
    setRowWidth(932)
    expect(sourcePanel()!.querySelector('.workbench-preview-source')).not.toBeNull()
    expect(Number.parseFloat(sourcePanel()!.style.flexGrow)).toBeGreaterThan(0)
    expect(stageRowSeparator()!.getAttribute('aria-hidden')).toBeNull()
    expect(expandButton()).toBeNull()
  })

  it('停靠右卡给片库让位后，焦点仍交给片库的收起钮', async () => {
    // 1000 宽：单开右卡能放下，两边都开要先把右卡收起来。
    rowWidth = 932
    useWorkbenchStore.getState().restoreEditingPanelLayout({
      ...EDITING_PANEL_DEFAULTS,
      visibility: { source: false },
    })
    await renderWorkspace()
    const rightCard = () => host.querySelector('#editing-surface-assistant')
    expect(rightCard()).not.toBeNull()
    const expand = expandButton()!
    expand.focus()
    expect(document.activeElement).toBe(expand)
    await act(async () => expand.click())
    expect(rightCard()).toBeNull()
    expect(expandButton()).toBeNull()
    expect(collapseButton()).not.toBeNull()
    expect(document.activeElement).toBe(collapseButton())
  })

  it('老项目存着片库收起：打开即片库宽 0、分隔线隐藏禁用，原地可展开且不抛错', async () => {
    useWorkbenchStore.getState().restoreEditingPanelLayout({
      ...EDITING_PANEL_DEFAULTS,
      visibility: { source: false },
    })
    await renderWorkspace()

    expect(Number.parseFloat(sourcePanel()!.style.flexGrow)).toBe(0)
    expect(sourcePanel()!.getBoundingClientRect().width).toBe(0)
    expect(sourcePanel()!.querySelector('.workbench-preview-source')).toBeNull()
    expect(sourcePanel()!.innerHTML).not.toContain('bg-nomi-paper')
    expect(sourcePanel()!.innerHTML).not.toContain('ring-1')
    expect(sourcePanel()!.textContent).toBe('')
    expect(stageRowSeparator()!.getAttribute('aria-hidden')).toBe('true')
    expect(expandButton()).not.toBeNull()

    await act(async () => expandButton()!.click())
    expect(sourcePanel()!.querySelector('.workbench-preview-source')).not.toBeNull()
    expect(Number.parseFloat(sourcePanel()!.style.flexGrow)).toBeGreaterThan(0)
    expect(expandButton()).toBeNull()
  })
})
