// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { mutate, SWRConfig } from 'swr'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ProjectNameConflictError } from '../../../electron/shared/contracts/projectSaveFailure'
import { librarySyncInspect } from './projectSyncInspectStore'
import type { ProjectRenameNotice, ProjectRenameReceipt } from '../../../electron/shared/contracts/projectSave'
import { createDefaultWorkbenchProjectPayload } from '../project/projectRecordSchema'
import * as repository from '../project/projectRepository'
import { renameLocalProject, saveLocalProject, useLocalProjects, type LocalProjectSummary } from './localProjectStore'

vi.mock('../project/projectRepository', async importOriginal => ({
  ...await importOriginal<typeof import('../project/projectRepository')>(),
  renameLocalProject: vi.fn(),
  listLocalProjects: vi.fn(),
  saveProjectRecord: vi.fn(),
}))

const key = 'nomi:local-projects:v1'
const seed = (rows?: LocalProjectSummary[]) => mutate(key, rows, { revalidate: false })
const cached = (): unknown => SWRConfig.defaultValue.cache.get(key)?.data
const rename = vi.mocked(repository.renameLocalProject)
const list = vi.mocked(repository.listLocalProjects)
const binding = { projectId: 'p', immutableProjectUuid: 'd463262b-8fd6-416d-b445-43f8e72610b6', projectGeneration: 1 }
const card: LocalProjectSummary = {
  id: binding.projectId, name: 'A', revision: 8, createdAt: 1, updatedAt: 8, savedAt: 8, rootPath: '/library/p',
  projectGeneration: 1, immutableProjectUuid: binding.immutableProjectUuid,
  thumbnail: 'still', thumbnailUrls: ['still'], coverVideoUrl: 'movie', coverAspectRatio: 1.5, seedKey: 'example',
}
const metadata = {
  kind: 'rename' as const, id: 'p', previousName: 'A', name: 'B', operationId: 'op',
  fingerprint: 'a'.repeat(64), parentRevision: 8, revision: 9, updatedAt: 9, savedAt: 9, lastKnownRootPath: '/library/p',
}
const receipt: ProjectRenameReceipt = { ...metadata, expectedBinding: binding }
const newer = { ...card, name: 'C', revision: 10, savedAt: 10, updatedAt: 10 }

