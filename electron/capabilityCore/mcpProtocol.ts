// 各传输共用 SDK Server，协议与通知合并由 SDK 负责（docs/plan/2026-10-05-mcp-official-sdk.md）。
// 低层处理器保留动态目录、按语言生成的标题、校验前参数容忍和 tools/call 唯一付费审批入口。
import {
  InMemoryTransport, ProtocolError, ProtocolErrorCode, Server,
  type CallToolResult, type JSONRPCMessage, type JSONRPCRequest, type Resource, type Result,
  type ListToolsResult, type ServerContext, type Transport,
} from '@modelcontextprotocol/server'

import { McpConnectionAuthenticationError } from './mcpConnectionContext'
import { ignoreExpectedError } from '../shared/expectedError'
const ignoreMcpError = (error: unknown) => ignoreExpectedError('mcp-protocol-best-effort', error)
import { NOMI_LIVE_DRAFT_UI_URI, MCP_APP_MIME_TYPE, buildNomiRunFromProjection } from './mcpAppWidget'
import { buildSkillResources } from './mcpPassiveDiscovery'
import type { SkillSummaryFrame } from './mcpSkillResources'
import { toolField } from '../shared/agentCapabilities/capabilityErrorProjection'
import { buildToolOutcome, buildToolErrorOutcome, buildProgressStartMessage, type ResultLocale } from './mcpToolResults'
import { validateToolArguments, validateToolEnvelope } from './mcpInputValidationDetails'
export { validateToolArguments } from './mcpInputValidationDetails'
import { assembleToolResultContent } from './mcpResultPayload'
import { publicRunData } from './mcpOperationResult'
import { createProgressReporter } from './mcpProgress'
import { createPlanTrustStore } from './mcpPlanTrust'
import type { AuthenticatedMcpClient } from './security'
import { subscribeMcpToolCatalogChanges } from './mcpToolCatalogChanges'
import { subscribeSkillLibraryChanges } from '../skills/skillLibraryBroadcast'
import { createGenerationGateConfirmation } from './mcpGateConfirmation'
import { createElicitationClient } from './mcpElicitation'
import type { GenerationGateChallengeProjection, GenerationGateVerificationResult } from './mcpGateConfirmation'
// tools/list 与 tools/call 共用同一份过滤后目录 resolver，避免“看不见但能调”。
import { MCP_TOOL_RESOLVER, READ_RUN_DATA_TARGETS, presentCanvasRead, presentTimelineRead } from './mcpToolCatalog'
import { BUILTIN_MCP_CLIENTS } from '../shared/mcpClientRegistry'
import { readDiscovery, publicToolReply, toolErrorResult } from './mcpToolErrorResults'
import { registerMcpResourceAndPromptHandlers } from './mcpProtocolResources'
import { dispatchMcpToolCall } from './mcpProtocolToolDispatch'
export type { GenerationGateChallengeProjection, GenerationGateConfirmation, GenerationGateVerificationResult } from './mcpGateConfirmation'

export type McpInvokeOptions = {
  planConfirmed?: boolean
  documentConfirmed?: boolean
  signal?: AbortSignal
  /**
   * 这一跳属于哪一次工具调用（工具名 + 本次调用号）。随回环请求头带到主进程，
   * 「AI 助手连接」卡的使用情况（mcpUsageRegistry）靠它记账；三条传输都原样转发，不各自再记一份。
   */
  call?: { tool: string; id: string }
}
/** 请求的取消信号挂在 params 上递给领域（不进 JSON：不可枚举的 symbol 键）。 */
export const MCP_REQUEST_SIGNAL = Symbol('nomi.mcp.request-signal')

function withRequestSignal(params: Record<string, unknown>, signal?: AbortSignal): Record<string, unknown> {
  if (!signal) return params
  try {
    Object.defineProperty(params, MCP_REQUEST_SIGNAL, { value: signal, configurable: true })
    return params
  } catch {
    const copy = { ...params }
    Object.defineProperty(copy, MCP_REQUEST_SIGNAL, { value: signal, configurable: true })
    return copy
  }
}

