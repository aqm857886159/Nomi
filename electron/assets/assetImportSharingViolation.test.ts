import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { writeWorkspaceManifest } from '../workspace/workspaceManifest'

// 2026-09-24 Windows 巡检：项目文件夹在同步盘里 / 被杀毒扫描时，别的程序会在文件刚写出时把它打开，
// Windows 上此刻删文件、删目录、改名会 EBUSY/EPERM。旧代码把收尾清理写在 finally 里直接抛，
// 素材明明已经落进项目，用户却看到「本地素材复制失败」。这组测试钉的是整类：
// 共享冲突既不能把「已经落好」改写成失败，也不能让瞬时占用直接打断落盘。
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-import-sharing-')))
// sanitizeName 用真的：假替身不截断，落盘名的截断规则在这里就测不到（2026-09-26 `.bin` 扩展名）。
vi.mock('../projects/repository', async (importOriginal) => ({
  ...await importOriginal<typeof import('../projects/repository')>(),
  projectDirById: (id: string) => path.join(root, id),
}))
const { copyAssetFile, listProjectAssets, moveAssetFile } = await import('./projectAssetStore')
const { createUploadStagingDirSync, removeScratchAfterUseSync, reapAbandonedUploadStaging } = await import('./scratchCleanup')
type Asset = { id: string; data: { absolutePath: string } }
const bytes = Buffer.from('real media bytes for sharing violation')

function sharingViolation(code: 'EBUSY' | 'EPERM', target: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: resource busy or locked, '${target}'`), { code })
}

beforeEach(() => {
  fs.rmSync(root, { recursive: true, force: true }); fs.mkdirSync(root)
  const directory = path.join(root, 'one'); fs.mkdirSync(directory)
  writeWorkspaceManifest(directory, { id: 'one', name: 'one', version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 0,
    immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1, payload: {} })
})
afterEach(() => { vi.restoreAllMocks() })
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

describe('asset import under Windows sharing violations', () => {
  it('reports a native import as successful when the staging directory cannot be removed afterwards', async () => {
    const source = path.join(root, 'source.png'); fs.writeFileSync(source, bytes)
    const unlink = fs.unlinkSync.bind(fs)
    let failures = 0
    vi.spyOn(fs, 'unlinkSync').mockImplementation(target => {
      if (path.basename(String(target)) === 'content') {
        failures++
        throw sharingViolation('EBUSY', String(target))
      }
      return unlink(target)
    })

    const asset = await copyAssetFile('one', source, 'photo.png', 'image/png', { kind: 'upload' }, null) as Asset
    expect(fs.readFileSync(asset.data.absolutePath)).toEqual(bytes)
    expect(failures).toBeGreaterThan(0)
    expect(listProjectAssets({ projectId: 'one' }).items).toHaveLength(1)
  })

  it('retries a transient sharing violation while linking the staged copy into the project', async () => {
    const source = path.join(root, 'source.png'); fs.writeFileSync(source, bytes)
    const realLinkSync = fs.linkSync.bind(fs)
    let uploadFailures = 2
    const syncSpy = vi.spyOn(fs, 'linkSync').mockImplementation(((existing: fs.PathLike, target: fs.PathLike) => {
      if (uploadFailures > 0) { uploadFailures -= 1; throw sharingViolation('EPERM', String(existing)) }
      return realLinkSync(existing, target)
    }) as typeof fs.linkSync)

    const asset = await copyAssetFile('one', source, 'photo.png', 'image/png', { kind: 'upload' }, null) as Asset
    expect(uploadFailures).toBe(0)
    expect(fs.readFileSync(asset.data.absolutePath)).toEqual(bytes)
    syncSpy.mockRestore()

    const realLinkAsync = fs.promises.link.bind(fs.promises)
    let bucketFailures = 2
    vi.spyOn(fs.promises, 'link').mockImplementation((async (existing: fs.PathLike, target: fs.PathLike) => {
      if (bucketFailures > 0) { bucketFailures -= 1; throw sharingViolation('EBUSY', String(existing)) }
      return realLinkAsync(existing, target)
    }) as typeof fs.promises.link)

    const bucketAsset = await copyAssetFile('one', source, 'ref.png', 'image/png', { kind: 'reference' }, null) as Asset
    expect(bucketFailures).toBe(0)
    expect(fs.readFileSync(bucketAsset.data.absolutePath)).toEqual(bytes)
  })

  it('retries moving a freshly written file that antivirus briefly holds open', () => {
    const source = path.join(root, 'download.png'); fs.writeFileSync(source, bytes)
    const realRename = fs.renameSync.bind(fs)
    let failures = 2
    vi.spyOn(fs, 'renameSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (String(from) === source && failures > 0) { failures -= 1; throw sharingViolation('EPERM', String(from)) }
      return realRename(from, to)
    }) as typeof fs.renameSync)

    const asset = moveAssetFile('one', source, 'download.png', 'image/png', { kind: 'upload', sourceEvidence: { source: 'user' } }) as Asset
    expect(failures).toBe(0)
    expect(fs.readFileSync(asset.data.absolutePath)).toEqual(bytes)
    expect(fs.existsSync(source)).toBe(false)
  })

  it('reclaims a failed release but leaves unknown older directories intact', () => {
    const projectRoot = path.join(root, 'one')
    const unknown = fs.mkdtempSync(path.join(projectRoot, '.nomi-upload-'))
    fs.utimesSync(unknown, 1, 1)
    const released = createUploadStagingDirSync(projectRoot)
    fs.writeFileSync(path.join(released, 'content'), bytes)
    const fail = vi.spyOn(fs, 'unlinkSync').mockImplementation(() => { throw sharingViolation('EBUSY', released) })
    try {
      removeScratchAfterUseSync(released)
      expect(fs.existsSync(released)).toBe(true)
    } finally { fail.mockRestore() }
    reapAbandonedUploadStaging(projectRoot)
    expect(fs.existsSync(released)).toBe(false)
    expect(fs.existsSync(unknown)).toBe(true)
  })
})
