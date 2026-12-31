import { beforeEach, describe, expect, it } from 'vitest'

import { selectIsNodeQueued, useGenerationQueueStore } from './generationQueueStore'
import { settleWithdrawnShots } from './withdrawnShots'

// Agent 停了生成、主进程收回了排队那几镜的同意：画布与生成列表当场不再写「排队中」。
describe('settleWithdrawnShots', () => {
  beforeEach(() => useGenerationQueueStore.setState({ entries: [], batches: {} }))

  it('被收回的排队镜当场收掉；正在生成的那一镜、别的项目同号的行不动', () => {
    const store = useGenerationQueueStore.getState()
    const batchId = store.enqueueBatch([['n1', 'n2', 'n3']], 'p1')
    store.attachCanvasConsent(batchId, new Map([['n1', 'r1'], ['n2', 'r2'], ['n3', 'r3']]))
    const other = store.enqueueBatch([['n2']], 'p2')
    store.attachCanvasConsent(other, new Map([['n2', 'r2']]))
    store.markRunning(batchId, 'n1')

    settleWithdrawnShots({ projectId: 'p1', runRecordIds: ['r1', 'r2', 'r3'] })

    const state = useGenerationQueueStore.getState()
    const stateOf = (batch: string, node: string) => state.entries.find((entry) => entry.batchId === batch && entry.nodeId === node)?.state
    expect([stateOf(batchId, 'n1'), stateOf(batchId, 'n2'), stateOf(batchId, 'n3'), stateOf(other, 'n2')])
      .toEqual(['running', 'cancelled', 'cancelled', 'queued'])
    expect(selectIsNodeQueued(state, 'n3')).toBe(false)
  })
})
