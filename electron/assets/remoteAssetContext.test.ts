import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { localAssetUrl } from './assetPaths'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({ root: '', fetch: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => mock.root, getAppPath: () => process.cwd() } }))
vi.mock('../hardenedFetch', () => ({ hardenedFetch: mock.fetch }))
vi.mock('./assetEvents', () => ({ broadcastAssetsUpdated: vi.fn(), broadcastAssetLocalizationStarted: vi.fn() }))
const roots: string[] = []
function temp() { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-remote-context-')); roots.push(root); return root }
afterEach(() => { vi.clearAllMocks(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })

it.each(['upload', 'generated'] as const)('rejects %s publication after identity changes during download', async kind => {
  mock.root = temp()
  const { createProject, projectDirById } = await import('../projects/repository')
  const { importRemoteAsset, listProjectAssets } = await import('./projectAssetStore')
  const project = createProject({ rootPath: temp(), name: 'remote', payload: {} })
  const root = projectDirById(project.id)!
  mock.fetch.mockImplementation(async () => {
    for (const name of fs.readdirSync(path.join(root, '.nomi')).filter(name => name.startsWith('project') && name.endsWith('.json'))) {
      const target = path.join(root, '.nomi', name)
      const record = JSON.parse(fs.readFileSync(target, 'utf8'))
      fs.writeFileSync(target, JSON.stringify({ ...record, projectGeneration: record.projectGeneration + 1 }))
    }
    return { bytes: Buffer.from('remote content'), contentType: 'application/octet-stream' }
  })
  const target = { projectId: project.id, url: 'https://example.com/file.bin' }
  await expect(kind === 'generated'
    ? importRemoteAsset({ ...target, kind, expectedKind: 'image', linkOf: 'new-result' })
    : importRemoteAsset({ ...target, kind, expectedKind: null }, { sourceEvidence: { source: 'user' } }))
    .rejects.toMatchObject({ code: 'project_binding_stale' })
  expect(listProjectAssets({ projectId: project.id }).items).toEqual([])
})

it('revokes interactive downloads without cancelling explicit background imports', async () => {
  mock.root = temp()
  const { createProject } = await import('../projects/repository')
  const { importRemoteAsset, listProjectAssets } = await import('./projectAssetStore')
  const project = createProject({ rootPath: temp(), name: 'remote', payload: {} })
  let current = true
  // 生成产物要过落盘关口（字节就是说好的那一类）：用一张真 PNG，不是认不出的字节。
  const png = fs.readFileSync(path.join(__dirname, '../providerAdapter/__fixtures__/certification-media/valid.png'))
  mock.fetch.mockImplementation(async () => {
    current = false
    return { bytes: png, contentType: 'application/octet-stream' }
  })
  const payload = { projectId: project.id, url: 'https://example.com/file.bin', kind: 'generated' as const, expectedKind: 'image' as const, linkOf: 'new-result' as const }
  await expect(importRemoteAsset(payload, { assertCurrent() {
    if (!current) throw Object.assign(new Error('project_binding_stale'), { code: 'project_binding_stale' })
  } })).rejects.toMatchObject({ code: 'project_binding_stale' })
  expect(listProjectAssets({ projectId: project.id }).items).toEqual([])
  await expect(importRemoteAsset(payload)).resolves.toMatchObject({ projectId: project.id })
  expect(listProjectAssets({ projectId: project.id }).items).toHaveLength(1)
})

function silentWav() {
  const bytes = Buffer.alloc(31 * 1024 * 1024)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(16000, 24)
  bytes.writeUInt32LE(32000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(bytes.length - 44, 40)
  return bytes
}

it('mention admission: checks a real project file before copying it and checks a stored reference before reuse', async () => {
  mock.root = temp()
  const { createProject, projectDirById } = await import('../projects/repository')
  const { importRemoteAsset, listProjectAssets } = await import('./projectAssetStore')
  const { broadcastAssetsUpdated } = await import('./assetEvents')
  const project = createProject({ rootPath: temp(), name: 'mentions', payload: {} })
  const root = projectDirById(project.id)!
  const source = path.join(root, 'long-take.wav')
  fs.writeFileSync(source, silentWav(), { flag: 'wx' })
  const digest = () => createHash('sha256').update(fs.readFileSync(source)).digest('hex')
  const original = digest()
  const request = { projectId: project.id, kind: 'upload', expectedKind: null, url: localAssetUrl(project.id, 'long-take.wav') }
  const assistant = { ...request, surface: 'agent-composer' }
  const options = { untrustedRendererIpc: true as const }
  const files = () => listProjectAssets({ projectId: project.id }).items
  const rejection = { rejection: { reason: 'over-hard-cap', fileBytes: fs.statSync(source).size } }
  const before = fs.readdirSync(root, { recursive: true }).sort()
  const result = await importRemoteAsset(assistant, options).catch((error: unknown) => error)
  expect.soft(files()).toHaveLength(0)
  expect.soft(broadcastAssetsUpdated).not.toHaveBeenCalled()
  expect.soft(fs.readdirSync(root, { recursive: true }).sort()).toEqual(before)
  expect.soft(digest()).toBe(original)
  expect(result).toMatchObject(rejection)

  // Ordinary project storage still accepts the same file. A stored original is not a size exemption.
  const stored = await importRemoteAsset(request, options) as { data: { url: string } }
  expect(files()).toHaveLength(1)
  await expect(importRemoteAsset({ ...assistant, url: stored.data.url }, options)).rejects.toMatchObject(rejection)
  expect(files()).toHaveLength(1)
  expect(digest()).toBe(original)
})

it('mention admission: checks the received bytes before publishing remote or inline references', async () => {
  mock.root = temp()
  const { createProject } = await import('../projects/repository')
  const { importRemoteAsset, listProjectAssets } = await import('./projectAssetStore')
  const project = createProject({ rootPath: temp(), name: 'remote-mentions', payload: {} })
  const request = { projectId: project.id, kind: 'upload', expectedKind: null, surface: 'agent-composer' }
  const options = { untrustedRendererIpc: true as const }
  mock.fetch.mockResolvedValueOnce({ bytes: silentWav(), contentType: 'audio/wav' })
  await expect(importRemoteAsset({ ...request, url: 'https://example.com/long.wav' }, options))
    .rejects.toMatchObject({ rejection: { reason: 'over-hard-cap' } })
  await expect(importRemoteAsset({ ...request, url: 'data:model/gltf-binary;base64,Z2xURg==' }, options))
    .rejects.toMatchObject({ rejection: { reason: 'unsupported-kind' } })
  expect(listProjectAssets({ projectId: project.id }).items).toEqual([])
})
