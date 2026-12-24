// 能力核 · MCP 本机 HTTP 直连（Streamable HTTP，设计卡 docs/plan/2026-10-05-mcp-official-sdk.md 第 2 段）。
//
// 宿主（Claude Code / Codex / Cursor）直连 http://127.0.0.1:<端口>/mcp，不再每次拉起一个启动器进程。
// 这里只管 HTTP 这一层：只听 127.0.0.1、Host / Origin 只认本机（防 DNS 重绑定）、按身份头认人、按会话分配
// 协议实例。协议本身（握手、路由、取消、进度、请求关联）是 SDK 的 Streamable HTTP 传输 + 同一个
// createNomiMcpServer；工具、付费审批、取消、进度走的都是 stdio 那一份 Server，没有第二条派发路径。
//
// 认人：与回环 RPC 同一套签名身份（x-nomi-mcp-client + x-nomi-mcp-client-proof）。没通过的请求一律回
// 同一帧 -32001（mcpUnauthenticatedResponse），与 stdio 上的拒绝逐字相同；已建立的会话换了身份同样拒。
//
// 本文件必须保持 electron-free：单测与特征测试直接起它（不起 Electron）。
import crypto from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { NodeStreamableHTTPServerTransport, localhostHostValidation, localhostOriginValidation } from '@modelcontextprotocol/node'
import {
  DEFAULT_MAX_REQUEST_BODY_SIZE, isInitializeRequest, isJsonContentType, isJSONRPCRequest, isJSONRPCResponse,
  parseJSONRPCMessage, type JSONRPCMessage,
} from '@modelcontextprotocol/server'

import { createMcpConnectionContext, McpConnectionAuthenticationError, type McpConnectionContext } from './mcpConnectionContext'
import { ignoreExpectedError } from '../shared/expectedError'
import { MCP_HTTP_CLIENT_HEADER, MCP_HTTP_CLIENT_PROOF_HEADER, MCP_HTTP_PATH, MCP_VERIFY_PROBE_NAME } from './mcpHttpEndpoint'
import { createLoopbackGenerationConfirmation, callMcpLoopbackRpc } from './mcpLoopbackRpcCall'
import { createNomiMcpServer, jsonRpcErrorResponse, MCP_REQUEST_SIGNAL, mcpUnauthenticatedResponse, type McpInvokeOptions, type NomiMcpServer, type NomiMcpSessionOptions } from './mcpProtocol'
import { SUPPORTED_PROTOCOL_VERSIONS, isPassiveRequest } from './mcpPassiveDiscovery'
import { verifyMcpClient } from './security'
import type { ResultLocale } from './mcpToolResults'

/** 一条 HTTP 会话认出来的人：连接身份（租约绑它）+ 这次用的 proof（会话内每个请求都得一样）。 */
type McpHttpIdentity = Readonly<{ connection: McpConnectionContext; proof: string }>

type McpHttpServerOptions = Readonly<{
  /** 0 = 随机（走查 / 单测）。 */
  port: number
  /** 每条会话一个协议实例（createNomiMcpServer）。生产用 createLoopbackMcpHttpSession。 */
  sessionFor: (identity: McpHttpIdentity) => NomiMcpServer
  /** 真叫 Nomi 干活的请求到达（与回环 RPC 同一个「后台活动」信号，用来推迟空闲自退；见 keepsNomiAwake）。 */
  onActivity?: () => void
  /** 一个已验证的助手完成了握手（自报名只作展示）。Nomi 自己的连接测试（nomi-verify）不算。 */
  onClientConnected?: (client: string, reportedName: string | undefined) => void
  onSessionError?: (error: Error, context: Readonly<{ client: string; sessionId?: string }>) => void
  /** 同时保留的会话上限；超出时关掉最久没动静的那条（宿主不总会发 DELETE）。 */
  maxSessions?: number
}>

