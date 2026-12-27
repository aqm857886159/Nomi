// 一把项目钥匙只开一个项目：外部助手导素材、起制作、读制作、读资源，四处都走同一处核对。
// 真租约权威 + 真 MCP 协议层 + 真 dispatcher；只有项目仓库和制作服务是假的。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { McpConnectionContext } from './mcpConnectionContext'
import { createProjectLeaseAuthority } from './projectLease'
import { createProjectLeaseStore } from './projectLeaseStore'
import { createProjectSessionAuthority } from './projectSessionAuthority'
import { dispatch, type DispatchContext } from './dispatcher'
import { createMcpProtocol, type McpTransport } from './mcpProtocol'

const imported = vi.hoisted(() => vi.fn(async (input: { projectId: string }) => ({ assetId: 'asset-1', projectId: input.projectId })))

vi.mock('./core', async (importOriginal) => ({
  ...await importOriginal<typeof import('./core')>(),
  importProjectAsset: imported,
  listAllProjects: () => ['project-a', 'project-b'].map((id) => ({ id, name: id, updatedAt: 0 })),
}))

const connection: McpConnectionContext = Object.freeze({
  authenticatedClient: 'codex', principal: 'mcp:codex', sessionId: 'mcp-session:one-project', connectionNonce: 'connection-one-project',
})
const tempDirs: string[] = []
afterEach(() => {
  imported.mockClear()
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

type Reply = { id: number; result?: Record<string, unknown>; error?: unknown }

let clock = Date.now()
const now = () => new Date(clock).toISOString()

async function assistant() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-one-project-'))
  tempDirs.push(dir)
  const identity = (projectId: string) => ({ projectId, immutableProjectUuid: `uuid-${projectId}`, projectGeneration: 1, canonicalRootDigest: `root-${projectId}` })
  const authority = createProjectSessionAuthority({
    leaseAuthority: createProjectLeaseAuthority({
      macKey: 'one-project-authority-key',
      now,
      store: createProjectLeaseStore({ filePath: path.join(dir, 'leases.json'), macKey: 'one-project-store-key', now }),
      verifyProjectIdentity: async (projectId: string) => identity(projectId),
    }),
    resolveProjectSelection: async ({ projectHint }) => ({ ...identity(projectHint as string), manifestDigest: `manifest-${projectHint}` }),
  })
  const runs = {
    createDraft: vi.fn((input: unknown) => ({ runId: 'run-1', input })),
    readProjection: vi.fn(() => ({ runId: 'run-1', gates: [] })),
    readEvents: vi.fn(() => ({ events: [] })),
    readArtifactProjection: vi.fn(() => ({ artifactId: 'artifact-1' })),
    readArtifactContent: vi.fn(() => ({ artifactId: 'artifact-1', body: 'B 项目的正文' })),
  }
  const ctx = { runTask: vi.fn(), makeGateway: vi.fn(), productionRuns: runs, projectSession: { authority, connection } } as unknown as DispatchContext

  const waiting = new Map<number, (reply: Reply) => void>()
  const transport = {
    invoke: (method: string, params: Record<string, unknown>) => dispatch(method, params, ctx),
    isAppOpen: () => true,
    send: (message: unknown) => { const reply = message as Reply; waiting.get(reply.id)?.(reply) },
  } as unknown as McpTransport
  const protocol = createMcpProtocol(transport)
  let nextId = 0
  const request = (method: string, params: Record<string, unknown>) => new Promise<Reply>((resolve) => {
    const id = ++nextId
    waiting.set(id, resolve)
    protocol.handleIncoming({ jsonrpc: '2.0', id, method, params })
  })
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'codex', version: '1' } })
  const tool = async (name: string, args: Record<string, unknown>) => {
    const reply = await request('tools/call', { name, arguments: args })
    return { failed: !!reply.error || reply.result?.isError === true, text: JSON.stringify(reply.error ?? reply.result) }
  }
  // 选项目的句柄和钥匙一样会过期，每次开会话前现取。
  const handle = async (index: number) => {
    const listed = await dispatch('project.list', {}, ctx) as Array<{ projectSelectionHandle: string }> | { projects: Array<{ projectSelectionHandle: string }> }
    return (Array.isArray(listed) ? listed : listed.projects)[index].projectSelectionHandle
  }
  const open = async (index = 0) => {
    const session = await dispatch('nomi_session_open', { projectSelectionHandle: await handle(index) }, ctx) as { leaseHandle: string }
    return session.leaseHandle
  }
  const openThroughMcp = async () => tool('nomi_session_open', { projectSelectionHandle: await handle(0) })
  return { request, tool, open, openThroughMcp, runs, ctx }
}

