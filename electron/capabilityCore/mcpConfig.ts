// 能力核 · 接入 MCP 客户端的配置读写（见 docs/plan/2026-06-22-multi-client-mcp-connect.md
// + docs/plan/2026-06-24-packaged-mcp-stdio-server.md）。
//
// 「一键接入」就靠这一层：算出 nomi MCP server 启动条目 → 把 nomi 条目合并进各客户端的配置文件。
// 启动条目 = **包内 Helper 的 Node 模式 + mcpNodeLauncher.js**。Helper 本身就是 Nomi 随包携带的
// Node runtime，不依赖用户装 node；它不注册第二个 NSApplication，而是连接已开的 Nomi RPC，必要时
// 先启动唯一的 Nomi GUI。这样 GUI 已开时 Claude/Codex/Cursor 不会在 AppKit 注册阶段直接 SIGABRT。
// 内置客户端名单与各家配置路径的唯一 owner 是 electron/shared/mcpClientRegistry.ts，其余助手走 UI 的
// 「其他客户端 · 复制通用配置」（独立签名的 generic 条目）。
// 安全口径（各客户端一致）：**只写各自固定文件**（非任意路径写）；写前自动备份；**合并而非覆盖**
// （保留用户已有的其它 MCP server）；原子写（tmp→rename）；**读路径零写盘**——`readMcpInfo` /
// `clientInfo` 只读不写，所有写盘只从 `installMcp` / `uninstallMcp` / `repairStaleMcpConfigs` 三个显式
// 入口到达，且全部经同一扇门 `atomicWrite`，隔离实例（走查 / 评测）在那扇门上被拒（R28）。
// Codex 是 TOML，用块级文本合并（按 [表头] 边界只换我们自己的 [mcp_servers.nomi] 块），不引 TOML 依赖（P1）。
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import {
  HostConfigWriteRefused,
  atomicWrite,
  isolatedInstanceMarker,
  parseJsonConfig,
  readJsonConfig,
  readText,
  tomlEscapeValue,
  type McpWriteRefusal,
} from './hostConfigWrite'
import {
  forwarderEntry,
  needsBootUpgrade,
  isOwnedForwarderEntry,
  looksLikeForwarderEntry,
  namesNomiHttpAddress,
  nomiEntryTransport,
  parseNomiEntry,
  stableMcpPort,
  type RawNomiEntry,
} from './mcpHostEntries'
import {
  BUILTIN_MCP_CLIENTS,
  CAPABILITY_DIR_ENV,
  MCP_CLIENT_ENV,
  MCP_CLIENT_PROOF_ENV,
  isValidMcpClientKey,
  signMcpClient,
  CODEX_WRITES_PROOF_ENV,
  signCodexWrites,
  capabilityDirFromEnvironment,
  verifyMcpClient,
  type AuthenticatedMcpClient,
} from './security'
import { builtinMcpClientConfigPath, isMcpClientAppInstalled } from './mcpDetectedClients'
import {
  listCustomMcpProfiles,
  registerCustomMcpProfile,
  removeCustomMcpProfile,
  type McpClientProfile,
} from './mcpCustomProfiles'
import { readAutomationPolicySettings } from '../settings/automationPolicySettings'
import { SETTINGS_ROOT_ENV, getSettingsRoot } from '../settings/settingsRoot'
import { PROJECT_ROOT_ENV, projectsRootFromEnvironment } from '../runtimePaths'
import { MCP_CLIENT_REGISTRY, isBuiltinMcpClient, type BuiltinMcpClient } from '../shared/mcpClientRegistry'
import { GENERIC_MCP_CLIENT, type McpConfigState, type McpOnboarding, type McpOnboardingClient } from '../shared/mcpConnectionContract'

// 写盘门与读写工具住在 hostConfigWrite；这里转出，老的导入点（协议登记、迁移）不用改。
export { HostConfigWriteRefused, atomicWrite, isolatedInstanceMarker, readJsonConfig, readText }
export type { McpWriteRefusal }
export const SERVER_NAME = 'nomi'
export const MCP_CONFIG_VERSION_ENV = 'NOMI_MCP_CONFIG_VERSION'
export const MCP_CONFIG_KIND_ENV = 'NOMI_MCP_CONFIG_KIND'
export const MCP_CONFIG_VERSION = '4'

export type McpLauncherKind = 'packaged' | 'development'
export type { McpConfigState }

export type McpClientKey = AuthenticatedMcpClient

type ClientSpec = {
  label: string
  format: 'json' | 'toml'
  /** 配置文件绝对路径。 */
  configPath: () => string
}

/** 内置客户端 spec：从注册表 derive；当前平台没有这个客户端（如 Linux 上的 Claude Desktop）则不出现。 */
function builtinClientSpec(key: BuiltinMcpClient): ClientSpec | null {
  const target = builtinMcpClientConfigPath(key)
  if (!target) return null
  const spec = MCP_CLIENT_REGISTRY[key]
  return { label: spec.label, format: spec.format, configPath: () => target }
}

