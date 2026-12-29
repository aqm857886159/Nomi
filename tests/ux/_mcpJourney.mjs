import { makeTempDir } from '../../scripts/_test-temp.mjs'
// Shared infra for real-process MCP journeys — the ONE spawn/framing/teardown/mock-vendor implementation
// (P1: no copy-paste) driven by the L1/L2 MCP journeys and production-mcp-journey.e2e.mjs, plus
// any future real-transport MCP test. Client-specific differences (initialize capabilities, clientInfo,
// extra env) are options on spawnMcpStdioClient; error semantics come in two shapes — callTool (returns
// raw, isError inspectable) and callToolOrThrow (throws on isError) — so both call sites stay clean.
//
// NOT reused by packaged-mcp-smoke.e2e.mjs, on purpose: that test boots the PACKAGED node launcher
// (`Nomi Helper` + mcpNodeLauncher.js under ELECTRON_RUN_AS_NODE, with per-client HMAC origin proofs) to
// prove the release launcher's signing path — a materially different spawn than this module's
// `electron <repoRoot>` stdio server, and its whole point. Folding it in would add a launcher-vs-electron
// mode switch here for no dedup benefit, so it keeps its own small framing.
//
// Transport under test = the REAL in-Electron MCP stdio server: `electron <repoRoot>` with
// NOMI_MCP_STDIO=1. That process is genuinely headless (no window, app.dock.hide, disk gateway) and
// speaks real newline-delimited JSON-RPC 2.0 over stdio — the exact framing mcpProtocol.ts implements.
// It is the same real-process transport production-mcp-journey uses; see the journey headers for
// why this (not the bare-Node mcpNodeLauncher wrapper) is the faithful path for the headless transport:
// the launcher always ensures a *GUI* app instance, whereas this one is the real disk-gateway process.
// Spend is NOT reachable from either without a main-process approval receipt — the client-asserted
// spend door was deleted 2026-09-11 (see electron/capabilityCore/spendDoorSingleOwner.test.ts).
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { withLinuxNoSandbox, prepareCredentialSource, CREDENTIAL_STORAGE_MODULE } from './_launchApp.mjs'
import { assertFreshBuild } from '../../scripts/package-build-stamp.mjs'
export { packagedMcpRuntime } from './_packagedMcpRuntime.mjs'

