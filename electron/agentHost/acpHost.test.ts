import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import type { ContentChunk, RequestPermissionRequest, ToolCall, ToolCallUpdate } from '@agentclientprotocol/sdk'
import { createAcpAgentHost } from './acpHost'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-acp-host-'))
  tempDirs.push(dir)
  return dir
}

const SDK_ENTRY_URL = pathToFileURL(path.resolve(process.cwd(), 'node_modules/@agentclientprotocol/sdk/dist/v1/stable/acp.js')).href
const MOCK_AGENT_SCRIPT = `
import fs from 'node:fs'
import { Readable, Writable } from 'node:stream'
import { agent, methods, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(SDK_ENTRY_URL)}

const failOnceFile = process.env.FAIL_ONCE_FILE
if (failOnceFile && !fs.existsSync(failOnceFile)) {
  fs.writeFileSync(failOnceFile, 'failed-once')
  process.exit(1)
}
const logFile = process.env.RECORD_LOG_FILE
const record = (entry) => { if (logFile) fs.appendFileSync(logFile, JSON.stringify(entry) + '\\n') }
record({ event: 'env', CODEX_CONFIG: process.env.CODEX_CONFIG ?? null, CODEX_PATH: process.env.CODEX_PATH ?? null })

const stream = ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin))
const conn = agent({ name: 'mock-acp-agent' })
  .onRequest(methods.agent.initialize, ({ params }) => {
    record({ event: 'initialize', clientCapabilities: params.clientCapabilities, clientInfo: params.clientInfo })
    return {
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
      agentInfo: { name: 'mock-acp', version: '1.0.0' },
    }
  })
  .onRequest(methods.agent.session.new, ({ params }) => {
    record({ event: 'session/new', cwd: params.cwd, mcpServers: params.mcpServers })
    return { sessionId: 'sess-1' }
  })
  .onRequest(methods.agent.session.load, ({ params }) => {
    record({ event: 'session/load', sessionId: params.sessionId, mcpServers: params.mcpServers })
    return {}
  })
  .onRequest(methods.agent.session.resume, ({ params }) => {
    record({ event: 'session/resume', sessionId: params.sessionId, mcpServers: params.mcpServers })
    return {}
  })
  .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
    await client.notify(methods.client.session.update, {
      sessionId: params.sessionId,
      update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking...' } },
    })
    await client.notify(methods.client.session.update, {
      sessionId: params.sessionId,
      update: { sessionUpdate: 'tool_call', toolCallId: 'tc-1', title: 'Generate frame', status: 'in_progress', kind: 'execute' },
    })
    const perm = await client.request(methods.client.session.requestPermission, {
      sessionId: params.sessionId,
      toolCall: { toolCallId: 'tc-1', status: 'in_progress' },
      options: [{ optionId: 'allow', name: 'Allow once', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }],
    })
    record({ event: 'permission', outcome: perm.outcome })
    // Emit >64 KB on stderr to prove the host drains stderr without pipe deadlock.
    await new Promise((resolve, reject) => process.stderr.write('x'.repeat(128 * 1024) + '\\n', (err) => err ? reject(err) : resolve()))
    // Simulate a long-running tool call exceeding the host's idleTimeoutMs (50ms).
    await new Promise((resolve) => setTimeout(resolve, 160))
    await client.notify(methods.client.session.update, {
      sessionId: params.sessionId,
      update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc-1', status: 'completed', rawOutput: { ok: true } },
    })
    await client.notify(methods.client.session.update, {
      sessionId: params.sessionId,
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done' } },
    })
    return { stopReason: 'end_turn' }
  })
  .onNotification(methods.agent.session.cancel, ({ params }) => {
    record({ event: 'session/cancel', sessionId: params.sessionId })
  })
  .connect(stream)

await conn.closed
`

function readLog(file: string): Array<Record<string, unknown>> {
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>)
}

