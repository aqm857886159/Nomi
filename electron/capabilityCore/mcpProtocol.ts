// 能力核 · MCP 协议层：官方 SDK v2 之上的 Nomi 装配（设计卡 docs/plan/2026-10-05-mcp-official-sdk.md）。
//
// 协议本身——握手与版本协商、JSON-RPC 路由、请求 id 关联、取消与断连中止、stdio 分帧、参数校验引擎——
// 全归 SDK 的 `Server`。这里只写 Nomi 独有的三件事：
//   ① 各方法的处理器：目录投影（tools/list）、技能与 widget 资源、提示；tools/call 里接审批与领域投影；
//   ② `guardMcpTransport`：任何传输的入口先拒未验证客户端（在发现、校验、确认、冷启动之前）；
//   ③ 进程内连接 `createMcpProtocol`：帧进帧出，给单测与门岗脚本用（同一个 SDK Server，经 SDK 的内存传输）。
//
// 工具走 SDK 的低层处理器而不是 `registerTool`：目录是活的（playbook / 适配器注册会改描述与枚举）、
// 标题按 App 语言每次现算、参数容忍钩子必须在校验前跑、付费审批只许有 tools/call 这一个入口。理由见设计卡。
import {
  InMemoryTransport, ProtocolError, ProtocolErrorCode, Server,
  type CallToolResult, type JSONRPCMessage,
  type ListToolsResult, type Prompt, type Resource, type ServerContext, type Transport,
} from '@modelcontextprotocol/server'

import { skillFileTemplate, SKILL_URI_PREFIX, skillResourceUri, parseSkillResourceUri, skillFileMimeType, type SkillSummaryFrame, type SkillContentFrame } from './mcpSkillResources'
import { buildSkillPrompts, buildSkillResources } from './mcpPassiveDiscovery'
import { McpConnectionAuthenticationError } from './mcpConnectionContext'
import { randomUUID } from 'node:crypto'
import { NOMI_LIVE_DRAFT_UI_URI, MCP_APP_MIME_TYPE, NOMI_LIVE_DRAFT_WIDGET_HTML, buildNomiRunFromProjection } from './mcpAppWidget'
import { buildToolOutcome, buildToolErrorOutcome, buildProgressStartMessage, sanitizeArtifactResource, type ResultLocale } from './mcpToolResults'
import { validateToolArguments, validateToolEnvelope } from './mcpInputValidationDetails'
export { validateToolArguments } from './mcpInputValidationDetails'
import { CANVAS_WRITE_CAPABILITY, isCanvasWriteElicitFirstOperation } from '../shared/agentCapabilities/canvasWrite' // 画布写只此一个 method
import { assembleToolResultContent } from './mcpResultPayload'
import { stripInternalEnrichFields } from './mcpResultEnrich'
import { createProgressReporter, type ProgressReporter } from './mcpProgress'
import { handleSemanticGenerationGate, waitForOperation } from './mcpSemanticGenerationFlow'
import { createPlanTrustStore, delegatedLocalApproval, storyboardConfirmElicit } from './mcpPlanTrust'
import { elicitCreativeGateDecision } from './mcpCreativeGate'
import type { AuthenticatedMcpClient } from './security'
import { subscribeMcpToolCatalogChanges } from './mcpToolCatalogChanges'
import { handleDocumentEditConfirmation } from './mcpDocumentConfirmation'
import { handleTimelineEditConfirmation } from './mcpTimelineConfirmation'
import { createGenerationGateConfirmation } from './mcpGateConfirmation'
import { handleTrustDowngrade } from './mcpTrustDowngrade'
import { createElicitationClient, localConfirmationRefusal } from './mcpElicitation'
import { runIntegrationCredentialElicitation } from './mcpCredentialElicitation'
import type { GenerationGateChallengeProjection, GenerationGateVerificationResult } from './mcpGateConfirmation'
// tools/list 与 tools/call 共用同一份过滤后目录 resolver，避免“看不见但能调”。
import { MCP_TOOL_RESOLVER, READ_RUN_DATA_TARGETS, presentCanvasRead } from './mcpToolCatalog'
import { BUILTIN_MCP_CLIENTS } from '../shared/mcpClientRegistry'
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

