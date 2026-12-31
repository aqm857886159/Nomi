// 目标：驾驶这一轮的换成 pi 自带的 `AgentSession` 以后，我们独有的两道还在，而且绕不过去——
// 创作者没点头的动作不跑（花钱的更是），厂商层（看门狗、请求改写、余额不重试）照旧生效。
//
// 真的：pi 的一整轮、对话文件、我们的点头闸、我们的厂商层、HTTP。假的只有远端那个模型。
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createModels } from '@earendil-works/pi-ai'
import type { AgentSession } from '@earendil-works/pi-coding-agent'
import { expect, it, onTestFinished, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture, type FixtureReply } from '../../tests/agent-runtime/httpFixture.mjs'
import type { LaneApprovalDecision, LaneApprovalNote } from '../shared/agentLane/laneContracts'
import { laneInputMessage } from '../shared/agentLane/laneInputMessage'
import { createLaneApprovalGate, type LaneApprovalGateOptions } from './laneApprovalGate'
import { createLaneEditMemory } from './laneEditMemory'
import { createLaneExtendedDesktopPorts, type LaneExtendedDesktopPortsInput } from './laneExtendedDesktopPorts'
import { createNomiProvider } from './laneModelProvider.mjs'
import { openLanePiSession, type LanePiSessionInput } from './lanePiSession.mjs'
import { createLaneStreamFn, LANE_STREAM_WATCHDOG, type NomiStreamGuard } from './laneProviderGuard.mjs'
import { bindLaneTool, type OpenLaneOptions } from './laneRuntimePort'
import { openLaneSession } from './laneSession.mjs'
import { LANE_DEFERRED_TOOL_CATALOG, LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog'
import { createLaneTools } from './laneTools.mjs'

const CATALOG = [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG]
const DONE: FixtureReply = { type: 'text', text: 'Done.' }

function exampleOf(name: string): Record<string, unknown> {
  return (CATALOG.find((spec) => spec.name === name)!.examples[0]?.arguments ?? {}) as Record<string, unknown>
}
const call = (id: string, name: string, args: unknown = exampleOf(name)) => ({ id, name, arguments: args })
const calls = (...items: ReturnType<typeof call>[]): FixtureReply => ({ type: 'tool', calls: items })

interface Rig {
  session: AgentSession
  gate: ReturnType<typeof createLaneApprovalGate>
  /** 真的跑起来的动作，按先后。 */
  ran: string[]
  file: string
  http: Awaited<ReturnType<typeof createHttpFixture>>
  say(text: string): Promise<void>
  /** 模型收到的工具回执（最后一次请求里）。 */
  toolReplies(): { id: string; text: string }[]
  waitForCard(): Promise<string>
}

async function rig(replies: FixtureReply[], options: {
  gate?: Partial<LaneApprovalGateOptions>
  guard?: NomiStreamGuard
  laneOptions?: Partial<OpenLaneOptions>
  session?: Partial<LanePiSessionInput>
} = {}): Promise<Rig> {
  const projectDir = makeTempDir('pi-session-')
  onTestFinished(() => cleanupTestTemp(projectDir))
  const http = await createHttpFixture(replies)
  onTestFinished(http.close)
  const { session: file, release } = await openLaneSession({ projectDir })
  onTestFinished(async () => { await file.close(); await release() })
  const { provider, model, credentials } = await createNomiProvider({
    kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL,
    authType: 'api-key', apiKey: 'fixture', contextWindow: 200_000,
  }, globalThis.fetch, options.guard ?? LANE_STREAM_WATCHDOG)
  const models = createModels({ credentials })
  models.setProvider(provider)

  const ran: string[] = []
  const cardWaiters = new Set<() => void>()
  const gate = createLaneApprovalGate({
    specs: CATALOG, hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }),
    onChange: () => { for (const wake of cardWaiters) wake() },
    ...options.gate,
  })
  const descriptors = CATALOG.map((spec) => bindLaneTool(spec, async (_args, context) => {
    ran.push(context.toolCallId)
    return { ok: true, text: context.approvalAnswer?.words ?? `${spec.name} finished` }
  }))
  const session = await openLanePiSession({
    manager: file.manager, provider, credentials, model, thinkingLevel: 'off', systemPrompt: 'You are Nomi.',
    tools: createLaneTools(descriptors, gate.decisionFor, gate.answerFor) as LanePiSessionInput['tools'],
    compaction: () => ({ enabled: false, reserveTokens: 16_384, keepRecentTokens: 20_000 }),
    retry: { enabled: true, maxRetries: 3, baseDelayMs: 1 },
    send: createLaneStreamFn(models, (options.laneOptions ?? {}) as OpenLaneOptions),
    beforeTool: async (request, signal) => {
      const outcome = await gate.preflight(request, signal)
      return outcome.allow ? undefined : { block: true, reason: outcome.reason }
    },
    composeRequest: async (messages) => messages.flatMap((message) =>
      message.role === 'custom' ? [{ role: 'user' as const, content: message.content, timestamp: message.timestamp }] : [message]),
    summarize: async () => { throw new Error('not expected') },
    onListenerError: ({ event, error }) => { throw new Error(`${event}: ${error}`) },
    ...options.session,
  })
  onTestFinished(() => session.dispose())
  return {
    session, gate, ran, http, file: file.manager.getSessionFile()!,
    say: (text) => {
      const { role: _role, timestamp: _timestamp, ...message } = laneInputMessage(text, {} as never)
      return session.sendCustomMessage(message, { triggerTurn: true })
    },
    toolReplies: () => (http.requests.at(-1)!.body.messages as { role: string; tool_call_id?: string; content: string }[])
      .filter((message) => message.role === 'tool').map((message) => ({ id: message.tool_call_id!, text: message.content })),
    waitForCard: () => new Promise((resolve) => {
      const look = () => {
        const id = gate.pending()?.toolCallId ?? gate.holding()?.toolCallId
        if (!id) return
        cardWaiters.delete(look)
        resolve(id)
      }
      cardWaiters.add(look)
      look()
    }),
  }
}

