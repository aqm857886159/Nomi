import { describe, expect, it } from 'vitest'
import { laneToolMetaOf } from './laneContracts'
import type { LaneMessageEntry, LaneSnapshot } from './laneSnapshotTypes'
import { isContextOverflow, isRetryableAssistantError, type AssistantMessage, type JsonValue } from '@earendil-works/pi-ai'
import { projectLaneSnapshot, trimLaneProjectionForIpc, type LaneModelFacts } from './laneProjection'
import { LANE_VENDOR_FAILURE_DIAGNOSTIC } from './laneAssistantFault'

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }

describe('assistant links to drafted cards', () => {
  const facts: LaneModelFacts = { pricing: 'unpriced', supportedThinkingLevels: ['off'] }
  const cards = ['anchor-1', 'anchor-2', 'shot-1', 'shot-2', 'shot-3', 'shot-4']
    .map((shotId, index) => ({ shotId, nodeId: 'canvas-' + index }))
  const links = (key: 'shotId' | 'nodeId') => cards.map(card => '[card](nomi:canvas/' + card[key] + ')').join(' ')
  const receipt = (nodes: typeof cards) => ({ canvasLanding: { state: 'placed', nodes, shotCount: nodes.length } })
  const result = (details: JsonValue, toolName = 'add_shots', isError = false): LaneMessageEntry['message'] => ({
    role: 'toolResult', toolCallId: toolName, toolName, isError, content: [], details, timestamp: 1,
  })
  const reply = (text: string): AssistantMessage => ({
    role: 'assistant', api: 'openai-completions', provider: 'fixture', model: 'fixture', usage,
    content: [{ type: 'text', text }], stopReason: 'stop', timestamp: 1,
  })
  const lane = (...messages: LaneMessageEntry['message'][]): LaneSnapshot => ({
    lane: 'main', tipId: 'tip', operation: null, queues: [], faulted: false,
    configuration: { model: { provider: 'fixture', modelId: 'fixture' }, thinkingLevel: 'off', activeToolNames: [] },
    stats: { messageCount: messages.length, usage },
    transcript: messages.map((message, seq) => ({ type: 'message', id: String(seq), parentId: null, seq, timestamp: seq, message })),
  })

  it('uses the same six confirmed nodes for a streaming reply and replay, independent of receipt order', () => {
    const tools = [result(receipt(cards.slice(0, 2)), 'add_anchors'), result(receipt([...cards].reverse()))]
    const answer = reply(links('shotId'))
    const live = lane(...tools)
    const streaming = { ...live, operation: { runningTools: [], streamingMessage: answer } }
    for (const snapshot of [streaming, lane(...tools, answer)]) {
      const view = trimLaneProjectionForIpc(projectLaneSnapshot(snapshot, facts))
      expect(view.parts.at(-1)).toMatchObject({ kind: 'assistant-text', text: links('nodeId') })
    }
    expect(answer.content[0]).toMatchObject({ text: links('shotId') })
  })

  it('keeps ambiguous, unconfirmed and other-turn links untouched, even when draft names repeat', () => {
    const id = '[one](nomi:canvas/shot-1)'
    const other = '[two](nomi:canvas/shot-2)'
    const direct = '[card](nomi:canvas/canvas-2) [cut](nomi:clip/shot-2)'
    const view = projectLaneSnapshot(lane(
      result({ revised: [receipt(cards.slice(2, 4)), receipt([{ shotId: 'shot-1', nodeId: 'elsewhere' }])] }, 'update_shots'),
      result(receipt(cards), 'add_anchors', true),
      reply([id, other, direct, '[unknown](nomi:canvas/shot-3)'].join(' ')),
      { role: 'user', content: other, timestamp: 2 }, reply(other),
    ), facts)
    expect(view.parts.slice(-3)).toMatchObject([
      { kind: 'assistant-text', text: id + ' [two](nomi:canvas/canvas-3) ' + direct + ' [unknown](nomi:canvas/shot-3)' },
      { kind: 'user', text: other }, { kind: 'assistant-text', text: other },
    ])
  })
})

