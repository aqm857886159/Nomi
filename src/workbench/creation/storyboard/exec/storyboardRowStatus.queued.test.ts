// 排队只记在队列里，卡上的状态还是闲着的：分镜表要照样认得出这一镜在忙、并且说得出是「排队中」。
import { afterEach, describe, expect, it } from 'vitest'
import { useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { deriveNodeRowExec, deriveStoryboardBatch } from './storyboardRowStatus'

const card = (id: string, status: 'idle' | 'running' = 'idle') => ({ id, kind: 'image', title: id, status, meta: {} }) as unknown as GenerationCanvasNode
const batchOf = (nodes: GenerationCanvasNode[]) => deriveStoryboardBatch(nodes.map((node) => ({ shot: {} as never, exec: deriveNodeRowExec(node) })))

afterEach(() => useGenerationQueueStore.setState({ entries: [], batches: {} }))

describe('分镜表认得出排队中的镜头', () => {
  it('排队的不算「剩余」，和生成中分开数；轮到了就不再算排队，撤掉就回到能生成', () => {
    const batchId = useGenerationQueueStore.getState().enqueueBatch([['a']], 'p')
    const waiting = batchOf([card('a'), card('b', 'running'), card('c')])
    expect(waiting.runnable.map((row) => row.exec.node?.id)).toEqual(['c'])
    expect(waiting.excluded).toMatchObject({ queued: 1, generating: 1 })

    useGenerationQueueStore.getState().markRunning(batchId, 'a')
    expect(deriveNodeRowExec(card('a', 'running'))).not.toHaveProperty('queued')

    const again = useGenerationQueueStore.getState().enqueueBatch([['c']], 'p')
    useGenerationQueueStore.getState().cancelEntry(again, 'c')
    expect(deriveNodeRowExec(card('c')).status).toBe('ready')
  })
})
