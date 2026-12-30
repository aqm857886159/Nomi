import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getName: () => 'Nomi',
    getPath: (name: string) => path.join(os.tmpdir(), `nomi-mcp-semantic-matrix-${name}`),
  },
}))

import { PROJECT_ROOT_ENV, getWorkspaceRepositoryDeps } from '../runtimePaths'
import { SETTINGS_ROOT_ENV } from '../settings/settingsRoot'
import { createWorkspaceProject, readWorkspaceProject, saveWorkspaceProject } from '../workspace/workspaceRepository'
import { ensureWorkspaceProjectIdentity } from '../workspace/workspaceProjectIdentity'
import { workspaceProjectFile } from '../workspace/workspacePaths'
import { CAPABILITY_DIR_ENV, ensureToken, signMcpClient } from './security'
import { createMcpConnectionContext } from './mcpConnectionContext'
import { createProductionProjectSessionRuntime } from './projectSessionRuntime'
import { createMcpProtocol, type McpInvokeOptions, type McpTransport } from './mcpProtocol'
import { dispatch } from './dispatcher'
import { startRpcTransport } from './mcpRpcTransportTestUtils'
import { createProjectGateway } from './gateway'
import { MCP_CAPABILITY_RESOLVER } from './mcpCapabilityProjection'
import { parseRichText } from '../shared/document/richTextSchema'
import { readProjectDocument } from './documentSurface'

const PROJECT_ID = 'semantic-matrix-project'
const tempDirs: string[] = []
const previousEnvironment = {
  capability: process.env[CAPABILITY_DIR_ENV],
  projects: process.env[PROJECT_ROOT_ENV],
  settings: process.env[SETTINGS_ROOT_ENV],
}

type Frame = {
  id?: number | string
  method?: string
  result?: {
    isError?: boolean
    content?: Array<{ type?: string; text?: string }>
    structuredContent?: { nomiOutcome?: Record<string, unknown> } & Record<string, unknown>
  }
  error?: { code?: number; message?: string }
}

type Fault = 'timeout' | 'network'

function restoreEnvironment(name: string, value: string | undefined): void {
  if (value === undefined) vi.stubEnv(name, undefined)
  else vi.stubEnv(name, value)
}

function outcomeCode(frame: Frame): unknown {
  return frame.result?.structuredContent?.nomiOutcome?.errorCode
}

async function makeFixture(canvasEdges: unknown[] = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcp-semantic-matrix-'))
  tempDirs.push(root)
  vi.stubEnv(CAPABILITY_DIR_ENV, path.join(root, 'capability'))
  vi.stubEnv(PROJECT_ROOT_ENV, path.join(root, 'projects'))
  vi.stubEnv(SETTINGS_ROOT_ENV, path.join(root, 'settings'))

  const deps = getWorkspaceRepositoryDeps()
  const projectRoot = path.join(deps.defaultProjectsRoot, 'fixture')
  createWorkspaceProject({
    rootPath: projectRoot,
    record: {
      id: PROJECT_ID,
      name: 'MCP semantic matrix fixture',
      payload: {
        generationCanvas: {
          nodes: [
            { id: 'node-a', kind: 'text', title: 'Initial text', prompt: '原始节点' },
            { id: 'node-b', kind: 'image', title: 'Keep me', prompt: '保留节点' },
          ],
          edges: canvasEdges,
          groups: [],
          selectedNodeIds: [],
        },
        workbenchDocuments: [{
          id: 'doc-1',
          version: 1,
          title: '语义操作测试文档',
          contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '初稿' }] }] },
          updatedAt: 1,
        }, {
          id: 'doc-2',
          version: 1,
          title: '空内容文档',
          contentJson: null,
          updatedAt: 1,
        }, {
          id: 'doc-3',
          version: 1,
          title: '非文本节点文档',
          contentJson: { type: 'unknown', content: 'not-an-array' },
          updatedAt: 1,
        }],
        activeDocumentId: 'doc-1',
      },
    },
  }, deps)

  const identity = await ensureWorkspaceProjectIdentity(projectRoot)
  const committedSelection = Object.freeze({
    projectId: identity.projectId,
    immutableProjectUuid: identity.immutableProjectUuid,
    projectGeneration: identity.projectGeneration,
    canonicalRootDigest: identity.canonicalRootDigest,
  })
  ensureToken()
  const connection = createMcpConnectionContext({
    client: 'codex',
    proof: signMcpClient('codex'),
    randomSecret: () => 'S'.repeat(43),
  })
  const runtime = createProductionProjectSessionRuntime({
    getOpenProjectSelection: () => committedSelection,
    isServerAllowlisted: () => false,
  })
  return { deps, connection, runtime, projectRoot }
}