// ---------- 点头闸：七种结局 ----------

it.for<{ outcome: LaneApprovalDecision; tool: string; gate?: Partial<LaneApprovalGateOptions>; answer?: (gate: Rig['gate'], id: string) => unknown; runs: boolean; told: RegExp }>([
  { outcome: 'auto-granted', tool: 'undo', runs: true, told: /undo finished/ },
  { outcome: 'denied-by-policy', tool: 'delete_from_canvas', gate: { hasUserInterface: false }, runs: false, told: /Nomi window/ },
  { outcome: 'granted-once', tool: 'delete_from_canvas', answer: (gate, id) => gate.answer(id, 'allow-once'), runs: true, told: /delete_from_canvas finished/ },
  { outcome: 'answered', tool: 'ask_user', answer: (gate, id) => gate.answer(id, 'answer', '横屏'), runs: true, told: /^横屏$/ },
  { outcome: 'denied', tool: 'delete_from_canvas', answer: (gate, id) => gate.answer(id, 'deny', '不对，先别删'), runs: false, told: /不对，先别删/ },
  { outcome: 'cancelled', tool: 'delete_from_canvas', gate: { restoredToolCallIds: ['call-1'] }, runs: false, told: /restarted/ },
])('$outcome：$tool 跑没跑、模型听到什么，都跟着这个结局', async ({ outcome, tool, gate: gateOptions, answer, runs, told }) => {
  const decisions: (LaneApprovalNote['decision'] | undefined)[] = []
  const lane = await rig([calls(call('call-1', tool)), DONE], { gate: gateOptions })
  const preflight = lane.gate.preflight
  lane.gate.preflight = async (...args) => {
    const result = await preflight(...args)
    decisions.push(result.decision)
    return result
  }
  const turn = lane.say('做吧')
  if (answer) {
    const id = await lane.waitForCard()
    expect(lane.ran).toEqual([])
    expect(lane.http.requests).toHaveLength(1)
    answer(lane.gate, id)
  }
  await turn

  expect(decisions).toEqual([outcome])
  expect(lane.ran).toEqual(runs ? ['call-1'] : [])
  expect(lane.toolReplies()).toEqual([{ id: 'call-1', text: expect.stringMatching(told) }])
  expect(lane.http.requests).toHaveLength(2)
})