describe('lane provider failure visibility', () => {
  it('retains a settled provider error even when the assistant produced no content', () => {
    const snapshot: LaneSnapshot = {
      lane: 'main', tipId: 'failed', operation: null, queues: [], faulted: false,
      configuration: { model: { provider: 'fixture', modelId: 'fixture' }, thinkingLevel: 'off', activeToolNames: [] },
      stats: { messageCount: 1, usage },
      transcript: [{ id: 'failed', parentId: null, seq: 1, timestamp: 1, type: 'message', message: {
        role: 'assistant', content: [], api: 'openai-completions', provider: 'fixture', model: 'fixture',
        usage, stopReason: 'error', errorMessage: 'Connection closed before a response.', timestamp: 1,
      } }],
    }
    const projection = projectLaneSnapshot(snapshot, { pricing: 'unpriced', supportedThinkingLevels: ['off'] })
    expect(projection.parts).toEqual([{
      kind: 'error', text: 'Connection closed before a response.', entryId: 'failed', sequence: 0, entrySeq: 1, contentIndex: 0,
    }])
    expect(projection.running).toBe(false)
  })
})

describe('lane provider failure: transient / recovered', () => {
  const facts = { pricing: 'unpriced' as const, supportedThinkingLevels: ['off' as const], isTransientError: isRetryableAssistantError }
  type Entry = LaneSnapshot['transcript'][number]
  const assistant = (id: string, seq: number, extra: Record<string, unknown>): Entry => ({ id, parentId: null, seq, timestamp: seq, type: 'message' as const, message: {
    role: 'assistant' as const, content: [], api: 'openai-completions', provider: 'fixture', model: 'fixture', usage, timestamp: seq, ...extra } } as unknown as Entry)
  const user = (id: string, seq: number): Entry => ({ id, parentId: null, seq, timestamp: seq, type: 'message' as const, message: { role: 'user' as const, content: 'hi', timestamp: seq } } as Entry)
  const lane = (transcript: LaneSnapshot['transcript']): LaneSnapshot => ({
    lane: 'main', tipId: 'tip', operation: null, queues: [], faulted: false,
    configuration: { model: { provider: 'fixture', modelId: 'fixture' }, thinkingLevel: 'off', activeToolNames: [] },
    stats: { messageCount: transcript.length, usage }, transcript })
  const errors = (transcript: LaneSnapshot['transcript']) => projectLaneSnapshot(lane(transcript), facts).parts.filter((part) => part.kind === 'error')

  it('marks a dropped connection transient via pi, and a plain failure not', () => {
    const [connection] = errors([user('u', 1), assistant('e', 2, { stopReason: 'error', errorMessage: 'Connection error.' })])
    expect(connection).toMatchObject({ kind: 'error', transient: true })
    const [plain] = errors([user('u', 1), assistant('e', 2, { stopReason: 'error', errorMessage: 'Invalid schema for tool x' })])
    expect(plain).not.toHaveProperty('transient')
  })

  // NF-0928-0003 / NF-1001-0003 / NF-1001-0004：报障原文在投影这一层认成事实；服务商溢出原话靠宿主喂的 pi `isContextOverflow`。
  it('turns the watchdog / pi failures from the field reports into a fault, and leaves vendor text alone', () => {
    const fault = (errorMessage: string, extra: Partial<LaneModelFacts> = {}) =>
      projectLaneSnapshot(lane([user('u', 1), assistant('e', 2, { stopReason: 'error', errorMessage })]), { ...facts, ...extra })
        .parts.find((part) => part.kind === 'error')
    expect(fault('Nomi model idle timeout after 120000ms')).toMatchObject({ transient: true, fault: { kind: 'model-timeout', phase: 'idle', seconds: 120 } })
    expect(fault('Stream ended without finish_reason')).toMatchObject({ transient: true, fault: { kind: 'stream-cut' } })
    expect(fault('Assistant request exceeded the context window')).toMatchObject({ fault: { kind: 'context-overflow' } })
    expect(fault('Your input exceeds the context window of this model', { isContextOverflow: (m: AssistantMessage) => isContextOverflow(m) })).toMatchObject({ fault: { kind: 'context-overflow' } })
    expect(fault('Connection error.')).not.toHaveProperty('fault')
  })

  it('an error followed by a settled assistant reply in the same turn is recovered', () => {
    const [failure] = errors([user('u', 1), assistant('e', 2, { stopReason: 'error', errorMessage: 'Connection error.' }),
      assistant('ok', 3, { stopReason: 'stop', content: [{ type: 'text', text: 'done' }] })])
    expect(failure).toMatchObject({ kind: 'error', recovered: true })
  })

  it('two errors in a row followed by success: both are recovered', () => {
    const found = errors([user('u', 1), assistant('e1', 2, { stopReason: 'error', errorMessage: 'Connection error.' }),
      assistant('e2', 3, { stopReason: 'error', errorMessage: 'Request timed out.' }), assistant('ok', 4, { stopReason: 'stop' })])
    expect(found).toHaveLength(2)
    for (const failure of found) expect(failure).toMatchObject({ recovered: true })
  })

  it('an error with nothing after it stays an error, and a reply in the NEXT turn does not heal it', () => {
    const [last] = errors([user('u', 1), assistant('e', 2, { stopReason: 'error', errorMessage: 'Connection error.' })])
    expect(last).not.toHaveProperty('recovered')
    const [old] = errors([user('u', 1), assistant('e', 2, { stopReason: 'error', errorMessage: 'Connection error.' }),
      user('u2', 3), assistant('ok', 4, { stopReason: 'stop' })])
    expect(old).not.toHaveProperty('recovered')
  })

  // 2026-12-16 真窗（429 每次都回、自动重试 4 次全失败）：这一轮收场后面板上叠着 4 张一模一样的红条。重试中前几次是灰字，
  // 收场那一刻又全变回红条——同一件事前后说法不一。后面还接着下一次尝试的那次失败就是「已自动重试」，整轮只剩最后那次是失败。
  it('every retry fails: only the last error stands, the earlier attempts read as retried', () => {
    const found = errors([user('u', 1), assistant('e1', 2, { stopReason: 'error', errorMessage: '429 Rate limit reached for requests' }),
      assistant('e2', 3, { stopReason: 'error', errorMessage: '429 Rate limit reached for requests' }),
      assistant('e3', 4, { stopReason: 'error', errorMessage: '429 Rate limit reached for requests' })])
    expect(found.map((failure) => Boolean(failure.kind === 'error' && failure.recovered))).toEqual([true, true, false])
  })

  it('a user stop (aborted) after the error is not a recovery', () => {
    const [failure] = errors([user('u', 1), assistant('e', 2, { stopReason: 'error', errorMessage: 'Connection error.' }),
      assistant('stopped', 3, { stopReason: 'aborted' })])
    expect(failure).not.toHaveProperty('recovered')
  })

  it('a streaming retry in flight counts as recovered', () => {
    const snapshot = lane([user('u', 1), assistant('e', 2, { stopReason: 'error', errorMessage: 'Connection error.' })])
    const streaming = { ...snapshot, operation: { status: 'open', runningTools: [], streamingMessage: (assistant('s', 3, { stopReason: 'stop' }) as { message: unknown }).message } } as unknown as LaneSnapshot
    const [failure] = projectLaneSnapshot(streaming, facts).parts.filter((part) => part.kind === 'error')
    expect(failure).toMatchObject({ recovered: true })
  })

  // 2026-10-27：上游 HTTP 失败的结构化载荷由主进程按这一次调用的传输事实铸好，挂在 pi 的 diagnostics 上（laneModelProvider）。
  // 错误段文字取它；瞬时 / 故障两样事实照旧只读 pi 的 errorMessage 与 pi 自己的判据。
  it('takes the error text from the vendor-failure diagnostic when present, and keeps the pi facts on errorMessage', () => {
    const payload = 'NOMI_VENDOR_ERR_B64::e30=:: （HTTP 503）busy'
    const [annotated] = errors([user('u', 1), assistant('e', 2, { stopReason: 'error', errorMessage: '503: {"error":{"message":"busy"}}',
      diagnostics: [{ type: 'provider_transport_failure', timestamp: 2, details: { message: 'not ours' } },
        { type: LANE_VENDOR_FAILURE_DIAGNOSTIC, timestamp: 2, details: { message: payload } }] })])
    expect(annotated).toMatchObject({ kind: 'error', text: payload, transient: true })
    // 本卡之前落盘的转录（没有诊断）：照旧是 pi 的展示串，不回填。
    const [legacy] = errors([user('u', 1), assistant('e', 2, { stopReason: 'error', errorMessage: '404: {"error":{"code":"model_not_found"}}' })])
    expect(legacy).toMatchObject({ kind: 'error', text: '404: {"error":{"code":"model_not_found"}}' })
    // 诊断里没有可用的文字（空串 / 不是字符串）：退回 errorMessage，不给空错误段。
    const [empty] = errors([user('u', 1), assistant('e', 2, { stopReason: 'error', errorMessage: 'Connection error.',
      diagnostics: [{ type: LANE_VENDOR_FAILURE_DIAGNOSTIC, timestamp: 2, details: { message: ' ' } }] })])
    expect(empty).toMatchObject({ text: 'Connection error.', transient: true })
  })
})

