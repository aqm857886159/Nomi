import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { writeWorkspaceManifest } from '../workspace/workspaceManifest'
import { workspaceProjectBackupFile, workspaceProjectFile } from '../workspace/workspacePaths'
import { captureAssetWriteContext } from './assetWriteContext'
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-import-dedup-')))
// sanitizeName 用真的：假替身不截断，落盘名的截断规则在这里就测不到（2026-09-26 `.bin` 扩展名）。
vi.mock('../projects/repository', async (importOriginal) => ({
  ...await importOriginal<typeof import('../projects/repository')>(),
  projectDirById: (id: string) => path.join(root, id),
}))
const { writeAsset, writeGeneratedAsset, copyAssetFile, listProjectAssets } = await import('./projectAssetStore')
type Asset = { id: string; data: { absolutePath: string; url: string } }
const bytes = Buffer.from('same media bytes')
const write = async (project = 'one', content = bytes, name = 'sample.png', kind = 'upload') => await writeAsset(project, content, name, 'image/png', { kind }) as Asset
beforeEach(() => {
  fs.rmSync(root, { recursive: true, force: true }); fs.mkdirSync(root)
  for (const id of ['one', 'two']) {
    const directory = path.join(root, id); fs.mkdirSync(directory)
    writeWorkspaceManifest(directory, { id, name: id, version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 0,
      immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1, payload: {} })
  }
})
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))
describe('project upload content identity', () => {
  it('rolls back the new files in an image set that runs out of space during publication', async () => {
    const { importLocalImageSet } = await import('./localFileImport')
    const { binding } = await captureAssetWriteContext('one')
    const jpeg = fs.readFileSync(path.join(__dirname, '../providerAdapter/__fixtures__/certification-media/valid.jpg'))
    const sources = ['existing', 'first', 'second', 'last'].map(file => {
      const content = Buffer.concat([jpeg, Buffer.from(file)])
      const source = path.join(root, file + '.jpg')
      fs.writeFileSync(source, content)
      return { path: source, fileName: file + '.jpg', contentType: 'image/jpeg', sha256: createHash('sha256').update(content).digest('hex') }
    })
    const options = { assertCurrent: () => {}, signal: new AbortController().signal }
    const [original] = await importLocalImageSet(binding, sources.slice(0, 1), options)
    const assetListing = () => listProjectAssets({ projectId: 'one' }).items.map(asset => asset.id)
    const open = fs.openSync.bind(fs)
    const diskFull = vi.spyOn(fs, 'openSync').mockImplementation((file, ...args) => {
      if (path.basename(String(file)) === 'second.jpg.meta' && args[0] === 'wx') {
        expect(assetListing()).toEqual([original!.id])
        throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
      }
      return open(file, ...args)
    })
    try {
      await expect(importLocalImageSet(binding, sources, options)).rejects.toMatchObject({ code: 'ENOSPC' })
      expect(assetListing()).toEqual([original!.id])
      expect(fs.readdirSync(path.join(root, 'one')).some(file => file.startsWith('.nomi-upload-'))).toBe(false)
    } finally {
      diskFull.mockRestore()
    }
    const added = await importLocalImageSet(binding, sources, options)
    expect(added[0]?.id).toBe(original?.id)
    expect(assetListing()).toHaveLength(4)
    expect((await importLocalImageSet(binding, sources, options)).map(asset => asset.id)).toEqual(added.map(asset => asset.id))
    for (const file of sources) expect(createHash('sha256').update(fs.readFileSync(file.path)).digest('hex')).toBe(file.sha256)
  })

  it('keeps a selected WAV within the current project and leaves the source unchanged', async () => {
    const { importLocalFile } = await import('./localFileImport')
    const { binding } = await captureAssetWriteContext('one')
    const wav = fs.readFileSync(path.join(__dirname, '../providerAdapter/__fixtures__/certification-media/valid.wav'))
    const source = path.join(root, 'take.wav')
    fs.writeFileSync(source, wav)
    const importTake = () => importLocalFile({
      projectId: 'one', projectBinding: binding, kind: 'upload', fileName: 'take.wav',
      ownerNodeId: null, sourcePath: source, contentType: 'audio/wav',
    }, { allowSourcePath: true })

    const home = path.join(root, 'one')
    const shelf = path.join(home, 'assets', 'imported')
    const other = path.join(root, 'two', 'unrelated')
    fs.mkdirSync(shelf, { recursive: true })
    fs.mkdirSync(other)
    const location = path.join(shelf, 'sha256')
    fs.symlinkSync(other, location, process.platform === 'win32' ? 'junction' : 'dir')
    try {
      const result = await importTake().then(() => 'stored', (error: Error) => error.message)
      expect({
        result,
        entriesInOtherProject: fs.readdirSync(other).length,
        originalIntact: fs.readFileSync(source).equals(wav),
        staged: fs.readdirSync(home).some(name => name.startsWith('.nomi-upload-')),
      }).toEqual({
        result: 'Path must stay inside the selected workspace',
        entriesInOtherProject: 0,
        originalIntact: true,
        staged: false,
      })
    } finally { fs.unlinkSync(location) }

    const stored = await importTake() as Asset
    expect((await importTake() as Asset).id).toBe(stored.id)
    expect(fs.realpathSync(stored.data.absolutePath).startsWith(home + path.sep)).toBe(true)
    expect(fs.readFileSync(stored.data.absolutePath)).toEqual(wav)
    expect(fs.readFileSync(source)).toEqual(wav)
    expect(fs.readdirSync(other)).toEqual([])
  })

  it('does not descend into unrelated hash directories, but rechecks bytes in the matching directory', async () => {
    const first = await write()
    const reads = vi.spyOn(fs.promises, 'readdir')
    try {
      await write('one', Buffer.alloc(bytes.length, 65))
      expect(reads.mock.calls.map(([dir]) => String(dir))).not.toContain(path.dirname(first.data.absolutePath))
      fs.writeFileSync(first.data.absolutePath, Buffer.alloc(bytes.length, 66))
      expect((await write()).id).not.toBe(first.id)
      expect(fs.readFileSync(first.data.absolutePath)).toEqual(Buffer.alloc(bytes.length, 66))
    } finally { reads.mockRestore() }
  })
  it.each(['main', 'backup'])('rechecks %s for same-size, same-millisecond edits', async file => {
    const directory = path.join(root, 'one')
    const main = workspaceProjectFile(directory)
    const backup = workspaceProjectBackupFile(directory)
    fs.copyFileSync(main, backup)
    const target = file === 'main' ? main : backup
    const timestamp = new Date(1735689600000)
    fs.utimesSync(target, timestamp, timestamp)
    const context = await captureAssetWriteContext('one')
    const before = fs.statSync(target)
    const text = fs.readFileSync(target, 'utf8').replace('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222')
    fs.writeFileSync(target, text)
    fs.utimesSync(target, timestamp, timestamp)
    expect(fs.statSync(target)).toMatchObject({ size: before.size, mtimeMs: before.mtimeMs })
    expect(context.assertCurrent).toThrow('project_binding_stale')
  })
  it('refuses the replacement workspace even if it carries identical manifest bytes', async () => {
    const current = path.join(root, 'one')
    const previous = path.join(root, 'moved')
    const context = await captureAssetWriteContext('one')
    fs.renameSync(current, previous)
    fs.cpSync(previous, current, { recursive: true })
    expect(context.assertCurrent).toThrow('project_binding_stale')
    expect(fs.existsSync(path.join(current, 'assets/imported/sha256'))).toBe(false)
  })
  it('keeps legal long source names and preview-like names visible as complete imported originals', async () => {
    const media = path.join(__dirname, '../providerAdapter/__fixtures__/certification-media')
    const long = '片' + 'a'.repeat(84) + '🎥' + 'b'.repeat(160) + '.jpg'
    const expected: string[] = []
    for (const [name, fixture, type] of [
      [long, 'valid.jpg', 'image/jpeg'],
      ['剪'.repeat(83) + '.png', 'valid.png', 'image/png'],
      ['客户.preview.wav', 'valid.wav', 'audio/wav'],
    ] as const) {
      const source = path.join(root, name)
      const bytes = fs.readFileSync(path.join(media, fixture))
      fs.writeFileSync(source, bytes)
      const stored = await copyAssetFile('one', source, name, type, { kind: 'upload', originalName: name }, null) as Asset
      const target = stored.data.absolutePath
      expect(fs.readFileSync(source)).toEqual(bytes)
      expect(fs.readFileSync(target)).toEqual(bytes)
      expect(path.extname(target)).toBe(path.extname(name))
      expect(decodeURIComponent(stored.data.url).endsWith('/' + path.basename(target))).toBe(true)
      expect(JSON.parse(fs.readFileSync(target + '.meta', 'utf8'))).toMatchObject({ originalName: name })
      expected.push(stored.id)
    }
    expect(listProjectAssets({ projectId: 'one', kind: 'upload' }).items.map(asset => asset.id).sort()).toEqual(expected.sort())
  })

  it('reuses the same bytes across successive imports and different filenames', async () => {
    const first = await write()
    expect((await write('one', bytes, 'renamed.png')).id).toBe(first.id)
    expect(listProjectAssets({ projectId: 'one' }).items).toHaveLength(1)
  })
  it('converges concurrent native copies and bytes imports without losing content', async () => {
    const source = path.join(root, 'source.png'); fs.writeFileSync(source, bytes)
    const settled = await Promise.allSettled([
      write(),
      copyAssetFile('one', source, 'native.png', 'image/png', { kind: 'upload' }, null),
      copyAssetFile('one', source, 'native.png', 'image/png', { kind: 'upload' }, null),
    ])
    const failed = settled.find((item): item is PromiseRejectedResult => item.status === 'rejected')
    if (failed) throw failed.reason
    const [direct, ...copies] = settled.map(item => (item as PromiseFulfilledResult<Asset>).value)
    expect(copies.map(asset => asset.id)).toEqual([direct.id, direct.id])
    expect(fs.readFileSync(copies[0].data.absolutePath)).toEqual(bytes)
    expect(listProjectAssets({ projectId: 'one' }).items).toHaveLength(1)
  })
  it.each(['native', 'bytes', 'during-preview'] as const)('stopping after publication returns the committed receipt (%s)', async mode => {
    const { importLocalFile } = await import('./localFileImport')
    const events = await import('./assetEvents')
    const media = await import('../export/mediaProbe')
    const { binding, root: home } = await captureAssetWriteContext('one')
    const source = path.join(root, 'on-set.wav')
    const original = fs.readFileSync(path.join(__dirname, '../providerAdapter/__fixtures__/certification-media/valid.wav'))
    fs.writeFileSync(source, original)
    const stop = new AbortController()
    const broadcast = events.broadcastAssetsUpdated
    const announced = vi.spyOn(events, 'broadcastAssetsUpdated').mockImplementation(id => {
      broadcast(id)
      if (mode !== 'during-preview') stop.abort()
    })
    const probe = vi.spyOn(media, 'probeMediaMetadata').mockImplementation(async () => {
      if (mode === 'during-preview') stop.abort()
      return { kind: 'audio' as const, hasAudio: true, streamCount: 1, durationSeconds: 97 }
    })
    try {
      const receipt = await importLocalFile({
        projectId: 'one', projectBinding: binding, kind: 'upload', fileName: 'on-set.wav',
        ownerNodeId: null, contentType: 'audio/wav', surface: 'asset-library',
        ...(mode === 'native' ? { sourcePath: source } : { bytes: original }),
      }, { allowSourcePath: true, signal: stop.signal, requestProgress: { requestId: 'on-set', send: () => {} } })
      expect(stop.signal.aborted).toBe(true)
      expect(announced.mock.calls).toEqual([['one']])
      expect(probe).toHaveBeenCalledTimes(mode === 'bytes' ? 0 : 1)
      for (const [file] of probe.mock.calls) expect(file.startsWith(home + path.sep)).toBe(true)
      const items = listProjectAssets({ projectId: 'one' }).items
      expect(items).toHaveLength(1)
      const target = items[0]!.data.absolutePath
      expect(receipt).toMatchObject({ id: items[0]!.id, data: { absolutePath: target } })
      expect(fs.realpathSync(target).startsWith(home + path.sep)).toBe(true)
      expect(fs.readFileSync(target).equals(original)).toBe(true)
      expect(JSON.parse(fs.readFileSync(target + '.meta', 'utf8'))).not.toHaveProperty('durationSeconds')
      expect(fs.readFileSync(source).equals(original)).toBe(true)
      expect(fs.readdirSync(home).some(name => name.startsWith('.nomi-upload-'))).toBe(false)
      expect(listProjectAssets({ projectId: 'two' }).items).toEqual([])
    } finally {
      probe.mockRestore()
      announced.mockRestore()
    }
  })

  it.each(['upload', 'reference'] as const)('跨盘上传在拷贝中停下，不报收尾、不发布、原件可重试 (%s)', async kind => {
    const source = path.join(root, 'clip.wav')
    const original = Buffer.alloc(512 * 1024, 7)
    fs.writeFileSync(source, original)
    const controller = new AbortController()
    const context = await captureAssetWriteContext('one', undefined, undefined, controller.signal)
    const seen: number[] = []
    const copy = vi.spyOn(fs.promises, 'copyFile').mockRejectedValueOnce(Object.assign(new Error('cross-device'), { code: 'EXDEV' }))
    // mac 的克隆走系统 cp，拦不到；这里要验的是整份拷贝那条路。
    const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    try {
      await expect(copyAssetFile('one', source, 'clip.wav', 'audio/wav', { kind }, null, context, {
        onCopyProgress(copied, total) {
          seen.push(copied)
          if (copied > 0 && copied < total) controller.abort()
        },
      })).rejects.toMatchObject({ name: 'AbortError' })
      expect(copy).toHaveBeenCalledWith(source, expect.any(String), fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE_FORCE)
    } finally { copy.mockRestore(); platform.mockRestore() }
    expect(seen.some(n => n > 0)).toBe(true)
    expect(seen).not.toContain(original.length)
    expect(fs.readFileSync(source).equals(original)).toBe(true)
    expect(listProjectAssets({ projectId: 'one' }).items).toHaveLength(0)
    expect(fs.readdirSync(context.root).some(name => name.startsWith('.nomi-upload-'))).toBe(false)
    const retried = await copyAssetFile('one', source, 'clip.wav', 'audio/wav', { kind }, null) as Asset
    expect(fs.readFileSync(retried.data.absolutePath).equals(original)).toBe(true)
  })
  it('reuses concurrent native imports and preserved metadata across module reload', async () => {
    const source = path.join(root, 'audio.wav'); fs.writeFileSync(source, bytes)
    const copies = await Promise.all([1, 2].map(() => copyAssetFile('one', source, 'audio.wav', 'audio/wav', { kind: 'upload', title: 'original' }, null))) as Asset[]
    expect(copies[0].id).toBe(copies[1].id)
    vi.resetModules()
    const reloaded = await import('./projectAssetStore')
    const repeated = await reloaded.writeAsset('one', bytes, 'renamed.wav', 'audio/wav', { kind: 'upload', title: 'replacement' }) as Asset & { data: { title: string } }
    expect(repeated.id).toBe(copies[0].id)
    expect(repeated.data.title).toBe('original')
    expect(fs.readdirSync(path.join(root, 'one')).some(name => name.startsWith('.nomi-upload-'))).toBe(false)
  })
  it('stops an in-flight legacy content recheck without caching a cancelled read', async () => {
    const legacy = path.join(root, 'one/assets/imported/2026-09-09')
    fs.mkdirSync(legacy, { recursive: true })
    const prior = path.join(legacy, 'prior.wav')
    const source = path.join(root, 'picked.wav')
    const data = Buffer.alloc(512 * 1024, 7)
    const metadata = JSON.stringify({ kind: 'upload', title: 'prior take' })
    fs.writeFileSync(prior, data)
    fs.writeFileSync(`${prior}.meta`, metadata)
    fs.writeFileSync(source, data)
    const controller = new AbortController()
    const context = await captureAssetWriteContext('one', undefined, undefined, controller.signal)
    const examined: fs.ReadStream[] = []
    const read = fs.createReadStream
    const streams = vi.spyOn(fs, 'createReadStream').mockImplementation((file, options) => {
      const stream = read(file, options)
      if (String(file) === prior) {
        examined.push(stream)
        stream.once('open', () => controller.abort())
      }
      return stream
    })
    try {
      await expect(copyAssetFile('one', source, 'picked.wav', 'audio/wav', { kind: 'upload' }, null, context))
        .rejects.toMatchObject({ name: 'AbortError' })
    } finally { streams.mockRestore() }
    expect(examined).toHaveLength(1)
    expect(examined[0].bytesRead).toBeLessThan(data.length)
    expect(fs.readFileSync(`${prior}.meta`, 'utf8')).toBe(metadata)
    expect(fs.readFileSync(prior).equals(data)).toBe(true)
    expect(fs.readFileSync(source).equals(data)).toBe(true)
    expect(fs.readdirSync(context.root).some(name => name.startsWith('.nomi-upload-'))).toBe(false)
    expect(listProjectAssets({ projectId: 'one' }).items).toHaveLength(1)
  })
  it('reuses a legacy upload concurrently through bytes and native entry points', async () => {
    const legacyDir = path.join(root, 'one/assets/imported/2026-09-09')
    fs.mkdirSync(legacyDir, { recursive: true })
    const original = path.join(legacyDir, 'original.png')
    fs.writeFileSync(original, bytes)
    fs.writeFileSync(`${original}.meta`, JSON.stringify({ kind: 'upload', title: 'kept' }))
    const source = path.join(root, 'renamed.png'); fs.writeFileSync(source, bytes)
    const [direct, native] = await Promise.all([write(), copyAssetFile('one', source, 'renamed.png', 'image/png', { kind: 'upload' }, null)]) as Asset[]
    expect(direct.data.absolutePath).toBe(original)
    expect(native.id).toBe(direct.id)
    expect(JSON.parse(fs.readFileSync(`${original}.meta`, 'utf8')).contentHash).toMatch(/^[a-f0-9]{64}$/)
    expect(listProjectAssets({ projectId: 'one' }).items).toHaveLength(1)
  })
  it('invalidates legacy hash metadata when same-size file content changes', async () => {
    const legacyDir = path.join(root, 'one/assets/imported/2026-09-09')
    fs.mkdirSync(legacyDir, { recursive: true })
    const original = path.join(legacyDir, 'original.png')
    fs.writeFileSync(original, bytes)
    fs.writeFileSync(`${original}.meta`, JSON.stringify({ kind: 'upload' }))
    expect((await write()).data.absolutePath).toBe(original)
    fs.writeFileSync(original, Buffer.alloc(bytes.length, 65))
    fs.utimesSync(original, 1, 1)
    const reimport = await write()
    expect(reimport.data.absolutePath).not.toBe(original)
    expect(fs.readFileSync(reimport.data.absolutePath)).toEqual(bytes)
    expect(listProjectAssets({ projectId: 'one' }).items).toHaveLength(2)
  })
  it('keeps same-name different bytes and project ownership distinct', async () => {
    const first = await write()
    expect((await write('one', Buffer.from('different media bytes'))).id).not.toBe(first.id)
    expect((await write('two')).id).not.toBe(first.id)
    expect(listProjectAssets({ projectId: 'one' }).items).toHaveLength(2)
  })
  it.each(['null', '[]', '42', '"text"'])('ignores non-record legacy sidecar %s without blocking unrelated imports', async (json) => {
    const directory = path.join(root, 'one/assets/imported/2026-09-09')
    fs.mkdirSync(directory, { recursive: true })
    const original = path.join(directory, 'original.png')
    fs.writeFileSync(original, bytes)
    fs.writeFileSync(`${original}.meta`, json)
    const imported = await write()
    expect(fs.readFileSync(imported.data.absolutePath)).toEqual(bytes)
    expect(fs.readFileSync(`${original}.meta`, 'utf8')).toBe(json)
  })
  it('preserves externally changed content in a new hash directory and restores original content separately', async () => {
    const first = await write()
    expect((await write()).id).toBe(first.id)
    const changed = Buffer.alloc(bytes.length, 65)
    fs.writeFileSync(first.data.absolutePath, changed)
    const second = await write()
    expect(second.id).not.toBe(first.id)
    expect(fs.readFileSync(first.data.absolutePath)).toEqual(changed)
    expect(fs.readFileSync(second.data.absolutePath)).toEqual(bytes)
    expect((await write()).id).toBe(second.id)
  })
  it('preserves invalid new sidecars and creates a usable import without treating them as records', async () => {
    const first = await write()
    fs.writeFileSync(`${first.data.absolutePath}.meta`, 'null')
    const second = await write()
    expect(second.id).not.toBe(first.id)
    expect(fs.readFileSync(`${first.data.absolutePath}.meta`, 'utf8')).toBe('null')
    expect(fs.readFileSync(second.data.absolutePath)).toEqual(bytes)
  })
  // 生成产物走「异步校验 → 同步原子发布」两步（generatedAssetStaging）；上传去重只管上传类，生成产物各自独立。
  it('does not deduplicate independent generated outputs', async () => {
    const jpeg = fs.readFileSync(path.join(__dirname, '../providerAdapter/__fixtures__/certification-media/valid.jpg'))
    const first = await writeGeneratedAsset('one', jpeg, 'result.jpg', 'image/jpeg', { kind: 'generated' }, 'image') as Asset
    const second = await writeGeneratedAsset('one', jpeg, 'result.jpg', 'image/jpeg', { kind: 'generated' }, 'image') as Asset
    expect(second.id).not.toBe(first.id)
  })
  it('preserves independent non-upload captures', async () => {
    expect((await write('one', bytes, 'capture.png', 'browser-capture')).id).not.toBe((await write('one', bytes, 'capture.png', 'browser-capture')).id)
  })
})
