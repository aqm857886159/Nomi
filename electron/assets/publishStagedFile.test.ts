import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { publishStagedFile, safeUnlink, STAGED_PUBLISH_COPY } from './publishStagedFile'

let dir: string
let staged: string
let target: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-publish-owner-'))
  staged = path.join(dir, 'staged')
  target = path.join(dir, 'published')
  fs.writeFileSync(staged, 'this import')
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

it.each([false, true])('preserves the synchronous callback contract (keepStaged=%s)', async keepStaged => {
  const beforePublish = vi.fn()
  await publishStagedFile(staged, target, { keepStaged, beforePublish })
  expect(beforePublish.mock.calls).toEqual(Array.from({ length: keepStaged ? 4 : 2 }, () => []))
  expect(fs.readFileSync(target, 'utf8')).toBe('this import')
})

it('awaits both identity-check phases without exposing the reserved target as published', async () => {
  const observed: string[] = []
  await publishStagedFile(staged, target, {
    async beforePublishAsync(phase) {
      if (phase === 'beforeClaim') expect(fs.existsSync(target)).toBe(false)
      else expect(await fs.promises.readFile(target)).toHaveLength(0)
      observed.push(phase)
    },
  })
  expect(observed).toEqual(['beforeClaim', 'beforeRename'])
  expect(fs.readFileSync(target, 'utf8')).toBe('this import')
})

it('does not replace a different empty file that took the reserved name', async () => {
  await expect(publishStagedFile(staged, target, {
    beforePublish() {
      if (!fs.existsSync(target)) return
      fs.renameSync(target, path.join(dir, 'moved'))
      fs.writeFileSync(target, '', { flag: 'wx' })
    },
  })).rejects.toMatchObject({ code: 'EEXIST' })
  expect(fs.readFileSync(target, 'utf8')).toBe('')
  expect(fs.readFileSync(staged, 'utf8')).toBe('this import')
})

it('does not delete a replacement after the published file fails verification', async () => {
  await expect(publishStagedFile(staged, target, {
    verifyTarget(file) {
      fs.renameSync(file, path.join(dir, 'moved'))
      fs.writeFileSync(file, 'other owner', { flag: 'wx' })
      throw new Error('changed')
    },
  })).rejects.toThrow('changed')
  expect(fs.readFileSync(target, 'utf8')).toBe('other owner')
})

it('keeps an existing publish-copy when exclusive copy loses the name', async () => {
  const copy = path.join(dir, STAGED_PUBLISH_COPY)
  fs.writeFileSync(copy, 'other owner')
  await expect(publishStagedFile(staged, target, { keepStaged: true })).rejects.toMatchObject({ code: 'EEXIST' })
  expect(fs.readFileSync(copy, 'utf8')).toBe('other owner')
  expect(fs.existsSync(target)).toBe(false)
})

it('rejects a same-byte replacement after rename without deleting it', async () => {
  const rename = fs.promises.rename.bind(fs.promises)
  const replace = vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
    await rename(from, to)
    await rename(to, path.join(dir, 'moved'))
    fs.copyFileSync(path.join(dir, 'moved'), to, fs.constants.COPYFILE_EXCL)
  })
  try {
    await expect(publishStagedFile(staged, target)).rejects.toThrow('Published file changed')
  } finally { replace.mockRestore() }
  expect(fs.readFileSync(target, 'utf8')).toBe('this import')
  expect(fs.readFileSync(path.join(dir, 'moved'), 'utf8')).toBe('this import')
})

it.each(['before', 'retry'] as const)(
  'preserves a rewritten sidecar with the same size and timestamp on rollback (%s)', async when => {
    const file = target + '.meta'
    const original = '{"name":"A"}'
    const changed = '{"name":"B"}'
    const time = 1_700_000_000
    fs.writeFileSync(file, original, { flag: 'wx' })
    fs.utimesSync(file, time, time)
    const owned = fs.statSync(file, { bigint: true })
    const rewrite = () => {
      fs.writeFileSync(file, changed)
      fs.utimesSync(file, time, time)
    }
    if (when === 'before') rewrite()
    const unlink = vi.spyOn(fs.promises, 'unlink')
    if (when === 'retry') unlink.mockImplementationOnce(async () => {
      rewrite()
      throw Object.assign(new Error('busy'), { code: 'EBUSY' })
    })
    try {
      await safeUnlink(file, owned, original)
      expect(unlink).toHaveBeenCalledTimes(when === 'retry' ? 1 : 0)
      const { dev, ino, birthtimeNs, size, mtimeNs } = owned
      expect(fs.statSync(file, { bigint: true })).toMatchObject({ dev, ino, birthtimeNs, size, mtimeNs })
      expect(fs.readFileSync(file, 'utf8')).toBe(changed)
    } finally { unlink.mockRestore() }
  },
)

it('removes its own partial write when the file still contains the original prefix', async () => {
  const written = Buffer.from('prefix')
  fs.writeFileSync(target, written, { flag: 'wx' })
  await safeUnlink(target, fs.statSync(target, { bigint: true }), Buffer.from('prefix and more'))
  expect(fs.existsSync(target)).toBe(false)
})
