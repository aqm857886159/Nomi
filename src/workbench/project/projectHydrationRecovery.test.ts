import { afterEach, expect, it, vi } from 'vitest'
import { confirmDialog } from '../../design'
import { hydrateWorkbenchProjectWithRecovery } from './projectHydrationRecovery'

vi.mock('../../design', () => ({ confirmDialog: vi.fn(async () => false) }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.mocked(confirmDialog).mockClear()
})

// 清单读不了有两种样子：读直接抛系统错误，或读出来是空。两种都要走到「没有权限」，不说损坏、不给恢复。
it.each(['throws', 'null'])('without permission to read the project file, opening says so and offers no restore (read %s)', async (read) => {
  const recover = vi.fn()
  const diagnose = async () => ({ projectId: 'film', rootPath: '/films/one', status: 'no-permission', recoverable: false, backupAvailable: true })
  vi.stubGlobal('window', { nomiDesktop: { projects: { diagnose, recover } } })

  await hydrateWorkbenchProjectWithRecovery({
    projectId: 'film',
    service: { hydrateProject: async () => { if (read === 'throws') throw new Error('EACCES'); return null } } as never,
    guard: { assertCurrent: () => undefined } as never,
    t: ((key: string, values?: { path?: string }) => values?.path ? `${key}|${values.path}` : key) as never,
    present: vi.fn(),
  })

  expect(vi.mocked(confirmDialog).mock.calls).toEqual([[expect.objectContaining({
    title: 'studio.projectRepairTitle',
    message: 'studio.projectNoPermission|/films/one',
    confirmLabel: 'studio.openProjectFolder',
  })]])
  expect(recover).not.toHaveBeenCalled()
})
