// 能力核 · 宿主配置迁移（MCP 第 3 段）：用户点「改过去」之后，把宿主里 Nomi 自己写的旧 stdio 条目
// 换成可在后台启动 Nomi 的本机 HTTP 转发口。Codex 的签名写入策略跟随 stdio 启动器。
// 设计卡 docs/plan/2026-10-09-mcp-host-migration.md。
//
// 铁律：
// - 只有 migrateMcpHostsToHttp 会把 stdio 改成 HTTP，它只在用户同意后被调用；启动修复（repairStaleMcpConfigs）
//   与「修复 / 重新连接」（installMcp）只修复已签名的历史启动方式。
// - 条目形状与所有权判定住 mcpHostEntries。
// - 写盘只走 hostConfigWrite.atomicWrite：每个文件一把锁、锁里只读一次、备份从同一份字节写出、提交前后核对宿主有没有插写。
//   迁移前原文单独备份为 .nomi-backup-premigrate，排他创建、只存第一次；这次没写成就撤掉这次建的那份。
import fs from 'node:fs'

import { app } from 'electron'

import {
  HostConfigBusyError,
  HostConfigChangedError,
  HostConfigLockLostError,
  HostConfigWriteRefused,
  atomicWrite,
  hostConfigBackupFailed,
} from './hostConfigWrite'
import {
  bootableMcpConfig,
  classifyMcpEntry,
  type McpClientKey,
} from './mcpConfig'
import { builtinMcpClientConfigPath, isMcpClientAppInstalled } from './mcpDetectedClients'
import {
  needsBootUpgrade,
  nomiEntryTransport,
  parseNomiEntry,
  readNomiEntry,
  stableMcpPort,
  type RawNomiEntry,
} from './mcpHostEntries'
import { isMcpHttpLiveAt } from './mcpHttpEndpoint'
import { MCP_CLIENT_REGISTRY, isBuiltinMcpClient, type BuiltinMcpClient } from '../shared/mcpClientRegistry'

/** 迁移前那份原文的备份后缀：只存第一次（排他创建），installMcp 的 .nomi-backup 永远不碰它。 */
export const PRE_MIGRATION_BACKUP_SUFFIX = '.nomi-backup-premigrate'
const PRE_MIGRATION_BACKUP = { suffix: PRE_MIGRATION_BACKUP_SUFFIX, overwrite: false } as const

/** WorkBuddy 保持 stdio，Codex 的授权设置也依赖启动器配置。 */
const STAYS_STDIO: ReadonlySet<BuiltinMcpClient> = new Set(['workbuddy', 'codex'])
export type McpMigrationFailure =
  | 'not-migratable'
  | 'client-not-installed'
  | 'isolated-instance'
  | 'config-unreadable'
  | 'http-unavailable'
  | 'backup-failed'
  | 'write-failed'
  /** 读完之后宿主又改了这个文件：放弃，原文件不动，请重试。 */
  | 'host-changed'
  /** 配置文件是只读的：不挂链接、不碰它。 */
  | 'read-only'

export type McpMigrationResult =
  | { client: string; ok: true; kind: 'http' | 'forwarder'; backupPath: string | null }
  | { client: string; ok: false; reason: McpMigrationFailure }

export type McpRestoreResult =
  | { client: string; ok: true }
  | { client: string; ok: false; reason: 'no-backup' | 'write-failed' | 'isolated-instance' | 'host-changed' }

function migratable(client: string): client is BuiltinMcpClient {
  return isBuiltinMcpClient(client) && !STAYS_STDIO.has(client) && builtinMcpClientConfigPath(client) !== null
}

/** 这一条是不是 Nomi 自己写的 stdio 条目（所有权与写入门同一个判定；混合 / 别人写的 / 已迁移的都不算）。 */
function isNomiStdioEntry(client: McpClientKey, raw: RawNomiEntry | null | 'unreadable'): boolean {
  if (!raw || raw === 'unreadable' || nomiEntryTransport(client, raw) !== 'stdio') return false
  const state = classifyMcpEntry(client, { command: raw.command ?? '', args: raw.args ?? [], env: { ...(raw.env ?? {}) } })
  return state !== 'custom' && state !== 'absent' && state !== 'migrated-forwarder'
}

/** 连接卡顶部「要不要改过去」问的就是这份名单：只含装了、且已写着 Nomi 旧 stdio 条目、能迁移的宿主。 */
export function listMigratableMcpHosts(): BuiltinMcpClient[] {
  return (Object.keys(MCP_CLIENT_REGISTRY) as BuiltinMcpClient[]).filter(
    (client) => migratable(client) && isMcpClientAppInstalled(client) && isNomiStdioEntry(client, readNomiEntry(client)),
  )
}

export type McpMigrationState = {
  hosts: { client: BuiltinMcpClient; label: string }[]
  /** 「以后再说」按它记：到下一版再问。 */
  appVersion: string
}

/** 纯读：读名单与版本号，不铸任何东西、不改任何状态（界面每刷新一次都会调它）。 */
export function readMcpMigrationState(): McpMigrationState {
  return {
    hosts: listMigratableMcpHosts().map((client) => ({ client, label: MCP_CLIENT_REGISTRY[client].label })),
    appVersion: app.getVersion(),
  }
}

