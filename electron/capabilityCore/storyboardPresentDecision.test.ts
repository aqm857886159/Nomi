// 文稿方案的 `generate`：用户在分镜编辑器那张花钱确认框上答完之后，结局要走到模型面（D5，2026-09-22）。
//
// ── 先红才有意义 ──
//
// 在此之前渲染层对确认和取消**一律**回 `{status:'presented'}`（`storyboardPresent.ts` 里那句
// 「Original confirmation returns void for both acceptance and cancellation」），结局被扔掉。
// 主进程读不到任何结论，`generate` 的回执只能落到 `generation_approval_unavailable`
// 「this host did not wait for his answer」——**错误形状**，模型据此重试、进熔断，
// 而用户明明刚刚答过。run5 实测：A1 一次、A3 两次，与各自答框次数一一对应
// （`docs/evidence/2026-09-22-askback-real-model-run5` 发现 ③）。
//
// 这里钉两半：① 主进程把渲染层的结局翻成**与报价卡那条路同一份**的 `GenerateUserDecision`；
// ② 同一份结果喂给真正的 `generate` 回执，三种结局都是**成功形状**。
// 阳性对照写在最后：真的没有人答（回包里没有 `decision`）仍然是那条 unavailable 的错误——
// 这一刀没有把「没人等」那一支一起抹平。
import { describe, expect, it, vi } from 'vitest'

import { presentStoryboardAuthoring } from './generationDocumentPlan'
import { createExtendedLaneTools } from '../agentLane/laneExtendedTools'
import { GENERATE_USER_DECISION_KEY } from '../shared/agentLane/generateUserDecision'
import { verbToTransportCall } from '../agentLane/laneVerbTransport'
import { candidate, lease, now, registry } from './agentPanelSpendConfirmTestUtils'
import { createPiGenerationTransportAdapterForTest } from './generationPlanning.testkit'
import { withFixedCatalog } from './generationFixedCatalog.testkit'
import { createGenerationPlanningHandler } from './mcpGenerationTools'
import { createInMemoryGenerationOperationStore } from './mcpGenerationOperationMemoryStore'
import { rpcErrorFromPayload, rpcErrorWirePayload } from './mcpRpcError'
import { toolErrorResult } from './mcpToolErrorResults'
import type { ResolveBlocker } from '../shared/videoCapabilities/planResolver'

const DESIGN_ID = 'design-1'
const split = { kind: 'split', proposal: { shotId: 's1', durationSec: 12, durationMax: 8, modelLabel: 'Film',
  modeLabel: 'Video', pieces: [{ durationSec: 8 }, { durationSec: 4 }], suggestFirstLast: true } } satisfies ResolveBlocker
const merge = { kind: 'merge', proposal: { id: 'pair', shotIds: ['s1', 's2'], shotDurations: [1, 3],
  durationSec: 4, totalSec: 4, modelKey: 'film', modelLabel: 'Film', modeId: 'video', modeLabel: 'Video',
  durationMin: 4, durationMax: 8, advisory: false } } satisfies ResolveBlocker
const blocked = (blocker: unknown) => ({ status: 'blocked', designId: DESIGN_ID, shotIds: ['s1', 's2'], blocker })
const duration = { code: 'duration_not_in_mode', field: 'shots.s1.durationSec' }

