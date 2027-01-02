// 视图投影：一份有序段 → v4 的 8 个积木。**组件一行不改**，它们只是终于按发生顺序出现。
//
// 这一族测试守的是三条「不做什么」——不排序、不 join 第二真相、不缓存正文。
// 「不做什么」很难用正面断言证，所以每条都配一个会暴露它的场景。
import { describe, expect, it } from 'vitest'
import { laneToolPublicFailure } from '../../../../electron/shared/agentLane/laneToolContract'
import { laneToolFailureOf } from '../../../../electron/shared/agentLane/laneToolFailureEnvelope'

import type {
  LaneCanvasReference, LaneContextUsage, LaneMetric, LaneMetricUnknownReason, LanePart, LaneProjection, LaneToolMeta, LaneUsage, ToolCall,
} from '../../../../electron/shared/agentLane/laneContracts'
import { LANE_APPROVAL_NOTE_TYPE } from '../../../../electron/shared/agentLane/laneContracts'
import { projectLaneSnapshot } from '../../../../electron/shared/agentLane/laneProjection'
import type { LaneToolNextAction } from '../../../../electron/shared/agentLane/laneToolNextAction'
import { laneInterventionSource, laneViewModel, type LaneViewModelLabels } from './laneViewModel'
import { readableToolName, readableToolSummary } from '../resident/residentToolDisplay'
import { laneToolFailureDetail, laneToolFailureSummary } from './laneToolFailureText'
import type { SkillListItemDto } from '../../api/skillApi'
import { STORYBOARD_PLANNER_SKILL } from '../../generationCanvas/agent/storyboardLauncher'
import { skillLabelForKey } from '../../skillLibrary/skillDisplay'

import { laneViewTestLabels as labels } from '../../../../tests/fixtures/laneViewTestLabels'

/** 三态的常用取值。写成构件是因为下面几乎每条都要摆一次。 */
const UNKNOWN = (reason: LaneMetricUnknownReason): LaneMetric => ({ state: 'unknown', reason })
const KNOWN = (value: number): LaneMetric => ({ state: 'known', value })

/** 占了多少那几格。 */
const contextOf = (tokens: LaneMetric, overrides: Partial<LaneContextUsage> = {}): LaneContextUsage => ({ tokens, tidyAt: 80, tidyCost: 'nothing', ...overrides })

/** 一份「什么都还没量到」的用量：三行全是 `unknown`，token 那几列是真实累计。 */
const usageOf = (overrides: Partial<LaneUsage> = {}): LaneUsage => ({
  inputTokens: 120, outputTokens: 40, cacheReadTokens: 900, cacheWriteTokens: 0, totalTokens: 160,
  cost: UNKNOWN('no-settled-turn'),
  context: contextOf(UNKNOWN('no-settled-turn')),
  reasoningTokens: UNKNOWN('no-settled-turn'),
  ...overrides,
})

const THINKING: LaneProjection['thinking'] = { supportedLevels: ['off'], level: 'off', canTurnOff: true }

let next = 0
const part = (input: Omit<LanePart, 'sequence' | 'entrySeq' | 'contentIndex'> & Partial<LanePart>): LanePart =>
  ({ sequence: next++, entrySeq: next, contentIndex: 0, ...input }) as LanePart

const toolRow = (input: {
  toolCallId: string
  toolName: string
  args?: unknown
  status: NonNullable<ToolCall['status']>
  text?: string
  meta?: LaneToolMeta
}): LanePart => {
  const toolCall: ToolCall = {
    toolCallId: input.toolCallId,
    title: input.toolName,
    name: input.toolName,
    kind: 'other',
    status: input.status,
    rawInput: input.args ?? {},
    ...(input.text !== undefined && input.text !== '' ? { content: [{ type: 'content', content: { type: 'text', text: input.text } }] } : {}),
    ...(input.meta ? { _meta: { nomi: input.meta } } : {}),
  }
  return part({ kind: 'tool', toolCall })
}

function projection(parts: LanePart[], overrides: Partial<LaneProjection> = {}): LaneProjection {
  return { lane: 'main', parts, running: false, usage: usageOf(), thinking: THINKING, queues: [], ...overrides }
}

/** 转录里读回来的回执：盘上的旧数据，不经造句处。 */
const stored = (action: object): LaneToolNextAction => action as LaneToolNextAction