// 自定义 MCP 客户端 profile 持久化住在 mcpCustomProfiles.ts；此处转出保持既有导入点不变。
export { listCustomMcpProfiles, registerCustomMcpProfile, removeCustomMcpProfile }
export type { McpClientProfile }

/** 内置 + 自定义的合并 spec。内置优先；查不到返回 null。 */
function resolveClientSpec(key: string): ClientSpec | null {
  if (isBuiltinMcpClient(key)) return builtinClientSpec(key)
  const custom = listCustomMcpProfiles().find((p) => p.key === key)
  if (!custom) return null
  return { label: custom.label, format: custom.format, configPath: () => custom.configPath }
}

/**
 * 不传 = Claude Code（老 preload 的默认）；传了但不认识 = null。此前任何不认识的 key 都静默回落成
 * 'claude'，渲染层透传来的字符串写错一个字母就会把别人的身份写进 Claude 的文件。
 */
function resolveClient(client?: string): McpClientKey | null {
  if (client === undefined || client === '') return 'claude'
  return isValidMcpClientKey(client) && resolveClientSpec(client) ? client : null
}

/** MCP server 启动条目（command/args/env），三客户端共用。 */
export type McpServerEntry = { command: string; args: string[]; env?: Record<string, string> }

type LauncherEntry = {
  command: string
  args: string[]
  kind: McpLauncherKind
  env: Record<string, string>
}

export type McpLauncherRuntimeOverride = {
  appCommand: string
  appArgs: string[]
  launcherCommand: string
  launcherScript: string
  kind?: McpLauncherKind
  settingsDir: string
}

function packagedNodeLauncherPaths(appCommand: string): Pick<LauncherEntry, 'command' | 'args'> {
  const joinPortable = (...parts: string[]): string => {
    const first = String(parts[0] || '')
    return (path.win32.isAbsolute(first) && !path.posix.isAbsolute(first) ? path.win32 : path.posix).join(...parts)
  }
  if (process.platform === 'darwin') {
    const contentsDir = path.resolve(path.dirname(appCommand), '..')
    return {
      command: path.join(contentsDir, 'Frameworks', 'Nomi Helper.app', 'Contents', 'MacOS', 'Nomi Helper'),
      args: [path.join(contentsDir, 'Resources', 'app.asar', 'dist-electron', 'capabilityCore', 'mcpNodeLauncher.js')],
    }
  }
  return {
    command: appCommand,
    args: [joinPortable(path.dirname(appCommand), 'resources', 'app.asar', 'dist-electron', 'capabilityCore', 'mcpNodeLauncher.js')],
  }
}

/** A previous installed Nomi is reusable only if it already contains the v3 Helper bridge. */
export function packagedMcpLauncherAvailable(appCommand: string): boolean {
  const launcher = packagedNodeLauncherPaths(appCommand)
  return fs.existsSync(appCommand) && fs.existsSync(launcher.command) && launcher.args.every((arg) => fs.existsSync(arg))
}

function installedMacLauncher(): string | null {
  if (process.platform !== 'darwin' || process.env.NODE_ENV === 'test' || process.env.NOMI_MCP_FORCE_DEV_LAUNCHER === '1') return null
  const candidate = '/Applications/Nomi.app/Contents/MacOS/Nomi'
  return packagedMcpLauncherAvailable(candidate) ? candidate : null
}

/**
 * 客户端起的 launcher 找回本实例只靠写进配置的这几项：它拿到的是官方 SDK 的默认环境（HOME / PATH 等）加条目 env，
 * 不继承 Nomi 进程的环境（「测试连接」探针同样只给这两样，验的就是客户端会跑的那一份）。
 * 设置根总写：设置里选的自定义项目库经它下面的 project-location.json 找到，不另写一份。能力目录（签名用的令牌在那）
 * 与项目库只在被环境指到别处（隔离实例 / 走查）时写；默认位置不写，创作者的配置形状不变。
 */
function instanceLocationEnv(settingsDir: string): Record<string, string> {
  const capabilityDir = capabilityDirFromEnvironment()
  const projectsRoot = projectsRootFromEnvironment()
  return {
    [SETTINGS_ROOT_ENV]: settingsDir,
    ...(capabilityDir ? { [CAPABILITY_DIR_ENV]: capabilityDir } : {}),
    ...(projectsRoot ? { [PROJECT_ROOT_ENV]: projectsRoot } : {}),
  }
}

