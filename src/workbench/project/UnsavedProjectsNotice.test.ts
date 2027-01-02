import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', async (original) => ({ ...await original<typeof import('react-i18next')>(), useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../../design', () => ({ WorkbenchButton: (props: { children?: React.ReactNode }) => React.createElement('button', null, props.children) }))
vi.mock('./workbenchProjectSession', () => ({
  acknowledgeUnsavedProjects: vi.fn(), releaseUnsavedProject: vi.fn(), retryUnsavedProject: vi.fn(), unsavedContent: vi.fn(),
  subscribeRecoveredProjects: () => () => {}, subscribeUnsavedProjects: () => () => {}, unsavedProjects: () => [], slowSaves: () => [],
}))

import { clearBlockedExit, leaveWhenSaved } from './projectExit'
import { UnsavedProjectsNotice } from './UnsavedProjectsNotice'

describe('离开被拦下、但没有欠账的那一行', () => {
  afterEach(() => { clearBlockedExit(); vi.restoreAllMocks() })

  it('不给「另存一份」，也不说没能保存；重试和仍然离开在场', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await leaveWhenSaved({
      trigger: 'switch', projectId: 'A', name: '片子', save: async () => { throw new Error('conversation delete refused') },
      proceed: () => {}, again: () => {}, leaveAnyway: () => {},
    })
    const html = renderToStaticMarkup(React.createElement(UnsavedProjectsNotice, { onOpen: () => {} }))
    expect(html).not.toContain('studio.saveCopy')
    expect(html).not.toContain('studio.projectSaveNamed')
    expect(html).toContain('studio.exitUnfinished')
    expect(html).toContain('common.retry')
    expect(html).toContain('studio.saveLeaveAnyway')
  })
})
