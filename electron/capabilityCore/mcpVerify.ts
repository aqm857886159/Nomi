// 能力核 · 「已接入」到底通不通 —— 真起一次配置里那条命令，走完 initialize + tools/list 握手。
//
// 为什么必须真跑：此前「已接入」只判「配置文件里有没有 nomi 这行字」（jsonInstalled/codexInstalled），
// 命令还在不在、跑不跑得起来、协议对不对一概不问。于是三类「绿灯但实际断了」长期查不出来：
//   ① 老版本写的 `node <repo>/scripts/nomi-mcp.mjs` —— 该脚本已随 5a40acbc 从仓库删除；
//   ② 从 dev 构建点的接入，args 钉在一条随时会被删的 git worktree 上；
//   ③ 用户手改/迁移目录后命令失效。
// 三者在 UI 上都长成「已接入」，用户在助手里发消息却石沉大海。故验证只认**读回来的那条命令**
// （configuredMcpEntry），不认「我们现在会写什么」。
//
// 与 mcpVerifyHttp.ts 共用官方 @modelcontextprotocol/client（Client + StdioClientTransport），按需加载不进冷启动路径。
import { MCP_HTTP_CLIENT_HEADER, MCP_HTTP_CLIENT_PROOF_HEADER, MCP_VERIFY_PROBE_NAME } from './mcpHttpEndpoint'
import { mcpHttpStartFailure } from './mcpHttpListenState'
import { logWarn } from '../logging/logger'
import fs from 'node:fs'
import path from 'node:path'
import {
  MCP_CONFIG_VERSION,
  MCP_CONFIG_KIND_ENV,
  MCP_CONFIG_VERSION_ENV,
  configuredMcpEntry,
  listCustomMcpProfiles,
  mcpServerEntry,
  sameProfile,
  type McpClientKey,
  type McpServerEntry,
} from './mcpConfig'
import { MCP_CLIENT_ENV, MCP_CLIENT_PROOF_ENV, isBuiltinMcpClient, verifyMcpClient } from './security'
import {
  forwarderEntry, forwarderScriptArg, forwarderTarget, isForwarderShape, isOwnedForwarderEntry,
  isStableLocalMcpUrl, nomiEntryTransport, readNomiEntry, stableMcpPort,
} from './mcpHostEntries'
import { verifyHttpEntry } from './mcpVerifyHttp'
import type { McpVerifyReason } from '../shared/mcpConnectionContract'

/** 失败原因：中立契约层 electron/shared/mcpConnectionContract.ts 的唯一 owner，这里只 derive。 */


export type McpVerifyResult = {
  ok: boolean
  reason: McpVerifyReason
  /** 握手往返耗时（毫秒），失败为 null。UI 拿它显示「已接入 · 0.5s」当证据。 */
  latencyMs: number | null
  toolCount: number | null
  /** 配置里那条命令 ≠ 现在应该写的那条 → 陈旧配置，「重新接入」能直接治好。 */
  stale: boolean
  /** 原始错误（截断），只进日志/排查，不直接展示给用户。 */
  detail: string
}

const HANDSHAKE_TIMEOUT_MS = 15_000

const SPAWN_ERRNO_CODES = new Set(['ENOENT', 'EACCES', 'EPERM', 'EISDIR', 'ENOTDIR', 'E2BIG'])

function fail(reason: McpVerifyReason, stale: boolean, detail = ''): McpVerifyResult {
  return { ok: false, reason, latencyMs: null, toolCount: null, stale, detail: detail.slice(0, 400) }
}

function isSpawnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const err = error as NodeJS.ErrnoException
  if (typeof err.syscall === 'string' && err.syscall.startsWith('spawn')) return true
  return typeof err.code === 'string' && SPAWN_ERRNO_CODES.has(err.code)
}

/**
 * 真起一次配置里那条 MCP server 并握手。**只读、无副作用**：不写任何配置，子进程握完即杀。
 * 用户点开接入面板就跑（打包版实测 ~0.5s），失败时 UI 直接给「配置已失效 · 重新接入」。
 */
