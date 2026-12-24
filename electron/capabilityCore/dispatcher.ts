// 能力核 · 方法路由（单一真相源）。
// RPC 传输（rpcServer）与 headless host（host）共用这一份 method→core 映射，杜绝两份路由漂移（P1）。
import type { IssuedByGenerationDomain } from './generationPlanningIssue'
import {
  createNamedProjectAsync,
  listAllProjects,
  type FetchTaskResultFn,
  type RunTaskFn,
} from './core'
import { dispatchAssetImport } from './assetImportRoute'
import { readProjectDocument, writeProjectDocument } from './documentSurface'
import { bindDocumentWrite } from '../shared/agentCapabilities/documentWrite'
import { listSkillSummariesForMcp, readSkillContentForMcp, readSkillRecords, type SkillMcpAccess } from '../skills/skillStore'
import type { ProductionRunService } from '../productionRun/productionRunService'
import type { ProjectGateway } from './gateway'
import { INTAKE_MAX_QUESTIONS, buildIntakeMessage, buildIntakeQuestions } from './mcpBriefIntake'
import { isBuiltinMcpClient } from './security'
import type { CapabilityOriginHost } from './security'
import { classifyMcpGenerationRoute } from './mcpGenerationPolicy'
import { dispatchSemanticGeneration, guardLegacyGenerationRoute, isSemanticGenerationRoute } from './generationDispatcher'
import { leasedProject, openMcpSession } from './dispatcherProjectSession'
import { dispatchCanvasDelete, dispatchCanvasWrite } from './dispatcherCanvas'
import { dispatchProductionMethod } from './dispatcherProduction'
import { RpcError, throwIfRequestAborted } from './rpcError'
import { MCP_REQUEST_SIGNAL } from './mcpProtocol'
import { assertOnlyFields } from './dispatcherParams'
export { RpcError } from './rpcError'
export type { RpcPolicyErrorCode, RpcPolicyErrorDetails } from './rpcError'
import type { ProjectLeaseV2 } from './projectLease'
import type { GenerationInvocationContext } from '../shared/agentCapabilities/generationInvocationContext'
import type { ApprovalReceiptAuthority, HumanApprovalReceiptV1 } from './approvalReceipt'
import type { McpConnectionContext } from './mcpConnectionContext'
import type { ProjectSessionAuthority } from './projectSessionAuthority'
import {
  getIntegrationSessionService,
  type IntegrationSessionService,
} from '../integrationCertification/integrationSession'
import { withCredentialElicitationTicket } from '../integrationCertification/credentialElicitation'
import { dispatchModelOnboarding } from './modelOnboarding/dispatch'
import { buildOnboardingKit } from './modelOnboarding/kit'
import { readTask } from './readTask'
import { dispatchModelSpec } from './modelSpecRead'

/** 带 id = 读那一个；不带 = 列出这个客户端自己的会话。 */
const readIntegrationSession = (sessions: IntegrationSessionService, sessionId: unknown, owner: CapabilityOriginHost) =>
  (typeof sessionId === 'string' && sessionId.trim() ? sessions.get(sessionId, owner) : sessions.list(owner))

/**
 * makeGateway：按 projectId 解析该用哪个网关——A 模式（app 开着且该项目正打开）→ 渲染层网关（实时）；
 * 否则 → 磁盘网关（直写盘）。rpcServer 据 isProjectOpen + 渲染层可达性提供；headless host 恒磁盘网关。
 */
