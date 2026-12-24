import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/client'
import { InMemoryTransport, type JSONRPCMessage } from '@modelcontextprotocol/server'
import { describe, expect, it, vi } from 'vitest'

import { createTestMcpHost } from './__tests__/mcpHostTestUtils'
import { MCP_VERIFY_PROBE_NAME } from './mcpHttpEndpoint'
import { CANVAS_READ_MCP_ADAPTER, createMcpCapabilityResolver } from './mcpCapabilityProjection'
import { createMcpProtocol, createNomiMcpServer, validateToolArguments, type McpTransport } from './mcpProtocol'
import { skillResourceUri } from './mcpSkillResources'
import { MCP_TOOL_CATALOG } from './mcpToolCatalog'
import { mcpProfileTools, specsForCapability } from '../shared/agentCapabilities/modelFacingToolRegistry'
import { mcpToolDescription } from '../shared/agentCapabilities/modelFacingTools'
import { EXPORT_READ_CAPABILITY } from '../shared/agentCapabilities/exportCapabilities'
import { CANVAS_WRITE_CAPABILITY } from '../shared/agentCapabilities/canvasWrite'
import { CANVAS_READ_CAPABILITY } from '../shared/agentCapabilities/canvasRead'
import { registerProductionPlaybook } from '../productionRun/productionPlaybooks'
import { broadcastSkillLibraryChanged } from '../skills/skillLibraryBroadcast'
import { deleteUserSkill, importSkillPackageToUserDir } from '../skills/skillPackage'
import { emitMcpToolCatalogChanged } from './mcpToolCatalogChanges'

// SDK 处理每一帧都是异步的：发出一帧后让事件循环转一圈再读回帧。
const settle = async () => { for (let index = 0; index < 5; index += 1) await new Promise<void>((resolve) => setImmediate(resolve)) }

it('projects a successful read and a refused append with their advertised output schemas', async () => {
  const invoke = vi.fn(async (_method: string) => ({ text: 'Draft' }))
  const nomi = createNomiMcpServer(createTestMcpHost({ invoke, isAppOpen: () => true }))
  const project = vi.spyOn(nomi.server, 'projectCallToolResult')
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'output-test', version: '1' })
  try {
    await Promise.all([nomi.connect(serverSide), client.connect(clientSide)])
    const { tools } = await client.listTools()
    async function call(name: string, args: Record<string, unknown>) {
      const schema = tools.find(tool => tool.name === name)?.outputSchema
      expect(schema).toHaveProperty('type', 'object')
      const result = await client.callTool({ name, arguments: { leaseHandle: 'lease', ...args } })
      expect(project).toHaveBeenLastCalledWith(expect.anything(), schema)
      return result
    }
    expect(await call('nomi_document_read', { scope: 'full' })).toMatchObject({ structuredContent: { text: 'Draft' } })
    expect(await call('nomi_document_edit', { where: 'end', content: 'More' })).toMatchObject({
      isError: true, structuredContent: { nomiOutcome: { denied: true, nextAction: 'stop' } },
    })
    // 被拒之前只问过「会写进哪个项目」（确认那句要点名它），没有写。
    expect(invoke.mock.calls.map(([method]) => method)).toEqual(['document.read', 'document.write-target'])
  } finally {
    await Promise.all([nomi.close(), client.close()])
  }
})

