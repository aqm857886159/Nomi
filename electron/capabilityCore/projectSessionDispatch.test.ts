import { issueGenerationPlanningForTest } from './generationPlanningIssue'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { dispatch } from './dispatcher'
import { isSemanticGenerationRoute } from './generationDispatcher'
import type { McpConnectionContext } from './mcpConnectionContext'
import { MCP_GENERATION_TOOL_CATALOG } from './mcpGenerationToolCatalog'
import { createMcpProtocol, type McpTransport } from './mcpProtocol'
import { MCP_TOOL_RESOLVER } from './mcpToolCatalog'
import { createProjectLeaseAuthority } from './projectLease'
import { createProjectLeaseStore } from './projectLeaseStore'
import { createProjectSessionAuthority } from './projectSessionAuthority'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const connection: McpConnectionContext = Object.freeze({
  authenticatedClient: 'codex',
  principal: 'mcp:codex',
  sessionId: 'mcp-session:dispatch-1',
  connectionNonce: 'connection-dispatch-1',
})

type McpFrame = {
  result?: {
    content?: Array<{ text?: string }>
    isError?: boolean
    structuredContent?: { nomiOutcome?: Record<string, unknown> }
  }
}

async function callMcpTool(
  invoke: McpTransport['invoke'],
  name: string,
  args: Record<string, unknown>,
): Promise<McpFrame> {
  return new Promise((resolve) => {
    const protocol = createMcpProtocol({
      invoke,
      isAppOpen: () => false,
      send: (message) => resolve(message as McpFrame),
    })
    protocol.handleIncoming({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    })
  })
}

// 2026-09-21：`generationEnabled` 这个开关随 env flag 一起消失——生成 scope 无条件发。
function makeProjectSession() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-project-session-dispatch-'))
  tempDirs.push(dir)
  const identity = {
    projectId: 'project-1',
    immutableProjectUuid: 'uuid-1',
    projectGeneration: 1,
    canonicalRootDigest: 'root-digest-1',
    manifestDigest: 'manifest-audit-1',
  }
  const leaseAuthority = createProjectLeaseAuthority({
    macKey: 'dispatch-authority-key',
    store: createProjectLeaseStore({ filePath: path.join(dir, 'leases.json'), macKey: 'dispatch-store-key' }),
    verifyProjectIdentity: async () => ({
      projectId: identity.projectId,
      immutableProjectUuid: identity.immutableProjectUuid,
      projectGeneration: identity.projectGeneration,
      canonicalRootDigest: identity.canonicalRootDigest,
    }),
  })
  return {
    authority: createProjectSessionAuthority({
      leaseAuthority,
      resolveProjectSelection: async () => identity,
    }),
  }
}