describe('storyboard refusal across planning, generate and external RPC', () => {
  it('keeps untrusted field text and private facts out of the external problem', () => {
    const error = { code: 'generation_input_invalid', message: 'Invalid duration', problem: {
      ...duration, field: 'untrusted field text', max: 8, next: 'use_allowed_value', retryable: true,
      charged: false, value: 12, storyboardAction: { kind: 'split', shotId: 's1', pieces: [8, 4] },
    } }
    const wire = rpcErrorWirePayload(error)
    expect(wire).toMatchObject({ problem: { ...duration, field: '(root)', max: 8 } })
    expect(JSON.stringify(wire)).not.toMatch(/untrusted field text|storyboardAction|"value"/)
  })

  it.each([
    [split, { ...duration, max: 8 }, /s1.*8\+4s/i],
    [merge, { ...duration, min: 4, max: 8 }, /s1\(1s\).*s2\(3s\).*merge/i],
    [{ ...merge, proposal: { ...merge.proposal, shotDurations: [0, 0], durationSec: 0, totalSec: 0 } },
      { ...duration, min: 4, max: 8 }, /s1\(0s\).*s2\(0s\).*extend.*at least 4s/i],
    [{ kind: 'issue', issue: { code: 'no.candidates', shotId: 's1', params: {} } },
      { code: 'no_default_model', media: 'video', field: 'shots.s1.modelKey' }, /no default video model/i],
  ] as const)('keeps the same public reason for %o', async (blocker, facts, message) => {
    const operations = createInMemoryGenerationOperationStore()
    await operations.create({ operationId: DESIGN_ID, projectId: lease.projectId, candidate: candidate(), now: now(),
      origin: { host: 'nomi', sourceDocument: { documentId: 'doc-1', revision: 1, contentHash: 'hash' } } })
    const planning = createGenerationPlanningHandler(withFixedCatalog({ registry, operations,
      requestRendererDecision: async op => {
        expect(op).toBe('storyboard.present')
        return blocked(blocker)
      },
    }))
    const transport = createPiGenerationTransportAdapterForTest(lease, { planning, leaseFor: () => lease })
    const tool = createExtendedLaneTools({ execute: async (call, signal) =>
      (await transport.tryExecute(verbToTransportCall(call, [])!.call, signal))! }).find(t => t.name === 'generate')!
    const params = { operationId: DESIGN_ID }
    const receipt = await tool.execute(tool.schema.parse(params), { toolCallId: 'present', signal: new AbortController().signal })
    const problem = { ...facts, retryable: true, charged: false }
    const nextAction = expect.stringMatching(facts.code === 'duration_not_in_mode' ? /update the plan.*generate again/ : /model/i)
    const expected = { code: 'generation_input_invalid', problem, message: expect.stringMatching(message), nextAction }
    expect(receipt).toMatchObject({ ok: false, failure: expected })
    const error = await planning({ capability: 'present', params, lease, origin: { host: 'external' } }).catch(e => e)
    const wire = rpcErrorWirePayload(error)
    expect(wire).toMatchObject(expected)
    const decoded = rpcErrorFromPayload(JSON.parse(JSON.stringify({ error: wire })), 500)
    const reply = toolErrorResult('nomi_operation_plan', decoded, 'en')
    expect(reply).toMatchObject({ isError: true, structuredContent: { nomiOutcome: {
      errorCode: 'generation_input_invalid', problem, message: expect.stringMatching(message), nextAction,
    } } })
    expect(JSON.stringify([receipt, wire, reply])).not.toMatch(/storyboardAction|generation_not_started|generation_execution_failed/)
  })

  it.each([
    ['duration.underflow', { min: 4, wanted: 1 }, { ...duration, min: 4 }, /s1.*minimum.*4s.*1s.*merge/i],
    ['duration.underflow', { min: 4, max: 8, wanted: 2 }, { ...duration, min: 4, max: 8 }, /durationSec >= 4/],
    ['duration.overflow', { max: 8, wanted: 12 }, { ...duration, max: 8 }, /at most 8 seconds.*12/],
    ['duration.unsupported', { modeLabel: 'Video' }, duration, /no duration setting/],
    ['mode.missing', {}, { code: 'mode_not_in_model' }, /Film cannot do/],
    ['mode.fallback', { requested: 'wide' }, { code: 'mode_not_in_model' }, /Film cannot do wide/],
    ['param.unknown', { key: 'zoom' }, { code: 'parameter_not_allowed' }, /zoom/],
  ] as const)('maps %s from resolver facts', async (code, params, problem, message) => {
    const issue = { code, shotId: 's1', params: { modelLabel: 'Film', ...params } }
    await expect(presentStoryboardAuthoring('doc', lease.projectId, DESIGN_ID, undefined, async () => blocked({ kind: 'issue', issue })))
      .rejects.toMatchObject({ code: 'generation_input_invalid', problem, message: expect.stringMatching(message) })
  })

  it.each([
    blocked(undefined), blocked(null), blocked({ kind: 'split' }), blocked({ kind: 'unknown' }),
    blocked({ ...split, proposal: { ...split.proposal, pieces: [{ durationSec: '8' }] } }),
    blocked({ ...merge, proposal: { ...merge.proposal, shotDurations: [1] } }),
    blocked({ ...merge, proposal: { ...merge.proposal, shotDurations: [-1, 5] } }),
    blocked({ kind: 'issue', issue: { code: 'unknown', params: {} } }),
    blocked({ kind: 'issue', issue: { code: 'duration.underflow', params: { min: 'four' } } }),
    blocked({ kind: 'issue', issue: { code: 'param.unknown', params: {} } }),
    blocked({ kind: 'issue', issue: { code: 'mode.missing', params: { modelLabel: 42 } } }),
    { ...blocked(split), designId: 'other' }, { ...blocked(split), shotIds: [null] },
  ])('rejects mismatched or malformed receipts %o', async receipt => {
    await expect(presentStoryboardAuthoring('doc', lease.projectId, DESIGN_ID, undefined, async () => receipt))
      .rejects.toThrow('storyboard_presentation_receipt_mismatch')
  })
})
/** 渲染层那一侧的回包。`decision` 缺席 = 旧渲染层 / 没有人答过。 */
function renderer(decision?: unknown, shotIds = ['shot-1', 'shot-2']) {
  return vi.fn(async (op: string) => {
    expect(op).toBe('storyboard.present')
    return { status: 'presented', designId: DESIGN_ID, shotIds,
      ...(decision === undefined ? {} : { decision }) }
  })
}

