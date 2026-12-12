import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// 2026-09-21：测试不许读写用户真实目录。起 stdio server 会经
// `getProductionRunService` → `ensureCapabilitySigningKey` 摸到**用户本人的**
// `~/.nomi/capability-core/keys/*.key`（收据签名密钥）。给它一个本轮独有的空目录。
// **必须 `vi.hoisted`**：这一摸发生在被测模块求值的那一刻，而 ESM 的 import 会被提到
// 普通语句之前——写成顶层赋值实测拦不住（探针照样记到 4 次真实读）。
const capabilityRoot = vi.hoisted(() => {
  const nodeFs = require('node:fs') as typeof import('node:fs')
  const nodeOs = require('node:os') as typeof import('node:os')
  const nodePath = require('node:path') as typeof import('node:path')
  const root = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'nomi-stdio-doc-receipt-cap-'))
  return root
})

beforeEach(() => {
  vi.stubEnv("NOMI_CAPABILITY_DIR", capabilityRoot)
})

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getName: () => 'Nomi',
    getPath: (name: string) => name === 'documents' ? os.tmpdir() : os.tmpdir(),
    getAppPath: () => process.cwd(),
    getLocale: () => 'en',
    dock: { hide: vi.fn() },
  },
  nativeImage: {},
  safeStorage: { setUsePlainTextEncryption: vi.fn() },
  session: { defaultSession: {} },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class {},
}))

vi.mock('./documentSurface', () => ({
  writeProjectDocument: vi.fn(async () => ({ applied: true, revision: 2, contentHash: 'stdio-hash' })),
}))

vi.mock('./canvasReadTransportAdapters', () => ({
  createMcpCanvasReadTransportAdapter: () => ({
    tryExecute: async () => ({ handled: false }),
  }),
}))

import { writeProjectDocument } from './documentSurface'
import { createProjectAgentProposalReceiptService, projectAgentProposalReceiptPath } from './projectAgentProposalReceiptStore'
import type { WorkspaceProjectIdentity } from '../workspace/workspaceProjectIdentity'
import { createDefaultMcpProposalReceiptResolver, createMcpStdioDirectInvoker } from './mcpStdioServer'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

function makeService() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcp-stdio-document-receipt-'))
  roots.push(root)
  fs.mkdirSync(path.join(root, '.nomi'), { recursive: true })
  const binding = {
    projectId: 'project-stdio-document',
    immutableProjectUuid: '33333333-3333-4333-8333-333333333333',
    projectGeneration: 1,
  } as const
  return {
    root,
    binding,
    service: createProjectAgentProposalReceiptService({ projectRoot: root, binding }),
  }
}

const session = {
  connection: { authenticatedClient: 'codex' },
  authority: { verifyLease: vi.fn(async () => ({
    projectId: 'project-stdio-document', immutableProjectUuid: '33333333-3333-4333-8333-333333333333', projectGeneration: 1,
  })) },
} as never
const canvasReadExecutionRuntime = { executor: { execute: vi.fn() } } as never

describe('MCP stdio direct document receipt boundary', () => {
  it('resolves the default headless receipt service only after the project root and identity are real', async () => {
    const { root, service } = makeService()
    const ensureProjectIdentity = vi.fn(async (): Promise<WorkspaceProjectIdentity> => ({
      projectId: service.binding.projectId,
      immutableProjectUuid: service.binding.immutableProjectUuid,
      projectGeneration: service.binding.projectGeneration,
      canonicalRootPath: root,
      canonicalRootDigest: 'canonical-root-digest',
    }))
    const createReceiptService = vi.fn(() => service)
    const resolve = createDefaultMcpProposalReceiptResolver({
      resolveProjectRoot: (projectId) => projectId === 'missing-project' ? null : root,
      ensureProjectIdentity,
      createReceiptService,
    })

    await expect(resolve('missing-project')).resolves.toBeUndefined()
    await expect(resolve('project-stdio-document')).resolves.toBe(service)
    expect(ensureProjectIdentity).toHaveBeenCalledWith(root)
    expect(createReceiptService).toHaveBeenCalledWith({
      projectRoot: root,
      binding: service.binding,
    })
  })

  it('routes a real headless document.write through the same durable prepare/commit helper', async () => {
    const { root, service } = makeService()
    vi.clearAllMocks()
    const proposalReceiptFor = vi.fn(() => service)
    const invokeDirect = createMcpStdioDirectInvoker(
      { proposalReceiptFor },
      canvasReadExecutionRuntime,
    )

    await expect(invokeDirect(
      'document.write',
      { leaseHandle: 'owned', operation: 'append', content: 'headless content' },
      session,
      { documentConfirmed: true },
    )).resolves.toMatchObject({ applied: true })

    expect(writeProjectDocument).toHaveBeenCalledOnce()
    expect(proposalReceiptFor).toHaveBeenCalledWith('project-stdio-document')
    expect(fs.existsSync(projectAgentProposalReceiptPath(root))).toBe(true)
    expect(service.read()).toMatchObject({ revision: 2, lifecycle: 'committed' })
  })

  it('fails closed before dispatch when headless document confirmation is absent', async () => {
    const { service } = makeService()
    vi.clearAllMocks()
    const invokeDirect = createMcpStdioDirectInvoker(
      { proposalReceiptFor: () => service },
      canvasReadExecutionRuntime,
    )

    await expect(invokeDirect('document.write', { leaseHandle: 'owned', projectId: service.binding.projectId }, session, undefined))
      .rejects.toThrow('human_approval_required')
    expect(writeProjectDocument).not.toHaveBeenCalled()
    expect(service.read()).toBeNull()
  })

  it('fails closed when the headless receipt authority is unavailable', async () => {
    vi.clearAllMocks()
    const invokeDirect = createMcpStdioDirectInvoker(
      { proposalReceiptFor: () => undefined },
      canvasReadExecutionRuntime,
    )

    await expect(invokeDirect(
      'document.write',
      { leaseHandle: 'owned', operation: 'append', content: 'must not write' },
      session,
      { documentConfirmed: true },
    )).rejects.toThrow('durable_document_receipt_unavailable')
    expect(writeProjectDocument).not.toHaveBeenCalled()
  })

  it('never resolves a receipt or writes for an unleased project hint', async () => {
    const { service } = makeService()
    const proposalReceiptFor = vi.fn(() => service)
    const invokeDirect = createMcpStdioDirectInvoker({ proposalReceiptFor }, canvasReadExecutionRuntime)
    await expect(invokeDirect('document.write', {
      projectId: service.binding.projectId, operation: 'append', content: 'missing lease',
    }, session, { documentConfirmed: true })).rejects.toMatchObject({ code: 'lease_required' })
    expect(proposalReceiptFor).not.toHaveBeenCalled()
    expect(service.read()).toBeNull()
  })
})
