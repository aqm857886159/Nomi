import { CANVAS_READ_CAPABILITY } from '../shared/agentCapabilities/canvasRead'
import { MODEL_ONBOARDING_REMOVE_CAPABILITY, MODEL_ONBOARDING_SETUP_CAPABILITY } from '../shared/agentCapabilities/modelOnboarding'
import { CANVAS_WRITE_CAPABILITY } from '../shared/agentCapabilities/canvasWrite'
import { DOCUMENT_READ_CAPABILITY } from '../shared/agentCapabilities/documentRead'
import { DOCUMENT_WRITE_CAPABILITY } from '../shared/agentCapabilities/documentWrite'
import type { McpConnectionContext } from './mcpConnectionContext'
import { MCP_GENERATION_CAPABILITIES, type McpGenerationCapability } from './mcpGenerationPolicy'
import {
  PRODUCTION_READ_SCOPE,
  type ProjectLeaseAuthority,
  type ProjectLeaseExpectation,
  type ProjectLeaseV2,
  type ProjectSelectionInput,
} from './projectLease'

/**
 * 服务端认可的项目选择来源。
 * `listed_project` 是 2026-09-05 补的：此前**只有** `created_project` 会签发 selection handle，
 * 于是没开 GUI 的外部宿主只能在「本次连接里自己新建的项目」里干活 —— 断线即失忆，
 * 用户在 Nomi 里已经建好的项目一个也接不上（24 个工具里 14 个是租约门控的）。
 * 项目 id 本来就由服务端自己的 project.list 列出（不是客户端猜的），签发路径与 created_project 逐字节相同。
 */
type ProjectSelectionSource = 'current_project' | 'created_project' | 'listed_project' | 'server_allowlist'

type ProjectSelectionResolution = Readonly<Omit<ProjectSelectionInput, 'scopeSet' | 'ttlMs'>>

type ProjectSelectionRequest = Readonly<{
  source: ProjectSelectionSource
  connection: McpConnectionContext
  projectHint: string | undefined
}>

export type ProjectSelectionResolver = (
  request: ProjectSelectionRequest,
) => Promise<ProjectSelectionResolution>

type ProjectSessionOpenResult = Readonly<{
  protocolVersion: 2
  sessionId: string
  leaseHandle: string
  immutableProjectUuid: string
  projectGeneration: number
  projectId: string
  expiresAt: string
  audience: ProjectLeaseV2['audience']
  effectiveScope: readonly string[]
}>

type ProjectSessionAuthorityDeps = Readonly<{
  leaseAuthority: ProjectLeaseAuthority
  resolveProjectSelection: ProjectSelectionResolver
}>

export class ProjectSessionRequestError extends Error {
  readonly code = 'lease_required'
  readonly httpStatus = 400

  constructor(message: string) {
    super(message)
    this.name = 'ProjectSessionRequestError'
  }
}

function scopeForGenerationCapability(capability: McpGenerationCapability): string {
  switch (capability) {
    case 'context': return 'context:read'
    case 'read': return 'generation:read'
    case 'events': return 'generation:events'
    case 'create': return 'generation:create'
    case 'plan':
    case 'present': return 'generation:plan'
    case 'preview': return 'generation:preview'
    case 'gate_request':
    case 'gate_decide': return 'generation:gate'
    case 'start': return 'generation:submit'
    case 'cancel':
    case 'steer': return 'generation:control'
    case 'reconcile': return 'generation:reconcile'
  }
}

/** These scopes bind a method to a project. They never grant generation or spend approval. */
const PRODUCTION_WRITE_METHODS: ReadonlySet<string> = new Set([
  'production.start', 'production.control', 'production.decide-gate',
  'production.artifact.revise', 'production.artifact.review', 'production.storyboard.materialize',
])

const PRODUCTION_READ_METHODS: ReadonlySet<string> = new Set([
  'production.get', 'production.events', 'production.artifact', 'production.artifact.read',
])

/** The lease scope that a project-scoped dispatcher method must carry. Unknown methods stay ungranted. */
export function projectMethodScope(method: string): string {
  if (method === 'asset.import') return 'asset:write'
  if (PRODUCTION_READ_METHODS.has(method)) return PRODUCTION_READ_SCOPE
  return method === 'production.trust-challenge' ? 'production.control' : method
}

/** The session bootstrap can only grant server-owned, non-submit scopes. */
export function deriveProjectSessionScopes(): readonly string[] {
  // The same project session also authorizes the registered editing ports for the reversible project
  // surfaces: canvas, document and timeline. Each of those still has its own human gate one layer in
  // (canvas → plan confirm, document → `documentConfirmed`, timeline → `planConfirmed`, all minted
  // only after a real elicitation accept), so the scope is the transport capability, not the approval.
  //
  // Without `timeline:write`, a client could preview a plan but never apply it.
  // `check:mcp-scope-reachable` checks the adapters' required scopes against these grants.
  // Generation submit and export writes have separate spend/irreversible boundaries.
  const scopes = new Set<string>([
    ...PRODUCTION_WRITE_METHODS,
    CANVAS_READ_CAPABILITY.requiredScope,
    CANVAS_WRITE_CAPABILITY.requiredScope,
    DOCUMENT_READ_CAPABILITY.requiredScope,
    DOCUMENT_WRITE_CAPABILITY.requiredScope,
    'timeline:read',
    'timeline:write',
    'layout:read',
    'layout:write',
    'export:read',
    'asset:read',
    'asset:write',
    PRODUCTION_READ_SCOPE,
    // 接模型（App 级能力，`nomi_model_setup` / `nomi_remove_provider`）。同样是「scope 是传输能力，
    // 不是批准」：接一家的人闸在贴 key 页——**没有用户在那一页上粘贴并保存，这条路一步都走不完**，
    // 而工具本身连地址都决定不了（§6.1）；删一家的人闸是宿主按 destructiveHint 弹的那一下，
    // 外加「先读再删」的指纹（`ifUnchanged` 不符就什么都不删）。
    // 不发这两个的后果不是多一道闸，而是把工具从 tools/list 上公开着、却谁都调不动
    //（`timeline:write` 已经栽过这一次）。
    MODEL_ONBOARDING_SETUP_CAPABILITY.requiredScope,
    MODEL_ONBOARDING_REMOVE_CAPABILITY.requiredScope,
  ])
  // 生成面的 scope 无条件发（2026-09-21 删掉 env flag 之后没有「这个面开没开」这个问题了）。
  // `start` 仍然不发：提交是花钱边界，它要的是一张人证，不是一张租约。
  for (const capability of MCP_GENERATION_CAPABILITIES) {
    if (capability === 'start') continue
    scopes.add(scopeForGenerationCapability(capability))
  }
  return Object.freeze([...scopes].sort())
}