const start = (projectId: string, leaseHandle?: string) => ({ projectId, ...(leaseHandle ? { leaseHandle } : {}), playbook: 'brand.promo', brief: { goal: '样片' } })
const reads = [
  { target: 'run', runId: 'run-1' },
  { target: 'run_events', runId: 'run-1' },
  { target: 'artifact', runId: 'run-1', artifactId: 'artifact-1' },
  { target: 'artifact_content', runId: 'run-1', artifactId: 'artifact-1' },
]
const resource = (projectId: string) => ({ uri: `nomi://project/${projectId}/run/run-1/artifact/artifact-1` })

describe('one project lease opens one project', () => {
  it('keeps import, run reads and resource reads working in the leased project', async () => {
    const mcp = await assistant()
    await mcp.openThroughMcp()
    const lease = await mcp.open()
    expect(await mcp.tool('nomi_asset_import', { projectId: 'project-a', leaseHandle: lease, path: '/tmp/a.png' })).toMatchObject({ failed: false })
    const started = await mcp.tool('nomi_run_start', start('project-a', lease))
    expect(started, started.text).toMatchObject({ failed: false })
    expect(mcp.runs.createDraft).toHaveBeenCalledTimes(1)
    expect(imported).toHaveBeenCalledTimes(1)
    for (const read of reads) {
      expect(await mcp.tool('nomi_read', { ...read, projectId: 'project-a', leaseHandle: lease }), read.target).toMatchObject({ failed: false })
    }
    const reply = await mcp.request('resources/read', resource('project-a'))
    expect(JSON.stringify(reply.result)).toContain('artifact-1')
  })

  it('refuses the same four surfaces against another project, touching nothing there', async () => {
    const mcp = await assistant()
    await mcp.openThroughMcp()
    const lease = await mcp.open()
    const attempts = [
      await mcp.tool('nomi_asset_import', { projectId: 'project-b', leaseHandle: lease, path: '/tmp/a.png' }),
      ...await Promise.all(reads.map((read) => mcp.tool('nomi_read', { ...read, projectId: 'project-b', leaseHandle: lease }))),
    ]
    for (const attempt of attempts) {
      expect(attempt.failed, attempt.text).toBe(true)
      expect(attempt.text).toContain('project_scope_changed')
    }
    await expect(dispatch('production.start', start('project-b', lease), mcp.ctx)).rejects.toMatchObject({ code: 'project_scope_changed' })
    const reply = await mcp.request('resources/read', resource('project-b'))
    expect(reply.error).toBeTruthy()
    expect(imported).not.toHaveBeenCalled()
    for (const spy of Object.values(mcp.runs)) expect(spy).not.toHaveBeenCalled()
  })

  it('keeps reading the opened project after the key expires, but no longer writes', async () => {
    const mcp = await assistant()
    await mcp.openThroughMcp()
    const lease = await mcp.open()
    clock += 6 * 60_000
    // 另开一把钥匙会清掉过期记录：读进度不能因此断。
    await mcp.open(1)
    for (const read of reads) {
      expect(await mcp.tool('nomi_read', { ...read, projectId: 'project-a', leaseHandle: lease }), read.target).toMatchObject({ failed: false })
      const other = await mcp.tool('nomi_read', { ...read, projectId: 'project-b', leaseHandle: lease })
      expect(other.text).toContain('project_scope_changed')
    }
    expect(JSON.stringify((await mcp.request('resources/read', resource('project-a'))).result)).toContain('artifact-1')
    await expect(dispatch('asset.import', { projectId: 'project-a', leaseHandle: lease, path: '/tmp/a.png' }, mcp.ctx)).rejects.toMatchObject({ code: 'lease_expired' })
    expect(imported).not.toHaveBeenCalled()
  })

  it('asks for a lease when there is none', async () => {
    const mcp = await assistant()
    await expect(dispatch('asset.import', { projectId: 'project-a', path: '/tmp/a.png' }, mcp.ctx)).rejects.toMatchObject({ code: 'lease_required' })
    await expect(dispatch('production.get', { projectId: 'project-a', runId: 'run-1' }, mcp.ctx)).rejects.toMatchObject({ code: 'lease_required' })
    expect(JSON.stringify((await mcp.request('resources/read', resource('project-a'))).error)).toContain('nomi_session_open')
    expect(imported).not.toHaveBeenCalled()
  })
})