export type McpHttpServerHandle = Readonly<{ port: number; url: string; sessionCount: () => number; close: () => Promise<void> }>

type Session = { transport: NodeStreamableHTTPServerTransport; nomi: NomiMcpServer; client: string; proof: string; lastSeen: number; probe: boolean }

function firstHeader(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] ?? '' : value ?? '').trim()
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent || res.writableEnded) return
  const body = JSON.stringify(payload)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) })
  res.end(body)
}

async function readJsonBody(req: http.IncomingMessage): Promise<{ ok: true; value: unknown } | { ok: false; status: number; message: string }> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > DEFAULT_MAX_REQUEST_BODY_SIZE) return { ok: false, status: 413, message: 'Request body too large. Send a smaller request.' }
    chunks.push(chunk as Buffer)
  }
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }
  } catch {
    return { ok: false, status: 400, message: 'Parse error. Send valid JSON.' }
  }
}

/** 一帧（或一批）客户端消息里每个请求都回 -32001；只有通知 / 响应的批次回 202（规范：无需回内容）。 */
function rejectUnauthenticated(res: http.ServerResponse, method: string | undefined, body: unknown): void {
  if (method !== 'POST') {
    sendJson(res, 403, jsonRpcErrorResponse(null, -32001, new McpConnectionAuthenticationError().message))
    return
  }
  const messages = (Array.isArray(body) ? body : [body]) as Array<Partial<JSONRPCMessage> | null>
  const replies = messages
    .filter((message): message is JSONRPCMessage & { id: string | number; method: string } =>
      Boolean(message && typeof message === 'object' && 'method' in message && 'id' in message && (typeof message.id === 'string' || typeof message.id === 'number')))
    .map((message) => mcpUnauthenticatedResponse(message.id))
  if (replies.length === 0) {
    res.writeHead(202).end()
    return
  }
  sendJson(res, 200, Array.isArray(body) ? replies : replies[0])
}

/** 只决定能否为握手腾位置。拒绝响应和错误事件仍由 SDK 的 handlePostRequest 产生。 */
function canAdmitSession(req: http.IncomingMessage, body: unknown): boolean {
  const accept = req.headers.accept
  if (!accept?.includes('application/json') || !accept.includes('text/event-stream')) return false
  if (!isJsonContentType(req.headers['content-type'])) return false
  try {
    const parsed = parseJSONRPCMessage(body)
    return isJSONRPCRequest(parsed) && isInitializeRequest(parsed)
  } catch {
    return false
  }
}

/**
 * 后台空闲钟只认「真叫 Nomi 干活」：非被动请求，或宿主回答 Nomi 发出的请求（确认弹框）。被动发现、探活、通知、
 * GET 流、DELETE 都不续——宿主周期刷新列表不该让后台拉起的 Nomi 一直不退（09-28 #916 合同，被动判定只在共用核）。
 */
export function keepsNomiAwake(body: unknown): boolean {
  const frames = Array.isArray(body) ? body : [body]
  return frames.some((frame) => isJSONRPCResponse(frame) || (isJSONRPCRequest(frame) && !isPassiveRequest(frame)))
}