describe('laneViewModel', () => {
  it('only the host receipt can distinguish an explicit stop from an interrupted or old result', () => {
    const cancelled = { code: 'capability_cancelled' }
    const rows = [
      { failure: cancelled, stopOutcome: 'stopped' as const },
      { failure: cancelled },
      { failure: { code: 'capability_receipt_unresolved' }, stopOutcome: 'check' as const },
    ].map((meta, i) => toolRow({ toolCallId: `call-${i}`, toolName: 'preview_timeline', status: 'failed',
      text: 'Tool execution was cancelled before completion.', meta }))
    rows.push(part({ kind: 'host-note', noteType: LANE_APPROVAL_NOTE_TYPE,
      data: { toolCallId: 'call-0', toolName: 'preview_timeline', decision: 'cancelled', cause: 'stopped' } }))
    const view = laneViewModel(projection(rows), { ...labels, toolFailure: () => 'Keep the genuine error.' })
    const receipts = view.items.flatMap(item => item.kind === 'tool' ? [item.receipt] : [])
    expect(receipts).toMatchObject([
      { status: 'output-denied', stopOutcome: 'stopped' },
      { status: 'output-error', summary: 'Keep the genuine error.' },
      { status: 'output-error', stopOutcome: 'check', failure: { code: 'capability_receipt_unresolved' } },
    ])
    expect(receipts[0]).not.toHaveProperty('failure')
    expect(receipts[0]?.summary).toBeUndefined()
    expect(receipts[0]?.output).toBeUndefined()
    expect(receipts[1]).not.toHaveProperty('stopOutcome')
  })

  it('keeps the fresh body model-only and marks only confirmed rereads', () => {
    const failure = laneToolPublicFailure({ code: 'capability_target_stale', staleReason: 'creator_hand_edit',
      message: 'Target changed.', nextAction: 'Revise.', now: 'private body' })
    expect(failure).toEqual(expect.objectContaining({ staleReason: 'creator_hand_edit' }))
    expect(failure).not.toHaveProperty('now')
    const rows = [failure, { code: 'capability_target_stale' }, { ...failure, code: 'tool_execution_failed' }]
      .map((value, i) => toolRow({ toolCallId: String(i), toolName: 'write_node_text', status: 'failed',
        meta: { failure: laneToolFailureOf({ failure: value })! }, text: 'private body' }))
    const items = laneViewModel(projection(rows), labels).items
    expect(items[0]).toMatchObject({ receipt: { label: labels.rereadAfterHandEdit, rereadAfterHandEdit: true, trailing: '' } })
    for (const field of ['summary', 'failure', 'output', 'undoable']) expect(items[0]).not.toHaveProperty('receipt.' + field)
    for (const item of items.slice(1)) {
      expect(item).toHaveProperty('receipt.failure')
      expect(item).not.toHaveProperty('receipt.rereadAfterHandEdit')
    }
  })

  it('keeps only the held preflight call visible as a static approval row', () => {
    const calls = ['parallel', 'held', 'earlier'].map(toolCallId => toolRow({
      toolCallId, toolName: 'generate', args: { operationId: 'one-plan' }, status: toolCallId === 'parallel' ? 'in_progress' : 'pending',
    }))
    const snapshot = { ...projection(calls), running: true, awaitingDecisionToolCallIds: ['held'] }
    const view = laneViewModel(snapshot, labels)
    expect(view.items.map(item => item.kind === 'tool' && item.receipt.status))
      .toEqual(['input-available', 'approval-requested', 'input-streaming'])
    expect(laneViewModel(projection(calls), labels).items[1]).toMatchObject({ receipt: { status: 'input-streaming' } })
  })

  it('maps a durable aborted partial to the existing interrupted assistant card', () => {
    const partial = { ...part({ kind: 'assistant-text', text: 'Actual partial', streaming: false }), interrupted: true as const,
      continuationEntryId: 'native-stopped-entry' }
    expect(laneViewModel(projection([partial]), labels).items).toEqual([
      { kind: 'assistant', text: 'Actual partial', status: 'interrupted', continuationEntryId: 'native-stopped-entry' },
    ])
    // 他已经往下说了：只留「已停止」，不再给「继续」。
    const next = part({ kind: 'user', text: 'Something else' })
    expect(laneViewModel(projection([partial, next]), labels).items[0])
      .toEqual({ kind: 'assistant', text: 'Actual partial', status: 'interrupted' })
  })

  it('shows undo only on the successful tool selected by the durable receipt join', () => {
    next = 0
    const parts = [
      toolRow({ toolCallId: 'c1', toolName: 'make_artifact', args: { fileType: 'table', title: 'Fixture', content: '| a |' }, status: 'completed', text: 'Created.' }),
      toolRow({ toolCallId: 'c2', toolName: 'make_artifact', args: { fileType: 'table', title: 'Fixture', content: '| a |' }, status: 'failed', text: 'Failed.' }),
    ]
    const items = laneViewModel(projection(parts), labels, 'c1').items
    expect(items[0]).toMatchObject({ kind: 'tool', receipt: { toolCallId: 'c1', undoable: true } })
    expect(items[1]).toMatchObject({ kind: 'tool', receipt: { toolCallId: 'c2' } })
    expect(JSON.stringify(laneViewModel(projection(parts), labels, 'c2').items)).not.toContain('undoable')
    expect(JSON.stringify(laneViewModel(projection(parts), labels).items)).not.toContain('undoable')
  })

  it('没点名的撤销：结果回来之前不猜，回来之后说清撤的是哪一面', () => {
    const translate = (key: string) => key
    const display: LaneViewModelLabels = { ...labels, toolSummary: (name, args) => readableToolSummary(translate, name, args) }
    const summaryOf = (settled: Partial<Parameters<typeof toolRow>[0]>) => {
      const item = laneViewModel(projection([toolRow({ toolCallId: 'u1', toolName: 'undo', status: 'in_progress', ...settled })]), display).items[0]
      return item.kind === 'tool' ? item.receipt.summary : null
    }
    expect(summaryOf({})).toBeUndefined()
    for (const [undone, summary] of [['canvas', 'agentResident.toolUndoCanvasSummary'], ['timeline', 'agentResident.toolUndoTimelineSummary'], ['version', 'agentResident.toolUndoVersionSummary']] as const) {
      expect(summaryOf({ status: 'completed', text: 'ok', meta: { nextAction: stored({ kind: 'none', outcome: 'done', userSees: 'Back.', undone }) } })).toBe(summary)
    }
  })

  it('keeps the actual canvas effect visible and replaces it on failure or refusal', () => {
    const translate = (key: string) => key
    const display: LaneViewModelLabels = {
      ...labels,
      toolLabel: (name, args) => readableToolName(translate, name, args),
      toolSummary: (name, args) => readableToolSummary(translate, name, args),
      toolFailure: (_text, failure) => (failure ? laneToolFailureSummary(translate, failure) : undefined),
      toolFailureDetail: failure => laneToolFailureDetail(translate, failure),
    }
    const receipt = (isError: boolean, denied = false, enveloped = true) => {
      next = 0
      const model = laneViewModel(projection([
        ...(denied ? [part({ kind: 'host-note', noteType: LANE_APPROVAL_NOTE_TYPE,
          data: { toolCallId: 'c1', toolName: 'make_artifact', decision: 'denied', reason: 'Declined.' } })] : []),
        toolRow({
          toolCallId: 'c1',
          toolName: 'make_artifact',
          args: { fileType: 'table', title: 'Opening', content: '| shot | note |' },
          status: isError ? 'failed' : 'completed',
          text: isError ? 'Validation failed for tool "make_artifact":\n  - nodes: Expected array\n\nReceived arguments:\n{}' : 'Created.',
          ...(isError && enveloped ? { meta: { failure: { code: 'tool_arguments_invalid', issues: [{ path: 'nodes', kind: 'wrong_type' as const, expected: 'array' }] } } } : {}),
        }),
      ]), display)
      const item = model.items[0]
      if (item.kind !== 'tool') throw new Error('missing receipt')
      return item.receipt
    }
    expect(receipt(false)).toMatchObject({ label: 'agentResident.toolCanvasWriteArtifact', action: 'canvas', status: 'output-available' })
    expect(receipt(false).summary).toContain('agentResident.toolCanvasWriteArtifactSummary')
    expect(receipt(true).summary).not.toContain('agentResident.toolNoGeneration')
    // 2026-11-07：行尾说「哪个字段 · 该填什么」，不再是一句「参数不合法」。
    expect(receipt(true).summary).toBe('agentToolFailure.argumentsWithField')
    // C5（2026-09-18）：展开体**不再**是模型收到的那段英文散文。这条断言以前逐字锁着
    // `Validation failed for tool "make_artifact": …\nReceived arguments:\n{}`——
    // 也就是把「中文界面印英文原文 + 回显整个参数对象」锁成了正确行为。
    expect(receipt(true).output).toContain('agentToolFailure.issueWrongType')
    expect(receipt(true).output).not.toContain('Received arguments')
    expect(receipt(true).output).not.toContain('Validation failed for tool')
    // 没有信封（冷读旧转录）：不按正文猜，也不印原文——只剩红色的状态。
    expect(receipt(true, false, false)).toMatchObject({ status: 'output-error' })
    expect(receipt(true, false, false).summary).toBeUndefined()
    expect(receipt(true, false, false).output).toBeUndefined()
    expect(receipt(true, true)).toMatchObject({ status: 'output-denied' })
    expect(receipt(true, true).summary).toBeUndefined()
  })

  /**
   * C5 的正路：结构化信封在时，面板印的是**由 code 派生的本地文案 + 结构化字段**。
   *
   * 这条断言存在的理由是一张真机截图（审计 §5 / B03）：中文界面上飘出
   * `The current target could not accept this action (surface_port_stale). Next: …`。
   * 那段字是 `renderLaneToolFailure` 拼给**模型**读的——英文、第三人称、末尾还带一行
   * 只对模型成立的 `Next:` 指令。用户读到它既不知道发生了什么，也不知道该干什么。
   */
  it('C5：失败按 failure.code 走 i18n，模型正文一个字都不进面板', () => {
    const translate = (key: string, options?: Record<string, unknown>) =>
      (options ? `${key}(${Object.values(options).join(',')})` : key)
    const display: LaneViewModelLabels = {
      ...labels,
      toolLabel: (name, args) => readableToolName(translate, name, args),
      toolSummary: (name, args) => readableToolSummary(translate, name, args),
      toolFailure: (_text, failure) => (failure ? laneToolFailureSummary(translate, failure) : undefined),
      toolFailureDetail: failure => laneToolFailureDetail(translate, failure),
    }
    next = 0
    const model = laneViewModel(projection([
      toolRow({
        toolCallId: 'c9', toolName: 'make_artifact', status: 'failed',
        text: 'The current target could not accept this action (surface_port_stale).\nNext: Reopen the page and try again.',
        meta: { failure: { code: 'surface_port_stale' } },
      }),
    ]), display)
    const item = model.items[0]
    if (item.kind !== 'tool') throw new Error('missing receipt')
    expect(item.receipt.summary).toBe('agentToolFailure.surface_port_stale')
    expect(item.receipt.output).toBe('agentToolFailure.surface_port_stale')
    expect(item.receipt.output).not.toContain('Next:')
    expect(item.receipt.output).not.toContain('could not accept this action')
  })

  /** `isError` 就是失败：没有「看着不严重就放行」的旁路（那条 `waiting` 轴随付费卡改成功形状一起删了）。 */
  it('工具失败照旧红——没有控制信号旁路', () => {
    const translate = (key: string) => key
    const display: LaneViewModelLabels = {
      ...labels,
      toolFailure: (_text, failure) => (failure ? laneToolFailureSummary(translate, failure) : undefined),
      toolFailureDetail: failure => laneToolFailureDetail(translate, failure),
    }
    next = 0
    const model = laneViewModel(projection([
      toolRow({
        toolCallId: 'c12', toolName: 'make_artifact', status: 'failed',
        text: 'boom', meta: { failure: { code: 'tool_execution_failed' } },
      }),
    ]), display)
    const item = model.items[0]
    if (item.kind !== 'tool') throw new Error('missing receipt')
    expect(item.receipt.status).toBe('output-error')
  })

  it('C5：码不在闭合集合里也说本地话，不带码（码给排查看）——不退回模型正文', () => {
    const translate = (key: string, options?: Record<string, unknown>) =>
      (options ? `${key}(${Object.values(options).join(',')})` : key)
    const display: LaneViewModelLabels = {
      ...labels,
      toolFailure: (_text, failure) => (failure ? laneToolFailureSummary(translate, failure) : undefined),
      toolFailureDetail: failure => laneToolFailureDetail(translate, failure),
    }
    next = 0
    const model = laneViewModel(projection([
      toolRow({
        toolCallId: 'c10', toolName: 'make_artifact', status: 'failed',
        text: 'Some provider prose nobody translated.',
        meta: { failure: { code: 'generation_pricing_unknown', allowed: ['a', 'b'] } },
      }),
    ]), display)
    const item = model.items[0]
    if (item.kind !== 'tool') throw new Error('missing receipt')
    expect(item.receipt.summary).toBe('agentToolFailure.unknown')
    expect(item.receipt.output).toContain('agentToolFailure.unknown')
    expect(item.receipt.output).not.toContain('generation_pricing_unknown')
    expect(item.receipt.output).toContain('agentToolFailure.allowedValues(a')
    expect(item.receipt.output).not.toContain('provider prose')
  })

  it('队列原样带出去：不合并、不去重、不改顺序——pi 的 FIFO 就是用户打字的顺序', () => {
    next = 0
    const queues = [
      { entryId: 'q1', kind: 'steer' as const, text: '一句' },
      { entryId: 'q2', kind: 'follow-up' as const, text: '两句' },
    ]
    const model = laneViewModel(projection([], { queues }), labels)
    expect(model.queues).toBe(queues)
    // 队列**不进流**：它是还没发生的事。混进去用户会看到自己刚打的话排在模型的回答后面，
    // 像是模型已经读过它了。
    expect(model.items).toEqual([])
  })

  it('一回合里被工具行隔开的助手文本合成一个气泡，工具行仍按序内联', () => {
    next = 0
    const model = laneViewModel(projection([
      part({ kind: 'user', text: 'Append a closing line.' }),
      part({ kind: 'thinking', text: 'The document ends abruptly.', streaming: false }),
      part({ kind: 'assistant-text', text: 'Reading it first.', streaming: false }),
      toolRow({ toolCallId: 'c1', toolName: 'read_full_text', status: 'completed', text: 'The opening scene.' }),
      part({ kind: 'assistant-text', text: 'Done.', streaming: false }),
    ]), labels)

    // 三段文本 + 一次调用 = **一个**气泡，不是两个：一轮回复在传输上是「一条消息里的若干块」，
    // 一块一个气泡就是把一个人说的一段话切成两句话（2026-09-10 用户反馈 #7）。
    expect(model.items.map((item) => item.kind)).toEqual(['user', 'thinking', 'tool', 'assistant'])
    const bubble = model.items[3]
    // 段与段之间是空行：Markdown 里空行才是段落分隔，直接拼会把两段粘成一段。
    expect(bubble.kind === 'assistant' && bubble.text).toBe('Reading it first.\n\nDone.')
    // 工具结果**并回它自己那一行**，不新开一行——收据是一行，不是两行（v4 定稿）。
    const tool = model.items[2]
    expect(tool.kind === 'tool' && tool.receipt.status).toBe('output-available')
    // 成功的回包是给模型读的，不进展开体（做了什么由这一行的标签与摘要说）。
    expect(tool.kind === 'tool' && tool.receipt.output).toBeUndefined()
  })

  it('成功的工具回包不进收据展开体：有信封与没信封、读与写都一样', () => {
    next = 0
    // 回包的读者是模型：英文、带 `User sees: …`、可能带 id 或 JSON。面板上「做了什么」由行标签 + 摘要说，
    // 撤销钮在行尾——把回包再印一遍就是同一件事说两遍，其中一遍还不是用户文案（真机走查里中文界面印出了英文尾巴）。
    const userSees = 'The document now contains the new text (append); the user can undo it with Cmd+Z.'
    const model = laneViewModel(projection([
      part({ kind: 'user', text: 'Append a closing line.' }),
      toolRow({
        toolCallId: 'c1', toolName: 'write_script', args: { where: 'end' }, status: 'completed',
        text: `Applied append to the document. New revision 1.\nUser sees: ${userSees} (changeId=timeline:v1:undo-1)`,
        meta: { nextAction: stored({ kind: 'none', outcome: 'done', userSees, changeId: 'timeline:v1:undo-1' }) },
      }),
      toolRow({
        toolCallId: 'c2', toolName: 'read_script', status: 'completed',
        text: 'The opening scene.\nUser sees: nothing was written by this call.',
      }),
    ]), labels)
    for (const item of model.items.filter((entry) => entry.kind === 'tool')) {
      expect(item.kind === 'tool' && item.receipt.output).toBeUndefined()
    }
  })

  // SpendCardQ1 板 card.done：卡关掉以后，`generate` 那一行收据下挂那几镜的组指向。哪一次出价只读结果信封。
  it('generate 成功的收据带上那一次出价（信封里的 operationId）；失败、别的动词不带', () => {
    next = 0
    const model = laneViewModel(projection([
      part({ kind: 'user', text: '生成这三段。' }),
      toolRow({
        toolCallId: 'g1', toolName: 'generate', status: 'completed',
        text: 'Generating.\nUser sees: the shots are generating (operationId=op-7)',
        meta: { nextAction: stored({ kind: 'none', outcome: 'done', userSees: 'the shots are generating', operationId: 'op-7' }) },
      }),
      toolRow({
        toolCallId: 'g2', toolName: 'generate', status: 'failed', text: 'failed',
        meta: { nextAction: stored({ kind: 'none', outcome: 'done', userSees: 'x', operationId: 'op-8' }) },
      }),
      toolRow({
        toolCallId: 'd1', toolName: 'add_shots', status: 'completed', text: 'Drafted.',
        meta: { nextAction: stored({ kind: 'none', outcome: 'done', userSees: 'drafted', operationId: 'op-9' }) },
      }),
    ]), labels)
    const receipts = model.items.flatMap((item) => (item.kind === 'tool' ? [item.receipt] : []))
    expect(receipts.map((receipt) => receipt.generation?.operationId)).toEqual(['op-7', undefined, undefined])
  })

  describe('重开项目时从落盘的 toolResult 恢复生成收据', () => {
    function reopenedReceipt(toolName: string, isError: boolean, nextAction: LaneToolNextAction | null) {
      const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
      const projected = projectLaneSnapshot({
        lane: 'main', tipId: 'result', operation: null, queues: [], faulted: false,
        configuration: { model: { provider: 'fixture', modelId: 'fixture' }, thinkingLevel: 'off', activeToolNames: [] },
        stats: { messageCount: 3, usage },
        transcript: [
          { id: 'user', parentId: null, seq: 1, timestamp: 1, type: 'message',
            message: { role: 'user', content: '开始吧。', timestamp: 1 } },
          { id: 'call', parentId: 'user', seq: 2, timestamp: 2, type: 'message', message: {
            role: 'assistant', api: 'fixture', provider: 'fixture', model: 'fixture', usage, stopReason: 'toolUse', timestamp: 2,
            content: [{ type: 'toolCall', id: 'c1', name: toolName, arguments: nextAction ? {} : { operationId: 'op-1' } }],
          } },
          { id: 'result', parentId: 'call', seq: 3, timestamp: 3, type: 'message', message: {
            role: 'toolResult', toolCallId: 'c1', toolName, isError, timestamp: 3,
            details: nextAction ? { nextAction: { ...nextAction } } : { failure: { code: 'generation_cancelled' } },
            content: [{ type: 'text', text: isError ? 'Failed.' : 'Done.' }],
          } },
        ],
      }, { pricing: 'unpriced', supportedThinkingLevels: ['off'] })
      const tool = laneViewModel(projected, labels).items.find(item => item.kind === 'tool')
      if (!tool) throw new Error('missing reopened receipt')
      expect(tool.receipt.status).toBe(isError && nextAction ? 'output-error' : 'output-available')
      return tool.receipt
    }

    it('restores a stopped generate from its original arguments and failure envelope', () => {
      const receipt = reopenedReceipt('generate', true, null)
      expect(receipt.generation).toEqual({ operationId: 'op-1', stopped: true })
      expect(receipt.failure).toBeUndefined()
    })

    const legacy = stored({ kind: 'job_running', outcome: 'started', jobId: 'op-legacy', userSees: 'Started.' })

    it('旧版全自动或整卡批准的 generate 只留下 jobId，也能找到这一次出价', () => {
      expect(reopenedReceipt('generate', false, legacy).generation).toEqual({ operationId: 'op-legacy' })
    })

    it('新转录优先读明确的 operationId；空串时退回 jobId', () => {
      expect(reopenedReceipt('generate', false, { ...legacy, operationId: 'op-current' }).generation)
        .toEqual({ operationId: 'op-current' })
      expect(reopenedReceipt('generate', false, { ...legacy, operationId: '' }).generation)
        .toEqual({ operationId: 'op-legacy' })
    })

    it.each([
      ['generate', true, legacy],
      ['generate', false, { ...legacy, kind: 'none' }],
      ['generate', false, { ...legacy, jobId: '   ' }],
      ['generate', false, { ...legacy, operationId: '   ', jobId: '   ' }],
      ['export_video', false, legacy],
    ] as const)('%s (isError=%s, %o) 不把 jobId 当成生成出价', (toolName, isError, action) => {
      expect(reopenedReceipt(toolName, isError, action)).not.toHaveProperty('generation')
    })
  })

  it('回合以用户消息为界：上一轮的文本绝不并进下一轮的气泡', () => {
    next = 0
    const model = laneViewModel(projection([
      part({ kind: 'user', text: '第一句。' }),
      part({ kind: 'assistant-text', text: '好的。', streaming: false }),
      part({ kind: 'user', text: '第二句。' }),
      part({ kind: 'assistant-text', text: '我先看看。', streaming: false }),
      toolRow({ toolCallId: 'c1', toolName: 'read_full_text', status: 'completed', text: '开场。' }),
      part({ kind: 'assistant-text', text: '看完了。', streaming: true }),
    ]), labels)
    expect(model.items.map((item) => item.kind)).toEqual(['user', 'assistant', 'user', 'tool', 'assistant'])
    expect(model.items[1].kind === 'assistant' && model.items[1].text).toBe('好的。')
    const second = model.items[4]
    // 落点是**最后**一段：还在流的是它，气泡跟着字往下长，不会跑到已经发生的工具行上面去。
    expect(second.kind === 'assistant' && second.text).toBe('我先看看。\n\n看完了。')
    expect(second.kind === 'assistant' && second.status).toBe('streaming')
  })

  it('技能随消息落盘：用户气泡带 chip，这一轮的回复头上带凭据', () => {
    next = 0
    // 快照里的 `name` 是主进程按 SKILL.md 的 `name` 记的**标识**（与 skillKey 同值），不是显示名——
    // 这里用真实形状，才看得出「把快照名当显示名印」那一族（2026-09-24：气泡印出 workbench-storyboard-planner）。
    const model = laneViewModel(projection([
      { ...part({ kind: 'user', text: '拆分镜。' }), skillKey: 'workbench-storyboard-planner', skillSnapshot: { name: 'workbench-storyboard-planner', contentHash: 'hash-a' } } as LanePart,
      part({ kind: 'assistant-text', text: '好的。', streaming: false }),
      part({ kind: 'user', text: '再来一句。' }),
      part({ kind: 'assistant-text', text: '这轮没挂技能。', streaming: false }),
    ]), labels)
    // 名字只从 `skillLabel`（= 技能库的 `skillDisplayTitle`）来：菜单里选的叫什么，发出去还叫什么。
    expect(model.items[0]).toEqual({ kind: 'user', text: '拆分镜。',
      chips: [{ kind: 'skill', label: '[skill:workbench-storyboard-planner]' }] })
    expect(model.items[1]).toMatchObject({ kind: 'assistant', skill: '[skill:workbench-storyboard-planner]' })
    // 没挂技能的那一轮**整行不出**：印一个空凭据等于说「用了个说不出名字的技能」。
    expect(model.items[2]).toEqual({ kind: 'user', text: '再来一句。' })
    expect(JSON.stringify(model.items[3])).not.toContain('skill')
  })


  it('分镜启动器发的点号 key：气泡小签和回复头上的凭据两处都印技能库里的名字（2026-11-08）', () => {
    next = 0
    // 真形状：目录里技能的 name 是短横线（SKILL.md），启动器发的 key 是点号；名字走真的 skillLabelForKey。
    const planner = {
      name: 'workbench-storyboard-planner', directoryName: 'workbench-storyboard-planner', label: 'workbench-storyboard-planner',
      curation: { title: { 'zh-CN': '分镜规划', en: 'Storyboard planning' } },
    } as unknown as SkillListItemDto
    for (const [language, title] of [['zh-CN', '分镜规划'], ['en', 'Storyboard planning']] as const) {
      const model = laneViewModel(projection([
        { ...part({ kind: 'user', text: '雨夜的街头。' }), skillKey: STORYBOARD_PLANNER_SKILL.key, skillSnapshot: { name: 'workbench-storyboard-planner', contentHash: 'hash-a' } } as LanePart,
        part({ kind: 'assistant-text', text: '好的。', streaming: false }),
      ]), { ...labels, skillLabel: (key) => skillLabelForKey([planner], key, language) })
      expect(model.items[0], language).toMatchObject({ kind: 'user', chips: [{ kind: 'skill', label: title }] })
      expect(model.items[1], language).toMatchObject({ kind: 'assistant', skill: title })
      expect(JSON.stringify(model.items), language).not.toContain(STORYBOARD_PLANNER_SKILL.key)
    }
  })

  it('keeps each sent version on its own user bubble before the canvas finishes loading', () => {
    next = 0
    const refs = [2, 3].map(versionNo => ({
      targetId: 'second', title: 'Same name', canvasResult: { resultId: 'r' + versionNo, versionNo },
    }))
    const sent = projection([
      ...refs.map(ref => part({ kind: 'user', text: 'Edit this', canvasReferences: [ref] })),
      part({ kind: 'user', text: 'No selection' }),
    ])
    const view = laneViewModel(sent, labels)
    expect(view.items).toEqual([
      { kind: 'user', text: 'Edit this', chips: [{ id: 'canvas-node:second', kind: 'node', label: 'Same name', versionNo: 2 }] },
      { kind: 'user', text: 'Edit this', chips: [{ id: 'canvas-node:second', kind: 'node', label: 'Same name', versionNo: 3 }] },
      { kind: 'user', text: 'No selection' },
    ])
    const media = new Map<LaneCanvasReference, string | null>([[refs[0]!, null], [refs[1]!, 'nomi-local://asset/three']])
    const restored = laneViewModel(sent, { ...labels, canvasMedia: media })
    expect(restored.items[0]).toMatchObject({ chips: [{ versionNo: 2, deleted: true }] })
    expect(restored.items[1]).toMatchObject({ chips: [{ versionNo: 3, cover: 'nomi-local://asset/three' }] })
  })

  it('发出去的用户消息带着附件签；解不出来的文件画「附件不可用」，不消失', () => {
    next = 0
    const display = { url: 'nomi-local://x', fileName: '剧本.txt', contentType: 'text/plain', sizeBytes: 9, kind: 'file' as const }
    const model = laneViewModel(projection([
      { ...part({ kind: 'user', text: '总结这个文件' }), attachments: [{ assetId: 'a1', version: 1, display }, { assetId: 'a2', version: 1 }] } as LanePart,
      part({ kind: 'user', text: '没挂附件' }),
    ]), labels)
    expect(model.items[0]).toEqual({ kind: 'user', text: '总结这个文件', chips: [
      { id: 'a1', kind: 'file', label: '剧本.txt' }, { id: 'a2', kind: 'file', label: '[attachment-unavailable]' }] })
    expect(model.items[1]).toEqual({ kind: 'user', text: '没挂附件' })
  })

  it('S20: selected-only legacy skills keep their chip without claiming verified injection', () => {
    const model = laneViewModel(projection([
      { ...part({ kind: 'user', text: 'selected' }), skillKey: 'old-skill' } as LanePart,
      part({ kind: 'assistant-text', text: 'reply', streaming: false }),
    ]), labels)
    expect(model.items[0]).toMatchObject({ chips: [{ kind: 'skill', label: '[skill:old-skill]' }] })
    expect(model.items[1]).not.toHaveProperty('skill')
  })

  it('refuses a projection whose parts are out of order instead of quietly sorting them', () => {
    // 悄悄排序是今天那把假尺子（`sortedItems()`）的做法。面板上「先做了、后说要做」
    // 在截图里非常像「模型自己顺序乱」，所以这里必须**炸**，不许自己修好。
    const bad = projection([
      { sequence: 1, entrySeq: 1, contentIndex: 0, kind: 'user', text: 'second' },
      { sequence: 0, entrySeq: 0, contentIndex: 0, kind: 'user', text: 'first' },
    ])
    expect(() => laneViewModel(bad, labels)).toThrow(/out of order/)
  })

  it('marks a running tool as running, without a second registry to ask', () => {
    next = 0
    const model = laneViewModel(projection([
      toolRow({ toolCallId: 'c1', toolName: 'append_to_end', args: { content: 'x' }, status: 'in_progress' }),
    ], { running: true }), labels)
    const tool = model.items[0]
    expect(tool.kind === 'tool' && tool.receipt.status).toBe('input-available')
    expect(model.running).toBe(true)
    // 今天这件事要靠 `agentPanelV4PendingTools` 那张易失登记表，冷重启就空。
    // 这里它来自投影本身，所以重启后依然对。
  })

  it('a running tool carries the progress it reports; once settled it is gone', () => {
    const progressAt = (status: NonNullable<ToolCall['status']>) => {
      next = 0
      const item = laneViewModel(projection([toolRow({ toolCallId: 'c1', toolName: 'read_transcript', status, meta: { progressNote: '在听 口播.mp4，约还要 40 秒' } })]), labels).items[0]
      return item.kind === 'tool' ? item.receipt.progress : undefined
    }
    expect(progressAt('in_progress')).toBe('在听 口播.mp4，约还要 40 秒')
    expect(progressAt('completed')).toBeUndefined()
  })

  it('separates a policy denial from a broken tool — they are two different sentences', () => {
    next = 0
    const model = laneViewModel(projection([
      toolRow({ toolCallId: 'c1', toolName: 'append_to_end', args: { content: 'x' }, status: 'failed', text: 'The document is locked.' }),
      part({ kind: 'host-note', noteType: LANE_APPROVAL_NOTE_TYPE,
        data: { toolCallId: 'c1', toolName: 'append_to_end', decision: 'denied', reason: 'The document is locked.' } }),
      toolRow({ toolCallId: 'c2', toolName: 'read_full_text', status: 'failed', text: 'boom' }),
    ]), labels)

    // 「点了不要」显示成「已确认」是真机上出过的 bug（G6 判据④）。denied 与 error
    // 折进同一态，用户就分不出「我拒绝了」和「它坏了」。
    const denied = model.items[0]
    const broken = model.items[1]
    expect(denied.kind === 'tool' && denied.receipt.status).toBe('output-denied')
    expect(broken.kind === 'tool' && broken.receipt.status).toBe('output-error')
  })

  // 2026-09-21 真机抓到的：用户点了 chip 把问题答了，而那一行写着「问你一个问题 ⚠ 失败」。
  // 协议上那次确实是 `allow:false`（没有东西要执行），面板把「没跑」读成了「坏了」。
  it('答完一张提问卡的那一行读作「已回答 · 他的原话」，不是「失败」', () => {
    next = 0
    const model = laneViewModel(projection([
      toolRow({
        toolCallId: 'c1', toolName: 'ask_user',
        args: { questions: [{ question: '要删哪一个？' }] },
        status: 'failed', text: '镜 2 · 推门',
      }),
      part({ kind: 'host-note', noteType: LANE_APPROVAL_NOTE_TYPE,
        data: { toolCallId: 'c1', toolName: 'ask_user', decision: 'answered', reason: '镜 2 · 推门' } }),
    ]), labels)
    const answered = model.items[0]
    expect(answered.kind === 'tool' && answered.receipt.status).toBe('output-denied')
    expect(answered.kind === 'tool' && answered.receipt.answered).toBe(true)
    expect(answered.kind === 'tool' && answered.receipt.label).toBe(labels.answered)
    expect(answered.kind === 'tool' && answered.receipt.summary).toBe('镜 2 · 推门')
  })

  it('他在输入框里打字答的：这一行只说「已回答」，不写成「已拒绝」；他的话在下面那条消息里', () => {
    next = 0
    const model = laneViewModel(projection([
      toolRow({
        toolCallId: 'c1', toolName: 'ask_user',
        args: { questions: [{ question: '要删哪一个？' }] },
        status: 'completed', text: 'He typed his answer instead of using the card. It is the next message.',
      }),
      part({ kind: 'host-note', noteType: LANE_APPROVAL_NOTE_TYPE,
        data: { toolCallId: 'c1', toolName: 'ask_user', decision: 'answered' } }),
    ]), labels)
    expect(model.items[0]).toMatchObject({ kind: 'tool', receipt: { answered: true, label: labels.answered } })
    expect(JSON.stringify(model.items[0])).not.toContain('next message')
  })

  it('does not turn a host note into a second bubble saying the same thing twice', () => {
    next = 0
    const model = laneViewModel(projection([
      part({ kind: 'host-note', noteType: LANE_APPROVAL_NOTE_TYPE,
        data: { toolCallId: 'c1', toolName: 'append_to_end', decision: 'denied', reason: 'Locked.' } }),
      toolRow({ toolCallId: 'c1', toolName: 'append_to_end', status: 'failed', text: 'Locked.' }),
    ]), labels)
    expect(model.items).toHaveLength(1)
    // 拍板过的那一格（`v4-tool-output-denied`）行尾只有「已拒绝」：理由既不进行尾也不进展开体，
    // 它住在用户填它的介入槽里。设计实验室 P6 把这一格接上真投影时，"trailing = 理由 + 展开体 = 理由"
    // 那版当场和基线红了——修投影，不动基线。
    expect(JSON.stringify(model.items).split('Locked.').length - 1).toBe(0)
    const denied = model.items[0]
    expect(denied.kind === 'tool' && denied.receipt.status).toBe('output-denied')
    expect(denied.kind === 'tool' && denied.receipt.trailing).toBeUndefined()
    expect(denied.kind === 'tool' && denied.receipt.output).toBeUndefined()
  })

  it('never invents a bubble for a result whose call it cannot see', () => {
    next = 0
    const model = laneViewModel(projection([
      toolRow({ toolCallId: 'orphan', toolName: 'read_full_text', status: 'completed', text: 'x', meta: { resultOnly: true } }),
    ]), labels)
    // 一条没有起因的结果会让用户以为漏看了什么。安静地多画一行只会把上游的 bug 藏起来。
    expect(model.items).toEqual([])
  })

  // ── G3d · 三行三态的**渲染这一半** ───────────────────────────────────────────
  //
  // 上游那一半（投影产出什么态）在 `tests/agent-runtime/lane-cost.test.mts`。这里问的是
  // 另一个问题：**拿到「不可知」的时候，屏幕上出现的是什么。** 两者分开是因为
  // 「投影说 unknown」和「面板印了一个 0」可以同时成立——中间这一层就是它们分家的地方。
  it('没有的数就缺着，绝不印 0：没聊过、没价目、没写能装多少各是各的', () => {
    next = 0
    const usageIn = (usage: Partial<LaneUsage>) => laneViewModel(projection([], { usage: usageOf(usage) }), labels).usage
    // 还没聊过：圈的两个数都没有，圈就不画。
    const untouched = usageIn({})
    expect(untouched).toEqual({ cost: 'unknown', tidyAt: 80, tidyCost: 'nothing' })
    // 没登记价目：说不知道，不是 $0.0000；占了多少照写。
    const unpriced = usageIn({ cost: UNKNOWN('model-has-no-pricing'), context: contextOf(KNOWN(1_024), { capacity: 4_096 }) })
    expect(unpriced).toMatchObject({ cost: 'unknown', percent: 25, used: '1024t' })
    // 模型没写能装多少：没有百分比，也不拿它编三类各占多少。
    const sizeless = usageIn({ context: contextOf(KNOWN(33_700), { parts: { film: 1, talk: 1, other: 1 } }) })
    expect(sizeless.used).toBe('33700t')
    expect(sizeless.percent).toBeUndefined()
    expect(sizeless.parts).toBeUndefined()
    // 不按 token 计费的模型：花费整行不画，不替它写「免费」。
    expect(usageIn({ cost: { state: 'not-applicable', reason: 'model-is-free' } }).cost).toBeUndefined()
    // 量到的 0 照印：藏掉它等于把「便宜」说成「不知道」。
    expect(usageIn({ cost: KNOWN(0) }).cost).toEqual({ amount: '$0.0000' })
  })

  it('百分比最多 100；三类加起来正好等于它', () => {
    next = 0
    const contextIn = (tokens: number, overrides: Partial<LaneContextUsage>) =>
      laneViewModel(projection([], { usage: usageOf({ context: contextOf(KNOWN(tokens), overrides) }) }), labels).usage
    expect(contextIn(131_000, { capacity: 128_000, full: true })).toMatchObject({ percent: 100, full: true })
    const shared = contextIn(62_000, { capacity: 100_000, parts: { film: 1, talk: 1, other: 1 } })
    expect(shared.percent).toBe(62)
    expect(shared.parts!.film + shared.parts!.talk + shared.parts!.other).toBe(62)
    expect(contextIn(12_000, { capacity: 100_000, estimated: true })).toMatchObject({ percent: 12, estimated: true })
  })

  it('maps a known capability alias to its icon family, and refuses to guess for an unknown one', () => {
    next = 0
    const model = laneViewModel(projection([
      toolRow({ toolCallId: 'c1', toolName: 'read_full_text', status: 'pending' }),
      toolRow({ toolCallId: 'c2', toolName: 'not_a_registered_alias', status: 'pending' }),
    ]), labels)
    expect(model.items[0].kind === 'tool' && model.items[0].receipt.action).toBe('document')
    // 猜一个具体 icon 会在收据上印一个我们没量过的断言。
    expect(model.items[1].kind === 'tool' && model.items[1].receipt.action).toBe('write')
  })

  it('takes every visible word from the caller, so no UI string is born in this layer', () => {
    next = 0
    const model = laneViewModel(projection([
      part({ kind: 'thinking', text: 'hm', streaming: true }),
      toolRow({ toolCallId: 'c1', toolName: 'read_full_text', status: 'pending' }),
    ]), labels)
    expect(model.items[0].kind === 'thinking' && model.items[0].label).toBe('[thinking]')
    expect(model.items[1].kind === 'tool' && model.items[1].receipt.label).toBe('[read_full_text]')
  })

  it('says “retrying 2/4” while pi is backing off, and says nothing at all when it is not', () => {
    // 这条守的是用户那边最贵的一个体感：一次 429 或网络抖动今天长成「它卡住了」——
    // 面板既不动也不报错，而底下 pi 正在 1s / 2s / 4s 地退避。三个数字上屏之后，
    // 同一件事变成一句「正在重试 2/4」，用户知道该等还是该按停。
    next = 0
    const retrying = laneViewModel(projection([
      part({ kind: 'user', text: 'Say something.' }),
    ], { running: true, retry: { attempt: 2, maxAttempts: 4, nextAttemptAt: 1_757_000_000_000 } }), labels)
    expect(retrying.retry).toEqual({ attempt: 2, maxAttempts: 4, nextAttemptAt: 1_757_000_000_000 })

    // 阳性对照：**缺失 = 没在重试**，不是重试了 0 次。一个恒存在的「重试 0/4」
    // 会把「一切正常」说成「它在挣扎」，那比不显示更糟。
    next = 0
    const calm = laneViewModel(projection([part({ kind: 'user', text: 'Say something.' })], { running: true }), labels)
    expect(calm.retry).toBeUndefined()
  })

  it('reports a streaming assistant part as streaming, so the cursor is real and not a timer', () => {
    next = 0
    const model = laneViewModel(projection([
      part({ kind: 'assistant-text', text: 'Half a sen', streaming: true }),
    ], { running: true }), labels)
    expect(model.items[0].kind === 'assistant' && model.items[0].status).toBe('streaming')
  })
})

