// 同一块盘能直接复用的原件不占新空间：盘再紧也导得进去；要真抄的（别的盘来的）照旧按磁盘说话。
import { afterEach, describe, expect, it, vi } from 'vitest'
import { importFilesToLibrary } from './importAudioToLibrary'
import type { ProjectExecutionContext } from '../project/projectCanvasReadSurface'

const bridge = vi.hoisted(() => ({ writeBytes: [] as (number | null)[] }))
vi.mock('../api/assetUploadApi', () => ({ importWorkbenchLocalAssetFile: vi.fn(async (_file: File, name: string) => ({ id: name })) }))

const clip = () => {
  const file = new File([], '客户素材.mp4', { type: 'video/mp4' })
  Object.defineProperty(file, 'size', { value: 1.5 * 1024 ** 3 })
  return file
}
const run = async (writeBytes: number) => {
  bridge.writeBytes = [writeBytes]
  vi.stubGlobal('window', { nomiDesktop: { assets: {
    storageCapacity: async () => ({ freeBytes: 1024 ** 3 }),
    importWriteBytes: async () => bridge.writeBytes,
  } } })
  const signal = new AbortController().signal
  const project = { binding: { projectId: `p-${writeBytes}` }, signal, assertCurrent() {} } as unknown as ProjectExecutionContext
  const confirmCopy = vi.fn(async () => true)
  const skipped: string[] = []
  const result = await importFilesToLibrary([clip()], project, { confirmCopy,
    onSettled: item => { if ('reason' in item) skipped.push(item.reason) } })
  return { count: result.uploadedCount, skipped, asked: confirmCopy.mock.calls.length }
}

afterEach(() => vi.unstubAllGlobals())

describe('剩 1 GB 时拖进一条 1.5 GB 的片子', () => {
  it('同一块盘能直接复用：导得进去，也不用问', async () => {
    expect(await run(0)).toEqual({ count: 1, skipped: [], asked: 0 })
  })
  it('从别的盘来要整份抄：照旧说放不下', async () => {
    expect(await run(3 * 1024 ** 3)).toEqual({ count: 0, skipped: ['no-disk-space'], asked: 0 })
  })
})
