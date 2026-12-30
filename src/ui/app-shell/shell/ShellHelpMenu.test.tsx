// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { TooltipProvider } from '../../../design'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIRST_FILM_STILLS, firstFilmRuntimeUrl } from '../../../../electron/shared/firstFilm'
import i18n from '../../../i18n'
import foam from '../../../workbench/ai/v4/assets/first-ad.webp'
import cuts from '../../../workbench/generationCanvas/assets/sample-cuts.webp'
import person from '../../../workbench/generationCanvas/assets/person.jpg'
import * as canvasAssets from '../../../workbench/generationCanvas/components/canvasExampleAssets'
import * as editing from '../../../workbench/preview/applyEditingExample'
import { openProjectAgentLane } from '../../../workbench/project/projectAgentLaneOpen'
import { shareProjectCreation, type InFlightSlot, type ProjectCreationOutcome } from '../../../workbench/project/projectCreationFlight'
import { createProjectSessionTestHarness } from '../../../workbench/project/projectSessionTestHarness'
import { useGenerationViewStore } from '../../../workbench/generation/list/generationViewStore'
import { setGenerationPageLayerTenantOpen } from '../../../workbench/generation/pageLayerContext'
import { DIRECTOR_HOTKEYS, formatHotkey } from '../../../workbench/generationCanvas/nodes/director/model/hotkeys'
import { HelpDialog } from '../../../workbench/generationCanvas/nodes/director/panels/dialogs/HelpDialog'
import { TimelineShortcutsDialog } from '../../../workbench/timeline/TimelineShortcutsDialog'
import { TIMELINE_SHORTCUT_ROWS } from '../../../workbench/timeline/timelineShortcuts'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { resetUpdateStoreForTests, useUpdateStore } from '../updateStore'
import {
  HELP_TUTORIALS,
  helpShortcutsContextKey,
  NOMI_OPEN_HELP_TUTORIAL_EVENT,
  useHelpTutorialHost,
  type HelpTutorialId,
} from './ShellHelpTutorials'
import { ShellTopBar } from './ShellTopBar'
import { ShellHelpMenu } from './ShellHelpMenu'

const hoisted = vi.hoisted(() => ({
  openWhatsNew: vi.fn(),
  appVersion: '0.26.0',
}))

vi.mock('../updateStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../updateStore')>()),
  openWhatsNew: hoisted.openWhatsNew,
}))

vi.mock('../useUpdater', () => ({
  useUpdater: () => ({
    appInfo: { version: hoisted.appVersion, platform: 'darwin', arch: 'arm64', canCheckUpdates: false },
    supported: false,
    phase: 'idle',
  }),
}))

vi.mock('../../../workbench/onboarding/onboardingProgress', () => ({
  useOnboardingProgress: () => ({
    active: true,
    doneCount: 1,
    total: 4,
    nextKey: 'storyboard',
    effective: { model: true, storyboard: false, generated: false, exported: false },
    dismiss: vi.fn(),
  }),
}))