/** Nomi 那一侧（领域）。生产装配点（Electron stdio / 裸 Node 启动器 / 本机 HTTP）经 createNomiMcpServer(Required<McpHost>) 在编译期强制全接。 */
export interface McpHost {
  invoke(method: string, params: Record<string, unknown>, options?: McpInvokeOptions): Promise<unknown>
  /** Probe an already-live instance without allowing the transport to cold-start Nomi. */
  invokeIfOpen?(method: string, params: Record<string, unknown>, options?: McpInvokeOptions): Promise<unknown | undefined>
  /**
   * Nomi 是否开着（有活实例）= **「应用内确认卡这条问法还在不在」**，不是「用户注意力在不在 Nomi」。
   * 确认优先弹在调用方（客户端声明 elicitation 即可）；本标志只用于回答「客户端问不了时，还有谁能问」。
   */
  isAppOpen(): boolean
  getAuthenticatedClient?(): AuthenticatedMcpClient | null
  verifyClientGenerationConfirmation?(challenge: GenerationGateChallengeProjection, attestation: unknown): Promise<boolean | GenerationGateVerificationResult>
  confirmGenerationInNomi?(challenge: GenerationGateChallengeProjection): Promise<boolean | GenerationGateVerificationResult>
  /** 结果/进度文案语言（可选；缺省 zh-CN，跟 App 语言设置走）。 */
  getLocale?(): ResultLocale
  /**
   * 未签名的外部客户端（clientHost === 'external'）自报了名字时回调——用于自动检测并登记到 profile 列表。
   * 只传自报名字（rawName），登记逻辑在 recordDetectedMcpClient（mcpDetectedClients.ts），HMAC 安全模型不受影响。
   */
  onClientDetected?(name: string): void
}

/** 只协商 2025 家族；2026-07-28 等审批改成 input_required 后再放开（设计卡第 2 段）。 */
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const
const SERVER_INFO = { name: 'nomi-capability-core', version: '0.1.0' }
// Some MCP clients render a flat TypeScript signature without if/then.
// Explain how to read it at negotiation, without duplicating any field list.
export const buildMcpInstructions = (locale: ResultLocale): string => locale === 'en'
  ? 'Before calling an edit tool, check its input requirements for the selected operation and nested action. ' +
    'A field shown as optional (?) in a flat signature may be required for that operation. ' +
    'Include every required field on the first call, following the tool description and read result.\n' +
    'First inspect usable models via nomi_read(target="models") then nomi_read(target="model", modelId), and creator skills via resources/list and prompts/list. ' +
    'Before heavy image or video work, offer concrete choices from the supported options: model and speed/quality variant, aspect ratio, duration, resolution, reference images or frame slots, and director style/playbook vs a quick single-shot draft. Respect choices already made. ' +
    'Drive local Nomi workflows with nomi_* tools: safely create production drafts, read runs/events/artifacts, and deep-link back into Nomi; paid generation always goes through the run-owned spend gate. Nomi also exposes its creator skill library (shot breakdown, camera movement, consistency, cinematography, dialogue, structure, and more) via resources/prompts — inspect available skills with resources/list and load relevant ones with resources/read or prompts/get before writing prompts, assembling the canvas, or running generation.'
  : '编辑前请先查看所选操作和子操作的输入要求。参数列表中标为可选（?）的字段可能在当前操作中必填。请按工具说明和读取结果，在首次调用时填齐。\n' +
    '先用 nomi_read(target="models") 和 nomi_read(target="model", modelId) 查可用模型与参数，用 resources/list 和 prompts/list 查创作技能。' +
    '批量或高成本生成图片、视频前，按实有能力给出可选方案，包括模型、速度或画质版本、画幅、时长、分辨率、参考图或首尾帧、导演风格或剧本流程与快速单镜草稿。沿用已选项。' +
    '用 nomi_* 工具在本机驱动 Nomi：可安全发起制作草稿、读取 Run/事件/产物并深链回 Nomi；付费生成只走 Run-owned 生成门。另经 resources/prompts 暴露 Nomi 的创作者技能库（拆镜头/运镜/一致性/摄影/对白/结构等方法论）——做视频/剧本前先 resources/list 看有哪些、resources/read 或 prompts/get 载入相关技能，再据其方法论写提示词、组装画布、驱动生成，产出质量更专业。'
const HOST_NAME_GUESS_ORDER: readonly string[] = [...BUILTIN_MCP_CLIENTS].sort((a, b) => b.length - a.length)
export const MCP_TOOL_NAMES = MCP_TOOL_RESOLVER.list().map((tool) => tool.name)

