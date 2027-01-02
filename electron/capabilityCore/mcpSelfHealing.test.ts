import { foreignFailureCode } from '../shared/agentLane/laneToolContract';
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Transport } from '@modelcontextprotocol/server'
import type { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { mcpImportRejectionMessage } from './mcpImportRejectionMessage'
import { bridgeStdioToHttp } from './mcpHttpBridge'
import { z } from 'zod'
import { createLaneTools, takeLaneToolFailure } from '../agentLane/laneTools.mts'
import { createLaneRepeatedFailureTracker } from '../agentLane/laneRepeatedFailure.mts'
import { createLaneToolInputBoundary } from '../agentLane/laneToolInputBoundary.mts'
import type { LaneToolDescriptor } from '../agentLane/laneRuntimePort'
import { issuesFromZod } from '../shared/agentLane/toolInputIssues'
import { laneFailureFromDecision } from '../shared/agentLane/laneFailureFromDecision'
import { laneToolFailureToRpc, renderLaneToolFailure } from '../shared/agentLane/laneToolContract'
import { createMcpProtocol } from './mcpProtocol'
import { validateToolArguments } from './mcpInputValidationDetails'
import { buildCanonicalMcpToolResult } from './mcpCanonicalToolResult'
import { buildToolErrorOutcome, buildToolOutcome } from './mcpToolResults'
import { rpcErrorFromPayload, rpcErrorWirePayload } from './mcpRpcError'
import { RpcError } from './rpcError'
import { canvasReadRpcError } from './canvasReadPublicError'
import { ProjectLeaseExpiredError, ProjectLeaseRevokedError } from './projectLease'
import { localConfirmationRefusal } from './mcpElicitation'
import { generationDenialOutcome } from './mcpGateConfirmation'
import { handleTrustDowngrade } from './mcpTrustDowngrade'
import { encodeStructuredErrorMessage, VENDOR_ERROR_IPC_MARKER } from '../shared/vendorFailure'
import { surfacePortFailureAdvice } from '../shared/surfacePortBinding'
import { containPath } from '../agentLane/laneCodingPaths.mts'
import { throwInputInvalid } from './transportFailure'
import { publicRunData } from './mcpOperationResult'
import type { McpTransport } from './mcpProtocol'
import { dispatchProductionMethod } from './dispatcherProduction'
import { createProductionRunE2eRenderer } from '../productionRun/productionRunE2eFixture'
import { createProductionRunRepository } from '../productionRun/productionRunRepository'
import { eventProjection, safeRunProjection } from '../productionRun/productionRunProjections'
import { createProductionRunService } from '../productionRun/productionRunService'
import { approveLatestScript, waitForProduction } from '../productionRun/productionRunTestHelpers'

const path = '/Users/fixture/private.json'
const windows = 'C:\\Users\\fixture\\secret'
const trace = 'TypeError: bad state at ' + path + '\n    at Object.run (worker.ts:4:2)'
const validator = 'AJV data/shots/0 must be string'
const badDetails = { stack: trace, issues: [{ field: 'shots.0.mode', reason: 'invalid_value', expected: validator, hint: windows }] }
const invalid = Object.assign(new Error(validator), { code: 'capability_input_invalid', details: badDetails })
const schema = z.strictObject({ scope: z.enum(['full', 'selection']), count: z.number() })
const jsonSchema = {
  type: 'object', properties: { scope: { enum: ['full', 'selection'] }, count: { type: 'number' } },
  required: ['scope', 'count'], additionalProperties: false,
}
const valid = { scope: 'full', count: 1 }
const zod = schema.safeParse({ ...valid, scope: 'foo' }).error!
const custom = z.string().refine(() => false, 'ZodError: Expected string, received object').safeParse('x').error!
const rpc = new RpcError(trace, 400, { code: 'capability_input_invalid', nextAction: validator, details: badDetails })
const leak = /Zod(?:Error)?\b|\bAJV\b|JSON[- ]?Schema|TypeError|SyntaxError|ENOENT|\bstack\b|\bat Object\.|worker\.ts|Expected .+?received |Invalid input: expected |invalid_value|invalid_format|invalid_type|JSONType|unrecognized_keys|must (?:match|have required property|NOT have additional properties)|data[^ ]* must be|data\/shots|\/Users\/|C:\\|private\.json|sk-1234567890abcdef|Received arguments:/
const spec = (execute: LaneToolDescriptor['execute']): LaneToolDescriptor => ({
  contractId: 'document.read', name: 'read_script', description: 'Read the script.',
  describe: { does: '', useWhen: '', notWhen: '', params: '' },
  examples: [], nextAction: 'none', effect: 'read', schema, execution: { timeoutMs: 5000 }, execute,
})
function boundary() {
  return createLaneToolInputBoundary({
    turn: { batch: createLaneRepeatedFailureTracker().forMessage(['read_script', 'write_script']), isOver: () => false, end: () => {} }, specs: [],
  })
}

async function lane(args: Record<string, unknown>, execute: LaneToolDescriptor['execute'], step = 'execute') {
  const descriptor = spec(execute)
  const [tool] = createLaneTools([descriptor])
  try {
    if (step === 'pi') boundary().wrap([tool])[0]!.prepareArguments?.(args)
    return await tool.execute('matrix', args, undefined)
  } catch (error) {
    return { text: (error as Error).message, failure: takeLaneToolFailure('matrix') }
  }
}

function wire(name: string, args: unknown, authError = false) {
  return new Promise<unknown>((resolve) => {
    const protocol = createMcpProtocol({
      send(frame) { resolve(frame); protocol.dispose() },
      getLocale: () => 'en', isAppOpen: () => true,
      getAuthenticatedClient() { if (authError) throw new TypeError(trace); return 'codex' },
      invoke: async () => { throw new TypeError(trace) },
    })
    protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  })
}

// Check the entire SDK reply, including the widget and resource side channels.
function completeReply(method: string) {
  return new Promise<unknown>(resolve => {
    const protocol = createMcpProtocol({
      send(value) { resolve(value); protocol.dispose() },
      getLocale: () => 'en', isAppOpen: () => true,
      invoke: async () => ({ events: [{ type: 'failed', message: trace, error: badDetails }], nextCursor: 3 }),
    })
    const params = method === 'tools/call'
      ? { name: 'nomi_read', arguments: { target: 'run_events', projectId: 'p', runId: 'r' } }
      : { uri: 'nomi://unknown' + path }
    protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method, params })
  })
}

