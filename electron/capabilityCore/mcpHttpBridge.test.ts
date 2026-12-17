// 转发口的失败分类（2026-10-18）：Nomi 同端口重启后，连接池里指向旧进程的空闲连接被对面复位（ECONNRESET），
// 旧写法第一次复位就判「Nomi 没开」，宿主看到「请先打开 Nomi」——Nomi 明明开着。满负荷下 mcpHostReliability 的重启用例
// 12/12 复现；这里用假的上游把两种失败的真实形状（undici 的 `fetch failed` + cause）钉死，不依赖机器忙不忙。
import { once } from 'node:events'
import http from 'node:http'
import { setImmediate as nextTurn } from 'node:timers/promises'
import type { JSONRPCMessage, Transport } from '@modelcontextprotocol/server'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { describe, expect, it } from 'vitest'

import { bridgeStdioToHttp, NOMI_INTERRUPTED_MESSAGE, NOMI_SESSION_LOST_MESSAGE, NOMI_UNREACHABLE_MESSAGE } from './mcpHttpBridge'

/** undici 抛出来的样子：外壳只说 fetch failed，真相在 cause。 */
const resetError = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET', syscall: 'read' }) })
const refusedError = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { code: 'ECONNREFUSED', syscall: 'connect' }) })
const sessionGone = () => Object.assign(new Error('Session not found'), { status: 404 })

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
    expect.soft(received).toEqual([failure(message)])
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