describe('MCP list_changed notifications', () => {
  it('keeps the same session silent on validation and disk failures, then notifies on import and delete', async () => {
    const nomi = createNomiMcpServer(createTestMcpHost({ isAppOpen: () => true, invoke: async () => ({}) }))
    const [client, transport] = InMemoryTransport.createLinkedPair()
    const methods: string[] = []
    const initialized = new Promise<JSONRPCMessage>(resolve => {
      client.onmessage = frame => {
        if ('method' in frame) methods.push(frame.method)
        else if (frame.id === 1) resolve(frame)
      }
    })
    const refresh = ['notifications/prompts/list_changed', 'notifications/resources/list_changed']
    const settingsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcp-skills-'))
    const skillsRoot = path.join(settingsDir, 'skills')
    const dirName = 'shot-plan'
    const validPkg = { dirName, files: { 'SKILL.md': '---\nname: shot-plan\ndescription: Shot planning\n---\n# Shot plan' } }
    try {
      vi.stubEnv('NOMI_SETTINGS_DIR', settingsDir)
      await client.start()
      await nomi.connect(transport)
      await client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
        protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' },
      } })
      expect(await initialized).toHaveProperty('result')
      await client.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
      await settle()

      expect(importSkillPackageToUserDir({ dirName, files: {} })).toMatchObject({ ok: false })
      await settle()
      expect(methods).toEqual([])

      fs.writeFileSync(skillsRoot, 'blocked')
      expect(() => importSkillPackageToUserDir(validPkg)).toThrow(expect.objectContaining({ syscall: 'mkdir', path: skillsRoot }))
      await settle()
      expect(methods).toEqual([])

      fs.rmSync(skillsRoot)
      expect(importSkillPackageToUserDir(validPkg)).toMatchObject({ ok: true, dirName })
      expect(fs.readFileSync(path.join(skillsRoot, dirName, 'SKILL.md'), 'utf8')).toBe(validPkg.files['SKILL.md'])
      await settle()
      expect(methods.splice(0).sort()).toEqual(refresh)

      expect(deleteUserSkill(dirName)).toMatchObject({ ok: true, dirName })
      expect(fs.existsSync(path.join(skillsRoot, dirName))).toBe(false)
      await settle()
      expect(methods.sort()).toEqual(refresh)
    } finally {
      try {
        await Promise.all([nomi.close(), client.close()])
      } finally {
        vi.unstubAllEnvs()
        fs.rmSync(settingsDir, { recursive: true, force: true })
      }
    }
  })

  it('coalesces synchronous bursts once per method and unsubscribes both sources on close', async () => {
    const nomi = createNomiMcpServer(createTestMcpHost({ isAppOpen: () => false, invoke: async () => ({}) }))
    const [client, transport] = InMemoryTransport.createLinkedPair()
    const methods: string[] = []
    client.onmessage = frame => { if ('method' in frame) methods.push(frame.method) }
    const burst = () => {
      for (let i = 0; i < 10; i++) {
        broadcastSkillLibraryChanged()
        emitMcpToolCatalogChanged()
      }
    }
    const capabilities = vi.spyOn(nomi.server, 'getClientCapabilities')
    try {
      await client.start()
      await nomi.connect(transport)
      burst()
      await settle()
      expect(methods).toEqual([])
      await client.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
        protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' },
      } })
      await settle()
      burst()
      await settle()
      expect(methods.sort()).toEqual(['notifications/prompts/list_changed', 'notifications/resources/list_changed', 'notifications/tools/list_changed'])
    } finally {
      await nomi.close()
    }
    // A closed transport alone would hide a leaked listener. Neither source may consult this session again.
    capabilities.mockClear()
    burst()
    expect(capabilities).not.toHaveBeenCalled()
  })

  it('publishes every shared MCP guideline through the real tools/list, including the collapsed read tool', async () => {
    const frames: Array<Record<string, unknown>> = []
    const protocol = createMcpProtocol({ send: frame => frames.push(frame as Record<string, unknown>),
      invoke: async () => { throw new Error('tools/list must not execute a domain operation') }, isAppOpen: () => false })
    try {
      protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
      await settle()
      const listed = frames.find(frame => frame.id === 1)?.result as { tools: Array<{ name: string; description: string }> }
      expect(listed.tools.length).toBeGreaterThan(0)
      const sources = mcpProfileTools()
      // canvas.write 对外是手写传输（`nomi_canvas_edit`），不在派生 sources 里；描述仍从三个画布写动词派生。
      expect(sources.some(source => source.contractId === 'canvas.write')).toBe(false)
      expect(listed.tools.find(tool => tool.name === CANVAS_WRITE_CAPABILITY.aliases.mcp)?.description)
        .toContain(mcpToolDescription(CANVAS_WRITE_CAPABILITY, specsForCapability(CANVAS_WRITE_CAPABILITY.id)))
      expect(sources.some(source => source.contractId === 'document.write')).toBe(true)
      expect(sources.some(source => source.contractId === 'asset.read')).toBe(true)
      for (const source of sources) {
        const name = source.name === CANVAS_READ_CAPABILITY.aliases.mcp ? 'nomi_read' : source.name
        const actual = listed.tools.find(tool => tool.name === name)
        expect(actual, `${source.name} is retained directly or in its approved aggregate`).toBeDefined()
        for (const guideline of new Set(source.specs.flatMap(spec => spec.promptGuidelines ?? []))) {
          expect(actual?.description, `${name} retains its shared guideline`).toContain(guideline)
        }
      }
      const read = listed.tools.find(tool => tool.name === 'nomi_read')!
      expect(read.description).toContain('For target=canvas only')
      expect(listed.tools.find(tool => tool.name === EXPORT_READ_CAPABILITY.aliases.mcp)?.description)
        .toBe(mcpToolDescription(EXPORT_READ_CAPABILITY, specsForCapability(EXPORT_READ_CAPABILITY.id)))
    } finally { protocol.dispose() }
  })

  it('projects semantic tool titles in the transport locale', async () => {
    const frames: Array<Record<string, unknown>> = []
    const transport: McpTransport = { send: (frame) => frames.push(frame as Record<string, unknown>), invoke: async () => ({}), isAppOpen: () => false, getLocale: () => 'en' }
    const protocol = createMcpProtocol(transport)
    protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    await settle()
    const listed = frames.find((frame) => frame.id === 1)?.result as { tools: Array<{ name: string; title?: string }> } | undefined
    expect(listed).toBeDefined()
    for (const tool of listed!.tools) expect(tool.title, tool.name).toMatch(/^[A-Za-z]/)
    expect(listed?.tools.find((tool) => tool.name === 'nomi_timeline_edit')?.title).toBe('Preview, apply or undo timeline edits')
    protocol.dispose()
  })

  it('notifies an initialized session when a capability adapter registration changes the catalog', async () => {
    const frames: Array<Record<string, unknown>> = []
    const transport: McpTransport = { send: (frame) => frames.push(frame as Record<string, unknown>), invoke: async () => ({}), isAppOpen: () => false }
    const protocol = createMcpProtocol(transport)
    try {
      protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })
      await settle()
      frames.length = 0
      createMcpCapabilityResolver([CANVAS_READ_MCP_ADAPTER])
      await settle()
      expect(frames).toContainEqual({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
    } finally {
      protocol.dispose()
    }
  })

  it('notifies an initialized session when the playbook registry changes', async () => {
    const frames: Array<Record<string, unknown>> = []
    const transport: McpTransport = { send: (frame) => frames.push(frame as Record<string, unknown>), invoke: async () => ({}), isAppOpen: () => false }
    const protocol = createMcpProtocol(transport)
    try {
      protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })
      await settle()
      frames.length = 0
      registerProductionPlaybook({
        name: 'mcp.l1-test',
        stages: [{ stageId: 'brief', title: 'Brief' }, { stageId: 'direction', title: 'Direction' }],
        briefStageId: 'brief', directionStageId: 'direction',
      })
      await settle()
      expect(frames).toContainEqual({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
    } finally {
      protocol.dispose()
    }
  })
})

