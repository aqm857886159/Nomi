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
//   ⑤ 可选的 offline（转发口给）：Nomi 没开时被动帧（发现 / 探活 / 静态面板）交给共用核在本地答，不拉起 Nomi；
//      第一个真调用才冷启，再用宿主那条 initialize 在上游补握手、转发这一次、告诉宿主列表变了。
//      上游会话跟哪个实例握的手记在 sessionWith，一张表（docs/plan/2026-12-17-mcp-session-home.md ★4）决定每一帧去哪。
// 必须 electron-free：转发口跑在裸 Node 上。
import type { JSONRPCMessage, JSONRPCRequest, Transport } from '@modelcontextprotocol/server'
import type { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { isTransportLevelFailure, outboundRequestWasNeverWritten } from '../outboundDispatchEvidence'
import { ignoreExpectedError } from '../shared/expectedError'
import { ForwarderTargetRefused } from './mcpHttpEndpoint'
import { jsonRpcErrorResponse } from './mcpProtocol'

export const NOMI_UNREACHABLE_MESSAGE =
  '连不上 Nomi：请先打开 Nomi 再试。 / Cannot reach Nomi: open the Nomi app first, then try again.'

export const NOMI_LEGACY_UNSIGNED_ENTRY_MESSAGE =
  '这条 Nomi 连接来自旧版本，已无法直接验证身份：请先打开一次 Nomi 让它自动更新连接配置，再重启这个助手。 / This Nomi connection is from an older version and cannot be verified: open Nomi once so the connection auto-updates, then restart this assistant.'

export const NOMI_SESSION_LOST_MESSAGE =
  'Nomi 这边的会话已失效，自动重连没成功：请在助手里重新连接 Nomi（或重启这个助手）。 / The Nomi session expired and automatic reconnect failed: reconnect Nomi in your assistant (or restart it).'
const NOMI_AUTH_MESSAGE =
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

/** 重新握手后，宿主手里的三份列表可能已经过时（冷启后才读得到技能库；Nomi 换了版本）：照规范发 list_changed 让它重列。 */
const LIST_CHANGED_NOTIFICATIONS = ['notifications/tools/list_changed', 'notifications/resources/list_changed', 'notifications/prompts/list_changed'] as const

/**
 * Nomi 没开时转发口自己能做的事。只给通过身份校验、地址正是稳定地址的条目（不信任的条目一帧也不答、一次也不拉起）。
 */
export type OfflineDiscovery = Readonly<{
  /** 被动帧（mcpPassiveDiscovery.isPassiveRequest）：没有活 Nomi 时本地答，不冷启。 */
  isPassive: (request: JSONRPCRequest) => boolean
  /** 本地答一帧被动请求（共用核每帧新起一个 SDK Server，答完就丢）。 */
  answer: (request: JSONRPCRequest) => Promise<JSONRPCMessage>
  /** 此刻能收身份的那个活 Nomi 是谁（pid:startedAt）；没有就是 null。 */
  instance: () => string | null
  /** 把 Nomi 后台冷启到 HTTP 可连；没有 = 条目没带启动命令，真调用只回「请先打开 Nomi」。 */
  boot?: (signal: AbortSignal) => Promise<void>
}>

/**
 * 把宿主侧传输（downstream）与 Nomi 的 HTTP 传输（upstream）接起来。任一侧关掉，两侧都收；
 * 返回的 Promise 在两侧都关完后结束（转发口进程据此退出）。
 */
export async function bridgeStdioToHttp(
  downstream: Transport,
  upstream: StreamableHTTPClientTransport,
  hooks: Readonly<{ onError?: (error: Error) => void; onClose?: (inFlightAtClose: number) => void; offline?: OfflineDiscovery }> = {},
): Promise<void> {
  const offline = hooks.offline
  const pendingRequests = new Map<string | number, PendingRequest>()
  // 桥自己发的请求（ping 探活 / 重握手）：回复只给桥，不转给宿主。
  const internal = new Map<string, { resolve: () => void; reject: (error: Error) => void }>()
  let closing = false
  let finished!: () => void
  const done = new Promise<void>((resolve) => { finished = resolve })
  const report = (error: unknown) => hooks.onError?.(error instanceof Error ? error : new Error(String(error)))

  // 正在等冷启 / 补握手的宿主请求：宿主取消或桥关掉时中止等待（冷启本身随 lifetime 中止）。
  const waking = new Map<string | number, AbortController>()
  const lifetime = new AbortController()
  const closeBoth = async () => {
    if (closing) return
    closing = true
    const inFlightAtClose = pendingRequests.size + waking.size
    pendingRequests.clear()
    lifetime.abort()
    for (const controller of waking.values()) controller.abort()
    waking.clear()
    hooks.onClose?.(inFlightAtClose)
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
  // 上游这条会话是跟哪个 Nomi 实例握的手（offline 才用）。null = 上游没有可用会话（本地答的握手 / 实例已经走了）。
  let sessionWith: string | null = null
  let booting: Promise<void> | null = null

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
        const handshakeWith = offline?.instance() ?? null
        await internalCall(init.method, init.params)
        if (closing) return false
        await upstream.send({ jsonrpc: '2.0', method: 'notifications/initialized' } as JSONRPCMessage)
        sessionWith = handshakeWith
        for (const method of LIST_CHANGED_NOTIFICATIONS) await downstream.send({ jsonrpc: '2.0', method } as JSONRPCMessage).catch(report)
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

  const replyError = (id: string | number, message: string) => {
    if (!closing) void downstream.send(jsonRpcErrorResponse(id, -32000, message)).catch(report)
  }

  const answerLocally = async (discovery: OfflineDiscovery, request: JSONRPCRequest): Promise<void> => {
    try {
      const reply = await discovery.answer(request)
      if (!closing) await downstream.send(reply)
    } catch (error) {
      report(error)
      replyError(request.id, NOMI_UNREACHABLE_MESSAGE)
    }
  }

  /** 冷启单飞：并发的真调用共用一次启动；宿主取消只撤自己的等待，不撤别人的启动。 */
  const bootOnce = (discovery: OfflineDiscovery & { boot: NonNullable<OfflineDiscovery['boot']> }, signal: AbortSignal): Promise<void> => {
    booting ??= discovery.boot(lifetime.signal).finally(() => { booting = null })
    return new Promise<void>((resolve, reject) => {
      const onAbort = () => reject(signal.reason ?? new Error('MCP request cancelled'))
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true })
      booting!.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
    })
  }

  /**
   * offline 在场时每一帧去哪（设计卡 ★4 的状态表）：
   *   宿主 initialize：Nomi 开着 → 转发并记下会话跟谁握手；没开 → 本地答。
   *   带 id 的请求：会话正连着此刻这个实例 → 转发；没开且被动 → 本地答；没开、非被动、不能冷启 → 「请先打开 Nomi」；
   *     其余（没开、实例换了、会话是本地握的）→ 非被动先确保 Nomi 可连（必要时冷启）→ 用宿主的 initialize 补握手 → 转发；
   *     被动帧只补握手不冷启，补不上仍本地答。
   *   通知 / 宿主对上游请求的回复：只在会话正连着此刻这个实例时转发；否则丢（本地握手后的 initialized 不该落到别处）。
   */
  const route = async (discovery: OfflineDiscovery, message: JSONRPCMessage, id: string | number | undefined, allowRecovery = true): Promise<void> => {
    if (closing) return
    if (id === undefined) {
      if ('method' in message && message.method === 'notifications/cancelled') {
        const cancelled = (message.params as { requestId?: unknown } | undefined)?.requestId
        const waiter = typeof cancelled === 'string' || typeof cancelled === 'number' ? waking.get(cancelled) : undefined
        if (waiter) return void waiter.abort()
      }
      const live = discovery.instance()
      if (live !== null && live === sessionWith) await forward(message, undefined)
      return
    }
    const request = message as JSONRPCRequest
    const live = discovery.instance()
    if (request.method === 'initialize') {
      if (live === null) return answerLocally(discovery, request)
      sessionWith = live
      return forward(message, id, allowRecovery)
    }
    if (live !== null && live === sessionWith) return forward(message, id, allowRecovery)
    const passive = discovery.isPassive(request)
    if (live === null && passive) return answerLocally(discovery, request)
    const { boot } = discovery
    if (live === null && !boot) return replyError(id, NOMI_UNREACHABLE_MESSAGE)
    const waiter = new AbortController()
    waking.set(id, waiter)
    let recovered: boolean
    try {
      // 真调用先确保有一个真能连上的 Nomi（广告在、端口却不受理的旧实例由冷启核退役后重拉）；Nomi 好好开着时这一步立即返回。
      if (!passive && boot) await bootOnce({ ...discovery, boot }, waiter.signal)
      recovered = !waiter.signal.aborted && await recoverSession()
    } catch (error) {
      if (waiter.signal.aborted || closing) return
      report(error)
      return passive ? answerLocally(discovery, request) : replyError(id, error instanceof Error && error.message ? error.message : NOMI_UNREACHABLE_MESSAGE)
    } finally {
      waking.delete(id)
    }
    if (waiter.signal.aborted || closing) return
    if (recovered) return forward(message, id, allowRecovery)
    if (passive) return answerLocally(discovery, request)
    return replyError(id, failureMessage(discovery.instance() === null ? 'unreachable' : 'session-lost'))
  }

  const forward = async (message: JSONRPCMessage, id: string | number | undefined, allowRecovery = true): Promise<void> => {
    if (closing) return
    const method = 'method' in message ? message.method : ''
    const fail = (kind: FailureKind) => {
      if (id !== undefined) replyError(id, failureMessage(kind))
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
      // 握手时 Nomi 刚好不在：照没开处理，本地答（offline 才有）。
      if (offline && method === 'initialize' && kind === 'unreachable' && id !== undefined) {
        sessionWith = null
        return answerLocally(offline, message as JSONRPCRequest)
      }
      if (!allowRecovery || method === 'initialize') return attempt.fail(kind)
      // 只有本次 POST 直接返回 404 才能确定没有执行。后续 ping 的 404 不能证明这一点。
      if (kind === 'session-lost') {
        if (!(await recoverSession())) return attempt.fail('session-lost')
      } else if (kind === 'unreachable' || kind === 'interrupted') {
        const state = await probeUpstream()
        // Nomi 走了：被动帧照没开处理；真调用只有能证明一个字节都没写出去才可以冷启后再发（受理后断掉的绝不重放）。
        // ForwarderTargetRefused 发生在 forwarderFetch 调 send 之前（一个字节都没发），且只在 trusted（offline 在场）且实例确已离开时重试。
        if (state === 'down' && offline && id !== undefined) {
          const neverSent = error !== undefined && (
            outboundRequestWasNeverWritten(error)
            || (error instanceof ForwarderTargetRefused && offline.instance() === null)
          )
          if (offline.isPassive(message as JSONRPCRequest) || neverSent) {
            sessionWith = null
            return route(offline, message, id, false)
          }
        }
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
      sessionWith = null
    }
    void (offline ? route(offline, message, id) : forward(message, id))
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