function assertOnlyFields(value: Record<string, unknown>, allowed: ReadonlySet<string>, label: string): void {
  const unexpected = Object.keys(value).find((key) => !allowed.has(key))
  if (unexpected) throw new ProjectSessionRequestError(`${label} field is not allowed: ${unexpected}`)
}

function normalizedProjectHint(value: string): string {
  const projectHint = value.trim()
  if (!projectHint || projectHint.length > 200) throw new ProjectSessionRequestError('Project hint is invalid')
  return projectHint
}

export function createProjectSessionAuthority(deps: ProjectSessionAuthorityDeps) {
  const effectiveScope = deriveProjectSessionScopes()

  async function selectionFor(
    source: ProjectSelectionSource,
    projectHint: string | undefined,
    connection: McpConnectionContext,
  ) {
    const resolved = await deps.resolveProjectSelection({ source, connection, projectHint })
    if (projectHint !== undefined && resolved.projectId !== projectHint) {
      throw new ProjectSessionRequestError('Resolved project does not match the authorized project hint')
    }
    return deps.leaseAuthority.issueSelectionHandle({
      ...resolved,
      scopeSet: [...effectiveScope],
    }, connection)
  }

  async function issueProjectSelection(
    source: Exclude<ProjectSelectionSource, 'current_project'>,
    projectHintValue: string,
    connection: McpConnectionContext,
  ) {
    return selectionFor(source, normalizedProjectHint(projectHintValue), connection)
  }

  async function open(
    rawParams: Record<string, unknown>,
    connection: McpConnectionContext,
  ): Promise<ProjectSessionOpenResult> {
    assertOnlyFields(rawParams, new Set(['projectSelectionHandle', 'bootstrap']), 'Project session')
    const selectionToken = typeof rawParams.projectSelectionHandle === 'string'
      ? rawParams.projectSelectionHandle.trim()
      : ''
    const bootstrap = rawParams.bootstrap
    if (selectionToken && bootstrap !== undefined) {
      throw new ProjectSessionRequestError('Choose a selection handle or current-project bootstrap, not both')
    }

    // 模型手上的是短 id（见 projectLease.ts 的 liveSelectionHandles），签名 token 从不出主进程。
    let handleToken = selectionToken ? deps.leaseAuthority.resolveSelectionHandle(selectionToken) : ''
    if (bootstrap !== undefined) {
      if (!bootstrap || typeof bootstrap !== 'object' || Array.isArray(bootstrap)) {
        throw new ProjectSessionRequestError('Current-project bootstrap is invalid')
      }
      const bootstrapRecord = bootstrap as Record<string, unknown>
      assertOnlyFields(bootstrapRecord, new Set(['mode']), 'Project session bootstrap')
      if (bootstrapRecord.mode !== 'current_project') {
        throw new ProjectSessionRequestError('Current-project bootstrap mode is invalid')
      }
      handleToken = (await selectionFor('current_project', undefined, connection)).token
    }
    if (!handleToken) {
      throw new ProjectSessionRequestError('A project selection handle or current-project bootstrap is required')
    }

    // Verify the connection-bound selection before any lease is issued. The
    // lease authority then performs the fresh workspace identity check.
    deps.leaseAuthority.verifySelectionHandle(handleToken, connection)
    const issued = await deps.leaseAuthority.issueLease(handleToken, connection, {
      scopeCeiling: effectiveScope,
    })
    return Object.freeze({
      protocolVersion: 2 as const,
      sessionId: issued.lease.sessionId,
      leaseHandle: issued.token,
      immutableProjectUuid: issued.lease.immutableProjectUuid,
      projectGeneration: issued.lease.projectGeneration,
      projectId: issued.lease.projectId,
      expiresAt: issued.lease.expiresAt,
      audience: issued.lease.audience,
      effectiveScope: Object.freeze([...issued.lease.scopeSet]),
    })
  }

  function verifyLease(token: string, expected: ProjectLeaseExpectation): Promise<ProjectLeaseV2> {
    return deps.leaseAuthority.verifyLease(token, expected)
  }

  async function authorizeGenerationSubmit(token: string, connection: McpConnectionContext) {
    const current = await deps.leaseAuthority.verifyLease(token, { connection, scope: 'generation:gate' })
    return deps.leaseAuthority.upgradeLeaseScope(
      token,
      [...current.scopeSet, 'generation:submit'],
      connection,
    )
  }

  return {
    open,
    issueProjectSelection,
    verifyLease,
    authorizeGenerationSubmit,
    revoke: deps.leaseAuthority.revoke,
  }
}

export type ProjectSessionAuthority = ReturnType<typeof createProjectSessionAuthority>
