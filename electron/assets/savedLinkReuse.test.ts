// 「这条链接存成了哪个文件」只认磁盘上落盘时记的 originalUrl：关掉重开、来源节点删了、链接过期了都认得出。
// 刚生成出来的新结果不查旧记录：同一个地址换了内容（本机 ComfyUI 会重用文件名），要的是新的那份。
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { buildWorld } from '../../tests/world'
import { importRemoteAsset } from './projectAssetRemoteImport'

const mock = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('../hardenedFetch', async (importOriginal) => ({ ...await importOriginal<typeof import('../hardenedFetch')>(), hardenedFetch: mock.fetch }))

const url = 'https://cdn.test/view?filename=rain_00001.png'
const png = fs.readFileSync(path.join(__dirname, '../providerAdapter/__fixtures__/certification-media/valid.png'))
const newPng = Buffer.concat([png, Buffer.from('second take')])
const serve = (bytes: Buffer) => mock.fetch.mockImplementation(async () => ({ bytes, contentType: 'image/png' }))
const gone = () => mock.fetch.mockImplementation(async () => { throw new Error('HTTP 404') })

type Saved = { id: string; data: { url: string; absolutePath: string } }
const [projectId, otherProject] = ['film', 'other']
let leave: () => void
async function save(linkOf: 'new-result' | 'existing-reference', over: { projectId?: string; url?: string; expectedKind?: 'image' | 'video' } = {}): Promise<Saved> {
  return await importRemoteAsset({ projectId, url, kind: 'generated', expectedKind: 'image', ...over, linkOf }) as Saved
}
const bytesOf = (asset: Saved) => fs.readFileSync(asset.data.absolutePath)

beforeEach(() => {
  const world = buildWorld({ builtinSeeds: false, projects: [{ id: projectId, name: '成片' }, { id: otherProject, name: '另一个' }] })
  const restore = world.activate()
  leave = () => { restore(); world.cleanup() }
  serve(png)
})
afterEach(() => { vi.clearAllMocks(); leave() })

it('存过、链接已失效：用存过的那份，一次也不联网', async () => {
  const first = await save('existing-reference')
  mock.fetch.mockClear()
  gone()
  const again = await save('existing-reference')
  expect(mock.fetch).not.toHaveBeenCalled()
  expect(again).toMatchObject({ id: first.id, data: { url: first.data.url } })
})

it('存过的文件被删、链接还活着：重新下一份', async () => {
  const first = await save('existing-reference')
  fs.rmSync(first.data.absolutePath)
  mock.fetch.mockClear()
  const again = await save('existing-reference')
  expect(mock.fetch).toHaveBeenCalledTimes(1)
  expect(bytesOf(again).equals(png)).toBe(true)
})

it('同一个地址换了内容：新结果拿到新的那份，之后的引用也认最新的', async () => {
  const first = await save('new-result')
  fs.utimesSync(first.data.absolutePath, 1, 1)
  serve(newPng)
  const second = await save('new-result')
  expect(bytesOf(second).equals(newPng)).toBe(true)
  mock.fetch.mockClear()
  expect((await save('existing-reference')).data.url).toBe(second.data.url)
  expect(mock.fetch).not.toHaveBeenCalled()
})

it('同一份字节从两条链接各来一次：两条都记得，失效后都不联网', async () => {
  const other = 'https://mirror.test/rain.png'
  await save('existing-reference')
  await save('existing-reference', { url: other })
  mock.fetch.mockClear()
  gone()
  await save('existing-reference')
  await save('existing-reference', { url: other })
  expect(mock.fetch).not.toHaveBeenCalled()
})

it('没说清是哪种链接（渲染层载荷不可信）：当新结果，真下', async () => {
  await save('existing-reference')
  mock.fetch.mockClear()
  await importRemoteAsset({ projectId, url, kind: 'generated', expectedKind: 'image', linkOf: 'whatever' }, { untrustedRendererIpc: true })
  await importRemoteAsset({ projectId, url, kind: 'generated', expectedKind: 'image' }, { untrustedRendererIpc: true })
  expect(mock.fetch).toHaveBeenCalledTimes(2)
})

it('类型对不上、别的项目存的、用户自己传进来的同一条链接：都不拿来顶替', async () => {
  await importRemoteAsset({ projectId, url, kind: 'upload', expectedKind: null }, { sourceEvidence: { source: 'user' } })
  await save('existing-reference')
  expect(mock.fetch).toHaveBeenCalledTimes(2)
  await save('existing-reference', { projectId: otherProject })
  expect(mock.fetch).toHaveBeenCalledTimes(3)
  await expect(save('existing-reference', { expectedKind: 'video' })).rejects.toThrow()
  expect(mock.fetch).toHaveBeenCalledTimes(4)
})

it('打开项目时几十条链接一起问：素材目录最多扫两遍，每条都认得出', async () => {
  const urls = Array.from({ length: 40 }, (_, index) => `https://cdn.test/${index}.png`)
  for (const one of urls) await save('new-result', { url: one })
  mock.fetch.mockClear()
  gone()
  const scans = vi.spyOn(fs.promises, 'readdir')
  const found = await Promise.all(urls.map((one) => save('existing-reference', { url: one })))
  expect(new Set(found.map((asset) => asset.data.url)).size).toBe(urls.length)
  expect(mock.fetch).not.toHaveBeenCalled()
  expect(scans.mock.calls.length).toBeLessThanOrEqual(2)
  scans.mockRestore()
})

it('正在扫的时候又存下一条：之后来问的看得到它', async () => {
  const late = 'https://cdn.test/late.png'
  await save('new-result')
  const readFile = fs.promises.readFile
  let halfway!: () => void
  const scanning = new Promise<void>((resolve) => { halfway = resolve })
  let carryOn!: () => void
  const held = new Promise<void>((resolve) => { carryOn = resolve })
  const reads = vi.spyOn(fs.promises, 'readFile').mockImplementationOnce((async (...args: Parameters<typeof readFile>) => {
    halfway()
    await held
    return readFile(...args)
  }) as typeof readFile)
  const early = save('existing-reference')
  await scanning
  await save('new-result', { url: late })
  mock.fetch.mockClear()
  gone()
  const asked = save('existing-reference', { url: late })
  carryOn()
  await Promise.all([early, asked])
  expect(mock.fetch).not.toHaveBeenCalled()
  reads.mockRestore()
})