describe('审批（阶段 3a）', () => {
  const NOTE = (decision: string, reason?: string) => ({
    sequence: 0, entrySeq: 1, contentIndex: 0, kind: 'host-note' as const,
    noteType: LANE_APPROVAL_NOTE_TYPE,
    data: { toolCallId: 'call-1', toolName: 'append_to_end', decision, ...(reason ? { reason } : {}) },
  })
  const CALL = {
    sequence: 1, entrySeq: 2, contentIndex: 0, kind: 'tool' as const,
    toolCall: { toolCallId: 'call-1', title: 'append_to_end', name: 'append_to_end', kind: 'other' as const, status: 'pending' as const, rawInput: {} },
  }
  const RESULT = {
    sequence: 1, entrySeq: 2, contentIndex: 0, kind: 'tool' as const,
    toolCall: {
      toolCallId: 'call-1', title: 'append_to_end', name: 'append_to_end', kind: 'other' as const, status: 'failed' as const, rawInput: {},
      content: [{ type: 'content' as const, content: { type: 'text' as const, text: 'no' } }],
    },
  }

  it.each(['denied', 'denied-by-policy', 'cancelled'])(
    '%s 的收据画成「被拒了」，不是「坏了」——三种拒收在用户那里都不是工具故障',
    (decision) => {
      const model = laneViewModel(
        projection([NOTE(decision, 'nope'), RESULT]),
        labels,
      )
      const tool = model.items.find((item) => item.kind === 'tool')
      expect(tool?.kind === 'tool' && tool.receipt.status).toBe('output-denied')
    },
  )

  it('半路断掉的不写「已拒绝」：没人拒过它', () => {
    const trailing = (decision: string) => {
      const tool = laneViewModel(projection([NOTE(decision, 'nope'), RESULT]), labels).items.find((item) => item.kind === 'tool')
      return tool?.kind === 'tool' && tool.receipt.trailing
    }
    expect([trailing('cancelled'), trailing('denied')]).toEqual([labels.interrupted, undefined])
  })

  it('他按了停：那一行写「中断」，不写「失败」', () => {
    const stopped = { ...RESULT, toolCall: { ...RESULT.toolCall, _meta: { nomi: { failure: { code: 'capability_cancelled' as const } } } } }
    const tool = laneViewModel(projection([stopped]), labels).items.find((item) => item.kind === 'tool')
    expect(tool?.kind === 'tool' && tool.receipt).toMatchObject({ trailing: labels.interrupted })
  })

  it('放行的记录不改收据的状态：它没被拒，它只是被批准了', () => {
    const model = laneViewModel(
      projection([NOTE('granted-once'), { ...RESULT, toolCall: { ...RESULT.toolCall, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'ok' } }] } }]),
      labels,
    )
    const tool = model.items.find((item) => item.kind === 'tool')
    expect(tool?.kind === 'tool' && tool.receipt.status).toBe('output-available')
  })

  it('等待中的卡不进流里的任何一行——它住在介入槽，滚上去就没了那才是 bug', () => {
    const pending = {
      toolCallId: 'call-1', toolName: 'append_to_end', args: { content: 'x' },
      effectClass: 'reversible_local' as const, grantable: true, pendingCount: 1,
    }
    const model = laneViewModel(projection([CALL], { pending }), labels)
    expect(model.items.filter((item) => item.kind === 'tool')).toHaveLength(1)
    expect(model.pending).toBe(pending)
    expect(laneInterventionSource(pending)).toEqual({
      toolName: 'append_to_end', args: { content: 'x' }, effectClass: 'reversible_local', pendingCount: 1,
    })
  })
})