async function trust(unpriced: boolean) {
  let result: unknown
  await handleTrustDowngrade({
    id: 1, toolName: 'nomi_run_control', args: { action: 'set_trust', trustLevel: 'budget_only' }, built: {}, routedMethod: 'production.control',
  }, {
    invokeForRequest: async () => {
      if (unpriced) throw new RpcError('price', 403, { code: 'human_approval_required' })
      return { challengeId: 'c' }
    },
    requestGenerationConfirmation: async () => ({ challengeId: 'c', confirmed: false, surface: 'none', nextAction: 'in_nomi' }),
    buildToolResultPayload: () => { throw new Error('unexpected approval') },
    reply: (_, value) => { result = value }, locale: () => 'en',
  })
  return result
}

async function bridge() {
  let receive!: (frame: unknown) => void
  const response = new Promise<unknown>(resolve => { receive = resolve })
  const host: Transport = { start: async () => {}, close: async () => {}, send: async frame => receive(frame) }
  const upstream = { ...host, send: fail(Object.assign(new Error(trace), { status: 500 })), terminateSession: async () => {} }
  const done = bridgeStdioToHttp(host, upstream as unknown as StreamableHTTPClientTransport)
  host.onmessage?.({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'nomi_read' } })
  const result = await response
  host.onclose?.()
  await done
  return result
}

