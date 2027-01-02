// @vitest-environment jsdom
import { ProjectNameConflictError } from '../../../electron/shared/contracts/projectSaveFailure'
import type { ProjectRenameReceipt } from '../../../electron/shared/contracts/projectSave'
import { showUndoToast } from '../../utils/showUndoToast'
import type { RenameProject } from '../project/useProjectRenameInput'
import { notifications, notificationsStore } from '@mantine/notifications'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocalProjectSummary } from './localProjectStore'

vi.mock('../../utils/showUndoToast', () => ({ showUndoToast: vi.fn() }))

const state = vi.hoisted(() => ({
  projects: [] as LocalProjectSummary[],
  inspections: {} as Record<string, unknown>,
  setInspection: vi.fn(),
}))

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params && typeof params.name === 'string' ? `${key}:${params.name}` : key,
  }),
}))
vi.mock('../../ui/app-shell/shell/ShellFrame', () => ({
  ShellFrame: ({ topBar, children }: { topBar: React.ReactNode; children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, topBar, children),
}))
vi.mock('../../ui/app-shell/shell/ShellTopBar', () => ({ ShellTopBar: () => null }))
vi.mock('../../ui/app-shell/UpdateNotices', () => ({ UpdateNotices: () => null }))
vi.mock('./localProjectStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./localProjectStore')>()),
  useLocalProjects: () => ({
    projects: state.projects,
    projectsError: null,
    projectsLoading: false,
    refreshProjects: () => undefined,
  }),
}))
vi.mock('./projectSyncInspectStore', () => ({
  librarySyncInspect: { request: () => undefined, set: state.setInspection, snapshot: () => state.inspections },
  useLibrarySyncInspections: () => state.inspections,
}))
vi.mock('../../ui/onboarding/onboardingModelAvailability', () => ({
  useOnboardingModelAvailability: () => ({
    loading: false,
    hasUsableModelConnection: true,
    apimartCounts: { total: 0 },
  }),
}))

import { useToastStore } from '../../ui/toast'
import ProjectLibraryPage from './ProjectLibraryPage'
import { getLibraryUsageVersion } from './libraryDiscovery'