describe('lane skill provenance', () => {
  /**
   * 技能是「这一轮按哪套方法做」的唯一开关，而它**已经**随消息落盘
   * （`LaneInputMessage.details.skillKey`，pi 的自定义消息扩展）。这条钉的是「投影不许把它丢掉」：
   * 丢掉之后面板只能靠「当前选中的技能」去猜，而那会把今天选的技能追认到昨天那句话上。
   */
  function laneWith(messages: LaneSnapshot['transcript']): LaneSnapshot {
    return {
      lane: 'main', tipId: 'tip', operation: null, queues: [], faulted: false,
      configuration: { model: { provider: 'fixture', modelId: 'fixture' }, thinkingLevel: 'off', activeToolNames: [] },
      stats: { messageCount: messages.length, usage },
      transcript: messages,
    }
  }

  const input = (seq: number, content: string, context: Record<string, unknown>): LaneSnapshot['transcript'][number] => ({
    id: `e${seq}`, parentId: null, seq, timestamp: seq, type: 'message',
    message: { role: 'custom', customType: 'nomi.input', content, display: true, timestamp: seq, details: context },
  } as unknown as LaneSnapshot['transcript'][number])

  it('说这句话时在片子里选着哪一段，跟着这句话一起留着；选了好几段、站在画布上就没有', () => {
    const about = (target: Record<string, unknown>) => {
      const [part] = projectLaneSnapshot(laneWith([input(1, '短一秒', { target })]), { pricing: 'unpriced', supportedThinkingLevels: ['off'] }).parts
      return part?.kind === 'user' ? part.aboutClipId : 'not a user line'
    }
    expect(about({ kind: 'timeline', clipIds: ['shot-9'] })).toBe('shot-9')
    expect(about({ kind: 'timeline', clipIds: ['shot-9', 'shot-10'] })).toBeUndefined()
    expect(about({ kind: 'timeline', clipIds: [] })).toBeUndefined()
    expect(about({ kind: 'canvas', nodeIds: ['shot-9'] })).toBeUndefined()
  })

  it('keeps queued targets out of the active transcript projection', () => {
    const storyboardTarget = { projectId: 'p', sourceDocumentId: 'a', sourceDocumentRevision: 3,
      sourceDocumentContentHash: 'h', targetKind: 'storyboard', requestId: 'request-a', plans: [] }
    const lane: LaneSnapshot = {
      ...laneWith([input(1, 'A', { storyboardTarget })]),
      queues: [{ entryId: 'queued-b', kind: 'followUp', message: { role: 'custom', customType: 'nomi.input', content: 'B', display: true, timestamp: 2,
        details: { approvalPolicy: { mode: 'request' }, storyboardTarget: { ...storyboardTarget, sourceDocumentId: 'b' } } } }] as unknown as LaneSnapshot['queues'],
    }
    const projection = projectLaneSnapshot(lane, { pricing: 'unpriced', supportedThinkingLevels: ['off'] })
    expect(projection.parts).toHaveLength(1)
    expect(projection.parts[0]).toMatchObject({ kind: 'user', storyboardTarget })
    expect(projection.queues[0].intent?.storyboardTarget?.sourceDocumentId).toBe('b')
  })

  it('carries the skill recorded on that very message, and nothing when it had none', () => {
    const projection = projectLaneSnapshot(laneWith([
      input(1, '拆分镜。', { approvalPolicy: { mode: 'request' }, skillKey: 'workbench.storyboard.planner' }),
      input(2, '再来一句。', { approvalPolicy: { mode: 'request' } }),
    ]), { pricing: 'unpriced', supportedThinkingLevels: ['off'] })
    expect(projection.parts.map((part) => part.kind === 'user' ? part.skillKey : 'not-user'))
      .toEqual(['workbench.storyboard.planner', undefined])
  })
})

