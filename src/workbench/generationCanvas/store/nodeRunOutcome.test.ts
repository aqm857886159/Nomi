import { describe, expect, it, vi } from 'vitest'
import { spentOf } from '../../../../electron/shared/contracts/vendorCharge'
import { receiptLine } from '../../ai/pointer/generationReceiptFacts'
import { encodeStructuredErrorMessage } from '../../../../electron/shared/vendorFailure'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { generationNodeRunRecordSchema } from '../model/generationCanvasSchema'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { onAfterCanvasGesture } from '../events/canvasEventEmitter'
import { readNodeMediaAspectRatio, resolveNodeVisualSize } from '../nodes/nodeSizing'
import { nodeRunOutcomePatch, projectNodeDisplay } from './nodeRunOutcome'
import { normalizeNodeResultVersionNumbers, removeNodeResult, setNodeMainResultPatch } from '../model/nodeResultLifecycle'

const imageResult: GenerationNodeResult = {
  id: 'result-1',
  type: 'image',
  url: 'nomi-local://asset/project/image.png',
  thumbnailUrl: 'nomi-local://asset/project/image.preview.jpg',
  createdAt: Date.now(),
}

function node(): GenerationCanvasNode {
  return {
    id: 'node-1',
    kind: 'image',
    title: 'image',
    prompt: '',
    position: { x: 0, y: 0 },
    size: { width: 340, height: 340 },
    meta: {},
    result: undefined,
    history: [],
    status: 'idle',
  } as GenerationCanvasNode
}

describe('nodeRunOutcomePatch intrinsic media dimensions', () => {
  it('writes original landing dimensions even when the node renders a thumbnail', () => {
    const patch = nodeRunOutcomePatch(node(), {
      kind: 'result',
      result: imageResult,
      mediaDimensions: { width: 1600, height: 900 },
    })

    const landed = { ...node(), ...patch, meta: patch.meta ?? {} } as GenerationCanvasNode
    expect(readNodeMediaAspectRatio(landed)).toBeCloseTo(16 / 9)
    expect(resolveNodeVisualSize(landed).height).toBeCloseTo(resolveNodeVisualSize(landed).width / (16 / 9))
    expect(landed.meta).toMatchObject({ imageWidth: 1600, imageHeight: 900, imageAspectRatio: 16 / 9 })
  })

  it('deduplicates asset-only results through the shared identity owner and keeps monotonic numbers', () => {
    const first = { ...imageResult, id: '', url: undefined, thumbnailUrl: undefined, assetId: 'asset-1', assetRefId: undefined }
    const second = { ...first, createdAt: Date.now() + 1 }
    const withHistory = { ...node(), result: first, history: [first], status: 'success' as const }
    const patch = nodeRunOutcomePatch(withHistory, { kind: 'result', result: second })
    expect(patch.history).toHaveLength(1)
    expect(patch.history?.[0].versionNo).toBe(1)
  })

  it('真扣费记下了，同一版后来只带着点头时的价再投一次，写不回去；先记了价、后来才有真扣费的，换成真扣费', () => {
    const agreed = { provenance: { timestamp: 1, provider: 'apimart', cost: { amount: 0.3, currency: 'usd', unit: 'estimate' as const } } }
    const land = (current: GenerationCanvasNode, extra: Partial<GenerationNodeResult>) =>
      ({ ...current, ...nodeRunOutcomePatch(current, { kind: 'result', result: { ...imageResult, ...extra } }) }) as GenerationCanvasNode
    const paid = (landed: GenerationCanvasNode) => [landed.result, ...landed.history!].map((take) => spentOf('apimart', take!))
    const charged = land(node(), { settledUsd: 0.21 })
    for (const landed of [land(charged, agreed), land(land(node(), agreed), { settledUsd: 0.21 })]) {
      expect(paid(landed)).toMatchObject([{ actual: true, price: { usd: 0.21 } }, { actual: true, price: { usd: 0.21 } }])
    }
  })

  it('keeps version numbers monotonic across deletion', () => {
    const make = (id: string): GenerationNodeResult => ({ id, type: 'image', url: `nomi-local://asset/${id}.png`, createdAt: Number(id.slice(1)) })
    let current = node()
    for (const id of ['r1', 'r2', 'r3']) current = { ...current, ...nodeRunOutcomePatch(current, { kind: 'result', result: make(id) }) }
    expect(current.history?.map((entry) => entry.versionNo)).toEqual([3, 2, 1])
    const afterDelete = removeNodeResult(current, 'r2')
    expect(afterDelete?.history?.map((entry) => entry.versionNo)).toEqual([3, 1])
    const afterRegenerate = { ...current, ...afterDelete }
    const next = nodeRunOutcomePatch(afterRegenerate, { kind: 'result', result: make('r4') })
    expect(next.history?.map((entry) => entry.versionNo)).toEqual([4, 3, 1])
  })

  it('continues the durable sequence after backfilling a legacy project', () => {
    const older = { id: 'older', type: 'image' as const, url: 'older.png', createdAt: 1 }
    const newest = { id: 'newest', type: 'image' as const, url: 'newest.png', createdAt: 2 }
    const legacy = normalizeNodeResultVersionNumbers({ ...node(), result: older, history: [newest, older] })
    const patch = nodeRunOutcomePatch({ ...node(), ...legacy, status: 'success' }, {
      kind: 'result',
      result: { id: 'next', type: 'image', url: 'next.png', createdAt: 3 },
    })

    // 主图指向旧版也不打乱持久顺序（旧实现把主图挪到最前：next 3 / older 1 / newest 2）。
    expect(patch.history?.map((entry) => [entry.id, entry.versionNo])).toEqual([
      ['next', 3],
      ['newest', 2],
      ['older', 1],
    ])
  })
})