describe('MCP session in-flight requests', () => {
  const skill = { name: 'shot', directoryName: 'shot', description: 'shot', packageVersion: '1', contentHash: 'a'.repeat(64) }
  const reads = [
    { method: 'resources/read', params: { uri: skillResourceUri(skill) }, result: { contents: [{ text: 'shot plan' }] } },
    { method: 'prompts/get', params: { name: skill.directoryName }, result: { messages: [{ content: { text: 'shot plan' } }] } },
  ]

  it.each(reads.flatMap(read => ['resolve', 'reject'].map(outcome => ({ ...read, outcome }))))(
    'counts $method until skills.read settles ($outcome)', async ({ method, params, result, outcome }) => {
      let entered!: () => void
      const started = new Promise<void>((resolve) => { entered = resolve })
      let release!: () => void
      const pending = new Promise<void>((resolve) => { release = resolve })
      const nomi = createNomiMcpServer(createTestMcpHost({
        isAppOpen: () => true,
        invoke: async (operation) => {
          if (operation === 'skills.list') return { skills: [skill] }
          if (operation !== 'skills.read') throw new Error(operation)
          entered()
          await pending
          if (outcome === 'reject') throw new Error('skill unavailable')
          return { ...skill, body: 'shot plan' }
        },
      }))
      const [client, transport] = InMemoryTransport.createLinkedPair()
      const reply = new Promise<JSONRPCMessage>((resolve) => {
        client.onmessage = (frame) => { if ('id' in frame && frame.id === 1) resolve(frame) }
      })
      try {
        await client.start()
        await nomi.connect(transport)
        expect(nomi.inFlightCount()).toBe(0)
        await client.send({ jsonrpc: '2.0', id: 1, method, params })
        await Promise.race([started, reply.then(() => { throw new Error('Response before skills.read') })])
        const duringRead = nomi.inFlightCount()
        release()
        const frame = await reply
        if (outcome === 'reject') expect(frame).toHaveProperty('error')
        else expect(frame).toMatchObject({ result })
        expect([duringRead, nomi.inFlightCount()]).toEqual([1, 0])
      } finally {
        release()
        await nomi.close()
      }
    },
  )
})