const ok = async () => ({ ok: true as const, text: 'Script ready' })
const mcp = (error: unknown) => buildToolErrorOutcome('nomi_document_read', error, 'en')
const fail = (error: unknown) => async (): Promise<never> => { throw error }
const cases: [string, () => unknown, RegExp][] = []
for (const [name, args, check] of [
  ['missing', { count: 1 }, /scope/],
  ['enum', { ...valid, scope: 'all' }, /full.*selection/],
  ['type', { ...valid, count: {} }, /count.*number/],
  ['unknown', { ...valid, scpoe: true }, /scpoe.*scope/],
  ['path-key', { ...valid, [path]: true }, /field|argument/i],
] as const) {
  cases.push(['SDK ' + name, () => mcp(validateToolArguments('nomi_document_read', jsonSchema, args)), check])
  for (const step of ['pi', 'execute']) cases.push([step + ' ' + name, () => lane(args, ok, step), check])
}
for (const error of [
  new Error('read ' + path), new TypeError(trace), new SyntaxError('SyntaxError: ' + windows),
  Object.assign(new Error('ENOENT ' + path), { code: 'ENOENT' }), new Error(validator),
  new Error('JSON-Schema validation failed'), zod, custom,
]) {
  const label = error === custom ? 'custom' : error === zod ? 'Zod' : error.message.split(/[ :]/)[0]
  cases.push(['MCP ' + label, () => mcp(error), error === zod ? /full.*selection/ : /\S/])
  cases.push(['Agent ' + label, () => lane(valid, fail(error)), error === zod ? /full.*selection/ : /\S/])
}
const denied = { code: foreignFailureCode('human_approval_required'), nextAction: 'nomi://settings/automation', capability: 'gate_decide' }
const decision = () => laneFailureFromDecision({
  toolName: 'read_script', code: 'capability_execution_failed', message: trace, nextAction: validator,
  fallbackCode: 'tool_execution_failed', diagnostics: [{ path, code: 'invalid_value', message: trace }],
})
cases.push(
  ['Widget data', () => completeReply('tools/call'), /"nextCursor":3.*read_run/],
  ['Resource URI', () => completeReply('resources/read'), /-32602.*resources\/list/],
  ['Import size', () => mcpImportRejectionMessage(path, { reason: 'over-hard-cap', fileBytes: 2048, capBytes: 1024, because: '' }), /压缩文件/],
  ['SDK pattern', () => mcp(validateToolArguments('demo', { type: 'string', pattern: '^x$' }, 'no')), /invalid|reject/i],
  ['SDK internal', () => validateToolArguments('demo', jsonSchema, {}), /scope/],
  ['SDK compile', () => validateToolArguments('demo', { type: 'invalid_type' }, valid), /demo/],
  ['SDK deep', () => mcp(validateToolArguments('demo', { type: 'object', properties: { rows: { type: 'array', items: jsonSchema } } }, { rows: [{ ...valid, scope: 8 }] })), /rows.0.scope.*selection/],
  ['Agent received', () => lane({ ...valid, scope: windows }, ok), /full.*selection/],
  ['Agent secret', () => lane({ ...valid, scope: 'sk-1234567890abcdef' }, ok, 'pi'), /full.*selection/],
  ['RPC string', () => rpcErrorFromPayload({ error: trace }, 500), /\S/],
  ['MCP details', () => mcp(invalid), /shots.0.mode/],
  ['MCP nested', () => mcp({ code: 'move_overlap', details: badDetails }), /timeline/],
  ['MCP envelope', () => wire('nomi_read', 22), /params.arguments/],
  ['MCP tool name', () => wire(path, {}), /tools\/list/],
  ['HTTP bridge', bridge, /-32000/],
  ['MCP auth', () => wire('nomi_read', {}, true), /\S/],
  ['MCP dispatch', () => wire('nomi_read', { target: 'projects' }), /\S/],
  ['RPC typed', () => rpcErrorWirePayload(rpc), /shots.0.mode/],
  ['RPC native', () => rpcErrorWirePayload(new TypeError(trace)), /\S/],
  ['RPC decode', () => rpcErrorFromPayload({ error: { ...badDetails, message: trace, code: 'lease_expired' } }, 403), /lease|project/i],
  ['RPC roundtrip', () => mcp(rpcErrorFromPayload({ error: rpcErrorWirePayload(rpc) }, 400)), /shots.0.mode/],
  ['Agent prepare', () => boundary().wrap([{ name: 'read_script', parameters: {}, prepareArguments: (_args: unknown) => { throw new TypeError(trace) } }])[0]!.prepareArguments({}), /\S/],
  ['Agent before', () => boundary().prepare('read_script', {}, fail(new SyntaxError('SyntaxError: ' + windows))), /\S/],
  ['Agent before detail', () => boundary().prepare('read_script', {}, fail({ code: 'capability_input_invalid', detail: validator })), /\S/],
  ['Agent decision', () => renderLaneToolFailure(decision()), /read_script|Nomi/],
  ['Agent RPC', () => laneToolFailureToRpc(decision()), /capability_execution_failed/],
  ['Agent invalid result', () => lane(valid, async () => ({ ok: false, failure: { code: 'tool_execution_failed', message: trace, nextAction: validator } })), /\S/],
  ['Operation error', () => buildToolOutcome('nomi_read', { target: 'operation' }, { status: 'failed', error: { message: trace, stack: path } }, 'en'), /review_in_nomi/],
  ['Run event', () => buildToolOutcome('nomi_read', { target: 'run_events' }, { events: [{ type: 'failed', message: trace }] }, 'en'), /run/],
  ['Local decline', () => localConfirmationRefusal({ supported: true, action: 'decline' }, 'edit', 'en', 'Not approved.'), /declined/],
  ['Trust unavailable', () => trust(false), /not applied/i],
  ['Trust unpriced', () => trust(true), /seal/i],
  ['Spend declined', () => generationDenialOutcome('declined', 'en'), /"nextAction":"stop"/],
  ['Spend timeout', () => generationDenialOutcome('timeout', 'en'), /"nextAction":"ask_user"/],
  ['Permission', () => mcp(denied), /nomi:\/\/settings\/automation/],
  ['Lane permission', () => lane(valid, async () => ({ ok: false, failure: { code: foreignFailureCode('human_approval_required'), message: 'User approval required.', nextAction: 'Wait for the user.' } })), /Wait for the user/],
  ['Canonical', () => { try { buildCanonicalMcpToolResult(schema, {}) } catch (error) { return mcp(error) } }, /capability_output_invalid/],
)
for (const code of ['confirmation_required', 'gate_denied', 'spend_blocked']) {
  cases.push(['MCP ' + code, () => mcp({ code, message: 'Blocked' }), new RegExp(code)])
  cases.push(['Agent ' + code, () => lane(valid, fail(Object.assign(new Error(trace), { code }))), new RegExp(code)])
}

