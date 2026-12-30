// pb05-b（2026-12-18）：Agent 把几镜交给画布之后，聊天里那一次生成说的话要和画布同一个来源。
//
// 一路用真的：`generate` 工具自己的回执（不是手写的 nextAction）→ pi 落盘的 toolResult 形状 → 投影 → 面板 view model。
// 两件事：①那一次生成的收据带着出价身份（operationId），收据下面才挂得上那几镜的指向（节点自己的脸）；
// ②面板上没有一张读停在 draft 的计划 Run、永远「排队」在转的任务卡——旧会话里落过盘的那条任务记录也不画。
import { describe, expect, it } from 'vitest'
import { createExtendedLaneTools } from '../../../../electron/agentLane/laneExtendedTools'
import { projectLaneSnapshot } from '../../../../electron/shared/agentLane/laneProjection'
import type { LaneSnapshot } from '../../../../electron/shared/agentLane/laneSnapshotTypes'
import { laneViewTestLabels as labels } from '../../../../tests/fixtures/laneViewTestLabels'
import { flowItemGenerations } from '../pointer/generationReceiptFacts'
import { laneViewModel } from './laneViewModel'

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
type Entry = LaneSnapshot['transcript'][number]

/** 宿主真跑一次 `generate`：端口给回宿主结果，回执由工具自己写。 */
async function generateToolResult(hostResult: unknown) {
  const tool = createExtendedLaneTools({ execute: async () => ({ ok: true, result: hostResult }) })
    .find(candidate => candidate.name === 'generate')!
  const outcome = await tool.execute(tool.schema.parse({ operationId: 'op-7' }),
    { toolCallId: 'call-generate', signal: new AbortController().signal, approvalDecision: 'auto-granted' })
  if (!outcome.ok) throw new Error('generate failed in fixture')
  // 与 laneTools.mts 写进 pi 的那一份同形：信封骑在 details 上。
  return { text: outcome.text ?? '', details: { ...(outcome.details as Record<string, unknown> | undefined), nextAction: outcome.nextAction } }
}

function transcript(result: { text: string; details: unknown }): Entry[] {
  let seq = 0
  const at = () => ({ parentId: null, seq: ++seq, timestamp: seq })
  return [
    { id: 'u1', ...at(), type: 'message', message: { role: 'user', content: '把这三镜做成视频。', timestamp: 1 } },
    { id: 'a1', ...at(), type: 'message', message: { role: 'assistant', api: 'openai-completions', provider: 'fixture', model: 'fixture',
      usage, stopReason: 'toolUse', timestamp: 2,
      content: [{ type: 'toolCall', id: 'call-generate', name: 'generate', arguments: { operationId: 'op-7' } }] } },
    // 旧版本 draft_shots 落过盘的任务记录（老会话里真有这一条，pb05 实跑的会话文件里两条）。
    { id: 'task-note', ...at(), type: 'custom', customType: 'nomi.ui.task', data: { productionRunId: 'op-7', operationId: 'call-draft' } },
    { id: 'r1', ...at(), type: 'message', message: { role: 'toolResult', toolCallId: 'call-generate', toolName: 'generate',
      content: [{ type: 'text', text: result.text }], details: result.details, isError: false, timestamp: 3 } },
    { id: 'a2', ...at(), type: 'message', message: { role: 'assistant', api: 'openai-completions', provider: 'fixture', model: 'fixture',
      usage, stopReason: 'stop', timestamp: 4, content: [{ type: 'text', text: '三镜都开始生成了。' }] } },
  ] as unknown as Entry[]
}

function projectionFor(result: { text: string; details: unknown }) {
  const entries = transcript(result)
  const snapshot: LaneSnapshot = {
    lane: 'main', tipId: 'a2', operation: null, queues: [], faulted: false,
    configuration: { model: { provider: 'fixture', modelId: 'fixture' }, thinkingLevel: 'off', activeToolNames: [] },
    stats: { messageCount: entries.length, usage }, transcript: entries,
  }
  return projectLaneSnapshot(snapshot, { pricing: 'unpriced', supportedThinkingLevels: ['off'] })
}

