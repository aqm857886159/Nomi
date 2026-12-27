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
import { isDeepStrictEqual } from 'node:util'
import type { McpTarget } from '../shared/mcpConnectionContract'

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
  mcpServerEntry,
  mcpTargetSchema,
  targetRevision,
  classifyMcpEntry,
  type McpClientKey,
} from './mcpConfig'
import { builtinMcpClientConfigPath, isMcpClientAppInstalled } from './mcpDetectedClients'
import {
  forwarderEntry,
  nomiEntryTransport,
  parseNomiDocument,
  readNomiDocument,
  stableMcpPort,
  type RawNomiEntry,
} from './mcpHostEntries'
import { isMcpHttpLiveAt } from './mcpHttpEndpoint'
import { MCP_CLIENT_REGISTRY, isBuiltinMcpClient, type BuiltinMcpClient } from '../shared/mcpClientRegistry'

/** 迁移前那份原文的备份后缀：只存第一次（排他创建），installMcp 的 .nomi-backup 永远不碰它。 */
const PRE_MIGRATION_BACKUP_SUFFIX = '.nomi-backup-premigrate'
const PRE_MIGRATION_BACKUP = { suffix: PRE_MIGRATION_BACKUP_SUFFIX, overwrite: false } as const

/** WorkBuddy 保持 stdio，Codex 的授权设置也依赖启动器配置。 */
const STAYS_STDIO: ReadonlySet<BuiltinMcpClient> = new Set(['workbuddy', 'codex'])
type McpMigrationFailure =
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
  | { client: string; ok: false; reason: McpMigrationFailure; targetChanged?: true }

function migratable(client: string): client is BuiltinMcpClient {
  return isBuiltinMcpClient(client) && !STAYS_STDIO.has(client) && builtinMcpClientConfigPath(client) !== null
}

/** 这一条是不是 Nomi 自己写的 stdio 条目（所有权与写入门同一个判定；混合 / 别人写的 / 已迁移的都不算）。 */
function isNomiStdioEntry(client: McpClientKey, raw: RawNomiEntry | null, launcher: ReturnType<typeof mcpServerEntry>): boolean {
  if (!raw || nomiEntryTransport(client, raw) !== 'stdio') return false
  const state = classifyMcpEntry(client, { command: raw.command ?? '', args: raw.args ?? [], env: raw.env }, launcher)
  return state === 'current' || state === 'development' || state === 'legacy-launcher'
    || state === 'auth-stale' || state === 'launcher-broken' || state === 'stale-development'
}

export type McpMigrationState = {
  hosts: { client: BuiltinMcpClient; label: string; revision: string }[]
  appVersion: string
}

/** 每一项的资格和版本来自同一份字节，重读名单不改变已经发出的条件。 */
function migrationCandidates(): McpMigrationState['hosts'] {
  return Object.keys(MCP_CLIENT_REGISTRY).flatMap((client) => {
    if (!migratable(client) || !isMcpClientAppInstalled(client)) return []
    const target = builtinMcpClientConfigPath(client)!
    const { label, format } = MCP_CLIENT_REGISTRY[client]
    const doc = readNomiDocument(format, target)
    if (!doc?.raw) return []
    const launcher = mcpServerEntry(client)
    if (!isNomiStdioEntry(client, doc.raw, launcher)) return []
    return [{ client, label, revision: targetRevision(client, target, format, doc, launcher) }]
  })
}

export function listMigratableMcpHosts(): BuiltinMcpClient[] {
  return migrationCandidates().map(({ client }) => client)
}

export function readMcpMigrationState(): McpMigrationState {
  return { hosts: migrationCandidates(), appVersion: app.getVersion() }
}

/** 迁移在锁里判定「不改」时抛它：原文件不动，结果里带原因。 */
class MigrationDeclined extends Error {
  constructor(readonly reason: McpMigrationFailure) {
    super(`migration declined: ${reason}`)
  }
}

function migrateOne({ client, revision }: McpTarget, port: number | null): McpMigrationResult {
  const fail = (reason: McpMigrationFailure): McpMigrationResult => ({ client, ok: false, reason })
  if (!migratable(client)) return fail('not-migratable')
  if (!isMcpClientAppInstalled(client)) return fail('client-not-installed')
  const target = builtinMcpClientConfigPath(client)!
  const { format } = MCP_CLIENT_REGISTRY[client]
  try {
    const { written, backupPath } = atomicWrite(target, (original) => {
      if (!isMcpClientAppInstalled(client)) throw new MigrationDeclined('client-not-installed')
      if (builtinMcpClientConfigPath(client) !== target) throw new MigrationDeclined('host-changed')
      const doc = parseNomiDocument(format, original)
      if (!doc) throw new MigrationDeclined('config-unreadable')
      const launcher = mcpServerEntry(client)
      const desired = port === null ? null : forwarderEntry(port, launcher)
      // 提交后宿主热写：只有当前实例的完整后态能幂等返回，不能仅凭转发口类型。
      if (desired && isDeepStrictEqual(doc.identity, desired)) return null
      if (targetRevision(client, target, format, doc, launcher) !== revision) throw new MigrationDeclined('host-changed')
      if (!isNomiStdioEntry(client, doc.raw, launcher)) throw new MigrationDeclined('not-migratable')
      if (!desired || port === null || !isMcpHttpLiveAt(port)) throw new MigrationDeclined('http-unavailable')
      return doc.replace(desired)
    }, { backup: PRE_MIGRATION_BACKUP })
    if (!written) {
      // 之前那次其实已经改好（例如提交后宿主紧接着又写了一次、被报成 host-changed）：重试如实报成功。
      const premigrate = `${target}${PRE_MIGRATION_BACKUP_SUFFIX}`
      return { client, ok: true, kind: 'forwarder', backupPath: fs.existsSync(premigrate) ? premigrate : null }
    }
    return { client, ok: true, kind: 'forwarder', backupPath }
  } catch (error) {
    if (error instanceof MigrationDeclined) {
      if (error.reason === 'host-changed') return { client, ok: false, reason: error.reason, targetChanged: true }
      return fail(error.reason)
    }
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
export function migrateMcpHostsToHttp(clients: readonly McpTarget[]): McpMigrationResult[] {
  const port = stableMcpPort()
  return clients.map((candidate) => {
    const parsed = mcpTargetSchema.safeParse(candidate)
    return parsed.success ? migrateOne(parsed.data, port) : { client: '', ok: false, reason: 'not-migratable' }
  })
}