describe('nodeRunOutcomePatch keeps the reason a node landed recoverable (#1213)', () => {
  const RETRIEVAL_FAILURE = 'Provider request failed (HTTP 503) at relay GET https://relay.example/api/v3/contents/generations/tasks/cgt-1: no available channel'

  it('stores the last retrieval failure on the node and on the in-flight run record', () => {
    const running = { ...node(), status: 'running', runs: [{ id: 'run-1', status: 'running', taskId: 'cgt-1', startedAt: 1, updatedAt: 1 }] } as GenerationCanvasNode
    const patch = nodeRunOutcomePatch(running, { kind: 'status', status: 'recoverable', error: RETRIEVAL_FAILURE })
    expect(patch.status).toBe('recoverable')
    expect(patch.error).toBe(RETRIEVAL_FAILURE)
    expect(patch.runs?.[0]).toMatchObject({ status: 'recoverable', error: RETRIEVAL_FAILURE })
  })

  const savedReply = encodeStructuredErrorMessage({ httpStatus: 503, upstreamMsg: 'No available channel', category: 'server' }, RETRIEVAL_FAILURE)
  const localRefusal = 'capability core is starting'
  const timeout = 'NOMI_ERR::retrieval-timeout:: Timed out waiting for retrieval'
  const newerReply = encodeStructuredErrorMessage({ httpStatus: 404, upstreamMsg: 'Task expired' }, 'HTTP 404')

  it.each([
    [savedReply, localRefusal, savedReply],
    [savedReply, timeout, savedReply],
    [savedReply, newerReply, newerReply],
    [undefined, localRefusal, localRefusal],
    [undefined, timeout, timeout],
    ['timed out', timeout, timeout],
    ['fetch failed', timeout, timeout],
  ])('settles a recovery poll on its own run using the latest upstream reply (case %#)', (saved, incoming, expected) => {
    const run = { id: 'r', status: 'recoverable' as const, error: saved, taskId: 'paid-1', startedAt: 1, updatedAt: 1 }
    const reopened = { ...node(), status: 'recoverable' as const, error: saved, runs: [run] }
    const polling = { ...reopened, ...nodeRunOutcomePatch(reopened, { kind: 'status', runId: run.id, status: 'running', transient: true }) }
    const patch = nodeRunOutcomePatch(polling, { kind: 'status', runId: run.id, status: 'recoverable', error: incoming })
    expect(patch.error).toBe(expected)
    expect(patch.runs?.[0]?.error).toBe(expected)
  })

  it('does not copy the displayed run’s upstream reply to a different run', () => {
    const runs = ['newest', 'older'].map((id, index) => ({
      id, status: 'recoverable' as const, error: index ? undefined : savedReply, startedAt: 2 - index, updatedAt: 2,
    }))
    const current = { ...node(), status: 'recoverable' as const, error: savedReply, runs }
    const patch = nodeRunOutcomePatch(current, { kind: 'status', runId: 'older', status: 'recoverable', error: localRefusal })
    expect(patch.error).toBe(savedReply)
    expect(patch.runs?.[1]?.error).toBe(localRefusal)
  })

  it('retains a legacy node-only reply through transient progress without a run record', () => {
    let current: GenerationCanvasNode = { ...node(), status: 'recoverable', error: savedReply }
    current = { ...current, ...nodeRunOutcomePatch(current, { kind: 'status', status: 'running', transient: true }) }
    current = { ...current, ...nodeRunOutcomePatch(current, { kind: 'progress', transient: true, progress: { taskId: 'paid-1', heartbeat: { phase: 'still-generating' } } }) }
    expect(nodeRunOutcomePatch(current, { kind: 'status', status: 'recoverable', error: timeout }).error).toBe(savedReply)
  })

  it('a plain wait-timeout with no reason stays reasonless (no invented fallback sentence)', () => {
    const patch = nodeRunOutcomePatch({ ...node(), status: 'running' } as GenerationCanvasNode, { kind: 'status', status: 'recoverable' })
    expect(patch.error).toBeUndefined()
  })
})

