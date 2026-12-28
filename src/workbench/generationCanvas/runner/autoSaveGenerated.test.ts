import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AutoSaveOutcome } from '../../../../electron/shared/contracts/autoSave'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'
import { useToastStore } from '../../../ui/toast'
import { autoSaveGenerated } from './autoSaveGenerated'

const autoSave = vi.fn<(payload: { url: string; suggestedName?: string }) => Promise<AutoSaveOutcome>>()
const result = (type: GenerationNodeResult['type'], url: string): GenerationNodeResult => ({ id: url, type, url, createdAt: 1 })
const push = vi.fn()
const target = { projectId: 'A', immutableProjectUuid: 'a27ce240-ca59-408c-a561-8c70c3ece54d', projectGeneration: 1 }
const other = { projectId: 'B', immutableProjectUuid: '0f2364d2-d9fb-4e01-a03b-2bb889d2c8d8', projectGeneration: 1 }
vi.mock('../../project/projectCanvasReadSurface', () => ({
  isProjectBindingOpen: (binding: typeof target) => binding.projectId === 'B',
}))

beforeEach(() => {
  autoSave.mockReset()
  push.mockReset()
  vi.stubGlobal('window', { nomiDesktop: { assets: { autoSave } } })
  vi.spyOn(useToastStore.getState(), 'push').mockImplementation(push)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('一次交回几张就各存一份；文字、空地址不存', async () => {
  autoSave.mockResolvedValue({ ok: true, path: '/out/a.png' })
  autoSaveGenerated([result('image', 'nomi-local://1.png'), result('video', 'nomi-local://2.mp4'), result('text', 'x'), result('image', ' ')], '镜头 1', target)
  expect(autoSave.mock.calls.map(([payload]) => payload)).toEqual([
    { url: 'nomi-local://1.png', suggestedName: '镜头 1' },
    { url: 'nomi-local://2.mp4', suggestedName: '镜头 1' },
  ])
  await Promise.resolve()
  expect(push).not.toHaveBeenCalled()
})

it.each([
  ['folder-missing', 1],
  ['failed', 1],
  ['off', 0],
] as const)('没存上（%s）→ 说 %i 句', async (reason, said) => {
  autoSave.mockResolvedValue({ ok: false, reason })
  autoSaveGenerated([result('image', 'nomi-local://1.png')], '', target)
  expect(autoSave).toHaveBeenCalledOnce()
  await autoSave.mock.results[0]!.value
  expect(push).toHaveBeenCalledTimes(said)
  if (said) expect(push.mock.calls[0]![0]).toMatchObject({ id: expect.stringContaining(target.immutableProjectUuid), reason, type: 'error', onAction: expect.any(Function) })
})

it('另存接口中断也要提示；相同镜头名跨项目不合并，同一项目沿用同一条', async () => {
  autoSave.mockRejectedValueOnce(new Error('IPC closed')).mockResolvedValue({ ok: false, reason: 'failed' })
  autoSaveGenerated([result('image', 'a1'), result('video', 'a2')], '灯塔', target)
  autoSaveGenerated([result('image', 'b')], '灯塔', other)
  expect(autoSave).toHaveBeenCalledTimes(3)
  await Promise.allSettled(autoSave.mock.results.map(call => call.value))
  expect(push).toHaveBeenCalledTimes(3)
  const messages = push.mock.calls.map(([item]) => item)
  expect(messages.map(item => item.reason)).toEqual(['failed', 'failed', 'failed'])
  expect(messages.filter(item => item.id.includes(target.immutableProjectUuid))).toHaveLength(2)
  expect(new Set(messages.map(item => item.id)).size).toBe(2)
  expect(new Set(messages.map(item => item.message)).size).toBe(2)
  expect(messages.every(item => item.message.includes('灯塔'))).toBe(true)
})
