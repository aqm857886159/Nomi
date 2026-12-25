import { isDeepStrictEqual } from 'node:util'
import { createInitialSystemMessage, createModels, normalizeContext, toToolDeclaration, validateToolArguments,
  type JsonObject, type Tool } from '@earendil-works/pi-ai'
import { makeStrictJsonSchema } from '@earendil-works/pi-ai/api/constrained-sampling'
import { compile } from '@earendil-works/pi-schema'
import baseline from '../../scripts/model-schema-baseline.json'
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
  'ask_user', 'check_job', 'search_library', 'undo', 'export_video', 'cancel_job', 'save_skill',
  'read', 'edit', 'write', 'bash', 'powershell',
]
const optional: Record<string, JsonObject> = {
  read_script: { scope: null },
  write_node_text: { mode: null },
  start_model_setup: { provider: null },
  ask_user: { questions: [{ question: 'x', options: null, multiSelect: null, note: null }] },
  search_library: { kind: null, language: null, model: null },
  undo: { expectedRevision: null },
  export_video: { outputName: null, aspectRatio: null, resolution: null, quality: null },
}

let tools: Tool[]
beforeAll(async () => { tools = await declarations() })

it('accounts for both profiles, native factories, shared verb identities and the group selector', () => {
  const mcp = MCP_TOOL_RESOLVER.list().map(tool => tool.name)
  expect([LANE_MODEL_TOOL_CATALOG.length, LANE_DEFERRED_TOOL_CATALOG.length, LANE_NATIVE_TOOL_CATALOG.length, mcp.length])
    .toEqual([10, 14, 1, 26])
  expect(new Set([...published.keys(), ...mcp]).size).toBe(51)
  expect(new Set([...tools.map(t => t.name), ...mcp]).size).toBe(60)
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
  expect(shared.sort()).toEqual(['find_transcript', 'look_at_canvas', 'look_at_media', 'preview_timeline',
    'read_script', 'read_timeline', 'read_transcript', 'write_script'])
  expect(new Set(inputs.map(([name]) => name))).toEqual(new Set(published.keys()))
  expect(inputs.filter(row => row[3] === 'normal').map(row => row[0])).toEqual(Object.keys(optional))
  expect(new Set(inputs.map(([name, id]) => name + '/' + id)).size).toBe(114)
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
    if (name !== 'stage_shot' && name !== 'edit_timeline') {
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
  let identical = 0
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
    if (isDeepStrictEqual(row.parameters, original)) identical++
    // Independently pin the permitted edits, including every nested constraint in the old branch.
    const source = published.get(name)!
    const normal = protocol === 3 ? { ...source, required: source.required ?? [] } : source
    expect(row.parameters, name).toStrictEqual(strict ? strictProjection(source) : normal)
  }
  const timeline = rows.find(t => t.name === 'edit_timeline')!
  for (const value of ['', ' \n']) {
    const base = { baseRevision: 'r', summary: 'x' }
    const move = { kind: 'move', clipId: 'c', startFrame: 0 }
    expect(wireAccepts(timeline, { ...base, summary: value, operations: [move] })).toBe(false)
    expect(wireAccepts(timeline, { ...base, operations: [{ ...move, clipId: value }] })).toBe(false)
    expect(wireAccepts(timeline, { ...base, operations: [{ kind: 'text', action: 'edit', clipId: 'c', text: value }] })).toBe(false)
  }
  expect(identical).toBe(protocol === 3 ? (enabled ? 10 : 15) : (enabled ? 17 : 25))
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
  // the null branch of outputName, but the actual pattern must still reject that string.
  expect(coercions).toEqual(enabled ? ['export_video/blank'] : ['read_script/null'])
  expect([inputs.length, rawGap, preparedGap, reverse]).toEqual(enabled ? [114, 30, 33, 9] : [114, 29, 32, 2])
  expect(gaps).toEqual({
    ...(enabled ? { read_script: 1 } : {}), read_timeline: 2, preview_timeline: 2, arrange_canvas: 3, stage_shot: 5, look_at_media: 4,
    read_transcript: 1, draft_shots: 10, edit_timeline: 4, delete_from_canvas: 1,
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
  expect(gap).toBe(32)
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
    const identities = (rows: Listed[]) => rows.map(t => 'mcp/' + t.name).sort()
    const thin = identities(listed.filter(t => t.description.trim().length < 120))
    const missing = identities(listed.filter(t => Object.keys(t.inputSchema.properties as object).length >= 10
      && !/\{[\s\S]*"[\w-]+"\s*:/.test(t.description)))
    expect([thin, missing]).toEqual([baseline['thin-description'], baseline['missing-example']])
    expect([thin.length, missing.length, new Set([...thin, ...missing]).size]).toEqual([9, 0, 9])
  } finally {
    await protocol.cancelAllInFlight('done')
  }
})

// Raw JSON is sent independently to the captured schema and the declaration. The final
// column overrides the raw verdict only when preparation repairs or rejects the input.
type Sample = [tool: string, id: string, args: JsonObject, wire: 'both' | 'normal' | 'strict' | 'neither',
  raw: string, reason: string, prepared?: string]
const inputs: Sample[] = [
  ['look_at_canvas', 'empty', {}, 'both', 'ok', '无参数'],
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
  ['arrange_canvas', 'tidy', {"tidy":true}, 'both', 'ok', '单独重排'],
  ['arrange_canvas', 'link', {"links":[{"fromId":"a","toId":"b"}]}, 'both', 'ok', '单独连边'],
  ['arrange_canvas', 'neither', {}, 'both', 'custom:links', '缺少动作'],
  ['arrange_canvas', 'both', {"tidy":true,"links":[{"fromId":"a","toId":"b"}]}, 'both', 'custom:links', '两动作互斥'],
  ['arrange_canvas', 'category', {"categoryId":"c","links":[{"fromId":"a","toId":"b"}]}, 'both', 'custom:categoryId', '类别仅用于重排'],
  ['make_artifact', 'text', {"fileType":"text","title":"t","content":"x"}, 'both', 'ok', '内容与标题齐全'],
  ['make_artifact', 'blank', {"fileType":"text","title":" ","content":"x"}, 'neither', 'too_small:title', '标题去空白后为空'],
  ['write_node_text', 'default', {"nodeId":"n","text":"x"}, 'normal', 'ok', '省略 mode'],
  ['write_node_text', 'append', {"nodeId":"n","text":"x","mode":"append"}, 'both', 'ok', '追加正文'],
  ['write_node_text', 'blank', {"nodeId":"n","text":"","mode":"append"}, 'neither', 'too_small:text', '正文为空'],
  ['stage_shot', 'edit', {"target":{"directorNodeId":"n"},"baseRevision":"r","edits":[{"op":"replace","path":"/shots/a/window","value":[0,2]}]}, 'both', 'ok', '修改具备目标与版本'],
  ['stage_shot', 'empty', {}, 'both', 'custom:plan', '计划与修改至少一个'],
  ['stage_shot', 'revision', {"target":{"directorNodeId":"n"},"edits":[{"op":"replace","path":"/shots/a/window","value":[0,2]}]}, 'both', 'custom:edits', '修改缺版本'],
  ['stage_shot', 'target', {"target":{"directorNodeId":"n","shotId":"s"},"baseRevision":"r","edits":[{"op":"replace","path":"/shots/a/window","value":[0,2]}]}, 'both', 'custom:target', '目标互斥'],
  ['stage_shot', 'create', {"plan":{"scene":{"environment":"day","template":"room","tags":["x"]},"actors":[{"id":"a","kind":"person","desc":"x","placement":{"relation":"at","ref":"s1-room-floor"}}],"shots":[{"id":"s","window":[0,2],"transitionIn":"cut","subject":"a","size":"中景","angle":{"over_shoulder":"a"},"height":"eye","move":{"kind":"static"}}]}}, 'both', 'ok', '完整计划'],
  ['stage_shot', 'reference', {"plan":{"scene":{"environment":"day","template":"room","tags":["x"]},"actors":[{"id":"a","kind":"person","desc":"x","placement":{"relation":"at","ref":"s1-room-floor"}}],"shots":[{"id":"s","window":[0,2],"transitionIn":"cut","subject":"missing","size":"中景","angle":{"over_shoulder":"a"},"height":"eye","move":{"kind":"static"}}]}}, 'both', 'ok', '计划引用未声明角色', 'capability_input_invalid'],
  ['stage_shot', 'window', {"plan":{"scene":{"environment":"day","template":"room","tags":["x"]},"actors":[{"id":"a","kind":"person","desc":"x","placement":{"relation":"at","ref":"s1-room-floor"}}],"shots":[{"id":"s","window":[2,1],"transitionIn":"cut","subject":"a","size":"中景","angle":{"over_shoulder":"a"},"height":"eye","move":{"kind":"static"}}]}}, 'both', 'custom:plan.shots.0.window', '窗口倒置', 'capability_input_invalid'],
  ['start_model_setup', 'default', {}, 'normal', 'ok', '省略 provider'],
  ['start_model_setup', 'named', {"provider":"p"}, 'both', 'ok', '名称非空'],
  ['start_model_setup', 'blank', {"provider":" "}, 'neither', 'too_small:provider', '名称去空白后为空'],
  ['ask_user', 'ask', {"questions":[{"question":"x"}]}, 'normal', 'ok', '问题非空'],
  ['ask_user', 'option', {"questions":[{"question":"x","options":[{"label":" "}]}]}, 'neither', 'too_small:questions.0.options.0.label', '选项去空白后为空'],
  ['ask_user', 'empty', {"questions":[]}, 'neither', 'too_small:questions', '至少一个问题'],
  ['preview_timeline', 'range', {"startFrame":0,"endFrame":1}, 'both', 'ok', '有效区间'],
  ['preview_timeline', 'negative', {"startFrame":-1,"endFrame":1}, 'neither', 'too_small:startFrame', '帧号非负'],
  ['preview_timeline', 'half', {"startFrame":1}, 'both', 'custom:endFrame', '缺右端'],
  ['preview_timeline', 'reverse', {"startFrame":2,"endFrame":1}, 'both', 'custom:endFrame', '范围倒置'],
  ['look_at_media', 'search', {"query":"x"}, 'both', 'ok', '搜索'],
  ['look_at_media', 'frames', {"assetId":"a","startFrame":0,"endFrame":1}, 'both', 'ok', '有效素材区间'],
  ['look_at_media', 'wave', {"assetId":"a","waveform":{"startSeconds":0,"endSeconds":1}}, 'both', 'ok', '有效波形区间'],
  ['look_at_media', 'asset', {"waveform":{}}, 'both', 'custom:assetId', '波形缺素材'],
  ['look_at_media', 'half', {"assetId":"a","startFrame":1}, 'both', 'custom:endFrame', '帧缺右端'],
  ['look_at_media', 'reverse', {"assetId":"a","waveform":{"startSeconds":2,"endSeconds":1}}, 'both', 'custom:waveform.endSeconds', '波形范围倒置'],
  ['look_at_media', 'mix', {"query":"x","assetId":"a","waveform":{}}, 'both', 'custom:assetId', '搜索与波形互斥'],
  ['check_job', 'job', {"domain":"generation","jobId":"a"}, 'both', 'ok', '任务号非空'],
  ['check_job', 'blank', {"domain":"generation","jobId":""}, 'neither', 'too_small:jobId', '任务号为空'],
  ['search_library', 'query', {"query":"x"}, 'normal', 'ok', '仅给关键词'],
  ['search_library', 'full', {"query":"x","kind":"video","language":"en","model":"m"}, 'both', 'ok', '过滤条件齐全'],
  ['search_library', 'blank', {"query":"","kind":"video","language":"en","model":"m"}, 'neither', 'too_small:query', '关键词为空'],
  ['read_transcript', 'from', {"fromFrame":1}, 'both', 'ok', '允许单端'],
  ['read_transcript', 'equal', {"fromFrame":1,"toFrame":1}, 'both', 'custom:toFrame', '双端须递增'],
  ['find_transcript', 'query', {"query":"x"}, 'both', 'ok', '关键词非空'],
  ['find_transcript', 'blank', {"query":" "}, 'neither', 'too_small:query', '关键词去空白后为空'],
  ['draft_shots', 'create', {"shots":[{"prompt":"x"}]}, 'both', 'ok', '新建带提示词'],
  ['draft_shots', 'append', {"operationId":"o","shots":[{"prompt":"x","title":"t"}]}, 'both', 'ok', '追加新镜'],
  ['draft_shots', 'revise', {"operationId":"o","shots":[{"shotId":"s","prompt":"y"}]}, 'both', 'ok', '按编号修订'],
  ['draft_shots', 'prompt', {"shots":[{}]}, 'both', 'custom:shots.0.prompt', '新建缺提示词'],
  ['draft_shots', 'orphan', {"shots":[{"shotId":"s","prompt":"y"}]}, 'both', 'custom:shots.0.shotId', '修订缺计划号'],
  ['draft_shots', 'empty', {"operationId":"o","shots":[{"shotId":"s"}]}, 'both', 'custom:shots.0', '修订无改动'],
  ['draft_shots', 'mixed', {"operationId":"o","shots":[{"shotId":"s","prompt":"y"},{"prompt":"x"}]}, 'both', 'custom:shots.1.shotId', '修订追加混排'],
  ['draft_shots', 'duplicate', {"operationId":"o","shots":[{"shotId":"s","prompt":"y"},{"shotId":"s","prompt":"y"}]}, 'both', 'custom:shots.1.shotId', '重复镜号'],
  ['draft_shots', 'new', {"operationId":"o","shots":[{"shotId":"s","prompt":"y"}],"newPlan":true}, 'both', 'custom:newPlan', '新建与旧计划互斥'],
  ['draft_shots', 'title', {"operationId":"o","shots":[{"shotId":"s","prompt":"y","title":"t"}]}, 'both', 'custom:shots.0.title', '修订禁改标题'],
  ['draft_shots', 'role', {"operationId":"o","shots":[{"shotId":"s","prompt":"y","role":"shot"}]}, 'both', 'custom:shots.0.role', '修订禁改角色'],
  ['draft_shots', 'ratio', {"shots":[{"prompt":"x","parameters":{"aspectRatio":"1:1"}}]}, 'both', 'ok', '比例须在镜头层', 'tool_arguments_invalid'],
  ['draft_shots', 'duration', {"shots":[{"prompt":"x","durationSec":2,"parameters":{"duration":1}}]}, 'both', 'ok', '时长冲突', 'tool_arguments_invalid'],
  ['draft_shots', 'same', {"shots":[{"prompt":"x","durationSec":2,"parameters":{"duration":2}}]}, 'both', 'ok', '时长一致'],
  ['generate', 'plan', {"operationId":"o"}, 'both', 'ok', '计划号非空'],
  ['generate', 'shot', {"operationId":"o","shotIds":[""]}, 'neither', 'too_small:shotIds.0', '镜号为空'],
  ['edit_timeline', 'move', {"baseRevision":"r","summary":"x","operations":[{"kind":"move","clipId":"c","startFrame":0}]}, 'both', 'ok', '分支字段齐全'],
  ['edit_timeline', 'move-bad', {"baseRevision":"r","summary":"x","operations":[{"kind":"move","clipId":"c"}]}, 'both', 'custom:operations.0', 'startFrame 和 beforeClipId 都没填'],
  ['edit_timeline', 'place', {"baseRevision":"r","summary":"x","operations":[{"kind":"place","items":[{"sourceId":"s"}]}]}, 'both', 'ok', '分支字段齐全'],
  ['edit_timeline', 'place-bad', {"baseRevision":"r","summary":"x","operations":[{"kind":"place"}]}, 'neither', 'invalid_union:operations.0', '缺 items'],
  ['edit_timeline', 'remove', {"baseRevision":"r","summary":"x","operations":[{"kind":"remove","clipId":"c"}]}, 'both', 'ok', '分支字段齐全'],
  ['edit_timeline', 'remove-bad', {"baseRevision":"r","summary":"x","operations":[{"kind":"remove"}]}, 'neither', 'invalid_union:operations.0', '缺 clipId 或 clipIds'],
  ['edit_timeline', 'split', {"baseRevision":"r","summary":"x","operations":[{"kind":"split","clipId":"c","atFrame":1}]}, 'both', 'ok', '分支字段齐全'],
  ['edit_timeline', 'split-bad', {"baseRevision":"r","summary":"x","operations":[{"kind":"split","clipId":"c"}]}, 'neither', 'invalid_union:operations.0', '缺 atFrame'],
  ['edit_timeline', 'trim', {"baseRevision":"r","summary":"x","operations":[{"kind":"trim","clipId":"c","edge":"left","deltaFrame":1}]}, 'both', 'ok', '分支字段齐全'],
  ['edit_timeline', 'trim-bad', {"baseRevision":"r","summary":"x","operations":[{"kind":"trim","clipId":"c","deltaFrame":1}]}, 'neither', 'invalid_union:operations.0', '缺 edge'],
  ['edit_timeline', 'replace', {"baseRevision":"r","summary":"x","operations":[{"kind":"replace","clipId":"c","sourceId":"s"}]}, 'both', 'ok', '分支字段齐全'],
  ['edit_timeline', 'replace-bad', {"baseRevision":"r","summary":"x","operations":[{"kind":"replace","sourceId":"s"}]}, 'neither', 'invalid_union:operations.0', '缺 clipId'],
  ['edit_timeline', 'trim-ripple', {"baseRevision":"r","summary":"x","operations":[{"kind":"trim","clipId":"c","edge":"right","deltaFrame":-1,"ripple":true}]}, 'both', 'ok', '裁短并合拢'],
  ['edit_timeline', 'ripple', {"baseRevision":"r","summary":"x","operations":[{"kind":"ripple","fromFrame":1,"deltaFrame":1}]}, 'neither', 'invalid_union:operations.0', '只给外部客户端'],
  ['edit_timeline', 'source-window', {"baseRevision":"r","summary":"x","operations":[{"kind":"source-window","clipId":"c","sourceStartFrame":0,"sourceEndFrame":9}]}, 'neither', 'invalid_union:operations.0', '只给外部客户端'],
  ['edit_timeline', 'transition', {"baseRevision":"r","summary":"x","operations":[{"kind":"transition","action":"set","fromClipId":"c","toClipId":"d","type":"cut"}]}, 'both', 'ok', '分支字段齐全'],
  ['edit_timeline', 'transition-bad', {"baseRevision":"r","summary":"x","operations":[{"kind":"transition","action":"set","fromClipId":"c","toClipId":"d"}]}, 'neither', 'invalid_union:operations.0', '设置缺 type'],
  ['edit_timeline', 'text', {"baseRevision":"r","summary":"x","operations":[{"kind":"text","action":"edit","clipId":"c","text":"x","style":"title","startFrame":0,"endFrame":9,"scale":1}]}, 'both', 'ok', '分支字段齐全'],
  ['edit_timeline', 'text-bad', {"baseRevision":"r","summary":"x","operations":[{"kind":"text","action":"edit","clipId":"c"}]}, 'both', 'custom:operations.0', '一样都没改'],
  ['edit_timeline', 'clip-audio', {"baseRevision":"r","summary":"x","operations":[{"kind":"clip-audio","clipId":"c","audio":{"muted":true}}]}, 'both', 'ok', '分支字段齐全'],
  ['edit_timeline', 'clip-audio-bad', {"baseRevision":"r","summary":"x","operations":[{"kind":"clip-audio","clipId":"c","audio":{}}]}, 'both', 'custom:operations.0.audio', '空音频补丁'],
  ['edit_timeline', 'clip-framing', {"baseRevision":"r","summary":"x","operations":[{"kind":"clip-framing","clipId":"c","framing":{"scale":1}}]}, 'both', 'ok', '分支字段齐全'],
  ['edit_timeline', 'clip-framing-bad', {"baseRevision":"r","summary":"x","operations":[{"kind":"clip-framing","clipId":"c","framing":{}}]}, 'both', 'custom:operations.0.framing', '空构图补丁'],
  ['edit_timeline', 'transition-action', {"baseRevision":"r","summary":"x","operations":[{"kind":"transition","fromClipId":"c","toClipId":"d","action":"layout"}]}, 'neither', 'invalid_union:operations.0', '转场动作越界'],
  ['edit_timeline', 'transition-remove', {"baseRevision":"r","summary":"x","operations":[{"kind":"transition","fromClipId":"c","toClipId":"d","action":"remove","type":"cut"}]}, 'neither', 'unrecognized_keys:operations.0', '移除禁带 type'],
  ['edit_timeline', 'text-old', {"baseRevision":"r","summary":"x","operations":[{"kind":"text","action":"layout","clipId":"c","scale":1}]}, 'neither', 'invalid_union:operations.0', '旧写法'],
  ['edit_timeline', 'text-by-part', {"baseRevision":"r","summary":"x","operations":[{"kind":"text","action":"remove","clipId":"c"}]}, 'neither', 'invalid_union:operations.0', '只给外部客户端，应用内用 remove'],
  ['edit_timeline', 'move-extra', {"baseRevision":"r","summary":"x","operations":[{"kind":"move","clipId":"c","startFrame":1,"atFrame":1}]}, 'neither', 'unrecognized_keys:operations.0', '混入切分字段'],
  ['undo', 'canvas', {"changeId":"c"}, 'normal', 'ok', '省略版本'],
  ['undo', 'timeline', {"changeId":"timeline:v1:t","expectedRevision":"r"}, 'both', 'ok', '提供版本'],
  ['undo', 'blank', {"changeId":"","expectedRevision":"r"}, 'neither', 'too_small:changeId', '变更号为空'],
  ['delete_from_canvas', 'unique', {"nodeIds":["a","b"]}, 'both', 'ok', '节点唯一'],
  ['delete_from_canvas', 'duplicate', {"nodeIds":["a","a"]}, 'both', 'custom:nodeIds', '节点重复'],
  ['export_video', 'minimal', {"expectedRevision":"r"}, 'normal', 'ok', '省略导出选项'],
  ['export_video', 'full', {"expectedRevision":"r","outputName":"x","aspectRatio":"1:1","resolution":"720p","quality":"high"}, 'both', 'ok', '选项齐全'],
  ['export_video', 'blank', {"expectedRevision":"r","outputName":"","aspectRatio":"1:1","resolution":"720p","quality":"high"}, 'neither', 'too_small:outputName', '文件名为空'],
  ['cancel_job', 'job', {"domain":"export","jobId":"j"}, 'both', 'ok', '任务号非空'],
  ['cancel_job', 'blank', {"domain":"export","jobId":""}, 'neither', 'too_small:jobId', '任务号为空'],
  ['save_skill', 'save', {"dirName":"d","skillMarkdown":"x"}, 'both', 'ok', '名与正文齐全'],
  ['save_skill', 'blank', {"dirName":"d","skillMarkdown":" "}, 'neither', 'too_small:skillMarkdown', '正文去空白后为空'],
  ['save_skill', 'path', {"dirName":"../d","skillMarkdown":"x"}, 'neither', 'invalid_string:dirName', '目录名模式不符'],
  ['list_models', 'list', {"kind":"video"}, 'both', 'ok', '合法类型'],
  ['list_models', 'blank', {"model":""}, 'neither', 'too_small:model', '声明要求名称非空'],
]