describe('lane user attachments', () => {
  const laneWith = (messages: LaneSnapshot['transcript']): LaneSnapshot => ({
    lane: 'main', tipId: 'tip', operation: null, queues: [], faulted: false,
    configuration: { model: { provider: 'fixture', modelId: 'fixture' }, thinkingLevel: 'off', activeToolNames: [] },
    stats: { messageCount: messages.length, usage }, transcript: messages,
  })
  const input = (seq: number, content: string, context: Record<string, unknown>): LaneSnapshot['transcript'][number] => ({
    id: `e${seq}`, parentId: null, seq, timestamp: seq, type: 'message',
    message: { role: 'custom', customType: 'nomi.input', content, display: true, timestamp: seq, details: context },
  } as unknown as LaneSnapshot['transcript'][number])
  const policy = { mode: 'request' }
  const facts = { pricing: 'unpriced' as const, supportedThinkingLevels: ['off' as const] }
  const display = { url: 'nomi-local://a', fileName: '剧本.txt', contentType: 'text/plain', sizeBytes: 12, kind: 'file' as const }

  it('reprojects only the sent canvas subjects from a reopened transcript, including explicit exclusions', () => {
    const canvasResult = { resultId: 'version-b2', versionNo: 2 }
    const handle = {
      kind: 'canvasNode', id: 'canvas-node:b', targetId: 'b', revision: '7', intentRole: 'subject',
      locator: { type: 'canvasSelection', nodeIds: ['b'] }, canvasResult,
      display: { title: 'Same name', posterUrl: 'nomi-local://private/poster' }, extensions: { body: 'private text' },
    }
    const handles = [
      { ...handle, id: 'canvas-node:a', targetId: 'a', intentRole: 'source' },
      handle,
      { ...handle, id: 'canvas-node:c', targetId: 'c' },
    ]
    const context = { approvalPolicy: policy, target: { kind: 'canvas', nodeIds: ['a', 'b'] }, contextSnapshot: { version: 1, handles } }
    const transcript = [
      input(1, 'Edit this', context),
      input(2, 'No selection', { ...context, target: { kind: 'canvas', nodeIds: [] } }),
      input(3, 'Legacy', { approvalPolicy: policy }),
    ]
    for (const loaded of [
      projectLaneSnapshot(laneWith(transcript), facts),
      projectLaneSnapshot(laneWith(structuredClone(transcript)), facts),
      projectLaneSnapshot(laneWith([]), facts, undefined, { entries: structuredClone(transcript), previousInputId: undefined, previousDraftCards: new Map() }),
    ]) {
      const { parts } = trimLaneProjectionForIpc(loaded)
      expect(parts[0]).toMatchObject({ kind: 'user', canvasReferences: [{ targetId: 'b', title: 'Same name', canvasResult }] })
      expect(parts[1]).not.toHaveProperty('canvasReferences')
      expect(parts[2]).not.toHaveProperty('canvasReferences')
      expect(JSON.stringify(parts)).not.toMatch(/private text|nomi-local|contextSnapshot/)
    }
  })

  it('an attached file stays on the user segment that carried it — and only that one', () => {
    const projection = projectLaneSnapshot(laneWith([
      input(1, '总结这个文件', { approvalPolicy: policy, attachments: [{ assetId: 'asset-1', version: 1 }] }),
      input(2, '再来一句', { approvalPolicy: policy }),
    ]), facts, undefined, undefined,
    (claims) => claims.map(claim => ({ ...claim, display })))
    const users = projection.parts.filter(part => part.kind === 'user')
    expect(users.map(part => part.kind === 'user' ? part.attachments : 'x')).toEqual([[{ assetId: 'asset-1', version: 1, display }], undefined])
  })

  it('a claim the host cannot resolve is still shown as attached (no silent disappearance)', () => {
    const projection = projectLaneSnapshot(laneWith([input(1, 'x', { approvalPolicy: policy, attachments: [{ assetId: 'gone', version: 2 }] })]), facts)
    expect(projection.parts[0]).toMatchObject({ kind: 'user', attachments: [{ assetId: 'gone', version: 2 }] })
    expect((projection.parts[0] as unknown as { attachments: Array<{ display?: unknown }> }).attachments[0].display).toBeUndefined()
  })
})