it('granted-session：点过「这类不用再问」，同一类的下一次不再出卡，别的类照问', async () => {
  // 今天能「这类不用再问」的只有主进程当场要求确认、又说得出是哪一类的那种（`laneNativeApproval.ts`）。
  const lane = await rig([
    calls(call('first', 'undo')), calls(call('second', 'undo')), calls(call('other', 'delete_from_canvas')), DONE,
  ], { gate: { resolveSubject: ({ toolName }) => ({
    subject: { toolName, capabilityId: `native:${toolName}`, effect: 'reversible_write', effectClass: 'reversible_local',
      requiresPlanReview: false, destructiveHint: false },
    forceConfirmation: true, grantable: true,
  }) } })
  const turn = lane.say('退两步')
  expect(await lane.waitForCard()).toBe('first')
  expect(lane.gate.answer('first', 'allow-session')).toBe(true)
  await vi.waitFor(() => expect(lane.gate.pending()?.toolCallId).toBe('other'))
  expect(lane.ran).toEqual(['first', 'second'])
  lane.gate.answer('other', 'deny')
  await turn
  expect(lane.ran).toEqual(['first', 'second'])
})

it('一次提了两个要点头的：点一个跑一个，第二张卡等第一个跑完才出来，没点的不跑', async () => {
  const lane = await rig([calls(call('one', 'delete_from_canvas'), call('two', 'delete_from_canvas')), DONE])
  const turn = lane.say('都删了')
  expect(await lane.waitForCard()).toBe('one')
  expect(lane.gate.pending()!.pendingCount).toBe(1)
  lane.gate.answer('one', 'allow-once')
  await vi.waitFor(() => expect(lane.gate.pending()?.toolCallId).toBe('two'))
  expect(lane.ran).toEqual(['one'])
  lane.gate.answer('two', 'deny')
  await turn
  expect(lane.ran).toEqual(['one'])
})

it('同一个编号被要求跑两次：每一次都要重新点头', async () => {
  const lane = await rig([calls(call('same', 'delete_from_canvas')), calls(call('same', 'delete_from_canvas')), DONE])
  const turn = lane.say('删')
  lane.gate.answer(await lane.waitForCard(), 'allow-once')
  await vi.waitFor(() => { expect(lane.ran).toEqual(['same']); expect(lane.gate.pending()?.toolCallId).toBe('same') })
  lane.gate.answer('same', 'deny')
  await turn
  expect(lane.ran).toEqual(['same'])
})

it('等点头的时候按停：动作不跑，也不再发请求', async () => {
  const lane = await rig([calls(call('call-1', 'delete_from_canvas')), DONE])
  const turn = lane.say('删')
  await lane.waitForCard()
  await lane.session.abort()
  await turn
  expect(lane.ran).toEqual([])
  expect(lane.http.requests).toHaveLength(1)
  expect(lane.gate.drainNotes()).toMatchObject([{ toolCallId: 'call-1', decision: 'cancelled', cause: 'stopped' }])
})

it('点头那一步自己坏了：动作不跑', async () => {
  const lane = await rig([calls(call('call-1', 'undo')), DONE], {
    session: { beforeTool: async () => { throw new Error('approval is down') } },
  })
  await lane.say('撤销')
  expect(lane.ran).toEqual([])
  expect(lane.toolReplies()).toEqual([{ id: 'call-1', text: expect.stringContaining('approval is down') }])
})

