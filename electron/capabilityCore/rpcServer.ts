// 能力核 · 本地 RPC 传输（见 docs/plan/2026-06-20-capability-core-headless-exposure.md §S4）。
//
// 一个最小 JSON-over-HTTP server，只监听 127.0.0.1（绝不开公网，S6 安全门之一），token 鉴权
// （Authorization: Bearer <token>，常数时间校验）。所有传输（CLI / MCP）都打它，路由到能力核。
// 路由、请求体上限与错误响应委托已装依赖 Hono 与 @modelcontextprotocol/node（P0：不自写 HTTP 样板），挂在 node:http 上。
//
// 读写项目内容走窗口还是走盘，不在这里选：网关在动手那一刻自己问登记（gateway / projectOutsideAccess）。
import http from 'node:http'
import crypto from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { toWebRequest } from '@modelcontextprotocol/node'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

import type { FetchTaskResultFn, RunTaskFn } from './core'
import { RpcError, throwIfRequestAborted } from './rpcError'
import { isCanvasWriteLiveRendererOperation } from '../shared/agentCapabilities/canvasWrite'
import { CANVAS_READ_CAPABILITY } from '../shared/agentCapabilities/canvasRead'
import { createProjectGateway } from './gateway'
import { requestRenderer, requestRendererDecision } from './rendererBridge'
import { resolveMcpOrigin, verifyToken } from './security'
import { MCP_CALL_ID_HEADER, MCP_CALL_TOOL_HEADER } from './mcpLoopbackRpcRequest'
import { MCP_VERIFY_PROBE_NAME } from './mcpHttpEndpoint'
import { mcpUsageRegistry } from './mcpUsageRegistry'
import { MCP_PROJECT_SESSION_TOOL } from './mcpProjectSessionTool'
import { getProductionRunService } from '../productionRun/productionRunRuntime'
import { handleArtifactPreviewHttpRequest } from '../productionRun/artifactPreviewHttpServer'
import { setArtifactPreviewHttpOrigin } from '../productionRun/artifactProjection'
import { startCredentialElicitationServer } from '../integrationCertification/credentialElicitationServer'
import { resolvedWorkspaceProjectName } from '../workspace/workspaceRepository'
import { getSettingsRoot } from '../runtimePaths'
import { dispatchAndEnrich } from './mcpResultEnrichLive'
import { rpcErrorWirePayload } from './mcpRpcError'
import type { ApprovalReceiptAuthority } from './approvalReceipt'
import { bindMcpConnectionContext, McpConnectionAuthenticationError, type McpConnectionContext } from './mcpConnectionContext'
import type { ProjectSessionAuthority } from './projectSessionAuthority'
import { assertLocalBearerProjectSessionRoute } from './localProjectSessionTransportPolicy'
import type { CanvasReadExecutionRuntime } from './canvasReadExecutionRuntime'
import { resolveProductionCanvasReadProjectIdentity } from './canvasReadExecutionRuntime'
import {
  createInternalCanvasReadTransportAdapter,
  isCanvasReadTransportMethod,
  createMcpCanvasReadTransportAdapter,
} from './canvasReadTransportAdapters'
import { createInternalCanvasReadVerifiedInvocationFactory } from './verifiedCapabilityInvocation'
import { createVerifiedProjectSessionBindingFromAuthority } from './projectSessionRuntime'
import { canvasReadLeaseRequiredRpcError, canvasReadRpcError } from './canvasReadPublicError'
import { isMcpEditingMethod } from './mcpCapabilityProjection'
import type { ProjectBinding } from '../shared/projectBinding'
import type { ProjectAgentProposalReceiptService } from './projectAgentProposalReceiptStore'
import { executeMcpDocumentWriteWithReceipt } from './mcpDocumentWriteReceipt'
import { timelineEditNeedsConfirmation } from './mcpTimelineConfirmation'
import { getDesktopLocale } from '../desktopLocale'