describe('lane stop visibility', () => {
  /**
   * 用户点「停止」时模型还一个字都没吐出来是**常态**（真实会话 2026-09-12 的 5 次停止全是这个形状：
   * `stopReason:'aborted'` + `content: []`）。从前 `pushAssistantParts` 只按 `content` 逐项发段，
   * 空内容就一段都没有——面板上停止**不留任何痕迹**，用户只能判断成「没停下来」。
   * 停止的回执不是正文的一个属性，是这一回合本身的终局。
   */
  function abortedLane(content: unknown[]): LaneSnapshot {
    return {
      lane: 'main', tipId: 'stopped', operation: null, queues: [], faulted: false,
      configuration: { model: { provider: 'fixture', modelId: 'fixture' }, thinkingLevel: 'off', activeToolNames: [] },
      stats: { messageCount: 1, usage },
      transcript: [{ id: 'stopped', parentId: null, seq: 1, timestamp: 1, type: 'message', message: {
        role: 'assistant', content, api: 'openai-completions', provider: 'fixture', model: 'fixture',
        usage, stopReason: 'aborted', timestamp: 1,
      } }],
    } as unknown as LaneSnapshot
  }

  it('leaves an interrupted receipt when the stopped turn produced no text at all', () => {
    const projection = projectLaneSnapshot(abortedLane([]), { pricing: 'unpriced', supportedThinkingLevels: ['off'] })
    expect(projection.parts).toEqual([{
      kind: 'assistant-text', text: '', interrupted: true, streaming: false,
      sequence: 0, entryId: 'stopped', entrySeq: 1, contentIndex: 0,
    }])
  })

  it('carries no continuation entry for an empty stop, because there is nothing to continue from', () => {
    const projection = projectLaneSnapshot(abortedLane([]), { pricing: 'unpriced', supportedThinkingLevels: ['off'] })
    expect(projection.parts.every((part) => !('continuationEntryId' in part))).toBe(true)
  })

  it('still leaves one interrupted receipt when the stop happened after a tool call and before any prose', () => {
    const projection = projectLaneSnapshot(
      abortedLane([{ type: 'toolCall', id: 'call-1', name: 'look_at_canvas', arguments: {} }]),
      { pricing: 'unpriced', supportedThinkingLevels: ['off'] },
    )
    expect(projection.parts.map((part) => part.kind)).toEqual(['tool', 'assistant-text'])
    expect(projection.parts[0]).toMatchObject({ kind: 'tool', toolCall: { toolCallId: 'call-1', name: 'look_at_canvas', status: 'pending' } })
    expect(projection.parts.at(-1)).toMatchObject({ kind: 'assistant-text', text: '', interrupted: true })
  })

  it('does not add a second receipt when the stopped turn already streamed prose', () => {
    const projection = projectLaneSnapshot(
      abortedLane([{ type: 'text', text: '开场先留一秒环境声。' }]),
      { pricing: 'unpriced', supportedThinkingLevels: ['off'] },
    )
    expect(projection.parts.filter((part) => part.kind === 'assistant-text')).toHaveLength(1)
    expect(projection.parts[0]).toMatchObject({ interrupted: true, continuationEntryId: 'stopped' })
  })
})