describe('thinking content is not status metadata', () => {
  it.each([true, false])('keeps long reasoning in a collapsible body (streaming=%s)', (streaming) => {
    const text = 'I need to check the canvas before delivering. '.repeat(100)
    const model = laneViewModel(projection([
      part({ kind: 'user', text: '查看画布' }),
      part({ kind: 'thinking', text, streaming }),
      part({ kind: 'assistant-text', text: '已完成。', streaming: false }),
    ]), labels)
    expect(model.items[1]).toEqual({ kind: 'thinking', label: '[thinking]', meta: '', text, streaming })
    expect(model.items.map((item) => item.kind)).toEqual(['user', 'thinking', 'assistant'])
  })
})


it('R03 preserves a tool row identity when its result settles', () => {
  const call = { ...toolRow({ toolCallId: 'stable-call', toolName: 'read_script', args: { scope: 'full' }, status: 'in_progress' }), entryId: 'native-assistant' } as LanePart
  const settled = call.kind === 'tool'
    ? { ...call, toolCall: { ...call.toolCall, status: 'completed' as const, content: [{ type: 'content' as const, content: { type: 'text' as const, text: 'read' } }] } }
    : call
  expect(laneViewModel(projection([settled]), labels).items[0].identity)
    .toBe(laneViewModel(projection([call]), labels).items[0].identity)
})