export function startMcpHttpServer(options: McpHttpServerOptions): Promise<McpHttpServerHandle> {
  const sessions = new Map<string, Session>()
  const maxSessions = options.maxSessions ?? 32
  const validateHost = localhostHostValidation()
  const validateOrigin = localhostOriginValidation()

  async function evictIfFull(): Promise<boolean> {
    while (sessions.size >= maxSessions) {
      // 先挤「测试连接」的探针，再轮到真实空闲会话里最久没动静的那条；绝不掐断仍在途的请求。
      const evictable = [...sessions.entries()]
        .filter(([, entry]) => entry.nomi.inFlightCount() === 0)
        .sort((a, b) => Number(b[1].probe) - Number(a[1].probe) || a[1].lastSeen - b[1].lastSeen)
      const oldest = evictable[0]
      if (!oldest) return false
      sessions.delete(oldest[0])
      await oldest[1].nomi.close().catch((error) => ignoreExpectedError('mcp-http-evicted-session-close-best-effort', error))
    }
    return true
  }

  async function openSession(client: string, proof: string, req: http.IncomingMessage, res: http.ServerResponse, body: unknown): Promise<void> {
    if (canAdmitSession(req, body) && !(await evictIfFull())) {
      sendJson(res, 503, jsonRpcErrorResponse(null, -32000, 'Too many active MCP sessions; retry after an in-flight call finishes'))
      return
    }
    const connection = createMcpConnectionContext({ client, proof })
    const nomi = options.sessionFor({ connection, proof })
    let sessionId: string | undefined
    const reportedName = (body as { params?: { clientInfo?: { name?: unknown } } } | null)?.params?.clientInfo?.name
    const probe = reportedName === MCP_VERIFY_PROBE_NAME
    const transport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      supportedProtocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
      onsessioninitialized: (id) => {
        sessionId = id
        sessions.set(id, { transport, nomi, client, proof, lastSeen: Date.now(), probe })
        if (!probe) options.onClientConnected?.(client, typeof reportedName === 'string' ? reportedName : undefined)
      },
      onsessionclosed: (id) => {
        const closed = sessions.get(id)
        sessions.delete(id)
        void closed?.nomi.close().catch((error) => ignoreExpectedError('mcp-http-session-closed-best-effort', error))
      },
    })
    // SDK 仅在 DELETE 时调用 onsessionclosed，直接关闭 Server 也要释放会话。
    nomi.onClose(() => { if (sessionId) sessions.delete(sessionId) })
    const previousOnError = nomi.server.onerror
    nomi.server.onerror = (error) => {
      previousOnError?.call(nomi.server, error)
      if (options.onSessionError) options.onSessionError(error, { client, sessionId })
      else process.stderr.write(`[nomi-mcp-http] mcp-http-transport-error ${JSON.stringify({ client, sessionId, message: error.message })}\n`)
    }
    try {
      await nomi.connect(transport)
      await transport.handleRequest(req, res, body)
    } finally {
      if (!sessionId) await nomi.close().catch(() => undefined)
    }
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (!validateHost(req, res) || !validateOrigin(req, res)) return
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    if (pathname !== MCP_HTTP_PATH) {
      sendJson(res, 404, jsonRpcErrorResponse(null, -32000, `Not found. Connect to ${MCP_HTTP_PATH}.`))
      return
    }
    let body: unknown
    if (req.method === 'POST') {
      const read = await readJsonBody(req)
      if (!read.ok) {
        sendJson(res, read.status, jsonRpcErrorResponse(null, read.status === 400 ? -32700 : -32000, read.message))
        return
      }
      body = read.value
    }
    const client = firstHeader(req.headers[MCP_HTTP_CLIENT_HEADER])
    const proof = firstHeader(req.headers[MCP_HTTP_CLIENT_PROOF_HEADER])
    const verified = verifyMcpClient(client, proof)
    const sessionId = firstHeader(req.headers['mcp-session-id'])
    const session = sessionId ? sessions.get(sessionId) : undefined
    // 认人在找会话之前：没过的请求连「这个会话存不存在」都不告诉它。会话内每个请求都得是开会话的那个人。
    if (!verified || (session && (session.client !== verified || session.proof !== proof))) {
      rejectUnauthenticated(res, req.method, body)
      return
    }
    if (keepsNomiAwake(body)) options.onActivity?.()
    if (session) {
      await session.transport.handleRequest(req, res, body)
      if (res.statusCode < 400) session.lastSeen = Date.now()
      return
    }
    if (sessionId) {
      sendJson(res, 404, jsonRpcErrorResponse(null, -32001, 'Session not found. Reconnect to Nomi.'))
      return
    }
    // 无 id 的 initialize 是通知，不能开会话。带 id 的坏帧仍交给 SDK 回错。
    if (req.method === 'POST' && body && typeof body === 'object' && 'id' in body && 'method' in body && body.method === 'initialize') {
      await openSession(verified, proof, req, res, body)
      return
    }
    sendJson(res, 400, jsonRpcErrorResponse(null, -32000, 'Bad Request: No valid session ID provided. Initialize a session first.'))
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => {
      sendJson(res, 500, jsonRpcErrorResponse(null, -32603, 'Nomi could not complete the request. Check the current state before retrying.'))
    })
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    // 只 127.0.0.1：外网 / 局域网够不着（与回环 RPC 同一条底线）。
    server.listen(options.port, '127.0.0.1', () => {
      server.off('error', reject)
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        url: `http://127.0.0.1:${port}${MCP_HTTP_PATH}`,
        sessionCount: () => sessions.size,
        close: async () => {
          const open = [...sessions.values()]
          sessions.clear()
          await Promise.all(open.map((session) => session.nomi.close().catch((error) => ignoreExpectedError('mcp-http-server-close-session-best-effort', error))))
          await new Promise<void>((done) => {
            server.close(() => done())
            server.closeAllConnections()
          })
        },
      })
    })
  })
}

