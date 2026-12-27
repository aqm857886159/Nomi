// 实连验证：「配置里有 nomi 这行字」≠「还连得上」。
// 这一层是专门为「UI 显示已接入、用户在助手里发消息却石沉大海」建的——用户机器上真实存在的两种失效：
//   ① 老版本写的 `node <repo>/scripts/nomi-mcp.mjs`（该脚本已随 5a40acbc 从仓库删除）；
//   ② 从 dev 构建点接入，args 钉在一条随时会被删的 git worktree 上。
// 故用例必须覆盖「命令没了」「起得来但握不上手」「真能握手」三种，且验的是**读回来的那条命令**。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let homeDir = ''

vi.mock('electron', () => ({
  app: { getAppPath: () => '/fake/repo', getPath: () => homeDir, isPackaged: false },
}))
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, default: { ...actual, homedir: () => homeDir }, homedir: () => homeDir }
})

import { verifyMcp } from './mcpVerify'
import { forwarderEntry } from './mcpHostEntries'
import { MCP_HTTP_PORT_ENV, MCP_HTTP_URL_ENV } from './mcpHttpEndpoint'
import { clearMcpHttpStartFailure, recordMcpHttpStartFailure } from './mcpHttpListenState'
import { MCP_CONFIG_VERSION, MCP_CONFIG_VERSION_ENV } from './mcpConfig'
import {
  MCP_CLIENT_ENV,
  MCP_CLIENT_PROOF_ENV,
  ensureToken,
  signMcpClient,
  type AuthenticatedMcpClient,
} from './security'

const roots: string[] = []
function tempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcpverify-'))
  roots.push(dir)
  return dir
}

/** 往 ~/.claude.json 写一条 nomi 条目（模拟「已接入」写下的配置）。 */
function signedEnv(client: AuthenticatedMcpClient, settingsDir = homeDir): Record<string, string> {
  return {
    NOMI_MCP_STDIO: '1',
    NOMI_SETTINGS_DIR: settingsDir,
    [MCP_CONFIG_VERSION_ENV]: MCP_CONFIG_VERSION,
    [MCP_CLIENT_ENV]: client,
    [MCP_CLIENT_PROOF_ENV]: signMcpClient(client)!,
  }
}

function writeClaudeEntry(command: string, args: string[] = [], env = signedEnv('claude')): void {
  fs.writeFileSync(path.join(homeDir, '.claude.json'), JSON.stringify({ mcpServers: { nomi: { command, args, env } } }))
}

/** 造一个最小合规 stdio MCP server 脚本：回 initialize（含 tools 能力）+ tools/list（含 inputSchema）。用它验「真握上手」这一路。 */
function fakeServerScript(toolCount: number, options: { bannerNoise?: string } = {}): string {
  const file = path.join(homeDir, options.bannerNoise ? 'fake-server-noise.mjs' : 'fake-server.mjs')
  const noiseLine = options.bannerNoise ? `process.stdout.write(${JSON.stringify(`${options.bannerNoise}\n`)})\n` : ''
  fs.writeFileSync(
    file,
    `import readline from 'node:readline'
${noiseLine}const tools = Array.from({length: ${toolCount}}, (_, i) => ({ name: 'nomi_t' + i, inputSchema: { type: 'object' } }))
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  const m = JSON.parse(line)
  if (m.method === 'initialize') process.stdout.write(JSON.stringify({ jsonrpc:'2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } }) + '\\n')
  else if (m.method === 'tools/list') process.stdout.write(JSON.stringify({ jsonrpc:'2.0', id: m.id, result: { tools } }) + '\\n')
})
`,
  )
  return file
}

/** 造一个回 JSON-RPC 错误的 server：锁住协议层错误必须归 handshake-failed。 */
function rpcErrorServerScript(data?: Record<string, string>): string {
  const file = path.join(homeDir, 'rpc-error-server.mjs')
  const error = { code: -32603, message: 'boom-from-server', data }
  fs.writeFileSync(
    file,
    `import readline from 'node:readline'
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  const m = JSON.parse(line)
  if (m.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc:'2.0', id: m.id, error: ${JSON.stringify(error)} }) + '\\n')
  }
})
`,
  )
  return file
}

/** 造一个只读 stdin 永不回包的挂起 server：锁住超时必须归 timeout 并回收子进程。 */
function hangingServerScript(): string {
  const file = path.join(homeDir, 'hanging-server.mjs')
  fs.writeFileSync(file, `process.stderr.write('still-booting\\n'); process.stdin.resume()\n`)
  return file
}

/**
 * 造一个「回完 initialize 立刻死」的 server：真实世界的「server 崩在握手中途」。
 * 探针收到应答时子进程多半已死，仍会回写 initialized + tools/list 两帧——练的就是
 * stdout 处理器在子进程死后继续 send 那条路（写死管道在源头必须无害）。
 */