// Only Run and operation reads get the widget on the polymorphic read tool.
function widgetUriFor(toolName: string, args: Record<string, unknown>): string | undefined {
  if (toolName !== 'nomi_read' && WIDGET_TOOL_NAMES.has(toolName)) return NOMI_LIVE_DRAFT_UI_URI
  if (toolName === 'nomi_read' && typeof args.target === 'string' && READ_RUN_DATA_TARGETS.includes(args.target)) return NOMI_LIVE_DRAFT_UI_URI
  return undefined
}
/** tools/list 预声明 _meta.ui 的工具（name 级；nomi_read 整体广告，运行时按 target 决定是否真挂 widget frame）。 */
const WIDGET_TOOL_NAMES = new Set(['nomi_run_start', 'nomi_read', 'nomi_operation_gate', 'nomi_operation_execute'])

/** 把 tools/list 投成线上形状（字节由特征测试钉死；check:mcp-payload 量的是其中四个字段）。 */
function projectToolsList(locale: ResultLocale) {
  return MCP_TOOL_RESOLVER.list().map((tool) => {
    const { name, description, inputSchema } = tool
    const title = { title: tool.titleByLocale[locale] }
    const projectedAnnotations = 'annotations' in tool ? tool.annotations : undefined
    const annotations = projectedAnnotations ? { annotations: projectedAnnotations } : {}
    return WIDGET_TOOL_NAMES.has(name)
      ? {
          name, ...title, description, inputSchema, ...annotations,
          _meta: {
            ui: { resourceUri: NOMI_LIVE_DRAFT_UI_URI },
            'openai/outputTemplate': NOMI_LIVE_DRAFT_UI_URI,
            'openai/toolInvocation/invoking': locale === 'en' ? 'Nomi is working…' : 'Nomi 生成中…',
            'openai/toolInvocation/invoked': locale === 'en' ? 'Nomi updated' : 'Nomi 已更新',
          },
        }
      : { name, ...title, description, inputSchema, ...annotations }
  })
}

/** 未验证客户端的那一个回答（-32001 + 稳定码），每种传输的拒绝都用它，宿主看到的永远是同一帧。 */
export function mcpUnauthenticatedResponse(id: string | number, error = new McpConnectionAuthenticationError()): JSONRPCMessage {
  return { jsonrpc: '2.0', id, error: { code: -32001, message: new McpConnectionAuthenticationError().message, data: { code: error.code } } }
}

/**
 * 工具的参数容忍钩子（modelFacingTools.ts 的 prepareMcpArguments）必须在任何校验之前跑：SDK 在进
 * tools/call 处理器之前就按规范要求 `arguments` 是对象，而真实模型会把整包参数序列化成一段 JSON 文本再发
 * （#547 实测）。所以钩子挂在入口，帧进 SDK 之前改写 `arguments`；钩子自己抛错就原样放行，交给校验去拒。
 */
type IncomingRequest = Extract<JSONRPCMessage, { id: string | number; method: string }>
function tolerateToolArguments(message: IncomingRequest): IncomingRequest {
  const params = message.params as { name?: unknown; arguments?: unknown } | undefined
  const tool = typeof params?.name === 'string' ? MCP_TOOL_RESOLVER.resolve(params.name) : undefined
  if (!tool?.prepareArguments) return message
  try {
    return { ...message, params: { ...params, arguments: tool.prepareArguments(params?.arguments) } }
  } catch {
    return message
  }
}

/**
 * 每种传输的入口（stdio / 进程内 / 第 2 段的本机 HTTP）都过这一层，帧进 SDK 之前：
 *   ① 拒未验证客户端：有 id 的请求一律先过 `getAuthenticatedClient`，不过就回 -32001，帧不进 SDK——
 *      发现、参数校验、确认、冷启动都不会发生。通知与客户端回给我们的响应照常放行。
 *   ② 跑工具的参数容忍钩子（见 tolerateToolArguments）。
 */