/** 不写文稿的用例直接问派发表。 */
const viaDispatch = (context: unknown): McpTransport['invoke'] => (method, params) => dispatch(method, params, context as never)

function makeClient(
  run: McpTransport['invoke'],
  fault?: Fault,
) {
  const frames: Frame[] = []
  const waiters: Array<(frame: Frame) => void> = []
  const invoke = vi.fn(async (method: string, params: Record<string, unknown>, options?: McpInvokeOptions) => {
    if (method !== 'nomi_session_open' && fault === 'timeout') {
      throw Object.assign(new Error('MCP transport timeout'), { code: 'capability_timeout' })
    }
    if (method !== 'nomi_session_open' && fault === 'network') {
      throw Object.assign(new Error('MCP provider/network boundary failed'), { code: 'capability_execution_failed' })
    }
    return run(method, params, options)
  })
  const send = (frame: unknown) => {
    const message = frame as Frame
    if (message.method === 'elicitation/create') {
      protocol.handleIncoming({
        jsonrpc: '2.0',
        id: message.id,
        result: { action: 'accept', content: { confirm: true } },
      })
      return
    }
    const waiter = waiters.shift()
    if (waiter) waiter(message)
    else frames.push(message)
  }
  const protocol = createMcpProtocol({
    send,
    invoke: invoke as McpTransport['invoke'],
    isAppOpen: () => false,
  })
  async function call(id: number, name: string, args: Record<string, unknown>): Promise<Frame> {
    const response = new Promise<Frame>((resolve) => waiters.push(resolve))
    protocol.handleIncoming({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })
    return response
  }
  async function initialize(): Promise<Frame> {
    const response = new Promise<Frame>((resolve) => waiters.push(resolve))
    protocol.handleIncoming({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: { elicitation: {} },
        clientInfo: { name: 'Codex semantic matrix', version: '1' },
      },
    })
    return response
  }
  return { call, frames, initialize, invoke, protocol }
}

async function openLease(client: ReturnType<typeof makeClient>): Promise<string> {
  const opened = await client.call(2, 'nomi_session_open', { bootstrap: { mode: 'current_project' } })
  if (opened.result?.isError) throw new Error(`session open failed: ${JSON.stringify(opened)}`)
  const text = opened.result?.content?.find((item) => item.type === 'text')?.text
  const payload = JSON.parse(text || '{}') as { leaseHandle?: string }
  expect(payload.leaseHandle).toEqual(expect.any(String))
  return payload.leaseHandle as string
}

