import { expect, it } from 'vitest'
import type { PriceCandidate } from './useNodePricePreview'
import { stillAsShown } from './shownQuote'

const seen: PriceCandidate = { rowId: 'shot-7', request: { vendorKey: 'apimart', request: { kind: 'image_edit', prompt: '', extras: {
  modelKey: 'gpt-image-2', modelLabel: 'GPT Image 2', modelVendor: 'apimart', archetype: { id: 'gpt-image-2', modeId: 'i2i' }, resolution: '1K',
  archetypeInput: { input_urls: ['nomi-local://asset/p/sill.png'] },
} } } }
const now = (extras: Record<string, unknown>, vendorKey = 'apimart'): PriceCandidate =>
  ({ rowId: 'shot-7', request: { vendorKey, request: { ...seen.request!.request, extras: { ...seen.request!.request.extras, ...extras } } } })

it('只有给人看的模型名不一样：还是他看过价的那一份，不再问', () => {
  expect(stillAsShown(seen, now({ modelLabel: 'gpt-image-2' }))).toBe(true)
  expect(stillAsShown(seen, now({ modelLabel: undefined }))).toBe(true)
})

it.each([
  ['模型号', now({ modelKey: 'gpt-image-2-pro' })],
  ['供应商', now({ modelVendor: 'kie' }, 'kie')],
  ['问价的那一家', now({}, 'kie')],
  ['方式', now({ archetype: { id: 'gpt-image-2', modeId: 't2i' } })],
  ['清晰度', now({ resolution: '4K' })],
  ['参考图', now({ archetypeInput: { input_urls: [] } })],
])('名字一样、%s变了：照样再问一次', (_what, changed) => {
  expect(changed.request!.request.extras!.modelLabel).toBe('GPT Image 2')
  expect(stillAsShown(seen, changed)).toBe(false)
})