const present = (decision?: unknown) => presentStoryboardAuthoring(
  'doc-1', 'project-1', DESIGN_ID, undefined, renderer(decision))

/** 真正的 `generate` 回执（`laneExtendedTools.generateReceipt`），喂的是主进程刚拼出来的那份结果。 */
async function receiptFor(result: unknown) {
  const tool = createExtendedLaneTools({ execute: async () => ({ ok: true, result }) })
    .find(candidate => candidate.name === 'generate')!
  return tool.execute(tool.schema.parse({ operationId: DESIGN_ID }), {
    toolCallId: 'call-1', signal: new AbortController().signal,
  }) as Promise<{ ok: boolean; nextAction?: { kind: string; userSees: string }
    failure?: { code: string; message: string } }>
}

describe('文稿方案 generate：确认框的三种结局都走到模型面', () => {
  it('他点了确认 → approved，回执说「已经开跑」', async () => {
    const result = await present('started')
    expect(result).toMatchObject({ status: 'presented', shots: ['shot-1', 'shot-2'],
      [GENERATE_USER_DECISION_KEY]: { outcome: 'approved' } })
    const receipt = await receiptFor(result)
    expect(receipt.ok, '同意不是错误').toBe(true)
    expect(receipt.nextAction?.kind).toBe('job_running')
    expect(receipt.nextAction?.userSees).toMatch(/generation has started/)
  })

  it('没摆上的镜照助手叫它的那个编号写回去', async () => {
    const result = await presentStoryboardAuthoring('doc-1', 'project-1', DESIGN_ID, ['shot-1', 'shot-2'],
      async () => ({ status: 'presented', designId: DESIGN_ID, shotIds: ['shot-1'], decision: 'started', leftOut: [{ shotId: 'shot-2', reason: 'done' }] }),
      { names: ['card-1', 'card-2'], shotIds: ['shot-1', 'shot-2'] })
    expect(result).toMatchObject({ shots: ['shot-1'], leftOut: [{ shotId: 'card-2', reason: 'done' }] })
  })

  it('他点了取消 / 关掉 / 点遮罩 → declined，成功形状的「他没同意这次」，草稿留着', async () => {
    const result = await present('declined')
    expect(result).toMatchObject({ [GENERATE_USER_DECISION_KEY]: { outcome: 'declined' } })
    const receipt = await receiptFor(result)
    expect(receipt.ok, '「他说不」不是错误——错误形状会让模型重试、进熔断、向用户报「出错了」').toBe(true)
    expect(receipt.nextAction?.kind).toBe('none')
    expect(receipt.nextAction?.userSees).toMatch(/closed the priced card without approving/)
    // 与 × 同一条边：收回的是这一次出价，草稿原样留着。
    expect(receipt.nextAction?.userSees).toMatch(/withdrew this quote, not the draft/)
    expect(receipt.nextAction?.userSees).toMatch(/[Nn]othing was (generated|spent)/)
  })

  it.each([
    { shotIds: ['shot-1'], scope: /nothing to generate/i },
    { shotIds: [], scope: /generation scope is empty/i },
  ])('nothing_to_generate 只说本次可知的结论，范围 $shotIds', async ({ shotIds, scope }) => {
    const result = await presentStoryboardAuthoring(
      'doc-1', 'project-1', DESIGN_ID, undefined, renderer('nothing-to-run', shotIds))
    expect(result).toMatchObject({ status: 'nothing_to_generate', shots: shotIds })
    expect(result).not.toHaveProperty(GENERATE_USER_DECISION_KEY)
    const receipt = await receiptFor(result)
    expect(receipt.ok).toBe(true)
    expect(receipt.nextAction?.kind).toBe('none')
    expect(receipt.nextAction).not.toHaveProperty('operationId')
    const message = receipt.nextAction?.userSees
    expect(message).toMatch(scope)
    expect(message).toMatch(/no approval to generate was recorded/i)
    expect(message).toMatch(/nothing was spent/i)
    expect(message).toMatch(/preserve .*edits/i)
    expect(message).not.toMatch(/already has a result|already generated|no priced card was shown|no longer bound|do not call generate again/i)
  })

  it('阳性对照：回包里真的没有结局（旧渲染层 / 没人答过）仍然是 unavailable 的错误', async () => {
    const result = await present(undefined)
    expect(result).toMatchObject({ status: 'presented' })
    expect(result).not.toHaveProperty(GENERATE_USER_DECISION_KEY)
    const receipt = await receiptFor(result)
    expect(receipt.ok).toBe(false)
    expect(receipt.failure?.code).toBe('generation_approval_unavailable')
    expect(receipt.failure?.message).toMatch(/did not wait for his answer/)
  })

  it('阳性对照：认不出的结局值不许被当成「他同意了」', async () => {
    const result = await present('maybe')
    expect(result).not.toHaveProperty(GENERATE_USER_DECISION_KEY)
    expect((await receiptFor(result)).failure?.code).toBe('generation_approval_unavailable')
  })
})