function replyThenDieServerScript(): string {
  const file = path.join(homeDir, 'reply-then-die-server.mjs')
  fs.writeFileSync(
    file,
    `process.stdin.once('data', () => {
  process.stdout.write(JSON.stringify({ jsonrpc:'2.0', id: 1, result: { protocolVersion: 'x', capabilities: {}, serverInfo: { name: 'half', version: '1' } } }) + '\\n')
  process.exit(7)
})
`,
  )
  return file
}

beforeEach(() => {
  homeDir = tempHome()
  ensureToken()
})
afterEach(() => {
  clearMcpHttpStartFailure()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true })
})

describe('转发口实连', () => {
  function fixture() {
    vi.stubEnv(MCP_HTTP_PORT_ENV, '4242')
    const file = path.join(homeDir, 'mcpHttpForwarder.js')
    const { env } = forwarderEntry(4242, { command: process.execPath, args: [file], env: signedEnv('claude') })
    // 反例不允许直接访问本机端口，只有被测子进程能参与握手。
    const request = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected HTTP probe'))
    const start = vi.spyOn(StdioClientTransport.prototype, 'start')
    return { file, env: env!, start, request }
  }

  it('命令路径不存在 → command-missing，优先于缺脚本', async () => {
    const { file, env, start } = fixture()
    const missing = path.join(homeDir, 'Nomi Helper')
    writeClaudeEntry(missing, [file], env)
    expect(await verifyMcp('claude')).toMatchObject({ ok: false, reason: 'command-missing', stale: true, detail: missing })
    expect(start).not.toHaveBeenCalled()
  })

  it.each([
    ['凭据缺失', { [MCP_CLIENT_PROOF_ENV]: '' }, 'client-auth-missing'],
    ['签名非法', { [MCP_CLIENT_PROOF_ENV]: 'bad' }, 'client-auth-missing'],
    ['身份不符', { [MCP_CLIENT_ENV]: 'cursor' }, 'client-auth-missing'],
    ['非稳定地址', { [MCP_HTTP_URL_ENV]: 'http://127.0.0.1:9/mcp' }, 'not-installed'],
    ['端口不符', { [MCP_HTTP_PORT_ENV]: '9' }, 'not-installed'],
    ['错误设置目录', { NOMI_SETTINGS_DIR: 'another-profile' }, 'not-installed'],
    ['启动失败', {}, 'http-not-listening'],
  ] as const)('%s时不启动也不发请求', async (_label, overrides, reason) => {
    const { file, env, start, request } = fixture()
    fs.writeFileSync(file, 'process.exit(1)')
    if (reason === 'http-not-listening') recordMcpHttpStartFailure({ code: 'EADDRINUSE' })
    writeClaudeEntry(process.execPath, [file], { ...env, ...overrides })
    expect(await verifyMcp('claude')).toMatchObject({ ok: false, reason, stale: true })
    expect(start).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
  })

  it.each([
    ['命令不在 PATH', 'spawn-failed', 'nomi-missing-forwarder-xyz', ''],
    ['启动即崩', 'handshake-failed', process.execPath, 'process.exit(7)'],
    ['握手被拒', 'handshake-failed', process.execPath, null],
    ['进程不答', 'timeout', process.execPath, 'process.stdin.resume()'],
  ] as const)('%s → %s', async (_label, reason, command, source) => {
    const { file, env, start, request } = fixture()
    fs.writeFileSync(file, source ?? `import('./${path.basename(rpcErrorServerScript())}')`)
    delete env.NOMI_SETTINGS_DIR
    writeClaudeEntry(command, [file], env)
    const result = await verifyMcp('claude', { timeoutMs: reason === 'timeout' ? 250 : 5000 })
    expect(result).toMatchObject({ ok: false, reason, stale: true })
    if (source === null) expect(result.detail).toContain('boom-from-server')
    expect(start).toHaveBeenCalledOnce()
    expect(request).not.toHaveBeenCalled()
  })
})