export type DispatchContext = {
  signal?: AbortSignal
  /** Only the GUI host supplies a trusted, untimed decision channel. */
  requestRendererDecision?: (op: string, payload: unknown) => Promise<unknown>
  runTask: RunTaskFn
  fetchTaskResult?: FetchTaskResultFn
  makeGateway: (projectId: string) => ProjectGateway
  productionRuns: Pick<ProductionRunService, 'createDraft' | 'readProjection' | 'readEvents' | 'readArtifactProjection' | 'readFull' | 'command'> & Partial<{
    /** Task 4 versioned artifact MCP seam. Optional keeps low-level test doubles/source-compatible. */
    readArtifactContent: (projectId: string, runId: string, artifactId: string) => unknown
    requestArtifactRevision: (input: { projectId: string; runId: string; artifactId: string; expectedVersion: number; instruction: string; kind: 'script' | 'storyboard' }) => unknown
    reviewArtifact: (input: { projectId: string; runId: string; artifactId: string; expectedVersion: number; decision: 'approved' | 'changes_requested' | 'rejected' }) => unknown
    materializeStoryboard: (input: { projectId: string; runId: string; artifactId: string; expectedVersion: number }) => unknown
  }>
  /** Transport-owned authority. Request bodies may provide only an audit label, never trust. */
  origin?: { host: CapabilityOriginHost; actorId?: string }
  /** One cohesive, transport-owned project-session authority for every leased MCP capability. */
  projectSession?: Readonly<{
    authority: ProjectSessionAuthority
    connection: McpConnectionContext
  }>
  /** Optional read-only context seam. No semantic route may fall through to a legacy service. */
  generationContext?: (params: Record<string, unknown>) => unknown | Promise<unknown>
  /** Shared semantic planning/editing seam. MCP and GUI must provide the same handler; no provider call here.
   *  只认生成装配工厂发的那一个（类型带记号；用到的那一刻再核名单）。 */
  generationPlanning?: ((input: { capability: string; params: Record<string, unknown>; lease?: ProjectLeaseV2; origin?: { host: CapabilityOriginHost; actorId?: string; sourceDocument?: { documentId: string; revision: number; contentHash: string } }; storyboardTarget?: GenerationInvocationContext['storyboardTarget']; modelNames?: GenerationInvocationContext['modelNames']; approvalPolicy?: import('../shared/agentCapabilities/capabilityApprovalPolicy').ProjectAgentApprovalPolicy }) => unknown | Promise<unknown>) & IssuedByGenerationDomain
  /** Main-process approval-receipt authority. Gate routes verify receipts here; the Run owner consumes them. */
  approvalReceiptAuthority?: ApprovalReceiptAuthority
  /** Run-owned challenge projection. It must recompute model/cost/contract from main-process state. */
  requestGenerationGate?: (input: { params: Record<string, unknown>; lease: ProjectLeaseV2 }) => unknown | Promise<unknown>
  /** Main-process GUI fallback for the exact challenge; it may return the receipt minted from the gesture. */
  confirmGenerationInNomi?: (input: { challengeToken: string }) => Promise<unknown>
  /**
   * Run-owned generation authorization seam. It receives already verified
   * lease/receipt bindings; the dispatcher never persists a second gate or
   * mints a spend grant itself.
   */
  authorizeGeneration?: (input: {
    params: Record<string, unknown>
    lease: ProjectLeaseV2
    receipt: HumanApprovalReceiptV1
  }) => unknown | Promise<unknown>
  /** Project-owner revision lookup. Receipt bindings never trust a revision supplied by the caller. */
  projectRevisionResolver?: (projectId: string) => number | undefined
  trustedHosts?: () => readonly string[]
  /** Transport approval for reversible local plans only. */
  planConfirmed?: boolean
  /** Conversational model-integration session authority. External MCP clients drive begin→…→start here. */
  integrationSessions?: IntegrationSessionService
  /** GUI-owned credential handoff effect. Called after the durable handoff is queued. */
  openCredentialsInNomi?: (input: { sessionId: string; vendorName: string }) => { opened: boolean } | void | Promise<{ opened: boolean } | void>
  approvalPolicy?: () => import('../shared/agentCapabilities/capabilityApprovalPolicy').ProjectAgentApprovalPolicy | undefined
  /** Bounded canvas landing check after creating/presenting a draft so MCP can report honest node placement. */
  draftLanding?: (projectId: string, operationId: string) => Promise<import('../shared/agentLane/draftCanvasLanding').DraftCanvasLanding | undefined>
  /** Single-engine canvas hand-over shared with the in-app agent panel (D2 Step 3). */
  handOverToCanvas?: Pick<import('./canvasHandOver').CanvasHandOver, 'handOver'>
  /** Marks a direct-policy presentation as requiring manual review on brake or hand-over failure. */
  markPolicyDecisionFailed?: (input: { params: Record<string, unknown>; lease: ProjectLeaseV2 }) => unknown | Promise<unknown>
}