const require = createRequire(import.meta.url)
export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** The stdio server runs the compiled dist-electron build: refuse a missing or stale build (build stamp, same gate as launchNomiApp). */
export function assertBuilt() {
  assertFreshBuild(repoRoot)
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Seed a verified MCP client identity for an isolated capability dir: ensure the capability-core
 * bearer token exists (the headless stdio server never mints one — only the GUI app's ensureToken
 * does), then derive the same HMAC proof `signMcpClient` computes (security.ts:139-146,
 * context `nomi-mcp-client:v1:<client>`). Returns the env pair the startup gate
 * (createMcpConnectionContext, called by the RPC server) requires — without it every
 * journey dies at initialize with "A verified MCP client connection is required" (audit E-02,
 * docs/research/2026-09-02-mcp-editing-chain-audit.md). Never overwrites an existing token, so
 * journeys sharing the capability dir with a live GUI instance keep the GUI-minted token.
 */
export function seedMcpClientIdentityEnv(capabilityDir, client = 'claude') {
  const tokenPath = path.join(capabilityDir, 'token')
  let token = ''
  try { token = fs.readFileSync(tokenPath, 'utf8').trim() } catch { /* not seeded yet */ }
  if (!token) {
    token = crypto.randomBytes(24).toString('hex')
    fs.mkdirSync(capabilityDir, { recursive: true })
    fs.writeFileSync(tokenPath, token, { encoding: 'utf8', mode: 0o600 })
  }
  const proof = crypto.createHmac('sha256', token).update(`nomi-mcp-client:v1:${client}`).digest('base64url')
  return { NOMI_MCP_CLIENT: client, NOMI_MCP_CLIENT_PROOF: proof }
}

/**
 * 冷机上第一次起 Electron 的预算。CI 的 Linux 机器实测 9.5 秒（同一条走查里第二次起只要 1.5 秒），
 * 所以哪条走查排在一片的最前面，哪条就吃到这 9.5 秒；预算跟着「进程还没开口」走，不跟着走查的排位走。
 * 进程起不来不会等满：子进程一退出，在等的问立刻失败。
 */
export const MCP_COLD_START_BUDGET_MS = 60_000

/**
 * Spawn the real in-Electron MCP stdio server (headless) and return a JSON-RPC client.
 * The client:
 *   · declares the given `capabilities` at initialize (default: elicitation, so plan/spend confirmations
 *     route to chat; the Production-Run sibling passes the io.modelcontextprotocol/ui extension instead), and
 *   · attaches _meta.progressToken on long calls (so notifications/progress frames are emitted),
 *   · auto-accepts every server→client elicitation/create (records elicitationUsed), and
 *   · buffers notifications/progress per progressToken (records progressNotifs).
 *
 * env is fully isolated: caller passes settingsDir / userDataDir / projectsDir / capabilityDir, plus an
 * optional `env` bag merged over the base isolation env (the sibling adds NOMI_E2E_PRODUCTION_FIXTURE).
 * The base env always carries a verified client identity (seedMcpClientIdentityEnv, default 'claude') —
 * the production binding refuses to start without one — and the `env` bag can override the pair for
 * journeys that pin a different registered client (both mcp-generation journeys pin 'codex').
 * No spend escape hatch exists for these journeys to set: paid generation is released only by the
 * main-process receipt gate (productionRun/productionRunApprovalReceipt.ts createGateApprovalOwner).
 */
function readLiveMcpHttpPort(capabilityDir) {
  try {
    const endpoint = JSON.parse(fs.readFileSync(path.join(capabilityDir, 'mcp-http.json'), 'utf8'))
    if (!Number.isInteger(endpoint?.port) || endpoint.port <= 0 || !Number.isInteger(endpoint?.pid) || endpoint.pid <= 0) return null
    process.kill(endpoint.pid, 0)
    return endpoint.port
  } catch {
    return null
  }
}

export function spawnMcpStdioClient({
  settingsDir, userDataDir, projectsDir, capabilityDir, clientInfo, capabilities, env, captureStderr = false,
  tracePath, elicitationAction = 'accept', syntheticCredentialStorage, runtime = null,
}) {
  if (!runtime) assertBuilt()
  const selectedRuntime = runtime || {
    command: require('electron'),
    args: withLinuxNoSandbox([repoRoot, '--disable-gpu']),
    cwd: repoRoot,
    env: {},
  }
  const credential = prepareCredentialSource({
    args: selectedRuntime.args, env: { ...(selectedRuntime.env || {}), ...(env || {}) },
    isolate: true, userDataDir, settingsDir, explicit: syntheticCredentialStorage,
  })
  // Packaged helper is a Node transport to the GUI owner; it never opens safeStorage itself.
  const nodeTransport = credential.env.ELECTRON_RUN_AS_NODE === '1'
  const explicitHttpPort = Object.hasOwn(credential.env, 'NOMI_MCP_HTTP_PORT') || Object.hasOwn(selectedRuntime.env || {}, 'NOMI_MCP_HTTP_PORT')
  const discoveredHttpPort = !explicitHttpPort && capabilityDir ? readLiveMcpHttpPort(capabilityDir) : null
  const child = spawn(selectedRuntime.command, nodeTransport ? selectedRuntime.args : ['-r', CREDENTIAL_STORAGE_MODULE, ...credential.args], {
    cwd: selectedRuntime.cwd || repoRoot,
    env: {
      ...process.env,
      ...(selectedRuntime.env || {}),
      NOMI_E2E: '1',
      NOMI_E2E_ALLOW_MULTI_INSTANCE: '1',
      NOMI_MCP_STDIO: '1',
      // 服务端日志必须镜到 stderr：stdout 整条给了 JSON-RPC，stderr 是它唯一能说话的地方，
      // 而 `mirrorToStderr` 在打包形态下默认只落盘（盘在运行器里，没人看得到）。
      NOMI_LOG_STDERR: '1',
      NOMI_SETTINGS_DIR: settingsDir,
      NOMI_ELECTRON_USER_DATA_DIR: userDataDir,
      NOMI_PROJECTS_DIR: projectsDir,
      NOMI_CAPABILITY_DIR: capabilityDir,
      ...(discoveredHttpPort ? { NOMI_MCP_HTTP_PORT: String(discoveredHttpPort) } : {}),

      ...seedMcpClientIdentityEnv(capabilityDir),
      ...credential.env,
      ...(nodeTransport ? { NOMI_MCP_APP_COMMAND: process.execPath, NOMI_MCP_APP_ARGS: JSON.stringify([path.join(repoRoot, 'tests/ux/_packagedCredentialOwner.mjs'), credential.env.NOMI_MCP_APP_COMMAND, ...JSON.parse(credential.env.NOMI_MCP_APP_ARGS || '[]')]) } : {}),
    },
    stdio: ['pipe', 'pipe', captureStderr ? 'pipe' : 'inherit'],
  })

  const pending = new Map()
  let seq = 0
  // 进程开口之前发出去的问，等的是「进程起来 + 应答」，不是应答本身。调用方写的 4–10 秒只约束应答；
  // 起进程的时间另有预算，由这里统一给，调用方不用各自猜。
  let serverHasSpoken = false
  // Progress frames observed per progressToken (token → count). elicitation acceptance counter.
  const progressByToken = new Map()
  let elicitationCount = 0
  const urlElicitations = []
  const elicitationCompletions = []
  let childExit = null
  let stderrText = ''
  const messages = []
  if (tracePath) {
    fs.mkdirSync(path.dirname(tracePath), { recursive: true })
    fs.writeFileSync(tracePath, '', 'utf8')
  }
  function trace(direction, frame) {
    if (!tracePath) return
    fs.appendFileSync(tracePath, `${JSON.stringify({ at: new Date().toISOString(), direction, frame })}\n`, 'utf8')
  }

  // Transport died (spawn error or the child exited) → reject every in-flight RPC instead of leaving it to
  // time out. This is why pending stores `reject` alongside `resolve`/`timer`.
  function failPending(error) {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer)
      pending.delete(id)
      entry.reject(error)
    }
  }
  child.on('error', (error) => { failPending(error instanceof Error ? error : new Error(String(error))) })
  child.on('exit', (code, signal) => {
    childExit = { code, signal }
    failPending(new Error(`MCP stdio server exited: code=${code} signal=${signal}`))
  })
  if (captureStderr) child.stderr.on('data', (chunk) => { stderrText += String(chunk) })

  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const text = line.trim()
    if (!text.startsWith('{')) return
    let msg
    try { msg = JSON.parse(text) } catch { return }
    serverHasSpoken = true
    messages.push(msg)
    trace('in', msg)
    // Server→client request: elicitation/create → auto-accept (headless test authorization).
    if (msg.method === 'elicitation/create' && msg.id != null) {
      elicitationCount += 1
      // URL mode (spec 2025-11-25 §URL Mode): the client only consents to opening the URL — the
      // reply carries NO content, and the out-of-band work is the caller's to drive. We record the
      // request so the journey can act as the "user in the browser".
      const isUrlMode = msg.params?.mode === 'url'
      if (isUrlMode) urlElicitations.push({ ...msg.params })
      const action = elicitationAction === 'decline' ? 'decline' : 'accept'
      const result = isUrlMode
        ? { action }
        : (action === 'decline' ? { action, content: { confirm: false } } : { action, content: { confirm: true } })
      const frame = { jsonrpc: '2.0', id: msg.id, result }
      trace('out', frame)
      child.stdin.write(JSON.stringify(frame) + '\n')
      return
    }
    // Server→client notification: the out-of-band URL interaction finished.
    if (msg.method === 'notifications/elicitation/complete' && msg.params) {
      elicitationCompletions.push(String(msg.params.elicitationId))
      return
    }
    // Server→client notification: progress frame → tally per token.
    if (msg.method === 'notifications/progress' && msg.params) {
      const token = String(msg.params.progressToken)
      progressByToken.set(token, (progressByToken.get(token) || 0) + 1)
      return
    }
    if (msg.id != null && pending.has(msg.id)) {
      const { resolve, timer } = pending.get(msg.id)
      clearTimeout(timer)
      pending.delete(msg.id)
      resolve(msg)
    }
  })

  function rpc(method, params, timeoutMs = 30_000, meta) {
    const id = (seq += 1)
    return new Promise((resolve, reject) => {
      const budgetMs = serverHasSpoken ? timeoutMs : Math.max(timeoutMs, MCP_COLD_START_BUDGET_MS)
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`RPC timeout: ${method}`)) }, budgetMs)
      pending.set(id, { resolve, reject, timer })
      const outParams = meta ? { ...params, _meta: meta } : params
      const frame = { jsonrpc: '2.0', id, method, params: outParams }
      trace('out', frame)
      child.stdin.write(JSON.stringify(frame) + '\n')
    })
  }

  function notify(method, params = {}) {
    const frame = { jsonrpc: '2.0', method, params }
    trace('out', frame)
    child.stdin.write(`${JSON.stringify(frame)}\n`)
  }

  function nextRequestId() { return seq + 1 }

  /**
   * Call a tool. If progressToken given, attach it under _meta so the server emits notifications/progress.
   * Returns the raw CallToolResult (content[] + structuredContent + isError). Throws on the JSON-RPC
   * protocol error only — an application-level isError result is returned as-is so callers can inspect it
   * (parseToolResult reads .isError). Use callToolOrThrow when a tool-level isError should also throw.
   */
  async function callTool(name, args, { timeoutMs = 60_000, progressToken } = {}) {
    const meta = progressToken != null ? { progressToken } : undefined
    const response = await rpc('tools/call', { name, arguments: args }, timeoutMs, meta)
    if (response?.error) {
      const err = new Error(response.error.message || JSON.stringify(response.error))
      err.rpcError = response.error
      throw err
    }
    return response.result
  }

  /**
   * Call a tool and throw on EITHER a JSON-RPC protocol error OR a tool-level isError result (unwrapping
   * the first text block as the message). This is the strict shape the Production-Run sibling needs: any
   * failure aborts the journey rather than flowing a bad result forward.
   */
  async function callToolOrThrow(name, args, options) {
    const result = await callTool(name, args, options)
    if (result?.isError) {
      const text = Array.isArray(result.content)
        ? result.content.find((block) => block?.type === 'text')?.text
        : undefined
      throw new Error(text || `MCP ${name} failed`)
    }
    return result
  }

  async function initialize(timeoutMs = 4_000) {
    return rpc('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: capabilities || { elicitation: {} },
      clientInfo: clientInfo || { name: 'Claude Code', version: 'jmcp1-e2e' },
    }, timeoutMs)
  }

  async function terminate(graceMs = 2_000) {
    try { child.stdin.end() } catch { /* already closed */ }
    if (child.exitCode !== null || child.signalCode !== null) return
    try { child.kill('SIGTERM') } catch { /* best effort */ }
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      delay(graceMs),
    ])
    if (child.exitCode === null && child.signalCode === null) {
      try { child.kill('SIGKILL') } catch { /* best effort */ }
    }
  }

  // Drop only the transport pipe so the server's stdin-close cancellation path
  // is exercised; terminate() additionally sends SIGTERM.
  function disconnect() {
    try { child.stdin.end() } catch { /* already closed */ }
    if (childExit) return Promise.resolve(childExit)
    return new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })))
  }

  return {
    child,
    initialize,
    rpc,
    notify,
    nextRequestId,
    callTool,
    callToolOrThrow,
    terminate,
    disconnect,
    progressForToken: (token) => progressByToken.get(String(token)) || 0,
    elicitationCount: () => elicitationCount,
    urlElicitations: () => urlElicitations.slice(),
    elicitationCompletions: () => elicitationCompletions.slice(),
    childExited: () => childExit,
    stderrText: () => stderrText,
    messages: () => messages.slice(),
  }
}

