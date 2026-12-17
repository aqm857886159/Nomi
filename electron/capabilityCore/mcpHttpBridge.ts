// 能力核 · 只会 stdio 的宿主（Claude Desktop）→ 本机 HTTP 的转发桥（设计卡第 2 段）。
//
// 帧原样两头搬：宿主那一侧（stdio）收到什么就发给 Nomi 的 HTTP 端点，Nomi 回什么（响应、进度、
// 确认弹框请求、list_changed）就原样还给宿主。这里**没有任何领域逻辑**：不认工具、不碰审批、不改参数。
// HTTP 传输本身要处理的事：
//   ① initialize 的响应回来时把协商出的协议版本告诉 HTTP 传输（规范要求后续请求带 MCP-Protocol-Version 头；
//      平常由 SDK 的 Client 做，转发桥没有 Client，只好在这里看一眼那一帧）；
//   ② Nomi 连不上（没开）时，给宿主那个请求回一帧错误，而不是让它干等到超时；
//   ③ Nomi 回 404（会话号作废：Nomi 重启了 / 会话被挤掉）时，用宿主当初那条 initialize 在上游重新握手，
//      再把这一个没被受理的请求重发一次（404 发生在受理之前，重发不会重复执行写入或生成）；
//      重握手不成才如实说「会话已失效」。错误文案按原因区分：没开 / 会话失效 / 身份没过 / 其它，不再一律说「请先打开 Nomi」。
//   ④ POST 受理后断流也要给宿主终态。此时写入可能已经执行，只允许重试可重复请求。
// 必须 electron-free：转发口跑在裸 Node 上。
import type { JSONRPCMessage, Transport } from '@modelcontextprotocol/server'
import type { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { isTransportLevelFailure, outboundRequestWasNeverWritten } from '../outboundDispatchEvidence'
import { ignoreExpectedError } from '../shared/expectedError'

export const NOMI_UNREACHABLE_MESSAGE =
  '连不上 Nomi：请先打开 Nomi 再试。 / Cannot reach Nomi: open the Nomi app first, then try again.'

export const NOMI_SESSION_LOST_MESSAGE =
  'Nomi 这边的会话已失效，自动重连没成功：请在助手里重新连接 Nomi（或重启这个助手）。 / The Nomi session expired and automatic reconnect failed: reconnect Nomi in your assistant (or restart it).'
export const NOMI_AUTH_MESSAGE =
  'Nomi 没认出这个助手的身份：请在 Nomi 设置里重新接入这个助手。 / Nomi did not accept this assistant identity: reconnect it from Nomi settings.'

export const NOMI_INTERRUPTED_MESSAGE =
  '连接中断了一下，这次操作可能已经执行：请先查看结果再决定要不要重试，不要直接重发。 / The connection dropped and this call may already have run: check the result before retrying.'

const INTERNAL_CALL_TIMEOUT_MS = 10_000
/**
 * 探活最多问几次。Nomi 同端口重启后，连接池里还留着几条指向旧进程的空闲 keep-alive 连接：拿它们发请求被对面
 * 复位（ECONNRESET），每条失败一次就被丢掉。只有「证明一个字节都没写出去」（拒连 / DNS，见 outboundDispatchEvidence）
 * 才算 Nomi 没开；连接层复位就换条连接再问——ping 天然可重复，多问不花钱、不改画布。超时不再问（Nomi 卡住了，多等无益）。
 */
const PROBE_ATTEMPTS = 4
/** 天然可重复的请求：重发不会花钱、不会改画布。其余（tools/call 等）连接状态不明时绝不重发。 */
const IDEMPOTENT_METHODS = /^(ping|tools\/list|resources\/(list|read|templates\/list)|prompts\/(list|get)|completion\/complete|logging\/setLevel)$/

type FailureKind = 'unreachable' | 'session-lost' | 'unauthenticated' | 'interrupted' | 'other'
type PendingRequest = { token: symbol; method: string; fail: (kind: FailureKind) => void }

/** 上游发送失败的原因：只看 HTTP 状态与是否根本没连上，不看文案。 */
function classifyUpstreamFailure(error: unknown): FailureKind {
  const status = (error as { status?: unknown } | null)?.status
  if (status === 404) return 'session-lost'
  if (status === 401 || status === 403) return 'unauthenticated'
  if (typeof status === 'number') return 'other'
  return 'unreachable'
}

function failureMessage(kind: FailureKind): string {
  if (kind === 'unreachable') return NOMI_UNREACHABLE_MESSAGE
  if (kind === 'session-lost') return NOMI_SESSION_LOST_MESSAGE
  if (kind === 'unauthenticated') return NOMI_AUTH_MESSAGE
  if (kind === 'interrupted') return NOMI_INTERRUPTED_MESSAGE
  return 'Nomi 请求失败，请先核对操作结果，不要直接重发。 / Nomi request failed; check the result before retrying.'
}

function requestIdOf(message: JSONRPCMessage): string | number | undefined {
  return 'method' in message && 'id' in message && (typeof message.id === 'string' || typeof message.id === 'number') ? message.id : undefined
}

/**
 * 把宿主侧传输（downstream）与 Nomi 的 HTTP 传输（upstream）接起来。任一侧关掉，两侧都收；
 * 返回的 Promise 在两侧都关完后结束（转发口进程据此退出）。
 */
export async function bridgeStdioToHttp(
  downstream: Transport,
  upstream: StreamableHTTPClientTransport,
  hooks: Readonly<{ onError?: (error: Error) => void }> = {},
): Promise<void> {
  const pendingRequests = new Map<string | number, PendingRequest>()
  // 桥自己发的请求（ping 探活 / 重握手）：回复只给桥，不转给宿主。
  const internal = new Map<string, { resolve: () => void; reject: (error: Error) => void }>()
  let closing = false
  let finished!: () => void
  const done = new Promise<void>((resolve) => { finished = resolve })
  const report = (error: unknown) => hooks.onError?.(error instanceof Error ? error : new Error(String(error)))

  const closeBoth = async () => {
    if (closing) return
    closing = true
    pendingRequests.clear()
    for (const call of internal.values()) call.reject(new Error('MCP bridge closed'))
    // 宿主走了：先让 Nomi 那边收掉这条会话（中止在途调用），再关本地两头。
    await upstream.terminateSession().catch((error) => ignoreExpectedError('mcp-http-bridge-terminate-session-best-effort', error))
    await Promise.allSettled([upstream.close(), downstream.close()])
    finished()
  }

  // 宿主当初那条 initialize：上游会话作废时用它原样重握手（同一个宿主、同一份能力声明）。
  let hostInitialize: (JSONRPCMessage & { method: string; params?: unknown }) | null = null
  let internalSeq = 0
  let recovering: Promise<boolean> | null = null

  const internalCall = (method: string, params: unknown): Promise<void> => {
    const id = `nomi-bridge-${(internalSeq += 1)}`
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => internal.get(id)?.reject(new Error(`${method} timed out`)), INTERNAL_CALL_TIMEOUT_MS)
      internal.set(id, {
        resolve: () => { clearTimeout(timer); internal.delete(id); resolve() },
        reject: (error) => { clearTimeout(timer); internal.delete(id); reject(error) },
      })
      upstream.send({ jsonrpc: '2.0', id, method, params } as JSONRPCMessage, {
        onRequestStreamEnd: () => internal.get(id)?.reject(new Error(`${method} response stream interrupted`)),
      }).catch((error: unknown) => {
        internal.get(id)?.reject(error instanceof Error ? error : new Error(String(error)))
      })
    })
  }

  /** 在上游开一条新会话；成功才算数。并发的失效请求共用同一次重握手。 */
  const recoverSession = (): Promise<boolean> => {
    if (closing || !hostInitialize) return Promise.resolve(false)
    if (recovering) return recovering
    const init = hostInitialize
    recovering = (async () => {
      try {
        await internalCall(init.method, init.params)
        if (closing) return false
        await upstream.send({ jsonrpc: '2.0', method: 'notifications/initialized' } as JSONRPCMessage)
        return true
      } catch (error) {
        if (!closing) report(error)
        return false
      } finally {
        recovering = null
      }
    })()
    return recovering
  }

  /**
   * 没拿到状态码的失败（连接被重置 / 连不上）：用 ping 问，分清「Nomi 没开」「会话丢了」「连接抖了一下」。
   * 「没开」只认拒连这类证据；复位是旧连接被对面关了，换条连接再问（2026-10-18：同端口重启后头两次 ping 都撞旧连接，
   * 旧写法第一次复位就判「没开」，Nomi 明明开着却叫用户「请先打开 Nomi」）。
   */
  const probeUpstream = async (): Promise<'alive' | 'session-lost' | 'down'> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await internalCall('ping', undefined)
        return 'alive'
      } catch (error) {
        const kind = classifyUpstreamFailure(error)
        if (kind === 'session-lost') return 'session-lost'
        // 再问的只有连接层复位（旧连接被关）；拒连 = 证据确凿没开，超时 = Nomi 卡住了，都不再问。
        const staleConnection = kind === 'unreachable' && isTransportLevelFailure(error) && !outboundRequestWasNeverWritten(error)
        if (closing || !staleConnection || attempt >= PROBE_ATTEMPTS) return 'down'
      }
    }
  }

  const forward = async (message: JSONRPCMessage, id: string | number | undefined, allowRecovery = true): Promise<void> => {
    if (closing) return
    const method = 'method' in message ? message.method : ''
    const fail = (kind: FailureKind) => {
      if (!closing && id !== undefined) void downstream.send({ jsonrpc: '2.0', id, error: { code: -32000, message: failureMessage(kind) } }).catch(report)
    }
    const attempt = { token: Symbol(), method, fail }
    if (id !== undefined) pendingRequests.set(id, attempt)

    // send 拒绝和 SSE 提前结束只结算一次。重试沿用宿主 id，旧流的 EOF 不能结算新尝试。
    const recoverFailure = async (kind: FailureKind, error?: unknown) => {
      if (closing) return
      if (id !== undefined) {
        if (pendingRequests.get(id)?.token !== attempt.token) return
        pendingRequests.delete(id)
      }
      report(error ?? new Error(`${method} response stream interrupted`))
      if (!allowRecovery || method === 'initialize') return attempt.fail(kind)
      // 只有本次 POST 直接返回 404 才能确定没有执行。后续 ping 的 404 不能证明这一点。
      if (kind === 'session-lost') {
        if (!(await recoverSession())) return attempt.fail('session-lost')
      } else if (kind === 'unreachable' || kind === 'interrupted') {
        const state = await probeUpstream()
        if (state === 'down') return attempt.fail('unreachable')
        if (state === 'session-lost' && !(await recoverSession())) return attempt.fail('session-lost')
        if (!IDEMPOTENT_METHODS.test(method)) return attempt.fail('interrupted')
      } else return attempt.fail(kind)
      await forward(message, id, false)
    }

    try {
      if (id === undefined) await upstream.send(message)
      else await upstream.send(message, {
        onRequestStreamEnd: () => { void recoverFailure('interrupted') },
      })
    } catch (error) {
      await recoverFailure(classifyUpstreamFailure(error), error)
    }
  }

  downstream.onmessage = (message) => {
    const id = requestIdOf(message)
    if (id !== undefined && 'method' in message && message.method === 'initialize') {
      hostInitialize = message
    }
    void forward(message, id)
  }
  upstream.onmessage = (message) => {
    if (closing) return
    if (('result' in message || 'error' in message) && message.id != null) {
      const call = typeof message.id === 'string' ? internal.get(message.id) : undefined
      const pending = pendingRequests.get(message.id)
      if ('result' in message && (call || pending?.method === 'initialize')) {
        const version = message.result?.protocolVersion
        if (typeof version === 'string') upstream.setProtocolVersion(version)
      }
      if (call) {
        if ('result' in message) call.resolve()
        else call.reject(new Error(message.error.message))
        return
      }
      pendingRequests.delete(message.id)
    }
    downstream.send(message).catch(report)
  }
  downstream.onclose = () => { void closeBoth() }
  upstream.onclose = () => { void closeBoth() }
  downstream.onerror = report
  upstream.onerror = report

  await upstream.start()
  await downstream.start()
  return done
}
