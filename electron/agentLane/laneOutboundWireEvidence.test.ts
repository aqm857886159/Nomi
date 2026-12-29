import { isDeepStrictEqual } from 'node:util'
import { createInitialSystemMessage, createModels, normalizeContext, toToolDeclaration, validateToolArguments,
  type JsonObject, type Tool } from '@earendil-works/pi-ai'
import { makeStrictJsonSchema } from '@earendil-works/pi-ai/api/constrained-sampling'
import { compile } from '@earendil-works/pi-schema'
import baseline from '../../scripts/model-schema-baseline.json'
import { saidAbout } from '../../scripts/check-model-schema'
import { LaneDomainFailure } from '../shared/agentLane/laneToolContract'
import { mcpProfileTools } from '../shared/agentCapabilities/modelFacingToolRegistry'
import { beforeAll, expect, it, vi } from 'vitest'
import { createMcpProtocol } from '../capabilityCore/mcpProtocol'
import { MCP_TOOL_RESOLVER } from '../capabilityCore/mcpToolCatalog'
import { toPublishedJsonSchema, type JsonSchemaObject } from '../shared/agentCapabilities/modelVisibleJsonSchema'
import { createNomiProvider, type NomiModelConfig } from './laneModelProvider.mts'
import { createLaneStreamFn } from './laneProviderGuard.mts'
import { bindLaneTool, type OpenLaneOptions } from './laneRuntimePort'
import { createLaneModelRead } from './laneModelRead.mts'
import { createLaneTools } from './laneTools.mts'
import { LANE_MODEL_TOOL_CATALOG, LANE_DEFERRED_TOOL_CATALOG, LANE_NATIVE_TOOL_CATALOG,
  LANE_DEFERRED_TOOL_GROUPS } from './laneToolCatalog'
import { loadPiCodingToolFactories, LANE_WINDOWS_CODING_TOOL_NAMES } from './laneCodingTools.mts'
import { laneRequestToolDefinition } from './laneToolGroups.mts'

const domain = [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG]
const catalog = [...domain, ...LANE_NATIVE_TOOL_CATALOG]
const published = new Map(catalog.map(spec => [spec.name, toPublishedJsonSchema(spec.schema)]))
const read = createLaneModelRead(() => [], () => undefined)
const forbidden = async (): Promise<never> => { throw new Error('Discovery must not execute tools') }

async function declarations() {
  const tools = createLaneTools(domain.map(spec => bindLaneTool(spec, forbidden)))
  const coding = Object.values(await loadPiCodingToolFactories()).map(factory => factory(process.cwd()))
  const request = laneRequestToolDefinition([{ name: 'coding' }, ...LANE_DEFERRED_TOOL_GROUPS,
    ...LANE_NATIVE_TOOL_CATALOG.map(spec => ({ name: spec.internalGroup! }))])
  return [...tools, ...coding, read, request].map(toToolDeclaration)
}

const protocols = [
  { kind: 'openai-compatible', path: '/v1/chat/completions', flag: 'supportsStrictMode' },
  { kind: 'openai-responses', path: '/v1/responses', flag: 'supportsStrictMode' },
  { kind: 'anthropic', path: '/v1/messages', flag: 'supportsStrictTools' },
  { kind: 'google-generative-ai', path: '/v1/models/probe:streamGenerateContent', flag: 'supportsStrictMode' },
] as const
type WireTool = { name: string, strict?: boolean, parameters: JsonSchemaObject }
type Body = {
  tools: (WireTool & { function: WireTool, input_schema: JsonSchemaObject,
    functionDeclarations: (WireTool & { parametersJsonSchema: JsonSchemaObject })[] })[]
  toolConfig?: { functionCallingConfig: { mode: string } }
}

function decode(protocol: number, body: Body): WireTool[] {
  switch (protocol) {
    case 1: return body.tools.map(t => t.function)
    case 2: return body.tools
    case 3: return body.tools.map(t => ({ ...t, parameters: t.input_schema }))
    case 4: return body.tools.flatMap(group => group.functionDeclarations.map(t => ({ ...t, parameters: t.parametersJsonSchema })))
    default: throw new Error('Unexpected protocol')
  }
}

async function capture(protocol: number, enabled: boolean, tools: Tool[]) {
  const { kind, path, flag } = protocols[protocol - 1]
  const config: NomiModelConfig = {
    kind, providerId: 'fixture', modelId: 'probe', baseURL: 'https://wire.invalid/v1',
    authType: 'api-key', apiKey: 'fixture', compat: enabled || protocol === 1 ? { [flag]: enabled } : {},
  }
  const requests: Request[] = []
  const { model, provider, credentials } = await createNomiProvider(config, async (input, init) => {
    requests.push(new Request(input, init))
    return new Response('{"error":{"message":"Captured"}}', { status: 400, headers: { 'content-type': 'application/json' } })
  })
  const models = createModels({ credentials })
  models.setProvider(provider)
  const streamFn = createLaneStreamFn(models, {} as OpenLaneOptions)
  const stream = await streamFn(model, normalizeContext({ messages: [
    createInitialSystemMessage('Test', tools)!, { role: 'user', content: 'test', timestamp: 1 },
  ] }), { maxRetries: 0 })
  const result = await stream.result()
  expect(requests, result.errorMessage).toHaveLength(1)
  const [request] = requests
  expect(request.method).toBe('POST')
  expect(new URL(request.url).origin).toBe('https://wire.invalid')
  expect(request.headers.get('content-type')).toContain('application/json')
  expect(new URL(request.url).pathname).toBe(path)
  const body = await request.json() as Body
  expect(body.toolConfig?.functionCallingConfig.mode).toBe(protocol === 4 && enabled ? 'VALIDATED' : undefined)
  return decode(protocol, body)
}