it('绕开点头直接叫工具：工具自己不跑', async () => {
  const lane = await rig([])
  for (const tool of lane.session.agent.state.tools) {
    await expect(tool.execute('never-asked', exampleOf(tool.name) as never, undefined, undefined), tool.name).rejects.toThrow('was not cleared to run')
  }
  expect(lane.session.agent.state.tools.map((tool) => tool.name).sort()).toEqual(CATALOG.map((spec) => spec.name).sort())
  expect(lane.ran).toEqual([])
})

it('花钱那张卡：卡没关之前工具不跑，关了只跑一次', async () => {
  let closeCard!: () => void
  const closed = new Promise<void>((resolve) => { closeCard = resolve })
  const presented = vi.fn(async () => ({ ok: true as const, result: { operationId: 'op-1', nextAction: 'await_user' } }))
  const binding = { projectId: 'project-1', immutableProjectUuid: '00000000-0000-4000-8000-000000000001', projectGeneration: 1 }
  const ports = createLaneExtendedDesktopPorts({
    binding, memory: createLaneEditMemory(binding),
    generation: () => ({
      tryExecute: presented, withdrawPresentation: vi.fn(async () => undefined),
      readPresentationOutcome: async () => undefined, dispose: vi.fn(),
    }),
    spendCard: { whenCardCloses: () => ({ closed, settled: Promise.resolve(), dispose: vi.fn() }) },
  } as unknown as LaneExtendedDesktopPortsInput)
  onTestFinished(() => ports.dispose())
  const lane: Rig = await rig([calls(call('pay', 'generate', { operationId: 'op-1' })), DONE], {
    session: {
      beforeTool: async (request, signal) => {
        const live = signal ?? new AbortController().signal
        await ports.toolLifecycle.prepare(request, live)
        const outcome = await lane.gate.preflight(request, signal)
        if (!outcome.allow) return { block: true, reason: outcome.reason }
        await ports.toolLifecycle.approved(request, async () => undefined, {
          signal: live, canAskUser: true, wordsId: () => 'said-1', userWrote: () => false, onProgress: () => undefined,
          waitForUser: () => ({
            outcome: lane.gate.hold(request, live), settle: (result) => lane.gate.settleHold(request.toolCallId, result),
          }),
        })
        return undefined
      },
    },
  })
  const turn = lane.say('生成')
  expect(await lane.waitForCard()).toBe('pay')
  expect(presented).toHaveBeenCalledTimes(1)
  expect(lane.ran).toEqual([])
  expect(lane.http.requests).toHaveLength(1)
  closeCard()
  await turn
  expect(lane.ran).toEqual(['pay'])
  expect(presented).toHaveBeenCalledTimes(1)
})

// ---------- 厂商层 ----------

it('余额不足不重试：只发出去一次', async () => {
  const vendorSays = '余额不足，请充值'
  const lane = await rig([{ type: 'error', status: 500, message: vendorSays }, DONE])
  await lane.say('写一段')
  expect(lane.http.requests).toHaveLength(1)
  expect(lane.session.messages.at(-1)).toMatchObject({ role: 'assistant', stopReason: 'error', errorMessage: expect.stringContaining(vendorSays) })
})

it('厂商一时抖了：pi 照我们给的次数重发，失败的那次不留给模型看', async () => {
  const lane = await rig([{ type: 'error', status: 503, message: 'overloaded' }, DONE])
  await lane.say('写一段')
  expect(lane.http.requests).toHaveLength(2)
  expect(lane.http.requests[1]!.raw).toBe(lane.http.requests[0]!.raw)
  expect(lane.session.messages.at(-1)).toMatchObject({ role: 'assistant', stopReason: 'stop' })
})