it('archives a cancelled attempt’s late image without replacing a newer recoverable order', () => {
  const latest = { id: 'new', taskId: 'paid-new', status: 'recoverable' as const, error: 'retrieve me', startedAt: 2, updatedAt: 3 }
  const old = { id: 'old', status: 'cancelled' as const, startedAt: 1, updatedAt: 2 }
  const current = { ...node(), status: latest.status, error: latest.error, runs: [latest, old] }
  const patch = nodeRunOutcomePatch(current, { kind: 'result', runId: old.id, result: imageResult })
  expect(patch.history?.[0].id).toBe(imageResult.id)
  expect(patch.runs?.[0]).toEqual(latest)
  expect(patch.status).toBe('recoverable')
  expect(patch.error).toBe(latest.error)
  expect(patch.result).toBeUndefined()
  const next = nodeRunOutcomePatch({ ...current, ...patch }, {
    kind: 'result', runId: old.id, result: { ...imageResult, id: 'second', url: 'second.png' },
  })
  expect(next.history).toHaveLength(2)
  expect(next.status).toBe('recoverable')
  expect(next.result).toBeUndefined()
})

it.each([
  ['submission-unknown', { id: 'new', status: 'error' as const, error: 'NOMI_ERR::submission-unknown::Previous submission result was not received', startedAt: 2, updatedAt: 3 }],
  ['custom-script-stalled', { id: 'new', status: 'error' as const, error: 'NOMI_ERR::custom-script-stalled::Stopped after the reply', startedAt: 2, updatedAt: 3 }],
  ['ordinary error', { id: 'new', status: 'error' as const, error: 'upstream 500', startedAt: 2, updatedAt: 3 }],
  ['running', { id: 'new', status: 'running' as const, startedAt: 2, updatedAt: 3 }],
  ['queued', { id: 'new', status: 'queued' as const, startedAt: 2, updatedAt: 3 }],
])('archives a cancelled attempt’s late image without masking a newer %s run', (_label, latest) => {
  const old = { id: 'old', status: 'cancelled' as const, startedAt: 1, updatedAt: 2 }
  const current = { ...node(), status: latest.status, error: 'error' in latest ? latest.error : undefined, runs: [latest, old] }
  const patch = nodeRunOutcomePatch(current, { kind: 'result', runId: old.id, result: imageResult })
  expect(patch.history?.[0].id).toBe(imageResult.id)
  expect(patch.runs?.[0]).toEqual(latest)
  expect(patch.status).toBe(latest.status)
  expect(patch.result).toBeUndefined()
  if ('error' in latest) expect(patch.error).toBe(latest.error)
  const second = nodeRunOutcomePatch({ ...current, ...patch }, {
    kind: 'result', runId: old.id, result: { ...imageResult, id: 'second', url: 'second.png' },
  })
  expect(second.history).toHaveLength(2)
  expect(second.status).toBe(latest.status)
  expect(second.result).toBeUndefined()
})