describe('MCP passive discovery', () => {
  const flush = settle
  function makeTransport(overrides: Partial<McpTransport> = {}) {
    const frames: unknown[] = []
    const invoke = vi.fn(async () => ({ skills: [{ name: 'live-skill', description: 'live' }] }))
    const value: McpTransport = { send: (frame) => frames.push(frame), isAppOpen: () => false, invoke, ...overrides }
    return { frames, invoke, value }
  }

  it.each([
    { client: 'codex', name: 'cursor', expected: [['codex', 'cursor']] },
    { client: 'codex', name: MCP_VERIFY_PROBE_NAME, expected: [] },
    { client: null, name: 'cursor', expected: [] },
  ])('reports a verified handshake only once after initialized ($client, $name)', async ({ client, name, expected }) => {
    const onClientConnected = vi.fn()
    const { invoke, value } = makeTransport({ getAuthenticatedClient: () => client, onClientConnected })
    const protocol = createMcpProtocol(value)
    const initialized = { jsonrpc: '2.0', method: 'notifications/initialized' }
    try {
      protocol.handleIncoming(initialized)
      await flush()
      protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
        protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name, version: '1' },
      } })
      await flush()
      expect(onClientConnected).not.toHaveBeenCalled()
      protocol.handleIncoming(initialized)
      protocol.handleIncoming(initialized)
      await flush()
      expect(onClientConnected.mock.calls).toEqual(expected)
      expect(invoke).not.toHaveBeenCalled()
    } finally { protocol.dispose() }
  })

  it('does not cold-start through invoke when resources/list runs with no live instance', async () => {
    const { frames, invoke, value } = makeTransport()
    const protocol = createMcpProtocol(value)
    protocol.handleIncoming({ jsonrpc: '2.0', id: 91, method: 'resources/list', params: {} })
    await flush()
    expect(invoke).not.toHaveBeenCalled()
    expect((frames[0] as { result?: { resources?: unknown[] } }).result?.resources).toEqual(expect.arrayContaining([expect.objectContaining({ uri: 'ui://nomi/live-draft.html' })]))
    protocol.dispose()
  })

  it('probes a live instance for dynamic skills without using cold-start invoke', async () => {
    const probe = vi.fn(async () => ({ skills: [{ name: 'live-skill', directoryName: 'live-skill', packageVersion: '1.0.0', contentHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', description: 'live', filePaths: ['SKILL.md'] }] }))
    const { frames, invoke, value } = makeTransport({ invokeIfOpen: probe })
    const protocol = createMcpProtocol(value)
    protocol.handleIncoming({ jsonrpc: '2.0', id: 92, method: 'resources/list', params: {} })
    await flush()
    expect(probe).toHaveBeenCalledWith('skills.list', {})
    expect(invoke).not.toHaveBeenCalled()
    expect((frames[0] as { result?: { resources?: Array<{ name?: string }> } }).result?.resources).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'live-skill' })]))
    protocol.dispose()
  })

  it.each(['initialize', 'tools/list', 'resources/list', 'resources/templates/list', 'prompts/list', 'ping'])('keeps %s passive', async (method) => {
    const { frames, invoke, value } = makeTransport()
    const protocol = createMcpProtocol(value)
    protocol.handleIncoming({ jsonrpc: '2.0', id: 93, method, params: method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } : {} })
    await flush()
    expect(invoke).not.toHaveBeenCalled()
    expect(frames).toHaveLength(1)
    protocol.dispose()
  })
})

