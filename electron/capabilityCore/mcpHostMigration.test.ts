// 第 3 段（宿主配置迁移到本机 HTTP）的必红测试。合同见 docs/plan/2026-10-09-mcp-host-migration.md。
// 全部走临时 HOME / 临时 APPDATA / 临时 capability 目录；不碰任何真实宿主配置。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let homeDir = ''
const originalExecPath = process.execPath

vi.mock('electron', () => ({
  app: { getAppPath: () => path.join(homeDir, 'repo'), getPath: () => homeDir, getVersion: () => '9.9.9', get isPackaged() { return true } },
}))
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, default: { ...actual, homedir: () => homeDir }, homedir: () => homeDir }
})

import { installMcp as writeEntry, readMcpInfo, repairStaleMcpConfigs, uninstallMcp as revokeEntry } from './mcpConfig'
import {
  migrateMcpHostsToHttp as submitBatch,
  readMcpMigrationState,
} from './mcpHostMigration'
import { HostConfigBusyError } from './hostConfigWrite'
import { builtinMcpClientConfigPath } from './mcpDetectedClients'
import { buildMcpHttpHostEntry, MCP_HTTP_DEFAULT_PORT, mcpHttpUrl, writeMcpHttpEndpoint } from './mcpHttpEndpoint'
import { CAPABILITY_DIR_ENV, MCP_CLIENT_ENV, MCP_CLIENT_PROOF_ENV, ensureToken, signMcpClient, verifyMcpClient } from './security'
import { BUILTIN_MCP_CLIENTS, type BuiltinMcpClient } from '../shared/mcpClientRegistry'

const listMigratableMcpHosts = () => readMcpMigrationState().hosts.map(({ client }) => client)

// Existing synchronous fixtures perform a complete read + click. Interleaving cases
// below hold the original observation across the edit and submit it unchanged.
function observe(client: string) {
  return { client, revision: readMcpInfo(0).clients[client].revision }
}
function installMcp(client: string) {
  const { revision, installed } = readMcpInfo(0).clients[client]
  return writeEntry({ client, revision, intent: installed ? 'rewrite' : 'connect' })
}
function uninstallMcp(client: string) {
  return revokeEntry({ ...observe(client), intent: 'revoke' })
}
function migrateMcpHostsToHttp(clients: readonly string[]) {
  return submitBatch(clients.map(observe))
}

const PREMIGRATE = '.nomi-backup-premigrate'
const EIO = () => Object.assign(new Error('io'), { code: 'EIO' })
const roots: string[] = []
/** 本平台真有配置路径的内置宿主（Linux 没有 Claude Desktop）。 */
const HOSTS = BUILTIN_MCP_CLIENTS.filter((c) => c !== 'nomi-acp' && (c !== 'claude-desktop' || process.platform !== 'linux'))

function cfg(client: BuiltinMcpClient): string {
  // 路径解析跟着 beforeEach 里替换过的 HOME / APPDATA 走
  return builtinMcpClientConfigPath(client)!
}
function bytes(file: string): Buffer | null {
  return fs.existsSync(file) ? fs.readFileSync(file) : null
}
/** 摆好一个「装过、且已写着 Nomi 旧 stdio 条目、并带一个别的服务器」的宿主。 */
function seedStdioHost(client: BuiltinMcpClient): void {
  const target = cfg(client)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  if (client !== 'claude') fs.writeFileSync(path.join(path.dirname(target), 'installed-marker'), '1')
  if (client === 'codex') {
    fs.writeFileSync(target, '[mcp_servers.other]\ncommand = "npx"\nargs = ["x"]\n\n[profiles.p]\nmodel = "m"\n')
  } else {
    fs.writeFileSync(target, JSON.stringify({ theme: 'keep', mcpServers: { other: { command: 'npx', args: ['x'] } } }, null, 2))
  }
  expect(installMcp(client).ok).toBe(true)
}
function seedAll(): void {
  for (const c of HOSTS) seedStdioHost(c)
}
function snapshotAll(): Map<string, Buffer | null> {
  return new Map(HOSTS.map((c) => [c, bytes(cfg(c))]))
}
function noPremigrateFiles(): boolean {
  return HOSTS.every((c) => !fs.existsSync(`${cfg(c)}${PREMIGRATE}`))
}

beforeEach(() => {
  homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcpmig-'))
  roots.push(homeDir)
  const appCommand = process.platform === 'darwin'
    ? path.join(homeDir, 'Current Nomi.app', 'Contents', 'MacOS', 'Nomi')
    : path.join(homeDir, process.platform === 'win32' ? 'Nomi.exe' : 'Nomi')
  Object.defineProperty(process, 'execPath', { value: appCommand, configurable: true })
  // 打包态：启动修复只在有可持久的打包启动器时才会重写（开发态启动器直接跳过）
  const script = process.platform === 'darwin'
    ? path.join(homeDir, 'Current Nomi.app', 'Contents', 'Resources', 'app.asar', 'dist-electron', 'capabilityCore', 'mcpNodeLauncher.js')
    : path.join(homeDir, 'resources', 'app.asar', 'dist-electron', 'capabilityCore', 'mcpNodeLauncher.js')
  const helper = process.platform === 'darwin'
    ? path.join(homeDir, 'Current Nomi.app', 'Contents', 'Frameworks', 'Nomi Helper.app', 'Contents', 'MacOS', 'Nomi Helper')
    : appCommand
  for (const file of [appCommand, helper, script, script.replace('mcpNodeLauncher', 'mcpHttpForwarder')]) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, '', { mode: 0o755 })
  }
  vi.stubEnv(CAPABILITY_DIR_ENV, path.join(homeDir, '.nomi-cap'))
  vi.stubEnv('APPDATA', path.join(homeDir, 'AppData', 'Roaming'))
  vi.stubEnv('XDG_CONFIG_HOME', path.join(homeDir, '.config'))
  // 服务端自己选端口的函数认显式覆盖；本进程在这个端口上「活着」= 端点文件指向它且 pid 是自己
  vi.stubEnv('NOMI_MCP_HTTP_PORT', String(MCP_HTTP_DEFAULT_PORT))
  writeMcpHttpEndpoint(MCP_HTTP_DEFAULT_PORT)
  fs.mkdirSync(path.join(homeDir, '.claude'), { recursive: true })
  fs.writeFileSync(path.join(homeDir, '.claude', 'installed-marker'), '1')
  ensureToken()
})
afterEach(() => {
  Object.defineProperty(process, 'execPath', { value: originalExecPath, configurable: true })
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true })
})