describe('MCP semantic operation production-path matrix', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    restoreEnvironment(CAPABILITY_DIR_ENV, previousEnvironment.capability)
    restoreEnvironment(PROJECT_ROOT_ENV, previousEnvironment.projects)
    restoreEnvironment(SETTINGS_ROOT_ENV, previousEnvironment.settings)
    for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
  })

  it('keeps an unreadable task intact when confirmed edits go to disk', async () => {
    const fixture = await makeFixture()
    const record = readWorkspaceProject(PROJECT_ID, fixture.deps)!
    const payload = record.payload as { workbenchDocuments: unknown[] }
    // The editor accepts the same words when the first block is a paragraph.
    const task = (type: string) => ({
      type: 'doc', content: [{ type: 'taskList', content: [{
        type: 'taskItem', attrs: { checked: false }, content: [{ type, content: [{ type: 'text', text: 'EXT. PIER' }] }],
      }] }],
    })
    await saveWorkspaceProject(PROJECT_ID, {
      kind: 'content', baseRevision: record.revision,
      payload: { ...payload, workbenchDocuments: [
        { id: 'doc-1', version: 1, title: 'A', updatedAt: 1, contentJson: task('paragraph') },
        { id: 'doc-2', version: 1, title: 'B', updatedAt: 1, contentJson: task('codeBlock') },
        { id: 'doc-3', version: 1, title: 'C', updatedAt: 1, contentJson: {
          type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '' }] }],
        } },
        { id: 'doc-4', version: 1, title: 'D', updatedAt: 1, contentJson: {
          type: 'doc', content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false } }] }],
        } },
      ] },
    }, fixture.deps)
    const rpc = await startRpcTransport(fixture)
    onTestFinished(rpc.close)
    const client = makeClient(rpc.invoke)
    await client.initialize()
    const leaseHandle = await openLease(client)
    const projectFile = () => fs.readFileSync(workspaceProjectFile(fixture.projectRoot))
    const before = projectFile()
    const target = { leaseHandle, documentId: 'doc-2', content: '船票留在码头。' }
    expect(readProjectDocument(PROJECT_ID, target.documentId)).toEqual({ text: 'EXT. PIER' })
    const refused = await client.call(3, 'nomi_document_edit', { ...target, where: 'end' })
    expect.soft(outcomeCode(refused)).toBe('document_read_only')
    expect.soft(projectFile().equals(before)).toBe(true)
    await expect(rpc.invoke('document.write', { ...target, operation: 'replace' }, { documentConfirmed: true }))
      .rejects.toMatchObject({ code: 'document_read_only' })
    expect(projectFile().equals(before)).toBe(true)
    const normal = await client.call(4, 'nomi_document_edit', { ...target, documentId: 'doc-1', where: 'end' })
    expect(normal.result?.structuredContent).toMatchObject({ applied: true })
    expect(readProjectDocument(PROJECT_ID, 'doc-1').text).toContain(target.content)
    expect(readProjectDocument(PROJECT_ID, 'doc-2').text).toBe('EXT. PIER')
    const empty = await client.call(5, 'nomi_document_edit', { ...target, documentId: 'doc-3', where: 'end' })
    expect(empty.result?.structuredContent).toMatchObject({ applied: true })
    expect(readProjectDocument(PROJECT_ID, 'doc-3').text).toContain(target.content)
    const saved = readWorkspaceProject(PROJECT_ID, fixture.deps)!.payload as { workbenchDocuments: Array<{ id: string; contentJson: unknown }> }
    const cleaned = saved.workbenchDocuments.find(item => item.id === 'doc-3')!.contentJson
    expect.soft(parseRichText(cleaned)).not.toBeNull()
    expect.soft(cleaned).toMatchObject({ type: 'doc', content: [{ type: 'paragraph', content: [] }, { type: 'paragraph' }] })

    const beforeMissing = projectFile()
    const missing = await client.call(6, 'nomi_document_edit', { ...target, documentId: 'doc-4', where: 'end' })
    expect.soft(outcomeCode(missing)).toBe('document_read_only')
    expect(projectFile().equals(beforeMissing)).toBe(true)
  })

  it('proves document read/edit H/B/E/T/N through MCP and persisted repository state', async () => {
    const fixture = await makeFixture()
    const rpc = await startRpcTransport(fixture)
    onTestFinished(rpc.close)
    const client = makeClient(rpc.invoke)
    await client.initialize()
    const leaseHandle = await openLease(client)

    const documentOnDisk = (id: string) => (readWorkspaceProject(PROJECT_ID, fixture.deps)?.payload as { workbenchDocuments: Array<{ id: string; contentJson: unknown }> })
      .workbenchDocuments.find((item) => item.id === id)!

    // H: the MCP call reaches document.write/read and the effect survives a fresh repository read.
    const normal = await client.call(3, 'nomi_document_edit', {
      leaseHandle, projectId: PROJECT_ID, where: 'end', content: '第二稿 😀',
    })
    expect(normal.result?.isError).not.toBe(true)
    expect(normal.result?.structuredContent).toEqual(expect.objectContaining({ applied: true, revision: expect.any(Number) }))
    const read = await client.call(4, 'nomi_document_read', { leaseHandle, projectId: PROJECT_ID, scope: 'full' })
    expect(read.result?.structuredContent).toEqual({ text: '初稿\n第二稿 😀' })
    const persisted = readWorkspaceProject(PROJECT_ID, fixture.deps)
    expect(JSON.stringify(persisted?.payload)).toContain('第二稿 😀')

    // B: empty content, a max-ish Unicode payload, and a repeated edit are explicit edits at the schema boundary.
    const empty = await client.call(5, 'nomi_document_edit', { leaseHandle, where: 'end', content: '' })
    expect(empty.result?.isError).toBe(true)
    expect(client.invoke).toHaveBeenCalledTimes(4) // session open + edit target + edit + read; the invalid call never invokes dispatch
    const unicode = '重复😀'.repeat(2_048)
    const large = await client.call(6, 'nomi_document_edit', { leaseHandle, where: 'end', content: unicode })
    expect(large.result?.isError).not.toBe(true)
    const repeated = await client.call(7, 'nomi_document_edit', { leaseHandle, where: 'end', content: '重复编辑' })
    expect(repeated.result?.isError).not.toBe(true)
    const repeatedAgain = await client.call(8, 'nomi_document_edit', { leaseHandle, where: 'end', content: '重复编辑' })
    expect(repeatedAgain.result?.isError).not.toBe(true)
    const afterRepeated = await client.call(9, 'nomi_document_read', { leaseHandle, scope: 'full' })
    expect(afterRepeated.result?.structuredContent?.text).toContain('重复编辑\n重复编辑')
    const explicitDocument = await client.call(23, 'nomi_document_read', { leaseHandle, documentId: 'doc-2', scope: 'selection' })
    expect(explicitDocument.result?.structuredContent).toEqual({ text: '' })
    const nonTextDocument = await client.call(24, 'nomi_document_read', { leaseHandle, documentId: 'doc-3', scope: 'full' })
    expect(nonTextDocument.result?.structuredContent).toEqual({ text: '' })
    const emptyAppend = await client.call(29, 'nomi_document_edit', {
      leaseHandle, documentId: 'doc-2', where: 'end', content: '空文档追加',
    })
    expect(emptyAppend.result?.isError).not.toBe(true)
    const unreadable = await client.call(30, 'nomi_document_edit', {
      leaseHandle, documentId: 'doc-3', where: 'end', content: '接在读不懂的后面',
    })
    // 读不懂的正文不许被外部盖掉：拒绝，原样留着。
    expect(outcomeCode(unreadable)).toBe('surface_port_unavailable')
    expect(documentOnDisk('doc-3').contentJson).toEqual({ type: 'unknown', content: 'not-an-array' })
    const wrongDocument = await client.call(32, 'nomi_document_edit', {
      leaseHandle, documentId: 'missing-document', where: 'end', content: '不该写进别的文稿',
    })
    expect(outcomeCode(wrongDocument)).toBe('document_not_found')
    expect(JSON.stringify(readWorkspaceProject(PROJECT_ID, fixture.deps)?.payload)).not.toContain('不该写进别的文稿')
    const missingNamed = await client.call(25, 'nomi_document_read', { leaseHandle, documentId: 'missing-document', scope: 'full' })
    expect(outcomeCode(missingNamed)).toBe('document_not_found')
    expect(JSON.stringify(missingNamed.result)).not.toMatch(/初稿|空文档追加/)
    expect(readProjectDocument(PROJECT_ID, undefined)).toEqual({ text: '空文档追加' })
    expect(readProjectDocument(PROJECT_ID, 'doc-1').text).toBe(afterRepeated.result?.structuredContent?.text)
    const currentRecord = readWorkspaceProject(PROJECT_ID, fixture.deps)!
    await saveWorkspaceProject(PROJECT_ID, {
      kind: 'content', baseRevision: currentRecord.revision,
      payload: { ...(currentRecord.payload as Record<string, unknown>), activeDocumentId: 42 },
    }, fixture.deps)
    const noActiveId = await client.call(31, 'nomi_document_read', { leaseHandle, scope: 'full' })
    expect(noActiveId.result?.structuredContent).toEqual(afterRepeated.result?.structuredContent)
    // The disk transport has no editor selection. Even a confirmed edit must leave the project intact.
    const beforeSelection = readWorkspaceProject(PROJECT_ID, fixture.deps)
    const selection = await client.call(26, 'nomi_document_edit', {
      leaseHandle, documentId: 'doc-1', where: 'selection', content: '第一行\n\n第三行',
    })
    expect(selection.result?.isError).toBe(true)
    expect(outcomeCode(selection)).toBe('document_position_unavailable')
    expect(readWorkspaceProject(PROJECT_ID, fixture.deps)).toEqual(beforeSelection)

    const multiline = await rpc.invoke('document.write', {
      leaseHandle, documentId: 'doc-1', operation: 'replace', content: '第一行\n第二行',
    }, { documentConfirmed: true })
    expect(multiline).toMatchObject({ applied: true })
    expect(readProjectDocument(PROJECT_ID, 'doc-1')).toEqual({ text: '第一行\n第二行' })
    // 没在窗口里打开就没有光标：如实说做不了，盘上一个字节不动，并说得出能改成什么。
    const projectFile = () => fs.readFileSync(workspaceProjectFile(fixture.projectRoot))
    const beforeInsert = projectFile()
    const inserted = await client.call(28, 'nomi_document_edit', {
      leaseHandle, documentId: 'doc-1', where: 'cursor', content: '写在光标处',
    })
    expect(outcomeCode(inserted)).toBe('document_position_unavailable')
    expect(inserted.result?.content?.map((item) => item.text).join('\n')).toContain('where="end"')
    expect(projectFile().equals(beforeInsert)).toBe(true)
    // 照它说的改成加在文末，就成。
    const atEnd = await client.call(34, 'nomi_document_edit', {
      leaseHandle, documentId: 'doc-1', where: 'end', content: '写在光标处',
    })
    expect(atEnd.result?.structuredContent).toMatchObject({ applied: true })
    expect(readProjectDocument(PROJECT_ID, 'doc-1')).toEqual({ text: '第一行\n第二行\n写在光标处' })

    // E: the published document contract has no expectedRevision field; reject stale-revision attempts instead of pretending to support them.
    const stale = await client.call(10, 'nomi_document_edit', {
      leaseHandle, where: 'selection', content: 'stale', expectedRevision: 1,
    })
    expect(stale.result?.isError).toBe(true)
    expect(outcomeCode(stale)).toBe('capability_input_invalid')

    // T/N: only the MCP invoke boundary is faulted; no internal reducer or final state is injected.
    for (const [id, fault, expected] of [[11, 'timeout', 'capability_timeout'], [12, 'network', 'capability_execution_failed']] as const) {
      const faulty = makeClient(rpc.invoke, fault)
      await faulty.initialize()
      const faultyLease = await openLease(faulty)
      const failed = await faulty.call(id, 'nomi_document_edit', { leaseHandle: faultyLease, where: 'end', content: 'should not persist' })
      expect(failed.result?.isError).toBe(true)
      expect(outcomeCode(failed)).toBe(expected)
      faulty.protocol.dispose()
    }
    await saveWorkspaceProject(PROJECT_ID, {
      kind: 'content', baseRevision: readWorkspaceProject(PROJECT_ID, fixture.deps)!.revision,
      payload: { workbenchDocuments: [], activeDocumentId: 'doc-1' },
    }, fixture.deps)
    const missingDocument = await client.call(27, 'nomi_document_read', { leaseHandle, scope: 'full' })
    expect(missingDocument.result?.isError).toBe(true)
    expect(outcomeCode(missingDocument)).toBe('document_not_found')
    await saveWorkspaceProject(PROJECT_ID, {
      kind: 'content', baseRevision: readWorkspaceProject(PROJECT_ID, fixture.deps)!.revision,
      payload: { activeDocumentId: 'doc-1' },
    }, fixture.deps)
    const missingDocumentNoArray = await client.call(33, 'nomi_document_read', { leaseHandle, scope: 'full' })
    expect(missingDocumentNoArray.result?.isError).toBe(true)
    expect(outcomeCode(missingDocumentNoArray)).toBe('document_not_found')
    expect(() => readProjectDocument('missing-project', undefined)).toThrow(/project not found/i)
    client.protocol.dispose()
  })

  // 2026-10-10 复审（PR #1147）：MCP 删除后撤销是「放回」，旧项目里的老非法边（图片 -> 文本）必须原样回来，
  // 不能被「外部新增边」的连线总闸静默丢掉。
  it('undo_canvas_delete puts a legacy illegal edge back (restore semantics, not external-new)', async () => {
    const fixture = await makeFixture([{ id: 'legacy-edge', source: 'node-b', target: 'node-a', mode: 'reference', order: 0 }])
    const client = makeClient(viaDispatch({
      runTask: vi.fn(),
      makeGateway: (projectId: string) => createProjectGateway(projectId),
      productionRuns: {},
      origin: { host: 'codex' as const },
      projectSession: { authority: fixture.runtime.authority, connection: fixture.connection },
    }))
    await client.initialize()
    const leaseHandle = await openLease(client)
    const deleted = await client.call(13, 'nomi_canvas_maintenance', { leaseHandle, projectId: PROJECT_ID, operation: 'delete_canvas_nodes', nodeIds: ['node-a'] })
    const receipt = deleted.result?.structuredContent as { changeId?: string }
    expect(JSON.stringify(readWorkspaceProject(PROJECT_ID, fixture.deps)?.payload)).not.toContain('legacy-edge')
    const undone = await client.call(14, 'nomi_canvas_maintenance', { leaseHandle, projectId: PROJECT_ID, operation: 'undo_canvas_delete', changeId: receipt.changeId })
    expect(undone.result?.isError).not.toBe(true)
    expect(JSON.stringify(readWorkspaceProject(PROJECT_ID, fixture.deps)?.payload)).toContain('legacy-edge')
    client.protocol.dispose()
  })

  it('proves destructive canvas maintenance H/B/E/T/N with human confirmation, undo, and disk evidence', async () => {
    const fixture = await makeFixture()
    const baseContext = {
      runTask: vi.fn(),
      makeGateway: (projectId: string) => createProjectGateway(projectId),
      productionRuns: {},
      origin: { host: 'codex' as const },
      projectSession: { authority: fixture.runtime.authority, connection: fixture.connection },
    }
    const client = makeClient(viaDispatch(baseContext))
    await client.initialize()
    const leaseHandle = await openLease(client)

    // H: MCP elicitation confirms the exact destructive operation, then the real disk gateway deletes and restores it.
    const deleted = await client.call(13, 'nomi_canvas_maintenance', {
      leaseHandle, projectId: PROJECT_ID, operation: 'delete_canvas_nodes', nodeIds: ['node-a'], reason: '清理旧节点 😀',
    })
    expect(deleted.result?.isError).not.toBe(true)
    const deleteReceipt = deleted.result?.structuredContent as { changeId?: string; deletedNodeIds?: string[] }
    expect(deleteReceipt.changeId).toMatch(/^canvas:v1:/)
    expect(deleteReceipt).not.toHaveProperty("undoToken")
    expect(deleteReceipt.deletedNodeIds).toEqual(['node-a'])
    expect(JSON.stringify(readWorkspaceProject(PROJECT_ID, fixture.deps)?.payload)).not.toContain('node-a')
    const undone = await client.call(14, 'nomi_canvas_maintenance', {
      leaseHandle, projectId: PROJECT_ID, operation: 'undo_canvas_delete', changeId: deleteReceipt.changeId,
    })
    expect(undone.result?.isError).not.toBe(true)
    expect((undone.result?.structuredContent as { restoredNodeIds?: string[] }).restoredNodeIds).toEqual(['node-a'])
    expect(JSON.stringify(readWorkspaceProject(PROJECT_ID, fixture.deps)?.payload)).toContain('node-a')

    // B/E: empty and duplicate node ids fail before dispatch; an invalid undo token fails in the real dispatcher.
    const empty = await client.call(15, 'nomi_canvas_maintenance', { leaseHandle, operation: 'delete_canvas_nodes', nodeIds: [] })
    expect(empty.result?.isError).toBe(true)
    const duplicate = await client.call(16, 'nomi_canvas_maintenance', { leaseHandle, operation: 'delete_canvas_nodes', nodeIds: ['node-b', 'node-b'] })
    expect(duplicate.result?.isError).toBe(true)
    expect(client.invoke).toHaveBeenCalledTimes(3) // session open + delete + undo; B cases never invoke dispatch
    const invalidUndo = await client.call(17, 'nomi_canvas_maintenance', { leaseHandle, operation: 'undo_canvas_delete', changeId: 'undo-stale' })
    expect(invalidUndo.result?.isError).toBe(true)
    expect(outcomeCode(invalidUndo)).toBe('capability_input_invalid')

    // The delete contract has no revision field. Keep stale-revision evidence explicit at the MCP boundary.
    const stale = await client.call(18, 'nomi_canvas_maintenance', {
      leaseHandle, operation: 'delete_canvas_nodes', nodeIds: ['node-b'], expectedRevision: 1,
    })
    expect(stale.result?.isError).toBe(true)
    expect(outcomeCode(stale)).toBe('capability_input_invalid')

    // T/N: boundary faults are typed and prove no delete occurred when transport/provider access fails.
    for (const [id, fault, expected] of [[19, 'timeout', 'capability_timeout'], [20, 'network', 'capability_execution_failed']] as const) {
      const faulty = makeClient(viaDispatch(baseContext), fault)
      await faulty.initialize()
      const faultyLease = await openLease(faulty)
      const failed = await faulty.call(id, 'nomi_canvas_maintenance', { leaseHandle: faultyLease, operation: 'delete_canvas_nodes', nodeIds: ['node-b'] })
      expect(failed.result?.isError).toBe(true)
      expect(outcomeCode(failed)).toBe(expected)
      expect(JSON.stringify(readWorkspaceProject(PROJECT_ID, fixture.deps)?.payload)).toContain('node-b')
      faulty.protocol.dispose()
    }
    client.protocol.dispose()
  })

  it('records renderer-only semantic operations as blocked gaps, never as headless success', async () => {
    expect(MCP_CAPABILITY_RESOLVER.resolve('nomi_timeline_read')).toBeUndefined()
    expect(MCP_CAPABILITY_RESOLVER.resolve('nomi_timeline_edit')).toBeDefined()
    expect(MCP_CAPABILITY_RESOLVER.resolve('nomi_media_query')).toBeDefined()
    expect(MCP_CAPABILITY_RESOLVER.resolve('nomi_export_job')).toBeDefined()

    const fixture = await makeFixture()
    const context = {
      runTask: vi.fn(),
      makeGateway: (projectId: string) => createProjectGateway(projectId),
      productionRuns: {},
      origin: { host: 'codex' as const },
      projectSession: { authority: fixture.runtime.authority, connection: fixture.connection },
    }
    const client = makeClient(viaDispatch(context))
    await client.initialize()
    const leaseHandle = await openLease(client)
    const blockedCalls = [
      ['nomi_read', { target: 'timeline', leaseHandle, projectId: PROJECT_ID }],
      ['nomi_timeline_edit', {
        leaseHandle,
        projectId: PROJECT_ID,
        operation: 'preview',
        plan: {
          planId: 'blocked-plan',
          baseRevision: '0',
          summary: 'blocked preview',
          operations: [{ kind: 'remove', clipId: 'clip-not-present' }],
        },
      }],
      // 对外 MCP nomi_media_query 保持无 verb 判别字段的既有兼容契约：无 assetId 走 search_media，有 assetId 走 inspect_media。
      ['nomi_media_query', { leaseHandle, projectId: PROJECT_ID, query: '', limit: 1 }],
      ['nomi_export_job', { leaseHandle, projectId: PROJECT_ID, operation: 'status', jobId: 'job-not-started' }],
    ] as const
    for (const [index, [name, args]] of blockedCalls.entries()) {
      const blocked = await client.call(21 + index, name, args)
      expect(blocked.result?.isError).toBe(true)
      expect(blocked.result?.content?.[0]?.text).toMatch(/未知方法|unknown/i)
    }
    client.protocol.dispose()
  })

  it('keeps nomi_media_query wire-compatible without verb/operation while rejecting mixed search+assetId args', () => {
    const tool = MCP_CAPABILITY_RESOLVER.resolve('nomi_media_query')!
    expect(tool.inputSchema.required).toEqual(['leaseHandle'])
    expect(tool.inputSchema.properties).not.toHaveProperty('verb')
    expect(tool.build({ leaseHandle: 'lease-1', query: 'rain', limit: 10 }))
      .toEqual({ leaseHandle: 'lease-1', operation: 'search_media', query: 'rain', limit: 10 })
    expect(tool.build({ leaseHandle: 'lease-1', assetId: 'asset-1' }))
      .toEqual({ leaseHandle: 'lease-1', operation: 'inspect_media', assetId: 'asset-1' })
    expect(tool.build({ leaseHandle: 'lease-1', assetId: 'asset-1', startFrame: 0, endFrame: 120 }))
      .toEqual({ leaseHandle: 'lease-1', operation: 'inspect_source_range', assetId: 'asset-1', startFrame: 0, endFrame: 120 })
    expect(() => tool.build({ leaseHandle: 'lease-1', query: 'rain', assetId: 'asset-1' })).toThrow()
    expect(() => tool.build({ leaseHandle: 'lease-1', startFrame: 0, endFrame: 120 })).toThrow()
  })
})
