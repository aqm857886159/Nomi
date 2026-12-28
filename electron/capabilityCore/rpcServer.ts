// 能力核 · 本地 RPC 传输（见 docs/plan/2026-06-20-capability-core-headless-exposure.md §S4）。
//
// 一个最小 JSON-over-HTTP server，只监听 127.0.0.1（绝不开公网，S6 安全门之一），token 鉴权
// （Authorization: Bearer <token>，常数时间校验）。所有传输（CLI / MCP）都打它，路由到能力核。
// 用 node:http，**不引新依赖**（P1 极简）。
//
// 读写项目内容走窗口还是走盘，不在这里选：网关在动手那一刻自己问登记（gateway / projectOutsideAccess）。
import http from 'node:http'
import crypto from 'node:crypto'
import type { AddressInfo } from 'node:net'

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
import { bindMcpConnectionContext, McpConnectionAuthenticationError } from './mcpConnectionContext'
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

const CALL_LABEL = /^[A-Za-z0-9_.:-]{1,80}$/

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

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    const LIMIT = 8 * 1024 * 1024 // 8MB 上限，防内存炸
    req.on('data', (chunk: Buffer | string) => {
      if (tooLarge) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buf.length
      if (size > LIMIT) {
        tooLarge = true
        chunks.length = 0
        reject(new RpcError('请求体过大', 413, { code: 'capability_input_invalid' }))
        return
      }
      chunks.push(buf)
    })
    req.on('end', () => {
      if (!tooLarge) resolve(Buffer.concat(chunks).toString('utf8'))
    })
    req.on('error', (error) => {
      if (!tooLarge) reject(error)
    })
  })
}

function bearerToken(req: http.IncomingMessage): string {
  const header = req.headers.authorization || ''
  const match = /^Bearer\s+(.+)$/i.exec(Array.isArray(header) ? header[0] : header)
  return match ? match[1].trim() : ''
}

function firstHeader(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? ''
}

