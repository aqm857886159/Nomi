// 转发口的失败分类（2026-10-18）：Nomi 同端口重启后，连接池里指向旧进程的空闲连接被对面复位（ECONNRESET），
// 旧写法第一次复位就判「Nomi 没开」，宿主看到「请先打开 Nomi」——Nomi 明明开着。满负荷下 mcpHostReliability 的重启用例
// 12/12 复现；这里用假的上游把两种失败的真实形状（undici 的 `fetch failed` + cause）钉死，不依赖机器忙不忙。
import { desktopT } from '../desktopStrings'
import { once } from 'node:events'
import http from 'node:http'
import { setImmediate as nextTurn } from 'node:timers/promises'
import type { JSONRPCMessage, Transport } from '@modelcontextprotocol/server'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { describe, expect, it } from 'vitest'

import { bridgeStdioToHttp, NOMI_INTERRUPTED_MESSAGE, NOMI_SESSION_LOST_MESSAGE, NOMI_UNREACHABLE_MESSAGE, type OfflineDiscovery } from './mcpHttpBridge'
import { isPassiveRequest } from './mcpPassiveDiscovery'

/** undici 抛出来的样子：外壳只说 fetch failed，真相在 cause。 */
const resetError = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET', syscall: 'read' }) })
const refusedError = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { code: 'ECONNREFUSED', syscall: 'connect' }) })
const sessionGone = () => Object.assign(new Error('Session not found'), { status: 404 })

/** 上游会话重新握手后，宿主收到的三条列表变更通知（它手里的列表可能过时了）。 */
const RELISTED = ['notifications/tools/list_changed', 'notifications/resources/list_changed', 'notifications/prompts/list_changed']
  .map((method) => ({ jsonrpc: '2.0', method }))

type Outcome = Error | 'ok' | 'stream'
type SendOptions = Parameters<StreamableHTTPClientTransport['send']>[1]

/** 上游：按方法名排好每一次 send 的结局；'ok' 的请求立刻回一帧 result。 */
function fakeUpstream(plan: Record<string, Outcome[]>) {
  const sent: string[] = []
  const streams = new Map<string | number, SendOptions>()
  const upstream = {
    onmessage: undefined as ((message: JSONRPCMessage) => void) | undefined,
    onclose: undefined as (() => void) | undefined,
    onerror: undefined as ((error: Error) => void) | undefined,
    async start() {},
    async close() {},
    async terminateSession() {},
    setProtocolVersion() {},
    async send(message: JSONRPCMessage, options?: SendOptions) {
      const method = (message as { method?: string }).method ?? ''
      sent.push(method)
      const outcome = plan[method]?.shift() ?? 'ok'
      if (outcome instanceof Error) throw outcome
      const id = (message as { id?: string | number }).id
      if (outcome === 'stream' && id !== undefined) {
        streams.set(id, options)
        return
      }
      if (id !== undefined) queueMicrotask(() => upstream.onmessage?.({ jsonrpc: '2.0', id, result: method === 'tools/list' ? { tools: [{ name: 'nomi_read' }] } : { protocolVersion: '2025-11-25' } } as JSONRPCMessage))
    },
  }
  async function endStream(id: number, result?: Record<string, unknown>) {
    // POST 已受理，send 已 resolve。结果与 EOF 是后续两个独立事件。
    await nextTurn()
    expect(streams.has(id)).toBe(true)
    if (result) upstream.onmessage?.({ jsonrpc: '2.0', id, result })
    streams.get(id)?.onRequestStreamEnd?.()
    streams.delete(id)
    // 假上游的探活、重握手、重试全由微任务完成；宿主没收到帧也能直接断言。
    await nextTurn()
  }
  return { upstream: upstream as unknown as StreamableHTTPClientTransport, sent, endStream, streams }
}