const panelFor = (result: { text: string; details: unknown }) => laneViewModel(projectionFor(result), labels)

describe('Agent 交给画布之后，聊天里那一次生成', () => {
  it.each([
    ['直接生成档（策略代答，没出卡）', { drafted: { operation: { operationId: 'op-7' } }, spendDecision: { decidedBy: 'policy:full_auto', receiptId: 'receipt-1' } }],
    ['请求批准档（整卡批准）', { operation: { operationId: 'op-7' }, nextAction: 'await_user', userDecision: { outcome: 'approved' } }],
  ])('%s：收据带出价身份，下面挂得上那几镜；面板上没有一处在「排队 / 进行中」', async (_name, hostResult) => {
    const view = panelFor(await generateToolResult(hostResult))
    expect(view.items.flatMap(flowItemGenerations), '收据下面要挂那一次出价的几镜').toEqual([{ operationId: 'op-7' }])
    // 面板上的状态只有两家：工具行自己的结局，和收据下面那几镜的节点。交接落定后，没有第三家再说「排队 / 进行中」。
    const statuses = view.items.flatMap((item) => {
      if (item.kind === 'tool') return [item.receipt.status]
      if (item.kind === 'tool-group') return item.receipts.map((receipt) => receipt.status)
      return 'task' in item ? [String((item as { task?: { status?: string } }).task?.status)] : []
    })
    expect(statuses.filter((status) => /queued|running|input-available|input-streaming/.test(status))).toEqual([])
    expect(view.items.map((item) => item.kind)).not.toContain('task')
  })

  it('同一单分几回问：收据带着这一回的号，前几回的画面不会挤到第一回下面', async () => {
    const view = panelFor(await generateToolResult({ operation: { operationId: 'op-7', presentationId: 'op-7:presentation:2' }, nextAction: 'await_user', userDecision: { outcome: 'approved' } }))
    expect(view.items.flatMap(flowItemGenerations)).toEqual([{ operationId: 'op-7', presentationId: 'op-7:presentation:2' }])
  })

  it.each([
    ['整卡收回', { operation: { operationId: 'op-7' }, nextAction: 'await_user', userDecision: { outcome: 'declined' } }],
    ['卡开着时用户改口、没说哪几镜', { operation: { operationId: 'op-7' }, nextAction: 'await_user', userDecision: { outcome: 'redirected', userSaid: '换成黄昏' } }],
    ['范围里都已有结果', { operation: { operationId: 'op-7' }, status: 'nothing_to_generate' }],
  ])('%s：没有交出去的镜头，收据下面不挂指向（同一份草稿下次出价还是这个 id，挂了会和新收据重成两组）', async (_name, hostResult) => {
    const view = panelFor(await generateToolResult(hostResult))
    expect(view.items.flatMap(flowItemGenerations)).toEqual([])
    // 阳性对照：同一条收据还在，只是没有指向。
    expect(view.items.some((item) => item.kind === 'tool' || item.kind === 'tool-group' || item.kind === 'process')).toBe(true)
  })

  it('旧会话里的 nomi.ui.task 在投影这一层就被跳过：一段都不出', async () => {
    const projection = projectionFor(await generateToolResult({ drafted: { operation: { operationId: 'op-7' } }, spendDecision: { decidedBy: 'policy:full_auto', receiptId: 'receipt-1' } }))
    expect(projection.parts.filter((part) => part.entryId === 'task-note')).toEqual([])
    // 阳性对照：同一份转录里它前后两条都合并进同一条 ACP tool 行（entryId = a1，_meta.nomi.resultEntryId = r1）。
    expect(projection.parts.some((part) => part.entryId === 'a1')).toBe(true)
    expect(projection.parts.some((part) => part.kind === 'tool' && part.toolCall._meta?.nomi && (part.toolCall._meta.nomi as { resultEntryId?: string }).resultEntryId === 'r1')).toBe(true)
  })
})
