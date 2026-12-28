// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { useToastStore } from '../../ui/toast'
import { announceSavedCopy, dismissSavedCopy, syncCopyProjectId } from './workspaceConflictCopies'

const store = useToastStore.getState()
const t = i18n.t.bind(i18n)
const first = 'a'.repeat(64)
const second = 'b'.repeat(64)

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps the saved copy available until acted on and opens exactly the advertised project', async () => {
  const push = vi.spyOn(store, 'push').mockReturnValue('notice')
  const remove = vi.spyOn(store, 'remove').mockImplementation(() => {})
  const syncOpenConflict = vi.fn().mockResolvedValue({ id: 'other' })
  vi.stubGlobal('nomiDesktop', { workspace: { syncOpenConflict } })
  const launch = vi.fn((project: () => Promise<string>) => project())
  const record = { id: 'source', syncConflictIds: [first, first] }
  announceSavedCopy(record, t, launch)
  expect(push).toHaveBeenCalledOnce()
  const [warning] = push.mock.calls[0]!
  expect(warning).toMatchObject({ type: 'warning', ttl: false, occurrence: first, actionLabel: t('library.syncOpenConflict') })
  expect(warning.message).toBe(t('library.syncConflictNotice'))
  expect(syncOpenConflict).not.toHaveBeenCalled()
  warning.onAction!()
  await expect(launch.mock.results[0]!.value).resolves.toBe('other')
  expect(syncOpenConflict).toHaveBeenCalledExactlyOnceWith({ projectId: 'source', conflictId: first })
  dismissSavedCopy(record.id)
  expect(remove).toHaveBeenCalledWith(warning.id)
})

it('keeps normal saves quiet and refuses to reopen the original as its own copy', async () => {
  const push = vi.spyOn(store, 'push').mockReturnValue('notice')
  const launch = vi.fn((project: () => Promise<string>) => project())
  const record = { id: 'source', syncConflictIds: [first, second] }
  vi.stubGlobal('nomiDesktop', { workspace: {} })
  announceSavedCopy(record, t, launch)
  const syncOpenConflict = vi.fn().mockResolvedValue({ id: 'source' })
  vi.stubGlobal('nomiDesktop', { workspace: { syncOpenConflict } })
  announceSavedCopy({ id: 'source' }, t, launch)
  announceSavedCopy({ id: 'source', syncConflictIds: ['not-a-copy'] }, t, launch)
  expect(push).not.toHaveBeenCalled()
  announceSavedCopy(record, t, launch)
  expect(push.mock.calls[0]![0].message).toBe(t('library.syncConflictMultiple', { count: 2 }))
  await expect(syncCopyProjectId('source', second)).rejects.toThrow('invalid-copy-id')
})
