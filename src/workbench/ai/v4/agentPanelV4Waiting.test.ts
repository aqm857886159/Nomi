import { describe, expect, it } from 'vitest'
import { waitingOnCreator } from './agentPanelV4Waiting'

describe('waitingOnCreator', () => {
  it('「改一块」那一问也是在等他', () => {
    expect(waitingOnCreator({ tool: null, spendCard: undefined, areaAsk: true })).toEqual({ waiting: true, count: 1 })
  })
  it('顶栏的件数和面板用同一份', () => {
    expect(waitingOnCreator({ tool: { pendingCount: 2 }, spendCard: {}, areaAsk: false })).toEqual({ waiting: true, count: 3 })
    expect(waitingOnCreator({ tool: undefined, spendCard: undefined, areaAsk: false })).toEqual({ waiting: false, count: 0 })
  })
})