type CatalogTool = ReturnType<typeof MCP_TOOL_RESOLVER.list>[number]

/** 把 tools/list 投成线上形状（字节由特征测试钉死；check:mcp-payload 量的是其中四个字段）。 */
function projectToolsList(locale: ResultLocale) {
  return MCP_TOOL_RESOLVER.list().map((tool) => {
    const { name, description, inputSchema } = tool
    const title = { title: tool.titleByLocale[locale] }
    // 只读标注真相收进 catalog（annotations.readOnlyHint）——always 广告（不支持的按 spec 忽略）。
    const projectedAnnotations = 'annotations' in tool ? tool.annotations : undefined
    const annotations = projectedAnnotations ? { annotations: projectedAnnotations } : {}
    // 挂活 widget 的工具：预声明 _meta.ui.resourceUri（MCP Apps 标准）+ openai/outputTemplate（ChatGPT 别名）+ 调用状态文案。
    return WIDGET_TOOL_NAMES.has(name)
      ? {
          name, ...title, description, inputSchema, ...annotations,
          _meta: {
            ui: { resourceUri: NOMI_LIVE_DRAFT_UI_URI },
            'openai/outputTemplate': NOMI_LIVE_DRAFT_UI_URI,
            'openai/toolInvocation/invoking': 'Nomi 生成中…',
            'openai/toolInvocation/invoked': 'Nomi 已更新',
          },
        }
      : { name, ...title, description, inputSchema, ...annotations }
  })
}

const PRODUCTION_ARTIFACT_URI_PREFIX = 'nomi://project/'
/** Parse the only production artifact resource shape we expose. IDs are validated again in dispatch/service. */
function productionArtifactResource(uri: string): Record<string, string> {
  const match = /^nomi:\/\/project\/([^/]+)\/run\/([^/]+)\/artifact\/([^/]+)$/.exec(uri)
  if (!match) throw new Error(`未知资源 uri: ${uri}`)
  let ids: string[]
  try {
    ids = [match[1], match[2], match[3]].map(decodeURIComponent)
  } catch {
    throw new Error(`资源 uri 编码无效: ${uri}`)
  }
  if (!ids.every((id) => /^[A-Za-z0-9._-]{1,160}$/.test(id))) throw new Error(`资源 uri 标识无效: ${uri}`)
  return { projectId: ids[0], runId: ids[1], artifactId: ids[2] }
}

const invalidParams = (error: unknown) => new ProtocolError(ProtocolErrorCode.InvalidParams, error instanceof Error ? error.message : String(error))

/** 未验证客户端的那一个回答（-32001 + 稳定码），每种传输的拒绝都用它，宿主看到的永远是同一帧。 */
export function mcpUnauthenticatedResponse(id: string | number, error = new McpConnectionAuthenticationError()): JSONRPCMessage {
  return { jsonrpc: '2.0', id, error: { code: -32001, message: error.message, data: { code: error.code } } }
}

