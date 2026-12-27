// R31 · 官方夹具对账：**MCP 官方文档里那份 mcpServers 配置，经过我们的「一键接入」还活着吗。**
//
// 夹具 tests/fixtures/standard-formats/mcp/.mcp.json 是从
// https://modelcontextprotocol.io/docs/develop/connect-local-servers 的 quickstart 原样抄下来的
// filesystem server 样例，出处见 tests/fixtures/standard-formats/SOURCES.md。
//
// 为什么夹具里是别人的 server 而不是我们的：我们自己的条目当然写得进也读得出。
// 真正会出事的是**合并进用户已有配置**时把别人的 server 弄没了——那是「写别人家的文件」这条路上
// 唯一由用户承担后果的失败模式。既有的 mcpConfig.test.ts 用的是手写的 `{ 'cocos-creator': { command: 'x' } }`，
// 形状比官方样例简单得多（没有 args 数组、没有 npx 这类真实字段）。
//
// 门岗 `pnpm run check:standard-formats` 要求登记表里每份夹具都有测试引用它；本文件是 mcp-servers-config 那份的引用方。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let homeDir = ''

vi.mock('electron', () => ({
  app: { getAppPath: () => '/fake/repo', getPath: () => homeDir, get isPackaged() { return false } },
}))
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, default: { ...actual, homedir: () => homeDir }, homedir: () => homeDir }
})

import { buildMcpOnboarding, readMcpInfo, installMcp, mcpServerEntry, uninstallMcp } from './mcpConfig'
import { CAPABILITY_DIR_ENV, ensureToken, readToken, verifyMcpClient } from './security'

const FIXTURE = 'tests/fixtures/standard-formats/mcp/.mcp.json'
const officialConfig = fs.readFileSync(path.resolve(process.cwd(), FIXTURE), 'utf8')
/** 官方样例里那一条，逐字段留底——断言要比的是它有没有被原样保住。 */
const officialFilesystemEntry = JSON.parse(officialConfig).mcpServers.filesystem as unknown

const roots: string[] = []