it('preserves prior result and optimistic pre-admission queued state when a cancelled old run arrives late', () => {
  const prior: GenerationNodeResult = { id: 'prior', type: 'image', url: 'nomi-local://asset/project/prior.png', createdAt: 1, versionNo: 1 }
  const late: GenerationNodeResult = { id: 'late', type: 'image', url: 'nomi-local://asset/project/late.png', createdAt: 4 }
  const old = { id: 'old', status: 'cancelled' as const, startedAt: 1, updatedAt: 2 }
  const queuedProgress = { runId: 'new', phase: 'queued' as const, updatedAt: 3 }
  const current: GenerationCanvasNode = {
    ...node(),
    status: 'queued',
    progress: queuedProgress,
    result: prior,
    history: [prior],
    resultVersionMax: 1,
    runs: [old],
  }
  const patch = nodeRunOutcomePatch(current, { kind: 'result', runId: old.id, result: late })
  const merged = { ...current, ...patch }
  expect(patch.result).toBeUndefined()
  expect(merged.result).toEqual(prior)
  expect(merged.status).toBe('queued')
  expect(merged.progress?.runId).toBe('new')
  expect(merged.history?.map((entry) => entry.id)).toEqual(['late', 'prior'])

  const secondPatch = nodeRunOutcomePatch(merged, {
    kind: 'result',
    runId: old.id,
    result: { id: 'late-2', type: 'image', url: 'nomi-local://asset/project/late-2.png', createdAt: 5 },
  })
  const afterSecond = { ...merged, ...secondPatch }
  expect(secondPatch.result).toBeUndefined()
  expect(afterSecond.result).toEqual(prior)
  expect(afterSecond.status).toBe('queued')
  expect(afterSecond.progress?.runId).toBe('new')
  expect(afterSecond.history?.map((entry) => entry.id)).toEqual(['late-2', 'late', 'prior'])
})

it.each([
  'NOMI_ERR::submission-unknown::Previous submission result was not received',
  'NOMI_ERR::custom-script-stalled::Stopped after the reply',
])('does not let an older running run mask a newer %s error', (error) => {
  const latest = { id: 'new', status: 'error' as const, error, startedAt: 2, updatedAt: 3 }
  const old = { id: 'old', status: 'running' as const, startedAt: 1, updatedAt: 2 }
  const current = { ...node(), status: 'error' as const, error, runs: [latest, old] }
  const patch = nodeRunOutcomePatch(current, { kind: 'result', runId: old.id, result: imageResult })
  expect(patch.history?.[0].id).toBe(imageResult.id)
  expect(patch.status).toBe('error')
  expect(patch.error).toBe(error)
  expect(patch.result).toBeUndefined()
})

it('keeps main frame dimensions when a superseded image arrives for history', () => {
  const current = { ...node(), result: imageResult, meta: { imageWidth: 100, imageHeight: 100 },
    runs: [{ id: 'new', status: 'success' as const }, { id: 'old', status: 'running' as const }].map(run => ({ ...run, startedAt: 1, updatedAt: 2 })) }
  const patch = nodeRunOutcomePatch(current, { kind: 'result', runId: 'old',
    result: { ...imageResult, id: 'old-image' }, mediaDimensions: { width: 90, height: 160 } })
  expect(patch.history?.[0].id).toBe('old-image')
  expect({ ...current, ...patch }).toMatchObject({ result: imageResult, meta: current.meta })
})