describe('不点同意 = 零改动', () => {
  it('读状态、列可迁移宿主、启动修复：五个宿主配置的字节一个都不变，也不产生迁移前备份', () => {
    seedAll()
    const before = snapshotAll()
    readMcpInfo(0)
    listMigratableMcpHosts()
    repairStaleMcpConfigs()
    for (const c of HOSTS) expect(bytes(cfg(c)), c).toEqual(before.get(c))
    expect(noPremigrateFiles()).toBe(true)
  })

  it('启动修复永远不把 stdio 改成 HTTP：条目过期被修时仍是 stdio 形状', () => {
    seedAll()
    // 把条目的身份印记换成错的 → auth-stale，启动修复会重写它们
    for (const c of HOSTS) {
      const file = cfg(c)
      const text = fs.readFileSync(file, 'utf8')
      const tampered = text.replace(/(NOMI_MCP_CLIENT_PROOF"?\s*[:=]\s*")[^"]+/, '$1tampered')
      expect(tampered, c).not.toBe(text)
      fs.writeFileSync(file, tampered)
    }
    const result = repairStaleMcpConfigs()
    expect(result.changed).toBe(true) // 确实走了重写路径，下面的断言才有意义
    for (const c of HOSTS) {
      const text = fs.readFileSync(cfg(c), 'utf8')
      expect(text, c).not.toContain(mcpHttpUrl(MCP_HTTP_DEFAULT_PORT))
      expect(text, c).not.toMatch(/http_headers|"headers"|"type"\s*:\s*"http"/)
      expect(text, c).toContain('NOMI_MCP_STDIO')
    }
    expect(noPremigrateFiles()).toBe(true)
  })
})

describe('同意后：按宿主写不同形状，保留别的服务器', () => {
  it('列出的是真有旧 stdio 条目、能迁移的宿主；WorkBuddy 不在其中，没有 Nomi 条目的宿主也不在', () => {
    seedAll()
    const listed = listMigratableMcpHosts()
    expect(listed).not.toContain('workbuddy')
    for (const c of ['claude', 'cursor'] as const) expect(listed).toContain(c)
    fs.rmSync(cfg('cursor'))
    expect(listMigratableMcpHosts()).not.toContain('cursor')
  })

  it.each(['claude', 'cursor'] as const)('%s：迁移到 HTTP 也保留带签名的后台启动入口', (client) => {
    seedAll()
    expect(migrateMcpHostsToHttp([client])[0]).toMatchObject({ ok:true, kind:'forwarder' })
    const config = JSON.parse(fs.readFileSync(cfg(client), 'utf8'))
    expect(config.theme).toBe('keep')
    expect(config.mcpServers.other).toEqual({ command: 'npx', args: ['x'] })
    const {args, env, url} = config.mcpServers.nomi
    expect(url).toBeUndefined()
    expect(args[0]).toContain('mcpHttpForwarder.js')
    expect(env.NOMI_MCP_APP_COMMAND).toBe(process.execPath)
    expect(env.NOMI_MCP_HTTP_URL).toBe(mcpHttpUrl(MCP_HTTP_DEFAULT_PORT))
    expect(verifyMcpClient(env[MCP_CLIENT_ENV], env[MCP_CLIENT_PROOF_ENV])).toBe(client)
  })

  it('upgrades signed Codex v3 writes profiles to auto once and backs up the previous table', () => {
    seedAll()
    const current = bytes(cfg('codex'))!.toString()
    const legacy = current.replace('NOMI_MCP_CONFIG_VERSION = "4"', 'NOMI_MCP_CONFIG_VERSION = "3"')
      .replace('default_tools_approval_mode = "auto"', 'default_tools_approval_mode = "writes"')
    fs.writeFileSync(cfg('codex'), legacy)
    expect(repairStaleMcpConfigs().changed).toBe(true)
    expect(bytes(cfg('codex') + '.nomi-backup')!.toString()).toBe(legacy)
    expect(bytes(cfg('codex'))!.toString()).toBe(current)
    expect(repairStaleMcpConfigs().changed).toBe(false)
  })

  it('Codex keeps its auto-mode launcher, upgrades previously migrated direct HTTP, and preserves other tables', () => {
    seedAll()
    expect(listMigratableMcpHosts()).not.toContain('codex')
    const original = bytes(cfg('codex'))!
    expect(migrateMcpHostsToHttp(['codex'])[0]).toMatchObject({ok:false, reason:'not-migratable'})
    expect(bytes(cfg('codex'))).toEqual(original)
    const http = buildMcpHttpHostEntry('codex')!
    const fields = Object.entries(http.headers).map(([k,v]) => `${k} = "${v}"`).join(', ')
    const legacy = original.toString().split('[mcp_servers.nomi]')[0] + `[mcp_servers.nomi]\nurl = "${http.url}"\nhttp_headers = { ${fields} }\n`
    fs.writeFileSync(cfg('codex'), legacy)
    expect(repairStaleMcpConfigs().changed).toBe(true)
    expect(bytes(cfg('codex') + '.nomi-backup')!.toString()).toBe(legacy)
    const text = fs.readFileSync(cfg('codex'), 'utf8')
    expect(text).toContain('[mcp_servers.other]')
    expect(text).toContain('[profiles.p]')
    expect(text).toContain('mcpNodeLauncher.js')
    expect(text).toContain('default_tools_approval_mode = "auto"')
    expect(text.match(/\[mcp_servers\.nomi\]/g)).toHaveLength(1)
    expect(repairStaleMcpConfigs().changed).toBe(false)
  })

  it('repairs only signed legacy direct HTTP and forwarders missing the boot command', () => {
    seedAll()
    setJsonEntry('cursor', buildMcpHttpHostEntry('cursor'))
    setJsonEntry('claude', { type:'http', ...buildMcpHttpHostEntry('claude'), headers: { 'x-nomi-mcp-client':'claude', 'x-nomi-mcp-client-proof':'forged' } })
    const custom = bytes(cfg('claude'))
    expect(repairStaleMcpConfigs().changed).toBe(true)
    expect(bytes(cfg('claude'))).toEqual(custom)
    const entry = JSON.parse(fs.readFileSync(cfg('cursor'), 'utf8')).mcpServers.nomi
    expect(entry.args[0]).toContain('mcpHttpForwarder.js')
    delete entry.env.NOMI_MCP_APP_COMMAND
    setJsonEntry('cursor', entry)
    expect(repairStaleMcpConfigs().changed).toBe(true)
    expect(JSON.parse(fs.readFileSync(cfg('cursor'), 'utf8')).mcpServers.nomi.env.NOMI_MCP_APP_COMMAND).toBe(process.execPath)
    expect(repairStaleMcpConfigs().changed).toBe(false)
  })

  it.skipIf(!HOSTS.includes('claude-desktop'))('Claude Desktop：写 stdio→HTTP 转发口，不写 url', () => {
    seedAll()
    expect(migrateMcpHostsToHttp(['claude-desktop'])[0]).toMatchObject({ ok: true, client: 'claude-desktop' })
    const entry = JSON.parse(fs.readFileSync(cfg('claude-desktop'), 'utf8')).mcpServers.nomi
    expect(entry.url).toBeUndefined()
    expect(entry.args.join(' ')).toMatch(/mcpHttpForwarder\.js/)
    expect(entry.env.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(entry.env.NOMI_MCP_APP_COMMAND).toBe(process.execPath)
    expect(verifyMcpClient(entry.env[MCP_CLIENT_ENV], entry.env[MCP_CLIENT_PROOF_ENV])).toBe('claude-desktop')
  })

  it('WorkBuddy 保持 stdio：请求迁移被拒，文件字节不变', () => {
    seedAll()
    const before = bytes(cfg('workbuddy'))
    expect(migrateMcpHostsToHttp(['workbuddy'])[0]).toMatchObject({ ok: false, reason: 'not-migratable' })
    expect(bytes(cfg('workbuddy'))).toEqual(before)
  })
})

describe('新连接方式此刻用不了：拒绝迁移，宿主保持 stdio', () => {
  it('端点文件不存在（服务没起来 / 端口被占没记下）：全部报 http-unavailable，字节不变，没有备份', () => {
    seedAll()
    fs.rmSync(path.join(homeDir, '.nomi-cap', 'mcp-http.json'))
    const before = snapshotAll()
    const results = migrateMcpHostsToHttp(['claude', 'cursor'])
    expect(results.map((r) => (r.ok ? 'ok' : r.reason))).toEqual(['http-unavailable', 'http-unavailable'])
    for (const c of HOSTS) expect(bytes(cfg(c)), c).toEqual(before.get(c))
    expect(noPremigrateFiles()).toBe(true)
  })

  it('端点文件指向别的端口，或写它的进程已经死了：同样拒绝', () => {
    seedAll()
    const before = bytes(cfg('claude'))
    writeMcpHttpEndpoint(MCP_HTTP_DEFAULT_PORT + 1)
    expect(migrateMcpHostsToHttp(['claude'])[0]).toMatchObject({ ok: false, reason: 'http-unavailable' })
    const file = path.join(homeDir, '.nomi-cap', 'mcp-http.json')
    fs.writeFileSync(file, JSON.stringify({ url: mcpHttpUrl(MCP_HTTP_DEFAULT_PORT), port: MCP_HTTP_DEFAULT_PORT, pid: 2147483000 }))
    expect(migrateMcpHostsToHttp(['claude'])[0]).toMatchObject({ ok: false, reason: 'http-unavailable' })
    expect(bytes(cfg('claude'))).toEqual(before)
  })

  it('显式要随机端口（0）不是稳定地址：拒绝，绝不把临时端口写进宿主', () => {
    seedAll()
    vi.stubEnv('NOMI_MCP_HTTP_PORT', '0')
    const before = bytes(cfg('claude'))
    expect(migrateMcpHostsToHttp(['claude'])[0]).toMatchObject({ ok: false, reason: 'http-unavailable' })
    expect(bytes(cfg('claude'))).toEqual(before)
  })
})

describe('失败只影响那一个宿主，且原文件一个字节都不动', () => {
  it('配置不是合法 JSON：拒绝，原样保留，结果里有原因；别的宿主照常迁移', () => {
    seedAll()
    fs.writeFileSync(cfg('cursor'), '{ not json')
    const before = bytes(cfg('cursor'))
    const results = migrateMcpHostsToHttp(['cursor', 'claude'])
    expect(results[0]).toMatchObject({ client: 'cursor', ok: false, reason: 'config-unreadable' })
    expect(results[1]).toMatchObject({ client: 'claude', ok: true })
    expect(bytes(cfg('cursor'))).toEqual(before)
    expect(fs.existsSync(`${cfg('cursor')}.nomi-tmp`)).toBe(false)
  })

  it('迁移前备份写不出来：不改原文件，报 backup-failed', () => {
    seedAll()
    const before = bytes(cfg('claude'))
    const real = fs.writeFileSync
    vi.spyOn(fs, 'writeFileSync').mockImplementation(((file: fs.PathOrFileDescriptor, data: string | NodeJS.ArrayBufferView, options?: fs.WriteFileOptions) => {
      if (String(file).includes(`${PREMIGRATE}.part`)) throw EIO()
      return real(file, data, options)
    }) as typeof fs.writeFileSync)
    expect(migrateMcpHostsToHttp(['claude'])[0]).toMatchObject({ ok: false, reason: 'backup-failed' })
    expect(bytes(cfg('claude'))).toEqual(before)
    expect(noPremigrateFiles()).toBe(true)
  })

  it('临时文件换名失败：不改原文件，报 write-failed，不留临时文件', () => {
    seedAll()
    const before = bytes(cfg('cursor'))
    // 只让「临时文件换成配置本体」这一步失败（备份的换名放行），才是真的换名失败
    const real = fs.renameSync
    vi.spyOn(fs, 'renameSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (!String(to).includes('.nomi-backup')) throw EIO()
      return real(from, to)
    }) as typeof fs.renameSync)
    expect(migrateMcpHostsToHttp(['cursor'])[0]).toMatchObject({ ok: false, reason: 'write-failed' })
    expect(bytes(cfg('cursor'))).toEqual(before)
    expect(fs.existsSync(`${cfg('cursor')}.nomi-tmp`)).toBe(false)
  })
})

describe('再试一次只动失败的宿主', () => {
  it('第一次 cursor 配置不可读；修好后重新确认 cursor：claude 已改好的字节不变', () => {
    seedAll()
    fs.writeFileSync(cfg('cursor'), '{ not json')
    const first = migrateMcpHostsToHttp(['claude', 'cursor'])
    expect(first.map((r) => r.ok)).toEqual([true, false])
    const claudeMigrated = bytes(cfg('claude'))
    seedStdioHost('cursor')
    const failed = new Set(first.filter((row) => !row.ok).map((row) => row.client))
    const retried = submitBatch(readMcpMigrationState().hosts
      .filter(({ client }) => failed.has(client))
      .map(({ client, revision }) => ({ client, revision })))
    expect(retried).toHaveLength(1)
    expect(retried[0]).toMatchObject({ client: 'cursor', ok: true })
    expect(bytes(cfg('claude'))).toEqual(claudeMigrated)
  })
})

describe('迁移前备份', () => {
  it('备份是迁移前逐字节原文；之后再写（重装、再迁移）不覆盖它', () => {
    seedAll()
    const original = bytes(cfg('claude'))!
    expect(migrateMcpHostsToHttp(['claude'])[0].ok).toBe(true)
    expect(bytes(`${cfg('claude')}${PREMIGRATE}`)).toEqual(original)
    // 用户拿备份盖回旧连接、又加了别的服务器、重新连接（.nomi-backup 被换掉），然后第二次同意迁移
    fs.copyFileSync(`${cfg('claude')}${PREMIGRATE}`, cfg('claude'))
    const later = JSON.parse(fs.readFileSync(cfg('claude'), 'utf8'))
    later.mcpServers.later = { command: 'later' }
    fs.writeFileSync(cfg('claude'), JSON.stringify(later, null, 2))
    expect(installMcp('claude').ok).toBe(true)
    expect(fs.readFileSync(cfg('claude'), 'utf8')).toContain('"later"')
    expect(migrateMcpHostsToHttp(['claude'])[0].ok).toBe(true)
    expect(bytes(`${cfg('claude')}${PREMIGRATE}`)).toEqual(original)
  })
})

/** 把身份印记弄坏（模拟握手失败 → 用户点「修复」）。 */
function breakProof(client: BuiltinMcpClient): void {
  const text = fs.readFileSync(cfg(client), 'utf8')
  const broken = text.replace(/(proof"?\s*[:=]\s*")[^"]+/i, '$1broken')
  expect(broken, client).not.toBe(text)
  fs.writeFileSync(cfg(client), broken)
}
const TRANSPORT_HOSTS = HOSTS.filter((c) => c !== 'workbuddy' && c !== 'codex')

describe('评审 1：「修复 / 重新连接」不能改变传输方式', () => {
  it('已迁移的条目被点「修复」（installMcp）：仍是同一种传输，身份重新签好，没有降回 stdio', () => {
    seedAll()
    migrateMcpHostsToHttp(TRANSPORT_HOSTS)
    for (const c of TRANSPORT_HOSTS) breakProof(c)
    for (const c of TRANSPORT_HOSTS) expect(installMcp(c).ok, c).toBe(true)
    for (const c of TRANSPORT_HOSTS) {
      const text = fs.readFileSync(cfg(c), 'utf8')
      expect(text, c).not.toContain('NOMI_MCP_STDIO')
      expect(text, c).not.toContain('mcpNodeLauncher')
      expect(text, c).not.toContain('broken')
      if (c === 'claude-desktop') expect(text).toContain('mcpHttpForwarder')
      else expect(text, c).toContain(mcpHttpUrl(MCP_HTTP_DEFAULT_PORT))
    }
    const claude = JSON.parse(fs.readFileSync(cfg('claude'), 'utf8')).mcpServers
    expect(claude.nomi.args[0]).toContain('mcpHttpForwarder.js')
    expect(claude.other).toEqual({ command: 'npx', args: ['x'] })
  })

  it('已迁移但 HTTP 服务没有稳定地址（隔离实例）：修复拒绝，不降回 stdio，文件不动', () => {
    seedAll()
    migrateMcpHostsToHttp(['claude'])
    const before = bytes(cfg('claude'))
    vi.stubEnv('NOMI_MCP_HTTP_PORT', '0')
    expect(installMcp('claude')).toMatchObject({ ok: false, reason: 'http-unavailable' })
    expect(bytes(cfg('claude'))).toEqual(before)
  })

  it('没点「改过去」：连接 / 修复 / 启动修复都不会产生任何传输方式的改变', () => {
    seedAll()
    for (const c of HOSTS) {
      expect(installMcp(c).ok, c).toBe(true)
      const text = fs.readFileSync(cfg(c), 'utf8')
      expect(text, c).toContain('NOMI_MCP_STDIO')
      expect(text, c).not.toMatch(/http_headers|"headers"|mcpHttpForwarder|"type"\s*:\s*"http"/)
    }
    repairStaleMcpConfigs()
    expect(listMigratableMcpHosts().sort()).toEqual(TRANSPORT_HOSTS.filter((c) => c !== 'claude-desktop' || process.platform !== 'linux').sort())
  })
})

describe('评审 2：并发与宿主热写', () => {
  it('两个迁移同时碰同一个目标：只有持锁的那个写，另一个如实失败，临时文件各用各的、不串、不残留', () => {
    seedAll()
    vi.stubEnv('NOMI_HOST_LOCK_WAIT_MS', '50')
    const tmpNames: string[] = []
    const realWrite = fs.writeFileSync
    vi.spyOn(fs, 'writeFileSync').mockImplementation(((file: fs.PathOrFileDescriptor, data: string | NodeJS.ArrayBufferView, options?: fs.WriteFileOptions) => {
      if (String(file).includes('.nomi-tmp')) tmpNames.push(path.basename(String(file)))
      return realWrite(file, data, options)
    }) as typeof fs.writeFileSync)
    let second: ReturnType<typeof migrateMcpHostsToHttp> | null = null
    let installError: unknown = null
    vi.mocked(fs.writeFileSync).mockImplementation(((file: fs.PathOrFileDescriptor, data: string | NodeJS.ArrayBufferView, options?: fs.WriteFileOptions) => {
      if (String(file).includes('.nomi-tmp')) tmpNames.push(path.basename(String(file)))
      realWrite(file, data, options)
      // 第一个迁移正持着锁、在做迁移前备份：第二个实例此刻来迁移同一个文件
      if (String(file).includes(`${PREMIGRATE}.part`) && !second) {
        second = migrateMcpHostsToHttp(['claude'])
        // 用户此刻在连接卡点了「重新连接」：写入同一个文件，也要排队（抢不到锁就如实失败，不交叉写）
        try { installMcp('claude') } catch (error) { installError = error }
      }
    }) as typeof fs.writeFileSync)
    const first = migrateMcpHostsToHttp(['claude'])
    expect(first[0]).toMatchObject({ ok: true })
    expect(second![0]).toMatchObject({ ok: false, reason: 'write-failed' })
    expect(installError).toBeInstanceOf(HostConfigBusyError)
    expect(tmpNames).toHaveLength(1)
    expect(tmpNames[0]).toMatch(/\.nomi-tmp\.\d+\.[0-9a-f]+$/)
    const left = fs.readdirSync(path.dirname(cfg('claude'))).filter((n) => /nomi-tmp|\.part|nomi-lock/.test(n))
    expect(left).toEqual([])
    expect(JSON.parse(fs.readFileSync(cfg('claude'), 'utf8')).mcpServers.nomi.args[0]).toContain('mcpHttpForwarder.js')
  })

  it.each(['claude', 'codex'] as const)('%s：读完之后宿主又改了文件：放弃迁移，宿主写的内容原样保留', (client) => {
    seedAll()
    const hostWrote = client === 'codex'
      ? fs.readFileSync(cfg(client), 'utf8') + '\n[mcp_servers.hostadded]\ncommand = "x"\n'
      : JSON.stringify({ ...JSON.parse(fs.readFileSync(cfg(client), 'utf8')), hostAdded: true }, null, 2)
    const realWrite = fs.writeFileSync
    vi.spyOn(fs, 'writeFileSync').mockImplementation(((file: fs.PathOrFileDescriptor, data: string | NodeJS.ArrayBufferView, options?: fs.WriteFileOptions) => {
      realWrite(file, data, options)
      if (String(file).includes(client === 'codex' ? '.nomi-backup.part' : `${PREMIGRATE}.part`)) realWrite(cfg(client), hostWrote) // 宿主此刻写了它自己的改动
    }) as typeof fs.writeFileSync)
    const write = () => client === 'codex' ? installMcp(client) : migrateMcpHostsToHttp([client])[0]
    if (client === 'codex') expect(write).toThrow()
    else expect(write()).toMatchObject({ ok: false, reason: 'host-changed' })
    expect(fs.readFileSync(cfg(client), 'utf8')).toBe(hostWrote)
    // 这次没迁成：不留、不锁定一份「迁移前备份」（否则以后恢复回到的是宿主改之前的旧版）
    expect(fs.existsSync(`${cfg(client)}${PREMIGRATE}`)).toBe(false)
    expect(fs.readdirSync(path.dirname(cfg(client))).filter((n) => /nomi-tmp|nomi-lock/.test(n))).toEqual([])
  })

  it('迁移前备份是排他创建：已经存在就保留原样，不会被第二个写入者覆盖', () => {
    seedAll()
    fs.writeFileSync(`${cfg('claude')}${PREMIGRATE}`, 'SENTINEL')
    expect(migrateMcpHostsToHttp(['claude'])[0]).toMatchObject({ ok: true })
    expect(fs.readFileSync(`${cfg('claude')}${PREMIGRATE}`, 'utf8')).toBe('SENTINEL')
  })

  it('端点文件是另一个还活着的进程写的（别的 Nomi 实例占着这个地址）：不迁移', () => {
    seedAll()
    const file = path.join(homeDir, '.nomi-cap', 'mcp-http.json')
    fs.writeFileSync(file, JSON.stringify({ url: mcpHttpUrl(MCP_HTTP_DEFAULT_PORT), port: MCP_HTTP_DEFAULT_PORT, pid: process.ppid }))
    const before = bytes(cfg('claude'))
    expect(migrateMcpHostsToHttp(['claude'])[0]).toMatchObject({ ok: false, reason: 'http-unavailable' })
    expect(bytes(cfg('claude'))).toEqual(before)
  })
})

describe('评审 4：迁移后的条目有自己的分类，不会被当成「另一份 Nomi」', () => {
  it('各宿主迁移后：HTTP 宿主 migrated-forwarder，Codex/WorkBuddy 不变；谁都不是 launcher-elsewhere', () => {
    seedAll()
    migrateMcpHostsToHttp(TRANSPORT_HOSTS)
    const clients = readMcpInfo(0).clients
    for (const c of TRANSPORT_HOSTS) {
      expect(clients[c].configState, c).toBe('migrated-forwarder')
      expect(clients[c].configState).not.toBe('launcher-elsewhere')
    }
    expect(clients.workbuddy.configState).not.toMatch(/migrated|elsewhere/)
    expect(listMigratableMcpHosts()).toEqual(HOSTS.includes('workbuddy') ? [] : [])
  })
})

describe('评审后自审：同类入口一并收口', () => {
  it('撤销接入也在锁里、换名前比对：宿主在读完之后改了文件，撤销放弃，宿主内容保留', () => {
    seedAll()
    const hostWrote = JSON.stringify({ ...JSON.parse(fs.readFileSync(cfg('cursor'), 'utf8')), hostAdded: true }, null, 2)
    const realWrite = fs.writeFileSync
    vi.spyOn(fs, 'writeFileSync').mockImplementation(((file: fs.PathOrFileDescriptor, data: string | NodeJS.ArrayBufferView, options?: fs.WriteFileOptions) => {
      realWrite(file, data, options)
      if (String(file).includes('.nomi-backup.part')) realWrite(cfg('cursor'), hostWrote)
    }) as typeof fs.writeFileSync)
    expect(() => uninstallMcp('cursor')).toThrow()
    expect(fs.readFileSync(cfg('cursor'), 'utf8')).toBe(hostWrote)
  })

  it('Codex 配置末尾没有换行时，连接 / 迁移不会吃掉最后一个字符', () => {
    seedAll()
    fs.writeFileSync(cfg('codex'), ['[profiles.p]', 'model = "m"', '# bye bonus'].join(String.fromCharCode(10)))
    expect(installMcp('codex').ok).toBe(true)
    expect(fs.readFileSync(cfg('codex'), 'utf8')).toContain('# bye bonus')
    expect(migrateMcpHostsToHttp(['codex'])[0]).toMatchObject({ ok: false, reason: 'not-migratable' })
    expect(fs.readFileSync(cfg('codex'), 'utf8')).toContain('# bye bonus')
  })
})

/** 把宿主里 Nomi 那一条换成任意形状（JSON 宿主）。 */
function setJsonEntry(client: BuiltinMcpClient, entry: unknown): void {
  const config = JSON.parse(fs.readFileSync(cfg(client), 'utf8'))
  config.mcpServers.nomi = entry
  fs.writeFileSync(cfg(client), JSON.stringify(config, null, 2))
}

describe('复审阻断 4：混合或伪造的条目不许被「修复 / 重新连接」改掉传输方式', () => {
  it('旧 stdio 条目里残留一个 url（两种写法混在一起）：连接 / 修复拒绝，字节不变；分类是 custom，不进迁移名单，迁移也不动它', () => {
    seedAll()
    const stdio = JSON.parse(fs.readFileSync(cfg('cursor'), 'utf8')).mcpServers.nomi
    setJsonEntry('cursor', { ...stdio, url: mcpHttpUrl(MCP_HTTP_DEFAULT_PORT) })
    const before = bytes(cfg('cursor'))
    expect(installMcp('cursor')).toMatchObject({ ok: false, reason: 'entry-not-owned' })
    const backup = bytes(cfg('cursor') + '.nomi-backup')
    expect(uninstallMcp('cursor')).toMatchObject({ ok: false, reason: 'entry-not-owned' })
    expect(bytes(cfg('cursor') + '.nomi-backup')).toEqual(backup)
    repairStaleMcpConfigs()
    expect(readMcpInfo(0).clients.cursor.configState).toBe('custom')
    expect(listMigratableMcpHosts()).not.toContain('cursor')
    expect(migrateMcpHostsToHttp(['cursor'])[0]).toMatchObject({ ok: false, reason: 'not-migratable' })
    expect(bytes(cfg('cursor'))).toEqual(before)
  })

  it('迁移后的直连条目被人加了一个 command（地址、身份头都对）：仍是混合条目，修复拒绝，不按任何一种传输重写', () => {
    seedAll()
    const migrated = buildMcpHttpHostEntry('cursor')!
    setJsonEntry('cursor', { ...migrated, command: 'someone-else' })
    const before = bytes(cfg('cursor'))
    expect(readMcpInfo(0).clients.cursor.configState).toBe('custom')
    expect(installMcp('cursor')).toMatchObject({ ok: false, reason: 'entry-not-owned' })
    expect(bytes(cfg('cursor'))).toEqual(before)
  })

  it.each([
    ['外部地址', 'http://evil.example/mcp'],
    ['本机别的端口', 'http://127.0.0.1:1/mcp'],
    ['别的路径', `http://127.0.0.1:${MCP_HTTP_DEFAULT_PORT}/other`],
  ])('长得像直连条目但地址不是本实例的稳定地址（%s）：不是 migrated-http，修复拒绝、字节不变', (_label, url) => {
    seedAll()
    const migrated = { type: 'http', ...buildMcpHttpHostEntry('claude')! }
    setJsonEntry('claude', { ...migrated, url })
    const before = bytes(cfg('claude'))
    expect(readMcpInfo(0).clients.claude.configState).toBe('custom')
    expect(installMcp('claude')).toMatchObject({ ok: false, reason: 'entry-not-owned' })
    const backup = bytes(cfg('claude') + '.nomi-backup')
    expect(uninstallMcp('claude')).toMatchObject({ ok: false, reason: 'entry-not-owned' })
    expect(bytes(cfg('claude') + '.nomi-backup')).toEqual(backup)
    expect(bytes(cfg('claude'))).toEqual(before)
  })

  it('直连条目的身份头是别的宿主的（或没有身份头）：不是 Nomi 给这个宿主写的，修复拒绝', () => {
    seedAll()
    const migrated = buildMcpHttpHostEntry('cursor')!
    for (const headers of [{ ...migrated.headers, 'x-nomi-mcp-client': 'claude' }, {}]) {
      setJsonEntry('cursor', { ...migrated, headers })
      const before = bytes(cfg('cursor'))
      expect(installMcp('cursor')).toMatchObject({ ok: false, reason: 'entry-not-owned' })
      expect(bytes(cfg('cursor'))).toEqual(before)
    }
  })

  it.runIf(process.platform !== 'linux')('Claude Desktop：长得像转发口但地址不是稳定地址：分类 custom，修复拒绝、字节不变', () => {
    seedAll()
    migrateMcpHostsToHttp(['claude-desktop'])
    const forwarder = JSON.parse(fs.readFileSync(cfg('claude-desktop'), 'utf8')).mcpServers.nomi
    setJsonEntry('claude-desktop', { ...forwarder, env: { ...forwarder.env, NOMI_MCP_HTTP_URL: 'http://127.0.0.1:1/mcp' } })
    const before = bytes(cfg('claude-desktop'))
    expect(readMcpInfo(0).clients['claude-desktop'].configState).toBe('custom')
    expect(installMcp('claude-desktop')).toMatchObject({ ok: false, reason: 'entry-not-owned' })
    expect(bytes(cfg('claude-desktop'))).toEqual(before)
  })

  it('Codex：同一块里既有 command 又有 url：修复拒绝，字节不变', () => {
    seedAll()
    const text = fs.readFileSync(cfg('codex'), 'utf8').replace(/(\[mcp_servers\.nomi\]\n)/, `$1url = "${mcpHttpUrl(MCP_HTTP_DEFAULT_PORT)}"\n`)
    fs.writeFileSync(cfg('codex'), text)
    expect(installMcp('codex')).toMatchObject({ ok: false, reason: 'entry-not-owned' })
    const backup = bytes(cfg('codex') + '.nomi-backup')
    expect(uninstallMcp('codex')).toMatchObject({ ok: false, reason: 'entry-not-owned' })
    expect(bytes(cfg('codex') + '.nomi-backup')).toEqual(backup)
    expect(fs.readFileSync(cfg('codex'), 'utf8')).toBe(text)
  })

  it('别人写的纯 stdio 条目：仍是 stdio→stdio（用户显式点连接才写），不会被写成直连', () => {
    seedAll()
    setJsonEntry('cursor', { command: 'someone-else', args: ['x'] })
    expect(readMcpInfo(0).clients.cursor.configState).toBe('custom')
    expect(installMcp('cursor').ok).toBe(true)
    const entry = JSON.parse(fs.readFileSync(cfg('cursor'), 'utf8')).mcpServers.nomi
    expect(entry.url).toBeUndefined()
    expect(entry.env.NOMI_MCP_STDIO).toBe('1')
  })
})

describe('复审阻断 2：迁移 / 恢复在宿主热写时的结果', () => {
  it('提交后宿主紧接着又写了一次（保留了 Nomi 那条）：如实报 host-changed；再试一次直接报成功，迁移前备份还在', () => {
    seedAll()
    const original = bytes(cfg('cursor'))!
    const seen = observe('cursor')
    const realRename = fs.renameSync
    let hostWrote = false
    vi.spyOn(fs, 'renameSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      realRename(from, to)
      if (!hostWrote && String(to) === cfg('cursor') && String(from).includes('.nomi-tmp')) {
        hostWrote = true
        const config = JSON.parse(fs.readFileSync(cfg('cursor'), 'utf8'))
        fs.writeFileSync(cfg('cursor'), JSON.stringify({ ...config, hostTouched: true }, null, 2))
      }
    }) as typeof fs.renameSync)
    expect(submitBatch([seen])[0]).toMatchObject({ ok: false, reason: 'host-changed' })
    vi.restoreAllMocks()
    expect(submitBatch([seen])[0]).toMatchObject({ ok: true, kind: 'forwarder', backupPath: `${cfg('cursor')}${PREMIGRATE}` })
    expect(bytes(`${cfg('cursor')}${PREMIGRATE}`)).toEqual(original)
  })
})

/**
 * 复盘 docs/plan/2026-10-10-mcp-migration-consent-and-leftovers-direction-check.md（V-1142b 第 2 项，用户 2026-10-10 拍板方案 B）：
 * 原先迁移凭据只有一个槽位，读状态（界面刷新）会铸新凭据顶掉「再试一次」那张，重试被拒。凭据整套已删，读状态纯读。
 */
describe('迁移 → 界面刷新读一次状态 → 再试一次', () => {
  it('第一次部分失败后界面重读迁移状态，「再试一次」照样把失败的那个改成；读状态不改任何东西', () => {
    seedAll()
    const state = readMcpMigrationState()
    const realWrite = fs.writeFileSync
    const spy = vi.spyOn(fs, 'writeFileSync').mockImplementation(((file: fs.PathOrFileDescriptor, data: string | NodeJS.ArrayBufferView, options?: fs.WriteFileOptions) => {
      if (String(file).startsWith(`${cfg('cursor')}.nomi-tmp`)) throw EIO()
      return realWrite(file, data, options)
    }) as typeof fs.writeFileSync)
    const targets = state.hosts.map(({ client, revision }) => ({ client, revision }))
    const first = submitBatch(targets)
    spy.mockRestore()
    expect(first.filter((r) => !r.ok).map((r) => r.client)).toEqual(['cursor'])
    const before = snapshotAll()
    expect(readMcpMigrationState()).toEqual(readMcpMigrationState()) // 界面在 onChanged 后刷新卡片，再读一次迁移状态
    for (const c of HOSTS) expect(bytes(cfg(c)), c).toEqual(before.get(c))
    const retried = submitBatch(targets.filter(({ client }) => client === 'cursor'))
    expect(retried).toEqual([expect.objectContaining({ client: 'cursor', ok: true })])
  })

  it('配置文件只读：报 read-only，原文件一个字节不动，目录里不挂链接', () => {
    seedAll()
    const before = bytes(cfg('cursor'))
    fs.chmodSync(cfg('cursor'), 0o444)
    try {
      expect(migrateMcpHostsToHttp(['cursor'])[0]).toMatchObject({ client: 'cursor', ok: false, reason: 'read-only' })
      expect(bytes(cfg('cursor'))).toEqual(before)
      expect(fs.readdirSync(path.dirname(cfg('cursor'))).filter((n) => /nomi-prev|nomi-tmp/.test(n))).toEqual([])
      expect(fs.existsSync(`${cfg('cursor')}${PREMIGRATE}`)).toBe(false)
    } finally {
      fs.chmodSync(cfg('cursor'), 0o666)
    }
  })
})

// ★1c 形状表（docs/plan/2026-12-17-mcp-session-home.md）：v0.25.0 写下的每种条目，升级后第一次启动修复怎么改。
// 老条目由 v0.25.0 源码的生成函数的副本算出（不读任何真实宿主配置）：
//   stdio 启动器 v3 = `git show v0.25.0:electron/capabilityCore/mcpConfig.ts` mcpServerEntry（版本 3、无 Codex 写权印记、writes 档）
//   转发口 = mcpHostEntries.ts forwarderEntry（不带冷启命令）；直连 = httpJsonEntry / codexHttpBlock。
// 合同：不用点任何按钮；改写前 `.nomi-backup` 逐字节是改写前的原文且一直都在；第二次启动修复一个字节都不动。
// 本刀起转发口被动帧不冷启（mcpHttpForwarder.test.ts 判据 1），所以「改写成带冷启命令的转发口」不再把人带进「打开外部 AI 就拉起 Nomi」。
describe('v0.25.0 老条目升级：启动修复的形状表（★1c）', () => {
  function v025Launcher(current: { command: string; args: string[]; env: Record<string, string> }) {
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(current.env)) {
      if (key === CAPABILITY_DIR_ENV) continue
      env[key] = key === 'NOMI_MCP_CONFIG_VERSION' ? '3' : value
    }
    return { command: current.command, args: current.args, env }
  }
  function v025Forwarder(client: BuiltinMcpClient, launcher: { command: string; args: string[] }) {
    const env: Record<string, string> = { ELECTRON_RUN_AS_NODE: '1', NOMI_MCP_HTTP_URL: mcpHttpUrl(MCP_HTTP_DEFAULT_PORT), NOMI_MCP_HTTP_PORT: String(MCP_HTTP_DEFAULT_PORT) }
    env[CAPABILITY_DIR_ENV] = String(process.env[CAPABILITY_DIR_ENV])
    Object.assign(env, { [MCP_CLIENT_ENV]: client, [MCP_CLIENT_PROOF_ENV]: signMcpClient(client)! })
    return { command: launcher.command, args: [launcher.args[0]!.replace(/mcpNodeLauncher\.js$/i, 'mcpHttpForwarder.js')], env }
  }
  const v025HttpJson = (client: 'claude' | 'cursor') => client === 'claude' ? { type: 'http', ...buildMcpHttpHostEntry(client)! } : { ...buildMcpHttpHostEntry(client)! }
  function v025CodexHttp(base: string): string {
    const http = buildMcpHttpHostEntry('codex')!
    const headers = Object.entries(http.headers).map(([k, v]) => `${k} = "${v}"`).join(', ')
    return `${base.split('[mcp_servers.nomi]')[0]}[mcp_servers.nomi]\nurl = "${http.url}"\nhttp_headers = { ${headers} }\ntool_timeout_sec = 600\ndefault_tools_approval_mode = "writes"\n`
  }
  const nomiOf = (client: BuiltinMcpClient) => JSON.parse(fs.readFileSync(cfg(client), 'utf8')).mcpServers.nomi
  type Shape = Readonly<{ label: string; client: BuiltinMcpClient; seed: () => void; after: (text: string) => void }>
  const isForwarderWithBoot = (client: BuiltinMcpClient) => () => {
    const entry = nomiOf(client)
    expect(entry.args[0]).toMatch(/mcpHttpForwarder\.js$/)
    expect(entry.env.NOMI_MCP_APP_COMMAND).toBe(process.execPath)
    // 判据 1、2 的子进程测试（mcpHttpForwarder.test.ts 的 entryEnv）正是用这几项跑的：改写后的老条目走的就是那两条判据验过的路。
    expect(Object.keys(entry.env)).toEqual(expect.arrayContaining(['NOMI_MCP_HTTP_PORT', 'NOMI_MCP_HTTP_URL', 'NOMI_MCP_APP_COMMAND', 'NOMI_MCP_APP_ARGS', MCP_CLIENT_ENV, MCP_CLIENT_PROOF_ENV]))
    expect(entry.env.NOMI_MCP_HTTP_URL).toBe(mcpHttpUrl(Number(entry.env.NOMI_MCP_HTTP_PORT)))
    expect(entry.url).toBeUndefined()
    expect(verifyMcpClient(entry.env[MCP_CLIENT_ENV], entry.env[MCP_CLIENT_PROOF_ENV])).toBe(client)
  }
  const isLauncher = (text: string) => {
    expect(text).toContain('mcpNodeLauncher.js')
    expect(text).toContain('NOMI_MCP_STDIO')
    expect(text).not.toMatch(/mcpHttpForwarder|"url"|^url =/m)
  }
  const SHAPES: readonly Shape[] = [
    ...(['claude', 'cursor'] as const).flatMap((client): Shape[] => [
      { label: `${client} 没点同意的 stdio 启动器 v3 → v4 启动器（仍是 stdio）`, client, seed: () => setJsonEntry(client, v025Launcher(nomiOf(client))), after: isLauncher },
      { label: `${client} 已迁移直连 → 带冷启命令的转发口`, client, seed: () => setJsonEntry(client, v025HttpJson(client)), after: isForwarderWithBoot(client) },
    ]),
    ...(HOSTS.includes('claude-desktop') ? [{
      label: 'Claude Desktop 已迁移转发口（不带冷启命令）→ 补上冷启命令', client: 'claude-desktop' as const,
      seed: () => setJsonEntry('claude-desktop', v025Forwarder('claude-desktop', nomiOf('claude-desktop'))), after: isForwarderWithBoot('claude-desktop'),
    }] : []),
    {
      label: 'Codex stdio v3（writes）→ v4 启动器（auto）', client: 'codex',
      seed: () => fs.writeFileSync(cfg('codex'), fs.readFileSync(cfg('codex'), 'utf8').replace('NOMI_MCP_CONFIG_VERSION = "4"', 'NOMI_MCP_CONFIG_VERSION = "3"')
        .replace('default_tools_approval_mode = "auto"', 'default_tools_approval_mode = "writes"')),
      after: (text) => { isLauncher(text); expect(text).toContain('default_tools_approval_mode = "auto"') },
    },
    { label: 'Codex 已迁移直连（codexHttpBlock）→ 改写回 stdio 启动器', client: 'codex', seed: () => fs.writeFileSync(cfg('codex'), v025CodexHttp(fs.readFileSync(cfg('codex'), 'utf8'))), after: isLauncher },
  ]

  it.each(SHAPES.map((shape) => [shape.label, shape] as const))('%s：不用点；备份是改写前原文且一直都在；第二次不再改', (_label, shape) => {
    seedAll()
    const current = fs.readFileSync(cfg(shape.client), 'utf8')
    shape.seed()
    const before = fs.readFileSync(cfg(shape.client), 'utf8')
    expect(before, '种子必须真是 v0.25.0 形状（与当前生成的不同）').not.toBe(current)
    expect(repairStaleMcpConfigs().changed).toBe(true)
    const after = fs.readFileSync(cfg(shape.client), 'utf8')
    expect(after).not.toBe(before)
    shape.after(after)
    expect(bytes(`${cfg(shape.client)}.nomi-backup`)?.toString()).toBe(before)
    expect(repairStaleMcpConfigs().changed).toBe(false)
    expect(fs.readFileSync(cfg(shape.client), 'utf8')).toBe(after)
    expect(bytes(`${cfg(shape.client)}.nomi-backup`)?.toString()).toBe(before)
    expect(noPremigrateFiles()).toBe(true)
  })
})