function fakeHost() {
  let ready!: () => void
  const started = new Promise<void>((resolve) => { ready = resolve })
  const received: JSONRPCMessage[] = []
  let waiters: Array<() => void> = []
  const host = {
    onmessage: undefined as ((message: JSONRPCMessage) => void) | undefined,
    onclose: undefined as (() => void) | undefined,
    onerror: undefined as ((error: Error) => void) | undefined,
    async start() { ready() },
    async close() {},
    async send(message: JSONRPCMessage) { received.push(message); const wake = waiters; waiters = []; wake.forEach((fn) => fn()) },
  }
  const reply = async (id: number) => {
    for (;;) {
      const found = received.find((message) => (message as { id?: unknown }).id === id)
      if (found) return found as { result?: unknown; error?: { message?: string } }
      await new Promise<void>((resolve) => waiters.push(resolve))
    }
  }
  return { host: host as unknown as Transport, emit: (message: JSONRPCMessage) => host.onmessage?.(message), reply, started, received }
}

async function connected(plan: Record<string, Outcome[]>) {
  const { upstream, sent, endStream, streams } = fakeUpstream(plan)
  const { host, emit, reply, started, received } = fakeHost()
  void bridgeStdioToHttp(host, upstream)
  await started
  emit({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-desktop', version: '1' } } } as JSONRPCMessage)
  await reply(1)
  sent.length = 0
  received.length = 0
  return { sent, emit, reply, received, endStream, streams, upstream }
}

describe('转发口：POST 已受理后的 SSE 流结束', () => {
  const call = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'nomi_run_start', arguments: {} } } as const
  const recovery = ['initialize', 'notifications/initialized']
  const failure = (message: string) => ({ jsonrpc: '2.0', id: call.id, error: { code: -32000, message } })

  it.each([
    { state: 'alive', ping: 'ok' as const, reconnect: false, message: NOMI_INTERRUPTED_MESSAGE },
    { state: 'session lost', ping: sessionGone(), reconnect: true, message: NOMI_INTERRUPTED_MESSAGE },
    { state: 'down', ping: refusedError(), reconnect: false, message: NOMI_UNREACHABLE_MESSAGE },
  ])('tools/call 无结果断流只探活、不重放，宿主收到一次错误 ($state)', async ({ ping, reconnect, message }) => {
    const { sent, emit, received, endStream } = await connected({ 'tools/call': ['stream'], ping: [ping] })
    emit(call)
    await endStream(call.id)
    expect.soft(received).toEqual([...(reconnect ? RELISTED : []), failure(message)])
    expect(sent).toEqual(['tools/call', 'ping', ...(reconnect ? recovery : [])])
  })

  it('tools/list 正常回帧后 EOF 不探活；下一次无结果断流且会话失效才重握手并重试一次', async () => {
    const { sent, emit, received, endStream } = await connected({ 'tools/list': ['stream', 'stream', 'ok'], ping: [sessionGone()] })
    const first = { tools: [{ name: 'first' }] }
    emit({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    await endStream(2, first)
    expect(received).toEqual([{ jsonrpc: '2.0', id: 2, result: first }])
    expect(sent).toEqual(['tools/list'])

    emit({ jsonrpc: '2.0', id: 3, method: 'tools/list' })
    await endStream(3)
    expect.soft(received).toEqual([
      { jsonrpc: '2.0', id: 2, result: first },
      ...RELISTED,
      { jsonrpc: '2.0', id: 3, result: { tools: [{ name: 'nomi_read' }] } },
    ])
    expect(sent).toEqual(['tools/list', 'tools/list', 'ping', ...recovery, 'tools/list'])
  })

  it('可重复请求只重试一次，第一次的迟到 EOF 不能结束第二次尝试', async () => {
    const { sent, emit, received, endStream, streams } = await connected({ 'tools/list': ['stream', 'stream'] })
    emit({ jsonrpc: '2.0', id: call.id, method: 'tools/list' })
    const stale = streams.get(call.id)?.onRequestStreamEnd
    expect(stale).toBeTypeOf('function')
    await endStream(call.id)
    stale?.()
    await nextTurn()
    expect(received).toEqual([])
    await endStream(call.id)
    expect(received).toEqual([failure(NOMI_INTERRUPTED_MESSAGE)])
    expect(sent).toEqual(['tools/list', 'ping', 'tools/list'])
  })

  it('JSON-RPC 错误也是终态，随后 EOF 不探活', async () => {
    const { sent, emit, received, endStream, upstream } = await connected({ 'tools/call': ['stream'] })
    emit(call)
    const rejected = { jsonrpc: '2.0', id: call.id, error: { code: -32602, message: 'Invalid params' } } as const
    upstream.onmessage?.(rejected)
    await endStream(call.id)
    expect(received).toEqual([rejected])
    expect(sent).toEqual(['tools/call'])
  })

  it.each([
    { method: 'ping', ping: 'stream' as const, message: NOMI_UNREACHABLE_MESSAGE },
    { method: 'initialize', ping: sessionGone(), message: NOMI_SESSION_LOST_MESSAGE },
  ])('内部 $method 断流后立即结束恢复，不等超时', async ({ method, ping, message }) => {
    const { sent, emit, received, endStream, streams } = await connected({
      'tools/call': ['stream'], ping: [ping], initialize: ['ok', 'stream'],
    })
    emit(call)
    await endStream(call.id)
    expect(sent.at(-1)).toBe(method)
    expect(streams.size).toBe(1)
    for (const options of streams.values()) options?.onRequestStreamEnd?.()
    await nextTurn()
    expect(received).toEqual([failure(message)])
  })

  it('真实 HTTP 200 SSE 空流结束后立即探活，宿主收到中断错误', async () => {
    const posts: string[] = []
    const server = http.createServer(async (req, res) => {
      if (req.method !== 'POST') return res.writeHead(405).end()
      let body = ''
      for await (const chunk of req) body += chunk
      const { method, id } = JSON.parse(body)
      posts.push(method)
      if (method === 'tools/call') return res.writeHead(200, { 'content-type': 'text/event-stream' }).end()
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result: {} }))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Expected a TCP address')

    // 只观察 SDK 实际读到的 EOF 和探活完成事件。未安装回调也能结束测试，不等宿主超时。
    let ended!: () => void
    const streamEnded = new Promise<void>((resolve) => { ended = resolve })
    let probe: Promise<void> | undefined
    class ObservedTransport extends StreamableHTTPClientTransport {
      override send(message: JSONRPCMessage | JSONRPCMessage[], options?: SendOptions) {
        if (!Array.isArray(message) && 'method' in message) {
          if (message.method === 'ping') {
            probe = super.send(message, options)
            return probe
          }
          if (message.method === 'tools/call') {
            return super.send(message, { ...options, onRequestStreamEnd: () => {
              ended()
              options?.onRequestStreamEnd?.()
            } })
          }
        }
        return super.send(message, options)
      }
    }
    const upstream = new ObservedTransport(new URL(`http://127.0.0.1:${address.port}/mcp`), {
      sessionId: 'existing', protocolVersion: '2025-11-25',
    })
    const { host, started, emit, received } = fakeHost()
    const bridged = bridgeStdioToHttp(host, upstream)
    try {
      await started
      emit(call)
      await streamEnded
      await nextTurn()
      if (probe) {
        await probe
        await nextTurn()
      }
      expect.soft(received).toEqual([failure(NOMI_INTERRUPTED_MESSAGE)])
      expect(posts).toEqual(['tools/call', 'ping'])
    } finally {
      host.onclose?.()
      await bridged
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

describe('转发口：「Nomi 没开」只认拒连，旧连接被复位换条连接再问', () => {
  it('同端口重启：请求和头两次探活都撞旧连接（复位），第三次探活拿到 404 → 重握手 → 宿主拿到结果', async () => {
    const { sent, emit, reply } = await connected({ 'tools/list': [resetError()], ping: [resetError(), resetError(), sessionGone()] })
    emit({ jsonrpc: '2.0', id: 2, method: 'tools/list' } as JSONRPCMessage)
    const answer = await reply(2)
    expect(answer.error).toBeUndefined()
    expect((answer.result as { tools: unknown[] }).tools).toHaveLength(1)
    expect(sent).toEqual(['tools/list', 'ping', 'ping', 'ping', 'initialize', 'notifications/initialized', 'tools/list'])
  })

  it('拒连 = 证据确凿没开：只探一次就如实说「请先打开 Nomi」，不重试', async () => {
    const { sent, emit, reply } = await connected({ 'tools/list': [refusedError()], ping: [refusedError()] })
    emit({ jsonrpc: '2.0', id: 2, method: 'tools/list' } as JSONRPCMessage)
    expect((await reply(2)).error?.message).toBe(NOMI_UNREACHABLE_MESSAGE)
    expect(sent).toEqual(['tools/list', 'ping'])
  })

  it('一直复位：探活有上限（4 次），之后才说连不上', async () => {
    const { sent, emit, reply } = await connected({ 'tools/list': [resetError()], ping: [resetError(), resetError(), resetError(), resetError(), resetError()] })
    emit({ jsonrpc: '2.0', id: 2, method: 'tools/list' } as JSONRPCMessage)
    expect((await reply(2)).error?.message).toBe(NOMI_UNREACHABLE_MESSAGE)
    expect(sent.filter((method) => method === 'ping')).toHaveLength(4)
  })
})

// ── Nomi 没开时的状态表（设计卡 docs/plan/2026-12-17-mcp-session-home.md ★4）：offline 钩子在场时每一帧去哪 ─────────────
// 假 offline：instance 由测试拨；answer 只记账回一帧；boot 由测试放行，放行时「Nomi 起来了」（instance 变成 booted）。
function fakeOffline(initial: string | null, options: { canBoot?: boolean; booted?: string } = {}) {
  let live = initial
  const answered: string[] = []
  const boots: AbortSignal[] = []
  let release!: (failure?: Error) => void
  const gate = new Promise<void>((resolve, reject) => { release = (failure) => (failure ? reject(failure) : resolve()) })
  gate.catch(() => undefined)
  const offline: OfflineDiscovery = {
    isPassive: isPassiveRequest,
    answer: async (request) => {
      answered.push(request.method)
      return { jsonrpc: '2.0', id: request.id, result: { local: request.method } } as JSONRPCMessage
    },
    instance: () => live,
    ...(options.canBoot === false ? {} : {
      boot: async (signal: AbortSignal) => {
        boots.push(signal)
        if (live !== null) return
        await gate
        live = options.booted ?? 'booted'
      },
    }),
  }
  return { offline, answered, boots, release, setLive: (next: string | null) => { live = next } }
}

async function bridged(plan: Record<string, Outcome[]>, offline: OfflineDiscovery) {
  const { upstream, sent, endStream, streams } = fakeUpstream(plan)
  const { host, emit, reply, started, received } = fakeHost()
  const done = bridgeStdioToHttp(host, upstream, { offline })
  await started
  return { sent, emit, reply, received, endStream, streams, upstream, host, done }
}

const HOST_INITIALIZE = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } } } as JSONRPCMessage
const INITIALIZED = { jsonrpc: '2.0', method: 'notifications/initialized' } as JSONRPCMessage
const toolCall = (id: number) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'nomi_read', arguments: {} } }) as JSONRPCMessage
const flush = async () => { for (let turn = 0; turn < 5; turn += 1) await nextTurn() }