describe('出高清没成：节点照成功画（样片还在），别的失败照旧', () => {
  const at = 1_800_000_000_000
  const sample = { id: 's1', type: 'video', url: 'nomi-local://asset/p/s1.mp4', createdAt: at } as GenerationNodeResult
  const failedFinal = { id: 'r2', status: 'error' as const, error: 'HTTP 500', startedAt: at, updatedAt: at, attempt: { vendorKey: 'apimart', modelKey: 'm', draftTaskId: 'draft-1' } }
  const failedPlain = { id: 'r3', status: 'error' as const, error: 'HTTP 500', startedAt: at, updatedAt: at, attempt: { vendorKey: 'apimart', modelKey: 'm' } }
  it('最新一次是出高清且没成、手上有样片 → success、不挂错误（范围重试 / 分镜行 / 失败卡都不会按普通生成重发）', () => {
    expect(projectNodeDisplay({ status: 'error', result: sample }, [failedFinal])).toEqual({ status: 'success', error: undefined, progress: undefined })
  })
  it('已有成品时普通重生成失败 → 保留 error（不向收据/任务中心谎报成功）、保留原图与 error 供卡下方提示条展示与关闭', () => {
    expect(projectNodeDisplay({ status: 'error', result: sample }, [failedPlain])).toEqual({
      status: 'error',
      error: 'HTTP 500',
      progress: undefined,
    })

    // statusPatch（带 runId 与不带 runId）同样保留 error + 原图，并可经 dismissNodeError 恢复 success。
    const withGoodImage: GenerationCanvasNode = {
      ...node(),
      status: 'running',
      result: imageResult,
      runs: [{ id: 'regen-1', status: 'running', startedAt: 2, updatedAt: 2 }],
    }
    const patchWithRun = nodeRunOutcomePatch(withGoodImage, { kind: 'status', runId: 'regen-1', status: 'error', error: 'No model connected' })
    expect(patchWithRun.status).toBe('error')
    expect(patchWithRun.error).toBe('No model connected')
    const failedNode = { ...withGoodImage, ...patchWithRun }
    // 下游收据（receiptLine）必须如实报失败，不能因为保留了原图就向助手谎报「已生成」。
    expect(receiptLine([failedNode])).toEqual({ unit: 'image', phase: 'failed', total: 1, completed: 0, failed: 1 })

    const patchDirect = nodeRunOutcomePatch({ ...node(), status: 'success', result: imageResult }, { kind: 'status', status: 'error', error: 'No model connected' })
    expect(patchDirect.status).toBe('error')
    expect(patchDirect.error).toBe('No model connected')

    const store = useGenerationCanvasStore.getState()
    store.restoreSnapshot({ nodes: [failedNode], edges: [], groups: [], selectedNodeIds: [] })
    store.dismissNodeError('node-1')
    const afterDismiss = useGenerationCanvasStore.getState().nodes[0]!
    expect(afterDismiss.status).toBe('success')
    expect(afterDismiss.result?.url).toBe(imageResult.url)
    expect(afterDismiss.error).toBeUndefined()
    expect(receiptLine([afterDismiss])).toEqual({ unit: 'image', phase: 'generated', total: 1, completed: 1, failed: 0 })
  })
  it('反例：没有成品时的失败（含无样片的出高清老记录）照旧是 error', () => {
    expect(projectNodeDisplay({ status: 'error' }, [failedPlain]).status).toBe('error')
    expect(projectNodeDisplay({ status: 'error' }, [failedFinal]).status).toBe('error')
  })
})

