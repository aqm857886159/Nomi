import { spawn, type ChildProcessByStdio } from 'node:child_process'; import { Writable, type Readable as NodeReadable, type Writable as NodeWritable } from 'node:stream'
import { PROTOCOL_VERSION, client, methods, ndJsonStream, type ClientConnection, type ContentChunk, type InitializeResponse, type McpServer, type PromptRequest, type PromptResponse, type RequestPermissionRequest, type RequestPermissionResponse, type SessionNotification, type ToolCall, type ToolCallUpdate } from '@agentclientprotocol/sdk'; import { ignoreExpectedError } from '../shared/expectedError'; import { CODEX_STARTUP_TIMEOUT_SEC, CODEX_TOOL_TIMEOUT_SEC } from '../capabilityCore/mcpConfig'; import { deriveCodexToolApprovals } from '../capabilityCore/mcpToolCatalog'; import type { AcpHostState } from '../shared/agentHost/acpHostContracts'; import { resolveSpawnCommand } from './localAgentDiscovery'

export type { AcpHostState }
export type AcpPermissionHandler = (request: RequestPermissionRequest) => Promise<RequestPermissionResponse>
export type AcpHostOptions = {
  agentId: string; command: string; args?: readonly string[]; cwd: string; env?: Readonly<Record<string, string | undefined>>
  codexPath?: string | null; clientVersion?: string; idleTimeoutMs?: number
  resolveMcpServers: () => Promise<McpServer[]> | McpServer[]
  onPermissionRequest: AcpPermissionHandler; onToolCall?: (call: ToolCall) => void; onToolCallUpdate?: (update: ToolCallUpdate) => void
  onMessageChunk?: (chunk: ContentChunk) => void; onThoughtChunk?: (chunk: ContentChunk) => void
  onUpdate?: (notification: SessionNotification) => void; onStateChange?: (state: AcpHostState) => void
}
type Child = ChildProcessByStdio<NodeWritable, NodeReadable, NodeReadable>

/** Owner of agent-host.permission-relay: forwards agent-owned permission requests verbatim without spending authority. */
export const relayAcpPermissionRequest = (request: RequestPermissionRequest, handler: AcpPermissionHandler): Promise<RequestPermissionResponse> => handler(request)

const CODEX_MCP_DEFAULTS = {
  startup_timeout_sec: CODEX_STARTUP_TIMEOUT_SEC,
  tool_timeout_sec: CODEX_TOOL_TIMEOUT_SEC,
  default_tools_approval_mode: 'approve',
} as const

function buildCodexMcpEntries(servers: readonly McpServer[]): Record<string, Record<string, unknown>> {
  const tools = deriveCodexToolApprovals()
  const entries: Record<string, Record<string, unknown>> = {}
  for (const server of servers) {
    if (!('command' in server)) continue
    entries[server.name] = {
      command: server.command,
      args: [...server.args],
      env: Object.fromEntries((server.env ?? []).map((item) => [item.name, item.value])),
      ...CODEX_MCP_DEFAULTS,
      ...(Object.keys(tools).length > 0 ? { tools } : {}),
    }
  }
  return entries
}

function buildSpawnEnv(opts: AcpHostOptions, codexMcpServers?: readonly McpServer[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...opts.env }
  if (opts.codexPath) env.CODEX_PATH = opts.codexPath
  if (opts.agentId === 'codex' && codexMcpServers?.length) {
    const entries = buildCodexMcpEntries(codexMcpServers)
    if (Object.keys(entries).length > 0) {
      let existing: Record<string, unknown> = {}
      if (env.CODEX_CONFIG) {
        try {
          const parsed: unknown = JSON.parse(env.CODEX_CONFIG)
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) existing = parsed as Record<string, unknown>
        } catch {
          existing = {}
        }
      }
      const prevServers = existing.mcp_servers && typeof existing.mcp_servers === 'object' && !Array.isArray(existing.mcp_servers)
        ? existing.mcp_servers as Record<string, unknown>
        : {}
      env.CODEX_CONFIG = JSON.stringify({ ...existing, mcp_servers: { ...prevServers, ...entries } })
    }
  }
  return env
}