/** Parse a CallToolResult into the fields J-MCP1 records: parsed JSON (from first text block if JSON), image-block count, deep link. */
export function parseToolResult(result) {
  const content = Array.isArray(result?.content) ? result.content : []
  const textBlock = content.find((block) => block?.type === 'text')
  const imageBlocks = content.filter((block) => block?.type === 'image' && typeof block.data === 'string' && block.data).length
  let json = null
  if (textBlock && typeof textBlock.text === 'string') {
    // Results are either pure JSON, or prose with one JSON block that starts on its own line (artifact content).
    // JSON in the middle of a sentence is an example call for the model to copy (`plan.operations=[{…}]`), not the
    // result: read `outcome` for that.
    try { json = JSON.parse(textBlock.text) } catch {
      const start = textBlock.text.search(/^\{/m)
      const end = textBlock.text.lastIndexOf('}')
      if (start >= 0 && end > start) {
        try { json = JSON.parse(textBlock.text.slice(start, end + 1)) } catch { json = null }
      }
    }
  }
  const outcome = result?.structuredContent?.nomiOutcome || result?.structuredContent?.nomiRunData || {}
  const deepLink = typeof outcome.openInNomi === 'string' && outcome.openInNomi
    ? outcome.openInNomi
    : (typeof outcome.nomiUri === 'string' && outcome.nomiUri ? outcome.nomiUri : null)
  // outcome = the stable structured field (e.g. list_models entries live in nomiOutcome.models, not the
  // human-readable text block); callers that need structured data read it here rather than parsing prose.
  return { json, outcome, imageBlocks, deepLink, isError: Boolean(result?.isError), text: textBlock?.text || '' }
}

/** Make an isolated temp root with the four sandbox dirs J-MCP1 needs. */
export function makeIsolatedDirs(prefix = 'nomi-mcp-journey-') {
  const tempRoot = makeTempDir(prefix)
  const dirs = {
    tempRoot,
    settingsDir: path.join(tempRoot, 'settings'),
    userDataDir: path.join(tempRoot, 'user-data'),
    projectsDir: path.join(tempRoot, 'projects'),
    capabilityDir: path.join(tempRoot, 'capability'),
  }
  for (const dir of [dirs.settingsDir, dirs.userDataDir, dirs.projectsDir, dirs.capabilityDir]) fs.mkdirSync(dir, { recursive: true })
  return dirs
}