function nodeLauncherEntry(appCommand: string, appArgs: string[], kind: McpLauncherKind): LauncherEntry {
  const packaged = kind === 'packaged'
  const packagedLauncher = packaged ? packagedNodeLauncherPaths(appCommand) : null
  const command = packagedLauncher?.command ?? appCommand
  const appPath = app.getAppPath()
  const joinPortable = (...parts: string[]): string => {
    const first = String(parts[0] || '')
    return (path.win32.isAbsolute(first) && !path.posix.isAbsolute(first) ? path.win32 : path.posix).join(...parts)
  }
  const launcherScript = packagedLauncher?.args[0]
    ?? joinPortable(appPath, 'dist-electron', 'capabilityCore', 'mcpNodeLauncher.js')
  return {
    command,
    args: [launcherScript],
    kind,
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      NOMI_MCP_APP_COMMAND: appCommand,
      NOMI_MCP_APP_ARGS: JSON.stringify(appArgs),
      ...instanceLocationEnv(getSettingsRoot()),
    },
  }
}

function launcherEntry(): LauncherEntry {
  if (app.isPackaged) return nodeLauncherEntry(process.execPath, [], 'packaged')
  const installed = installedMacLauncher()
  if (installed) return nodeLauncherEntry(installed, [], 'packaged')
  return nodeLauncherEntry(process.execPath, [app.getAppPath()], 'development')
}

/**
 * nomi MCP server 条目：用包内 Node helper 跑 stdio 桥；桥只在需要时启动 GUI 主进程。
 * 三个客户端拿到同一个启动器，但各自有独立签名 proof，GUI RPC 仍负责最终鉴权和付费硬闸。
 */
export function mcpServerEntry(client?: McpClientKey, runtime?: McpLauncherRuntimeOverride): McpServerEntry & { env: Record<string, string> } {
  const launcher = runtime
    ? {
        command: runtime.launcherCommand,
        args: [runtime.launcherScript],
        kind: runtime.kind ?? 'development',
        env: {
          ELECTRON_RUN_AS_NODE: '1',
          NOMI_MCP_APP_COMMAND: runtime.appCommand,
          NOMI_MCP_APP_ARGS: JSON.stringify(runtime.appArgs),
          ...instanceLocationEnv(runtime.settingsDir),
        },
      }
    : launcherEntry()
  const env: Record<string, string> = {
    ...launcher.env,
    NOMI_MCP_STDIO: '1',
    [MCP_CONFIG_VERSION_ENV]: MCP_CONFIG_VERSION,
    [MCP_CONFIG_KIND_ENV]: launcher.kind,
  }
  const proof = client ? signMcpClient(client) : null
  if (client && proof) {
    env[MCP_CLIENT_ENV] = client
    env[MCP_CLIENT_PROOF_ENV] = proof
    const writes = client === 'codex' ? signCodexWrites() : null
    if (writes) env[CODEX_WRITES_PROOF_ENV] = writes
  }
  return {
    command: launcher.command,
    args: launcher.args,
    env,
  }
}

// POSIX shell：每个动态参数独立成词，单引号处先结束引用，再插入字面量单引号。
function shellWord(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'"
}

type Launcher = ReturnType<typeof mcpServerEntry>

/** 每个身份只签发一次，内置客户端的配置片段和手动命令复用同一个启动条目。 */
export function buildMcpOnboarding(runtime?: McpLauncherRuntimeOverride) {
  const servers = {
    claude: mcpServerEntry('claude', runtime),
    codex: mcpServerEntry('codex', runtime),
    cursor: mcpServerEntry('cursor', runtime),
    vscode: mcpServerEntry('vscode', runtime),
  } satisfies Record<McpOnboardingClient, Launcher>
  return { servers, onboarding: formatMcpOnboarding(servers) }
}

function formatMcpOnboarding(servers: Record<McpOnboardingClient, Launcher>): McpOnboarding | undefined {
  const { claude, codex, cursor, vscode } = servers
  if (Object.values(servers).some(entry => !entry.env[MCP_CLIENT_PROOF_ENV])
    || !codex.env[CODEX_WRITES_PROOF_ENV]) return undefined

  const command = (entry: Launcher) => [entry.command, ...entry.args].map(shellWord).join(' ')
  const variables = (entry: Launcher) => Object.entries(entry.env).map(([key, value]) => shellWord(key + '=' + value))
  // Claude 的 --env 是可变长选项，必须在 server 名字前用 --transport 截止。Codex 每项重复 --env。
  const cursorConfig = Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64')
  const vscodeConfig = JSON.stringify({ name: SERVER_NAME, type: 'stdio', ...vscode })
  return {
    claude: `claude mcp add --scope user --env ${variables(claude).join(' ')} --transport stdio ${SERVER_NAME} -- ${command(claude)}`,
    codex: `codex mcp add ${SERVER_NAME} --env ${variables(codex).join(' --env ')} -- ${command(codex)}`,
    cursor: `cursor://anysphere.cursor-deeplink/mcp/install?name=${SERVER_NAME}&config=${encodeURIComponent(cursorConfig)}`,
    vscode: `vscode:mcp/install?${encodeURIComponent(vscodeConfig)}`,
  }
}