export type RpcServerHandle = {
  port: number
  close: () => Promise<void>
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

  const server = http.createServer((req, res) => {
    void (async () => {
      const requestController = new AbortController()
      const abortRequest = () => requestController.abort()
      const abortOnClosedReply = () => { if (!res.writableEnded) abortRequest() }
      req.once('aborted', abortRequest)
      res.once('close', abortOnClosedReply)
      const send = (status: number, payload: unknown) => {
        if (res.destroyed || res.writableEnded) return
        const body = JSON.stringify(payload)
        res.writeHead(status, {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          ...(status === 413 ? { connection: 'close' } : {}),
        })
        res.end(body)
      }
      try {
        if (await handleArtifactPreviewHttpRequest(req, res, productionRuns)) return
        if (req.method !== 'POST' || req.url !== '/rpc') throw new RpcError('仅支持 POST /rpc', 404)
        if (!verifyToken(bearerToken(req))) throw new RpcError('鉴权失败：token 无效', 401)
        const raw = await readBody(req)
        throwIfRequestAborted(requestController.signal)
        let parsed: { method?: unknown; params?: unknown; planConfirmed?: unknown; documentConfirmed?: unknown }
        try {
          parsed = JSON.parse(raw || '{}')
        } catch {
          throw new RpcError('请求体非合法 JSON', 400)
        }
        const method = String(parsed.method || '')
        const isCanvasRead = isCanvasReadTransportMethod(method)
        const params = (parsed.params && typeof parsed.params === 'object' ? parsed.params : {}) as Record<string, unknown>
        // Renderer-owned canvas.write operations (storyboard patch_shots, the staging / camera-move
        // references that land director nodes): they must use the same live store/admission/receipt
        // path as the open Electron project rather than the headless dispatcher, which cannot own them.
        // One list for router, renderer executor and the headless hint: CANVAS_WRITE_LIVE_RENDERER_OPERATIONS.
        const isLiveRendererCanvasWrite = method === 'canvas.write' && isCanvasWriteLiveRendererOperation(params.operation)
        const isEditing = isMcpEditingMethod(method)
        const client = firstHeader(req.headers['x-nomi-mcp-client'])
        const clientProof = firstHeader(req.headers['x-nomi-mcp-client-proof'])
        const connectionAttestation = firstHeader(req.headers['x-nomi-mcp-connection-attestation'])
        const origin = resolveMcpOrigin(client, clientProof)
        const hasMcpTransportClaims = Boolean(client || clientProof || connectionAttestation)
        if (hasMcpTransportClaims && origin === 'external') {
          throw new RpcError('A verified MCP client connection is required', 403, { code: 'mcp_connection_unauthenticated' })
        }
        let projectSessionConnection
        if (connectionAttestation) {
          try {
            projectSessionConnection = bindMcpConnectionContext({
              client,
              proof: clientProof,
              connectionAttestation,
            })
          } catch (error) {
            if (error instanceof McpConnectionAuthenticationError) throw new RpcError(error.message, 403, { code: error.code })
            throw error
          }
        }
        // 握手只更新连接状态，不计作工具调用，也不延长后台空闲时间。
        const verifiedClient = origin === 'external' || origin === 'nomi' ? null : origin
        if (method === 'nomi_mcp_client_connected') {
          if (!verifiedClient) throw new RpcError('Registered MCP client proof is required', 403, { code: 'mcp_connection_unauthenticated' })
          const reportedName = typeof params.reportedName === 'string' ? params.reportedName.trim() : undefined
          if (reportedName !== MCP_VERIFY_PROBE_NAME) mcpUsageRegistry().connected(verifiedClient, reportedName)
          send(200, { ok: true, result: {} })
          return
        }
        options.onRpcActivity?.()
        // 只记身份已验证的客户端；工具名与调用号是传输随请求头带来的记账标签，不参与授权。
        const onSessionOpen = recordMcpToolCall(res, verifiedClient, firstHeader(req.headers[MCP_CALL_TOOL_HEADER]), firstHeader(req.headers[MCP_CALL_ID_HEADER]), method)
        if (!projectSessionConnection && !isCanvasRead && !isEditing && !isLiveRendererCanvasWrite) assertLocalBearerProjectSessionRoute(method)
        if (method === 'nomi_confirm_generation_gate') {
          if (origin === 'external' || origin === 'nomi') throw new RpcError('Registered MCP client proof is required', 403, { code: 'mcp_connection_unauthenticated' })
          const challengeToken = typeof params.challengeToken === 'string' ? params.challengeToken.trim() : ''
          if (!challengeToken) throw new RpcError('Generation challenge is required', 400)
          if (typeof options.confirmGenerationInNomi !== 'function') throw new RpcError('Nomi confirmation is unavailable', 501)
          const result = await options.confirmGenerationInNomi({ challengeToken }, { signal: requestController.signal })
          send(200, { ok: true, result })
          return
        }
        if (method === 'nomi_verify_client_generation_gate') {
          // Only registered MCP clients may call this — the same guard as nomi_confirm_generation_gate.
          if (origin === 'external' || origin === 'nomi') throw new RpcError('Registered MCP client proof is required', 403, { code: 'mcp_connection_unauthenticated' })
          const challengeToken = typeof params.challengeToken === 'string' ? params.challengeToken.trim() : ''
          if (!challengeToken) throw new RpcError('Generation challenge is required', 400)
          // 身份只认这一跳请求头里验过的那个客户端（上面的守卫已排除 external / nomi）。旧版启动器还会在参数里带
          // authenticatedClient，收下但不作数。人的原话（answer）交给主进程判，不再由客户端一侧说「确认过了」。
          const raw = params.answer && typeof params.answer === 'object' ? params.answer as Record<string, unknown> : undefined
          const answer = raw ? { action: raw.action, confirm: raw.confirm } : undefined
          if (typeof options.verifyClientGenerationGateInMain !== 'function') throw new RpcError('Client generation verification is unavailable', 501)
          const result = await options.verifyClientGenerationGateInMain({ challengeToken, authenticatedClient: origin, ...(answer ? { answer } : {}) })
          send(200, { ok: true, result })
          return
        }
        if (method === 'nomi_get_locale') {
          if (origin === 'external' || origin === 'nomi') throw new RpcError('Registered MCP client proof is required', 403, { code: 'mcp_connection_unauthenticated' })
          send(200, { ok: true, result: { locale: getDesktopLocale() } })
          return
        }
        if (isCanvasRead) {
          try {
            let result: unknown
            if (hasMcpTransportClaims) {
              if (!projectSessionConnection || !options.projectSessionAuthority) {
                throw canvasReadLeaseRequiredRpcError()
              }
              if (!options.canvasReadExecutionRuntime) throw new Error('canvas read executor unavailable')
              const projectSession = createVerifiedProjectSessionBindingFromAuthority(
                options.projectSessionAuthority,
                projectSessionConnection,
              )
              const routed = await createMcpCanvasReadTransportAdapter({
                projectSession,
                executor: options.canvasReadExecutionRuntime.executor,
              }).tryExecute(method, params, { signal: requestController.signal })
              if (!routed.handled) throw new Error('canvas read route unavailable')
              result = routed.result
            } else {
              if (!internalCanvasRead) throw new Error('canvas read executor unavailable')
              const routed = await internalCanvasRead.tryExecute(method, {
                bearer: bearerToken(req),
                requestBody: params,
              }, { signal: requestController.signal })
              if (!routed.handled) throw new Error('canvas read route unavailable')
              result = routed.result
            }
            send(200, { ok: true, result })
            return
          } catch (error) {
            throw error instanceof RpcError ? error : canvasReadRpcError(error)
          }
        }
        if (isEditing || isLiveRendererCanvasWrite) {
          if (!hasMcpTransportClaims || !projectSessionConnection || !options.projectSessionAuthority) {
            throw new RpcError('A verified project-session transport is required for editing tools', 403, { code: 'mcp_connection_unauthenticated' })
          }
          const leaseHandle = typeof params.leaseHandle === 'string' ? params.leaseHandle.trim() : ''
          if (!leaseHandle) throw new RpcError('A project-session lease is required', 403)
          const projectHint = typeof params.projectId === 'string' ? params.projectId.trim() || undefined : undefined
          const operation = typeof params.operation === 'string' ? params.operation : ''
          const scope = isLiveRendererCanvasWrite
            ? 'canvas:write'
              : method === 'timeline.write' && (operation === 'apply' || operation === 'undo')
                ? 'timeline:write'
            : method === 'timeline.write' || method === 'timeline.read' ? 'timeline:read'
                : method === 'layout.write' ? 'layout:write'
                : method === 'layout.read' ? 'layout:read'
                : method === 'document.write' ? 'document:write'
                : method === 'asset.read' ? 'asset:read' : 'export:read'
          const lease = await options.projectSessionAuthority.verifyLease(leaseHandle, {
            connection: projectSessionConnection,
            ...(projectHint ? { projectHint } : {}),
            scope,
          })
          if (method === 'document.write' && parsed.documentConfirmed !== true) {
            throw new RpcError('Human confirmation is required before applying a document change', 403, {
              code: 'human_approval_required',
              nextAction: 'Confirm the document change in the MCP client and retry',
              capability: 'document.write' as never,
            })
          }
          if (
            method === 'timeline.write' && (operation === 'apply' || operation === 'undo') && parsed.planConfirmed !== true &&
            await timelineEditNeedsConfirmation(params, createProjectGateway(lease.projectId, requestController.signal).readDoc)
          ) {
            throw new RpcError('Host approval is required before applying a timeline edit', 403, { code: 'human_approval_required' })
          }
          const rendererOp = isLiveRendererCanvasWrite
            ? 'canvas.write'
            : method === 'timeline.read'
              ? 'timeline.read'
              : method === 'timeline.write'
                ? 'timeline.write'
                : method === 'layout.read' ? 'layout.read'
                  : method === 'layout.write' ? 'layout.write'
                  : method === 'asset.read' ? 'asset.read' : 'export.read'
          const rendererPayload = isLiveRendererCanvasWrite
            ? (() => {
                const { leaseHandle: _leaseHandle, projectId: _projectHint, ...input } = params
                return {
                  projectId: lease.projectId,
                  input,
                  // Independently gate disclosure. A write-only lease can still perform the edit.
                  ...(operation === 'set_node_text' && input.mode !== 'append'
                    && lease.scopeSet?.includes(CANVAS_READ_CAPABILITY.requiredScope) ? { returnReplacedText: true } : {}),
                  // patch_shots keeps its historical receipt prefix; the director-reference operations name theirs.
                  receiptProposalId: params.operation === 'patch_shots' ? `mcp-canvas-plan:${crypto.randomUUID()}` : `mcp-canvas:${String(params.operation)}:${crypto.randomUUID()}`,
                  approvalId: params.operation === 'patch_shots' ? `mcp-canvas-plan-approval:${crypto.randomUUID()}` : `mcp-canvas-approval:${String(params.operation)}:${crypto.randomUUID()}`,
                  // This direct MCP request is approved by the MCP elicitation
                  // seam, not by a Project Agent Host turn. Do not forge Host
                  // correlation without a claimed Host approval; the renderer
                  // receipt remains durable but intentionally uncorrelated.
                }
              })()
            : {
                ...params,
                projectId: lease.projectId,
                // These values are minted only after the verified lease and (for writes) the confirmation gate above.
                ...(method === 'timeline.write' && (operation === 'apply' || operation === 'undo')
                  ? { receiptProposalId: `mcp-edit:${crypto.randomUUID()}`, approvalId: `mcp-host:${crypto.randomUUID()}`, actionHash: crypto.randomUUID() }
                  : {}),
              }
          throwIfRequestAborted(requestController.signal)
          const result = method === 'document.write'
            ? await (async () => {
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
                  execute: () => createProjectGateway(lease.projectId, requestController.signal).writeDocument(params),
                })
              })()
            : await requestRenderer(rendererOp, rendererPayload, 30_000)
          send(200, { ok: true, result })
          return
        }
        // 付费放行**只有一个 owner**：主进程收据门（productionRun/productionRunApprovalReceipt.ts 的
        // createGateApprovalOwner——收据权威验过的 HMAC 收据，或受信 IPC 边界自己盖的真人手势章）。
        //
        // 2026-09-11 删掉了这里曾经的第二扇门（请求体顶层 `spendConfirmed:true` → 预批付费、直铸 grant）。
        // 删它的理由：那条路的授权判据是**调用方自己报的一个布尔**，而调用方的资格只是「能读
        // ~/.nomi/capability-core/token」——任何本地进程读到 token 就能静默烧额度，用户看不见也拒不掉。
        // 一条不变量若只有一扇门守、第二个调用者能绕过，等于没守。方案门（planConfirmed，见下）不同：
        // 加节点免费、可撤，且 headless 下本就恒放行，客户端「预批」拿不到它本来拿不到的权限。
        // 交付②④：dispatch + 生成结果富化收口在 dispatchAndEnrich（0a）——传输里没有 bare dispatch 可调，
        // 缩略图 base64 / 签名预览链的富化在结构上不可能被忘（此进程有 nativeImage，launcher bare node 做不了）。
        throwIfRequestAborted(requestController.signal)
        const result = await dispatchAndEnrich(method, params, {
          signal: requestController.signal,
          requestRendererDecision: options.requestRendererDecision ?? requestRendererDecision,
          runTask: options.runTask,
          fetchTaskResult: options.fetchTaskResult,
          makeGateway: (projectId) => createProjectGateway(projectId, requestController.signal),
          productionRuns,
          origin: { host: origin },
          ...(hasMcpTransportClaims ? { mcpCaller: true } : {}),
          generationContext: options.generationContext,
          generationPlanning: options.generationPlanning,
          admitCanvasNodes: options.admitCanvasNodes ?? null,
          projectRevisionResolver: options.projectRevisionResolver,
          openCredentialsInNomi: options.openCredentialsInNomi,
          ...(options.projectSessionAuthority && projectSessionConnection
            ? { projectSession: { authority: options.projectSessionAuthority, connection: projectSessionConnection } }
            : {}),
          approvalReceiptAuthority: options.approvalReceiptAuthority,
          approvalPolicy: options.approvalPolicy,
          draftLanding: options.draftLanding,
          handOverToCanvas: options.handOverToCanvas,
          markPolicyDecisionFailed: options.markPolicyDecisionFailed,
          requestGenerationGate: options.requestGenerationGate,
          authorizeGeneration: options.authorizeGeneration,
          // 画布方案已在聊天里确认（协议层 elicitation-first）→ addNodes 预批准方案门、渲染层不再弹卡（免双问）。
          //
          // 为什么这里敢信客户端传的 planConfirmed（对比 origin「never trust」的硬边界）：方案门守的是
          // 「模型的决定要过真人」这道软闸，不是抗伪造令牌的红线——加节点免费、可撤销，且持有本 RPC token
          // 的进程在 headless 下 confirmPlan 本就恒 true，客户端「预批」拿不到它本来拿不到的权限。协议层也只
          // 在真人 accept 之后才置这个位。
          ...(parsed.planConfirmed === true ? { planConfirmed: true } : {}),
        })
        onSessionOpen?.(result)
        send(200, { ok: true, result })
      } catch (error) {
        // Keep ordinary errors as legacy strings; policy errors preserve their
        // typed recovery contract for local RPC clients.
        const payload = rpcErrorWirePayload(error)
        // 2026-09-21：拒绝不是故障。领域层抛的 `human_approval_required`（「这件事要真人答一次」）
        // 以前一律落到 500——调用方读到的是「Nomi 崩了」，而真相是「Nomi 在等你点头」。
        // 只改这一个码：它是授权判定，语义上就是 403。其余非 RpcError 仍按 500 上报，不替它们猜。
        const code = typeof payload === 'object' && payload ? payload.code : undefined
        const status = error instanceof RpcError
          ? error.httpStatus
          : code === 'human_approval_required' || code === 'project_scope_changed' ? 403 : 500
        send(status, { ok: false, error: payload })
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
      const previewOrigin = `http://127.0.0.1:${address.port}`
      setArtifactPreviewHttpOrigin(previewOrigin)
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