it('一直不回话：说话的是我们的看门狗，不是 pi 自己的计时', async () => {
  // 看门狗的钟握在这里：请求真到了假服务商那边才让它响，机器再忙也不会先响。
  let ring!: () => void
  const lane = await rig([{ type: 'deferred', beforeReply: () => { ring(); return new Promise(() => undefined) } }], {
    guard: { ...LANE_STREAM_WATCHDOG, clock: { set: (fire) => { ring = fire; return undefined }, clear: () => undefined } },
    session: { retry: { enabled: false, maxRetries: 0, baseDelayMs: 1 } },
  })
  await lane.say('写一段')
  expect(lane.http.requests).toHaveLength(1)
  expect(lane.session.messages.at(-1)).toMatchObject({ role: 'assistant', stopReason: 'error', errorMessage: expect.stringMatching(/timeout/i) })
})

it('发出去之前的请求改写还在走', async () => {
  const lane = await rig([DONE], {
    laneOptions: { input: { rewritePayload: (payload: object) => ({ ...payload, rewritten: true }) } as never },
  })
  await lane.say('写一段')
  expect(lane.http.requests.map(({ body }) => body.rewritten)).toEqual([true])
})

// ---------- 请求没拼好就不发 ----------

it('拼请求时出错：一次也不发，创作者看得到为什么', async () => {
  const lane = await rig([DONE, DONE, DONE, DONE], {
    session: { composeRequest: async () => { throw new Error('参考图读不到了') } },
  })
  await lane.say('写一段')
  expect(lane.http.requests).toHaveLength(0)
  expect(lane.session.messages.at(-1)).toMatchObject({ role: 'assistant', stopReason: 'error', errorMessage: '参考图读不到了' })
})

it('拼请求时叫停：一次也不发，记成停下，不记成出错', async () => {
  const lane = await rig([DONE, DONE], { session: { composeRequest: async () => undefined } })
  await lane.say('写一段')
  expect(lane.http.requests).toHaveLength(0)
  expect(lane.session.messages.at(-1)).toMatchObject({ role: 'assistant', stopReason: 'aborted' })
})

// ---------- 落盘和 pi 自带的东西 ----------

it('pi 只用登记的工具，对话文件不含本机真实路径，POSIX 下文件权限为 0600', async () => {
  const lane = await rig([DONE])
  await lane.say('写一段')
  const sent = (lane.http.requests[0]!.body.tools as { function: { name: string } }[]).map((tool) => tool.function.name)
  expect([...sent].sort()).toEqual(CATALOG.map((spec) => spec.name).sort())
  const text = readFileSync(lane.file, 'utf8')
  expect(text).not.toContain(process.cwd())
  expect(text).not.toContain(process.env.HOME!)
  const file = statSync(lane.file)
  expect(file.isFile()).toBe(true)
  // Windows 的 chmod 只能切换只读属性。哪些账号能读由 DACL 决定，不能从 mode 推断。
  if (process.platform !== 'win32') expect(file.mode & 0o777).toBe(0o600)
  expect(existsSync(`${lane.session.sessionManager.getCwd()}/.pi`)).toBe(false)
})

it('摘要写不成：这次不整理，也不退回 pi 自己的默认摘要去发请求', async () => {
  const failed = vi.fn()
  const lane = await rig([DONE, { type: 'text', text: 'A summary pi wrote on its own.' }], {
    session: {
      compaction: () => ({ enabled: true, reserveTokens: 16_384, keepRecentTokens: 1 }),
      summarize: async () => { throw new Error('summary failed') }, onSummaryFailed: failed,
    },
  })
  await lane.say('写一段')
  await expect(lane.session.compact()).rejects.toThrow()
  expect(failed).toHaveBeenCalledOnce()
  expect(lane.http.requests).toHaveLength(1)
  expect(lane.session.sessionManager.getEntries().some((entry) => entry.type === 'compaction')).toBe(false)
})