// ── JSON 客户端（Claude Code / Cursor）：root.mcpServers.nomi ─────────────

function jsonInstalled(target: string): boolean {
  const servers = readJsonConfig(target)?.mcpServers
  return Boolean(servers && typeof servers === 'object' && (servers as Record<string, unknown>)[SERVER_NAME])
}

function jsonSnippet(server: McpServerEntry): string {
  return JSON.stringify({ mcpServers: { [SERVER_NAME]: server } }, null, 2)
}

/** 把 Nomi 那一条合并进 JSON 配置（保留其它服务器与顶层字段）。调用方已确认原文是合法 JSON 对象。 */
function mergeJsonEntry(original: Buffer | null, entry: unknown): string {
  const config = parseJsonConfig(original)!
  const servers = (config.mcpServers && typeof config.mcpServers === 'object' && !Array.isArray(config.mcpServers)
    ? (config.mcpServers as Record<string, unknown>)
    : {}) as Record<string, unknown>
  servers[SERVER_NAME] = entry
  config.mcpServers = servers
  return JSON.stringify(config, null, 2)
}

function jsonUninstall(target: string): void {
  if (!fs.existsSync(target)) return
  // 读—改—写整段在写盘门的锁里、只读一次：撤销也不能盖掉宿主刚写的内容。
  atomicWrite(target, (original) => {
    const config = parseJsonConfig(original)
    if (!config) throw new HostConfigWriteRefused('config-unreadable', target)
    const servers = config.mcpServers as Record<string, unknown> | undefined
    if (!servers || typeof servers !== 'object' || !servers[SERVER_NAME]) return null
    delete servers[SERVER_NAME]
    config.mcpServers = servers
    return JSON.stringify(config, null, 2)
  })
}

// ── TOML 客户端（Codex）：[mcp_servers.nomi]，块级合并不引依赖 ──────────────