const preferred = [
  'look_at_canvas', 'read_script', 'write_script', 'make_artifact', 'write_node_text', 'start_model_setup',
  'ask_user', 'check_job', 'search_library', 'undo', 'export_video', 'cancel_job', 'save_skill', 'tidy_canvas', 'set_aspect_ratio', 'replace_clip_audio', 'take_apart_video',
  'read', 'edit', 'write', 'bash', 'powershell',
]
const optional: Record<string, JsonObject> = {
  look_at_canvas: { nodeIds: null },
  read_script: { scope: null },
  write_node_text: { mode: null },
  start_model_setup: { provider: null },
  ask_user: { questions: [{ question: 'x', options: null, multiSelect: null, note: null }] },
  check_job: { untilDone: null },
  search_library: { kind: null, language: null, model: null },
  undo: { changeId: null },
  tidy_canvas: { categoryId: null },
  export_video: { outputName: null, resolution: null, quality: null },
}

let tools: Tool[]
beforeAll(async () => { tools = await declarations() })

it('accounts for both profiles, native factories, shared verb identities and the group selector', () => {
  const mcp = MCP_TOOL_RESOLVER.list().map(tool => tool.name)
  expect([LANE_MODEL_TOOL_CATALOG.length, LANE_DEFERRED_TOOL_CATALOG.length, LANE_NATIVE_TOOL_CATALOG.length, mcp.length])
    .toEqual([9, 35, 1, 26])
  expect(new Set([...published.keys(), ...mcp]).size).toBe(71)
  expect(new Set([...tools.map(t => t.name), ...mcp]).size).toBe(80)
  expect(tools.filter(t => !published.has(t.name)).map(t => t.name))
    .toEqual([...LANE_WINDOWS_CODING_TOOL_NAMES, 'nomi_request_tools'])
  expect(tools.filter(t => t.constrainedSampling).map(t => t.name)).toEqual(preferred)
  for (const tool of tools.filter(t => published.has(t.name))) {
    expect(tool.constrainedSampling, tool.name).toEqual(preferred.includes(tool.name)
      ? { type: 'json_schema', strict: 'prefer' } : tool.name === read.name ? undefined : false)
  }
  expect(mcp).toEqual([
    'nomi_session_open',
    'nomi_read',
    'nomi_canvas_edit',
    'nomi_asset_import',
    'nomi_operation_plan',
    'nomi_operation_preview',
    'nomi_operation_gate',
    'nomi_operation_execute',
    'nomi_operation_control',
    'nomi_operation_cancel',
    'nomi_run_start',
    'nomi_run_control',
    'nomi_run_cancel',
    'nomi_artifact_review',
    'nomi_run_gate',
    'nomi_project_create',
    'nomi_canvas_maintenance',
    'nomi_document_read',
    'nomi_document_edit',
    'nomi_timeline_edit',
    'nomi_export_job',
    'nomi_media_query',
    'nomi_transcript_read',
    'nomi_model_setup',
    'nomi_try_model',
    'nomi_remove_provider'
  ])
  const shared = mcpProfileTools().flatMap(t => t.specs.filter(s => published.has(s.name)).map(s => s.name))
  expect(shared.sort()).toEqual(['find_transcript', 'inspect_media', 'look_at_canvas', 'preview_timeline',
    'read_script', 'read_timeline', 'read_transcript', 'search_media', 'write_script'])
  expect(new Set(inputs.map(([name]) => name))).toEqual(new Set(published.keys()))
  expect(inputs.filter(row => row[3] === 'normal').map(row => row[0])).toEqual(Object.keys(optional))
  expect(new Set(inputs.map(([name, id]) => name + '/' + id)).size).toBe(131)
  for (const name of published.keys()) {
    const samples = inputs.filter(row => row[0] === name)
    expect(new Set(samples.map(row => row[4] === 'ok')), name).toEqual(new Set([true, false]))
  }
})

// Independently allow only required keys and null alternatives at originally optional fields.
function strictProjection(source: JsonSchemaObject): JsonSchemaObject {
  if (source.type === 'array') return { ...source, items: strictProjection(source.items as JsonSchemaObject) }
  if (source.type !== 'object') return source
  const required = new Set(source.required as string[] | undefined)
  const properties = Object.fromEntries(Object.entries(source.properties as Record<string, JsonSchemaObject>).map(([key, child]) => {
    const schema = strictProjection(child)
    return [key, required.has(key) ? schema : { anyOf: [schema, { type: 'null' }] }]
  }))
  return { ...source, properties, required: Object.keys(properties) }
}

function checkPaddedNulls(row: WireTool, tool: Tool, minimal: JsonObject, padded: JsonObject) {
  const { name } = tool
  expect(wireAccepts(row, minimal), name).toBe(false)
  expect(wireAccepts(row, padded), name).toBe(true)
  expect(compile(row.parameters).check(padded), name).toBe(true)
  const local = validateToolArguments(tool, { type: 'toolCall', id: 'nulls', name, arguments: padded })
  expect(local, name).toStrictEqual(minimal)
  expect(catalog.find(t => t.name === name)!.schema.safeParse(local).success, name).toBe(true)
}