describe('同一 runId 的终态结果只落一次', () => {
  const sample = { ...imageResult, id: 'sample', type: 'video' as const, url: 'sample.mp4' }
  const hd = { ...sample, id: 'hd', url: 'hd.mp4' }
  const start = (current: GenerationCanvasNode, id: string): GenerationCanvasNode => ({
    ...current, ...nodeRunOutcomePatch(current, { kind: 'run-started', run: {
      id, status: 'running', startedAt: (current.runs?.length ?? 0) + 1, updatedAt: 1,
    } }),
  })
  const patch = (current: GenerationCanvasNode, runId: string, result: GenerationNodeResult) =>
    nodeRunOutcomePatch(current, { kind: 'result', runId, result })
  const land = (current: GenerationCanvasNode, runId: string, result: GenerationNodeResult): GenerationCanvasNode =>
    ({ ...current, ...patch(current, runId, result) })

  it('切回第 1 版后，同一 runId 迟到的高清投递不把主图顶回第 2 版', () => {
    const draft = land(start(node(), 'draft-run'), 'draft-run', sample)
    const final = land(start(draft, 'hd-run'), 'hd-run', hd)
    expect(final.result).toMatchObject({ id: hd.id, versionNo: 2 })
    const selected = { ...final, ...setNodeMainResultPatch(final, sample.id) }
    expect(selected.result?.id).toBe(sample.id)
    expect(patch(selected, 'hd-run', hd)).toEqual({})
  })

  it('删掉某次运行唯一的版本后，迟到投递不插回，新运行仍能插入', () => {
    const final = land(start(node(), 'hd-run'), 'hd-run', hd)
    const deleted = { ...final, ...removeNodeResult(final, hd.id) }
    expect(deleted.result).toBeUndefined()
    expect(deleted.history).toEqual([])
    expect(patch(deleted, 'hd-run', hd)).toEqual({})
    const next = land(start(deleted, 'new-run'), 'new-run', hd)
    expect(next.history).toHaveLength(1)
    expect(next.result).toMatchObject({ id: hd.id, versionNo: 2 })
  })

  it('同批第 2 张正常成为主图，删除第 1 张后它的迟到投递也不插回', () => {
    const first = land(start(node(), 'batch'), 'batch', imageResult)
    const second = { ...imageResult, id: 'result-2', url: 'second.png' }
    const batch = land(first, 'batch', second)
    expect(batch.result?.id).toBe(second.id)
    expect(batch.history?.map((entry) => entry.id)).toEqual([second.id, imageResult.id])
    const deleted = { ...batch, ...removeNodeResult(batch, imageResult.id) }
    expect(deleted.history?.map((entry) => entry.id)).toEqual([second.id])
    // Exercise the persisted run shape after the deleted image has also left history.
    const reopened = { ...deleted, runs: deleted.runs!.map((run) => generationNodeRunRecordSchema.parse(run)) }
    expect(reopened.runs[0].resultIds).toEqual([imageResult.id, second.id])
    expect(patch(reopened, 'batch', imageResult)).toEqual({})
  })

  it('前台重复结果不改节点、不推进持久化修订，也不发事件', () => {
    const store = useGenerationCanvasStore.getState()
    const current = start(node(), 'hd-run')
    store.restoreSnapshot({ nodes: [current], edges: [], groups: [], selectedNodeIds: [] })
    const afterGesture = vi.fn()
    const unsubscribe = onAfterCanvasGesture(afterGesture)
    try {
      const revision = useGenerationCanvasStore.getState().persistRevision
      store.addNodeResult(current.id, hd, undefined, 'hd-run')
      const first = useGenerationCanvasStore.getState()
      expect(first.persistRevision).toBe(revision + 1)
      expect(first.nodes[0].result?.id).toBe(hd.id)
      expect(afterGesture).toHaveBeenCalledTimes(1)
      store.addNodeResult(current.id, hd, undefined, 'hd-run')
      expect(useGenerationCanvasStore.getState()).toBe(first)
      expect(afterGesture).toHaveBeenCalledTimes(1)
    } finally {
      unsubscribe()
    }
  })

  it('旧成功记录用 resultId 认出已删版本，用历史认出同批其它已落版本', () => {
    const older = { ...imageResult, id: 'older' }
    const legacy = { ...node(), history: [older], result: older, runs: [
      { id: 'old-run', status: 'success' as const, resultId: imageResult.id, startedAt: 1, updatedAt: 2 },
    ] }
    expect(patch(legacy, 'old-run', older)).toEqual({})
    expect(patch(legacy, 'old-run', imageResult)).toEqual({})
  })

  it('撤销重放只在新主图仍是该产物时补回被撤销擦掉的媒体尺寸，切回第 1 版后连撤销重放也不覆写', () => {
    const landedHd = land(start(node(), 'hd-run'), 'hd-run', hd)
    const afterRewindMeta = { ...landedHd, meta: { aspectRatio: '16:9' } }
    const outcome = { kind: 'result' as const, runId: 'hd-run', result: hd, mediaDimensions: { width: 1200, height: 800 } }
    expect(nodeRunOutcomePatch(afterRewindMeta, outcome)).toEqual({})
    expect(nodeRunOutcomePatch(afterRewindMeta, outcome, { restoreLandedMediaMeta: true })).toEqual({
      meta: { aspectRatio: '16:9', videoWidth: 1200, videoHeight: 800, videoAspectRatio: 1.5 },
    })
    const switchedToV1 = { ...afterRewindMeta, result: sample }
    expect(nodeRunOutcomePatch(switchedToV1, outcome, { restoreLandedMediaMeta: true })).toEqual({})
  })
})