export function guardMcpTransport(inner: Transport, host: Pick<McpHost, 'getAuthenticatedClient' | 'getLocale'>): Transport {
  const rejection = (message: JSONRPCMessage): JSONRPCMessage | null => {
    if (!host.getAuthenticatedClient || !('method' in message) || !('id' in message) || message.id === undefined || message.id === null) return null
    try {
      if (host.getAuthenticatedClient()) return null
      throw new McpConnectionAuthenticationError()
    } catch (error) {
      if (error instanceof McpConnectionAuthenticationError) return mcpUnauthenticatedResponse(message.id, error)
      return { jsonrpc: '2.0', id: message.id, error: { code: ProtocolErrorCode.InternalError, message: 'Could not verify the MCP connection. Reconnect Nomi in your assistant before continuing.', data: { nextAction: 'reconnect' } } }
    }
  }
  const guarded: Transport = {
    start: async () => {
      inner.onclose = () => guarded.onclose?.()
      inner.onerror = (error) => guarded.onerror?.(error)
      inner.onmessage = (message, extra) => {
        const reject = (response: JSONRPCMessage) => {
          void inner.send(response).catch((error: unknown) => guarded.onerror?.(error instanceof Error ? error : new Error(String(error))))
        }
        const rejected = rejection(message)
        if (rejected) return reject(rejected)
        if (!('method' in message) || message.method !== 'tools/call' || !('id' in message)) {
          return guarded.onmessage?.(message, extra)
        }
        const prepared = tolerateToolArguments(message)
        const invalid = validateToolEnvelope(prepared)
        if (invalid) {
          const name = prepared.params?.name
          const { text, outcome } = buildToolErrorOutcome(typeof name === 'string' ? name : 'tools/call', invalid, host.getLocale?.())
          return reject({ jsonrpc: '2.0', id: prepared.id, error: { code: ProtocolErrorCode.InvalidParams, message: text, data: outcome } })
        }
        guarded.onmessage?.(prepared, extra)
      }
      await inner.start()
    },
    send: (message, options) => inner.send(message, options),
    close: () => inner.close(),
    get sessionId() { return inner.sessionId },
  }
  if (inner.setProtocolVersion) guarded.setProtocolVersion = (version) => inner.setProtocolVersion?.(version)
  if (inner.setSupportedProtocolVersions) guarded.setSupportedProtocolVersions = (versions) => inner.setSupportedProtocolVersions?.(versions)
  return guarded
}

export type NomiMcpServer = ReturnType<typeof createNomiMcpServer>