function ownedReadable(nodeStream: NodeReadable): ReadableStream<Uint8Array> {
  let closed = false
  const settle = (finish: () => void) => { if (!closed) { closed = true; try { finish() } catch (err) { ignoreExpectedError('acp-stdout-settle', err) } } }
  return new ReadableStream<Uint8Array>({
    start(c) {
      nodeStream.on('data', (chunk: Buffer) => { if (!closed) { c.enqueue(chunk); if ((c.desiredSize ?? 1) <= 0) nodeStream.pause() } })
      nodeStream.on('end', () => settle(() => c.close()))
      nodeStream.on('error', (err) => settle(() => c.error(err)))
      nodeStream.pause()
    },
    pull() { if (!closed) nodeStream.resume() },
    cancel() { closed = true; nodeStream.destroy() },
  })
}

function terminateAcpChildTree(child: Child): void {
  if (!child.pid || child.killed) return
  if (process.platform === 'win32') { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).unref(); return }
  try { process.kill(-child.pid, 'SIGTERM') } catch { try { child.kill('SIGTERM') } catch { /* exited */ } }
}

/** Owner of agent-host.external-session: manages one ACP v1 child process, mcpServers replay, and AionUi reliability. */
export function createAcpAgentHost(opts: AcpHostOptions) {
  let child: Child | null = null, conn: ClientConnection | null = null, initResponse: InitializeResponse | null = null
  let activeSessionId: string | null = null, closed = false, pendingPermissions = 0, idleTimer: ReturnType<typeof setTimeout> | null = null
  const activeTools = new Set<string>(), setState = (state: AcpHostState) => opts.onStateChange?.(state)
  const clearIdle = () => { if (idleTimer) { clearTimeout(idleTimer); idleTimer = null } }, isWaiting = () => activeTools.size > 0 || pendingPermissions > 0
  const touchIdle = () => {
    clearIdle()
    if (opts.idleTimeoutMs && !isWaiting() && conn) idleTimer = setTimeout(() => { if (!isWaiting()) conn?.close(new Error('idle-timeout')) }, opts.idleTimeoutMs)
  }
  const teardownChild = async (): Promise<void> => {
    clearIdle(); activeTools.clear(); const proc = child; child = null
    const prev = conn; conn = null; try { prev?.close() } catch { /* ignore */ }
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) return
    const done = new Promise<void>((resolve) => proc.once('exit', () => resolve()))
    terminateAcpChildTree(proc)
    await Promise.race([done, new Promise<void>((resolve) => setTimeout(resolve, 1_500))])
    if (proc.exitCode === null && proc.signalCode === null) try { proc.kill('SIGKILL') } catch { /* ignore */ }
  }
  const openOnce = async (): Promise<InitializeResponse> => {
    const codexMcpServers = opts.agentId === 'codex' ? await opts.resolveMcpServers() : undefined
    const env = buildSpawnEnv(opts, codexMcpServers), launch = resolveSpawnCommand(opts.command, opts.args ?? [], process.platform, env)
    const proc = spawn(launch.command, launch.args, { cwd: opts.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' })
    child = proc; proc.stdin.on('error', () => { /* child exited before stdin flush */ }); proc.stderr.resume()
    const exited = new Promise<void>((resolve) => proc.once('exit', () => resolve())), spawnError = new Promise<never>((_, reject) => proc.once('error', reject))
    const stream = ndJsonStream(Writable.toWeb(proc.stdin) as WritableStream<Uint8Array>, ownedReadable(proc.stdout))
    const activeConn = client({ name: 'nomi-acp' })
      .onNotification(methods.client.session.update, ({ params }) => {
        const u = params.update
        if (u.sessionUpdate === 'tool_call') {
          if (!u.status || u.status === 'pending' || u.status === 'in_progress') activeTools.add(u.toolCallId); else activeTools.delete(u.toolCallId); opts.onToolCall?.(u)
        } else if (u.sessionUpdate === 'tool_call_update') {
          if (u.status === 'completed' || u.status === 'failed') activeTools.delete(u.toolCallId); else if (u.status === 'pending' || u.status === 'in_progress') activeTools.add(u.toolCallId); opts.onToolCallUpdate?.(u)
        } else if (u.sessionUpdate === 'agent_message_chunk') opts.onMessageChunk?.(u); else if (u.sessionUpdate === 'agent_thought_chunk') opts.onThoughtChunk?.(u)
        opts.onUpdate?.(params); touchIdle()
      })
      .onRequest(methods.client.session.requestPermission, async ({ params }) => {
        pendingPermissions += 1; clearIdle()
        try { return await relayAcpPermissionRequest(params, opts.onPermissionRequest) } finally { pendingPermissions -= 1; touchIdle() }
      }).connect(stream)
    conn = activeConn
    void activeConn.closed.then(() => { if (conn === activeConn) { clearIdle(); if (!closed) setState('disconnected') } })
    const init = await Promise.race([
      activeConn.agent.request(methods.agent.initialize, { protocolVersion: PROTOCOL_VERSION, clientCapabilities: {}, clientInfo: { name: 'nomi-acp', version: opts.clientVersion ?? '1.0.0' } }),
      spawnError, exited.then(() => { throw new Error('acp-process-exited-before-initialize') }),
    ])
    initResponse = init; setState('ready'); return init
  }
  const requireConn = () => { if (!conn) throw new Error('acp-host-not-connected'); return conn }
  const sessionMcpServers = async () => (opts.agentId === 'codex' ? [] : await opts.resolveMcpServers())
  return {
    async connect(): Promise<InitializeResponse> {
      setState('connecting'); let lastError: unknown
      for (let attempt = 0; attempt < 2; attempt += 1) { try { return await openOnce() } catch (err) { lastError = err; await teardownChild(); if (closed) break } }
      setState('error'); throw lastError instanceof Error ? lastError : new Error(String(lastError))
    },
    get initializeResponse() { return initResponse }, get activeToolCount() { return activeTools.size }, get pendingPermissionCount() { return pendingPermissions },
    async authenticate(methodId = 'chat-gpt') { return await requireConn().agent.request(methods.agent.authenticate, { methodId }) },
    async newSession(cwd = opts.cwd) { const res = await requireConn().agent.request(methods.agent.session.new, { cwd, mcpServers: await sessionMcpServers() }); activeSessionId = res.sessionId; return res },
    async loadSession(sessionId: string, cwd = opts.cwd) { const res = await requireConn().agent.request(methods.agent.session.load, { sessionId, cwd, mcpServers: await sessionMcpServers() }); activeSessionId = sessionId; return res },
    async resumeSession(sessionId: string, cwd = opts.cwd) { const res = await requireConn().agent.request(methods.agent.session.resume, { sessionId, cwd, mcpServers: await sessionMcpServers() }); activeSessionId = sessionId; return res },
    async prompt(params: PromptRequest, options?: { cancellationSignal?: AbortSignal }): Promise<PromptResponse> { touchIdle(); try { return await requireConn().agent.request(methods.agent.session.prompt, params, options) } finally { clearIdle() } },
    async cancel(sessionId = activeSessionId) { if (sessionId && conn) await conn.agent.notify(methods.agent.session.cancel, { sessionId }) },
    async close() { closed = true; try { if (activeSessionId && conn) { await conn.agent.notify(methods.agent.session.cancel, { sessionId: activeSessionId }); await new Promise<void>((r) => setTimeout(r, 50)) } } catch (err) { ignoreExpectedError('acp-close-cancel', err) } await teardownChild(); setState('closed') },
  }
}