it.each(cases)('%s', async (name, run, evidence) => {
  let result: unknown
  try { result = await run() } catch (error) { result = error }
  const output = JSON.stringify(result, (_, value) => value instanceof Error ? { ...value, message: value.message } : value)
  const exposed = leak.test(output)
  const action = /"nextAction":"[^"]+|Next: [^"]+|"nextActions":\["[^"]+|"recoveryActions":\["[^"]+|Seal the shot plan first|check the result|tools\/list|resources\/list|压缩文件/.exec(output)?.[0]
  const actionable = Boolean(action && !leak.test(action))
  if (process.env.NOMI_TOOL_AUDIT) console.log('AUDIT ' + JSON.stringify({ name, exposed, actionable, output }))
  if (name === 'Agent decision') expect(output).not.toContain('invalid. :.')
  if (name.includes('gate_denied') || name.includes('spend_blocked')) expect(output).toMatch(/stop|wait|do not/i)
  if (name.includes('confirmation_required')) expect(output).toMatch(/ask|user/i)
  expect(output).toMatch(evidence)
  expect(exposed, output).toBe(false)
  expect(actionable, output).toBe(true)
})

it.each(['zh-CN', 'en'] as const)('separates the session action from %s copy on direct and RPC routes', (locale) => {
  for (const failure of [new ProjectLeaseExpiredError(), new ProjectLeaseRevokedError()]) {
    const explicit = canvasReadRpcError(failure)
    for (const source of [failure, explicit]) {
      const wire = rpcErrorFromPayload({ error: rpcErrorWirePayload(source) }, 403)
      for (const error of [source, wire]) {
        const { text, outcome } = buildToolErrorOutcome('nomi_read', error, locale)
        expect(text).toMatch(locale === 'en' ? /select the current project again/i : /重新选择当前项目/)
        expect(outcome).toMatchObject({ errorCode: failure.code, nextActions: ['reselect_project'] })
        expect(outcome.nextAction).toMatch(/open a new project session/i)
        expect(text).toMatch(/nomi_session_open.*current_project.*projectId.*leaseHandle/)
        if (source === explicit) expect(outcome.nextAction).toBe(explicit.nextAction)
      }
    }
  }
})

it.each(['zh-CN', 'en'] as const)('guides an unknown project back to the published IDs in %s', (locale) => {
  const missing = Object.assign(new Error('Project not found: ' + path), { code: 'project_not_found' })
  for (const failure of [missing, rpcErrorFromPayload({ error: rpcErrorWirePayload(missing) }, 404)]) {
    const result = buildToolErrorOutcome('nomi_document_read', failure, locale)
    expect(result.outcome.errorCode).toBe('project_not_found')
    expect(result.text).toMatch(locale === 'en' ? /project was not found/i : /找不到项目/)
    expect(result.outcome.nextAction).toMatch(/nomi_read.*projects.*projectId.*leaseHandle.*nomi_session_open/)
    expect(result.text).toContain('leaseHandle')
    expect(JSON.stringify(result)).not.toMatch(leak)
  }
})

it('keeps valid arguments and canonical data', () => {
  expect(validateToolArguments('demo', jsonSchema, valid)).toBeNull()
  expect(buildCanonicalMcpToolResult(schema, valid).structuredContent).toEqual(valid)
})

it('keeps successful Agent output', async () => {
  expect(await lane(valid, ok, 'pi')).toMatchObject({ content: [{ text: 'Script ready' }] })
})

const runIds = { projectId: 'project-1', runId: 'run-1' }
const directionGate = { gateId: 'gate-direction-v1', status: 'waiting', scope: 'stage' }

function readProduction(invoke: McpTransport['invoke'], target = 'run', locale: 'zh-CN' | 'en' = 'en') {
  return new Promise<unknown>(resolve => {
    const protocol = createMcpProtocol({
      send(frame) { resolve(frame); protocol.dispose() },
      getLocale: () => locale, isAppOpen: () => true,
      invoke,
    })
    protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: 'nomi_read', arguments: { target, ...runIds },
    } })
  })
}

