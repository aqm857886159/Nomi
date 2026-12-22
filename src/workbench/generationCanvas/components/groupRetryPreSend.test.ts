// 发送前被拦下的镜头进不进整组重试：去别处能修好的（密钥、发布、脚本、接入）带上，卡上也给「重试」；
// 要改节点自己参考的，卡上不给重试，整组和任务中心「全部重试」照样带上（改参考不清失败状态）。
import { describe, expect, it } from 'vitest'
import { tagNomiError, type NomiErrorCode } from '../../../../electron/shared/nomiErrorCodes'
import { createGenerationNode } from '../model/graphOps'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { splitFailedRetries } from '../../taskCenter/retryFailedRows'
import { buildTaskCenterView } from '../../taskCenter/taskCenterEntries'
import { canBatchRetryNode, canRetryNode } from './groupGenerate'

const failed = (id: string, code: NomiErrorCode) => ({
  ...createGenerationNode({ id, kind: 'image', title: id }),
  status: 'error' as const,
  error: tagNomiError(code, 'stopped before sending'),
})

/** 任务中心把这几个失败节点摆出来以后，「全部重试」会重新生成哪些。 */
function retriedFromTaskCenter(nodes: ReturnType<typeof failed>[]): string[] {
  const now = Date.now()
  const view = buildTaskCenterView({
    entries: nodes.map((node, index) => ({ id: `e-${node.id}`, batchId: 'b1', nodeId: node.id, waveIndex: 0, state: 'error', error: node.error, enqueuedAt: now - 50_000 + index, startedAt: now - 49_000, endedAt: now - 40_000 })),
    batches: { b1: { id: 'b1', projectId: 'p', createdAt: now - 60_000, total: nodes.length, cancelRequested: false, paused: false, consecutiveFailures: 1 } },
    nodes,
    fallbackTitle: 'x',
    projectId: 'p',
    now,
  })
  return splitFailedRetries(view.rows).regenerate.sort()
}

describe('去别处修好就能原样再发的', () => {
  const codes: NomiErrorCode[] = ['api-key-missing', 'model-not-published', 'model-disabled', 'request-header-invalid', 'connector-invalid', 'custom-script-failed']
  it.each(codes)('%s：卡上能重试，整组和全部重试都带上', (code) => {
    const nodes = [failed('a', code), failed('b', code)]
    expect(nodes.map(canRetryNode)).toEqual([true, true])
    expect(nodes.map(canBatchRetryNode)).toEqual([true, true])
    expect(retriedFromTaskCenter(nodes)).toEqual(['a', 'b'])
  })
})

describe('要改节点自己参考的', () => {
  it.each(['reference-limit-exceeded', 'reference-unsendable'] as const)('%s：卡上不给重试，改完整组带得上', (code) => {
    const nodes = [failed('a', code)]
    expect(canRetryNode(nodes[0])).toBe(false)
    expect(canBatchRetryNode(nodes[0])).toBe(true)
    expect(retriedFromTaskCenter(nodes)).toEqual(['a'])
  })

  it('改参考（断开连线）不清失败状态，所以要靠整组带上', () => {
    const source = createGenerationNode({ id: 'ref', kind: 'image', title: 'ref' })
    const target = failed('t', 'reference-limit-exceeded')
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [source, target], edges: [{ id: 'edge-1', source: 'ref', target: 't' }], groups: [], selectedNodeIds: [] })
    useGenerationCanvasStore.getState().disconnectEdge('edge-1')
    const after = useGenerationCanvasStore.getState()
    expect(after.edges).toHaveLength(0)
    expect(after.nodes.find((node) => node.id === 't')?.status).toBe('error')
    expect(canBatchRetryNode(after.nodes.find((node) => node.id === 't'))).toBe(true)
  })
})