/** 迁移在锁里判定「不改」时抛它：原文件不动，结果里带原因。 */
class MigrationDeclined extends Error {
  constructor(readonly reason: McpMigrationFailure) {
    super(`migration declined: ${reason}`)
  }
}

type AlreadyMigrated = { kind: 'http' | 'forwarder' | null }

/** 锁里、拿着唯一一次读到的原文算新内容；已经是 Nomi 的直连 / 转发口就不写（重试幂等）。 */
function migratedContent(client: BuiltinMcpClient, port: number | null, original: Buffer | null, already: AlreadyMigrated): string | null {
  const isToml = MCP_CLIENT_REGISTRY[client].format === 'toml'
  const raw = parseNomiEntry(isToml ? 'toml' : 'json', original)
  if (raw === 'unreadable') throw new MigrationDeclined('config-unreadable')
  const transport = nomiEntryTransport(client, raw)
  if (transport === 'forwarder' && !needsBootUpgrade(client, raw)) {
    already.kind = transport
    return null
  }
  if (!isNomiStdioEntry(client, raw) && !needsBootUpgrade(client, raw)) throw new MigrationDeclined('not-migratable')
  // 新连接方式此刻没在稳定地址上活着：宿主保持原样，原来的连接照常可用。
  if (port === null || !isMcpHttpLiveAt(port)) throw new MigrationDeclined('http-unavailable')
  return bootableMcpConfig(client, MCP_CLIENT_REGISTRY[client].format, original, port)
}

function migrateOne(client: string, port: number | null): McpMigrationResult {
  const fail = (reason: McpMigrationFailure): McpMigrationResult => ({ client, ok: false, reason })
  if (!migratable(client)) return fail('not-migratable')
  if (!isMcpClientAppInstalled(client)) return fail('client-not-installed')
  const target = builtinMcpClientConfigPath(client)!
  const already: AlreadyMigrated = { kind: null }
  try {
    const { backupPath } = atomicWrite(target, (original) => migratedContent(client, port, original, already), { backup: PRE_MIGRATION_BACKUP })
    if (already.kind) {
      // 之前那次其实已经改好（例如提交后宿主紧接着又写了一次、被报成 host-changed）：重试如实报成功。
      const premigrate = `${target}${PRE_MIGRATION_BACKUP_SUFFIX}`
      return { client, ok: true, kind: already.kind, backupPath: fs.existsSync(premigrate) ? premigrate : null }
    }
    return { client, ok: true, kind: 'forwarder', backupPath }
  } catch (error) {
    if (error instanceof MigrationDeclined) return fail(error.reason)
    if (error instanceof HostConfigWriteRefused) {
      return fail(error.reason === 'isolated-instance' ? 'isolated-instance' : error.reason === 'config-read-only' ? 'read-only' : 'config-unreadable')
    }
    if (error instanceof HostConfigChangedError) return fail('host-changed')
    if (error instanceof HostConfigBusyError || error instanceof HostConfigLockLostError) return fail('write-failed')
    return fail(hostConfigBackupFailed(error) ? 'backup-failed' : 'write-failed')
  }
}

/**
 * 用户在迁移询问卡上点「改过去」/「再试一次」才会走到这里（唯一入口：IPC `nomi:capability:mcp-migrate`，
 * 由 mcpMigrationEntry.test.ts 钉死）。「同意」不靠凭据：只有登记的主窗口主帧能调（assertTrustedSender），
 * 每个宿主在锁里重核资格（装了、是 Nomi 自己写的旧 stdio 条目、能迁移），不满足一律 not-migratable；已迁移的再迁移幂等成功。
 * 每个宿主独立：一个失败不影响别的，失败的原文件一个字节都不动。
 */
export function migrateMcpHostsToHttp(clients: readonly string[]): McpMigrationResult[] {
  const port = stableMcpPort()
  return clients.map((client) => migrateOne(client, port))
}

/** 恢复迁移前的配置：逐字节写回那份原文，同样走写盘门（锁 + 同一套提交）。主进程能力；这一版界面上没有入口。 */
export function restorePreMigrationMcpConfig(client: string): McpRestoreResult {
  if (!isBuiltinMcpClient(client)) return { client, ok: false, reason: 'no-backup' }
  const target = builtinMcpClientConfigPath(client)
  const backup = target ? `${target}${PRE_MIGRATION_BACKUP_SUFFIX}` : null
  if (!target || !backup || !fs.existsSync(backup)) return { client, ok: false, reason: 'no-backup' }
  try {
    atomicWrite(target, (original) => {
      const restored = fs.readFileSync(backup)
      return original && original.equals(restored) ? null : restored
    })
    return { client, ok: true }
  } catch (error) {
    if (error instanceof HostConfigWriteRefused) return { client, ok: false, reason: 'isolated-instance' }
    if (error instanceof HostConfigChangedError) return { client, ok: false, reason: 'host-changed' }
    return { client, ok: false, reason: 'write-failed' }
  }
}