it('production-mcp keeps all three selectable directions through the service, Run data, widget and summary', async ({ onTestFinished }) => {
  const root = fs.mkdtempSync(join(os.tmpdir(), 'nomi-mcp-directions-'))
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }))
  const { projectId, runId } = runIds
  const service = createProductionRunService({
    repository: createProductionRunRepository({ projectDirResolver: () => root }),
    projectRootResolver: () => root,
    requestRenderer: createProductionRunE2eRenderer({ projectRootResolver: () => root, ffmpegPath: '' }),
    policyResolver: () => ({ trustLevel: 'confirm_all' }),
  })
  const draft = service.createDraft({
    ...runIds, playbook: { name: 'brand.promo', version: '1.0.0' }, origin: { host: 'codex' },
    brief: { goal: 'Local-first Nomi product promo', durationSeconds: 60 },
  })
  expect(publicRunData(draft)).toMatchObject({ ...runIds, budget: { authorized: 0 }, origin: { host: 'codex' } })
  const read = () => service.readProjection(projectId, runId)
  const invoke: McpTransport['invoke'] = (method, params) => dispatchProductionMethod(method, params, {
    productionRuns: service,
    runTask: async () => { throw new Error('Unexpected submission') },
    makeGateway: () => { throw new Error('Unexpected canvas access') },
    admitCanvasNodes: null,
  })
  await waitForProduction(() => read().gates.some(gate => gate.directionCandidates?.length === 3))
  const waiting = read()
  const candidates = waiting.gates.find(gate => gate.gateId === directionGate.gateId)!.directionCandidates!
  expect(candidates.map(candidate => candidate.key)).toEqual(['documentary', 'kinetic', 'minimal'])
  for (const { title, oneLiner } of candidates) {
    expect(title).toBeTruthy()
    expect(oneLiner).toBeTruthy()
  }
  const gates = [{ ...directionGate, directionCandidates: candidates }]
  expect.soft(publicRunData(waiting)).toMatchObject({ gates })
  expect.soft(await readProduction(invoke)).toMatchObject({ result: { structuredContent: {
    nomiRunData: { ...runIds, status: 'awaiting_direction', gates, budget: { authorized: 0, actual: 0 } },
    nomiRun: { gate: { kind: 'direction', candidates } },
    nomiOutcome: { directionCandidates: candidates, nextActions: ['decide_direction'] },
  } } })
  await service.command(projectId, runId, {
    commandId: 'choose-kinetic', expectedRevision: waiting.revision, type: 'gate.decide',
    payload: { gateId: directionGate.gateId, status: 'approved', choiceKey: 'kinetic' }, issuedAt: new Date().toISOString(),
  })
  await waitForProduction(() => read().status === 'awaiting_script_review')
  const artifact = (kind: string) => expect.objectContaining({ kind, artifactId: expect.any(String), version: 1 })
  const script = await readProduction(invoke)
  expect(script).toMatchObject({ result: { structuredContent: { nomiRunData: {
    status: 'awaiting_script_review', gates: [{ gateId: directionGate.gateId, decidedChoiceKey: 'kinetic', directionCandidates: candidates }],
    artifacts: expect.arrayContaining([artifact('script')]),
  } } } })
  expect(script).not.toHaveProperty('result.structuredContent.nomiRunData.artifacts', expect.arrayContaining([artifact('storyboard')]))
  await approveLatestScript(service, projectId, runId)
  expect(await readProduction(invoke)).toMatchObject({ result: { structuredContent: { nomiRunData: {
    status: 'awaiting_storyboard_review', artifacts: expect.arrayContaining([artifact('storyboard')]),
  } } } })
  expect(await readProduction(invoke, 'run_events')).toMatchObject({
    result: { structuredContent: { nomiRunData: { events: expect.arrayContaining([expect.objectContaining({ type: 'skill.loaded' })]) } } },
  })
})

