// 发送前被拦下的镜头进不进整组重试：去别处能修好的（密钥、发布、脚本、接入）带上，卡上也给「重试」；
// 整组和任务中心「全部重试」带不带，只看原因表里「原样再发会怎样」：会改少了再发的（参考超上限）不带。
import { describe, expect, it } from 'vitest'
import { tagNomiError, type NomiErrorCode } from '../../../../electron/shared/nomiErrorCodes'
import { createGenerationNode } from '../model/graphOps'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { splitFailedRetries } from '../../taskCenter/retryFailedRows'
import { buildTaskCenterView } from '../../taskCenter/taskCenterEntries'
import { canBatchRetryNode, canRetryNode, groupGenerateRows } from './groupGenerate'
import { canRunGenerationNode } from '../runner/generationRunController'
import { planCanvasGenerationScope } from '../runner/generationScopeFacts'
import { offersPaidRerun } from '../../../../electron/shared/generationFailureCopy'
import { GENERATION } from '../../../../electron/shared/observability/errorTaxonomyDomains'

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

it('卡住的脚本要先改，单个和整组都不直接重试，普通脚本报错仍可重试', () => {
  const stopped = [failed('local', 'custom-script-stalled-local'), failed('answered', 'custom-script-stalled')]
  for (const node of stopped) {
    expect(canRetryNode(node)).toBe(false)
    expect(canBatchRetryNode(node)).toBe(false)
  }
  expect(retriedFromTaskCenter([...stopped, failed('fixed', 'custom-script-failed')])).toEqual(['fixed'])
})

describe('参考发不出：卡上不给重试，原样再发还停在本机，整组带得上', () => {
  it('reference-unsendable', () => {
    const nodes = [failed('a', 'reference-unsendable')]
    expect(canRetryNode(nodes[0])).toBe(false)
    expect(canBatchRetryNode(nodes[0])).toBe(true)
    expect(retriedFromTaskCenter(nodes)).toEqual(['a'])
  })
})

describe('参考超上限：原样再发会按截短后的参考真发出去，批量一处都不带', () => {
  it('卡上、整组重试、全部重试都不带', () => {
    const nodes = [failed('a', 'reference-limit-exceeded'), failed('b', 'api-key-missing')]
    expect(canRetryNode(nodes[0])).toBe(false)
    expect(canBatchRetryNode(nodes[0])).toBe(false)
    expect(retriedFromTaskCenter(nodes)).toEqual(['b'])
  })

  it('改好参考（断开连线）后有路可走：节点能点生成，整组生成的勾选卡里默认勾上', () => {
    const source = createGenerationNode({ id: 'ref', kind: 'image', title: 'ref' })
    const target = { ...failed('t', 'reference-limit-exceeded'), prompt: '远景' }
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [source, target], edges: [{ id: 'edge-1', source: 'ref', target: 't' }], groups: [], selectedNodeIds: [] })
    useGenerationCanvasStore.getState().disconnectEdge('edge-1')
    const after = useGenerationCanvasStore.getState()
    expect(after.edges).toHaveLength(0)
    const fixed = after.nodes.find((node) => node.id === 't')!
    expect(fixed.status).toBe('error')
    expect(canRunGenerationNode(fixed)).toBe(true)
    const rows = groupGenerateRows(planCanvasGenerationScope('group', ['t'], after))
    expect(rows.map((row) => ({ id: row.id, checked: row.checked, disabled: row.disabled }))).toEqual([{ id: 't', checked: true, disabled: false }])
  })
})

describe('「原样再发会怎样」和卡上给不给重试对得上', () => {
  it.each(Object.entries(GENERATION))('%s', (_kind, { actions }) => {
    if (offersPaidRerun(actions)) expect(['same-request', 'stops-here']).toContain(actions.unchangedResend)
    if (actions.unchangedResend === 'not-offered') expect(offersPaidRerun(actions)).toBe(false)
  })
})