export type RpcServerOptions = {
  /** Called after an authenticated MCP RPC reaches the desktop boundary. */
  onRpcActivity?: () => void
  requestRendererDecision?: typeof requestRendererDecision
  /** 真实生成入口（runtime.runTask）。注入式：headless host 与 app 各自传同一份。 */
  runTask: RunTaskFn
  /** 异步任务轮询入口（runtime.fetchTaskResult）。图/视频异步生成等终态用。 */
  fetchTaskResult?: FetchTaskResultFn
  productionRuns?: ReturnType<typeof getProductionRunService>
  /** One project-session authority; each request adds its freshly verified transport connection. */
  projectSessionAuthority?: ProjectSessionAuthority
  approvalReceiptAuthority?: ApprovalReceiptAuthority
  /**
   * 用户此刻选的审批档位（设置里持久化的那一份）。宿主只负责把它递进调度上下文；
   * 判据只有一个 owner（`capabilityApprovalPolicy.spendDecidedByPolicy`），这里不作判断。
   * 缺席 = 这条路读不到档位 → 下游一律 fail-closed，不许替用户花钱。
   */
  approvalPolicy?: import('./dispatcher').DispatchContext['approvalPolicy']
  draftLanding?: import('./dispatcher').DispatchContext['draftLanding']
  handOverToCanvas?: import('./dispatcher').DispatchContext['handOverToCanvas']
  markPolicyDecisionFailed?: import('./dispatcher').DispatchContext['markPolicyDecisionFailed']
  requestGenerationGate?: import('./dispatcher').DispatchContext['requestGenerationGate']
  authorizeGeneration?: import('./dispatcher').DispatchContext['authorizeGeneration']
  /**
   * Internal client→GUI fallback. The callback must verify the challenge before prompting.
   * `signal` aborts when the caller of this loopback hop goes away; a late click must then sign nothing.
   */
  confirmGenerationInNomi?: (input: { challengeToken: string }, options?: { signal?: AbortSignal }) => Promise<unknown>
  /**
   * A registered MCP client asked its user via elicitation and hands over the raw answer; main judges it
   * (accept + confirm=true) and only then mints a receipt. `authenticatedClient` is the client verified from
   * this request's headers, never a self-reported parameter. Called by the launcher/stdio-server loopback RPC
   * `nomi_verify_client_generation_gate`.
   */
  verifyClientGenerationGateInMain?: (input: { challengeToken: string; authenticatedClient: string; answer?: { action?: unknown; confirm?: unknown } }) => Promise<unknown>
  generationContext?: (params: Record<string, unknown>) => unknown | Promise<unknown>
  generationPlanning?: import('./dispatcher').DispatchContext['generationPlanning']
  /** 缺席 = 没有生成装配：点名了模型或设置的建节点请求当场拒。 */
  admitCanvasNodes?: import('./dispatcher').DispatchContext['admitCanvasNodes']
  projectRevisionResolver?: (projectId: string) => number | undefined
  /** B4 main-only executor. When absent canvas.read is denied, never routed to legacy dispatch. */
  canvasReadExecutionRuntime?: CanvasReadExecutionRuntime
  /** Main-owned durable proposal receipt service resolved only after a verified project lease. */
  proposalReceiptFor?: (binding: ProjectBinding) => ProjectAgentProposalReceiptService | undefined | Promise<ProjectAgentProposalReceiptService | undefined>
  /** After a durable credential handoff is queued, focus/show the GUI and open model settings. */
  openCredentialsInNomi?: import('./dispatcher').DispatchContext['openCredentialsInNomi']
}

export type RpcServerHandle = { port: number; close: () => Promise<void> }

type RpcAppEnv = {
  Bindings: {
    signal: AbortSignal
    bearer: string
    recordCall: (client: string | null, tool: string, callId: string, method: string) => ((result: unknown) => void) | undefined
  }
}

type RpcRequestBody = { method?: unknown; params?: unknown; planConfirmed?: unknown; documentConfirmed?: unknown }

type ResolvedMcpIdentity = {
  origin: ReturnType<typeof resolveMcpOrigin>
  verifiedClient: string | null
  hasMcpTransportClaims: boolean
  projectSessionConnection?: McpConnectionContext
}

