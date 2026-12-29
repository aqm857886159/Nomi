import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { publishStagedFile, STAGED_PUBLISH_COPY } from './publishStagedFile'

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