beforeEach(async () => {
  vi.resetAllMocks()
  await seed()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('提交编辑起点与撤销依据，只改当前父版的名称与保存元数据，保留刚收到的封面', async () => {
  const target = { ...card, thumbnail: 'earlier' }
  const other = { ...card, id: 'other', updatedAt: 8.5 }
  const undoOf = { operationId: 'before', revision: 8, fingerprint: 'b'.repeat(64) }
  await seed([other, card])
  rename.mockResolvedValueOnce(receipt)
  expect(await renameLocalProject(target, 'B', undoOf)).toBe(receipt)
  expect(rename).toHaveBeenCalledOnce()
  expect(rename).toHaveBeenCalledWith(target, 'B', undoOf)
  expect(cached()).toEqual([{ ...card, name: 'B', updatedAt: 9, revision: 9, savedAt: 9 }, other])
  expect(repository.saveProjectRecord).not.toHaveBeenCalled()
  expect(list).not.toHaveBeenCalled()
})

it('老档仅凭同一目录实例接收回执，命名后退出自动命名与临时草稿', async () => {
  const legacy = {
    ...card, immutableProjectUuid: undefined, projectGeneration: undefined,
    nativeDirectoryInstance: 'one', draft: true, autoName: true,
  }
  const ack = { ...metadata, expectedInstance: 'one' }
  await seed([legacy])
  rename.mockResolvedValueOnce(ack)
  await renameLocalProject(legacy, 'B')
  expect(cached()).toEqual([{ ...legacy, name: 'B', updatedAt: 9, revision: 9, savedAt: 9, draft: undefined, autoName: undefined }])
  const replacement = { ...legacy, nativeDirectoryInstance: 'two' }
  await seed([replacement])
  rename.mockResolvedValueOnce(ack)
  await renameLocalProject(legacy, 'B')
  expect(cached()).toEqual([replacement])
  expect(list).not.toHaveBeenCalled()
})

it('改名和正文保存的迟到回执不盖新版、不复活已删卡、不串根或代数', async () => {
  const payload = createDefaultWorkbenchProjectPayload()
  for (const rows of [[newer], [], [{ ...card, rootPath: '/replacement' }], [{ ...card, projectGeneration: 2 }]]) {
    await seed([card])
    let finish!: (value: ProjectRenameReceipt) => void
    rename.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = renameLocalProject(card, 'B')
    await seed(rows)
    finish(receipt)
    await pending
    vi.mocked(repository.saveProjectRecord).mockResolvedValueOnce({ ...card, revision: 9, version: 1, payload })
    list.mockResolvedValue(rows)
    await saveLocalProject('p', payload)
    expect(cached()).toEqual(rows)
  }
})

it('冷读不把旧回执套到新列表，缺版、同版异名与跳版只认重读，外部回退可见', async () => {
  const rollback = { ...card, revision: 4, name: 'external' }
  for (const rows of [undefined, [{ ...card, revision: undefined }], [{ ...card, revision: 9, name: 'other' }], [{ ...card, revision: 6 }]]) {
    await seed(rows)
    let finish!: (value: LocalProjectSummary[]) => void
    list.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    rename.mockResolvedValueOnce(receipt)
    await renameLocalProject(card, 'B')
    expect(cached()).toEqual(rows)
    const authoritative = rows ? rollback : newer
    finish([authoritative])
    await vi.waitFor(() => expect(cached()).toEqual([authoritative]))
  }
})

it('无变更不发布，丢答复时仅复核，迟到的失败不重读或覆盖新版', async () => {
  await seed([card])
  rename.mockResolvedValueOnce(null)
  expect(await renameLocalProject(card, 'A')).toBeNull()
  expect(list).not.toHaveBeenCalled()
  const error = new Error('reply lost')
  list.mockResolvedValueOnce([newer])
  rename.mockRejectedValueOnce(error)
  await expect(renameLocalProject(card, 'B')).rejects.toBe(error)
  await vi.waitFor(() => expect(cached()).toEqual([newer]))
  rename.mockRejectedValueOnce(error)
  await expect(renameLocalProject(card, 'B')).rejects.toBe(error)
  expect(list).toHaveBeenCalledOnce()
  expect(rename).toHaveBeenCalledTimes(3)
  expect(cached()).toEqual([newer])
})

it('名称冲突和已写待登记只复查各自的列表和徽标，不自动采纳、不重提', async () => {
  const invalidate = vi.spyOn(librarySyncInspect, 'invalidate')
  const current = { ...card, name: 'external' }
  await seed([card])
  const conflict = new ProjectNameConflictError(current.name)
  rename.mockRejectedValueOnce(conflict)
  list.mockResolvedValueOnce([current])
  await expect(renameLocalProject(card, 'B')).rejects.toBe(conflict)
  await vi.waitFor(() => expect(cached()).toEqual([current]))
  expect(invalidate).toHaveBeenCalledWith(card)
  const pending = { ...receipt, previousName: current.name, registrationPending: true as const }
  rename.mockResolvedValueOnce(pending)
  list.mockResolvedValueOnce([newer])
  expect(await renameLocalProject(current, 'B')).toBe(pending)
  await vi.waitFor(() => expect(cached()).toEqual([newer]))
  expect(invalidate).toHaveBeenLastCalledWith(current)
  expect(invalidate).toHaveBeenCalledTimes(2)
  expect(list).toHaveBeenCalledTimes(2)
  expect(rename).toHaveBeenCalledTimes(2)
  expect(repository.saveProjectRecord).not.toHaveBeenCalled()
})

function Reader() {
  const { projects, projectsError } = useLocalProjects()
  return <span>{projectsError ? 'error' : projects.map(item => item.name).join(',')}</span>
}

it.each(['reply', 'error'])('改名打断刷新，写前列表的迟到 %s 不覆盖当前读者或触发错误', async outcome => {
  let changed!: (notice?: ProjectRenameNotice) => void
  const onChanged = vi.fn((listener: typeof changed) => { changed = listener; return () => undefined })
  vi.stubGlobal('nomiDesktop', { projects: { onChanged } })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const onError = vi.fn()
  const host = document.createElement('div')
  const root = createRoot(host)
  list.mockResolvedValueOnce([card])
  try {
    await act(async () => {
      root.render(<SWRConfig value={{ provider: () => new Map(), onError, shouldRetryOnError: false }}>
        <Reader /><Reader />
      </SWRConfig>)
    })
    expect(host.textContent).toBe('AA')
    let finish!: () => void
    list.mockImplementationOnce(() => new Promise((resolve, reject) => {
      finish = () => outcome === 'reply' ? resolve([card]) : reject(new Error('old EIO'))
    }))
    await act(async () => { changed() })
    let resume!: (value: LocalProjectSummary[]) => void
    list.mockImplementationOnce(() => new Promise(resolve => { resume = resolve }))
    rename.mockResolvedValueOnce(receipt)
    await act(async () => { await renameLocalProject(card, 'B') })
    expect(host.textContent).toBe('BB')
    await act(async () => { resume([newer]) })
    await act(async () => { finish() })
    expect(host.textContent).toBe('CC')
    await act(async () => { changed({ id: 'p', revision: 9 }) })
    expect(list).toHaveBeenCalledTimes(3)
    expect(onChanged).toHaveBeenCalledOnce()
    expect(onError).not.toHaveBeenCalled()
  } finally {
    await act(async () => { root.unmount() })
  }
})
