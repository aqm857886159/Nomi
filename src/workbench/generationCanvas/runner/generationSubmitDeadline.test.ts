import { describe, expect, it } from 'vitest'
import { VENDOR_SUBMIT_TIMEOUT_MS } from '../../../../electron/shared/vendorSubmitTimeout'
import { GENERATION_PHASE_DEADLINE } from './generationPhaseDeadline'

describe('提交中那一格的时限', () => {
  it('不比主进程先放弃：超时后带幂等键原样重发一次也装得下', () => {
    expect(GENERATION_PHASE_DEADLINE.requesting.maxMs).toBeGreaterThan(2 * VENDOR_SUBMIT_TIMEOUT_MS)
  })
})