describe('confirmed MCP target', () => {
  it('upgrades a signed Codex v3 launcher with a trailing argument comma', () => {
    seedStdioHost('codex')
    const file = cfg('codex')
    const current = fs.readFileSync(file, 'utf8')
    const old = current.replace('NOMI_MCP_CONFIG_VERSION = "4"', 'NOMI_MCP_CONFIG_VERSION = "3"')
      .replace('default_tools_approval_mode = "auto"', 'default_tools_approval_mode = "writes"')
    const legacy = old.replace(/^(args = \[.*mcpNodeLauncher\.js")\]$/m, '$1, ]')
    expect(legacy).not.toBe(old)
    fs.writeFileSync(file, legacy)
    expect(repairStaleMcpConfigs().changed).toBe(true)
    expect(bytes(file + '.nomi-backup')?.toString()).toBe(legacy)
    expect(fs.readFileSync(file, 'utf8')).toBe(current)
    expect(repairStaleMcpConfigs().changed).toBe(false)
  })

  it('accepts an equals sign in a quoted neighboring key without changing that table', () => {
    seedStdioHost('codex')
    const file = cfg('codex')
    const old = observe('codex')
    const neighbor = '[projects."dir/[draft]"]\r\n  "a=b" = "value"'
    fs.appendFileSync(file, neighbor)
    expect(revokeEntry({ ...old, intent: 'revoke' }).ok).toBe(true)
    const result = fs.readFileSync(file, 'utf8')
    expect(result.endsWith(neighbor)).toBe(true)
    expect(result).not.toContain('[mcp_servers.nomi]')
  })

  it('keeps a quoted bracket table byte for byte during reconnect and revoke', () => {
    seedStdioHost('codex')
    const file = cfg('codex')
    const neighbor = '[projects."media-root/clips/[draft]"]\r\ntrust_level = "trusted"\r\n# tail  \r\n'
    fs.appendFileSync(file, neighbor)
    expect(installMcp('codex').ok).toBe(true)
    expect(bytes(file)?.toString()).toContain(neighbor)
    expect(uninstallMcp('codex').ok).toBe(true)
    expect(bytes(file)?.toString()).toContain(neighbor)
    expect(bytes(file)?.toString()).not.toContain('[mcp_servers.nomi]')
  })

  it('does not offer a working second profile for bulk migration', () => {
    seedStdioHost('claude')
    const raw = JSON.parse(fs.readFileSync(cfg('claude'), 'utf8')).mcpServers.nomi
    raw.env.NOMI_SETTINGS_DIR = fs.mkdtempSync(path.join(homeDir, 'other-'))
    setJsonEntry('claude', raw)
    const before = bytes(cfg('claude'))
    expect(listMigratableMcpHosts()).not.toContain('claude')
    expect(migrateMcpHostsToHttp(['claude'])[0].ok).toBe(false)
    expect(bytes(cfg('claude'))).toEqual(before)
    expect(noPremigrateFiles()).toBe(true)
  })

  it.each(['custom', 'deleted', 'another stale', 'neighbor'])('rechecks %s after the startup scan', (change) => {
    seedStdioHost('claude')
    const file = cfg('claude')
    breakProof('claude')
    const next = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (change === 'custom') next.mcpServers.nomi = { command: 'my-command' }
    if (change === 'deleted') delete next.mcpServers.nomi
    if (change === 'another stale') next.mcpServers.nomi.timeout = 77
    next.theme = 'edited'
    const modified = JSON.stringify(next)
    const read = fs.readFileSync
    let injected = false
    vi.spyOn(fs, 'readFileSync').mockImplementation(((...args: Parameters<typeof read>) => {
      const value = read(...args)
      if (!injected && String(args[0]) === file) {
        injected = true
        fs.writeFileSync(file, modified)
      }
      return value
    }) as typeof read)
    const result = repairStaleMcpConfigs()
    expect(injected).toBe(true)
    expect(result.changed).toBe(change === 'neighbor')
    if (change === 'neighbor') {
      expect(JSON.parse(read(file, 'utf8')).theme).toBe('edited')
      expect(read(file + '.nomi-backup', 'utf8')).toBe(modified)
    } else {
      expect(read(file, 'utf8')).toBe(modified)
    }
  })
})

describe('observed MCP revision', () => {
  it('distinguishes a protected mixed entry from an editable custom stdio command', () => {
    seedStdioHost('cursor')
    const command = { command: 'someone-else', args: ['x'] }
    setJsonEntry('cursor', { ...command, url: mcpHttpUrl(MCP_HTTP_DEFAULT_PORT) })
    const before = bytes(cfg('cursor'))
    expect(readMcpInfo(0).clients.cursor).toMatchObject({ configState: 'custom', entryNotOwned: true })
    expect(bytes(cfg('cursor'))).toEqual(before)
    setJsonEntry('cursor', command)
    const editable = readMcpInfo(0).clients.cursor
    expect(editable.configState).toBe('custom')
    expect(editable).not.toMatchObject({ entryNotOwned: true })
    expect(uninstallMcp('cursor').ok).toBe(true)
  })

  it('rejects a revoke after a numeric change hidden by Number rounding', () => {
    seedStdioHost('claude')
    const file = cfg('claude')
    const original = fs.readFileSync(file, 'utf8')
    const first = original.replace('"nomi": {', '"nomi": {"id":9007199254740992,')
    expect(first).not.toBe(original)
    fs.writeFileSync(file, first)
    const old = observe('claude')
    const changed = first.replace('9007199254740992', '9007199254740993')
    fs.writeFileSync(file, changed)
    const backup = bytes(file + '.nomi-backup')
    expect(revokeEntry({ ...old, intent: 'revoke' })).toMatchObject({ ok: false, reason: 'target-changed' })
    expect(fs.readFileSync(file, 'utf8')).toBe(changed)
    expect(bytes(file + '.nomi-backup')).toEqual(backup)
    expect(uninstallMcp('claude').ok).toBe(true)
  })

  it('allows a neighbor edit and preserves its exact numeric token', () => {
    seedStdioHost('claude')
    const file = cfg('claude')
    const old = observe('claude')
    const original = fs.readFileSync(file, 'utf8')
    const changed = original.replace('"other": {', '"other": {"id":9007199254740993,"amount":1.30,')
    expect(changed).not.toBe(original)
    fs.writeFileSync(file, changed)
    expect(revokeEntry({ ...old, intent: 'revoke' }).ok).toBe(true)
    const result = fs.readFileSync(file, 'utf8')
    expect(bytes(file + '.nomi-backup')?.toString()).toBe(changed)
    expect(result).toMatch(/"id"\s*:\s*9007199254740993\b/)
    expect(result).toMatch(/"amount"\s*:\s*1\.30\s*,/)
    expect(result).not.toContain('"nomi"')
  })

  it('keeps a replacement, refreshes before revoke and allows unrelated edits', () => {
    seedStdioHost('claude')
    const old = observe('claude')
    expect(observe('claude')).toEqual(old)
    const file = cfg('claude')
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers.nomi
    setJsonEntry('claude', { ...raw, extra: { nested: 7 } })
    const before = bytes(file)
    const backup = bytes(file + '.nomi-backup')
    expect(revokeEntry({ ...old, intent: 'revoke' })).toMatchObject({ ok: false, reason: 'target-changed' })
    expect(writeEntry({ ...old, intent: 'rewrite' }).ok).toBe(false)
    expect(bytes(file)).toEqual(before)
    expect(bytes(file + '.nomi-backup')).toEqual(backup)
    const current = observe('claude')
    expect(current).not.toEqual(old)
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(before!.toString()), theme: 'changed' }))
    expect(revokeEntry({ ...current, intent: 'revoke' }).ok).toBe(true)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ theme: 'changed', mcpServers: { other: { command: 'npx', args: ['x'] } } })
    expect(writeEntry({ ...current, intent: 'rewrite' }).ok).toBe(false)
  })

  it('rejects missing, mismatched or path-bearing conditions, including first-connect races', () => {
    const empty = observe('claude')
    seedStdioHost('claude')
    const file = cfg('claude')
    const before = bytes(file)
    const current = observe('claude')
    expect(writeEntry({ ...empty, intent: 'connect' }).ok).toBe(false)
    for (const bad of [undefined, 'claude', { client: 'claude' }, { ...current, configPath: file }, { ...current, client: 'cursor' }]) {
      expect(revokeEntry(bad as never).ok).toBe(false)
      expect(writeEntry(bad as never).ok).toBe(false)
      expect(submitBatch([bad as never])[0].ok).toBe(false)
    }
    expect(revokeEntry({ client: 'claude', revision: observe('cursor').revision, intent: 'revoke' }).ok).toBe(false)
    expect(bytes(file)).toEqual(before)
    const moved = fs.mkdtempSync(path.join(homeDir, 'moved-'))
    const second = path.join(moved, '.claude.json')
    fs.writeFileSync(second, before!)
    vi.stubEnv('CLAUDE_CONFIG_DIR', moved)
    expect(revokeEntry({ ...current, intent: 'revoke' }).ok).toBe(false)
    expect(bytes(second)).toEqual(before)
  })

  it('isolates migration failures, guards a different live directory and allows an explicit switch', () => {
    seedStdioHost('claude')
    seedStdioHost('cursor')
    const seen = readMcpMigrationState().hosts.map(({ client, revision }) => ({ client, revision }))
    const file = cfg('claude')
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers.nomi
    raw.env.NOMI_SETTINGS_DIR = fs.mkdtempSync(path.join(homeDir, 'profile-'))
    raw.args = [path.join(homeDir, 'missing.js')]
    setJsonEntry('claude', raw)
    const before = bytes(file)
    expect(repairStaleMcpConfigs().changed).toBe(false)
    expect(listMigratableMcpHosts()).not.toContain('claude')
    const results = submitBatch(seen)
    expect(results).toContainEqual(expect.objectContaining({ client: 'claude', ok: false, targetChanged: true }))
    expect(results).toContainEqual(expect.objectContaining({ client: 'cursor', ok: true }))
    expect(bytes(file)).toEqual(before)
    expect(bytes(file + PREMIGRATE)).toBeNull()
    const current = observe('claude')
    expect(writeEntry({ ...current, intent: 'rewrite' }).ok).toBe(false)
    expect(writeEntry({ ...current, intent: 'switch' }).ok).toBe(true)
    expect(bytes(file + '.nomi-backup')).toEqual(before)
    expect(readMcpInfo(0).clients.claude.configState).toBe('current')
  })

  it('rejects stale eligible rows and a changed forwarder on retry', () => {
    seedStdioHost('cursor')
    const old = observe('cursor')
    const raw = JSON.parse(fs.readFileSync(cfg('cursor'), 'utf8')).mcpServers.nomi
    setJsonEntry('cursor', { ...raw, extra: 'changed' })
    expect(submitBatch([old])[0]).toMatchObject({ ok: false, targetChanged: true })
    const accepted = observe('cursor')
    expect(submitBatch([accepted])[0].ok).toBe(true)
    const modified = JSON.parse(fs.readFileSync(cfg('cursor'), 'utf8')).mcpServers.nomi
    setJsonEntry('cursor', { ...modified, extra: 'not the requested result' })
    expect(submitBatch([accepted])[0]).toMatchObject({ ok: false, targetChanged: true })
  })

  it('reads a noncontiguous env table without consuming adjacent strings, comments, arrays or EOF', () => {
    const file = cfg('codex')
    const dir = fs.mkdtempSync(path.join(homeDir, 'profile-'))
    const prefix = '\uFEFF# 🎥\r\n'
    const other = '[projects."A.[draft]"]\r\nnote = """text\r\n[mcp_servers.nomi]\r\n"""\r\n# untouched\r\n'
    const tail = '[[notifications]]\r\nkind = "desktop"  '
    const source = prefix + '[mcp_servers."nomi"]\r\ncommand = ' + JSON.stringify(process.execPath) + '\r\n'
      + other + '[mcp_servers.nomi.env]\r\nNOMI_SETTINGS_DIR = ' + JSON.stringify(dir) + '\r\n' + tail
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, source)
    expect(readMcpInfo(0).clients.codex.configState).toBe('launcher-elsewhere')
    expect(repairStaleMcpConfigs().changed).toBe(false)
    expect(bytes(file)?.toString()).toBe(source)
    expect(writeEntry({ ...observe('codex'), intent: 'switch' }).ok).toBe(true)
    const connected = bytes(file)!.toString()
    expect(connected.match(/^env =/gm)).toHaveLength(1)
    expect(connected).not.toContain('[mcp_servers.nomi.env]')
    const seen = observe('codex')
    fs.writeFileSync(file, connected.replace(prefix, prefix + '# moved\r\n'))
    expect(revokeEntry({ ...seen, intent: 'revoke' }).ok).toBe(true)
    expect(bytes(file)?.toString()).toBe(prefix + '# moved\r\n' + other + tail)
  })

  it.each(['[mcp_servers.nomi]\ncommand="abc"\n[mcp_servers.nomi]\n', '[projects."unterminated]\n'])('keeps ambiguous TOML untouched: %s', (source) => {
    seedStdioHost('codex')
    const file = cfg('codex')
    fs.writeFileSync(file, source)
    expect(installMcp('codex').ok).toBe(false)
    expect(uninstallMcp('codex').ok).toBe(false)
    expect(bytes(file)?.toString()).toBe(source)
  })
})
