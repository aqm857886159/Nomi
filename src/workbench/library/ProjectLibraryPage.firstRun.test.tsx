// @vitest-environment jsdom
// 第一次打开：库里一个项目都没有的那一屏。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIRST_FILM_CONVERSATION, FIRST_FILM_OPENING_LINES } from '../../../electron/shared/firstFilm'
import type { LocalProjectSummary } from './localProjectStore'

const state = vi.hoisted(() => ({
  projects: [] as LocalProjectSummary[],
  projectsError: null as Error | null,
  projectsLoading: false,
  connection: 'none' as 'checking' | 'none' | 'usable',
}))

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('../../ui/app-shell/shell/ShellFrame', () => ({
  ShellFrame: ({ topBar, children }: { topBar: React.ReactNode; children: React.ReactNode }) => React.createElement(React.Fragment, null, topBar, children),
}))
vi.mock('../../ui/app-shell/shell/ShellTopBar', () => ({ ShellTopBar: ({ settingsDot }: { settingsDot?: boolean }) => settingsDot === false ? null : React.createElement('i', { 'data-dot': '' }) }))
vi.mock('../../ui/app-shell/UpdateNotices', () => ({ UpdateNotices: () => null }))
vi.mock('./localProjectStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./localProjectStore')>()),
  useLocalProjects: () => ({ projects: state.projects, projectsError: state.projectsError, projectsLoading: state.projectsLoading, refreshProjects: () => undefined }),
}))
vi.mock('./projectSyncInspectStore', () => ({
  librarySyncInspect: { request: () => undefined, set: () => undefined },
  useLibrarySyncInspections: () => ({}),
}))
vi.mock('../../ui/onboarding/onboardingModelAvailability', () => ({
  useOnboardingModelAvailability: () => ({ loading: state.connection === 'checking', hasUsableModelConnection: state.connection === 'usable', apimartCounts: { total: 0 } }),
}))

import ProjectLibraryPage from './ProjectLibraryPage'

const project = { id: 'p1', name: '老项目', createdAt: 1, updatedAt: 1, version: 2, rootPath: 'projects/p1', source: 'native' } as unknown as LocalProjectSummary

describe('库里一个项目都没有', () => {
  let root: Root
  let page: HTMLDivElement
  const onOpenFirstFilm = vi.fn()
  const onNewProject = vi.fn()
  const onOpenFolder = vi.fn()
  const show = () => act(() => root.render(
    <ProjectLibraryPage
      onOpenProject={() => undefined} onDeleteProject={() => undefined} onNewProject={onNewProject}
      onOpenFolder={onOpenFolder} onOpenFirstFilm={onOpenFirstFilm}
    />,
  ))
  const at = (hook: string) => page.querySelector<HTMLElement>(`[${hook}]`)

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    Object.assign(state, { projects: [], projectsError: null, projectsLoading: false, connection: 'none' })
    page = document.body.appendChild(document.createElement('div'))
    root = createRoot(page)
  })
  afterEach(() => {
    act(() => root.unmount())
    page.remove()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it('没连模型：看见片子和「改这行字」，也看见不用注册那两行；点按钮打开片子', () => {
    show()
    expect(at('data-first-film')).not.toBeNull()
    expect(at('data-first-film-no-account')?.className).not.toContain('invisible')
    act(() => at('data-first-film-open')!.click())
    expect(onOpenFirstFilm).toHaveBeenCalledTimes(1)
  })

  it('连好了模型的人看到同一条片子，不再跟他说不用注册', () => {
    state.connection = 'usable'
    show()
    expect(at('data-first-film')).not.toBeNull()
    expect(at('data-first-film-open')).not.toBeNull()
    expect(at('data-first-film-no-account')).toBeNull()
  })

  it('还在查连没连：整屏先出来，那两行占着位置不显示，查到以后别的东西不跳', () => {
    state.connection = 'checking'
    show()
    expect(at('data-first-film-open')).not.toBeNull()
    expect(at('data-first-film-no-account')?.className).toContain('invisible')
  })

  it('五句话一句不少，每一句都是真说过的那句', () => {
    show()
    const lines = [...FIRST_FILM_OPENING_LINES, ...FIRST_FILM_CONVERSATION.filter((turn) => turn.role === 'user').map((turn) => turn.text)]
    expect(lines).toHaveLength(5)
    const how = at('data-first-film-how')!.textContent ?? ''
    expect(lines.filter((line) => !how.includes(line['zh-CN']) && !how.includes(line.en))).toEqual([])
  })

  it('不想从片子开始：右上新建空项目，小箭头里打开文件夹', () => {
    show()
    act(() => at('data-library-new-project')!.click())
    expect(onNewProject).toHaveBeenCalledTimes(1)
    act(() => { at('data-library-more-ways')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })) })
    act(() => document.querySelector<HTMLElement>('[data-library-open-folder]')!.click())
    expect(onOpenFolder).toHaveBeenCalledTimes(1)
  })

  it('项目读不出来时不假装是第一次打开', () => {
    state.projectsError = new Error('library.read')
    show()
    expect(at('data-library-first-run')).toBeNull()
    expect(page.querySelector('[data-testid="library-load-error"]')).not.toBeNull()
  })

  it('还在读项目时也不先闪一下片子', () => {
    state.projectsLoading = true
    show()
    expect(at('data-library-first-run')).toBeNull()
  })

  it('一个项目都没有时不露三个标签，设置上也没有催他的那个点', () => {
    show()
    expect(at('data-dot')).toBeNull()
    expect(page.querySelectorAll('[role="tab"]')).toHaveLength(0)
  })

  it('有项目的人：照旧是三个标签和项目卡，片子从工具行的「新手引导」进', () => {
    state.projects = [project]
    show()
    expect(page.querySelectorAll('[role="tab"]')).toHaveLength(3)
    expect(at('data-library-first-run')).toBeNull()
    expect(at('data-dot')).not.toBeNull()
    expect(page.querySelectorAll('[data-project-card]')).toHaveLength(1)
    act(() => at('data-library-tour')!.click())
    expect(onOpenFirstFilm).toHaveBeenCalledTimes(1)
  })
})