describe('generic project-session route', () => {
  it('dispatches nomi_session_open before generation policy while the generation flag is off', async () => {
    const projectSession = makeProjectSession()
    const runTask = vi.fn()

    const opened = await dispatch('nomi_session_open', {
      bootstrap: { mode: 'current_project' },
    }, {
      runTask,
      makeGateway: vi.fn(),
      productionRuns: {},
      projectSession: { authority: projectSession.authority, connection },
    } as never)

    expect(opened).toMatchObject({
      protocolVersion: 2,
      projectId: 'project-1',
      effectiveScope: expect.arrayContaining(['canvas:read', 'canvas:write', 'document:read', 'document:write']),
    })
    expect(runTask).not.toHaveBeenCalled()
    expect(isSemanticGenerationRoute('nomi_session_open')).toBe(false)
  })

  it('owns the tool catalog outside the generation-only catalog and exposes no client nonce or scope input', () => {
    expect(MCP_GENERATION_TOOL_CATALOG.map((tool) => tool.name)).not.toContain('nomi_session_open')
    const sessionTool = MCP_TOOL_RESOLVER.resolve('nomi_session_open')
    expect(sessionTool).toBeDefined()
    expect(sessionTool?.inputSchema).toEqual({
      type: 'object',
      properties: {
        projectSelectionHandle: {
          type: 'string',
          description: 'From nomi_read(projects).\nmaxLength=200.',
        },
        bootstrap: {
          type: 'object',
          properties: { mode: { type: 'string', enum: ['current_project'] } },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    })
  })

  it('uses the cohesive project session for semantic leases and never accepts tool-supplied scope expansion', async () => {
    const projectSession = makeProjectSession()
    const generationContext = vi.fn(async (params: Record<string, unknown>) => params)
    const generationPlanning = vi.fn()
    const opened = await projectSession.authority.open({ bootstrap: { mode: 'current_project' } }, connection)
    const ctx = {
      runTask: vi.fn(),
      makeGateway: vi.fn(),
      productionRuns: {},
      generationContext,
      generationPlanning: issueGenerationPlanningForTest(generationPlanning),
      projectSession: { authority: projectSession.authority, connection },
    }

    await expect(dispatch('nomi_get_generation_context', {
      projectId: 'project-1',
      leaseHandle: opened.leaseHandle,
      scopeSet: ['generation:submit'],
    }, ctx as never)).resolves.toMatchObject({ projectId: 'project-1' })
    expect(generationContext).toHaveBeenCalledTimes(1)

    await expect(dispatch('nomi_start_generation', {
      projectId: 'project-1',
      leaseHandle: opened.leaseHandle,
      scopeSet: ['generation:submit'],
    }, ctx as never)).rejects.toMatchObject({ code: 'project_scope_changed' })
    expect(generationPlanning).not.toHaveBeenCalled()
  })

  it('does not own canvas.read after the verified B4 transport cutover', async () => {
    const makeGateway = vi.fn()
    await expect(dispatch('canvas.read', { projectId: 'project-1' }, {
      runTask: vi.fn(),
      makeGateway,
      productionRuns: {},
      origin: { host: 'codex' },
    } as never)).rejects.toThrow(/未知方法.*canvas\.read/i)
    expect(makeGateway).not.toHaveBeenCalled()
  })

  it('maps an unknown session-open authority failure to one fixed typed whole-wire error', async () => {
    const sentinel = 'secret-open-EACCES-/Users/private/project-leases.json'
    const projectSession = makeProjectSession()
    const authority = {
      ...projectSession.authority,
      open: vi.fn(async () => { throw new Error(sentinel) }),
    }
    const ctx = {
      runTask: vi.fn(),
      makeGateway: vi.fn(),
      productionRuns: {},
      projectSession: { authority, connection },
    }

    const frame = await callMcpTool(
      (method, params) => dispatch(method, params, ctx as never),
      'nomi_session_open',
      { bootstrap: { mode: 'current_project' } },
    )

    expect(frame.result).toMatchObject({
      isError: true,
      structuredContent: {
        nomiOutcome: {
          errorCode: 'project_session_unavailable',
          message: 'Project session is unavailable',
        },
      },
    })
    expect(JSON.stringify(frame)).not.toContain(sentinel)
  })
})

describe('production write authority', () => {
  const runId = 'run-1'
  const artifact = { runId, artifactId: 'storyboard-1', expectedVersion: 1 }
  const writes = [
    ['nomi_run_start', 'production.start', { playbook: 'brand.promo', brief: { goal: 'Draft' } }, 'createDraft'],
    ['nomi_run_control', 'production.control', { action: 'pause', runId }, 'command'],
    ['nomi_run_cancel', 'production.control', { runId }, 'command'],
    ['nomi_run_gate', 'production.decide-gate', { action: 'decide', runId, gateId: 'gate-sample-1', decision: 'approved' }, 'command'],
    ['nomi_run_gate', 'production.storyboard.materialize', { action: 'materialize', ...artifact }, 'materializeStoryboard'],
    ['nomi_artifact_review', 'production.artifact.revise', { action: 'revise', ...artifact, kind: 'storyboard', instruction: 'Shorten' }, 'requestArtifactRevision'],
    ['nomi_artifact_review', 'production.artifact.review', { action: 'approve', ...artifact }, 'reviewArtifact'],
  ] as const

  it.each(writes)('%s → %s requires the matching connected project before any Run access', async (name, method, args, service) => {
    const projectSession = { ...makeProjectSession(), connection }
    const { leaseHandle, projectId } = await projectSession.authority.open({ bootstrap: { mode: 'current_project' } }, connection)
    const productionRuns = {
      createDraft: vi.fn(), command: vi.fn(), materializeStoryboard: vi.fn(), requestArtifactRevision: vi.fn(), reviewArtifact: vi.fn(),
      readFull: vi.fn(() => ({ revision: 1, gates: [{ scope: 'stage', gateId: 'gate-sample-1' }] })),
      readProjection: vi.fn(() => ({ runId })),
    }
    const ctx = { projectSession, productionRuns }
    const tool = MCP_TOOL_RESOLVER.resolve(name)!
    const built = tool.build({ ...args, projectId, leaseHandle }) as Record<string, unknown>
    const { leaseHandle: _lease, ...withoutLease } = built
    await expect(dispatch(method, withoutLease, ctx as never)).rejects.toMatchObject({ code: 'lease_required' })
    expect(tool.inputSchema).toMatchObject({ required: expect.arrayContaining(['leaseHandle']) })
    expect(built.leaseHandle).toBe(leaseHandle)
    await expect(dispatch(method, { ...built, projectId: 'another-project' }, ctx as never)).rejects.toMatchObject({ code: 'project_scope_changed' })
    await expect(dispatch(method, { ...built, leaseHandle: 'invalid' }, ctx as never)).rejects.toMatchObject({ code: 'lease_invalid' })
    expect(productionRuns.readFull).not.toHaveBeenCalled()
    expect(productionRuns[service]).not.toHaveBeenCalled()
    await dispatch(method, built, ctx as never)
    expect(productionRuns[service]).toHaveBeenCalledOnce()
    expect(JSON.stringify(productionRuns[service].mock.calls)).not.toContain(leaseHandle)
  })

  it('forwards only a scoped trust receipt to production control and still blocks nested generation bindings', async () => {
    const projectSession = { ...makeProjectSession(), connection }
    const { leaseHandle, projectId } = await projectSession.authority.open({ bootstrap: { mode: 'current_project' } }, connection)
    const command = vi.fn()
    const productionRuns = { command, readFull: () => ({ revision: 1, gates: [] }), readProjection: () => ({ runId }) }
    const invoke = (args: Record<string, unknown>) => dispatch('production.control', args, { projectSession, productionRuns } as never)
    const payload = { action: 'set_trust', trustLevel: 'budget_only', receiptId: 'r', receiptToken: 'proof' }
    const args = { projectId, runId, leaseHandle, ...payload }
    await expect(invoke({ ...args, extra: { operationId: 'forged' } })).rejects.toMatchObject({ code: 'legacy_path_forbidden' })
    expect(command).not.toHaveBeenCalled()
    await invoke(args)
    expect(command).toHaveBeenCalledWith(projectId, runId, expect.objectContaining({ payload }))
  })

  it('preserves the legacy binding firewall after removing only the verified transport handle', async () => {
    const projectSession = { ...makeProjectSession(), connection }
    const { leaseHandle, projectId } = await projectSession.authority.open({ bootstrap: { mode: 'current_project' } }, connection)
    const createDraft = vi.fn(() => ({ runId, status: 'draft' }))
    const invoke = (params: Record<string, unknown>) => dispatch('production.start', params, { projectSession, productionRuns: { createDraft } } as never)
    const args = { leaseHandle, projectId, playbook: 'brand.promo', brief: { goal: 'Clip' } }
    await expect(invoke({ ...args, brief: { ...args.brief, operationId: 'forged' } })).rejects.toMatchObject({ code: 'legacy_path_forbidden' })
    await expect(invoke({ ...args, unexpected: true })).rejects.toMatchObject({ httpStatus: 400 })
    expect(createDraft).not.toHaveBeenCalled()
    const result = await callMcpTool((_method, params) => invoke(params), 'nomi_run_start', args)
    expect(result.result?.isError).not.toBe(true)
    expect(createDraft).toHaveBeenCalledOnce()
  })
})

it('keeps the newest 32 canvas deletion receipts and consumes a restored receipt once', async () => {
  const projectSession = { ...makeProjectSession(), connection }
  const { projectId, leaseHandle } = await projectSession.authority.open({ bootstrap: { mode: 'current_project' } }, connection)
  const ids = Array.from({ length: 33 }, (_, i) => 'node-' + i)
  let doc = { nodes: ids.map(id => ({ id })), edges: [] }
  const gateway = { readDoc: async () => doc, apply: async (next: typeof doc) => { doc = next } }
  const invoke = (args: Record<string, unknown>) => dispatch('canvas.delete',
    { projectId, leaseHandle, confirmation: true, ...args }, { projectSession, makeGateway: () => gateway } as never)
  const receipts: string[] = []
  for (const id of ids) {
    const result = await invoke({ operation: 'delete_canvas_nodes', nodeIds: [id] }) as { changeId: string }
    receipts.push(result.changeId)
  }
  expect(doc.nodes).toEqual([])
  const undo = (index: number) => invoke({ operation: 'undo_canvas_delete', changeId: receipts[index] })
  await expect(undo(0)).rejects.toMatchObject({ code: 'capability_input_invalid' })
  await expect(undo(1)).resolves.toMatchObject({ restoredNodeIds: [ids[1]] })
  await expect(undo(1)).rejects.toMatchObject({ code: 'capability_input_invalid' })
  await expect(undo(32)).resolves.toMatchObject({ restoredNodeIds: [ids[32]] })
  expect(doc.nodes.map(node => node.id)).toEqual([ids[1], ids[32]])
})