describe('ACP ToolCall unified row contract (S4)', () => {
  it('maps 1 tool call = 1 row across all four ACP statuses and preserves _meta.nomi', () => {
    const snapshot: LaneSnapshot = {
      lane: 'main',
      tipId: 'r2',
      operation: {
        status: 'open',
        runningTools: [{ toolCallId: 'c-running', toolName: 'read', args: { path: 'a.txt' }, startedAt: 2, note: '在听 口播.mp4，约还要 40 秒' }],
      } as unknown as LaneSnapshot['operation'],
      queues: [],
      faulted: false,
      configuration: { model: { provider: 'fixture', modelId: 'fixture' }, thinkingLevel: 'off', activeToolNames: [] },
      stats: { messageCount: 3, usage },
      transcript: [
        { id: 'a1', parentId: null, seq: 1, timestamp: 1, type: 'message', message: {
          role: 'assistant', api: 'openai-completions', provider: 'fixture', model: 'fixture', usage, stopReason: 'toolUse', timestamp: 1,
          content: [
            { type: 'toolCall', id: 'c-pending', name: 'look_at_canvas', arguments: {} },
            { type: 'toolCall', id: 'c-running', name: 'read', arguments: { path: 'a.txt' } },
            { type: 'toolCall', id: 'c-ok', name: 'generate', arguments: { prompt: 'cat' } },
            { type: 'toolCall', id: 'c-fail', name: 'bash', arguments: { command: 'false' } },
          ],
        } } as unknown as LaneSnapshot['transcript'][number],
        { id: 'r1', parentId: 'a1', seq: 2, timestamp: 2, type: 'message', message: {
          role: 'toolResult', toolCallId: 'c-ok', toolName: 'generate', isError: false, timestamp: 2,
          content: [{ type: 'text', text: 'Started.' }],
          details: { nextAction: { kind: 'none', userSees: 'started', operationId: 'op-42' } },
        } } as unknown as LaneSnapshot['transcript'][number],
        { id: 'r2', parentId: 'r1', seq: 3, timestamp: 3, type: 'message', message: {
          role: 'toolResult', toolCallId: 'c-fail', toolName: 'bash', isError: true, timestamp: 3,
          content: [{ type: 'text', text: 'exit 1' }],
          details: { failure: { code: 'tool_execution_failed', recoveryAction: 'feedback' } },
        } } as unknown as LaneSnapshot['transcript'][number],
      ],
    }

    const projection = projectLaneSnapshot(snapshot, { pricing: 'unpriced', supportedThinkingLevels: ['off'] })
    const toolParts = projection.parts.filter((part) => part.kind === 'tool')
    expect(toolParts).toHaveLength(4)
    expect(toolParts.map((part) => [part.toolCall.toolCallId, part.toolCall.status, part.toolCall.kind])).toEqual([
      ['c-pending', 'pending', 'other'],
      ['c-running', 'in_progress', 'read'],
      ['c-ok', 'completed', 'other'],
      ['c-fail', 'failed', 'execute'],
    ])
    expect(toolParts[2]!.toolCall.content).toEqual([{ type: 'content', content: { type: 'text', text: 'Started.' } }])
    expect(toolParts[2]!.toolCall._meta?.nomi).toMatchObject({
      resultEntryId: 'r1', resultEntrySeq: 2, nextAction: { kind: 'none', operationId: 'op-42' },
    })
    expect(toolParts[3]!.toolCall.content).toEqual([{ type: 'content', content: { type: 'text', text: 'exit 1' } }])
    expect(toolParts[3]!.toolCall._meta?.nomi).toMatchObject({
      resultEntryId: 'r2', resultEntrySeq: 3, failure: { code: 'tool_execution_failed' },
    })
    // 进度只挂在还在跑的那一行上。
    expect(toolParts.map((part) => laneToolMetaOf(part.toolCall)?.progressNote)).toEqual([undefined, '在听 口播.mp4，约还要 40 秒', undefined, undefined])
  })

  it('marks an orphan toolResult without a preceding toolCall as resultOnly in _meta.nomi', () => {
    const projection = projectLaneSnapshot({
      lane: 'main',
      tipId: 'orphan-r1',
      operation: null,
      queues: [],
      faulted: false,
      configuration: { model: { provider: 'fixture', modelId: 'fixture' }, thinkingLevel: 'off', activeToolNames: [] },
      stats: { messageCount: 1, usage },
      transcript: [
        { id: 'orphan-r1', parentId: null, seq: 1, timestamp: 1, type: 'message', message: {
          role: 'toolResult', toolCallId: 'c-orphan', toolName: 'read_script', isError: false, timestamp: 1,
          content: [{ type: 'text', text: 'scene 1' }],
          details: { nextAction: { kind: 'none', userSees: 'read script', operationId: 'op-99' } },
        } } as unknown as LaneSnapshot['transcript'][number],
      ],
    }, { pricing: 'unpriced', supportedThinkingLevels: ['off'] })

    expect(projection.parts).toHaveLength(1)
    const part = projection.parts[0]
    expect(part?.kind).toBe('tool')
    if (part?.kind !== 'tool') throw new Error('expected tool part')
    expect(part.toolCall).toMatchObject({
      toolCallId: 'c-orphan',
      title: 'read_script',
      name: 'read_script',
      status: 'completed',
      content: [{ type: 'content', content: { type: 'text', text: 'scene 1' } }],
      _meta: {
        nomi: {
          resultOnly: true,
          resultEntryId: 'orphan-r1',
          resultEntrySeq: 1,
          nextAction: { kind: 'none', userSees: 'read script', operationId: 'op-99' },
        },
      },
    })
  })
})