function checkSchemas(rows: WireTool[], protocol: number, enabled: boolean) {
  expect(rows.map(t => t.name).sort()).toEqual(tools.map(t => t.name).sort())
  for (const name of published.keys()) {
    const schema = rows.find(row => row.name === name)!.parameters
    if (name !== 'stage_scene' && name !== 'stage_cast') {
      expect(JSON.stringify(schema), name).not.toMatch(/"\$(?:defs|ref)":/)
      continue
    }
    expect(schema.type, name).toBe('object')
    expect(schema, name).not.toHaveProperty('$ref')
    expect(schema.$defs, name).toStrictEqual(published.get(name)!.$defs)
    const refs = JSON.stringify(schema).match(/"\$ref":"#\/\$defs\/d\d+"/g) ?? []
    expect(refs.length, name).toBeGreaterThan(1)
    for (const key of Object.keys(schema.$defs as object)) {
      expect(refs.filter(ref => ref.endsWith('/' + key + '"')).length, name).toBeGreaterThan(1)
    }
  }
  const changed: string[] = []
  for (const tool of tools) {
    const { name } = tool
    const row = rows.find(t => t.name === name)!
    const strict = enabled && preferred.includes(name)
    const flag = strict && protocol !== 4 ? true : enabled && protocol <= 2 ? false : undefined
    expect(row.strict, name).toBe(flag)
    const original = published.get(name) ?? tool.parameters
    expect(tool.parameters, name).toStrictEqual(original)
    const expected = strict ? makeStrictJsonSchema(original) : { ...original }
    if (protocol === 3 && !('required' in expected)) Object.assign(expected, { required: [] })
    expect(row.parameters, name).toStrictEqual(expected)
    if (!published.has(name)) continue
    if (strict && optional[name]) {
      const minimal = inputs.find(([n, , , w]) => n === name && w === 'normal')![2]
      checkPaddedNulls(row, tool, minimal, { ...minimal, ...optional[name] })
      if (name === 'ask_user') {
        const options = [{ label: 'A' }, { label: 'B' }]
        checkPaddedNulls(row, tool, { questions: [{ question: 'x', options }] }, {
          questions: [{ question: 'x', multiSelect: null, note: null,
            options: options.map(option => ({ ...option, id: null, description: null, recommended: null })) }],
        })
      }
    }
    if (!isDeepStrictEqual(row.parameters, original)) changed.push(name)
    // Independently pin the permitted edits, including every nested constraint in the old branch.
    const source = published.get(name)!
    const normal = protocol === 3 ? { ...source, required: source.required ?? [] } : source
    expect(row.parameters, name).toStrictEqual(strict ? strictProjection(source) : normal)
  }
  for (const value of ['', ' \n']) {
    expect(wireAccepts(rows.find(t => t.name === 'move_clips')!, { moves: [{ clipId: value, startFrame: 0 }] })).toBe(false)
    expect(wireAccepts(rows.find(t => t.name === 'update_texts')!, { items: [{ clipId: 'c', text: value }] })).toBe(false)
  }
  // Protocol 3 fills absent top-level required arrays. Pin the exact affected
  // tools so one accidental change cannot cancel out another in a count.
  const filled = protocol === 3 ? [
    'look_at_canvas', 'read_script', 'read_timeline', 'start_model_setup',
    'preview_timeline', 'search_media', 'read_transcript', 'generate', 'undo', 'tidy_canvas', 'list_models', 'arrange_shots',
  ] : []
  const expected = new Set([...filled, ...(enabled ? Object.keys(optional) : [])])
  expect(changed.sort()).toEqual([...expected].sort())

  const generate = rows.find(row => row.name === 'generate')!
  const card = { shotIds: ['node-1'] }
  const area = { shotIds: ['node-1'], change: '杯子换成红的' }
  expect(wireAccepts(generate, card)).toBe(true)
  expect(wireAccepts(generate, area)).toBe(true)
  expect(wireAccepts(generate, { shotIds: [' '] })).toBe(false)
  const spec = catalog.find(t => t.name === 'generate')!
  expect(declarationVerdict(spec, card, true)).toBe('ok')
  expect(declarationVerdict(spec, area, true)).toBe('ok')
  expect(declarationVerdict(spec, { shotIds: ['node-1', 'node-2'], change: '杯子换成红的' }, true)).toBe('custom:')
  expect(declarationVerdict(spec, { operationId: 'op-1', ...area }, true)).toBe('custom:')
  expect(declarationVerdict(spec, { change: '杯子换成红的' }, true)).toBe('custom:')
  expect(declarationVerdict(spec, {}, true)).toBe('custom:')
  expect(declarationVerdict(spec, { shotIds: [] }, true)).toBe('custom:')
}

function wireAccepts(tool: WireTool, args: JsonObject): boolean {
  try {
    validateToolArguments({ ...tool, description: '' }, { type: 'toolCall', name: tool.name, id: 'probe', arguments: args })
    return true
  } catch (error) {
    if (!(error instanceof Error && error.message.startsWith('Validation failed for tool'))) throw error
    return false
  }
}