const MAX_RPC_BODY_BYTES = 8 * 1024 * 1024 // 8MB 上限，防内存炸
const CALL_LABEL = /^[A-Za-z0-9_.:-]{1,80}$/
const NOT_HANDLED = Symbol('not-handled')
const EDITING_RENDERER_OPS = new Set(['timeline.read', 'timeline.write', 'layout.read', 'layout.write', 'asset.read'])
const EDITING_SCOPE_BY_METHOD = {
  'timeline.read': 'timeline:read', 'layout.write': 'layout:write', 'layout.read': 'layout:read',
  'document.write': 'document:write', 'asset.read': 'asset:read',
} as const

/** 仅从主进程刚签发的会话结果取身份。请求参数、工具标签和助手自报的名称都不是项目凭据。 */
function sessionProjectName(result: unknown): string | null {
  if (!result || typeof result !== 'object') return null
  const { projectId, immutableProjectUuid, projectGeneration } = result as Partial<ProjectBinding>
  if (typeof projectId !== 'string' || typeof immutableProjectUuid !== 'string' || typeof projectGeneration !== 'number') return null
  return resolvedWorkspaceProjectName({ projectId, immutableProjectUuid, projectGeneration }, { settingsRoot: getSettingsRoot() })
}

/** close 包括失败和取消。只有真正开会话的成功响应送出后，才单独记一次项目会话。 */
function recordMcpToolCall(res: http.ServerResponse, client: string | null, tool: string, callId: string, method: string) {
  if (!client || !CALL_LABEL.test(tool) || !CALL_LABEL.test(callId)) return
  const usage = mcpUsageRegistry()
  res.once('close', usage.callStarted(client, { tool, id: callId }))
  if (method !== MCP_PROJECT_SESSION_TOOL.method) return
  const opened = usage.sessionOpening(client)
  return (result: unknown) => {
    const name = sessionProjectName(result)
    res.once('finish', () => {
      if (res.statusCode === 200) opened(name)
    })
  }
}

function bearerToken(req: http.IncomingMessage): string {
  const header = req.headers.authorization || ''
  const match = /^Bearer\s+(.+)$/i.exec(Array.isArray(header) ? header[0] : header)
  return match ? match[1].trim() : ''
}

function parseRpcBody(raw: string): RpcRequestBody {
  try { return JSON.parse(raw || '{}') as RpcRequestBody }
  catch { throw new RpcError('请求体非合法 JSON', 400) }
}

function resolveRequestMcpIdentity(header: (name: string) => string | undefined): ResolvedMcpIdentity {
  const client = header('x-nomi-mcp-client') ?? ''
  const clientProof = header('x-nomi-mcp-client-proof') ?? ''
  const connectionAttestation = header('x-nomi-mcp-connection-attestation') ?? ''
  const origin = resolveMcpOrigin(client, clientProof)
  const hasMcpTransportClaims = Boolean(client || clientProof || connectionAttestation)
  if (hasMcpTransportClaims && origin === 'external') {
    throw new RpcError('A verified MCP client connection is required', 403, { code: 'mcp_connection_unauthenticated' })
  }
  let projectSessionConnection: McpConnectionContext | undefined
  if (connectionAttestation) {
    try { projectSessionConnection = bindMcpConnectionContext({ client, proof: clientProof, connectionAttestation }) }
    catch (error) {
      if (error instanceof McpConnectionAuthenticationError) throw new RpcError(error.message, 403, { code: error.code })
      throw error
    }
  }
  return { origin, verifiedClient: origin === 'external' || origin === 'nomi' ? null : origin, hasMcpTransportClaims, projectSessionConnection }
}

function editingScopeFor(method: string, operation: string, isLiveRendererCanvasWrite: boolean) {
  if (isLiveRendererCanvasWrite) return 'canvas:write' as const
  if (method === 'timeline.write') return operation === 'apply' || operation === 'undo' ? 'timeline:write' as const : 'timeline:read' as const
  return EDITING_SCOPE_BY_METHOD[method as keyof typeof EDITING_SCOPE_BY_METHOD] ?? ('export:read' as const)
}