function mcpSkillAccess(origin: DispatchContext['origin']): SkillMcpAccess {
  // `origin.host` is populated only after the MCP client proof has been
  // verified by the transport.  Treat every other caller as public; never
  // trust an audience field supplied in tool params.
  return isBuiltinMcpClient(origin?.host) ? 'local-authenticated' : 'public'
}

export async function dispatch(method: string, params: Record<string, unknown>, ctx: DispatchContext): Promise<unknown> {
  const signal = ctx.signal ?? (params as { [MCP_REQUEST_SIGNAL]?: AbortSignal })[MCP_REQUEST_SIGNAL]
  throwIfRequestAborted(signal)
  const effectiveCtx = signal === ctx.signal ? ctx : { ...ctx, signal }
  if (method === 'nomi_session_open') return openMcpSession(effectiveCtx, params)
  if (method.startsWith('production.')) return dispatchProductionMethod(method, params, effectiveCtx)
  const classifiedRoute = classifyMcpGenerationRoute(method)
  if (classifiedRoute.kind === 'legacy') guardLegacyGenerationRoute(classifiedRoute.route, params)
  if (isSemanticGenerationRoute(method)) return dispatchSemanticGeneration(method, params, effectiveCtx)

  switch (method) {
    case 'ping':
      return { ok: true }
    case 'project.list': {
      const projects = await listAllProjects()
      throwIfRequestAborted(signal)
      if (!ctx.projectSession) return { projects }
      const projectSession = ctx.projectSession
      const withHandles = await Promise.all(projects.map(async (project) => {
        try {
          const selection = await projectSession.authority.issueProjectSelection('listed_project', project.id, projectSession.connection)
          return { ...project, projectSelectionHandle: selection.handle.handleId }
        } catch {
          return project
        }
      }))
      throwIfRequestAborted(signal)
      return { projects: withHandles }
    }
    case 'project.create': {
      const created = await createNamedProjectAsync(typeof params.name === 'string' ? params.name : undefined)
      throwIfRequestAborted(signal)
      if (!ctx.projectSession) return created
      const selection = await ctx.projectSession.authority.issueProjectSelection(
        'created_project',
        created.id,
        ctx.projectSession.connection,
      )
      return { ...created, projectSelectionHandle: selection.handle.handleId }
    }
    case 'models.list':
    case 'models.read':
      return dispatchModelSpec(method, params)
    case 'skills.list':
    case 'skills.read': {
      const records = await readSkillRecords()
      throwIfRequestAborted(signal)
      const access = mcpSkillAccess(ctx.origin)
      if (method === 'skills.list') return { skills: listSkillSummariesForMcp(access, records) }
      const packageVersion = typeof params.packageVersion === 'string' ? params.packageVersion : ''
      const contentHash = typeof params.contentHash === 'string' ? params.contentHash : ''
      return readSkillContentForMcp(
        String(params.name || params.directoryName || ''),
        access,
        records,
        packageVersion && contentHash ? { packageVersion, contentHash } : undefined,
        typeof params.filePath === 'string' ? params.filePath : undefined,
      )
    }
    case 'canvas.write': {
      const lease = await leasedProject(effectiveCtx, params, 'canvas:write')
      throwIfRequestAborted(signal)
      return dispatchCanvasWrite(params, effectiveCtx, lease)
    }
    case 'canvas.delete': {
      const lease = await leasedProject(effectiveCtx, params, 'canvas:write')
      throwIfRequestAborted(signal)
      return dispatchCanvasDelete(params, effectiveCtx, lease)
    }
    case 'document.read': {
      const lease = await leasedProject(effectiveCtx, params, 'document:read')
      throwIfRequestAborted(signal)
      const scope = params.scope === 'selection' ? 'selection' : params.scope === 'full' ? 'full' : null
      if (!scope) throw new RpcError('Document scope is required', 400, { code: 'capability_input_invalid', nextAction: 'Retry with scope full or selection', capability: 'document.read' as never })
      return readProjectDocument(lease.projectId, typeof params.documentId === 'string' ? params.documentId : undefined, scope)
    }
    case 'document.write': {
      const lease = await leasedProject(effectiveCtx, params, 'document:write')
      throwIfRequestAborted(signal)
      const { input } = bindDocumentWrite({ operation: params.operation, content: params.content }, null)
      return writeProjectDocument(lease.projectId, typeof params.documentId === 'string' ? params.documentId : undefined, input.operation, input.content)
    }
    case 'transcript.read': {
      const lease = await leasedProject(effectiveCtx, params, 'asset:read')
      const { dispatchTranscriptRead } = await import('./transcriptReadTransportAdapters')
      throwIfRequestAborted(signal)
      return dispatchTranscriptRead(lease.projectId, params)
    }
    case 'brief.intake': {
      assertOnlyFields(params, new Set(['projectId', 'kind']))
      const questions = buildIntakeQuestions({ kind: typeof params.kind === 'string' ? params.kind : '' })
      return { questions, message: buildIntakeMessage(questions), maxQuestions: INTAKE_MAX_QUESTIONS }
    }
    case 'asset.import':
      return dispatchAssetImport(params, signal)
    case 'integration.begin':
    case 'integration.open_credentials':
    case 'integration.propose':
    case 'integration.start':
    case 'integration.get':
    case 'integration.cancel': {
      const sessions = ctx.integrationSessions || getIntegrationSessionService()
      const originHost = ctx.origin?.host || 'external'
      if (method === 'integration.begin') {
        const optional = ['sessionId', 'baseUrl', 'docs', 'providerKind', 'authType', 'authHeader', 'authQueryParam', 'clientRequestId'] as const
        return sessions.begin({ kind: params.kind as 'http-api-provider' | 'comfyui-workflow', name: params.name as string, ...Object.fromEntries(optional.filter((key) => typeof params[key] === 'string').map((key) => [key, params[key]])) }, originHost)
      }
      if (method === 'integration.open_credentials') {
        const opened = sessions.openCredentials(params.sessionId, params.expectedRevision, originHost)
        const ui = await Promise.resolve(ctx.openCredentialsInNomi?.({ sessionId: opened.id, vendorName: opened.config.name })).catch(() => undefined)
        return withCredentialElicitationTicket({ ...opened, credentialUiOpened: ui?.opened === true })
      }
      if (method === 'integration.propose') return sessions.propose(params.sessionId, params.expectedRevision, originHost, params.proposal)
      if (method === 'integration.start') return sessions.start(params.sessionId, params.expectedRevision, originHost, params.idempotencyKey as string)
      if (method === 'integration.get') return readIntegrationSession(sessions, params.setupId ?? params.sessionId, originHost)
      return sessions.cancel(params.sessionId, params.expectedRevision, originHost)
    }
    case 'model.onboarding.kit':
      return buildOnboardingKit()
    case 'task.read': {
      if (typeof params.taskId !== 'string' || !params.taskId.trim()) throw new RpcError('taskId is required for target=task', 400)
      return readTask({ ...(ctx.fetchTaskResult ? { fetchTaskResult: ctx.fetchTaskResult } : {}) }, params)
    }
    case 'model.onboarding.setup':
    case 'model.onboarding.try':
    case 'model.onboarding.remove': {
      if (ctx.origin?.host === 'external' || !ctx.origin?.host) throw new RpcError('Signed client identity is required', 403)
      return dispatchModelOnboarding(method, params, {
        owner: ctx.origin.host,
        requestRendererDecision: ctx.requestRendererDecision,
        signal,
        ...(ctx.integrationSessions ? { sessions: ctx.integrationSessions } : {}),
        ...(ctx.openCredentialsInNomi ? { openCredentialsInNomi: ctx.openCredentialsInNomi } : {}),
        runTask: ctx.runTask,
        ...(ctx.fetchTaskResult ? { fetchTaskResult: ctx.fetchTaskResult } : {}),
        ...(ctx.approvalPolicy ? { approvalPolicy: ctx.approvalPolicy } : {}),
      })
    }
    default:
      throw new RpcError(`未知方法: ${method}`, 404)
  }
}