function declarationVerdict(spec: typeof catalog[number], args: JsonObject, prepare: boolean) {
  let value: unknown = structuredClone(args)
  if (prepare && spec.prepareArguments) {
    try { value = spec.prepareArguments(value) }
    catch (error) {
      if (!(error instanceof LaneDomainFailure)) throw error
      return error.failure.code
    }
  }
  const parsed = spec.schema.safeParse(value)
  if (parsed.success) return 'ok'
  const issue = parsed.error.issues[0]
  return issue.code + ':' + issue.path.join('.')
}

function checkCorpus(rows: WireTool[], enabled: boolean) {
  let rawGap = 0, preparedGap = 0, reverse = 0
  const gaps: Record<string, number> = {}
  const coercions: string[] = []
  const validators = new Map(rows.filter(row => published.has(row.name)).map(row => [row.name, compile(row.parameters)]))
  for (const [name, id, args, wire, raw, reason, prepared = raw] of inputs) {
    const spec = catalog.find(t => t.name === name)!
    const row = rows.find(t => t.name === name)!
    // Strict sampling checks the original JSON. validateToolArguments also coerces values.
    const accepted = validators.get(name)!.check(args)
    const parsed = wireAccepts(row, args)
    if (parsed !== accepted) {
      expect(parsed, name).toBe(true)
      coercions.push(name + '/' + id)
    }
    const zod = declarationVerdict(spec, args, false)
    const canonical = declarationVerdict(spec, args, true)
    expect([accepted, zod, canonical], [name, id, reason].join('/')).toEqual([
      wire === 'both' || wire === (enabled ? 'strict' : 'normal'), raw, prepared,
    ])
    if (accepted && zod !== 'ok') rawGap++
    if (accepted && canonical !== 'ok') {
      preparedGap++
      gaps[name] = (gaps[name] ?? 0) + 1
    }
    if (!accepted && canonical === 'ok') reverse++
  }
  // Optional scope:null is dropped on normal schemas. In strict mode pi can coerce "" to
  // the null branch of outputName or changeId, but the actual pattern must still reject that string.
  expect(coercions).toEqual(enabled ? ['undo/blank', 'export_video/blank'] : ['read_script/null'])
  expect([inputs.length, rawGap, preparedGap, reverse]).toEqual(enabled ? [131, 18, 18, 12] : [131, 17, 17, 2])
  expect(gaps).toEqual({
    ...(enabled ? { read_script: 1 } : {}), read_timeline: 2, preview_timeline: 2,
    stage_scene: 2, stage_cast: 1, stage_camera: 1, inspect_media: 2,
    read_transcript: 1, move_clips: 1, set_clip_properties: 1, swap_clip_media: 1, update_texts: 1, delete_from_canvas: 1, arrange_shots: 1,
  })
}

for (const protocol of [1, 2, 3, 4]) for (const enabled of [false, true]) {
  it(`Protocol-${protocol} enabled=${enabled} captures one POST and replays all inputs`, async () => {
    const unexpected = vi.fn(forbidden)
    vi.stubGlobal('fetch', unexpected)
    try {
      const rows = await capture(protocol, enabled, tools)
      expect(unexpected).not.toHaveBeenCalled()
      checkSchemas(rows, protocol, enabled)
      checkCorpus(rows, enabled)
    } finally {
      vi.unstubAllGlobals()
    }
  })
}

it('distinguishes wire acceptance from validation after local coercion and native lookup', async () => {
  let gap = 0
  for (const [name, id, args, wire, raw, , prepared = raw] of inputs) {
    if (wire === 'neither') continue
    const spec = catalog.find(t => t.name === name)!
    const tool = tools.find(t => t.name === name)!
    const call = { type: 'toolCall' as const, name, id, arguments: args }
    if (name === read.name) {
      const input = validateToolArguments(tool, call)
      const result = await read.execute(id, input)
      expect(result.details).toEqual({ models: [] })
      continue
    }
    let accepted = false
    try {
      const value = spec.prepareArguments ? spec.prepareArguments(structuredClone(args)) : args
      const local = validateToolArguments(tool, { ...call, arguments: value as JsonObject })
      accepted = spec.schema.safeParse(local).success
    } catch (error) {
      if (!(error instanceof LaneDomainFailure)) throw error
      expect(error.failure.code).toBe(prepared)
    }
    expect(accepted, name + '/' + id).toBe(prepared === 'ok' || (name === 'read_script' && id === 'null'))
    if (!accepted) gap++
  }
  expect(gap).toBe(17)
})

it('keeps the native lookup error for a blank model even when the wire rejects it', async () => {
  expect(wireAccepts(read, { model: '' })).toBe(false)
  const direct = await read.execute('blank', { model: '' })
  expect(direct.details).toMatchObject({ errorCode: 'unknown_model_identity' })
})

