import { beforeEach, describe, expect, it, vi } from 'vitest'
import { confirmGenerationSpend, useSpendConfirmStore } from './spendConfirm'
import type { PriceCandidate } from './useNodePricePreview'

const bridgeCalls = vi.hoisted(() => vi.fn())
vi.mock('../../../desktop/bridge', () => ({ getDesktopBridge: () => new Proxy({}, { get: (_target, key) => { bridgeCalls(String(key)); return undefined } }) }))

// 这两条走的是「会弹卡」的那条路（Agent 发起）。卡上印的是**预估**（用户 11-15 改口：可以印标明「预估」的约数），
// 问价由卡上的共用费用块按调用方交来的 `price` 去问（和发送键 / 批量条同一个入口）；`confirmGenerationSpend`
// 本身只把这份问价单原样交给卡，自己不向主进程要报价、不往卡上写金额（批准与记账在制作流程的 Run 里）。
// 卡上真印出来的样子在 itemizedConfirmPrice.test.tsx；用户自己点单个节点不弹卡的那条路在 spendConfirmPolicy.test.ts。
const price: PriceCandidate[] = [{ rowId: 'n1', request: { vendorKey: 'relay', request: {} as never } }]

describe('shared spend confirmation card', () => {
  beforeEach(() => { vi.restoreAllMocks(); bridgeCalls.mockReset() })
  it('hands the price candidates to the card and asks the desktop for nothing itself', async () => {
    const confirm = vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockResolvedValue(true)
    expect(await confirmGenerationSpend([{ meta: { modelVendor: 'relay', modelKey: 'image' } }], {
      project: undefined, title: 'Generate', message: 'One image', initiator: 'agent', price,
    })).toBe(true)
    expect(confirm.mock.calls[0][0].price).toBe(price)
    expect(confirm.mock.calls[0][0].details ?? []).toEqual([])
    expect(bridgeCalls).not.toHaveBeenCalled()
  })
  it('a declined card is a decline, with nothing printed either', async () => {
    const confirm = vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockResolvedValue(false)
    expect(await confirmGenerationSpend([{ meta: { modelVendor: 'relay', modelKey: 'unpriced' } }], {
      project: undefined, title: 'Generate', message: 'One image', initiator: 'agent', price: [],
    })).toBe(false)
    expect(confirm.mock.calls[0][0].details ?? []).toEqual([])
  })
})