beforeEach(() => {
  homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-official-mcp-'))
  roots.push(homeDir)
  vi.stubEnv(CAPABILITY_DIR_ENV, path.join(homeDir, '.nomi-cap'))
  ensureToken()
})
afterEach(() => {
  vi.stubEnv(CAPABILITY_DIR_ENV, undefined)
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('MCP 官方配置样例（R31 夹具对账）', () => {
  it('一键接入合并进官方样例后，filesystem 那条逐字段原样保留', () => {
    const cursorPath = path.join(homeDir, '.cursor', 'mcp.json')
    fs.mkdirSync(path.dirname(cursorPath), { recursive: true })
    fs.writeFileSync(cursorPath, officialConfig)

    expect(installMcp({ client: 'cursor', revision: readMcpInfo(0).clients.cursor.revision, intent: 'connect' }).ok).toBe(true)

    const after = JSON.parse(fs.readFileSync(cursorPath, 'utf8'))
    expect(after.mcpServers.filesystem).toEqual(officialFilesystemEntry)
    expect(after.mcpServers.nomi).toBeTruthy()
  })

  it('撤销接入后，官方样例回到一字不差的原样', () => {
    // 「合并而不是覆盖」只讲了一半。另一半是撤销：装了又卸，用户的文件必须回到他给我们之前的样子。
    const cursorPath = path.join(homeDir, '.cursor', 'mcp.json')
    fs.mkdirSync(path.dirname(cursorPath), { recursive: true })
    fs.writeFileSync(cursorPath, officialConfig)

    installMcp({ client: 'cursor', revision: readMcpInfo(0).clients.cursor.revision, intent: 'connect' })
    uninstallMcp({ client: 'cursor', revision: readMcpInfo(0).clients.cursor.revision, intent: 'revoke' })

    const after = JSON.parse(fs.readFileSync(cursorPath, 'utf8'))
    expect(after.mcpServers.nomi).toBeUndefined()
    expect(after.mcpServers.filesystem).toEqual(officialFilesystemEntry)
  })
})

// 不调用或改写开发者的宿主。用 shell 函数接收 argv，确保特殊字符只作为数据到达客户端。
const runtime = {
  appCommand: "/opt/视频 & Nomi's App",
  appArgs: ['--profile', "a=b & c#d ' $HOME", 'a "quote"'],
  launcherCommand: "/opt/O'Brien & Nomi/Helper",
  launcherScript: '/opt/脚本/$(printf injected); `printf oops` #.js',
  settingsDir: "/opt/设置 ' &?+#% = $HOME",
}

describe('official MCP manual onboarding', () => {
  it.skipIf(process.platform === 'win32').each(['claude', 'codex'] as const)('round-trips %s argv through a POSIX shell', client => {
    const command = buildMcpOnboarding(runtime).onboarding![client]
    const entry = mcpServerEntry(client, runtime)
    const args = execFileSync('/bin/sh', ['-c', `${client}() { printf '%s\\0' "$@"; }\n${command}`],
      { encoding: 'utf8', env: { PATH: '', HOME: '/fake/home' } }).split('\0').slice(0, -1)
    const env = Object.entries(entry.env).map(([key, value]) => `${key}=${value}`)
    expect(args).toEqual([
      'mcp', 'add',
      ...(client === 'claude'
        ? ['--scope', 'user', '--env', ...env, '--transport', 'stdio', 'nomi']
        : ['nomi', ...env.flatMap(pair => ['--env', pair])]),
      '--', entry.command, ...entry.args,
    ])
  })

  it.skipIf(process.platform !== 'win32')('round-trips the Windows Codex command through native argv without launching Codex', () => {
    const root = process.env.SystemRoot!
    const powershell = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const pwsh = path.join(process.env.ProgramFiles!, 'PowerShell', '7', 'pwsh.exe')
    const sample = {
      ...runtime,
      launcherCommand: "C:\\工具 & O'Brien\\Nomi.exe",
      launcherScript: "C:\\项目 '雨 夜'\\桥接.js",
      appArgs: [...runtime.appArgs, "C:\\用户\\O'Brien 的工程\\"],
    }
    const { servers: { codex }, onboarding } = buildMcpOnboarding(sample)
    // The alias maps the literal 'codex' to this runner's node.exe; Node consumes
    // 'mcp' as its script. No real client in PATH, no profile, no inherited keys.
    fs.writeFileSync(path.join(homeDir, 'mcp'), 'process.stdout.write(Buffer.from(JSON.stringify(process.argv.slice(2))).toString("base64"))')
    const script = [
      "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'",
      'Set-Alias -Name codex -Value $env:PROBE_NODE -Scope Local',
      onboarding!.codex + ' | Out-String',
      'exit $LASTEXITCODE',
    ].join('\n')
    for (const shell of [powershell, ...(fs.existsSync(pwsh) ? [pwsh] : [])]) {
      const actual = execFileSync(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
        windowsHide: true, timeout: 8000, cwd: homeDir, encoding: 'ascii',
        env: { SystemRoot: root, windir: root, PATHEXT: '.EXE;.COM', PATH: path.dirname(process.execPath), PROBE_NODE: process.execPath, HOME: homeDir, USERPROFILE: homeDir,
          APPDATA: homeDir, LOCALAPPDATA: homeDir, TEMP: homeDir, TMP: homeDir, POWERSHELL_TELEMETRY_OPTOUT: '1', POWERSHELL_UPDATECHECK: 'Off' },
      })
      expect(JSON.parse(Buffer.from(actual.trim(), 'base64').toString('utf8'))).toEqual([
        'add', 'nomi', ...Object.entries(codex.env).flatMap(([key, value]) => ['--env', key + '=' + value]),
        '--', codex.command, ...codex.args,
      ])
    }
  })

  it('decodes the exact Cursor base64 and VS Code named server JSON, including unicode and reserved characters', () => {
    const { cursor, vscode } = buildMcpOnboarding(runtime).onboarding!
    const url = new URL(cursor)
    expect(url.protocol).toBe('cursor:')
    expect(url.host).toBe('anysphere.cursor-deeplink')
    expect(url.pathname).toBe('/mcp/install')
    expect([...url.searchParams.keys()]).toEqual(['name', 'config'])
    expect(url.searchParams.get('name')).toBe('nomi')
    expect(url.hash).toBe('')
    const decoded = JSON.parse(Buffer.from(url.searchParams.get('config')!, 'base64').toString('utf8'))
    expect(decoded).toEqual(mcpServerEntry('cursor', runtime))
    expect(vscode).toMatch(/^vscode:mcp\/install\?%7B[^#&?]+$/)
    expect(JSON.parse(decodeURIComponent(vscode.split('?')[1]))).toEqual({
      name: 'nomi', type: 'stdio', ...mcpServerEntry('vscode', runtime),
    })
  })

  it('binds every export to a distinct proof without legacy codex writes proof', () => {
    const { servers } = buildMcpOnboarding(runtime)
    for (const [client, { env }] of Object.entries(servers)) {
      expect(env.NOMI_MCP_CLIENT).toBe(client)
      expect('NOMI_MCP_CODEX_WRITES_PROOF' in env).toBe(false)
      expect(JSON.stringify(env)).not.toContain(readToken()!)
      for (const key of [...Object.keys(servers), 'generic']) {
        expect(verifyMcpClient(key, env.NOMI_MCP_CLIENT_PROOF)).toBe(key === client ? client : null)
      }
    }
  })
})
