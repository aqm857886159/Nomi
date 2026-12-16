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
import { laneFailureFromDecision } from '../shared/agentLane/laneFailureFromDecision'
import { laneToolFailureToRpc, renderLaneToolFailure } from '../shared/agentLane/laneToolContract'
import { createMcpProtocol, validateToolArguments } from './mcpProtocol'
import { buildToolErrorOutcome, buildToolOutcome, buildCanonicalMcpToolResult } from './mcpToolResults'
import { rpcErrorFromPayload, rpcErrorWirePayload } from './mcpRpcError'
import { RpcError } from './rpcError'
import { canvasReadRpcError } from './canvasReadPublicError'
import { ProjectLeaseExpiredError, ProjectLeaseRevokedError } from './projectLease'
import { localConfirmationRefusal } from './mcpElicitation'
import { generationDenialOutcome } from './mcpGateConfirmation'
import { handleTrustDowngrade } from './mcpTrustDowngrade'

const path = '/Users/fixture/private.json'
const windows = 'C:\\Users\\fixture\\secret'
const trace = 'TypeError: bad state at ' + path + '\n    at Object.run (worker.ts:4:2)'
const validator = 'AJV data/shots/0 must be string'
const badDetails = { stack: trace, issues: [{ field: 'shots.0.mode', reason: 'invalid_enum_value', expected: validator, hint: windows }] }
const invalid = Object.assign(new Error(validator), { code: 'capability_input_invalid', details: badDetails })
const schema = z.object({ scope: z.enum(['full', 'selection']), count: z.number() }).strict()
const jsonSchema = {
  type: 'object', properties: { scope: { enum: ['full', 'selection'] }, count: { type: 'number' } },
  required: ['scope', 'count'], additionalProperties: false,
}
const valid = { scope: 'full', count: 1 }
const zod = schema.safeParse({ ...valid, scope: 'foo' }).error!
const custom = z.string().refine(() => false, 'ZodError: Expected string, received object').safeParse('x').error!
const rpc = new RpcError(trace, 400, { code: 'capability_input_invalid', nextAction: validator, details: badDetails })
const leak = /Zod(?:Error)?\b|\bAJV\b|JSON[- ]?Schema|TypeError|SyntaxError|ENOENT|\bstack\b|\bat Object\.|worker\.ts|Expected .+?received |Invalid input: expected |invalid_enum_value|invalid_type|JSONType|unrecognized_keys|must (?:match|have required property|NOT have additional properties)|data[^ ]* must be|data\/shots|\/Users\/|C:\\|private\.json|sk-1234567890abcdef|Received arguments:/
const spec = (execute: LaneToolDescriptor['execute']): LaneToolDescriptor => ({
  contractId: 'document.read', name: 'read_script', description: 'Read the script.', promptSnippet: 'Read the script.',
  describe: { does: '', useWhen: '', notWhen: '', params: '' },
  examples: [], nextAction: 'none', effect: 'read', schema, execution: { timeoutMs: 5000 }, execute,
})
function boundary() {
  return createLaneToolInputBoundary({
    failures: createLaneRepeatedFailureTracker(), turn: { isOver: () => false, end: () => {} }, specs: [],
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
const denied = { code: 'human_approval_required', nextAction: 'nomi://settings/automation', capability: 'gate_decide' }
const decision = () => laneFailureFromDecision({
  toolName: 'read_script', code: 'capability_execution_failed', message: trace, nextAction: validator,
  fallbackCode: 'tool_execution_failed', diagnostics: [{ path, code: 'invalid_enum_value', message: trace }],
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
  ['Lane permission', () => lane(valid, async () => ({ ok: false, failure: { code: 'human_approval_required', message: 'User approval required.', nextAction: 'Wait for the user.' } })), /Wait for the user/],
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