describe('laneViewModel · 工具卡与失败行不摆原始内容', () => {
  const OP = 'op-4f2a9c1e-7b3d-4e8a-9c21-0d5e6f7a8b9c'
  const run = (resultText: string, args: unknown = { operationId: OP, modelKey: 'apimart/gpt-image-1', prompt: '雨夜街口' }) => {
    next = 0
    return laneViewModel(projection([
      toolRow({ toolCallId: 't1', toolName: 'generate', args, status: 'completed', text: resultText }),
    ]), labels).items[0] as Extract<ReturnType<typeof laneViewModel>['items'][number], { kind: 'tool' }>
  }

  it('reported case: 入参不进展开体（带 op id 与供应商路由键）', () => {
    const { receipt } = run('Done.')
    expect((receipt as Record<string, unknown>).input).toBeUndefined()
    expect(JSON.stringify(receipt)).not.toContain(OP)
    expect(JSON.stringify(receipt)).not.toContain('apimart/')
  })

  it('reported case: 成功回包是给模型读的，不进展开体（JSON 信封 / 带 id 的散文 / 英文 User sees 尾巴一律不印）', () => {
    for (const text of [
      JSON.stringify({ text: '已提交 2 张。', operationId: OP, providerId: 'apimart' }),
      `{"operationId":"${OP}","model":"apimart/gpt-image-1"}`,
      `已提交，任务 ${OP}`,
      '路由 kie/veo3-fast 已受理',
      'Applied append to the document. User sees: The document now contains the new text; the user can undo it with Cmd+Z.',
    ]) expect(run(text).receipt.output, text).toBeUndefined()
  })

  it('reported case: 助手回合带回的服务商报文走 assistantFailure，原文不进 reason', () => {
    next = 0
    const raw = '{"error":{"message":"bad","type":"invalid_request_error"}} [nomi-classified: server error]'
    const items = laneViewModel(projection([part({ kind: 'error', text: raw })]), { ...labels, assistantFailure: () => '[人话]' }).items
    expect(items).toEqual([{ kind: 'error', reason: '[人话]', raw }])
  })

  it('已被自动重试化解的错误不画红卡：一行灰字（recovered），原文不进 reason；pi 判的瞬时标记传给 assistantFailure', () => {
    next = 0
    const seen: Array<boolean | undefined> = []
    const withLabels = { ...labels, assistantFailure: (_text: string, facts?: { transient?: boolean }) => { seen.push(facts?.transient); return '[网络]' } }
    const healed = laneViewModel(projection([part({ kind: 'error', text: 'Connection error.', recovered: true })]), withLabels).items
    expect(healed).toEqual([{ kind: 'error', reason: '[已自动重试]', recovered: true, raw: 'Connection error.' }])
    expect(seen).toEqual([])
    const live = laneViewModel(projection([part({ kind: 'error', text: 'Connection error.', transient: true })]), withLabels).items
    expect(live).toEqual([{ kind: 'error', reason: '[网络]', raw: 'Connection error.', transient: true }])
    expect(seen).toEqual([true])
  })

  // NF-1001-0003 / NF-1001-0004 / NF-0928-0003：看门狗 / pi 自己判的那几类，事实一路带到 assistantFailure，且挂在条目上（日志 effect 据此不记「认不出」）。
  it('fault 事实原样交给 assistantFailure 并留在条目上', () => {
    next = 0
    const facts: unknown[] = []
    const withLabels = { ...labels, assistantFailure: (_text: string, given?: unknown) => { facts.push(given); return '[人话]' } }
    const fault = { kind: 'model-timeout', phase: 'first-token', seconds: 300 } as const
    const items = laneViewModel(projection([part({ kind: 'error', text: 'Nomi model first-token timeout after 300000ms', transient: true, fault })]), withLabels).items
    expect(items).toEqual([{ kind: 'error', reason: '[人话]', raw: 'Nomi model first-token timeout after 300000ms', transient: true, fault }])
    expect(facts).toEqual([{ transient: true, fault }])
  })

  it('projects sanitized fallback for native tool errors without failure envelope and shows an old transcript page-gate refusal as a plain failed row', () => {
    next = 0
    const syntheticHomePath = `${'/User'}${'s'}/dev/private/file.ts`
    const nativeToolError = toolRow({
      toolCallId: 'native-1',
      toolName: 'read',
      status: 'failed',
      text: `ENOENT: no such file or directory, open '${syntheticHomePath}'`,
    })
    const nativeView = laneViewModel(projection([nativeToolError]), labels)
    const nativeToolRow = nativeView.items.find(item => item.kind === 'tool')
    expect(nativeToolRow).toBeDefined()
    if (nativeToolRow?.kind !== 'tool') throw new Error('missing native tool row')
    expect(nativeToolRow.receipt.status).toBe('output-error')
    expect(nativeToolRow.receipt.summary).toBeTruthy()
    expect(nativeToolRow.receipt.summary).not.toContain(syntheticHomePath)
    expect(nativeToolRow.receipt.failure?.code).toBe('tool_execution_failed')

    const deniedResult = toolRow({
      toolCallId: 'denied-1',
      toolName: 'move_clips',
      status: 'failed',
      text: 'surface_authority_denied: This action requires the preview surface.',
    })
    const deniedView = laneViewModel(projection([deniedResult]), labels)
    const deniedToolRow = deniedView.items.find(item => item.kind === 'tool')
    expect(deniedToolRow).toMatchObject({ kind: 'tool', receipt: { status: 'output-error' } })
    // 这个码已经删了；老转录信封里还带着它，面板说通用的那句本地话，不把码印给创作者。
    expect(laneToolFailureSummary((key) => key, { code: 'surface_authority_denied', recoveryAction: 'feedback' }))
      .toBe('agentToolFailure.unknown')
  })
})