describe('转发口状态表：Nomi 没开时被动帧本地答，真调用才冷启', () => {
  it('没开：握手、四个列表、ping、静态面板读都本地答；宿主的 initialized 通知不往上游发；上游一个字节都没收到，也没冷启', async () => {
    const { offline, answered, boots } = fakeOffline(null)
    const { sent, emit, reply } = await bridged({}, offline)
    emit(HOST_INITIALIZE)
    expect((await reply(1)).result).toEqual({ local: 'initialize' })
    emit(INITIALIZED)
    const passive = ['tools/list', 'resources/list', 'resources/templates/list', 'prompts/list', 'ping']
    for (const [index, method] of passive.entries()) emit({ jsonrpc: '2.0', id: 10 + index, method } as JSONRPCMessage)
    emit({ jsonrpc: '2.0', id: 20, method: 'resources/read', params: { uri: 'ui://nomi/live-draft.html' } } as JSONRPCMessage)
    for (const id of [10, 11, 12, 13, 14, 20]) expect((await reply(id)).error).toBeUndefined()
    expect(answered).toEqual(['initialize', ...passive, 'resources/read'])
    await flush()
    expect(sent).toEqual([])
    expect(boots).toEqual([])
  })

  it('没开、条目没带启动命令：真调用回「请先打开 Nomi」，不冷启、上游没收到', async () => {
    const { offline } = fakeOffline(null, { canBoot: false })
    const { sent, emit, reply } = await bridged({}, offline)
    emit(HOST_INITIALIZE)
    await reply(1)
    emit(toolCall(2))
    expect((await reply(2)).error?.message).toBe(NOMI_UNREACHABLE_MESSAGE)
    expect(sent).toEqual([])
  })

  it('没开时的真调用：冷启一次 → 用宿主的 initialize 补握手 → 告诉宿主列表变了 → 转发这一次', async () => {
    const { offline, boots, release } = fakeOffline(null)
    const { sent, emit, reply, received } = await bridged({}, offline)
    emit(HOST_INITIALIZE)
    await reply(1)
    emit(toolCall(2))
    await flush()
    expect(boots).toHaveLength(1)
    expect(sent).toEqual([])
    release()
    expect((await reply(2)).error).toBeUndefined()
    expect(sent).toEqual(['initialize', 'notifications/initialized', 'tools/call'])
    expect(received.slice(1)).toEqual([...RELISTED, expect.objectContaining({ id: 2 })])
  })

  it('补握手用的是宿主当初那条 initialize（同一个 clientInfo、同一份能力声明）', async () => {
    const { offline, release } = fakeOffline(null)
    const { upstream } = fakeUpstream({})
    const seen: JSONRPCMessage[] = []
    const original = upstream.send.bind(upstream)
    upstream.send = async (message, options) => { seen.push(message as JSONRPCMessage); return original(message, options) }
    const { host, emit, reply, started } = fakeHost()
    void bridgeStdioToHttp(host, upstream, { offline })
    await started
    emit(HOST_INITIALIZE)
    await reply(1)
    emit(toolCall(2))
    release()
    await reply(2)
    expect(seen[0]).toMatchObject({ method: 'initialize', params: (HOST_INITIALIZE as { params: unknown }).params })
  })

  it('并发两个真调用：只冷启一次、只补握手一次、只发一轮 list_changed，两个都成功', async () => {
    const { offline, boots, release } = fakeOffline(null)
    const { sent, emit, reply, received } = await bridged({}, offline)
    emit(HOST_INITIALIZE)
    await reply(1)
    emit(toolCall(2))
    emit(toolCall(3))
    await flush()
    release()
    expect((await reply(2)).error).toBeUndefined()
    expect((await reply(3)).error).toBeUndefined()
    expect(sent.filter((method) => method === 'initialize')).toHaveLength(1)
    expect(sent.filter((method) => method === 'tools/call')).toHaveLength(2)
    expect(received.filter((message) => 'method' in message && message.method.endsWith('list_changed'))).toHaveLength(3)
    expect(new Set(boots).size).toBe(1)
  })

  it('等冷启时宿主取消：这一次不回帧、不往上游发；冷启照常完成，下一次真调用直接走', async () => {
    const { offline, release } = fakeOffline(null)
    const { sent, emit, reply, received } = await bridged({}, offline)
    emit(HOST_INITIALIZE)
    await reply(1)
    emit(toolCall(2))
    await flush()
    emit({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 2 } } as JSONRPCMessage)
    release()
    await flush()
    expect(received.some((message) => (message as { id?: unknown }).id === 2)).toBe(false)
    expect(sent).not.toContain('tools/call')
    expect(sent).not.toContain('notifications/cancelled')
    emit(toolCall(3))
    expect((await reply(3)).error).toBeUndefined()
  })

  it('冷启失败：真调用拿到冷启核的那句人话，不往上游发', async () => {
    const { offline, release } = fakeOffline(null)
    const { sent, emit, reply } = await bridged({}, offline)
    emit(HOST_INITIALIZE)
    await reply(1)
    emit(toolCall(2))
    release(new Error(desktopT('launcher.notStarted', {}, 'zh-CN')))
    expect((await reply(2)).error?.message).toBe(desktopT('launcher.notStarted', {}, 'zh-CN'))
    expect(sent).toEqual([])
  })

  it('宿主走了：正在等的冷启被中止', async () => {
    const { offline, boots } = fakeOffline(null)
    const { emit, reply, host, done } = await bridged({}, offline)
    emit(HOST_INITIALIZE)
    await reply(1)
    emit(toolCall(2))
    await flush()
    host.onclose?.()
    await done
    expect(boots[0]?.aborted).toBe(true)
  })

  it('Nomi 开着：握手与之后的帧照常转发，宿主的 initialized 也转上去；不冷启、不本地答', async () => {
    const { offline, answered, boots } = fakeOffline('A')
    const { sent, emit, reply } = await bridged({}, offline)
    emit(HOST_INITIALIZE)
    await reply(1)
    emit(INITIALIZED)
    emit({ jsonrpc: '2.0', id: 2, method: 'tools/list' } as JSONRPCMessage)
    emit(toolCall(3))
    await reply(2)
    await reply(3)
    expect(sent).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/call'])
    expect(answered).toEqual([])
    expect(boots).toEqual([])
  })

  it('用户退出 Nomi 后：被动帧本地答、通知丢掉，不冷启；之后的真调用冷启一次', async () => {
    const { offline, answered, boots, release, setLive } = fakeOffline('A')
    const { sent, emit, reply } = await bridged({}, offline)
    emit(HOST_INITIALIZE)
    await reply(1)
    emit(INITIALIZED)
    await flush()
    sent.length = 0
    setLive(null)
    for (let round = 0; round < 5; round += 1) {
      emit({ jsonrpc: '2.0', id: 10 + round, method: 'ping' } as JSONRPCMessage)
      emit({ jsonrpc: '2.0', id: 20 + round, method: 'tools/list' } as JSONRPCMessage)
      await reply(10 + round)
      await reply(20 + round)
    }
    emit({ jsonrpc: '2.0', method: 'notifications/roots/list_changed' } as JSONRPCMessage)
    await flush()
    expect(sent).toEqual([])
    expect(answered).toHaveLength(10)
    expect(boots).toEqual([])
    emit(toolCall(30))
    release()
    expect((await reply(30)).error).toBeUndefined()
    expect(boots).toHaveLength(1)
    expect(sent).toEqual(['initialize', 'notifications/initialized', 'tools/call'])
  })

  it('Nomi 换了实例（用户重开）：被动帧先补握手再转发，不冷启', async () => {
    const { offline, boots, setLive } = fakeOffline('A')
    const { sent, emit, reply } = await bridged({}, offline)
    emit(HOST_INITIALIZE)
    await reply(1)
    sent.length = 0
    setLive('B')
    emit({ jsonrpc: '2.0', id: 2, method: 'tools/list' } as JSONRPCMessage)
    expect((await reply(2)).result).toEqual({ tools: [{ name: 'nomi_read' }] })
    expect(sent).toEqual(['initialize', 'notifications/initialized', 'tools/list'])
    expect(boots).toEqual([])
  })

  it('本地握手后用户自己打开了 Nomi：第一个被动帧补握手转发，之后直接转发', async () => {
    const { offline, setLive } = fakeOffline(null)
    const { sent, emit, reply } = await bridged({}, offline)
    emit(HOST_INITIALIZE)
    await reply(1)
    setLive('A')
    emit({ jsonrpc: '2.0', id: 2, method: 'tools/list' } as JSONRPCMessage)
    emit({ jsonrpc: '2.0', id: 3, method: 'prompts/list' } as JSONRPCMessage)
    await reply(2)
    await reply(3)
    expect(sent).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'prompts/list'])
  })

  it('握手时 Nomi 刚走（拒连）：本地答，不回错', async () => {
    const { offline } = fakeOffline('A')
    const { emit, reply } = await bridged({ initialize: [refusedError()] }, offline)
    emit(HOST_INITIALIZE)
    expect((await reply(1)).result).toEqual({ local: 'initialize' })
  })

  it('受理后断流、Nomi 走了：真调用只回错误，绝不冷启后重放（上游只见过这一次调用）', async () => {
    const { offline, boots, setLive } = fakeOffline('A')
    const { sent, emit, reply, received, endStream } = await bridged({ 'tools/call': ['stream'], ping: [refusedError()] }, offline)
    emit(HOST_INITIALIZE)
    await reply(1)
    emit(toolCall(2))
    await flush()
    setLive(null)
    await endStream(2)
    await flush()
    expect(received.find((message) => (message as { id?: unknown }).id === 2)).toMatchObject({ error: { message: NOMI_UNREACHABLE_MESSAGE } })
    expect(boots).toEqual([])
    expect(sent.filter((method) => method === 'tools/call')).toHaveLength(1)
  })

  it('发送时拒连（能证明一个字节都没写出去）、Nomi 走了：冷启后补握手，这一次只发出去一次', async () => {
    const { offline, boots, release, setLive } = fakeOffline('A')
    const { sent, emit, reply } = await bridged({ 'tools/call': [refusedError()], ping: [refusedError()] }, offline)
    emit(HOST_INITIALIZE)
    await reply(1)
    sent.length = 0
    setLive(null)
    // instance() 在发送那一刻仍是 A（广告还没过期），拒连之后才看出 Nomi 已走。
    const original = offline.instance
    let first = true
    Object.assign(offline, { instance: () => (first ? (first = false, 'A') : original()) })
    emit(toolCall(2))
    await flush()
    release()
    expect((await reply(2)).error).toBeUndefined()
    expect(boots).toHaveLength(1)
    expect(sent).toEqual(['tools/call', 'ping', 'initialize', 'notifications/initialized', 'tools/call'])
  })

  it('被动帧发送时 Nomi 走了：探活确认没开后本地答，不冷启', async () => {
    const { offline, boots, answered, setLive } = fakeOffline('A')
    const { emit, reply } = await bridged({ 'tools/list': [resetError()], ping: [refusedError()] }, offline)
    emit(HOST_INITIALIZE)
    await reply(1)
    const original = offline.instance
    let first = true
    Object.assign(offline, { instance: () => (first ? (first = false, 'A') : original()) })
    setLive(null)
    emit({ jsonrpc: '2.0', id: 2, method: 'tools/list' } as JSONRPCMessage)
    expect((await reply(2)).result).toEqual({ local: 'tools/list' })
    expect(answered).toEqual(['tools/list'])
    expect(boots).toEqual([])
  })
})

describe('onClose：断连时报告仍在飞的请求数', () => {
  it('有在途请求时断连报告准确计数，空闲断连报告 0', async () => {
    const busyCounts: number[] = []
    const busyUpstream = fakeUpstream({ 'tools/call': ['stream'] })
    const busyHost = fakeHost()
    const busyDone = bridgeStdioToHttp(busyHost.host, busyUpstream.upstream, { onClose: (count) => busyCounts.push(count) })
    await busyHost.started
    busyHost.host.onmessage?.(toolCall(1))
    await nextTurn()
    busyHost.host.onclose?.()
    await busyDone
    expect(busyCounts).toEqual([1])

    const idleCounts: number[] = []
    const idleUpstream = fakeUpstream({})
    const idleHost = fakeHost()
    const idleDone = bridgeStdioToHttp(idleHost.host, idleUpstream.upstream, { onClose: (count) => idleCounts.push(count) })
    await idleHost.started
    idleHost.host.onclose?.()
    await idleDone
    expect(idleCounts).toEqual([0])
  })
})