/** 一条 MCP 连接的 Nomi 服务端（每条连接一个：planTrust / 确认去重 / 在途计数都随连接存亡）。 */
export function createNomiMcpServer(host: Required<McpHost>) {
  const locale = (): ResultLocale => host.getLocale?.() ?? 'zh-CN'
  let inFlightRequests = 0
  async function trackInFlight(run: () => Promise<Result>): Promise<Result> {
    inFlightRequests += 1
    try {
      return await run()
    } finally {
      inFlightRequests -= 1
    }
  }

  // SDK 注册钩子覆盖分文件注册的处理器，保留 Server 自带的请求和结果校验。
  class SessionServer extends Server {
    protected override _wrapHandler(method: string, handler: (request: JSONRPCRequest, ctx: ServerContext) => Promise<Result>) {
      const run = super._wrapHandler(method, handler)
      if (method !== 'tools/call' && method !== 'resources/read' && method !== 'prompts/get') return run
      return (request: JSONRPCRequest, ctx: ServerContext) => trackInFlight(() => run(request, ctx))
    }
  }
  const server = new SessionServer(SERVER_INFO, {
    capabilities: { tools: { listChanged: true }, resources: { listChanged: true }, prompts: { listChanged: true } },
    debouncedNotificationMethods: ['notifications/tools/list_changed', 'notifications/resources/list_changed', 'notifications/prompts/list_changed'],
    instructions: buildMcpInstructions(locale()),
    supportedProtocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
  })
  // actorId 的展示级猜测（真身份来自配置里的签名 proof）；最长 key 先匹配，免得 'claude' 抢在 'claude-desktop' 前面。
  const clientHost = () => {
    const name = String(server.getClientVersion()?.name || '').trim().toLowerCase()
    return HOST_NAME_GUESS_ORDER.find((candidate) => name.includes(candidate)) ?? 'external'
  }
  server.oninitialized = () => {
    const rawName = String(server.getClientVersion()?.name || '').trim()
    if (clientHost() === 'external' && rawName) host.onClientDetected?.(rawName)
  }
  const unsubscribeCatalogChanges = subscribeMcpToolCatalogChanges(() => {
    if (server.getClientCapabilities() !== undefined) void server.sendToolListChanged().catch(ignoreMcpError)
  })
  const unsubscribeSkillChanges = subscribeSkillLibraryChanges(() => {
    if (server.getClientCapabilities() === undefined) return
    void server.sendResourceListChanged().catch(ignoreMcpError)
    void server.sendPromptListChanged().catch(ignoreMcpError)
  })
  // 画布方案确认的会话级信任：随这条连接存活，连接断即亡（见 mcpPlanTrust.ts）。
  const planTrust = createPlanTrustStore()
  const closeListeners: Array<(inFlightAtClose: number) => void> = []
  server.onclose = () => {
    const inFlightAtClose = inFlightRequests
    unsubscribeCatalogChanges()
    unsubscribeSkillChanges()
    for (const listener of closeListeners) listener(inFlightAtClose)
  }

  // 每次工具调用的取消信号 → 它的 JSON-RPC 请求 id。确认弹框要挂在「所属那次调用」上发出去。
  const requestIdBySignal = new WeakMap<AbortSignal, string | number>()
  const elicitation = createElicitationClient(server, requestIdBySignal)
  const { requestGenerationConfirmation } = createGenerationGateConfirmation({
    transport: host,
    clientSupportsElicitation: elicitation.supportsForm,
    elicitBooleanConfirm: elicitation.booleanConfirm,
  })

  // tool result 载荷：文本兜底 + structuredContent.nomiOutcome；挂 widget 的工具额外带 nomiRun 与 _meta.ui。
  function buildToolResultPayload(toolName: string, args: Record<string, unknown>, result: unknown): Record<string, unknown> {
    const resolvedTool = MCP_TOOL_RESOLVER.resolve(toolName)
    if (resolvedTool && typeof (resolvedTool as { presentResult?: unknown }).presentResult === 'function') {
      const canonical = (resolvedTool as { presentResult: (r: unknown) => Record<string, unknown> }).presentResult(result)
      if (toolName === 'nomi_canvas_edit') {
        const { text, outcome } = buildToolOutcome(toolName, args, canonical.structuredContent, locale())
        if (outcome) return { content: [{ type: 'text', text }], structuredContent: outcome }
      }
      return canonical
    }
    if (toolName === 'nomi_read' && args.target === 'timeline') return presentTimelineRead(result)
    if (toolName === 'nomi_read' && args.target === 'canvas') {
      return presentCanvasRead(result)
    }
    const { content, outcome } = assembleToolResultContent(toolName, args, result, locale())
    const payload: Record<string, unknown> = { content }
    const structured: Record<string, unknown> = {}
    if (outcome) structured.nomiOutcome = outcome
    const uiUri = widgetUriFor(toolName, args)
    if (uiUri) {
      const widgetResult = outcome?.kind === 'generation' ? outcome : publicRunData(result)
      structured.nomiRun = buildNomiRunFromProjection({
        projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
        runId: typeof args.runId === 'string' ? args.runId : undefined,
        result: widgetResult,
      })
      if (outcome?.kind !== 'generation') structured.nomiRunData = widgetResult
      payload._meta = { ui: { resourceUri: uiUri }, 'openai/outputTemplate': uiUri }
    }
    if (Object.keys(structured).length) payload.structuredContent = structured
    return payload
  }

  const dispatchDeps = {
    host,
    locale,
    clientHost,
    elicitation,
    planTrust,
    requestGenerationConfirmation,
    buildToolResultPayload,
    withRequestSignal,
  }

  async function callTool(params: { name: string; arguments?: unknown; _meta?: unknown }, ctx: ServerContext): Promise<CallToolResult> {
    const tool = MCP_TOOL_RESOLVER.resolve(params.name)
    if (!tool) throw new ProtocolError(ProtocolErrorCode.InvalidParams, `未知工具: ${toolField(params.name) || '?'}`, {
      nextAction: locale() === 'en' ? 'Check tools/list for a supported name.' : '请先用 tools/list 查询可用工具。',
    })
    const rawArgs = params.arguments
    const invalid = validateToolArguments(tool.name, tool.runtimeInputSchema, rawArgs === undefined ? {} : rawArgs)
    if (invalid) return toolErrorResult(tool.name, invalid, locale())
    const args = (rawArgs as Record<string, unknown>) || {}
    const rawToken = ctx.mcpReq._meta?.progressToken
    const isLongTool = tool.name === 'nomi_run_start' || tool.name === 'nomi_operation_execute'
      || (tool.name === 'nomi_operation_gate' && args.phase === 'request')
      || (tool.name === 'nomi_read' && args.target === 'operation' && !!args.waitMs)
    const progress = createProgressReporter({
      send: (notification) => { void ctx.mcpReq.notify(notification as Parameters<typeof ctx.mcpReq.notify>[0]).catch(ignoreMcpError) },
      progressToken: isLongTool && (typeof rawToken === 'string' || typeof rawToken === 'number') ? rawToken : undefined,
      startMessage: buildProgressStartMessage(tool.name, args, locale()) ?? undefined,
      locale: locale(),
    })
    requestIdBySignal.set(ctx.mcpReq.signal, ctx.mcpReq.id)
    try {
      const result = await dispatchMcpToolCall(dispatchDeps, tool, args, ctx.mcpReq.signal, progress)
      return server.projectCallToolResult(publicToolReply(result), undefined)
    } catch (error) {
      return toolErrorResult(tool.name, error, locale())
    } finally {
      progress.stop()
    }
  }

  server.setRequestHandler('tools/list', () => ({ tools: projectToolsList(locale()) as ListToolsResult['tools'] }))
  server.setRequestHandler('tools/call', (request, ctx) => callTool(request.params, ctx))
  server.setRequestHandler('resources/list', async () => {
    const res = (await readDiscovery(async () => host.invokeIfOpen?.('skills.list', {}))) as { skills?: SkillSummaryFrame[] } | null | undefined
    const uiResources = [{
      uri: NOMI_LIVE_DRAFT_UI_URI,
      name: 'Nomi 活生成面板',
      description: '在支持 MCP Apps 的宿主里内嵌显示 Nomi 生成或制作 Run 的状态与安全预览。',
      mimeType: MCP_APP_MIME_TYPE,
    }]
    return { resources: [...uiResources, ...(buildSkillResources(res?.skills || []) as unknown as Resource[])] }
  })
  registerMcpResourceAndPromptHandlers(server, host, withRequestSignal)

  return {
    server,
    /** 接一条传输（stdio / 进程内 / 第 2 段的本机 HTTP）；入口先过 guardMcpTransport。 */
    connect: (transport: Transport) => server.connect(guardMcpTransport(transport, host)),
    /** 关连接：SDK 中止全部在途请求的信号（别把付费生成留在后台跑）。 */
    close: () => server.close(),
    /** 连接关闭时回调，参数是关闭那一刻还在途的请求数（诊断日志用）。 */
    onClose(listener: (inFlightAtClose: number) => void) { closeListeners.push(listener) },
    /** 工具、资源和提示请求共用计数，供 HTTP 会话满载驱逐判断。 */
    inFlightCount: () => inFlightRequests,
    requestGenerationConfirmation,
  }
}