function rpcErrorStatusAndPayload(error: unknown): { status: number; payload: ReturnType<typeof rpcErrorWirePayload> } {
  const normalized = error instanceof Error && error.name === 'RequestBodyTooLargeError'
    ? new RpcError('请求体过大', 413, { code: 'capability_input_invalid' })
    : error
  // Keep ordinary errors as legacy strings; policy errors preserve their typed recovery contract for local RPC clients.
  const payload = rpcErrorWirePayload(normalized)
  // 2026-09-21：拒绝不是故障。领域层抛的 `human_approval_required` / `project_scope_changed` 是授权判定（403），其余非 RpcError 仍 500。
  const code = typeof payload === 'object' && payload ? payload.code : undefined
  const status = normalized instanceof RpcError ? normalized.httpStatus : code === 'human_approval_required' || code === 'project_scope_changed' ? 403 : 500
  return { status, payload }
}

async function writeWebResponse(res: http.ServerResponse, response: Response): Promise<void> {
  if (res.headersSent || res.destroyed || res.writableEnded) return
  const body = Buffer.from(await response.arrayBuffer())
  if (res.headersSent || res.destroyed || res.writableEnded) return
  const headers: Record<string, string> = { 'content-length': String(body.byteLength) }
  response.headers.forEach((value, key) => { headers[key] = value })
  res.writeHead(response.status, headers)
  res.end(body)
}