const CODEX_HEADER_RE = /^\s*\[\s*mcp_servers\s*\.\s*(?:nomi|"nomi"|'nomi')\s*\]\s*(?:#.*)?$/
const CODEX_TABLE_HEADER_RE = /^\s*(?:\[[^\]]+\]|\[\[[^\]]+\]\])\s*(?:#.*)?$/
const CODEX_FAMILY_HEADER_RE = /^\s*\[\s*mcp_servers\s*\.\s*(?:nomi|"nomi"|'nomi')\s*(?:\.\s*[^\]]+)?\]\s*(?:#.*)?$/

export const tomlEscape = tomlEscapeValue

/**
 * Codex 的三个默认值对 Nomi 全都不成立，不显式写就是三种「看着接上了其实用不了」（官方文档核实：
 * developers.openai.com/codex/mcp）：
 * ① startup_timeout_sec 默认 **10s**，而我们的 MCP server 是**整个 Electron app**（实测打包版 0.5s、
 *    dev 并发 6.5–7.6s，冷启更久）。超时 Codex 会**静默丢掉这个 server** → 工具直接不存在 = 用户看到的
 *    「Codex 说不能用」。对照：Codex 自家 node_repl（一个 node 二进制）写的是 120。
 * ② tool_timeout_sec 默认 **60s**，而 ProductionRun 的创建/观察工具可能跨越较长的本地处理 → 可能中途断
 *    = 用户看到的「发消息之后没反应」。
 * ③ auto 让 Codex 按明确的效果注解分流。可逆编辑的委托仍须独立验签，付费仍走确认门。
 */
export const CODEX_STARTUP_TIMEOUT_SEC = 60
export const CODEX_TOOL_TIMEOUT_SEC = 600

function codexBlock(server: McpServerEntry): string {
  const args = server.args.map((arg) => `"${tomlEscape(arg)}"`).join(', ')
  let block = `[mcp_servers.${SERVER_NAME}]\ncommand = "${tomlEscape(server.command)}"\nargs = [${args}]\n`
  block += `startup_timeout_sec = ${CODEX_STARTUP_TIMEOUT_SEC}\n`
  block += `tool_timeout_sec = ${CODEX_TOOL_TIMEOUT_SEC}\n`
  block += `default_tools_approval_mode = "auto"\n`
  const envKeys = server.env ? Object.keys(server.env) : []
  if (envKeys.length) {
    const env = envKeys.map((key) => `${key} = "${tomlEscape(server.env![key])}"`).join(', ')
    block += `env = { ${env} }\n`
  }
  return block
}

function codexInstalled(target: string): boolean {
  return readText(target).split('\n').some((line) => CODEX_HEADER_RE.test(line))
}

/**
 * 删掉现有 [mcp_servers.nomi] 及其子表块，其他内容原样保留。
 *
 * Codex 也接受 `[mcp_servers.nomi.env]`。如果只删父表、留下 env 子表，再写
 * `env = { ... }`，整个 config.toml 会因重复 env 键而无法解析。
 */
export function removeCodexBlock(text: string): string {
  const out: string[] = []
  let skipping = false
  for (const line of text.split('\n')) {
    if (CODEX_FAMILY_HEADER_RE.test(line)) {
      skipping = true
      continue
    }
    if (skipping && CODEX_TABLE_HEADER_RE.test(line)) skipping = false
    if (!skipping) out.push(line)
  }
  return out.join('\n')
}

/** 换掉（或加上）[mcp_servers.nomi] 块，其它内容原样保留。 */
function mergeCodexBlock(original: Buffer | null, block: string): string {
  const base = removeCodexBlock(original === null ? '' : String(original)).replace(/\s*$/, '')
  return (base ? `${base}\n\n` : '') + block
}

function codexUninstall(target: string): void {
  if (!fs.existsSync(target)) return
  atomicWrite(target, (original) => {
    const text = original === null ? '' : String(original)
    if (!text.split('\n').some((line) => CODEX_HEADER_RE.test(line))) return null
    return removeCodexBlock(text).replace(/\s*$/, '') + '\n'
  })
}

// ── 对外 API ───────────────────────────────────────────────────────────

export type McpClientInfo = {
  installed: boolean
  /** 宿主应用本机有安装痕迹（注册表 installMarkers）；与 Nomi 是否写入独立。未安装的不进一键列表。 */
  appInstalled: boolean
  configPath: string
  snippet: string
  configState: McpConfigState
  configuredCommand: string | null
  configuredSettingsDir: string | null
  launcherKind: McpLauncherKind
}

export type McpInfo = {
  tokenReady: boolean
  rpcRunning: boolean
  onboarding?: McpOnboarding
  server: McpServerEntry
  trustedHosts: string[]
  /** 每个可一键接入的客户端的状态 + 可复制片段（卡片据此显示 + 默认选已接入的）。 */
  clients: Record<McpClientKey, McpClientInfo>
}

/** 只读：读回该客户端配置里的现状。**不写盘**——修复只从 repairStaleMcpConfigs / installMcp 显式到达。 */
function clientInfo(client: McpClientKey, server = mcpServerEntry(client)): McpClientInfo {
  const spec = resolveClientSpec(client)
  if (!spec) throw new Error(`Unknown MCP client: ${client}`)
  const target = spec.configPath()
  const launcherKind = server.env?.[MCP_CONFIG_KIND_ENV] === 'development' ? 'development' : 'packaged'
  const configured = configuredMcpEntry(client)
  // 所有权先于形状：混合 / 未证明的条目一律 custom（不认、不改），Nomi 生成的直连条目是 migrated-http。
  const raw = parseNomiEntry(spec.format, readConfigText(target, spec.format))
  const transport = nomiEntryTransport(client, raw === 'unreadable' ? null : raw)
  const configState = transport === 'unowned' ? 'custom' : transport === 'http' ? 'migrated-http' : classifyMcpEntry(client, configured, server)
  const installed = configured !== null || (spec.format === 'toml' ? codexInstalled(target) : jsonInstalled(target))
  const snippet = spec.format === 'toml' ? codexBlock(server) : jsonSnippet(server)
  return { installed, appInstalled: isMcpClientAppInstalled(client), configPath: target, snippet, configState, launcherKind,
    configuredCommand: configured?.command ?? null, configuredSettingsDir: configured?.env?.[SETTINGS_ROOT_ENV] ?? null }
}

/** 读接入状态 + 各客户端配置片段。rpcPort 由调用方（appIntegration）传入。只读。 */
export function readMcpInfo(rpcPort: number | null): McpInfo {
  const server = mcpServerEntry(GENERIC_MCP_CLIENT)
  const { servers, onboarding } = buildMcpOnboarding()
  const launchers: Partial<Record<BuiltinMcpClient, Launcher>> = servers
  const trustedHosts = readAutomationPolicySettings().trustedHosts
  const clients: Record<McpClientKey, McpClientInfo> = {}
  for (const key of BUILTIN_MCP_CLIENTS) {
    if (builtinClientSpec(key)) clients[key] = clientInfo(key, launchers[key])
  }
  // 自定义 profile 与内置客户端同权：同样经 clientInfo 拿 installed / snippet（签名条目）。
  for (const profile of listCustomMcpProfiles()) {
    if (!profile.detected && profile.configPath) {
      try { clients[profile.key] = clientInfo(profile.key) } catch { /* 路径非法时跳过 */ }
    }
  }
  return {
    tokenReady: Boolean(server.env[MCP_CLIENT_PROOF_ENV]),
    onboarding,
    rpcRunning: typeof rpcPort === 'number' && rpcPort > 0,
    server,
    trustedHosts,
    clients,
  }
}

/**
 * 唯一的「写一条 nomi 条目」入口：installMcp（用户点连接/重连）与 repairStaleMcpConfigs（启动修复）
 * 都走这里；这里再走 atomicWrite（锁里只读一次，rewriteNomiEntry 按所有权决定写什么）。门表见根因合同 doors。
 */
function writeClientConfig(client: McpClientKey, spec: ClientSpec, bootUpgrade = false): { ok: true; backupPath: string | null } | { ok: false; reason: McpWriteRefusal } {
  if (isBuiltinMcpClient(client) && !isMcpClientAppInstalled(client)) return { ok: false, reason: 'client-not-installed' }
  const target = spec.configPath()
  try {
    const { backupPath } = atomicWrite(target, (original) => {
      if (bootUpgrade) {
        const raw = parseNomiEntry(spec.format, original)
        if (raw === 'unreadable' || !needsBootUpgrade(client, raw)) throw new HostConfigWriteRefused('entry-not-owned', target)
      }
      return rewriteNomiEntry(client, spec.format, target, original)
    })
    return { ok: true, backupPath }
  } catch (error) {
    if (error instanceof HostConfigWriteRefused) return { ok: false, reason: error.reason }
    throw error
  }
}

// Migration, reinstall and boot repair share exactly one host serializer. Only the migration IPC
// may opt an existing stdio config into HTTP. Previously migrated entries always need a boot command.
export function bootableMcpConfig(client: McpClientKey, format: 'json' | 'toml', original: Buffer | null, httpPort: number | null): string {
  const launcher = mcpServerEntry(client)
  // Codex keeps its signed writes policy on the process-scoped stdio transport.
  if (format === 'toml') return mergeCodexBlock(original, codexBlock(launcher))
  return mergeJsonEntry(original, httpPort === null ? launcher : forwarderEntry(httpPort, launcher))
}

function rewriteNomiEntry(client: McpClientKey, format: 'json' | 'toml', target: string, original: Buffer | null): string {
  const raw = parseNomiEntry(format, original)
  if (raw === 'unreadable') throw new HostConfigWriteRefused('config-unreadable', target)
  // 条目指着 Nomi 的直连地址，而本实例此刻没有稳定地址：既核不了它是不是我们的，也写不出同传输的新条目。
  if (namesNomiHttpAddress(raw) && stableMcpPort() === null) throw new HostConfigWriteRefused('http-unavailable', target)
  const transport = nomiEntryTransport(client, raw)
  if (transport === 'unowned') {
    throw new HostConfigWriteRefused('entry-not-owned', target)
  }
  const port = transport === 'http' || transport === 'forwarder' ? stableMcpPort() : null
  return bootableMcpConfig(client, format, original, port)
}

/**
 * Re-point host configs Nomi itself wrote that have gone stale, at boot.
 *
 * Someone whose `~/.claude.json` still names the retired `scripts/nomi-mcp.mjs` entry, or a profile
 * directory that no longer exists, just sees `CONNECTION_CLOSED` in their coding assistant, with nothing
 * in the message mentioning Nomi. Running the repair when Nomi starts means the next restart of their
 * client simply works (R28: put the guard at the earliest layer that can catch it).
 *
 * Scope stays deliberately narrow: only entries that classify as Nomi-owned historical shapes
 * (`legacy-launcher` / `stale-development` / `auth-stale` / `launcher-broken`)
 * and signed migrated entries missing a launcher are rewritten only when a packaged launcher exists to point at, and every rewrite takes a `.nomi-backup`
 * first. A `custom` entry — anything Nomi did not write — is never touched. An isolated instance is
 * refused at `atomicWrite`, the one door every write goes through.
 *
 * A different viable launcher or profile belongs to that installation, even when its authentication
 * differs. Only an explicit install may switch it; settings shows its recorded path.
 */
export type McpConfigRepairResult = {
  changed: boolean
  repaired: readonly { client: McpClientKey; label: string; from: McpConfigState }[]
}

export function repairStaleMcpConfigs(): McpConfigRepairResult {
  const repaired: { client: McpClientKey; label: string; from: McpConfigState }[] = []
  const keys: McpClientKey[] = [...BUILTIN_MCP_CLIENTS, ...listCustomMcpProfiles().map((profile) => profile.key)]
  for (const client of keys) {
    try {
      const spec = resolveClientSpec(client)
      if (!spec) continue
      const expected = mcpServerEntry(client)
      if (expected.env?.[MCP_CONFIG_KIND_ENV] === 'development') continue // dev launcher 不是可持久的迁移目标
      const raw = parseNomiEntry(spec.format, readConfigText(spec.configPath(), spec.format))
      if (!raw || raw === 'unreadable') continue
      const transport = nomiEntryTransport(client, raw)
      const upgrade = isBuiltinMcpClient(client) && needsBootUpgrade(client, raw)
      if (!upgrade && transport !== 'stdio') continue
      const before = transport === 'http' ? 'migrated-http' : classifyMcpEntry(client, stdioShape(raw), expected)
      if (!upgrade && !shouldAutoMigrate(before)) continue
      if (writeClientConfig(client, spec, upgrade).ok) repaired.push({ client, label: spec.label, from: before })
    } catch { /* an unreadable or non-existent client config is not a Nomi failure */ }
  }
  return { changed: repaired.length > 0, repaired }
}

/**
 * 读回该客户端**实际会启动的那条命令**——注意不是 mcpServerEntry()（那是「我们现在会写什么」）。
 * 两者可能天差地别：老版本 Nomi 写过 `node <repo>/scripts/nomi-mcp.mjs`（该脚本已随 5a40acbc 删除）、
 * 从 dev 构建点接入会把 args 钉在一条随时会消失的 git worktree 上。「已接入」若只看配置里有没有这行字，
 * 这些全都显示绿灯而实际早断了——验证必须拿这条读回来的命令去真跑（见 mcpVerify）。
 */
export function configuredMcpEntry(client?: string): McpServerEntry | null {
  const key = resolveClient(client)
  const spec = key ? resolveClientSpec(key) : null
  if (!key || !spec) return null
  const raw = parseNomiEntry(spec.format, readConfigText(spec.configPath(), spec.format))
  if (!raw || raw === 'unreadable') return null
  // 混合 / 未证明的条目不当成「会启动的那条命令」：验证、启动修复、迁移名单都不认它。
  const transport = nomiEntryTransport(key, raw)
  if (transport !== 'stdio' && transport !== 'forwarder') return null
  return stdioShape(raw)
}

function stdioShape(raw: RawNomiEntry): McpServerEntry {
  return { command: raw.command ?? '', args: raw.args ?? [], env: { ...(raw.env ?? {}) } }
}

/** 读路径拿配置文本：JSON 文件不存在当「空」，存在就原样（坏 JSON 由解析判成 unreadable）。 */
function readConfigText(target: string, format: 'json' | 'toml'): string | null {
  if (format === 'toml') return readText(target)
  return fs.existsSync(target) ? readText(target) : null
}

/** 同一条启动命令（command + args）。 */
function sameCommand(left: McpServerEntry, right: McpServerEntry): boolean {
  return left.command === right.command && left.args.length === right.args.length
    && left.args.every((arg, index) => arg === right.args[index])
}

function isLegacyScriptEntry(entry: McpServerEntry): boolean {
  return entry.args.some((arg) => /(?:^|[\\/])scripts[\\/]nomi-mcp\.mjs$/i.test(arg))
}

function isNomiRuntimeCommand(command: string): boolean {
  const normalized = command.replaceAll('\\', '/')
  return /(?:^|\/)(?:Nomi Helper|Nomi|Electron)(?:\.exe)?$/i.test(normalized)
}

function isDirectNomiAppEntry(entry: McpServerEntry): boolean {
  return /(?:^|[\\/])Nomi(?:\.app[\\/]Contents[\\/]MacOS[\\/]Nomi|\.exe)?$/i.test(entry.command)
}

function isNodeLauncherEntry(entry: McpServerEntry): boolean {
  return entry.env?.NOMI_MCP_STDIO === '1'
    && entry.env?.ELECTRON_RUN_AS_NODE === '1'
    && typeof entry.env?.NOMI_MCP_APP_COMMAND === 'string'
    && isNomiRuntimeCommand(entry.command)
    && entry.args.some((arg) => /(?:^|[\\/])dist-electron[\\/]capabilityCore[\\/]mcpNodeLauncher\.js$/i.test(arg))
}

function looksLikeNomiLauncher(entry: McpServerEntry): boolean {
  if (isLegacyScriptEntry(entry)) return true
  return isDirectNomiAppEntry(entry) || isNodeLauncherEntry(entry)
}

function missingDevelopmentPath(entry: McpServerEntry): boolean {
  if (entry.env?.[MCP_CONFIG_KIND_ENV] !== 'development' && !/(?:^|[\\/])Electron(?:\.app[\\/].*)?$/i.test(entry.command)) return false
  return entry.args.some((arg) => (path.isAbsolute(arg) || arg.startsWith('.')) && !fs.existsSync(arg))
}

function executableFile(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

function brokenLauncher(entry: McpServerEntry): boolean {
  if (!executableFile(entry.command)) return true
  // Helper launchers also depend on a script and GUI executable.
  if (isNodeLauncherEntry(entry)) {
    if (!executableFile(entry.env!.NOMI_MCP_APP_COMMAND)) return true
    if (entry.args.some((arg) => path.isAbsolute(arg) && !fs.existsSync(arg))) return true
  }
  const profile = entry.env?.[SETTINGS_ROOT_ENV]
  if (!profile) return false
  try { return !fs.statSync(profile).isDirectory() } catch { return true }
}

export function classifyMcpEntry(
  client: McpClientKey,
  entry: McpServerEntry | null,
  expected = mcpServerEntry(client),
): McpConfigState {
  if (!entry) return 'absent'
  // 迁移后的 Claude Desktop 转发口：自己的形状，不是「另一份 Nomi」；长得像转发口但地址 / 身份对不上的，不认。
  if (looksLikeForwarderEntry(entry)) return isOwnedForwarderEntry(client, entry) ? 'migrated-forwarder' : 'custom'
  // Exact equality with Nomi's current launcher is authoritative even in test/dev runtimes whose
  // executable basename is `node` rather than Nomi/Electron. Historical shapes still use the
  // narrower recognizers below so an unrelated custom proxy is never claimed or migrated.
  if (!sameCommand(entry, expected) && !looksLikeNomiLauncher(entry)) return 'custom'
  if (isLegacyScriptEntry(entry)) return 'legacy-launcher'
  if (missingDevelopmentPath(entry)) return 'stale-development'
  if (brokenLauncher(entry)) return 'launcher-broken'
  // Ownership precedes authentication: a different installation may use a different token.
  const profile = entry.env?.[SETTINGS_ROOT_ENV]
  if (!sameCommand(entry, expected)
      || (profile && !sameProfile(entry, expected))) return 'launcher-elsewhere'
  if (!hasCurrentMcpIdentity(client, entry, expected)) return 'auth-stale'
  if (!sameProfile(entry, expected)) return 'launcher-broken'
  return entry.env?.[MCP_CONFIG_KIND_ENV] === 'development' ? 'development' : 'current'
}

/** 写进宿主配置的 `NOMI_SETTINGS_DIR` 读回来校验：等于本实例的设置根、且目录还在。 */
export function sameProfile(entry: McpServerEntry, expected: McpServerEntry): boolean {
  const configured = entry.env?.[SETTINGS_ROOT_ENV]
  const current = expected.env?.[SETTINGS_ROOT_ENV]
  if (!configured || !current) return false
  if (path.resolve(configured) !== path.resolve(current)) return false
  try {
    return fs.statSync(configured).isDirectory()
  } catch {
    return false
  }
}

function shouldAutoMigrate(state: McpConfigState): boolean {
  return state === 'legacy-launcher'
    || state === 'stale-development'
    || state === 'auth-stale'
    || state === 'launcher-broken'
}

export type McpInstallResult =
  | { ok: true; client: McpClientKey; configPath: string; backupPath: string | null }
  | { ok: false; client: string; configPath: string; backupPath: null; reason: McpWriteRefusal }

/** 一键写入指定客户端：备份 → 合并 nomi 条目（保留其它）→ 原子写回。默认 Claude Code。 */
export function installMcp(client?: string): McpInstallResult {
  const key = resolveClient(client)
  const spec = key ? resolveClientSpec(key) : null
  if (!key || !spec) return { ok: false, client: client ?? '', configPath: '', backupPath: null, reason: 'unknown-client' }
  const target = spec.configPath()
  const written = writeClientConfig(key, spec)
  if (!written.ok) return { ok: false, client: key, configPath: target, backupPath: null, reason: written.reason }
  return { ok: true, client: key, configPath: target, backupPath: written.backupPath }
}

export type McpUninstallResult =
  | { ok: true; client: McpClientKey }
  | { ok: false; client: string; reason: McpWriteRefusal }

/** 撤销接入指定客户端：删 nomi 条目（不碰其它）。文件不存在/没装就当成功。默认 Claude Code。 */
export function uninstallMcp(client?: string): McpUninstallResult {
  const key = resolveClient(client)
  const spec = key ? resolveClientSpec(key) : null
  if (!key || !spec) return { ok: false, client: client ?? '', reason: 'unknown-client' }
  const target = spec.configPath()
  try {
    if (spec.format === 'toml') codexUninstall(target)
    else jsonUninstall(target)
  } catch (error) {
    if (error instanceof HostConfigWriteRefused) return { ok: false, client: key, reason: error.reason }
    throw error
  }
  return { ok: true, client: key }
}

export function hasCurrentMcpIdentity(client: McpClientKey, entry: McpServerEntry, expected: McpServerEntry): boolean {
  return verifyMcpClient(entry.env?.[MCP_CLIENT_ENV], entry.env?.[MCP_CLIENT_PROOF_ENV]) === client
    && entry.env?.[MCP_CONFIG_VERSION_ENV] === MCP_CONFIG_VERSION
    && (client !== 'codex' || (!!expected.env?.[CODEX_WRITES_PROOF_ENV] && entry.env?.[CODEX_WRITES_PROOF_ENV] === expected.env[CODEX_WRITES_PROOF_ENV]))
}