// tools/call 的参数校验引擎是官方 SDK 的 JSON Schema 校验器（替掉了手写的 mcpArgValidation.ts）。
// 这里钉的是边界语义——缺 / 错类型 / 多余 / 越界都被拒、合法载荷原样放行、坏 schema 失败即关——不钉引擎的措辞。
describe('MCP tools/call 参数边界（SDK 校验器）', () => {
  const schema = {
    type: 'object',
    properties: { name: { type: 'string' }, count: { type: 'integer', minimum: 1, maximum: 3 } },
    required: ['name', 'count'],
    additionalProperties: false,
  }

  it('rejects missing, wrong-typed, unknown and out-of-range values with the shared invalid-input code', () => {
    for (const args of [{ count: 1 }, { name: 3, count: 1 }, { name: 'ok', count: 1, extra: true }, { name: 'ok', count: 4 }, { name: 'ok', count: 1.5 }]) {
      const invalid = validateToolArguments('demo', schema, args)
      expect(invalid, JSON.stringify(args)).not.toBeNull()
      expect((invalid as Error & { code?: string }).code).toBe('capability_input_invalid')
      expect(invalid?.message).toContain('参数不符合 demo 的契约')
    }
  })

  it('names a missing required field', () => {
    expect(validateToolArguments('demo', schema, { count: 1 })?.message).toContain('name')
  })

  it('accepts a valid payload without rewriting it', () => {
    const payload = { name: 'ok', count: 2 }
    expect(validateToolArguments('demo', schema, payload)).toBeNull()
    expect(payload).toEqual({ name: 'ok', count: 2 })
  })

  it('validates recursive local references and typed dictionaries', () => {
    const recursive = { type: 'object', properties: { values: { type: 'object', additionalProperties: { $ref: '#/definitions/json' } } },
      definitions: { json: { anyOf: [{ type: ['string', 'number', 'boolean', 'null'] },
        { type: 'array', items: { $ref: '#/definitions/json' } },
        { type: 'object', additionalProperties: { $ref: '#/definitions/json' } }] } } }
    expect(validateToolArguments('recursive', recursive, { values: { tree: [null, true, 3, { child: ['ok'] }] } })).toBeNull()
    expect(validateToolArguments('dictionary', { type: 'object', additionalProperties: { type: 'integer' } }, { x: 1.5 })).not.toBeNull()
  })

  it('fails closed on schemas whose references cannot be resolved', () => {
    for (const broken of [{ $ref: '#/missing' }, { $ref: 'https://invalid.example/schema' }]) {
      expect(validateToolArguments('invalid-schema', broken, {})).not.toBeNull()
    }
  })

  it('compiles every published tool schema', () => {
    for (const tool of MCP_TOOL_CATALOG) {
      expect(validateToolArguments(tool.name, tool.inputSchema, {})?.message ?? '', tool.name).not.toContain('无效工具 schema')
    }
  })
})