it.each([
  ['zh-CN', '开场镜头，联系手机 13812345678，邮箱 creator@example.com，参考图 https://example.com/ref.png?key=abc123def456，气氛关键词 token: 夜景，慢推。'],
  ['en', 'Opening shot, phone 13812345678, email creator@example.com, reference https://example.com/ref.png?key=abc123def456, mood token: night, slow push.'],
] as const)('preserves Run author summaries and selectable choices while scrubbing system events (%s)', async (locale, manuscript) => {
  const root = fs.mkdtempSync(join(os.tmpdir(), 'nomi-run-author-'))
  try {
    const repository = createProductionRunRepository({ projectDirResolver: () => root })
    const run = repository.create({ ...runIds, playbook: { name: 'brand.promo', version: '1.0.0' }, origin: { host: 'codex' }, brief: { goal: 'Promo', durationSeconds: 60 } })
    const gate = { ...run.gates[0], gateId: 'gate-direction-author', title: manuscript, summary: manuscript, directionCandidates: [
      { key: 'night', title: manuscript, oneLiner: manuscript }, { key: 'day', title: 'Day', oneLiner: 'Day shot' },
    ] }
    const added = repository.execute(run.projectId, run.runId, { commandId: 'author-gate', expectedRevision: run.revision,
      type: 'gate.add', payload: { gate }, issuedAt: run.createdAt }).run
    const read = await readProduction(async () => safeRunProjection(added), 'run', locale)
    expect(read).toMatchObject({ result: { structuredContent: { nomiRunData: {
      gates: expect.arrayContaining([expect.objectContaining({ title: manuscript, summary: manuscript, directionCandidates: gate.directionCandidates })]),
    } } } })
    const returned = (read as { result: { structuredContent: { nomiRunData: { gates: typeof gate[] } } } }).result.structuredContent.nomiRunData.gates.find(item => item.gateId === gate.gateId)!
    const edited = returned.summary.replace(/开场镜头|Opening shot/, 'Final shot')
    const written = repository.execute(run.projectId, run.runId, { commandId: 'edited-gate', expectedRevision: added.revision,
      type: 'gate.add', payload: { gate: { ...gate, title: returned.title, directionCandidates: returned.directionCandidates, gateId: 'gate-direction-edited', summary: edited } }, issuedAt: run.createdAt }).run
    expect(safeRunProjection(written).gates.at(-1)?.summary).toBe(edited)
    const longTitle = '夜'.repeat(501)
    expect(safeRunProjection({ ...written, gates: [{ ...gate, title: longTitle }] }).gates[0].title).toBe('夜'.repeat(499) + '…')

    const secretKey = ['sk', 'fixture', '1234567890abcdef'].join('-')
    const signed = 'https://supplier.example/render?signature=fixture-secret'
    const privatePath = '/home/fixture/private.mp4'
    const event = eventProjection({ schemaVersion: 1, eventId: 'event-1', cursor: 1, runId: run.runId, runRevision: 1,
      commandId: 'command-1', type: 'job.failed', message: `${manuscript} ${secretKey} ${signed} ${privatePath}`, emittedAt: run.createdAt })
    const events = await readProduction(async () => ({ ...runIds, events: [event], nextCursor: 1 }), 'run_events', locale)
    expect(events).toMatchObject({ result: { structuredContent: { nomiRunData: { events: [expect.objectContaining({ eventId: 'event-1' })] } } } })
    for (const privateValue of [secretKey, signed, privatePath, '13812345678', 'creator@example.com']) {
      expect(JSON.stringify(events)).not.toContain(privateValue)
    }
    expect(JSON.stringify(events)).toContain(locale === 'en' ? 'slow push' : '，慢推。')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

it('production-mcp keeps public nested facts but strips credentials from every other container', async () => {
  const secrets = { key: 'secret-val', apiKey: 'sk-1234567890abcdef', secret: 'hidden', token: 'private', lease: 'handle' }
  const job = { jobId: 'j', stageId: 'generate', status: 'needs_attention', errorCode: 'legacy_generation_writer_retired' }
  const metadata = { shotId: 'shot-1', variantKey: 'fast' }
  const raw = {
    ...secrets, ...runIds, status: job.status, jobs: [{ ...job, metadata: { ...metadata, ...secrets } }],
    directionCandidates: [secrets], nested: { gates: [{ directionCandidates: [secrets] }] },
    gates: [{ ...secrets, candidates: [secrets], contract: { ...secrets, directionCandidates: [secrets] } }],
    artifacts: [{ artifactId: 'v', poster: { token: 'private', expiresAt: 'later' } }],
  }
  const expected = {
    ...runIds, status: job.status, jobs: [{ ...job, metadata }],
    directionCandidates: [{}], nested: { gates: [{ directionCandidates: [{}] }] },
    gates: [{ candidates: [{}], contract: { directionCandidates: [{}] } }],
    artifacts: [{ artifactId: 'v', poster: { expiresAt: 'later' } }],
  }
  expect(publicRunData(raw)).toEqual(expected)
  expect(await readProduction(async () => raw)).toHaveProperty('result.structuredContent.nomiRunData', expected)
})

it('production-mcp rejects malformed collections and never carries key permission down a diagnostic branch', () => {
  const candidate = { key: 'secret-val', title: 'A', oneLiner: 'A shot' }
  for (const raw of [
    { gates: { directionCandidates: [candidate] } }, { gates: [{ directionCandidates: candidate }] },
    { gates: [[{ directionCandidates: [candidate] }]] }, { gates: [{ directionCandidates: [[candidate]] }] },
    { error: { gates: [{ directionCandidates: [candidate] }] } },
    { metadata: { gates: [{ ...directionGate, directionCandidates: [candidate] }] } },
  ]) expect(JSON.stringify(publicRunData(raw))).not.toContain('secret-val')
})

it('production-mcp keeps operation parameters without treating lookalike gate data as a Run', () => {
  const parameters = { variantKey: 'fast', aspectRatio: '16:9' }
  const operation = { operationId: 'o', state: 'draft', candidate: { parameters: { ...parameters, key: 'secret-val' } } }
  const gates = [{ ...directionGate, directionCandidates: [{ key: 'secret-val', title: 'A', oneLiner: 'A shot' }] }]
  const reply = buildToolOutcome('nomi_read', { target: 'operation' }, { operation, gates })
  expect(reply.outcome).toHaveProperty('operation.candidate.parameters', { ...parameters, key: 'secret-val' })
  expect(reply.outcome).not.toHaveProperty('gates.0.directionCandidates.0.key')
})

it('keeps authored shapes intact while omitting supplier URL and local path fields in receipts', () => {
  const prose = '参考图 https://example.com/ref.png?key=abc123def456，气氛关键词 token: 夜景，慢推。'
  const candidate = { prompt: prose, key: 'author-key', token: 'night', parameters: { token: 'night', key: { key: prose } } }
  const contractHash = 'abcdef0123456789'.repeat(4)
  const signed = 'https://supplier.example/render?signature=fixture-secret'
  const privatePath = '/home/fixture/private.mp4'
  const key = ['sk', 'fixture', '0123456789abcdef'].join('-')
  const error = `Failed ${key} ${privatePath} ${signed}，请重试。`
  const reply = buildToolOutcome('nomi_read', { target: 'operation' }, {
    operation: { candidate, plan: { key: prose, token: 'night' }, draft: { title: prose, token: 'night' }, contract: { contractHash, prompt: prose, parameters: candidate.parameters }, shots: [{ title: prose, candidate }] },
    shots: { shots: [{ sceneOneLiner: prose }], anchorChips: [{ label: prose }] },
    result: { providerUrl: signed, outputUrl: signed, localPath: privatePath, path: privatePath, error, retryReason: error },
  })
  expect(reply.outcome).toMatchObject({
    operation: { candidate, plan: { key: prose, token: 'night' }, draft: { title: prose, token: 'night' }, contract: { contractHash, prompt: prose, parameters: candidate.parameters }, shots: [{ title: prose, candidate }] },
    shots: { shots: [{ sceneOneLiner: prose }], anchorChips: [{ label: prose }] },
    result: { error: expect.stringContaining('，请重试。'), retryReason: expect.stringContaining('，请重试。') },
  })
  for (const field of ['providerUrl', 'outputUrl', 'localPath', 'path']) expect(reply.outcome).not.toHaveProperty(`result.${field}`)
  for (const secret of [signed, privatePath, key]) expect(JSON.stringify(reply)).not.toContain(secret)
})

it('production-mcp never echoes a credential, URL or path as a selectable direction', async () => {
  const safe = { key: 'dir-2', title: 'Studio', oneLiner: 'Close-ups' }
  for (const key of ['sk-1234567890abcdef', 'sk-short', path, windows, 'https://example.org/private', { value: 'secret-val' }]) {
    const directionCandidates = [{ ...safe, key }, { ...safe, apiKey: 'secret-val', nested: { key: 'secret-val' } }]
    const raw = { ...runIds, gates: [{ ...directionGate, directionCandidates, decidedChoiceKey: key }] }
    const frame = await readProduction(async () => raw)
    const decision = buildToolOutcome('nomi_run_gate', { action: 'decide', gateId: directionGate.gateId, choiceKey: key }, raw)
    expect(JSON.stringify([publicRunData(raw), frame, decision])).not.toContain(JSON.stringify(key))
    expect(JSON.stringify(frame)).not.toContain('secret-val')
    expect(frame).toMatchObject({ result: { structuredContent: {
      nomiRunData: { gates: [{ directionCandidates: [safe] }] },
      nomiRun: { gate: { candidates: [safe] } }, nomiOutcome: { directionCandidates: [safe] },
    } } })
  }
})

it('keeps protocol error identity separate from list guidance', async () => {
  expect(await wire('unknown_tool', {})).toMatchObject({
    error: { code: -32602, message: '未知工具: unknown_tool', data: { nextAction: expect.stringContaining('tools/list') } },
  })
  for (const name of [path, windows, 'sk-1234567890abcdef']) {
    const frame = await wire(name, {})
    expect(JSON.stringify(frame)).not.toMatch(leak)
  }
})

it('publishes only safe prompt identifiers and does not echo a failing resource backend', async () => {
  for (const [method, params] of [
    ['prompts/get', { name: path }],
    ['prompts/get', { name: 'sk-1234567890abcdef' }],
    ['resources/read', { uri: 'nomi-skill://demo/v1/' + 'a'.repeat(64) }],
  ] as const) {
    const frame = await new Promise<unknown>(resolve => {
      const protocol = createMcpProtocol({
        send(value) { resolve(value); protocol.dispose() },
        getLocale: () => 'en', isAppOpen: () => true,
        invoke: async action => {
          if (action === 'skills.list') return { skills: [] }
          throw new Error(trace)
        },
      })
      protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method, params })
    })
    const list = method === 'prompts/get' ? 'prompts/list' : 'resources/list'
    expect(frame).toMatchObject({ error: { code: -32602, message: expect.stringContaining(list) } })
    expect(JSON.stringify(frame)).not.toMatch(leak)
  }
})

it('distinguishes absent choices from rejected values, including nested discriminators', () => {
  const input = z.strictObject({
    rows: z.array(z.discriminatedUnion('mode', [
      z.strictObject({ mode: z.literal('create') }),
      z.strictObject({ mode: z.literal('revise') }),
    ])),
    scope: schema.shape.scope,
  })
  const args = { rows: [{ mode: 'creat' }, {}] }
  const issues = input.safeParse(args).error!.issues
  expect(issuesFromZod(issues, args)).toMatchObject([
    { path: 'rows.0.mode', kind: 'not_allowed', nearest: 'create', allowed: ['create', 'revise'] },
    { path: 'rows.1.mode', kind: 'missing', allowed: ['create', 'revise'] },
    { path: 'scope', kind: 'missing', allowed: ['full', 'selection'] },
  ])
  expect(issuesFromZod(issues, undefined).every(issue => issue.kind === 'not_allowed')).toBe(true)
})

it('retains both missing fields in the handshake canvas call', async () => {
  const frame = await wire('nomi_canvas_edit', { action: 'add_nodes', nodes: [] })
  expect(frame).toMatchObject({ result: {
    isError: true, structuredContent: { nomiOutcome: { errorCode: 'capability_input_invalid' } },
    content: [{ type: 'text', text: expect.stringMatching(/(?=.*operation)(?=.*leaseHandle)/s) }],
  } })
  expect(JSON.stringify(frame)).not.toMatch(leak)
})

it('retains safe paths when a sibling issue has a private key or a raw validator code', () => {
  const result = z.object({ rows: z.array(z.strictObject({ mode: z.enum(['a', 'b']) })) })
    .safeParse({ rows: [{ mode: 'c', [path]: trace }] })
  expect(result.success).toBe(false)
  expect.assertions(4)
  try { throwInputInvalid(result.error) } catch (error) {
    expect((error as Error).message).toContain('rows.0.mode')
    expect(JSON.stringify(error)).not.toMatch(leak)
    expect((error as Error).message).not.toMatch(leak)
  }
})

it('keeps unclassified evidence separate from advice and rejects private diagnostics inside receipts', () => {
  const legacy = mcp(new Error('POST http://localhost:8000/v2/tasks failed: 418'))
  expect(legacy.outcome).toMatchObject({
    message: 'POST http://localhost:8000/v2/tasks failed: 418', recoveryActions: [], nextAction: expect.stringMatching(/do not resubmit/i),
  })
  const endpoint = 'http://127.0.0.1:9000/v1/tasks'
  for (const upstreamMsg of [trace, path, validator, 'sk-1234567890abcdef']) {
    const unsafe = encodeStructuredErrorMessage({ url: 'https://relay.example.com/v1/tasks', upstreamMsg }, 'Request failed')
    expect(mcp(new Error(unsafe)).outcome.message).toBe('Request failed')
  }
  for (const url of [endpoint + '?token=secret-value', endpoint + path, 'https://user:secret-value@example.com/v1/tasks']) {
    const unsafe = encodeStructuredErrorMessage({ url, upstreamMsg: trace, stack: windows }, 'Provider request failed')
    for (const msg of [unsafe, 'POST ' + url + ' failed']) {
      const serialized = JSON.stringify(mcp(new Error(msg)))
      expect(serialized).not.toMatch(leak)
      expect(serialized).not.toContain('secret-value')
      expect(serialized).not.toContain(VENDOR_ERROR_IPC_MARKER)
    }
  }
})

it('keeps the Resident artifact failure and advice together without filesystem details', () => {
  const code = 'capability_execution_failed'
  const advice = surfacePortFailureAdvice({ code })
  const failure = laneFailureFromDecision({ toolName: 'make_artifact', code, message: trace,
    fallbackCode: 'capability_unsupported', nextAction: 'Check the action.', advice })
  expect(renderLaneToolFailure(failure)).toBe('The action could not be completed.\nNext: Review the failure and the current result before deciding whether to retry.')
})

it('keeps a path refusal actionable without the attempted absolute path', () => {
  const readOutside = () => containPath(path, '/tmp/nomi-project')
  expect(readOutside).toThrow(/outside this project or its permitted read-only Skill packages/)
  expect(readOutside).toThrow(/relative to the project root/)
  expect(readOutside).not.toThrow(leak)
})

it('returns safe before_tool feedback verbatim and keeps diagnostics private', async () => {
  const feedback = 'Ask the user to reopen this project before writing.'
  expect(await boundary().prepare('write_script', {}, fail(new Error(feedback)))).toBe(feedback)
  for (const reason of [path, validator, trace, windows, 'sk-1234567890abcdef']) {
    const result = await boundary().prepare('write_script', {}, fail(new Error(reason)))
    expect(result).toMatch(/Next: /)
    expect(result).not.toMatch(leak)
  }
})