afterEach(() => {
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('createAcpAgentHost (real stdio child process via @agentclientprotocol/sdk)', () => {
  it('completes handshake, injects single-place CODEX_CONFIG (with command/args/env/approve/600s/60s + catalog-derived prompts), skips duplicate mcpServers on Codex sessions, relays permission, streams updates, survives long tool call, retries once, and exits cleanly', async () => {
    const dir = makeTempDir()
    const agentFile = path.join(dir, 'mock-agent.mjs')
    const failOnceFile = path.join(dir, 'fail-once.flag')
    const logFile = path.join(dir, 'events.jsonl')
    fs.writeFileSync(agentFile, MOCK_AGENT_SCRIPT)

    const mcpServers = [{ name: 'nomi-acp', command: '/bin/echo', args: ['mcp'], env: [{ name: 'NOMI_MCP_CLIENT', value: 'nomi-acp' }] }]
    const toolCalls: ToolCall[] = []
    const toolUpdates: ToolCallUpdate[] = []
    const messages: ContentChunk[] = []
    const thoughts: ContentChunk[] = []
    const permissions: RequestPermissionRequest[] = []
    const states: string[] = []

    const host = createAcpAgentHost({
      agentId: 'codex',
      command: process.execPath,
      args: [agentFile],
      cwd: dir,
      codexPath: '/usr/local/bin/codex',
      env: { FAIL_ONCE_FILE: failOnceFile, RECORD_LOG_FILE: logFile },
      idleTimeoutMs: 50,
      resolveMcpServers: () => mcpServers,
      onToolCall: (call) => toolCalls.push(call),
      onToolCallUpdate: (update) => toolUpdates.push(update),
      onMessageChunk: (chunk) => messages.push(chunk),
      onThoughtChunk: (chunk) => thoughts.push(chunk),
      onPermissionRequest: async (req) => {
        permissions.push(req)
        await new Promise((resolve) => setTimeout(resolve, 80))
        return { outcome: { outcome: 'selected', optionId: 'allow' } }
      },
      onStateChange: (state) => states.push(state),
    })

    const init = await host.connect()
    expect(init.protocolVersion).toBe(1)
    expect(fs.existsSync(failOnceFile)).toBe(true)

    const created = await host.newSession(dir)
    expect(created.sessionId).toBe('sess-1')
    await host.loadSession('sess-1', dir)
    await host.resumeSession('sess-1', dir)

    const promptRes = await host.prompt({ sessionId: 'sess-1', prompt: [{ type: 'text', text: 'make a frame' }] })
    expect(promptRes.stopReason).toBe('end_turn')
    expect(host.activeToolCount).toBe(0)
    expect(host.pendingPermissionCount).toBe(0)
    expect(toolCalls.map((t) => t.toolCallId)).toEqual(['tc-1'])
    expect(toolUpdates.map((t) => t.status)).toEqual(['completed'])
    expect(thoughts[0]?.content).toEqual({ type: 'text', text: 'thinking...' })
    expect(messages[0]?.content).toEqual({ type: 'text', text: 'done' })
    expect(permissions).toHaveLength(1)

    await host.close()
    expect(states[0]).toBe('connecting')
    expect(states).toContain('ready')
    expect(states.at(-1)).toBe('closed')

    const events = readLog(logFile)
    const envEvent = events.find((e) => e.event === 'env')!
    expect(envEvent.CODEX_PATH).toBe('/usr/local/bin/codex')
    expect(JSON.parse(String(envEvent.CODEX_CONFIG))).toEqual({
      mcp_servers: {
        'nomi-acp': {
          command: '/bin/echo',
          args: ['mcp'],
          env: { NOMI_MCP_CLIENT: 'nomi-acp' },
          startup_timeout_sec: 60,
          tool_timeout_sec: 600,
          default_tools_approval_mode: 'approve',
          tools: {
            nomi_operation_cancel: { approval_mode: 'prompt' },
            nomi_run_cancel: { approval_mode: 'prompt' },
          },
        },
      },
    })
    const initEvent = events.find((e) => e.event === 'initialize')!
    expect(initEvent.clientCapabilities).toEqual({
      auth: { terminal: false },
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
    })
    expect(events.find((e) => e.event === 'session/new')?.mcpServers).toEqual([])
    expect(events.find((e) => e.event === 'session/load')?.mcpServers).toEqual([])
    expect(events.find((e) => e.event === 'session/resume')?.mcpServers).toEqual([])
    expect(events.find((e) => e.event === 'permission')?.outcome).toEqual({ outcome: 'selected', optionId: 'allow' })
    expect(events.some((e) => e.event === 'session/cancel')).toBe(true)
  })
})