describe('published MCP edit requirements', () => {
  it('keeps concrete edit signatures and a directly callable create example for typed clients', () => {
    const canvas = MCP_TOOL_CATALOG.find(tool => tool.name === 'nomi_canvas_edit')!
    for (const tool of [canvas, MCP_TOOL_CATALOG.find(tool => tool.name === 'nomi_timeline_edit')!]) {
      expect(tool.inputSchema).not.toHaveProperty('$ref')
      expect(tool.inputSchema).toHaveProperty('properties.operation.enum')
    }
    const example = JSON.parse(canvas.description.split('. ')[0]!)
    expect(example).toMatchObject({ operation: 'create_canvas_nodes', summary: expect.any(String) })
    expect(validateToolArguments(canvas.name, canvas.inputSchema, example)).toBeNull()
    expect(() => canvas.build(example)).not.toThrow()
  })

  it.each([
    ['nomi_canvas_edit', { operation: 'tidy_canvas' }],
    ['nomi_canvas_edit', { operation: 'create_canvas_nodes', summary: 'Rain', nodes: [{ kind: 'text', clientId: 'n', title: 'Rain', prompt: 'Rain' }] }],
    ['nomi_timeline_edit', { operation: 'undo', changeId: 'receipt', expectedRevision: 'revision' }],
  ] as const)('keeps unrelated requirements off %s %j', (name, args) => {
    const tool = MCP_TOOL_CATALOG.find(tool => tool.name === name)!
    const input = { leaseHandle: 'lease', ...args }
    expect(validateToolArguments(name, tool.inputSchema, input)).toBeNull()
    expect(() => tool.build(input)).not.toThrow()
    expect(validateToolArguments(name, tool.inputSchema, args)).not.toBeNull()
  })

  it.each([
    ['nomi_canvas_edit', { operation: 'create_canvas_nodes', nodes: [{ kind: 'text', clientId: 'n', title: 'Rain', prompt: 'Rain' }] }, 'summary'],
    ['nomi_timeline_edit', { operation: 'preview' }, 'plan'],
    ['nomi_timeline_edit', { operation: 'apply' }, 'plan'],
    ['nomi_timeline_edit', { operation: 'undo', expectedRevision: 'r' }, 'changeId'],
  ] as const)('publishes and reports the missing %s branch field for %j', async (name, args, field) => {
    const frames: Array<Record<string, unknown>> = []
    const invoke = vi.fn(async () => ({}))
    const protocol = createMcpProtocol({ send: frame => frames.push(frame as Record<string, unknown>), invoke, isAppOpen: () => false, getLocale: () => 'en' })
    try {
      protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
      protocol.handleIncoming({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: { leaseHandle: 'lease', ...args } } })
      await settle()
      const listed = frames.find(frame => frame.id === 1)?.result as { tools: Array<{ name: string; description: string; title: string; inputSchema: { properties: Record<string, { description?: string }> } }> }
      const schema = listed.tools.find(tool => tool.name === name)!.inputSchema
      expect(validateToolArguments(name, schema, { leaseHandle: 'lease', ...args })).not.toBeNull()
      const detail = schema.properties[field]?.description
      const operation = listed.tools.find(tool => tool.name === name)?.description
      expect.soft(operation?.split('. ').find(text => text.startsWith(args.operation + ' requires '))).toContain(field)
      expect.soft(detail).toContain(args.operation)
      expect.soft(detail).toMatch(/required/i)
      const result = frames.find(frame => frame.id === 2)?.result
      expect(result).toMatchObject({ isError: true, structuredContent: { nomiOutcome: {
        errorCode: 'capability_input_invalid', details: { fields: expect.arrayContaining([field]) },
      } } })
      expect(JSON.stringify(result)).not.toMatch(/invalid_type|target=models/)
      expect(invoke).not.toHaveBeenCalled()
    } finally { protocol.dispose() }
  })
})

