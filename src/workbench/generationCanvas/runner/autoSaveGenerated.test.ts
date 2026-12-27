import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AutoSaveOutcome } from '../../../../electron/shared/contracts/autoSave'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'
import { useToastStore } from '../../../ui/toast'
import { autoSaveGenerated } from './autoSaveGenerated'

const autoSave = vi.fn<(payload: { url: string; suggestedName?: string }) => Promise<AutoSaveOutcome>>()
const result = (type: GenerationNodeResult['type'], url: string): GenerationNodeResult => ({ id: url, type, url, createdAt: 1 })
const push = vi.fn()

beforeEach(() => {
  autoSave.mockReset()
  push.mockReset()
  vi.stubGlobal('window', { nomiDesktop: { assets: { autoSave } } })
  vi.spyOn(useToastStore.getState(), 'push').mockImplementation(push)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('一次交回几张就各存一份；文字、空地址不存', async () => {
  autoSave.mockResolvedValue({ ok: true, path: '/out/a.png' })
  autoSaveGenerated([result('image', 'nomi-local://1.png'), result('video', 'nomi-local://2.mp4'), result('text', 'x'), result('image', ' ')], '镜头 1')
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
  autoSaveGenerated([result('image', 'nomi-local://1.png')], '')
  await vi.waitFor(() => expect(autoSave).toHaveBeenCalledOnce())
  await Promise.resolve()
  expect(push).toHaveBeenCalledTimes(said)
  if (said) expect(push.mock.calls[0]![0]).toMatchObject({ id: 'auto-save', reason, type: 'error', onAction: expect.any(Function) })
})
