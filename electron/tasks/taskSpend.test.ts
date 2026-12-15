import { beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetSpendGrantsForTests, mintSpendGrant } from '../spendGrant'
import { quoteSpendLine } from '../spendQuote'
import { requestRendererDecision } from '../capabilityCore/rendererBridge'
import { sumPricesByUnit } from '../shared/contracts/vendorPriceTotals'
import { consumeTaskSpend } from './taskSpend'

vi.mock('../spendQuote', () => ({ quoteSpendLine: vi.fn() }))
vi.mock('../capabilityCore/rendererBridge', () => ({ requestRendererDecision: vi.fn() }))

beforeEach(() => { __resetSpendGrantsForTests(); vi.clearAllMocks() })
const request = { kind: 'text_to_image' as const, prompt: '', extras: {} }
const priced = (credits: number) => ({ vendorKey: 'relay', modelKey: 'image', price: { kind: 'estimate' as const, unit: 'credits' as const, credits, origin: 'catalog' as const, source: 'catalog' } })
const quoteOf = (...lines: ReturnType<typeof priced>[]) => ({ lines, totals: sumPricesByUnit(lines) })
describe('shared paid vendor submission boundary', () => {
  it('rechecks the current catalog quote and stops a batch overrun when declined', async () => {
    const line = priced(1)
    const grantId = mintSpendGrant({ nodeIds: ['first', 'second'], quote: quoteOf(line, line) })
    vi.mocked(quoteSpendLine).mockReturnValueOnce(line).mockReturnValueOnce(priced(2))
    vi.mocked(requestRendererDecision).mockResolvedValue({ confirmed: false })
    await consumeTaskSpend({ vendorKey: 'relay', modelKey: 'image', request, grantId, nodeId: 'first' })
    expect(requestRendererDecision).not.toHaveBeenCalled()
    await expect(consumeTaskSpend({ vendorKey: 'relay', modelKey: 'image', request, grantId, nodeId: 'second' })).rejects.toThrow()
    // 没有第三个参数了：等真人按的请求不带墙钟期限（2026-09-11 拍板）。
    expect(requestRendererDecision).toHaveBeenCalledWith('spend.confirm', expect.objectContaining({ quote: priced(2) }))
  })
  it('serializes concurrent requests against the same confirmed amount', async () => {
    const line = priced(1)
    const grantId = mintSpendGrant({ nodeIds: ['first', 'second'], quote: quoteOf(line) })
    vi.mocked(quoteSpendLine).mockReturnValue(line)
    vi.mocked(requestRendererDecision).mockResolvedValue({ confirmed: false })
    const results = await Promise.allSettled(['first', 'second'].map(nodeId => consumeTaskSpend({ vendorKey: 'relay', modelKey: 'image', request, grantId, nodeId })))
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected'])
    expect(requestRendererDecision).toHaveBeenCalledOnce()
  })
  it('local ComfyUI: the price owner says "runs locally, known free" — no token check, no money prompt, even without a grant', async () => {
    const local = { kind: 'local' as const, origin: 'local' as const, unit: 'usd' as const, usd: 0 as const, source: 'local:comfyui-local-studio' }
    vi.mocked(quoteSpendLine).mockReturnValue({ vendorKey: 'comfyui-local-studio', modelKey: 'workflow', price: local })
    await consumeTaskSpend({ nodeId: 'local', vendorKey: 'comfyui-local-studio', modelKey: 'workflow', request })
    const grantId = mintSpendGrant({ nodeIds: ['local'] })
    await consumeTaskSpend({ grantId, nodeId: 'local', vendorKey: 'comfyui-local-studio', modelKey: 'workflow', request })
    expect(requestRendererDecision).not.toHaveBeenCalled()
    expect(quoteSpendLine).toHaveBeenCalledTimes(2)
  })
  it('a model the user priced at 0 is not "local": it still needs a grant (only the owner\'s local answer skips the check)', async () => {
    vi.mocked(quoteSpendLine).mockReturnValue(priced(0))
    await expect(consumeTaskSpend({ nodeId: 'n', vendorKey: 'relay', modelKey: 'image', request })).rejects.toThrow()
  })
})