describe('ShellTopBar & ShellHelpMenu（图 35 右上问号）', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: () => ({
        matches: false,
        media: '',
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }),
    })
    hoisted.openWhatsNew.mockReset()
    resetUpdateStoreForTests()
    useUpdateStore.setState((state) => ({ ...state }))
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    await i18n.changeLanguage('zh-CN')
    vi.unstubAllGlobals()
  })

  const renderBar = async (workspaceMode: null | 'creation' | 'generation' | 'preview') => {
    await act(async () => {
      root.render(
        <MantineProvider env="test"><TooltipProvider>
          <ShellTopBar
            workspaceMode={workspaceMode}
            onWorkspaceModeChange={() => undefined}
            projectId={workspaceMode ? 'proj-1' : null}
            projectName="冬禾护手霜"
            onOpenSettings={() => undefined}
          />
        </TooltipProvider></MantineProvider>,
      )
    })
  }

  it.each([
    { mode: null },
    { mode: 'creation' as const },
    { mode: 'generation' as const },
    { mode: 'preview' as const },
  ])('在 $mode 顶栏渲染唯一问号，位于浏览器与设置之间，且设置齿轮无上手蓝点', async ({ mode }) => {
    await i18n.changeLanguage('zh-CN')
    await renderBar(mode)
    const expectedSurfaceKey = helpShortcutsContextKey(mode)

    const group = host.querySelector('[data-shell-actions-group]')
    expect(group).not.toBeNull()
    const buttons = [...group!.querySelectorAll('button')]
    const browserIndex = buttons.findIndex((btn) => btn.hasAttribute('data-shell-browser'))
    const helpIndex = buttons.findIndex((btn) => btn.hasAttribute('data-shell-help'))
    const settingsIndex = buttons.findIndex((btn) => btn.hasAttribute('data-shell-settings'))
    expect(browserIndex).toBeGreaterThanOrEqual(0)
    expect(helpIndex).toBe(browserIndex + 1)
    expect(settingsIndex).toBe(helpIndex + 1)

    // 即使上手清单处于 active 且仅完成 1/4，设置齿轮也不再渲染蓝点，悬停/读屏为常规「设置」。
    const settingsBtn = buttons[settingsIndex]!
    expect(settingsBtn.querySelector('[data-dot-mark]')).toBeNull()
    expect(settingsBtn.getAttribute('aria-label')).toBe(i18n.t('settings.title'))

    // 打开问号菜单：六条真画面教程 + 三行底部动作。
    await act(async () => buttons[helpIndex]!.click())
    const menu = document.querySelector('[data-shell-help-menu]')
    expect(menu).not.toBeNull()
    expect(menu!.textContent).toContain(i18n.t('appShell.help.seeItAgain'))
    const tutorialBtns = [...menu!.querySelectorAll<HTMLButtonElement>('[data-shell-help-tutorial]')]
    expect(tutorialBtns.map((btn) => btn.getAttribute('data-shell-help-tutorial'))).toEqual(
      HELP_TUTORIALS.map((entry) => entry.id),
    )
    const samePersonLabel = String(i18n.t('appShell.help.tutorials.samePerson'))
    expect(samePersonLabel).not.toContain('她')
    expect(samePersonLabel.length).toBeLessThanOrEqual(7)
    expect(menu!.querySelector('[data-shell-help-tutorial="same-person"]')?.textContent).toBe(samePersonLabel)

    const shortcutsBtn = menu!.querySelector<HTMLButtonElement>('[data-shell-help-shortcuts]')!
    expect(shortcutsBtn.textContent).toContain(i18n.t('appShell.help.shortcuts'))
    if (expectedSurfaceKey) expect(shortcutsBtn.textContent).toContain(i18n.t(expectedSurfaceKey))

    const whatsNewBtn = menu!.querySelector<HTMLButtonElement>('[data-shell-help-whats-new]')!
    expect(whatsNewBtn.textContent).toContain(i18n.t('appShell.help.whatsNew'))
    expect(whatsNewBtn.textContent).toContain('0.26')

    const feedbackBtn = menu!.querySelector<HTMLButtonElement>('[data-shell-help-feedback]')!
    expect(feedbackBtn.textContent).toContain(i18n.t('appShell.help.tellUs'))
  })

  it.each([
    { mode: 'generation', view: 'canvas', first: 'director', label: 'director.node.title' },
    { mode: 'generation', view: 'list', first: 'canvas', label: 'appShell.help.surfaceCanvas' },
    { mode: 'preview', view: 'canvas', first: 'editing', label: 'appShell.help.surfaceEditing' },
  ] as const)('导演台保活时，$mode / $view 的问号与首组键位一致', async ({ mode, view, first, label }) => {
    const previous = useGenerationViewStore.getState().view
    setGenerationPageLayerTenantOpen('director', 'help-test', true)
    useGenerationViewStore.setState({ view })
    try {
      await renderBar(mode)
      await act(async () => host.querySelector<HTMLButtonElement>('[data-shell-help]')!.click())
      const action = document.querySelector<HTMLButtonElement>('[data-shell-help-shortcuts]')!
      expect(action.textContent).toContain(i18n.t(label))
      await act(async () => action.click())
      expect(document.querySelector('[data-shortcuts-section]')?.getAttribute('data-shortcuts-section')).toBe(first)
    } finally {
      await act(async () => {
        setGenerationPageLayerTenantOpen('director', 'help-test', false)
        useGenerationViewStore.setState({ view: previous })
      })
    }
  })

  it.each(['editing', 'director'] as const)('单独挂载 %s 仍能打开同一张表，保留原键位和关闭动作', async (first) => {
    const close = vi.fn()
    await act(async () => {
      root.render(<MantineProvider>
        {first === 'editing'
          ? <TimelineShortcutsDialog withinPortal={false} onClose={close} />
          : <HelpDialog open onClose={close} />}
      </MantineProvider>)
    })
    expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1)
    const dialog = document.querySelector<HTMLElement>('[role=dialog]')!
    const groups = [...dialog.querySelectorAll('[data-shortcuts-section]')].map((el) => el.getAttribute('data-shortcuts-section'))
    expect(groups).toEqual(first === 'editing' ? ['editing', 'canvas', 'director'] : ['director', 'canvas', 'editing'])
    expect(dialog.querySelectorAll('[data-editing-shortcut-row] kbd')).toHaveLength(TIMELINE_SHORTCUT_ROWS.length)
    const director = dialog.querySelector('[data-shortcuts-section=director]')!
    expect(director.textContent).toContain(i18n.t('director.help.scopeHint'))
    expect(director.textContent).toContain(i18n.t('director.help.roam.speed'))
    const keys = [...director.querySelectorAll('kbd')].map((el) => el.textContent)
    expect(keys).toContain(formatHotkey(DIRECTOR_HOTKEYS.captureCamera))
    expect(keys).toContain(formatHotkey(DIRECTOR_HOTKEYS.cutLeft))
    expect(keys).toContain('LMB ×2')
    expect(keys).toContain('W A S D')
    if (first === 'editing') {
      expect(host.contains(dialog)).toBe(true)
      await act(async () => {
        dialog.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }))
      })
    } else {
      await act(async () => dialog.querySelector<HTMLButtonElement>('button')!.click())
    }
    expect(close).toHaveBeenCalledOnce()
  })

  it('关闭快捷键后把焦点交还给仍在顶栏的问号', async () => {
    await renderBar('generation')
    const trigger = host.querySelector<HTMLButtonElement>('[data-shell-help]')!
    await act(async () => trigger.click())
    await act(async () => document.querySelector<HTMLButtonElement>('[data-shell-help-shortcuts]')!.click())
    const dialog = await vi.waitFor(() => {
      const activeDialog = document.querySelector<HTMLElement>('[role="dialog"]')
      expect(activeDialog?.contains(document.activeElement)).toBe(true)
      return activeDialog!
    })
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger))
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('英文轨完整呈现图 35 文案且点击三行动作分别打开快捷键弹窗、版本亮点与反馈', async () => {
    await i18n.changeLanguage('en')
    await renderBar('preview')

    const helpBtn = host.querySelector<HTMLButtonElement>('[data-shell-help]')!
    expect(helpBtn.getAttribute('aria-label')).toBe(i18n.t('appShell.help.title'))

    await act(async () => helpBtn.click())
    const menu = document.querySelector('[data-shell-help-menu]')!
    expect(menu.textContent).toContain(i18n.t('appShell.help.seeItAgain'))
    for (const entry of HELP_TUTORIALS) {
      expect(menu.textContent).toContain(i18n.t(entry.labelKey))
    }
    expect(menu.querySelector('[data-shell-help-tutorial="same-person"]')?.textContent).toBe(i18n.t('appShell.help.tutorials.samePerson'))
    expect(menu.textContent).toContain(i18n.t('appShell.help.shortcuts'))
    expect(menu.textContent).toContain(i18n.t(helpShortcutsContextKey('preview')!))
    expect(menu.textContent).toContain(i18n.t('appShell.help.whatsNew'))
    expect(menu.textContent).toContain(i18n.t('appShell.help.tellUs'))

    // 1) 点「Shortcuts」打开快捷键弹窗，且剪辑页把 Editing 排在第一块。
    await act(async () => document.querySelector<HTMLButtonElement>('[data-shell-help-shortcuts]')!.click())
    const dialog = document.querySelector('[data-shell-shortcuts-dialog]')
    expect(dialog).not.toBeNull()
    const sections = [...dialog!.querySelectorAll('[data-shortcuts-section]')].map((el) => el.getAttribute('data-shortcuts-section'))
    expect(sections).toEqual(['editing', 'canvas', 'director'])
    expect(dialog!.querySelectorAll('[data-canvas-controls-help-row]').length).toBeGreaterThan(0)
    expect(dialog!.querySelectorAll('[data-editing-shortcut-row]').length).toBeGreaterThan(0)

    // 2) 点「What is new」调用 openWhatsNew('0.26.0')。
    await act(async () => helpBtn.click())
    await act(async () => document.querySelector<HTMLButtonElement>('[data-shell-help-whats-new]')!.click())
    expect(hoisted.openWhatsNew).toHaveBeenCalledWith('0.26.0')

    // 3) 点「Tell us something」派发 nomi-open-feedback-share。
    const feedbackEvents: unknown[] = []
    const onFeedback = (event: Event) => feedbackEvents.push((event as CustomEvent).detail)
    window.addEventListener('nomi-open-feedback-share', onFeedback)
    try {
      await act(async () => helpBtn.click())
      await act(async () => document.querySelector<HTMLButtonElement>('[data-shell-help-feedback]')!.click())
      expect(feedbackEvents).toEqual([{ entry: 'topbar-help' }])
    } finally {
      window.removeEventListener('nomi-open-feedback-share', onFeedback)
    }
  })

  it.each([
    { opening: true, tutorial: 'cut-film' },
    { opening: false, tutorial: 'change-area' },
  ] as const)('教程归属：$tutorial 在交接时不导入，稳定后只用可见项目', async ({ opening, tutorial }) => {
    const session = createProjectSessionTestHarness()
    const previous = useWorkbenchStore.getState()
    const edit = vi.spyOn(editing, 'applyEditingExample').mockResolvedValue(true)
    const canvas = vi.spyOn(canvasAssets, 'prepareCanvasExample').mockResolvedValue(null)
    const createAndOpenProject = vi.fn(async () => ({ projectId: 'proj-sample', opened: false }))
    const report = vi.fn()
    const creationFlightRef: InFlightSlot<ProjectCreationOutcome> = { current: null }
    const isHydrating = { current: opening }
    const activeProjectIdRef: { current: string | null } = { current: 'proj-a' }
    const hydrationSequenceRef = { current: 1 }
    let release!: () => void
    const hold = new Promise<void>((resolve) => { release = resolve })

    function Menu({ studio }: { studio: boolean }) {
      const params = {
        activeProjectIdRef, hydrationSequenceRef, isHydrating, creationFlightRef,
        inProject: studio, createAndOpenProject, report, language: 'zh-CN', t: i18n.t,
      }
      useHelpTutorialHost(params)
      return <ShellHelpMenu workspaceMode={studio ? 'creation' : null} />
    }

    const click = async (studio: boolean) => {
      await act(async () => root.render(<MantineProvider><TooltipProvider><Menu studio={studio} /></TooltipProvider></MantineProvider>))
      await act(async () => host.querySelector<HTMLButtonElement>('[data-shell-help]')!.click())
      await act(async () => document.querySelector<HTMLButtonElement>('[data-shell-help-tutorial="' + tutorial + '"]')!.click())
    }

    try {
      useWorkbenchStore.setState({ workspaceMode: 'creation', activeCategoryId: 'shots' })
      const current = await session.open('proj-a')
      // A 已绑定、仍在项目库等助手，或 A 仍显示、普通新建 B 尚未返回。
      const pending = opening
        ? openProjectAgentLane(current, {
            open: async () => { await hold; return { ok: true, workspaceId: 'workspace-a' } },
            recoverReceipts: async () => undefined,
            reportFailure: report,
          })
        : shareProjectCreation(creationFlightRef, async () => {
            await hold
            const next = await session.open('proj-b')
            activeProjectIdRef.current = next.projectId
            return { projectId: next.projectId, opened: true }
          })

      try {
        await click(!opening)
      } finally {
        release()
        await pending
        isHydrating.current = false
      }
      expect(edit).not.toHaveBeenCalled()
      expect(canvas).not.toHaveBeenCalled()
      expect(createAndOpenProject).not.toHaveBeenCalled()
      expect(useWorkbenchStore.getState().workspaceMode).toBe('creation')

      // 释放后旧点击不补放。用户再点同一项才向眼前的空项目交付。
      await click(true)
      expect(edit).toHaveBeenCalledTimes(opening ? 1 : 0)
      expect(canvas).toHaveBeenCalledTimes(opening ? 0 : 1)
      const call = opening ? edit.mock.calls[0] : canvas.mock.calls[0]
      expect(call?.[0]).toBe(opening ? 'cut' : 'fix')
      expect(call?.[1].binding.projectId).toBe(opening ? 'proj-a' : 'proj-b')
      expect(useWorkbenchStore.getState().workspaceMode).toBe(opening ? 'preview' : 'generation')
      expect(createAndOpenProject).not.toHaveBeenCalled()

      // 正常返回项目库以后，用户再点可发起一次独立示例项目创建。
      session.close()
      activeProjectIdRef.current = null
      await click(false)
      expect(createAndOpenProject).toHaveBeenCalledOnce()
      expect(createAndOpenProject).toHaveBeenCalledWith(expect.objectContaining({
        workspaceMode: opening ? 'preview' : 'generation',
      }))
      expect(edit).toHaveBeenCalledTimes(opening ? 1 : 0)
      expect(canvas).toHaveBeenCalledTimes(opening ? 0 : 1)
      expect(report).not.toHaveBeenCalled()
    } finally {
      edit.mockRestore()
      canvas.mockRestore()
      useWorkbenchStore.setState(previous)
      session.dispose()
    }
  })

  it('点击六条教程卡均派发对应教程事件并收起菜单', async () => {
    await i18n.changeLanguage('zh-CN')
    await renderBar('generation')

    const seen: HelpTutorialId[] = []
    const covers: Partial<Record<HelpTutorialId, string | null>> = {}
    const onTutorial = (event: Event) => seen.push((event as CustomEvent<{ tutorialId: HelpTutorialId }>).detail.tutorialId)
    window.addEventListener(NOMI_OPEN_HELP_TUTORIAL_EVENT, onTutorial)
    try {
      for (const item of HELP_TUTORIALS) {
        await act(async () => host.querySelector<HTMLButtonElement>('[data-shell-help]')!.click())
        const card = document.querySelector<HTMLButtonElement>(`[data-shell-help-tutorial="${item.id}"]`)!
        covers[item.id] = card.querySelector('img')?.getAttribute('src') ?? null
        await act(async () => card.click())
        expect(document.querySelector('[data-shell-help-menu]')).toBeNull()
      }
      expect(seen).toEqual(HELP_TUTORIALS.map((entry) => entry.id))
      expect(covers).toMatchObject({
        'first-film': firstFilmRuntimeUrl(FIRST_FILM_STILLS.shots[2]),
        'remake-film': cuts,
      'change-area': person,
        'make-move': foam,
      })
    } finally {
      window.removeEventListener(NOMI_OPEN_HELP_TUTORIAL_EVENT, onTutorial)
    }
  })
})