function createRpcApp(
  options: RpcServerOptions,
  productionRuns: ReturnType<typeof getProductionRunService>,
  internalCanvasRead: ReturnType<typeof createInternalCanvasReadTransportAdapter> | null,
): Hono<RpcAppEnv> {
  const app = new Hono<RpcAppEnv>()

  async function tryHandleControlMethod(method: string, params: Record<string, unknown>, verifiedClient: string | null, signal: AbortSignal) {
    if (method !== 'nomi_confirm_generation_gate' && method !== 'nomi_verify_client_generation_gate' && method !== 'nomi_get_locale') return NOT_HANDLED
    if (!verifiedClient) throw new RpcError('Registered MCP client proof is required', 403, { code: 'mcp_connection_unauthenticated' })
    if (method === 'nomi_get_locale') return { locale: getDesktopLocale() }
    const challengeToken = typeof params.challengeToken === 'string' ? params.challengeToken.trim() : ''
    if (!challengeToken) throw new RpcError('Generation challenge is required', 400)
    if (method === 'nomi_confirm_generation_gate') {
      if (typeof options.confirmGenerationInNomi !== 'function') throw new RpcError('Nomi confirmation is unavailable', 501)
      return options.confirmGenerationInNomi({ challengeToken }, { signal })
    }
    // 身份只认这一跳请求头里验过的那个客户端。人的原话（answer）交给主进程判，不再由客户端一侧说「确认过了」。
    const raw = params.answer && typeof params.answer === 'object' ? params.answer as Record<string, unknown> : undefined
    const answer = raw ? { action: raw.action, confirm: raw.confirm } : undefined
    if (typeof options.verifyClientGenerationGateInMain !== 'function') throw new RpcError('Client generation verification is unavailable', 501)
    return options.verifyClientGenerationGateInMain({ challengeToken, authenticatedClient: verifiedClient, ...(answer ? { answer } : {}) })
  }

  async function executeCanvasRead(method: string, params: Record<string, unknown>, bearer: string, identity: ResolvedMcpIdentity, signal: AbortSignal) {
    try {
      if (identity.hasMcpTransportClaims) {
        if (!identity.projectSessionConnection || !options.projectSessionAuthority) throw canvasReadLeaseRequiredRpcError()
        if (!options.canvasReadExecutionRuntime) throw new Error('canvas read executor unavailable')
        const projectSession = createVerifiedProjectSessionBindingFromAuthority(options.projectSessionAuthority, identity.projectSessionConnection)
        const routed = await createMcpCanvasReadTransportAdapter({ projectSession, executor: options.canvasReadExecutionRuntime.executor }).tryExecute(method, params, { signal })
        if (!routed.handled) throw new Error('canvas read route unavailable')
        return routed.result
      }
      if (!internalCanvasRead) throw new Error('canvas read executor unavailable')
      const routed = await internalCanvasRead.tryExecute(method, { bearer, requestBody: params }, { signal })
      if (!routed.handled) throw new Error('canvas read route unavailable')
      return routed.result
    } catch (error) {
      throw error instanceof RpcError ? error : canvasReadRpcError(error)
    }
  }

  async function executeEditingMethod(
    method: string, params: Record<string, unknown>, parsed: RpcRequestBody,
    isLiveRendererCanvasWrite: boolean, identity: ResolvedMcpIdentity, signal: AbortSignal,
  ) {
    if (!identity.hasMcpTransportClaims || !identity.projectSessionConnection || !options.projectSessionAuthority) {
      throw new RpcError('A verified project-session transport is required for editing tools', 403, { code: 'mcp_connection_unauthenticated' })
    }
    const leaseHandle = typeof params.leaseHandle === 'string' ? params.leaseHandle.trim() : ''
    if (!leaseHandle) throw new RpcError('A project-session lease is required', 403)
    const projectHint = typeof params.projectId === 'string' ? params.projectId.trim() || undefined : undefined
    const operation = typeof params.operation === 'string' ? params.operation : ''
    const lease = await options.projectSessionAuthority.verifyLease(leaseHandle, {
      connection: identity.projectSessionConnection,
      ...(projectHint ? { projectHint } : {}),
      scope: editingScopeFor(method, operation, isLiveRendererCanvasWrite),
    })
    if (method === 'document.write' && parsed.documentConfirmed !== true) {
      throw new RpcError('Human confirmation is required before applying a document change', 403, {
        code: 'human_approval_required',
        nextAction: 'Confirm the document change in the MCP client and retry',
        capability: 'document.write' as never,
      })
    }
    const isTimelineMutation = method === 'timeline.write' && (operation === 'apply' || operation === 'undo')
    if (isTimelineMutation && parsed.planConfirmed !== true && await timelineEditNeedsConfirmation(params, createProjectGateway(lease.projectId, signal).readDoc)) {
      throw new RpcError('Host approval is required before applying a timeline edit', 403, { code: 'human_approval_required' })
    }
    throwIfRequestAborted(signal)
    if (method === 'document.write') {
      const service = await options.proposalReceiptFor?.({
        projectId: lease.projectId,
        immutableProjectUuid: lease.immutableProjectUuid,
        projectGeneration: lease.projectGeneration,
      })
      if (!service) throw new RpcError('Durable document proposal receipt is unavailable', 501)
      if (
        service.binding.projectId !== lease.projectId ||
        service.binding.immutableProjectUuid !== lease.immutableProjectUuid ||
        service.binding.projectGeneration !== lease.projectGeneration
      ) {
        throw new RpcError('Durable document proposal receipt binding mismatch', 409)
      }
      return executeMcpDocumentWriteWithReceipt({
        service,
        operation,
        // 剧本在项目没打开时也写得进去：走不走窗口由网关在写的那一刻判，和画布同一个口子。
        execute: () => createProjectGateway(lease.projectId, signal).writeDocument(params),
      })
    }
    const rendererOp = isLiveRendererCanvasWrite ? 'canvas.write' : EDITING_RENDERER_OPS.has(method) ? method : 'export.read'
    const rendererPayload = isLiveRendererCanvasWrite
      ? (() => {
          const { leaseHandle: _leaseHandle, projectId: _projectHint, ...liveInput } = params
          return {
            projectId: lease.projectId,
            input: liveInput,
            // Independently gate disclosure. A write-only lease can still perform the edit.
            ...(params.operation === 'set_node_text' && liveInput.mode !== 'append'
              && lease.scopeSet?.includes(CANVAS_READ_CAPABILITY.requiredScope) ? { returnReplacedText: true } : {}),
            receiptProposalId: params.operation === 'patch_shots' ? `mcp-canvas-plan:${crypto.randomUUID()}` : `mcp-canvas:${String(params.operation)}:${crypto.randomUUID()}`,
            approvalId: params.operation === 'patch_shots' ? `mcp-canvas-plan-approval:${crypto.randomUUID()}` : `mcp-canvas-approval:${String(params.operation)}:${crypto.randomUUID()}`,
          }
        })()
      : {
          ...params,
          projectId: lease.projectId,
          ...(isTimelineMutation
            ? { receiptProposalId: `mcp-edit:${crypto.randomUUID()}`, approvalId: `mcp-host:${crypto.randomUUID()}`, actionHash: crypto.randomUUID() }
            : {}),
        }
    return requestRenderer(rendererOp, rendererPayload, 30_000)
  }

  app.onError((error, c) => {
    const { status, payload } = rpcErrorStatusAndPayload(error)
    return c.json({ ok: false, error: payload }, status as ContentfulStatusCode)
  })

  app.post(
    '/rpc',
    bodyLimit({
      maxSize: MAX_RPC_BODY_BYTES,
      onError: () => { throw new RpcError('请求体过大', 413, { code: 'capability_input_invalid' }) },
    }),
    async (c) => {
      const { signal, bearer, recordCall } = c.env
      const raw = await c.req.text()
      throwIfRequestAborted(signal)
      const parsed = parseRpcBody(raw)
      const method = String(parsed.method || '')
      const params = (parsed.params && typeof parsed.params === 'object' ? parsed.params : {}) as Record<string, unknown>
      const identity = resolveRequestMcpIdentity((name) => c.req.header(name))

      // 握手只更新连接状态，不计作工具调用，也不延长后台空闲时间。
      if (method === 'nomi_mcp_client_connected') {
        if (!identity.verifiedClient) throw new RpcError('Registered MCP client proof is required', 403, { code: 'mcp_connection_unauthenticated' })
        const reportedName = typeof params.reportedName === 'string' ? params.reportedName.trim() : undefined
        if (reportedName !== MCP_VERIFY_PROBE_NAME) mcpUsageRegistry().connected(identity.verifiedClient, reportedName)
        return c.json({ ok: true, result: {} })
      }

      options.onRpcActivity?.()
      // 只记身份已验证的客户端；工具名与调用号是传输随请求头带来的记账标签，不参与授权。
      const onSessionOpen = recordCall(identity.verifiedClient, c.req.header(MCP_CALL_TOOL_HEADER) ?? '', c.req.header(MCP_CALL_ID_HEADER) ?? '', method)

      const isCanvasRead = isCanvasReadTransportMethod(method)
      // Renderer-owned canvas.write operations share one list: CANVAS_WRITE_LIVE_RENDERER_OPERATIONS.
      const isLiveRendererCanvasWrite = method === 'canvas.write' && isCanvasWriteLiveRendererOperation(params.operation)
      const isEditing = isMcpEditingMethod(method)
      if (!identity.projectSessionConnection && !isCanvasRead && !isEditing && !isLiveRendererCanvasWrite) {
        assertLocalBearerProjectSessionRoute(method)
      }

      const controlResult = await tryHandleControlMethod(method, params, identity.verifiedClient, signal)
      if (controlResult !== NOT_HANDLED) return c.json({ ok: true, result: controlResult })
      if (isCanvasRead) return c.json({ ok: true, result: await executeCanvasRead(method, params, bearer, identity, signal) })
      if (isEditing || isLiveRendererCanvasWrite) {
        return c.json({ ok: true, result: await executeEditingMethod(method, params, parsed, isLiveRendererCanvasWrite, identity, signal) })
      }

      // 付费放行**只有一个 owner**：主进程收据门（2026-09-11 删掉调用方自报的 spendConfirmed，因任何能读 token 的本地进程都能借此静默花钱）；dispatch + 生成结果富化收口在 dispatchAndEnrich（0a）。
      throwIfRequestAborted(signal)
      const result = await dispatchAndEnrich(method, params, {
        signal,
        requestRendererDecision: options.requestRendererDecision ?? requestRendererDecision,
        runTask: options.runTask,
        fetchTaskResult: options.fetchTaskResult,
        makeGateway: (projectId) => createProjectGateway(projectId, signal),
        productionRuns,
        origin: { host: identity.origin },
        ...(identity.hasMcpTransportClaims ? { mcpCaller: true } : {}),
        generationContext: options.generationContext,
        generationPlanning: options.generationPlanning,
        admitCanvasNodes: options.admitCanvasNodes ?? null,
        projectRevisionResolver: options.projectRevisionResolver,
        openCredentialsInNomi: options.openCredentialsInNomi,
        ...(options.projectSessionAuthority && identity.projectSessionConnection
          ? { projectSession: { authority: options.projectSessionAuthority, connection: identity.projectSessionConnection } }
          : {}),
        approvalReceiptAuthority: options.approvalReceiptAuthority,
        approvalPolicy: options.approvalPolicy,
        draftLanding: options.draftLanding,
        handOverToCanvas: options.handOverToCanvas,
        markPolicyDecisionFailed: options.markPolicyDecisionFailed,
        requestGenerationGate: options.requestGenerationGate,
        authorizeGeneration: options.authorizeGeneration,
        // 画布方案已在聊天里确认（协议层 elicitation-first）→ addNodes 预批准方案门、渲染层不再弹卡（免双问）；planConfirmed 敢信是因为加节点免费可撤且客户端拿不到它本来没有的权限。
        ...(parsed.planConfirmed === true ? { planConfirmed: true } : {}),
      })
      onSessionOpen?.(result)
      return c.json({ ok: true, result })
    },
  )

  return app
}