describe('trimLaneProjectionForIpc', () => {
  it('strips large content on completed tool rows while preserving failed content, nextAction, and failure envelopes', () => {
    const base = projectLaneSnapshot({
      lane: 'main', tipId: 'tip', operation: null, queues: [], faulted: false,
      configuration: { model: { provider: 'fixture', modelId: 'fixture' }, thinkingLevel: 'off', activeToolNames: [] },
      stats: { messageCount: 2, usage },
      transcript: [
        { id: 'r1', parentId: null, seq: 1, timestamp: 1, type: 'message', message: {
          role: 'toolResult', toolCallId: 'c1', toolName: 'look_at_canvas', isError: false, timestamp: 1,
          content: [{ type: 'text', text: '{"huge": "' + 'a'.repeat(4096) + '"}' }],
          details: { nextAction: { kind: 'none', userSees: 'read canvas', operationId: 'op-1' } },
        } } as unknown as LaneSnapshot['transcript'][number],
        { id: 'r2', parentId: 'r1', seq: 2, timestamp: 2, type: 'message', message: {
          role: 'toolResult', toolCallId: 'c2', toolName: 'add_shots', isError: true, timestamp: 2,
          content: [{ type: 'text', text: 'durationSec: expected number' }],
          details: { failure: { code: 'generation_input_invalid', scope: 'tool-input', retryable: true } },
        } } as unknown as LaneSnapshot['transcript'][number],
      ],
    }, { pricing: 'unpriced', supportedThinkingLevels: ['off'] })

    const trimmed = trimLaneProjectionForIpc(base)
    expect(trimmed.parts[0]).toMatchObject({
      kind: 'tool',
      toolCall: {
        toolCallId: 'c1',
        status: 'completed',
        _meta: { nomi: { nextAction: { kind: 'none', userSees: 'read canvas', operationId: 'op-1' } } },
      },
    })
    expect(trimmed.parts[0]?.kind === 'tool' ? trimmed.parts[0].toolCall.content : 'wrong').toBeUndefined()
    expect(trimmed.parts[1]).toMatchObject({
      kind: 'tool',
      toolCall: {
        toolCallId: 'c2',
        status: 'failed',
        content: [{ type: 'content', content: { type: 'text', text: 'durationSec: expected number' } }],
        _meta: { nomi: { failure: { code: 'generation_input_invalid' } } },
      },
    })
    // 幂等：已裁剪的投影返回同一引用
    expect(trimLaneProjectionForIpc(trimmed)).toBe(trimmed)
  })
})