describe('localized human approval', () => {
  it.each(['en', 'zh-CN'] as const)('uses %s in destructive and canvas form fields without dispatching a declined write', async locale => {
    const frames: Array<{ id?: number | string; method?: string; params?: Record<string, unknown> }> = []
    const invoke = vi.fn(async (_method: string) => ({ projectName: 'Rain' }))
    const protocol = createMcpProtocol({ send: frame => frames.push(frame as typeof frames[number]),
      invoke, isAppOpen: () => true, getLocale: () => locale })
    const calls = [
      ['nomi_canvas_maintenance', { leaseHandle: 'lease', operation: 'delete_canvas_nodes', nodeIds: ['a', 'b'], reason: 'tidy' }, 'Delete 2', '删除这 2'],
      ['nomi_document_edit', { leaseHandle: 'lease', where: 'end', content: 'Draft' }, 'Write this change into the script of project “Rain”?', '把这次修改写进项目《Rain》的剧本？'],
      ['nomi_canvas_edit', {
        leaseHandle: 'lease', operation: 'create_canvas_nodes', summary: 'Rain',
        nodes: [
          { clientId: 'one', kind: 'text', title: 'Rain 1', prompt: 'Rain 1' },
          { clientId: 'two', kind: 'text', title: 'Rain 2', prompt: 'Rain 2' },
        ],
      }, 'Add 2 nodes', '往画布加 2 个节点'],
    ] as const
    try {
      protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: { elicitation: { form: {} } }, clientInfo: { name: 'approval-test', version: '1' } } })
      await settle()
      for (const [index, [name, args, en, zh]] of calls.entries()) {
        frames.length = 0
        protocol.handleIncoming({ jsonrpc: '2.0', id: 2 + index, method: 'tools/call', params: { name, arguments: args } })
        await settle()
        const prompt = frames.find(frame => frame.method === 'elicitation/create')
        expect(prompt?.params?.message, name).toContain(locale === 'en' ? en : zh)
        const schema = prompt?.params?.requestedSchema as { properties: { confirm: { title: string; description: string } } }
        const { title, description } = schema.properties.confirm
        for (const text of [title, description, String(prompt?.params?.message)]) {
          expect(text.length).toBeGreaterThan(0)
          expect(/\p{Script=Han}/u.test(text)).toBe(locale === 'zh-CN')
        }
        protocol.handleIncoming({ jsonrpc: '2.0', id: prompt!.id, result: { action: 'decline' } })
        await settle()
        expect(invoke.mock.calls.map(([method]) => method).filter(method => method !== 'document.write-target')).toEqual([])
      }
    } finally { protocol.dispose() }
  })
})

describe('nomi-acp ask_user gating', () => {
  it('hides and rejects ask_user for non-nomi-acp callers (even if clientInfo spoofs nomi-acp) and when sessionOptions.askUser is absent', async () => {
    const askUser = vi.fn(async () => 'should not be called')
    for (const [authClient, withCallback] of [['codex', true], ['nomi-acp', false]] as const) {
      const nomi = createNomiMcpServer(
        createTestMcpHost({ invoke: async () => ({}), isAppOpen: () => true, getAuthenticatedClient: () => authClient }),
        withCallback ? { askUser } : undefined,
      )
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
      const client = new Client({ name: 'nomi-acp', version: '1' })
      try {
        await Promise.all([nomi.connect(serverSide), client.connect(clientSide)])
        const { tools } = await client.listTools()
        expect(tools.some((t) => t.name === 'ask_user')).toBe(false)
        await expect(client.callTool({ name: 'ask_user', arguments: { questions: [{ question: 'Hi?' }] } })).rejects.toThrow(/未知工具: ask_user/)
        expect(askUser).not.toHaveBeenCalled()
      } finally {
        await Promise.all([nomi.close(), client.close()])
      }
    }
  })

  it('exposes ask_user to HMAC-verified nomi-acp, validates args, and returns the user answer', async () => {
    const askUser = vi.fn(async () => '16:9')
    const nomi = createNomiMcpServer(
      createTestMcpHost({ invoke: async () => ({}), isAppOpen: () => true, getAuthenticatedClient: () => 'nomi-acp' }),
      { askUser },
    )
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'gemini-cli', version: '1' })
    try {
      await Promise.all([nomi.connect(serverSide), client.connect(clientSide)])
      const { tools } = await client.listTools()
      expect(tools.some((t) => t.name === 'ask_user')).toBe(true)

      const invalid = await client.callTool({ name: 'ask_user', arguments: { questions: [] } })
      expect(invalid).toMatchObject({ isError: true })
      expect(askUser).not.toHaveBeenCalled()

      const questions = [{ question: 'Which ratio?', options: [{ label: '16:9' }, { label: '9:16' }] }]
      const reply = await client.callTool({ name: 'ask_user', arguments: { questions } })
      expect(reply).toMatchObject({ content: [{ type: 'text', text: '16:9' }] })
      expect(askUser).toHaveBeenCalledWith(questions, expect.any(AbortSignal))
    } finally {
      await Promise.all([nomi.close(), client.close()])
    }
  })
})
