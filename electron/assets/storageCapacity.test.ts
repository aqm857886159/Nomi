import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { admitMediaImport, MediaImportRejectedError } from '../shared/contracts/mediaImportPolicy'
import { clearStorageCapacityCache, takeLowImportStorageNotice, withLocalImportCapacity, type LocalImportCapacity } from './storageCapacity'

import { buildWorld } from '../../tests/world'

const mib = 1024 ** 2
const volumeRoot = process.cwd()

function reserve(capacity: LocalImportCapacity, size: number) {
  return capacity.reserve(size, (available, writeBytes) => {
    const admission = admitMediaImport('project-storage', { kind: 'image', sizeBytes: size, writeBytes }, available)
    if (!admission.ok) throw new MediaImportRejectedError(admission, 'fixture.png')
  })
}

function mockFreeSpace(available: () => number) {
  const real = fs.statfsSync.bind(fs)
  vi.spyOn(fs, 'statfsSync').mockImplementation(folder => ({ ...real(folder), bsize: 1, bavail: available() }))
  const realAsync = fs.promises.statfs.bind(fs.promises)
  vi.spyOn(fs.promises, 'statfs').mockImplementation(async folder => ({ ...await realAsync(folder), bsize: 1, bavail: available() }))
}

afterEach(() => {
  vi.restoreAllMocks()
  clearStorageCapacityCache()
})

it('同卷的慢导入占用还未写的空间，小图有余量就能独立完成', async () => {
  let free = 250 * mib
  mockFreeSpace(() => free)
  const stagedPath = path.join(volumeRoot, 'test-capacity-staged.dat')
  const stat = fs.promises.lstat.bind(fs.promises)
  let stagedBytes = 0
  vi.spyOn(fs.promises, 'lstat').mockImplementation((async (file, options) => {
    if (file === stagedPath) return Object.assign(await stat(volumeRoot), { size: stagedBytes, isFile: () => true })
    return stat(file, options)
  }) as typeof fs.promises.lstat)
  let cancel!: (error: Error) => void
  let markStarted!: () => void
  const hold = new Promise<void>((_finish, reject) => { cancel = reject })
  const started = new Promise<void>(resolve => { markStarted = resolve })
  const slow = withLocalImportCapacity(volumeRoot, async capacity => {
    await reserve(capacity, 80 * mib)
    capacity.track('original', stagedPath)
    stagedBytes = 60 * mib
    free -= stagedBytes
    markStarted()
    await hold
  })
  const slowFailure = expect(slow).rejects.toThrow('cancelled fixture')
  await started

  try {
    const anotherProject = path.join(volumeRoot, 'electron')
    await expect(withLocalImportCapacity(anotherProject, async capacity => {
      await reserve(capacity, 80 * mib)
    })).rejects.toMatchObject({ rejection: { reason: 'no-disk-space', waitingForImports: true } })
    // Clearing unrelated files during the slow write takes effect in this very retry.
    free += 15 * mib
    await expect(withLocalImportCapacity(anotherProject, async capacity => {
      await reserve(capacity, 80 * mib)
      return 'retry admitted at the newly available space'
    })).resolves.toBe('retry admitted at the newly available space')
    await expect(withLocalImportCapacity(anotherProject, async capacity => {
      await reserve(capacity, 35 * mib)
      free -= 35 * mib
      return 'small image saved'
    })).resolves.toBe('small image saved')
  } finally {
    free += 60 * mib
    cancel(new Error('cancelled fixture'))
    await slowFailure
  }

  await expect(withLocalImportCapacity(volumeRoot, async capacity => {
    await reserve(capacity, 100 * mib)
  })).resolves.toBeUndefined()
})

it('已改名的原件仍在等待预览时，同盘的小图按真实余额准入', async () => {
  let free = 280 * mib
  mockFreeSpace(() => free)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-capacity-fixture-'))
  const real = path.join(root, 'old-project')
  const linked = path.join(root, 'linked-project')
  fs.mkdirSync(real)
  fs.symlinkSync(real, linked, process.platform === 'win32' ? 'junction' : 'dir')
  const staging = path.join(real, 'past-staging.dat')
  try {
    await withLocalImportCapacity(real, async first => {
      await reserve(first, 100 * mib)
      first.track('original', staging)
      // The bytes are already charged by statfs. The scratch name disappears at publication.
      free -= 100 * mib
      first.written(staging)
      await withLocalImportCapacity(linked, async next => {
        await reserve(next, 20 * mib)
      })
    })
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it('低水位成功提醒同一项目只取一次，另一个项目独立', () => {
  const world = buildWorld({ builtinSeeds: false, projects: [{ id: "project-a", name: "One" }, { id: "project-b", name: "Two" }] })
  const leave = world.activate()
  try {
    mockFreeSpace(() => 571 * mib)
    expect(takeLowImportStorageNotice('project-a')).toBe(571 * mib)
    expect(takeLowImportStorageNotice('project-a')).toBeUndefined()
    expect(takeLowImportStorageNotice('project-b')).toBe(571 * mib)
  } finally {
    leave()
    world.cleanup()
  }
})