/**
 * 工具的参数容忍钩子（modelFacingTools.ts 的 prepareMcpArguments）必须在**任何**校验之前跑：SDK 在进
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
      return { jsonrpc: '2.0', id: message.id, error: { code: ProtocolErrorCode.InternalError, message: error instanceof Error ? error.message : String(error) } }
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
  const server = new Server(SERVER_INFO, {
    capabilities: { tools: { listChanged: true }, resources: {}, prompts: {} },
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
    if (server.getClientCapabilities() !== undefined) void server.sendToolListChanged().catch(() => {})
  })
  // 画布方案确认的会话级信任：随这条连接存活，连接断即亡（见 mcpPlanTrust.ts）。
  const planTrust = createPlanTrustStore()
  let inFlightToolCalls = 0
  const closeListeners: Array<(inFlightAtClose: number) => void> = []
  server.onclose = () => {
    const inFlightAtClose = inFlightToolCalls
    unsubscribeCatalogChanges()
    for (const listener of closeListeners) listener(inFlightAtClose)
  }

  // 每次工具调用的取消信号 → 它的 JSON-RPC 请求 id。确认弹框要挂在「所属那次调用」上发出去：
  // 本机 HTTP 下服务端→客户端的请求得走那次 POST 的 SSE 流（没有关联就落到独立 GET 流，宿主可能根本没开）；
  // stdio 下关联与否线上一样。领域确认流本来就把这次调用的信号递下来，所以按信号就能找回请求。
  const requestIdBySignal = new WeakMap<AbortSignal, string | number>()

  const elicitation = createElicitationClient(server, requestIdBySignal)
  const { booleanConfirm: elicitBooleanConfirm, supportsForm } = elicitation
  // 生成门确认（challenge → 恰好一个确认面，同 challengeId 并发去重）：逻辑住 mcpGateConfirmation.ts。
  const { requestGenerationConfirmation } = createGenerationGateConfirmation({
    transport: host,
    clientSupportsElicitation: supportsForm,
    elicitBooleanConfirm,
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
    // nomi_read target=canvas 借画布 capability 的 canonical 投影（validated + 结构化透传）。
    if (toolName === 'nomi_read' && args.target === 'canvas') {
      return presentCanvasRead(result)
    }
    const { content, outcome } = assembleToolResultContent(toolName, args, result, locale())
    const payload: Record<string, unknown> = { content }
    const structured: Record<string, unknown> = {}
    if (outcome) structured.nomiOutcome = outcome
    const uiUri = widgetUriFor(toolName, args)
    if (uiUri) {
      structured.nomiRun = buildNomiRunFromProjection({
        projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
        runId: typeof args.runId === 'string' ? args.runId : undefined,
        result: outcome?.kind === 'generation' ? outcome : result,
      })
      // widget 要紧凑展示帧；AI 要完整安全投影。App 侧富化的内部字段（缩略图 base64 / 签名链）各有去处，这里剥掉。
      if (outcome?.kind !== 'generation') structured.nomiRunData = stripInternalEnrichFields(result)
      payload._meta = { ui: { resourceUri: uiUri }, 'openai/outputTemplate': uiUri }
    }
    if (Object.keys(structured).length) payload.structuredContent = structured
    return payload
  }

  function refusal(confirm: Awaited<ReturnType<typeof elicitBooleanConfirm>>, operation: unknown, zh: string, en: string) {
    const language = locale()
    return localConfirmationRefusal(confirm, operation, language, language === 'en' ? en : zh)
  }

  /**
   * 审批与派发：付费 / 破坏性 / 方案类工具在这里拦在领域之前；其余原样派发。返回线上的工具结果。
   * 领域确认流（mcp*Confirmation / mcpTrustDowngrade / mcpSemanticGenerationFlow）通过 reply 回话，这里收住它。
   */
  async function dispatchTool(tool: CatalogTool, args: Record<string, unknown>, requestSignal: AbortSignal, progress: ProgressReporter): Promise<Record<string, unknown>> {
    let replied: Record<string, unknown> | undefined
    const reply = (_id: unknown, result: unknown) => { replied = result as Record<string, unknown> }
    const answered = () => {
      if (!replied) throw new Error('MCP confirmation flow finished without a result')
      return replied
    }
    const callRef = { tool: tool.name, id: randomUUID() }
    const invokeForRequest = (methodName: string, paramsValue: Record<string, unknown>, options?: McpInvokeOptions) => {
      // The launcher refreshes its locale immediately before serializing the live RPC.
      const scoped = methodName === 'models.list' || methodName === 'models.read'
        ? { ...paramsValue, get locale() { return locale() } } : paramsValue
      const forwardedParams = withRequestSignal(scoped, options?.signal ?? requestSignal)
      const { signal: _signal, ...forwardedOptions } = options ?? {}
      return host.invoke(methodName, forwardedParams, { ...forwardedOptions, call: callRef })
    }
    // 领域确认流的 reply(id, result) 签名沿用旧协议层；请求 id 由 SDK 关联，这里不需要，传空。
    const id = undefined
    const observe = { progress, invoke: (method: string, params: Record<string, unknown>, signal?: AbortSignal) => invokeForRequest(method, params, { signal }) }
    const built = tool.build(args) as Record<string, unknown>
    // 多态工具按 target/action/phase 选内部路由键（默认回退 tool.method）。
    const routedMethod = typeof (tool as { resolveMethod?: unknown }).resolveMethod === 'function'
      ? (tool as { resolveMethod: (a: Record<string, unknown>) => string }).resolveMethod(args)
      : tool.method
    // clientInfo 是自报的，只当审计标签；权威来自配置里签名的客户端身份。
    if (tool.name === 'nomi_run_start') built.actorId = clientHost()
    // 可逆创意门表态（nomi_run_gate action=decide）：先在调用方问真人；materialize 走原样派发。
    if (tool.name === 'nomi_run_gate' && args.action === 'decide') {
      const confirm = await elicitCreativeGateDecision(elicitation, locale, args, (method, params) => invokeForRequest(method, params), requestSignal)
      if (!confirm.supported) return refusal(confirm, routedMethod, '未生效：当前客户端无法显示 Nomi 强制的人为确认，请改在 Nomi 中决定这道门。', 'Not applied: this client cannot show Nomi\'s required human confirmation. Decide this gate in Nomi instead.')
      if (!confirm.confirmed) return refusal(confirm, routedMethod, '未生效：你没有确认这次创意决定。', 'Not applied: you did not confirm this creative decision.')
      return buildToolResultPayload(tool.name, args, await invokeForRequest(routedMethod, built))
    }
    // 降到 budget_only（以后 ¥X 内不再逐镜问）= 一次付费放行 → 先在调用方客户端问一次真人（mcpTrustDowngrade.ts）。
    if (tool.name === 'nomi_run_control' && await handleTrustDowngrade({ id, toolName: tool.name, args, built, routedMethod, requestSignal }, { invokeForRequest, requestGenerationConfirmation, reply, buildToolResultPayload, locale })) return answered()
    if (tool.name === 'nomi_remove_provider' || (tool.name === 'nomi_run_control' && args.action === 'cancel')) {
      const target = tool.name === 'nomi_remove_provider'
        ? `Permanently remove ${args.vendorKey}: ${Array.isArray(args.modelKeys) ? args.modelKeys.join(', ') : 'connection, saved key and models'}?`
        : `Cancel production run ${args.runId}? Submitted work may still incur charges.`
      const confirm = await elicitBooleanConfirm({ title: 'Confirm destructive action', message: target, description: target }, requestSignal)
      if (!confirm.supported) throw Object.assign(new Error('Human confirmation required'), { code: 'human_approval_required' })
      if (!confirm.confirmed) return refusal(confirm, routedMethod, '操作未获批准。', 'Action not approved.')
    }
    if (tool.name === 'nomi_canvas_maintenance') {
      const nodeIds = Array.isArray(built.nodeIds) ? built.nodeIds.length : 0
      const confirm = await elicitBooleanConfirm({
        message: `Delete ${nodeIds} Canvas node(s). This is destructive but undoable; confirm the exact maintenance request.`,
        title: 'Confirm Canvas deletion',
        description: 'Nomi will delete only the listed nodes after the verified project lease is checked.',
      }, requestSignal)
      if (!confirm.supported) {
        throw Object.assign(new Error('Human confirmation is required before deleting Canvas nodes'), { code: 'human_approval_required' })
      }
      if (!confirm.confirmed) return refusal(confirm, built.operation, '未批准删除画布节点。', 'Canvas node deletion was not approved.')
      return buildToolResultPayload(tool.name, args, await invokeForRequest(tool.method, { ...built, confirmation: true }))
    }
    const approval = delegatedLocalApproval(host.getAuthenticatedClient?.(), routedMethod, built.operation)
    if (approval) return buildToolResultPayload(tool.name, args, await invokeForRequest(routedMethod, built, approval))
    if (routedMethod === CANVAS_WRITE_CAPABILITY.id && !supportsForm()) {
      throw Object.assign(new Error('Human confirmation is required before editing the canvas'), { code: 'human_approval_required' })
    }
    if (tool.name === 'nomi_timeline_edit' && await handleTimelineEditConfirmation({ id, toolName: tool.name, args, routedMethod, built, requestSignal }, { elicitBooleanConfirm, invokeForRequest, reply, buildToolResultPayload, locale })) return answered()
    if (tool.name === 'nomi_document_edit') {
      await handleDocumentEditConfirmation({ id, args, routedMethod, built, requestSignal }, { elicitBooleanConfirm, invokeForRequest, reply, buildToolResultPayload, locale })
      return answered()
    }
    if (routedMethod === CANVAS_WRITE_CAPABILITY.id && built.operation === 'create_canvas_nodes'
      && Array.isArray(built.nodes) && built.nodes.length >= 2) {
      const batch = await planTrust(built, built.nodes.length, elicitBooleanConfirm,
        () => invokeForRequest(tool.method, built, { planConfirmed: true }), requestSignal)
      if (batch.denied) {
        // The canvas result schema reserves cancelled for a declined plan. Other failures
        // are protocol-level confirmation outcomes, not canvas results.
        if (batch.denied.action !== 'decline') return refusal(batch.denied, built.operation, '未批准画布修改。', 'Canvas change was not approved.')
        return buildToolResultPayload(tool.name, args, { operation: built.operation, ids: [], cancelled: true, reason: 'declined' })
      }
      return buildToolResultPayload(tool.name, args, batch.result)
    }
    if (routedMethod === CANVAS_WRITE_CAPABILITY.id) {
      const operation = built.operation
      const confirm = await elicitBooleanConfirm(isCanvasWriteElicitFirstOperation(operation)
        ? storyboardConfirmElicit(operation)
        : { title: 'Confirm canvas edit', message: `Apply ${operation} to this canvas?`, description: 'This local edit is reversible.' }, requestSignal)
      if (!confirm.confirmed) return refusal(confirm, operation, '未批准画布修改。', 'Canvas change was not approved.')
      return buildToolResultPayload(tool.name, args, await invokeForRequest(routedMethod, built, { planConfirmed: true }))
    }
    // 单次生成付费门：phase=request 走服务端 challenge → 客户端确认 → decide → start（付费 seam 在领域里不变）。
    if (tool.name === 'nomi_operation_gate' && args.phase === 'request') {
      await handleSemanticGenerationGate(id, tool.name, args, built, {
        ...observe,
        requestConfirmation: (challenge, signal) => requestGenerationConfirmation(challenge, signal),
        buildResult: buildToolResultPayload,
        reply,
        locale,
      }, requestSignal)
      return answered()
    }
    // 接模型要 key：规范 2025-11-25 要求走 URL 模式 elicitation（密钥不得经 form / 客户端 / 模型上下文）。
    if (tool.name === 'nomi_model_setup' && args.action === 'connect_provider') {
      const outcome = await runIntegrationCredentialElicitation({
        built, method: routedMethod,
        invoke: (method, params) => invokeForRequest(method, params),
        elicitation,
        locale: locale(),
        signal: requestSignal,
      })
      if (outcome.kind === 'error') throw new Error(outcome.message)
      return buildToolResultPayload(tool.name, args, outcome.result)
    }
    const result = await invokeForRequest(routedMethod, built)
    const observed = routedMethod === 'nomi_start_generation' || routedMethod === 'nomi_operation_read'
      ? await waitForOperation(result, built, args.waitMs, observe, requestSignal) : result
    return buildToolResultPayload(tool.name, args, observed)
  }

  async function callTool(params: { name: string; arguments?: unknown; _meta?: unknown }, ctx: ServerContext): Promise<CallToolResult> {
    const tool = MCP_TOOL_RESOLVER.resolve(params.name)
    if (!tool) throw new ProtocolError(ProtocolErrorCode.InvalidParams, `未知工具: ${params.name}`)
    const toolError = (error: unknown) => {
      // 错误契约：isError 返回（模型看到错误而非协议级 error），带人话原因 + 恢复动作 + 诊断码。
      const err = buildToolErrorOutcome(tool.name, error, locale())
      return { content: [{ type: 'text', text: err.text }], isError: true, structuredContent: { nomiOutcome: err.outcome } }
    }
    // 参数容忍钩子已在入口跑过（guardMcpTransport → tolerateToolArguments）；这里是唯一的校验边界。
    const rawArgs = params.arguments
    const invalid = validateToolArguments(tool.name, tool.runtimeInputSchema, rawArgs === undefined ? {} : rawArgs)
    if (invalid) return toolError(invalid) as CallToolResult
    const args = (rawArgs as Record<string, unknown>) || {}
    // 进度：客户端在 _meta.progressToken 要了才发，只挂长任务（建 Run / 提交单次生成）。心跳报真实已用时长（兼保活）。
    const rawToken = ctx.mcpReq._meta?.progressToken
    const isLongTool = tool.name === 'nomi_run_start' || tool.name === 'nomi_operation_execute'
      || (tool.name === 'nomi_operation_gate' && args.phase === 'request')
      || (tool.name === 'nomi_read' && args.target === 'operation' && !!args.waitMs)
    const progress = createProgressReporter({
      send: (notification) => { void ctx.mcpReq.notify(notification as Parameters<typeof ctx.mcpReq.notify>[0]).catch(() => {}) },
      progressToken: isLongTool && (typeof rawToken === 'string' || typeof rawToken === 'number') ? rawToken : undefined,
      startMessage: buildProgressStartMessage(tool.name, args, locale()) ?? undefined,
      locale: locale(),
    })
    requestIdBySignal.set(ctx.mcpReq.signal, ctx.mcpReq.id)
    inFlightToolCalls += 1
    try {
      return server.projectCallToolResult(await dispatchTool(tool, args, ctx.mcpReq.signal, progress) as CallToolResult, undefined)
    } catch (error) {
      return toolError(error) as CallToolResult
    } finally {
      inFlightToolCalls -= 1
      progress.stop()
    }
  }

  server.setRequestHandler('tools/list', () => ({ tools: projectToolsList(locale()) as ListToolsResult['tools'] }))
  server.setRequestHandler('tools/call', (request, ctx) => callTool(request.params, ctx))

  // ── 技能库（导演/编剧方法论）经 resources + prompts 暴露 · 渐进披露；发现是被动的：没有活实例也不拉起 Nomi ──
  server.setRequestHandler('resources/list', async () => {
    const res = await host.invokeIfOpen?.('skills.list', {}) as { skills?: SkillSummaryFrame[] } | null | undefined
    const uiResources = [{
      uri: NOMI_LIVE_DRAFT_UI_URI,
      name: 'Nomi 活生成面板',
      description: '在支持 MCP Apps 的宿主里内嵌显示 Nomi 生成或制作 Run 的状态与安全预览。',
      mimeType: MCP_APP_MIME_TYPE,
    }]
    return { resources: [...uiResources, ...buildSkillResources(res?.skills || []) as unknown as Resource[]] }
  })
  server.setRequestHandler('resources/templates/list', () => ({
    resourceTemplates: [{
      uriTemplate: skillFileTemplate.uriTemplate.toString(),
      name: 'Nomi skill file',
      description: 'Append a package-relative file path from the skill to its versioned URI.',
    }, {
      uriTemplate: 'nomi://project/{projectId}/run/{runId}/artifact/{artifactId}',
      name: 'Nomi production artifact',
      description: 'Versioned script, storyboard, or production artifact content scoped to one local project and run.',
      mimeType: 'application/json',
    }],
  }))
  server.setRequestHandler('resources/read', async (request, ctx) => {
    const uri = request.params.uri
    const invoke = (method: string, params: Record<string, unknown>) => host.invoke(method, withRequestSignal(params, ctx.mcpReq.signal))
    // 活 widget HTML（text/html;profile=mcp-app）——宿主装进沙箱 iframe。
    if (uri === NOMI_LIVE_DRAFT_UI_URI) return { contents: [{ uri, mimeType: MCP_APP_MIME_TYPE, text: NOMI_LIVE_DRAFT_WIDGET_HTML }] }
    try {
      if (uri.startsWith(PRODUCTION_ARTIFACT_URI_PREFIX)) {
        const result = await invoke('production.artifact.read', productionArtifactResource(uri))
        return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(sanitizeArtifactResource(result), null, 2) }] }
      }
      if (!uri.startsWith(SKILL_URI_PREFIX)) throw new Error(`未知资源 uri: ${uri}`)
      const identity = parseSkillResourceUri(uri)
      const content = (await invoke('skills.read', identity)) as SkillContentFrame | null
      if (typeof content?.body !== 'string') throw new Error(`未找到技能资源: ${uri}`)
      return { contents: [{ uri, mimeType: skillFileMimeType(identity.filePath ?? 'SKILL.md'), text: content.body }] }
    } catch (error) {
      throw invalidParams(error)
    }
  })
  // name 用 directoryName（斜杠命令友好）；版本 / hash 一并返回，get 时显式传入就严格校验，避免列表与正文漂移。
  server.setRequestHandler('prompts/list', async () => {
    const res = (await host.invokeIfOpen?.('skills.list', {})) as { skills?: SkillSummaryFrame[] } | null | undefined
    return { prompts: buildSkillPrompts(res?.skills || []) as unknown as Prompt[] }
  })
  server.setRequestHandler('prompts/get', async (request, ctx) => {
    const name = request.params.name
    const invoke = (method: string, params: Record<string, unknown>) => host.invoke(method, withRequestSignal(params, ctx.mcpReq.signal))
    const listed = (await invoke('skills.list', {})) as { skills?: SkillSummaryFrame[] } | null
    const meta = (listed?.skills || []).find((skill) => skill.directoryName === name || skill.name === name)
    if (!meta) throw invalidParams(`未找到技能提示词: ${name}`)
    const args = request.params.arguments ?? {}
    if (Object.entries(args).some(([key, value]) => !['packageVersion', 'contentHash'].includes(key) || typeof value !== 'string' || !value)) {
      throw invalidParams('Invalid skill prompt arguments')
    }
    if ((args.packageVersion && args.packageVersion !== meta.packageVersion) || (args.contentHash && args.contentHash !== meta.contentHash)) {
      throw invalidParams(`技能提示词已变化，请刷新列表后重试: ${name}`)
    }
    const content = (await invoke('skills.read', {
      directoryName: meta.directoryName,
      packageVersion: meta.packageVersion,
      contentHash: meta.contentHash,
    })) as SkillContentFrame | null
    if (!content?.body) throw invalidParams(`未找到技能提示词: ${name}`)
    return {
      description: content.description,
      messages: [
        { role: 'user' as const, content: { type: 'text' as const, text: content.body } },
        ...(meta.filePaths ?? []).filter((filePath) => filePath !== 'SKILL.md').map((filePath) => ({
          role: 'user' as const, content: { type: 'text' as const, text: `${filePath}: ${skillResourceUri(meta, filePath)}` },
        })),
      ],
    }
  })

  return {
    server,
    /** 接一条传输（stdio / 进程内 / 第 2 段的本机 HTTP）；入口先过 guardMcpTransport。 */
    connect: (transport: Transport) => server.connect(guardMcpTransport(transport, host)),
    /** 关连接：SDK 中止全部在途请求的信号（别把付费生成留在后台跑）。 */
    close: () => server.close(),
    /** 连接关闭时回调，参数是关闭那一刻还在途的工具调用数（诊断日志用）。 */
    onClose(listener: (inFlightAtClose: number) => void) { closeListeners.push(listener) },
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
      void connected.then(() => nomi.close()).catch(() => {})
    },
  }
}