/**
 * 生产用的会话：HTTP 会话里的每次领域调用都走回环 RPC 进本进程的 rpcServer——与两条 stdio 启动器
 * 完全同一扇门（同样的认人、租约、渲染层 / 磁盘网关选路、收据），HTTP 这一层不另写派发。
 * 这是 McpHost 的第三个生产装配点（由 createNomiMcpServer(Required<McpHost>) 在编译期确保三处接齐全部成员）。
 */
export function createLoopbackMcpHttpSession(deps: Readonly<{
  identity: McpHttpIdentity
  rpc: () => { port: number; token: string } | null
  /** 回环这一跳用哪个 fetch（主进程注入 appFetch，与 Electron stdio 那条同一个）。 */
  fetchImpl: typeof fetch
  getLocale: () => ResultLocale
  onClientDetected?: (name: string) => void
  askUser?: NomiMcpSessionOptions['askUser']
}>): NomiMcpServer {
  const call = (method: string, params: Record<string, unknown>, options?: McpInvokeOptions) => {
    const instance = deps.rpc()
    if (!instance) return Promise.reject(new Error('Nomi 的本机服务还没就绪，请稍后再试。 / Nomi is still starting; try again in a moment.'))
    const requestSignal = (params as Record<PropertyKey, unknown>)[MCP_REQUEST_SIGNAL] as AbortSignal | undefined
    return callMcpLoopbackRpc({
      instance,
      fetchImpl: deps.fetchImpl,
      clientProof: deps.identity.proof,
      connection: deps.identity.connection,
      method,
      params,
      ...(options || requestSignal ? { options: { ...options, ...(requestSignal ? { signal: requestSignal } : {}) } } : {}),
    })
  }
  const generationConfirmation = createLoopbackGenerationConfirmation({
    rpcIfOpen: (method, params) => (deps.rpc() ? call(method, params) : undefined),
    authenticatedClient: () => deps.identity.connection.authenticatedClient,
  })
  return createNomiMcpServer({
    invoke: call,
    // 本进程就是活着的 Nomi：被动发现也可以直接问它。
    invokeIfOpen: call,
    isAppOpen: () => true,
    getAuthenticatedClient: () => deps.identity.connection.authenticatedClient,
    confirmGenerationInNomi: generationConfirmation.confirmGenerationInNomi,
    verifyClientGenerationConfirmation: generationConfirmation.verifyClientGenerationConfirmation,
    getLocale: deps.getLocale,
    onClientDetected: (name) => deps.onClientDetected?.(name),
    onClientConnected: null,
  }, deps.askUser ? { askUser: deps.askUser } : undefined)
}
