import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import upgradeCache from '../../tests/fixtures/prompt-library-cache-before-retirement.json'
import { PROMPT_SOURCES } from './promptSources'
import type { LibraryPrompt } from '../shared/contracts/promptLibrary'
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), read: vi.fn(), write: vi.fn() }))
vi.mock('../hardenedFetch', () => ({ hardenedFetchText: mocks.fetch }))
vi.mock('../runtimePaths', () => ({ getSettingsRoot: () => '/tmp/nomi-prompt-test', readJson: mocks.read }))
vi.mock('../jsonFile', () => ({ writeJsonFileAtomic: mocks.write }))
import { getPromptLibrary, resetPromptLibraryCache } from './promptLibraryStore'
const old = { id: 'old', title: 'Cached', prompt: 'old remote prompt', sourceId: 'imgedify-gpt4o', mediaType: 'image', promptType: 'image', origin: 'public', source: 'Remote', sourceUrl: '', mediaUrl: '', tags: [] } satisfies LibraryPrompt
const cacheFile = path.join('/tmp/nomi-prompt-test', 'prompt-library-cache.json')
afterEach(() => { vi.restoreAllMocks() })
beforeEach(() => { vi.clearAllMocks(); mocks.read.mockReturnValue(null); resetPromptLibraryCache() })

// 远端 fetch 永不落定；库要是等它，这两条会在 vitest 的超时上红。内置包只等磁盘（技能目录自 2026-09-18 起是
// pi 的 async 加载器），所以不再拿「同一 tick 内落定」的 Promise.resolve 当哨兵——那量的是同步性，不是「不等网络」。
it('returns bundled expressions without waiting for an unresolved external request', async () => {
  mocks.fetch.mockReturnValue(new Promise(() => {}))
  const result = await getPromptLibrary()
  expect(result.filter(p => p.sourceId === 'builtin-expressions')).toHaveLength(25)
})

it('serves stale disk content immediately and makes refreshed content available on the next read', async () => {
  mocks.read.mockReturnValue({ at: 0, prompts: [old] })
  let finish!: (value: { text: string }) => void
  mocks.fetch.mockReturnValue(new Promise(resolve => { finish = resolve }))
  let persisted!: () => void
  const saved = new Promise<void>(resolve => { persisted = resolve })
  mocks.write.mockImplementation(() => persisted())
  const result = await getPromptLibrary()
  expect(result).toEqual(expect.arrayContaining([old]))
  finish({ text: '### Case 1: [Fresh](https://example.com)\n**Prompt:**\n`fresh remote prompt`' })
  await saved
  const refreshed = await getPromptLibrary()
  expect(refreshed.some(p => p.prompt === 'fresh remote prompt')).toBe(true)
  expect(refreshed.filter(p => p.sourceId === 'builtin-expressions')).toHaveLength(25)
  expect(mocks.fetch).toHaveBeenCalledTimes(PROMPT_SOURCES.reduce((count, source) => count + source.files.length, 0))
})

it('test network mode serves the bundled prompt fixture without starting a remote refresh', async () => {
  vi.stubEnv('NOMI_TEST_NETWORK_GUARD', '1')
  mocks.fetch.mockRejectedValue(new Error('remote prompt source must not be touched'))
  const result = await getPromptLibrary()
  expect(result.filter(p => p.sourceId === 'builtin-expressions')).toHaveLength(25)
  expect(mocks.fetch).not.toHaveBeenCalled()
})

it('prunes retired sources from a fresh disk cache before the first read and persists the survivors', async () => {
  const [retiredVideo, active, retiredOfficial] = upgradeCache.prompts
  vi.spyOn(Date, 'now').mockReturnValue(upgradeCache.at + 1000)
  mocks.read.mockReturnValue(upgradeCache)

  const result = await getPromptLibrary()
  const sourceIds = result.map(p => p.sourceId)
  expect(sourceIds).not.toContain(retiredVideo.sourceId)
  expect(sourceIds).not.toContain(retiredOfficial.sourceId)
  expect(result).toContainEqual(active)
  expect(result.filter(p => p.sourceId === 'builtin-expressions')).toHaveLength(25)
  expect(mocks.write).toHaveBeenCalledExactlyOnceWith(cacheFile, { at: upgradeCache.at, prompts: [active] })
  expect(mocks.fetch).not.toHaveBeenCalled()
})

it('uses the packaged seed offline when every disk row has retired and persists an empty cache', async () => {
  vi.stubEnv('NOMI_TEST_NETWORK_GUARD', '1')
  const [retiredVideo, , retiredOfficial] = upgradeCache.prompts
  mocks.read.mockReturnValue({ at: upgradeCache.at, prompts: [retiredVideo, retiredOfficial] })

  const result = await getPromptLibrary()
  expect(result.some(p => p.sourceId === 'evolink-gpt-image-2')).toBe(true)
  expect(result).not.toContainEqual(retiredVideo)
  expect(result).not.toContainEqual(retiredOfficial)
  expect(mocks.write).toHaveBeenCalledExactlyOnceWith(cacheFile, { at: upgradeCache.at, prompts: [] })
  expect(mocks.fetch).not.toHaveBeenCalled()
})