/** 启动 RPC server，监听 127.0.0.1 随机端口。返回端口与关闭句柄。 */
export function startRpcServer(options: RpcServerOptions): Promise<RpcServerHandle> {
  const productionRuns = options.productionRuns ?? getProductionRunService()
  const internalCanvasRead = options.canvasReadExecutionRuntime
    ? createInternalCanvasReadTransportAdapter({
        factory: createInternalCanvasReadVerifiedInvocationFactory({
          verifyBearer: (bearer) => verifyToken(bearer),
          resolveProjectIdentity: resolveProductionCanvasReadProjectIdentity,
        }),
        executor: options.canvasReadExecutionRuntime.executor,
      })
    : null
  const app = createRpcApp(options, productionRuns, internalCanvasRead)

  const server = http.createServer((req, res) => {
    void (async () => {
      const requestController = new AbortController()
      const abortRequest = () => requestController.abort()
      const abortOnClosedReply = () => { if (!res.writableEnded) abortRequest() }
      req.once('aborted', abortRequest)
      res.once('close', abortOnClosedReply)
      try {
        if (await handleArtifactPreviewHttpRequest(req, res, productionRuns)) return
        // 先验路径与钥匙，再读请求体（避免未鉴权本地进程在鉴权前灌入 8MB 正文；app 内不再重复校验）。
        if (req.method !== 'POST' || req.url !== '/rpc') throw new RpcError('仅支持 POST /rpc', 404)
        const token = bearerToken(req)
        if (!verifyToken(token)) throw new RpcError('鉴权失败：token 无效', 401)
        const webRequest = await toWebRequest(req, undefined, {
          signal: requestController.signal,
          maxRequestBodySize: MAX_RPC_BODY_BYTES,
        })
        const response = await app.fetch(webRequest, {
          signal: requestController.signal,
          bearer: token,
          recordCall: (client, tool, callId, method) => recordMcpToolCall(res, client, tool, callId, method),
        })
        await writeWebResponse(res, response)
      } catch (error) {
        const { status, payload } = rpcErrorStatusAndPayload(error)
        await writeWebResponse(res, Response.json({ ok: false, error: payload }, { status }))
      } finally {
        req.removeListener('aborted', abortRequest)
        res.removeListener('close', abortOnClosedReply)
      }
    })()
  })

  return new Promise((resolve, reject) => {
    server.on('error', reject)
    // 0.0.0.0 绝不用——只 127.0.0.1，外网/局域网够不着。
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo
      setArtifactPreviewHttpOrigin(`http://127.0.0.1:${address.port}`)
      // MCP URL 模式 elicitation 的凭据页自带一个严格 CSP 的回环 listener（见 credentialElicitationServer.ts）。
      const credentialServer = startCredentialElicitationServer()
      resolve({
        port: address.port,
        close: () =>
          new Promise<void>((resolveClose) => {
            void credentialServer.then((started) => started.close()).catch(() => undefined)
            server.close(() => {
              setArtifactPreviewHttpOrigin(null)
              resolveClose()
            })
          }),
      })
    })
  })
}