function makeProject(id: string, extra: Partial<LocalProjectSummary> = {}): LocalProjectSummary {
  return {
    id,
    name: `Project ${id}`,
    createdAt: 1,
    updatedAt: 1,
    version: 2,
    rootPath: `projects/${id}`,
    source: 'native',
    ...extra,
  } as LocalProjectSummary
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('ProjectLibraryPage source filter visibility and card action placement', () => {
  let root: Root
  let container: HTMLDivElement
  let onOpenProject: ReturnType<typeof vi.fn<(projectId: string) => void>>
  let onDeleteProject: ReturnType<typeof vi.fn<(project: LocalProjectSummary) => void>>
  let onOpenFirstFilm: ReturnType<typeof vi.fn<() => void>>

  const rename = vi.fn<RenameProject>()
  const chooseProjectRef = React.createRef<() => void>()
  const renderPage = (revealFolder: (id: string) => void = () => undefined) => {
    act(() => {
      root.render(
        <ProjectLibraryPage
          chooseProjectRef={chooseProjectRef}
          onOpenProject={onOpenProject}
          onDeleteProject={onDeleteProject}
          onRenameProject={rename}
          onNewProject={() => undefined}
          onOpenFirstFilm={onOpenFirstFilm}
          onRevealProjectFolder={revealFolder}
        />,
      )
    })
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    onOpenProject = vi.fn<(projectId: string) => void>()
    onDeleteProject = vi.fn<(project: LocalProjectSummary) => void>()
    onOpenFirstFilm = vi.fn<() => void>()
    rename.mockReset().mockResolvedValue(null)
    vi.mocked(showUndoToast).mockClear()
    state.projects = []
    state.inspections = {}
    state.setInspection.mockClear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    notifications.clean()
    container.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const initial: LocalProjectSummary = {
    id: 'a', name: 'draft', createdAt: 1, updatedAt: 1, revision: 7,
    rootPath: 'projects/a', nativeDirectoryInstance: 'd'.repeat(64),
  }
  const receipt: ProjectRenameReceipt = {
    kind: 'rename', id: initial.id, operationId: 'rename-a', parentRevision: 8, revision: 9,
    previousName: 'review', name: 'final', updatedAt: 3, savedAt: 3, lastKnownRootPath: initial.rootPath!,
    expectedInstance: 'd'.repeat(64), fingerprint: 'a'.repeat(64),
  }

  function beginRename() {
    state.projects = [initial]
    renderPage()
    act(() => container.querySelector<HTMLButtonElement>('[data-project-rename]')!.click())
    const input = container.querySelector<HTMLInputElement>('[data-project-card] input')!
    act(() => setInputValue(input, ' final '))
    return input
  }

  it('returns focus to the same pencil when Enter closes the editor, even if a frame runs before React commits', async () => {
    const input = beginRename()
    const pencil = container.querySelector<HTMLButtonElement>('[data-project-rename="a"]')!
    expect(document.activeElement).toBe(input)
    // Force the old race deterministically. The input still owns focus during the callback.
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1 })
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(rename).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(initial), 'final')
    expect(input.isConnected).toBe(false)
    expect(document.activeElement).toBe(pencil)
  })

  it('keeps the edited name across a list refresh, retries explicitly and undoes only that commit', async () => {
    rename.mockRejectedValueOnce(new ProjectNameConflictError(receipt.previousName)).mockResolvedValueOnce(receipt)
    const input = beginRename()
    state.projects = [{ ...initial, name: receipt.previousName, revision: 8 }]
    renderPage()
    const enter = () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await act(async () => { enter(); input.blur() })
    expect(rename).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(initial), receipt.name)
    expect(input.isConnected).toBe(true)
    expect(input.value.trim()).toBe(receipt.name)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.title).toContain(receipt.previousName)
    const notices = () => {
      const { notifications: visible, queue } = notificationsStore.getState()
      return [...visible, ...queue]
    }
    expect(notices()).toHaveLength(1)
    const conflict = notices()[0]!
    expect(conflict.message).toHaveProperty('props.message', input.title)
    const unrelated = useToastStore.getState().push({ id: 'other-project', type: 'error', message: input.title })
    expect(notices()).toHaveLength(2)
    await act(async () => { input.focus(); input.blur() })
    expect(rename).toHaveBeenCalledTimes(1)
    expect(showUndoToast).not.toHaveBeenCalled()
    await act(async () => { input.focus(); enter() })
    expect(rename).toHaveBeenNthCalledWith(2, expect.objectContaining({ ...initial, name: receipt.previousName }), receipt.name)
    state.projects = [{ ...initial, name: receipt.name, revision: receipt.revision }]
    renderPage()
    expect(showUndoToast).toHaveBeenCalledOnce()
    const [undo] = vi.mocked(showUndoToast).mock.calls[0]!
    expect(undo.isUndoable?.()).toBe(true)
    const remaining = notices().map(item => item.id)
    expect(remaining).not.toContain(conflict.id)
    expect(remaining).toContain(unrelated)
    const expired = vi.fn()
    const stop = undo.watchUndoable?.(expired)
    await act(async () => undo.onUndo())
    expect(rename).toHaveBeenNthCalledWith(3,
      expect.objectContaining({ id: initial.id, name: receipt.name, revision: receipt.revision, nativeDirectoryInstance: 'd'.repeat(64) }),
      receipt.previousName, { operationId: receipt.operationId, revision: receipt.revision, fingerprint: receipt.fingerprint })
    expect(undo.isUndoable?.()).toBe(false)
    expect(expired).toHaveBeenCalledOnce()
    stop?.()
    expect(showUndoToast).toHaveBeenCalledOnce()
  })

  it('does not revive an undo when another save has already passed the pending rename', async () => {
    let finish!: (receipt: ProjectRenameReceipt) => void
    rename.mockReturnValueOnce(new Promise<ProjectRenameReceipt>(resolve => { finish = resolve }))
    const input = beginRename()
    await act(async () => { input.blur() })
    // r10 必须插在本窗确实发出改名、仍在等 r9 回执时。旧入口不等回执也没有撤销，会让末尾的负断言空过。
    expect(rename).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(initial), receipt.name)
    expect(input.isConnected && input.readOnly).toBe(true)
    state.projects = [{ ...initial, name: receipt.name, revision: receipt.revision + 1 }]
    renderPage()
    await act(async () => finish({ ...receipt, previousName: initial.name }))
    expect(rename).toHaveBeenCalledOnce()
    expect(showUndoToast).not.toHaveBeenCalled()
    expect(container.querySelector('[data-project-card] input')).toBeNull()
    expect(container.querySelector('[data-project-card]')!.textContent).toContain(receipt.name)
  })

  it('card preflight offers the checked project folder only when its sync registration is unavailable', async () => {
    const project = makeProject('x')
    state.projects = [project]
    const unknown = { status: 'registration-unknown', projectId: 'x', rootPath: project.rootPath }
    const unavailable = { ...unknown, registrationUnavailable: true }
    const syncInspect = vi.fn().mockResolvedValueOnce(unknown)
      .mockResolvedValueOnce({ ...unavailable, rootPath: 'other' })
      .mockResolvedValueOnce(unavailable)
      .mockImplementationOnce(async () => {
        state.inspections = { x: { status: 'external-change' } }
        return unavailable
      })
    vi.stubGlobal('nomiDesktop', { workspace: { syncInspect } })
    const push = vi.spyOn(useToastStore.getState(), 'push').mockReturnValue('notice')
    const reveal = vi.fn()
    renderPage(reveal)
    const card = container.querySelector<HTMLElement>('[data-project-id="x"]')!
    await act(async () => { card.click() })
    await act(async () => { card.click() })
    expect(onOpenProject).toHaveBeenCalledExactlyOnceWith('x')
    expect(push).not.toHaveBeenCalled()
    await act(async () => { card.click() })
    expect(onOpenProject).toHaveBeenCalledTimes(2)
    expect(push).toHaveBeenCalledOnce()
    const [notice] = push.mock.calls[0]!
    expect(notice).toMatchObject({
      type: 'warning',
      message: 'library.syncRegistrationUnavailable:Project x',
      actionLabel: 'library.syncOpenFolder',
    })
    expect(reveal).not.toHaveBeenCalled()
    notice.onAction?.()
    expect(reveal).toHaveBeenCalledExactlyOnceWith('x')
    await act(async () => { card.click() })
    expect(onOpenProject).toHaveBeenCalledTimes(2)
    expect(push).toHaveBeenCalledOnce()
    expect(syncInspect.mock.calls).toEqual(Array(4).fill([{ projectId: 'x', adopt: false }]))
    expect(state.setInspection).not.toHaveBeenCalled()
  })

  it('card preflight opens only the checked folder without caching an unknown registration', async () => {
    const project = makeProject('x')
    state.projects = [project]
    const unknown = { status: 'registration-unknown', projectId: 'x', rootPath: project.rootPath }
    const syncInspect = vi.fn().mockResolvedValue(unknown)
    const syncInspectMany = vi.fn().mockResolvedValue({ x: null })
    vi.stubGlobal('nomiDesktop', { workspace: { syncInspect, syncInspectMany } })
    renderPage()
    const card = container.querySelector<HTMLElement>('[data-project-id="x"]')!
    await act(async () => { card.click() })
    expect(onOpenProject).toHaveBeenCalledExactlyOnceWith('x')
    expect(syncInspect).toHaveBeenCalledExactlyOnceWith({ projectId: 'x', adopt: false })
    expect(state.setInspection).not.toHaveBeenCalled()
    expect(card.querySelector('[role="alert"]')).toBeNull()

    onOpenProject.mockClear()
    syncInspect.mockResolvedValueOnce({ ...unknown, rootPath: 'other' })
      .mockResolvedValueOnce({ ...unknown, projectId: 'other' })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ status: 'external-change' })
    for (let i = 0; i < 3; i++) {
      await act(async () => { card.click() })
      expect(card.querySelector('[role="alert"]')?.textContent).toBe('library.syncBeforeOpenFailed')
    }
    await act(async () => { card.click() })
    expect(state.setInspection).toHaveBeenCalledExactlyOnceWith(project, { status: 'external-change' })
    expect(onOpenProject).not.toHaveBeenCalled()

    syncInspect.mockImplementationOnce(async () => {
      state.inspections = { x: { status: 'external-change' } }
      return unknown
    })
    await act(async () => { card.click() })
    expect(onOpenProject).not.toHaveBeenCalled()
    expect(state.setInspection).toHaveBeenCalledTimes(1)
  })

  it('card preflight rejects a bare null and a late result after a newer click', async () => {
    state.projects = [makeProject('x')]
    const workspace = { syncInspectMany: vi.fn().mockResolvedValue({ x: null }), syncInspect: vi.fn() }
    vi.stubGlobal('nomiDesktop', { workspace })
    renderPage()
    const card = container.querySelector<HTMLElement>('[data-project-id="x"]')!
    let finish!: () => void
    const pending = new Promise((resolve) => {
      finish = () => resolve({ status: 'registration-unknown', projectId: 'x', rootPath: 'projects/x' })
    })
    workspace.syncInspect.mockReturnValueOnce(pending)
    await act(async () => { card.click() })
    vi.stubGlobal('nomiDesktop', { workspace: { syncInspectMany: workspace.syncInspectMany } })
    await act(async () => { card.click() })
    expect(card.querySelector('[role="alert"]')?.textContent).toBe('library.syncBeforeOpenFailed')
    await act(async () => { finish() })
    expect(onOpenProject).not.toHaveBeenCalled()
    expect(state.setInspection).not.toHaveBeenCalled()
  })

  it.each(['ready', 'corrupt-manifest'])('checks the current file even if the cached badge says %s', async (status) => {
    const project = makeProject('x')
    state.projects = [project]
    state.inspections = { x: { status, contentHash: status === 'ready' ? 'a'.repeat(64) : null } }
    const changed = { status: 'external-change', contentHash: 'b'.repeat(64) }
    const syncInspect = vi.fn().mockResolvedValue(changed)
    vi.stubGlobal('nomiDesktop', { workspace: { syncInspect } })
    renderPage()
    await act(async () => { container.querySelector<HTMLElement>('[data-project-id="x"]')!.click() })
    expect(onOpenProject).not.toHaveBeenCalled()
    expect(syncInspect).toHaveBeenCalledExactlyOnceWith({ projectId: 'x', adopt: false })
    expect(state.setInspection).toHaveBeenCalledExactlyOnceWith(project, changed)
    expect(document.querySelector('[data-sync-popover]')).not.toBeNull()
  })

  it('uses the fresh live check when clicking a card even if the cached badge still says external-change', async () => {
    const project = makeProject('x')
    state.projects = [project]
    state.inspections = { x: { status: 'external-change', contentHash: 'a'.repeat(64) } }
    const fresh = { status: 'ready', contentHash: 'b'.repeat(64) }
    const syncInspect = vi.fn().mockResolvedValue(fresh)
    vi.stubGlobal('nomiDesktop', { workspace: { syncInspect } })
    renderPage()

    await act(async () => { container.querySelector<HTMLElement>('[data-project-id="x"]')!.click() })
    expect(syncInspect).toHaveBeenCalledExactlyOnceWith({ projectId: 'x', adopt: false })
    expect(state.setInspection).toHaveBeenCalledExactlyOnceWith(project, fresh)
    expect(onOpenProject).toHaveBeenCalledExactlyOnceWith('x')
    expect(document.querySelector('[data-sync-popover]')).toBeNull()

    // 后台批次在点卡检查飞在半路时塞进过期的「有新版本」，仍以这次刚查到的「已就绪」为准。
    onOpenProject.mockClear()
    state.setInspection.mockClear()
    state.inspections = {}
    syncInspect.mockImplementationOnce(async () => {
      state.inspections = { x: { status: 'external-change', contentHash: 'a'.repeat(64) } }
      return fresh
    })
    renderPage()
    await act(async () => { container.querySelector<HTMLElement>('[data-project-id="x"]')!.click() })
    expect(state.setInspection).toHaveBeenCalledExactlyOnceWith(project, fresh)
    expect(onOpenProject).toHaveBeenCalledExactlyOnceWith('x')
    expect(document.querySelector('[data-sync-popover]')).toBeNull()
  })

  it('requires the existing copy chooser when a live check finds copies of the adopted version', async () => {
    const project = makeProject('x')
    state.projects = [project]
    state.inspections = { x: { status: 'ready' } }
    const conflictId = 'a'.repeat(64)
    const ready = { status: 'ready', syncConflictIds: [conflictId] }
    const syncInspect = vi.fn().mockResolvedValue(ready)
    const syncOpenConflict = vi.fn().mockResolvedValue({ id: 'copy-x' })
    vi.stubGlobal('nomiDesktop', { workspace: { syncInspect, syncOpenConflict } })
    renderPage()
    await act(async () => { container.querySelector<HTMLElement>('[data-project-id="x"]')!.click() })
    expect(syncInspect).toHaveBeenCalledExactlyOnceWith({ projectId: 'x', adopt: false })
    expect(onOpenProject).not.toHaveBeenCalled()
    expect(state.setInspection).toHaveBeenCalledExactlyOnceWith(project, ready)
    state.inspections = { x: ready }
    renderPage()
    const option = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-sync-popover] button'))
      .find((item) => item.getAttribute('aria-label') === 'library.syncOpenConflict')
    expect(option).toBeDefined()
    await act(async () => { option!.click() })
    expect(syncOpenConflict).toHaveBeenCalledExactlyOnceWith({ projectId: 'x', conflictId })
    expect(onOpenProject).toHaveBeenCalledExactlyOnceWith('copy-x')
  })

  it('opens the selected saved copy, survives failure and keeps both copies accessible without adopting', async () => {
    const a = 'a'.repeat(64)
    const b = 'b'.repeat(64)
    const project = makeProject('x')
    state.projects = [project]
    state.inspections = { x: { status: 'ready', syncConflictIds: [a, a, 'invalid', b] } }
    const syncInspectMany = vi.fn()
    const syncInspect = vi.fn()
    const syncOpenConflict = vi.fn().mockRejectedValueOnce(new Error('private-detail')).mockResolvedValueOnce({ id: 'copy-b' })
    vi.stubGlobal('nomiDesktop', { workspace: { syncInspectMany, syncInspect, syncOpenConflict } })
    renderPage()
    const badge = container.querySelector<HTMLButtonElement>('[data-sync-status]')!
    expect(badge.textContent).toBe('library.syncBadgeCopies')
    await act(async () => { badge.click() })
    const options = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-sync-popover] button'))
      .filter((item) => item.textContent?.startsWith('library.syncOpenConflict'))
    expect(options()).toHaveLength(2)
    expect(document.body.textContent).not.toContain(b)
    await act(async () => { options()[1]!.click() })
    expect(syncOpenConflict).toHaveBeenCalledExactlyOnceWith({ projectId: 'x', conflictId: b })
    expect(onOpenProject).not.toHaveBeenCalled()
    expect(document.querySelector('[data-sync-popover] [role="alert"]')?.textContent).toBe('library.syncOpenConflictFailed')
    expect(document.body.textContent).not.toContain('private-detail')
    await act(async () => { options()[1]!.click(); options()[1]!.click() })
    expect(syncOpenConflict).toHaveBeenCalledTimes(2)
    expect(onOpenProject).toHaveBeenCalledExactlyOnceWith('copy-b')
    expect(syncInspect).not.toHaveBeenCalled()
    expect(syncInspectMany).not.toHaveBeenCalled()
    expect(state.setInspection).not.toHaveBeenCalled()
    expect(document.querySelector('[data-sync-popover]')).toBeNull()
    await act(async () => { badge.click() })
    expect(options()).toHaveLength(2)
  })

  it('does not let a late copy steal a newer project open', async () => {
    const id = 'c'.repeat(64)
    state.projects = [makeProject('x'), makeProject('y')]
    state.inspections = { x: { status: 'ready', syncConflictIds: [id] } }
    let finish!: () => void
    const pending = new Promise<{ id: string }>((resolve) => { finish = () => resolve({ id: 'copy-c' }) })
    const syncOpenConflict = vi.fn().mockReturnValueOnce(pending)
    const syncInspect = vi.fn().mockResolvedValue({ status: 'ready' })
    vi.stubGlobal('nomiDesktop', { workspace: { syncInspect, syncOpenConflict } })
    renderPage()
    const card = container.querySelector<HTMLElement>('[data-project-id="x"]')!
    await act(async () => { card.querySelector<HTMLButtonElement>('[data-sync-status]')!.click() })
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-sync-popover] button')!.click() })
    expect(syncOpenConflict).toHaveBeenCalledExactlyOnceWith({ projectId: 'x', conflictId: id })
    await act(async () => { container.querySelector<HTMLElement>('[data-project-id="y"]')!.click() })
    await act(async () => { finish() })
    expect(onOpenProject).toHaveBeenCalledExactlyOnceWith('y')
  })

  it('ignores unsupported copies and keeps the normal external-change handoff', async () => {
    state.projects = [makeProject('x')]
    const external = { status: 'external-change', syncConflictIds: ['d'.repeat(64)] }
    state.inspections = { x: external }
    const syncInspect = vi.fn().mockImplementation(async ({ adopt }: { adopt?: boolean }) => (adopt ? { status: 'ready' } : external))
    vi.stubGlobal('nomiDesktop', { workspace: { syncInspect } })
    renderPage()
    const card = container.querySelector<HTMLElement>('[data-project-id="x"]')!
    expect(card.querySelector('[data-sync-status]')?.textContent).toBe('library.syncBadgeExternalChange')
    await act(async () => { card.click() })
    expect(onOpenProject).not.toHaveBeenCalled()
    expect(syncInspect).toHaveBeenCalledExactlyOnceWith({ projectId: 'x', adopt: false })
    const popover = document.querySelector('[data-sync-popover]')!
    expect(popover.textContent).not.toContain('library.syncOpenConflict')
    const recheck = Array.from(popover.querySelectorAll('button'))
      .find((button) => button.textContent === 'library.syncRecheck')
    expect(recheck).toBeDefined()
    await act(async () => { recheck!.click() })
    expect(syncInspect).toHaveBeenLastCalledWith({ projectId: 'x', adopt: true })
    expect(onOpenProject).toHaveBeenCalledExactlyOnceWith('x')
    expect(document.querySelector('[data-sync-popover]')).toBeNull()
  })

  const recheckButton = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-sync-popover] button'))
    .find((button) => button.textContent === 'library.syncRecheck')!

  it('keeps failures distinct from unreadable files and continues as soon as only assets are missing', async () => {
    const project = makeProject('x')
    state.projects = [project]
    state.inspections = { x: { status: 'external-change' } }
    const unreadable = { status: 'corrupt-manifest' }
    const missing = { status: 'missing-assets', missingAssetCount: 1 }
    const syncInspect = vi.fn().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(unreadable).mockResolvedValueOnce(missing)
    vi.stubGlobal('nomiDesktop', { workspace: { syncInspect } })
    renderPage()
    await act(async () => { container.querySelector<HTMLElement>('[data-project-id="x"] [data-sync-status]')!.click() })
    await act(async () => { recheckButton().click() })
    expect(document.querySelector('[data-sync-popover] [role="alert"]')?.textContent).toBe('library.syncRecheckFailed')
    expect(state.setInspection).not.toHaveBeenCalled()
    await act(async () => { recheckButton().click() })
    expect(document.querySelector('[data-sync-popover] [role="alert"]')).toBeNull()
    expect(state.setInspection).toHaveBeenCalledExactlyOnceWith(project, unreadable)
    expect(onOpenProject).not.toHaveBeenCalled()
    await act(async () => { recheckButton().click() })
    expect(state.setInspection).toHaveBeenLastCalledWith(project, missing)
    expect(onOpenProject).toHaveBeenCalledExactlyOnceWith('x')
    expect(document.querySelector('[data-sync-popover]')).toBeNull()
  })

  it.each(['dismiss', 'copies'])('does not auto-open a successful recheck after %s', async (reason) => {
    state.projects = [makeProject('x')]
    state.inspections = { x: { status: 'external-change' } }
    const syncConflictIds = reason === 'copies' ? ['a'.repeat(64), 'b'.repeat(64)] : []
    let finish!: () => void
    const pending = new Promise((resolve) => { finish = () => resolve({ status: 'ready', syncConflictIds }) })
    const syncInspect = vi.fn().mockReturnValueOnce(pending)
    vi.stubGlobal('nomiDesktop', { workspace: { syncInspect, syncOpenConflict: vi.fn() } })
    renderPage()
    await act(async () => { container.querySelector<HTMLElement>('[data-project-id="x"] [data-sync-status]')!.click() })
    await act(async () => { recheckButton().click() })
    expect(syncInspect).toHaveBeenCalledExactlyOnceWith({ projectId: 'x', adopt: true })
    if (reason === 'dismiss') {
      act(() => { document.querySelector('[data-sync-popover]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    }
    await act(async () => { finish() })
    expect(onOpenProject).not.toHaveBeenCalled()
    expect(Boolean(document.querySelector('[data-sync-popover]'))).toBe(reason === 'copies')
  })

  it.each(['ready', 'failed'])('keeps B’s sync details open after A’s late recheck (%s)', async (outcome) => {
    state.projects = [makeProject('a'), makeProject('b')]
    state.inspections = { a: { status: 'external-change' }, b: { status: 'external-change' } }
    let finish!: () => void
    const pending = new Promise((resolve, reject) => {
      finish = () => {
        if (outcome === 'ready') resolve({ status: 'ready' })
        else reject(new Error('offline'))
      }
    })
    const syncInspect = vi.fn().mockReturnValueOnce(pending)
    vi.stubGlobal('nomiDesktop', { workspace: { syncInspect } })
    renderPage()

    const badge = (id: string) => container.querySelector<HTMLButtonElement>(`[data-project-id="${id}"] [data-sync-status]`)!
    const expectBOpen = () => {
      expect(badge('b').getAttribute('aria-expanded')).toBe('true')
      expect(badge('a').getAttribute('aria-expanded')).toBe('false')
      const dialogs = document.querySelectorAll('[data-sync-popover][role="dialog"]')
      expect(dialogs).toHaveLength(1)
      expect(dialogs[0]!.textContent).toContain('projects/b')
      expect(dialogs[0]!.querySelector('[role="alert"]')).toBeNull()
      expect(onOpenProject).not.toHaveBeenCalled()
      expect(syncInspect).toHaveBeenCalledExactlyOnceWith({ projectId: 'a', adopt: true })
    }

    await act(async () => { badge('a').click() })
    const recheck = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-sync-popover] button'))
      .find((button) => button.textContent === 'library.syncRecheck')
    expect(recheck).toBeDefined()
    await act(async () => { recheck!.click() })
    expect(syncInspect).toHaveBeenCalledExactlyOnceWith({ projectId: 'a', adopt: true })
    act(() => { badge('b').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })) })
    await act(async () => { badge('b').click() })
    expectBOpen()
    await act(async () => { finish() })
    expectBOpen()
    // 当前弹层可以正常收起。关闭动作只属于它自己的项目。
    act(() => {
      if (outcome === 'ready') {
        document.querySelector('[data-sync-popover]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      } else {
        document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      }
    })
    expect(badge('b').getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('[data-sync-popover]')).toBeNull()
  })

  it('focuses the projects tab for a canvas deep link without opening an arbitrary project', () => {
    state.projects = [makeProject('local-1', { name: 'Alpha' })]
    renderPage()
    act(() => chooseProjectRef.current?.())
    expect(document.activeElement).toBe(container.querySelector('[data-library-tab-button="projects"]'))
    expect(onOpenProject).not.toHaveBeenCalled()
  })

  it('hides the source filter pill when there are only local projects, while still rendering project cards', () => {
    state.projects = [makeProject('local-1', { name: 'Alpha' }), makeProject('local-2', { name: 'Beta' })]
    renderPage()

    expect(container.querySelector('[aria-label="library.sourceFilter"]')).toBeNull()
    expect(container.querySelectorAll('[data-project-card="true"]')).toHaveLength(2)
  })

  it('keeps the source filter visible when folder projects exist even if a search matches only local projects', () => {
    state.projects = [
      makeProject('local-1', { name: 'Sunrise Scene', source: 'native' }),
      makeProject('folder-1', { name: 'External Studio', source: 'folder' }),
    ]
    renderPage()

    expect(container.querySelector('[aria-label="library.sourceFilter"]')).not.toBeNull()

    const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')
    expect(searchInput).not.toBeNull()
    act(() => {
      setInputValue(searchInput!, 'Sunrise')
    })

    expect(container.querySelector('[aria-label="library.sourceFilter"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-project-card="true"]')).toHaveLength(1)
  })

  it('resets sourceFilter back to all automatically when the last external folder project is removed', () => {
    state.projects = [
      makeProject('local-1', { name: 'Local Film', source: 'native' }),
      makeProject('folder-1', { name: 'Mounted Folder', source: 'folder' }),
    ]
    renderPage()

    const filterGroup = container.querySelector('[aria-label="library.sourceFilter"]')
    expect(filterGroup).not.toBeNull()
    const buttons = [...filterGroup!.querySelectorAll('button')]
    const folderButton = buttons.find((button) => button.textContent?.includes('library.folders'))
    expect(folderButton).toBeTruthy()

    act(() => {
      folderButton!.click()
    })
    expect(container.querySelectorAll('[data-project-card="true"]')).toHaveLength(1)
    expect(container.querySelector('[data-project-id="folder-1"]')).not.toBeNull()

    state.projects = [makeProject('local-1', { name: 'Local Film', source: 'native' })]
    renderPage()

    expect(container.querySelector('[aria-label="library.sourceFilter"]')).toBeNull()
    const visibleCards = [...container.querySelectorAll('[data-project-card="true"]')]
    expect(visibleCards).toHaveLength(1)
    expect(visibleCards[0]?.getAttribute('data-project-id')).toBe('local-1')
  })

  it('removes the delete button from the cover overlay and places it in the title-row action cluster for both normal and unavailable cards', () => {
    const normal = makeProject('normal-1', { name: 'Normal Film' })
    const missing = makeProject('missing-1', { name: 'Missing Folder', source: 'folder', missing: true })
    const unreadable = makeProject('broken-1', { name: 'Broken Manifest', unreadableReason: 'unreadable' })
    state.projects = [normal, missing, unreadable]
    renderPage()

    for (const project of [normal, missing, unreadable]) {
      const card = container.querySelector<HTMLElement>(`[data-project-card="true"][data-project-id="${project.id}"]`)
      expect(card).not.toBeNull()

      const cover = card!.querySelector<HTMLElement>('[data-project-cover]')
      expect(cover).not.toBeNull()
      expect(cover!.querySelector(`button[aria-label="library.deleteNamedProject:${project.name}"]`)).toBeNull()

      const deleteButton = card!.querySelector<HTMLButtonElement>(
        `button[aria-label="library.deleteNamedProject:${project.name}"]`,
      )
      expect(deleteButton).not.toBeNull()
      expect(cover!.contains(deleteButton)).toBe(false)
      expect(deleteButton!.getAttribute('title')).toBe('library.deleteProject')
      expect(deleteButton!.className).toContain('group-focus-within:opacity-100')
      expect(deleteButton!.className).not.toMatch(/(?:^|\s)bg-workbench-danger-soft(?:\s|$)/)
      expect(deleteButton!.className).toContain('hover:bg-workbench-danger-soft')
      expect(deleteButton!.className).toContain('hover:text-workbench-danger')

      if (project.id === 'normal-1') {
        const renameButton = card!.querySelector<HTMLButtonElement>(`[data-project-rename="${project.id}"]`)
        expect(renameButton).not.toBeNull()
        expect(deleteButton!.parentElement).toBe(renameButton!.parentElement)
      }

      act(() => {
        deleteButton!.click()
      })
    }

    expect(onDeleteProject).toHaveBeenCalledTimes(3)
    expect(onDeleteProject.mock.calls.map((call) => call[0].id)).toEqual(['normal-1', 'missing-1', 'broken-1'])
    expect(onOpenProject).not.toHaveBeenCalled()
  })

  it('makes each card as wide as its own picture and trusts the picture over a stale record', () => {
    state.projects = [
      makeProject('portrait', { thumbnail: 'https://cdn/p.png', coverAspectRatio: 9 / 16 }),
      makeProject('stale', { thumbnail: 'https://cdn/s.png', coverAspectRatio: 16 / 9 }),
      makeProject('banner', { thumbnail: 'https://cdn/b.png', coverAspectRatio: 6 }),
    ]
    renderPage()
    const card = (id: string) => container.querySelector<HTMLElement>(`[data-project-id="${id}"]`)!
    const ratio = (id: string) => Number(card(id).style.getPropertyValue('--r'))
    expect(ratio('portrait')).toBe(9 / 16)
    expect(ratio('banner')).toBe(2.4)

    const picture = card('stale').querySelector('img')!
    Object.defineProperties(picture, { naturalWidth: { value: 1080 }, naturalHeight: { value: 1080 } })
    act(() => { picture.dispatchEvent(new Event('load')) })
    expect(ratio('stale')).toBe(1)
  })

  it('shows how the script opens when a project has no picture yet, and stays blank when nothing is written', () => {
    state.projects = [makeProject('script', { scriptOpening: 'Scene 1\n\nThe machine sits by the window.' }), makeProject('empty')]
    renderPage()
    expect(container.querySelector('[data-project-id="script"] [data-project-script-cover]')?.textContent).toBe('Scene 1The machine sits by the window.')
    expect(container.querySelector('[data-project-id="empty"] [data-project-script-cover]')).toBeNull()
  })

  it('does not record recency or reorder cards when a project card is clicked twice before open completes', () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    })
    state.projects = [
      makeProject('newer-1', { name: 'Newer', updatedAt: 200 }),
      makeProject('older-2', { name: 'Older', updatedAt: 100 }),
    ]
    renderPage()

    const versionBefore = getLibraryUsageVersion()
    const cardIds = () =>
      [...container.querySelectorAll<HTMLElement>('[data-project-card="true"]')].map((el) =>
        el.getAttribute('data-project-id'),
      )
    expect(cardIds()).toEqual(['newer-1', 'older-2'])

    const secondCard = container.querySelector<HTMLElement>('[data-project-id="older-2"]')
    expect(secondCard).not.toBeNull()
    act(() => {
      secondCard!.click()
      secondCard!.click()
    })

    expect(onOpenProject).toHaveBeenCalledWith('older-2')
    expect(storage.has('nomi:library-discovery:v1')).toBe(false)
    expect(getLibraryUsageVersion()).toBe(versionBefore)
    expect(cardIds()).toEqual(['newer-1', 'older-2'])
  })
})