it('captures tools/list and reconciles every frozen finding by identity', async () => {
  let send!: (value: unknown) => void
  const response = new Promise<unknown>(resolve => { send = resolve })
  const protocol = createMcpProtocol({ send, invoke: forbidden, isAppOpen: () => false })
  try {
    protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    type Listed = { name: string, inputSchema: JsonSchemaObject, description: string }
    const reply = JSON.parse(JSON.stringify(await response)) as { result: { tools: Listed[] } }
    expect(reply).toMatchObject({ jsonrpc: '2.0', id: 1 })
    const listed = reply.result.tools
    const fields = ({ name, inputSchema, description }: Listed) => ({ name, inputSchema, description })
    expect(listed.map(fields)).toStrictEqual(MCP_TOOL_RESOLVER.list().map(fields))
    expect(listed.find(row => row.name === 'nomi_operation_gate')!.inputSchema.required)
      .toEqual(['leaseHandle', 'operationId', 'phase'])
    const identities = (rows: Listed[]) => rows.map(t => 'mcp/' + t.name).sort()
    const thin = identities(listed.filter(t => saidAbout({ description: t.description, schema: t.inputSchema }) < 120))
    const missing = identities(listed.filter(t => Object.keys(t.inputSchema.properties as object).length >= 10
      && !/\{[\s\S]*"[\w-]+"\s*:/.test(t.description)))
    const frozenThin = 'thin-description' in baseline
      ? (baseline as { 'thin-description'?: string[] })['thin-description'] ?? []
      : []
    expect([thin, missing]).toEqual([frozenThin, []])
    expect([thin.length, missing.length, new Set([...thin, ...missing]).size]).toEqual([0, 0, 0])
  } finally {
    await protocol.cancelAllInFlight('done')
  }
})

// Raw JSON is sent independently to the captured schema and the declaration. The final
// column overrides the raw verdict only when preparation repairs or rejects the input.
type Sample = [tool: string, id: string, args: JsonObject, wire: 'both' | 'normal' | 'strict' | 'neither',
  raw: string, reason: string, prepared?: string]
const inputs: Sample[] = [
  ['look_at_canvas', 'empty', {}, 'normal', 'ok', '不点名就是整张画布'],
  ['look_at_canvas', 'named', {"nodeIds":["n"]}, 'both', 'ok', '点名要整句'],
  ['look_at_canvas', 'extra', {"scope":"full"}, 'neither', 'unrecognized_keys:', '预处理忽略多余字段', 'ok'],
  ['read_script', 'default', {}, 'normal', 'ok', '省略 scope'],
  ['read_script', 'selection', {"scope":"selection"}, 'both', 'ok', '合法范围'],
  ['read_script', 'bad', {"scope":"page"}, 'neither', 'invalid_enum_value:scope', '范围枚举外'],
  ['read_script', 'null', {"scope":null}, 'strict', 'invalid_type:scope', '空值与缺省不同'],
  ['read_timeline', 'range', {"startFrame":1,"endFrame":2}, 'both', 'ok', '成对递增'],
  ['read_timeline', 'half', {"startFrame":1}, 'both', 'custom:endFrame', '缺右端'],
  ['read_timeline', 'back', {"startFrame":2,"endFrame":1}, 'both', 'custom:endFrame', '范围倒置'],
  ['write_script', 'end', {"where":"end","content":"x"}, 'both', 'ok', '正文非空'],
  ['write_script', 'blank', {"where":"end","content":""}, 'neither', 'too_small:content', '正文至少一字'],
  ['write_script', 'alias', {"where":"end","body":"x"}, 'neither', 'invalid_type:content', '预处理接受别名 body', 'ok'],
  ['link_canvas_nodes', 'link', {"links":[{"fromId":"a","toId":"b"}]}, 'both', 'ok', '单条连边'],
  ['link_canvas_nodes', 'empty', {"links":[]}, 'neither', 'too_small:links', '至少一条边'],
  ['link_canvas_nodes', 'missing', {}, 'neither', 'invalid_type:links', '缺连边列表'],
  ['link_canvas_nodes', 'tidy', {"tidy":true}, 'neither', 'invalid_type:links', '不接受重排参数'],
  ['make_artifact', 'text', {"fileType":"text","title":"t","content":"x"}, 'both', 'ok', '内容与标题齐全'],
  ['make_artifact', 'blank', {"fileType":"text","title":" ","content":"x"}, 'neither', 'too_small:title', '标题去空白后为空'],
  ['write_node_text', 'default', {"nodeId":"n","text":"x"}, 'normal', 'ok', '省略 mode'],
  ['write_node_text', 'append', {"nodeId":"n","text":"x","mode":"append"}, 'both', 'ok', '追加正文'],
  ['write_node_text', 'blank', {"nodeId":"n","text":"","mode":"append"}, 'neither', 'too_small:text', '正文为空'],
  ['stage_scene', 'create', {"scene":{"environment":"day","template":"room","tags":["x"]},"actors":[{"id":"a","kind":"person","desc":"x","placement":{"relation":"at","ref":"s1-room-floor"}}],"shots":[{"id":"s","window":[0,2],"transitionIn":"cut","subject":"a","size":"中景","angle":"over_shoulder:a","height":"eye","move":{"kind":"static"}}]}, 'both', 'ok', '新建完整场景'],
  ['stage_scene', 'reference', {"scene":{"environment":"day","template":"room","tags":["x"]},"actors":[{"id":"a","kind":"person","desc":"x","placement":{"relation":"at","ref":"s1-room-floor"}}],"shots":[{"id":"s","window":[0,2],"transitionIn":"cut","subject":"missing","size":"中景","angle":"over_shoulder:a","height":"eye","move":{"kind":"static"}}]}, 'both', 'custom:shots.s.subject', '计划引用未声明角色', 'capability_input_invalid'],
  ['stage_scene', 'window', {"scene":{"environment":"day","template":"room","tags":["x"]},"actors":[{"id":"a","kind":"person","desc":"x","placement":{"relation":"at","ref":"s1-room-floor"}}],"shots":[{"id":"s","window":[2,1],"transitionIn":"cut","subject":"a","size":"中景","angle":"over_shoulder:a","height":"eye","move":{"kind":"static"}}]}, 'both', 'custom:shots.0.window', '窗口倒置', 'capability_input_invalid'],
  ['stage_scene', 'extra-node', {"directorNodeId":"n","scene":{"environment":"day","template":"room","tags":["x"]},"actors":[{"id":"a","kind":"person","desc":"x","placement":{"relation":"at","ref":"s1-room-floor"}}],"shots":[{"id":"s","window":[0,2],"transitionIn":"cut","subject":"a","size":"中景","angle":"front","height":"eye","move":{"kind":"static"}}]}, 'neither', 'unrecognized_keys:', '新建不接受已有节点编号'],
  ['stage_cast', 'actor', {"directorNodeId":"n","baseRevision":"r","actors":[{"id":"p","kind":"person","desc":"passerby","placement":{"relation":"left_of","ref":"a"}}]}, 'both', 'ok', '增改角色具备目标与版本'],
  ['stage_cast', 'empty', {"directorNodeId":"n","baseRevision":"r"}, 'both', 'custom:actors', '至少提供一组变更'],
  ['stage_cast', 'missing-rev', {"directorNodeId":"n","actors":[{"id":"p","remove":true}]}, 'neither', 'invalid_type:baseRevision', '修改缺版本'],
  ['stage_camera', 'partial-move', {"directorNodeId":"n","baseRevision":"r","shots":[{"id":"s","move":{"speed":"slow"}}]}, 'both', 'ok', '局部合并运镜字段'],
  ['stage_camera', 'empty-shots', {"directorNodeId":"n","baseRevision":"r","shots":[]}, 'neither', 'too_small:shots', '至少一镜'],
  ['stage_camera', 'inverted-window', {"directorNodeId":"n","baseRevision":"r","shots":[{"id":"s","window":[3,1]}]}, 'both', 'custom:shots.0.window', '窗口倒置'],
  ['start_model_setup', 'default', {}, 'normal', 'ok', '省略 provider'],
  ['start_model_setup', 'named', {"provider":"p"}, 'both', 'ok', '名称非空'],
  ['start_model_setup', 'blank', {"provider":" "}, 'neither', 'too_small:provider', '名称去空白后为空'],
  ['take_apart_video', 'film', {"nodeId":"n"}, 'both', 'ok', '点名一条片子'],
  ['take_apart_video', 'blank', {"nodeId":" "}, 'neither', 'too_small:nodeId', '名称去空白后为空'],
  ['ask_user', 'ask', {"questions":[{"question":"x"}]}, 'normal', 'ok', '问题非空'],
  ['ask_user', 'option', {"questions":[{"question":"x","options":[{"label":" "}]}]}, 'neither', 'too_small:questions.0.options.0.label', '选项去空白后为空'],
  ['ask_user', 'empty', {"questions":[]}, 'neither', 'too_small:questions', '至少一个问题'],
  ['preview_timeline', 'range', {"startFrame":0,"endFrame":1}, 'both', 'ok', '有效区间'],
  ['preview_timeline', 'negative', {"startFrame":-1,"endFrame":1}, 'neither', 'too_small:startFrame', '帧号非负'],
  ['preview_timeline', 'half', {"startFrame":1}, 'both', 'custom:endFrame', '缺右端'],
  ['preview_timeline', 'reverse', {"startFrame":2,"endFrame":1}, 'both', 'custom:endFrame', '范围倒置'],
  ['search_media', 'query', {"query":"x"}, 'both', 'ok', '搜索'],
  ['search_media', 'asset', {"assetId":"a"}, 'neither', 'unrecognized_keys:', '搜索不接受素材号'],
  ['search_media', 'limit', {"limit":101}, 'neither', 'too_big:limit', '超上限'],
  ['inspect_media', 'asset', {"assetId":"a"}, 'both', 'ok', '单素材元数据'],
  ['inspect_media', 'frames', {"assetId":"a","startFrame":0,"endFrame":1}, 'both', 'ok', '有效素材区间'],
  ['inspect_media', 'missing', {"startFrame":0,"endFrame":1}, 'neither', 'invalid_type:assetId', '缺素材号'],
  ['inspect_media', 'half', {"assetId":"a","startFrame":1}, 'both', 'custom:endFrame', '帧缺右端'],
  ['inspect_media', 'reverse', {"assetId":"a","startFrame":2,"endFrame":1}, 'both', 'custom:endFrame', '帧区间倒置'],
  ['inspect_media', 'query', {"assetId":"a","query":"x"}, 'neither', 'unrecognized_keys:', '检查不接受搜索词'],
  ['check_job', 'job', {"domain":"generation","jobId":"a"}, 'normal', 'ok', '任务号非空、省略 untilDone'],
  ['check_job', 'wait', {"domain":"generation","jobId":"a","untilDone":true}, 'both', 'ok', '等到出完'],
  ['check_job', 'blank', {"domain":"generation","jobId":""}, 'neither', 'too_small:jobId', '任务号为空'],
  ['search_library', 'query', {"query":"x"}, 'normal', 'ok', '仅给关键词'],
  ['search_library', 'full', {"query":"x","kind":"video","language":"en","model":"m"}, 'both', 'ok', '过滤条件齐全'],
  ['search_library', 'blank', {"query":"","kind":"video","language":"en","model":"m"}, 'neither', 'too_small:query', '关键词为空'],
  ['read_transcript', 'from', {"fromFrame":1}, 'both', 'ok', '允许单端'],
  ['read_transcript', 'equal', {"fromFrame":1,"toFrame":1}, 'both', 'custom:toFrame', '双端须递增'],
  ['find_transcript', 'query', {"query":"x"}, 'both', 'ok', '关键词非空'],
  ['find_transcript', 'blank', {"query":" "}, 'neither', 'too_small:query', '关键词去空白后为空'],
  ['add_shots', 'create', {media:'image',shots:[{prompt:'x'}]}, 'both', 'ok', '新建带提示词'],
  ['add_shots', 'append', {operationId:'o',media:'video',shots:[{prompt:'x',title:'t'}]}, 'both', 'ok', '追加新镜'],
  ['update_shots', 'revise', {operationId:'o',items:[{shotId:'s',prompt:'y'}]}, 'both', 'ok', '按编号修订'],
  ['add_shots', 'prompt', {media:'image',shots:[{}]}, 'neither', 'invalid_type:shots.0.prompt', '新建缺提示词'],
  ['update_shots', 'unique', {items:[{shotId:'s',prompt:'y'}]}, 'both', 'ok', '唯一镜头可省计划号'],
  ['update_shots', 'empty', {operationId:'o',items:[{shotId:'s'}]}, 'both', 'ok', '修订无改动'],
  ['update_shots', 'mixed', {operationId:'o',items:[{shotId:'s',prompt:'y'},{prompt:'x'}]}, 'neither', 'invalid_type:items.1.shotId', '修订追加混写'],
  ['update_shots', 'duplicate', {operationId:'o',items:[{shotId:'s',prompt:'y'},{shotId:'s',prompt:'z'}]}, 'both', 'ok', '重复修订按次序合并'],
  ['update_shots', 'new', {operationId:'o',items:[{shotId:'s',prompt:'y'}],newPlan:true}, 'neither', 'unrecognized_keys:', '更新不接受新建'],
  ['update_shots', 'title', {operationId:'o',items:[{shotId:'s',prompt:'y',title:'t'}]}, 'both', 'ok', '修订可改标题'],
  ['update_shots', 'role', {operationId:'o',items:[{shotId:'s',prompt:'y',role:'shot'}]}, 'neither', 'unrecognized_keys:items.0', '修订禁改角色'],
  ['add_shots', 'ratio', {media:'image',aspectRatio:'1:1',shots:[{prompt:'x'}]}, 'both', 'ok', '比例在整批设置'],
  ['add_shots', 'duration', {media:'video',shots:[{prompt:'x',durationSec:2}],options:[{name:'duration',value:'1'}]}, 'both', 'ok', '时长冲突在翻译时拦'],
  ['add_shots', 'same', {media:'video',shots:[{prompt:'x',durationSec:2}],options:[{name:'duration',value:'2'}]}, 'both', 'ok', '时长一致'],
  ['add_anchors', 'prop', {anchors:[{kind:'prop',title:'t',prompt:'x'}]}, 'both', 'ok', '新建道具卡'],
  ['add_anchors', 'style', {anchors:[{kind:'style',title:'t',prompt:'x'}]}, 'neither', 'invalid_enum_value:anchors.0.kind', '没有风格卡：风格写进每一镜'],
  ['add_anchors', 'no-title', {anchors:[{kind:'prop',prompt:'x'}]}, 'neither', 'invalid_type:anchors.0.title', '卡片缺名字'],
  ['generate', 'plan', {"operationId":"o"}, 'both', 'ok', '计划号非空'],
  ['generate', 'shot', {"operationId":"o","shotIds":[""]}, 'neither', 'too_small:shotIds.0', '镜号为空'],
  ['add_clips', 'end', {"clips":[{"sourceId":"s"}]}, 'both', 'ok', '只写来源'],
  ['add_clips', 'empty', {"clips":[]}, 'neither', 'too_small:clips', '至少一段'],
  ['insert_clips', 'before', {"beforeClipId":"c","clips":[{"sourceId":"s"}]}, 'both', 'ok', '写了插在谁前面'],
  ['insert_clips', 'where', {"clips":[{"sourceId":"s"}]}, 'neither', 'invalid_type:beforeClipId', '没写插在谁前面'],
  ['move_clips', 'frame', {"moves":[{"clipId":"c","startFrame":0}]}, 'both', 'ok', '声音和文字写起点'],
  ['move_clips', 'order', {"moves":[{"clipId":"c","beforeClipId":"end"}]}, 'both', 'ok', '画面写在谁前面'],
  ['move_clips', 'neither', {"moves":[{"clipId":"c"}]}, 'both', 'custom:moves.0', '两种位置都没写'],
  ['move_clips', 'extra', {"moves":[{"clipId":"c","startFrame":1,"atFrame":1}]}, 'neither', 'unrecognized_keys:moves.0', '混入切分字段'],
  ['remove_clips', 'ripple', {"clipIds":["c","t"],"ripple":true}, 'both', 'ok', '画面和文字一起删并合拢'],
  ['remove_clips', 'one', {"clipId":"c"}, 'neither', 'invalid_type:clipIds', '只收一组编号'],
  ['split_clips', 'one', {"splits":[{"clipId":"c","atFrame":1}]}, 'both', 'ok', '写了切在哪'],
  ['split_clips', 'where', {"splits":[{"clipId":"c"}]}, 'neither', 'invalid_type:splits.0.atFrame', '没写切在哪'],
  ['set_clip_properties', 'mixed', {"items":[{"clipId":"c","durationFrames":90,"ripple":true,"gainDb":-6,"fit":"cover"}]}, 'both', 'ok', '长度、声音、取景一起写'],
  ['set_clip_properties', 'nothing', {"items":[{"clipId":"c","ripple":true}]}, 'both', 'custom:items.0', '一样都没改'],
  ['swap_clip_media', 'source', {"clipId":"c","sourceId":"s"}, 'both', 'ok', '换成别的素材'],
  ['swap_clip_media', 'nothing', {"clipId":"c"}, 'both', 'custom:', '没写换成什么'],
  ['set_transitions', 'cut', {"items":[{"fromClipId":"c","toClipId":"d","type":"cut"}]}, 'both', 'ok', '去掉转场'],
  ['set_transitions', 'type', {"items":[{"fromClipId":"c","toClipId":"d"}]}, 'neither', 'invalid_type:items.0.type', '没写哪种转场'],
  ['add_texts', 'caption', {"texts":[{"text":"x","startFrame":0,"endFrame":9,"style":"caption"}]}, 'both', 'ok', '起止和样式齐全'],
  ['add_texts', 'blank', {"texts":[{"text":" ","startFrame":0,"endFrame":9,"style":"caption"}]}, 'neither', 'too_small:texts.0.text', '去空白后没有字'],
  ['update_texts', 'wording', {"items":[{"clipId":"t","text":"x","y":0.8}]}, 'both', 'ok', '只写要改的'],
  ['update_texts', 'nothing', {"items":[{"clipId":"t"}]}, 'both', 'custom:items.0', '一样都没改'],
  ['add_voiceovers', 'voice', {"items":[{"sourceId":"s","startFrame":0}]}, 'both', 'ok', '按帧放旁白'],
  ['add_voiceovers', 'empty', {"items":[]}, 'neither', 'too_small:items', '旁白列表为空'],
  ['replace_clip_audio', 'audio', {"clipId":"c","sourceId":"s"}, 'both', 'ok', '替换视频声音'],
  ['replace_clip_audio', 'missing', {"clipId":"c"}, 'neither', 'invalid_type:sourceId', '缺少声音来源'],
  ['undo', 'latest', {}, 'normal', 'ok', '不点名就是最近一次'],
  ['undo', 'named', {"changeId":"canvas:v1:c"}, 'both', 'ok', '点名撤哪一次'],
  ['undo', 'blank', {"changeId":""}, 'neither', 'too_small:changeId', '变更号为空'],
  ['delete_from_canvas', 'unique', {"nodeIds":["a","b"]}, 'both', 'ok', '节点唯一'],
  ['delete_from_canvas', 'duplicate', {"nodeIds":["a","a"]}, 'both', 'custom:nodeIds', '节点重复'],
  ['tidy_canvas', 'all', {}, 'normal', 'ok', '省略 categoryId 重排全画布'],
  ['tidy_canvas', 'category', {"categoryId":"c"}, 'both', 'ok', '按分类重排'],
  ['tidy_canvas', 'links', {"links":[{"fromId":"a","toId":"b"}]}, 'neither', 'unrecognized_keys:', '不接受连边参数'],
  ['export_video', 'minimal', {"expectedRevision":"r"}, 'normal', 'ok', '省略导出选项'],
  ['export_video', 'full', {"expectedRevision":"r","outputName":"x","resolution":"720p","quality":"high"}, 'both', 'ok', '选项齐全'],
  ['export_video', 'blank', {"expectedRevision":"r","outputName":"","resolution":"720p","quality":"high"}, 'neither', 'too_small:outputName', '文件名为空'],
  ['export_video', 'aspect', {"expectedRevision":"r","aspectRatio":"9:16"}, 'neither', 'unrecognized_keys:', '画幅改走 set_aspect_ratio'],
  ['set_aspect_ratio', 'portrait', {"aspectRatio":"9:16"}, 'both', 'ok', '切到竖版画幅'],
  ['set_aspect_ratio', 'bad-ratio', {"aspectRatio":"9x16"}, 'neither', 'invalid_enum_value:aspectRatio', '非合法画幅值'],
  ['cancel_job', 'job', {"domain":"export","jobId":"j"}, 'both', 'ok', '任务号非空'],
  ['cancel_job', 'blank', {"domain":"export","jobId":""}, 'neither', 'too_small:jobId', '任务号为空'],
  ['save_skill', 'save', {"dirName":"d","skillMarkdown":"x"}, 'both', 'ok', '名与正文齐全'],
  ['save_skill', 'blank', {"dirName":"d","skillMarkdown":" "}, 'neither', 'too_small:skillMarkdown', '正文去空白后为空'],
  ['save_skill', 'path', {"dirName":"../d","skillMarkdown":"x"}, 'neither', 'invalid_string:dirName', '目录名模式不符'],
  ['list_models', 'list', {"kind":"video"}, 'both', 'ok', '合法类型'],
  ['list_models', 'blank', {"model":""}, 'neither', 'too_small:model', '声明要求名称非空'],
  ['arrange_shots', 'remove', {"remove":["shot-1"]}, 'both', 'ok', '删一镜'],
  ['arrange_shots', 'empty', {}, 'both', 'custom:', '没写任何整理动作'],
]