// 花了多少只认供应商**报过**的用量。pi-ai 每条回复的 usage 先填四个 0，
// 只有收到供应商的用量报文才改写（`pi-ai/dist/api/openai-completions.js` 第 88 / 294 行）；
// 半路叫停、请求失败、供应商根本不报用量时，那四个 0 是「没量过」，不是「装了 0 个」。
describe('lane cost: an unreported reply is unknown, not zero', () => {
  type Entry = LaneSnapshot['transcript'][number]
  const facts = { pricing: 'priced' as const, supportedThinkingLevels: ['off' as const] }
  const measured = { input: 9, output: 4, cacheRead: 2, cacheWrite: 0, totalTokens: 15,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.001 } }
  const user = (id: string, seq: number): Entry => ({ id, parentId: null, seq, timestamp: seq, type: 'message' as const,
    message: { role: 'user' as const, content: 'hi', timestamp: seq } } as Entry)
  const reply = (id: string, seq: number, extra: Record<string, unknown>): Entry => ({ id, parentId: null, seq, timestamp: seq,
    type: 'message' as const, message: { role: 'assistant' as const, content: [{ type: 'text', text: 'partial' }],
      api: 'openai-completions', provider: 'fixture', model: 'fixture', usage, stopReason: 'stop', timestamp: seq, ...extra } } as unknown as Entry)
  const project = (transcript: LaneSnapshot['transcript']) => projectLaneSnapshot({
    lane: 'main', tipId: 'tip', operation: null, queues: [], faulted: false,
    configuration: { model: { provider: 'fixture', modelId: 'fixture' }, thinkingLevel: 'off', activeToolNames: [] },
    stats: { messageCount: transcript.length, usage: measured }, transcript }, facts).usage

  it('nothing was ever measured → cost is unknown, never a drawn 0', () => {
    expect(project([user('u1', 1), reply('a1', 2, { stopReason: 'aborted' })]).cost).toEqual({ state: 'unknown', reason: 'no-settled-turn' })
  })

  it('a stop after the provider DID report usage counts as a settled cost', () => {
    const early = { ...measured, input: 30, output: 0, cacheRead: 0, totalTokens: 30 }
    expect(project([user('u1', 1), reply('a1', 2, { stopReason: 'aborted', usage: early })]).cost).toMatchObject({ state: 'known' })
  })
})