describe('这一轮有图型号没看到', () => {
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
  const reply = (extra: Record<string, unknown>) => ({ role: 'assistant', api: 'openai-completions', provider: 'f', model: 'f', usage,
    content: [{ type: 'text', text: '好' }], stopReason: 'stop', timestamp: 1, ...extra })
  const said = { role: 'user', content: '看看', timestamp: 1 }
  const view = (...messages: unknown[]) => laneViewModel(projectLaneSnapshot({
    lane: 'main', tipId: 'tip', operation: null, queues: [], faulted: false,
    configuration: { model: { provider: 'f', modelId: 'f' }, thinkingLevel: 'off', activeToolNames: [] },
    stats: { messageCount: messages.length, usage },
    transcript: messages.map((message, seq) => ({ type: 'message', id: String(seq), parentId: null, seq, timestamp: seq, message })),
  } as never, { pricing: 'unpriced', supportedThinkingLevels: ['off'] }), labels).items
    .flatMap((item) => item.kind === 'assistant' ? [item.picturesUnseen] : [])

  it('服务商退了图：写在那一轮的回答上，别的轮没有', () => {
    const refused = reply({ diagnostics: [{ type: 'nomi.pictures-refused', timestamp: 1 }] })
    expect(view(said, refused, said, reply({}))).toEqual(['refused', undefined])
  })

  it('退图记在先调工具的那一步上：仍只写一次，写在这一轮最后那句回答上', () => {
    const called = reply({ content: [{ type: 'toolCall', id: 'r1', name: 'canvas_read', arguments: {} }], stopReason: 'toolUse',
      diagnostics: [{ type: 'nomi.pictures-refused', timestamp: 1 }] })
    const result = { role: 'toolResult', toolCallId: 'r1', toolName: 'canvas_read', isError: false, timestamp: 1, content: [{ type: 'text', text: 'ok' }] }
    expect(view(said, called, result, reply({}))).toEqual(['refused'])
  })

  it('读了图而型号看不了：同样写在那一轮的回答上', () => {
    const called = reply({ content: [{ type: 'toolCall', id: 'r1', name: 'read', arguments: { path: 'a.png' } }], stopReason: 'toolUse' })
    const result = { role: 'toolResult', toolCallId: 'r1', toolName: 'read', isError: false, timestamp: 1,
      content: [{ type: 'text', text: 'Read image file [image/png]' }], details: { imageUnsupportedByModel: 'blind' } }
    expect(view(said, called, result, reply({}))).toEqual(['unsupported'])
  })
})