describe('capabilityCore/mcpVerify', () => {
  it('子进程只继承 SDK 默认环境和条目显式变量', async () => {
    vi.stubEnv('NOMI_PARENT_SECRET_TEST', 'parent-only')
    const script = fakeServerScript(2)
    fs.appendFileSync(script, `
if (process.env.NOMI_PARENT_SECRET_TEST !== undefined || process.env.PROBE_FLAG !== 'configured') process.exit(8)
`)
    writeClaudeEntry('node', [script], { ...signedEnv('claude'), PROBE_FLAG: 'configured' })
    expect(await verifyMcp('claude')).toMatchObject({ ok: true, toolCount: 2 })
  })

  it('压根没接入 → not-installed（不 spawn 任何东西）', async () => {
    const res = await verifyMcp('claude')
    expect(res.ok).toBe(false)
    expect(res.reason).toBe('not-installed')
  })

  it('配置指向的程序已经不在 → command-missing（老版本 scripts/nomi-mcp.mjs 被删就是这一类）', async () => {
    writeClaudeEntry(path.join(homeDir, 'gone', 'nomi-mcp.mjs'))
    const res = await verifyMcp('claude')
    expect(res.ok).toBe(false)
    expect(res.reason).toBe('command-missing')
    // 这条命令跟「我们现在会写的」不是一回事 → 陈旧，「重新接入」能直接治好。
    expect(res.stale).toBe(true)
  })

  it('真实历史格式 node + 已删除 args 脚本 → argument-missing，先于旧签名诊断', async () => {
    writeClaudeEntry('node', [path.join(homeDir, 'Nomi', 'scripts', 'nomi-mcp.mjs')], {})
    const res = await verifyMcp('claude')
    expect(res).toMatchObject({ ok: false, reason: 'argument-missing', stale: true })
  })

  it('命令在但握不上手 → handshake-failed（不许因为文件存在就报「已接入」）', async () => {
    const dud = path.join(homeDir, 'dud.mjs')
    fs.writeFileSync(dud, 'process.exit(3)')
    writeClaudeEntry(process.execPath, [dud])
    const res = await verifyMcp('claude')
    expect(res.ok).toBe(false)
    expect(res.reason).toBe('handshake-failed')
  })

  it('程序已启动，读取自己的文件遇到 ENOENT 并退出 1 → handshake-failed', async () => {
    const script = path.join(homeDir, 'missing-input.mjs')
    fs.writeFileSync(script, `import fs from 'node:fs'
const marker = new URL('./started', import.meta.url)
fs.writeFileSync(marker, 'started')
try {
  fs.readFileSync(new URL('./missing-input', import.meta.url))
} catch (error) {
  fs.appendFileSync(marker, ':' + error.code)
  process.exit(1)
}
`)
    writeClaudeEntry(process.execPath, [script])
    const result = await verifyMcp('claude')
    expect(fs.readFileSync(path.join(homeDir, 'started'), 'utf8')).toBe('started:ENOENT')
    expect(result).toMatchObject({ ok: false, reason: 'handshake-failed' })
  })

  // 「server 答完第一帧就崩」：探针会在子进程死后继续回写两帧。平时小包写走同步快路静默无事，
  // 并行负载下这笔写会落进 libuv 异步队列 → 完成时对端已死 → EPIPE 在 stdin 流上异步 emit
  // （2026-08-25 真实现场，确定性复现见 mcpVerify.stdinError.test.ts）。无论哪条路，
  // 结论都必须是 handshake-failed，且不许有任何东西升级成 unhandled error。
  it('server 回完 initialize 立刻崩掉 → handshake-failed（死后回写必须无害）', async () => {
    writeClaudeEntry(process.execPath, [replyThenDieServerScript()])
    const res = await verifyMcp('claude')
    expect(res.ok).toBe(false)
    expect(res.reason).toBe('handshake-failed')
  })

  it('当前 Nomi 启动器缺少签名客户端身份 → 要求重新接入，不能假报完整可用', async () => {
    writeClaudeEntry(process.execPath, ['/fake/repo'], { NOMI_MCP_STDIO: '1' })
    const res = await verifyMcp('claude')
    expect(res).toMatchObject({ ok: false, reason: 'client-auth-missing', stale: true })
  })

  it('仍能握手的旧启动方式缺少签名身份也必须重新接入', async () => {
    writeClaudeEntry('node', [fakeServerScript(4)], { NOMI_MCP_STDIO: '1' })
    const res = await verifyMcp('claude')
    expect(res).toMatchObject({ ok: false, reason: 'client-auth-missing', stale: true })
  })

  // 真机走查抓到的误报：用户的老配置是 command:"node"（裸命令名靠 PATH 解析），
  // 早先版本用 existsSync(command) 判存在 → 恒 false → 每份走 PATH 的配置都被误报「程序不在了」。
  // 单测此前全喂绝对路径，五门全绿也照样放过去。这条专门钉住裸命令名不许被误判。
  it('裸命令名（node/npx，靠 PATH 解析）不许被误报成 command-missing', async () => {
    writeClaudeEntry('node', [fakeServerScript(4)])
    const res = await verifyMcp('claude')
    expect(res.reason).not.toBe('command-missing')
    expect(res.ok).toBe(true)
    expect(res.toolCount).toBe(4)
  })

  // 「真·假绿」：命令对、签名对、握手也能过——但 NOMI_SETTINGS_DIR 指着另一个（或已删除的）profile，
  // 助手连上的是一个空白 Nomi。2026-09-13 本机 5 个客户端全是这种绿。必须在 spawn 之前按读回来的值判死。
  it('配置指向别的 / 已删除的 profile → 装的不是这一个 Nomi（not-installed + stale），不 spawn', async () => {
    writeClaudeEntry(process.execPath, [fakeServerScript(9)], signedEnv('claude', path.join(homeDir, 'gone-profile')))
    const res = await verifyMcp('claude')
    expect(res).toMatchObject({ ok: false, reason: 'not-installed', stale: true })
    expect(res.detail).toContain('gone-profile')
  })

  it('不认识的客户端 key → not-installed，不回落成 claude', async () => {
    writeClaudeEntry(process.execPath, [fakeServerScript(9)])
    const res = await verifyMcp('claud')
    expect(res).toMatchObject({ ok: false, reason: 'not-installed' })
  })

  it('真能握手 → ok，并带回工具数与耗时（UI 拿它当「已接入」的证据）', async () => {
    writeClaudeEntry(process.execPath, [fakeServerScript(9)])
    const res = await verifyMcp('claude')
    expect(res.ok).toBe(true)
    expect(res.reason).toBe('ok')
    expect(res.toolCount).toBe(9)
    expect(res.latencyMs).toBeGreaterThanOrEqual(0)
  })

  it('Codex 走 TOML：能从 [mcp_servers.nomi] 块读回命令并验证（含我们写的超时/审批行）', async () => {
    const script = fakeServerScript(9)
    fs.mkdirSync(path.join(homeDir, '.codex'), { recursive: true })
    fs.writeFileSync(
      path.join(homeDir, '.codex', 'config.toml'),
      `[mcp_servers.other]\ncommand = "x"\n\n[mcp_servers.nomi]\ncommand = ${JSON.stringify(process.execPath)}\nargs = [${JSON.stringify(script)}]\nstartup_timeout_sec = 60\ntool_timeout_sec = 600\ndefault_tools_approval_mode = "auto"\nenv = { NOMI_MCP_STDIO = "1", NOMI_SETTINGS_DIR = ${JSON.stringify(homeDir)}, ${MCP_CONFIG_VERSION_ENV} = "${MCP_CONFIG_VERSION}", ${MCP_CLIENT_ENV} = "codex", ${MCP_CLIENT_PROOF_ENV} = "${signMcpClient('codex')}" }\n`,
    )
    const res = await verifyMcp('codex')
    expect(res.ok).toBe(true)
    expect(res.toolCount).toBe(9)
  })

  // ── 7 大替换第 7 刀表征测试：锁住 stdio 探针可达 / 不可达 / 超时三种结果 ──
  it('表征 · 可达：stdout 夹带非 JSON 启动噪声时仍能完成握手并返回工具数与耗时', async () => {
    writeClaudeEntry(process.execPath, [fakeServerScript(5, { bannerNoise: 'non-json boot banner' })])
    const res = await verifyMcp('claude')
    expect(res.ok).toBe(true)
    expect(res.reason).toBe('ok')
    expect(res.toolCount).toBe(5)
    expect(res.latencyMs).toBeGreaterThanOrEqual(0)
  })

  it('表征 · 不可达（spawn-failed）：PATH 上不存在的裸命令名返回 spawn-failed', async () => {
    writeClaudeEntry('nomi-definitely-missing-mcp-bin-xyz')
    const res = await verifyMcp('claude')
    expect(res.ok).toBe(false)
    expect(res.reason).toBe('spawn-failed')
    expect(res.latencyMs).toBeNull()
    expect(res.toolCount).toBeNull()
  })

  it('表征 · 不可达（handshake-failed）：server 在 initialize 返回 JSON-RPC 错误时如实报 handshake-failed', async () => {
    writeClaudeEntry(process.execPath, [rpcErrorServerScript()])
    const res = await verifyMcp('claude')
    expect(res.ok).toBe(false)
    expect(res.reason).toBe('handshake-failed')
    expect(res.detail).toContain('boom-from-server')
  })

  it('initialize 错误数据即使包含同一命令的 spawn ENOENT，也只算握手失败', async () => {
    const script = rpcErrorServerScript({ code: 'ENOENT', path: process.execPath, syscall: `spawn ${process.execPath}` })
    writeClaudeEntry(process.execPath, [script])
    expect(await verifyMcp('claude')).toMatchObject({ ok: false, reason: 'handshake-failed' })
  })

  it('表征 · 超时（timeout）：server 挂起永不回包时按超时收口并带回 stderr 线索', async () => {
    writeClaudeEntry(process.execPath, [hangingServerScript()])
    const res = await verifyMcp('claude', { timeoutMs: 250 })
    expect(res.ok).toBe(false)
    expect(res.reason).toBe('timeout')
    expect(res.latencyMs).toBeNull()
    expect(res.toolCount).toBeNull()
    expect(res.detail).toContain('still-booting')
  })
})