export async function verifyMcp(client?: string, options?: { timeoutMs?: number }): Promise<McpVerifyResult> {
  // 不传 = Claude Code（老 preload 默认）；传了但不认识 = 没这个客户端，如实报 not-installed，
  // 不回落成 claude（回落会验错对象：看起来「没接入」，其实验的是别人）。内置名单读注册表。
  const key: McpClientKey | null = client === undefined || client === ''
    ? 'claude'
    : (isBuiltinMcpClient(client) || listCustomMcpProfiles().some((p) => p.key === client)) ? client : null
  if (!key) return fail('not-installed', false)
  const configured = configuredMcpEntry(key)
  // 所有权过滤会丢掉缺凭据或地址不符的转发口。原条目只供诊断，启动只用 configured。
  let entry = configured
  if (!entry) {
    const raw = readNomiEntry(key)
    if (!raw || raw === 'unreadable') return fail('not-installed', false)
    if (nomiEntryTransport(key, raw) === 'http') {
      const outcome = await verifyHttpEntry(key, { url: raw.url!, headers: { ...raw.headers } })
      return outcome.ok
        ? { ok: true, reason: 'ok', latencyMs: outcome.latencyMs, toolCount: outcome.toolCount, stale: false, detail: '' }
        : fail(outcome.reason, false, outcome.detail)
    }
    if (!isForwarderShape(raw)) return fail('not-installed', false)
    entry = raw
  }

  const script = forwarderScriptArg(entry)
  const forwarder = isOwnedForwarderEntry(key, entry)
  const launcher = mcpServerEntry(key)
  const port = script ? stableMcpPort() : null
  const expected = port === null ? launcher : forwarderEntry(port, launcher)
  const stale = entry.command !== expected.command || JSON.stringify(entry.args) !== JSON.stringify(expected.args)

  // 裸命令交给 PATH 解析。打包态 Helper / Nomi.exe 的脚本也要检查。
  const looksLikePath = entry.command.includes(path.sep) || entry.command.startsWith('.')
  if (looksLikePath && !fs.existsSync(entry.command)) return fail('command-missing', stale, entry.command)

  const executableName = path.basename(entry.command).toLowerCase()
  const scriptArg = ['node', 'node.exe', 'bun', 'bun.exe'].includes(executableName)
    ? entry.args.find((arg) => !arg.startsWith('-') && /\.(?:mjs|cjs|js)$/i.test(arg))
    : undefined
  const developmentArg = entry.env?.[MCP_CONFIG_KIND_ENV] === 'development'
    ? entry.args.find((arg) => path.isAbsolute(arg) || arg.startsWith('.'))
    : undefined
  const missingArg = [scriptArg, developmentArg, script].find((arg): arg is string => Boolean(arg && !fs.existsSync(arg)))
  if (missingArg) return fail('argument-missing', true, missingArg)

  if (script) {
    const bridged = forwarderTarget(entry)
    if (!bridged || verifyMcpClient(bridged.headers[MCP_HTTP_CLIENT_HEADER], bridged.headers[MCP_HTTP_CLIENT_PROOF_HEADER]) !== key) {
      return fail('client-auth-missing', true)
    }
    if (!isStableLocalMcpUrl(bridged.url) || !forwarder) return fail('not-installed', stale)
    const failure = mcpHttpStartFailure()
    if (failure) return fail('http-not-listening', stale, failure)
  } else if (verifyMcpClient(entry.env?.[MCP_CLIENT_ENV], entry.env?.[MCP_CLIENT_PROOF_ENV]) !== key
      || entry.env?.[MCP_CONFIG_VERSION_ENV] !== MCP_CONFIG_VERSION) {
    return fail('client-auth-missing', true)
  }

  // 旧转发口可以不带设置根。显式指向另一份资料时，握手成功也无法证明本实例可用。
  if ((!forwarder || entry.env?.NOMI_SETTINGS_DIR !== undefined) && !sameProfile(entry, expected)) {
    return fail('not-installed', true, `NOMI_SETTINGS_DIR=${entry.env?.NOMI_SETTINGS_DIR ?? ''}`)
  }

  return configured
    ? probeMcpCommand(configured, stale, options?.timeoutMs ?? HANDSHAKE_TIMEOUT_MS)
    : fail('not-installed', stale)
}

/** 所有命令型宿主共享同一个启动、握手和关闭流程。 */
async function probeMcpCommand(configured: McpServerEntry, stale: boolean, timeoutMs: number): Promise<McpVerifyResult> {
  const started = Date.now()
  let stderr = ''
  const [{ Client, SdkError, SdkErrorCode }, { StdioClientTransport }] = await Promise.all([
    import('@modelcontextprotocol/client'),
    import('@modelcontextprotocol/client/stdio'),
  ])
  // 环境只给读回来的条目 env：SDK 自己在它下面垫默认环境（HOME / PATH 等），和客户端起 server 时拿到的同一份。
  // 不继承 Nomi 进程的环境——实例定位（设置根 / 能力目录 / 项目库）必须写在条目里（mcpConfig.instanceLocationEnv），
  // 探针才验得出「客户端真能连上」。
  const transport = new StdioClientTransport({
    command: configured.command,
    args: configured.args,
    env: configured.env,
    stderr: 'pipe',
  })
  transport.stderr?.on('data', (chunk: Buffer | string) => {
    if (stderr.length < 1024) stderr += String(chunk)
  })
  const probe = new Client({ name: MCP_VERIFY_PROBE_NAME, version: '1.0' })
  // Windows 可能先启动命令解释器，cross-spawn 随后才报目标缺失，connect 最终只收到关闭。
  // 只认本次命令的启动事件，忽略管道 EPIPE、输出噪声和服务端自己的错误。
  let commandMissing = false
  let connected = false
  probe.onerror = ({ code, syscall, path: target }: NodeJS.ErrnoException) => {
    commandMissing ||= code === 'ENOENT' && target === configured.command && syscall === `spawn ${configured.command}`
  }
  try {
    await probe.connect(transport, { timeout: timeoutMs })
    connected = true
    const remainingMs = Math.max(1, timeoutMs - (Date.now() - started))
    const tools = await probe.listTools(undefined, { timeout: remainingMs })
    return {
      ok: true,
      reason: 'ok',
      latencyMs: Date.now() - started,
      toolCount: Array.isArray(tools.tools) ? tools.tools.length : null,
      stale,
      detail: '',
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (error instanceof SdkError && error.code === SdkErrorCode.RequestTimeout) {
      return fail('timeout', stale, stderr || message)
    }
    const closedDuringSpawn = !connected && commandMissing && error instanceof SdkError && error.code === SdkErrorCode.ConnectionClosed
    if (isSpawnError(error) || closedDuringSpawn) {
      return fail('spawn-failed', stale, message)
    }
    return fail('handshake-failed', stale, stderr ? `${message} ${stderr}`.trim() : message)
  } finally {
    try { await probe.close() } catch (error) { logWarn('mcp', 'mcp-verify-probe-close-failed', undefined, error) }
  }
}