/** 进程内连接用的宿主：Nomi 那一侧 + 收服务端每一帧的 send。 */
export type McpTransport = McpHost & { send(message: unknown): void }

/**
 * 进程内连接：同一个 SDK Server，经 SDK 的内存传输帧进帧出（给单测与门岗脚本用，不经管道）。
 * handleIncoming 喂一帧客户端消息；服务端发出的每一帧（响应 / 通知 / 向客户端的请求）都经 send 交出。
 */
export function createMcpProtocol(transport: McpTransport) {
  const nomi = createNomiMcpServer(transport as Required<McpHost>)
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  clientSide.onmessage = (message) => transport.send(message)
  void clientSide.start()
  const connected = nomi.connect(serverSide)
  let inFlightAtClose = 0
  nomi.onClose((count) => { inFlightAtClose = count })
  return {
    handleIncoming(message: unknown): void {
      void connected.then(() => clientSide.send(message as JSONRPCMessage))
    },
    requestGenerationConfirmation: nomi.requestGenerationConfirmation,
    /** 断开：中止全部在途工作，返回断开那一刻在途的工具调用数。 */
    async cancelAllInFlight(_reason: string): Promise<number> {
      await connected
      await nomi.close()
      return inFlightAtClose
    },
    dispose(): void {
      void connected.then(() => nomi.close()).catch(ignoreMcpError)
    },
  }
}
