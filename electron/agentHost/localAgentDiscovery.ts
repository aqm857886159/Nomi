import { execFile } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'

export type LocalAgentId = 'codex' | 'claude-agent' | 'gemini' | 'opencode' | 'kimi' | 'copilot' | 'qwen' | 'cursor-agent'
export type LocalAgentDescriptor = Readonly<{ id: LocalAgentId; displayName: string; bin: string; acpArgs: readonly string[]; envOverride: string; requiresAdapter?: string }>
export type LocalAgentLocation = { id: LocalAgentId; displayName: string; acpArgs: readonly string[]; requiresAdapter?: string; path: string | null; source: 'env' | 'path' | 'missing'; error?: string }
export type LocalAgentProbe = { ok: boolean; version: string | null; error?: string; fingerprint: string; checkedAt: number }
export type DiscoverOptions = { platform?: NodeJS.Platform; env?: Readonly<Record<string, string | undefined>>; homedir?: string; exists?: (file: string) => boolean }

export const LOCAL_AGENT_DESCRIPTORS: readonly LocalAgentDescriptor[] = [
  { id: 'codex', displayName: 'Codex', bin: 'codex', acpArgs: [], envOverride: 'NOMI_CODEX_PATH', requiresAdapter: '@agentclientprotocol/codex-acp' },
  { id: 'claude-agent', displayName: 'Claude Agent', bin: 'claude-agent-acp', acpArgs: ['--hide-claude-auth'], envOverride: 'NOMI_CLAUDE_AGENT_PATH' },
  { id: 'gemini', displayName: 'Gemini CLI', bin: 'gemini', acpArgs: ['--acp'], envOverride: 'NOMI_GEMINI_PATH' },
  { id: 'opencode', displayName: 'OpenCode', bin: 'opencode', acpArgs: ['acp'], envOverride: 'NOMI_OPENCODE_PATH' },
  { id: 'kimi', displayName: 'Kimi', bin: 'kimi', acpArgs: ['acp'], envOverride: 'NOMI_KIMI_PATH' },
  { id: 'copilot', displayName: 'GitHub Copilot', bin: 'copilot', acpArgs: ['--acp'], envOverride: 'NOMI_COPILOT_PATH' },
  { id: 'qwen', displayName: 'Qwen Code', bin: 'qwen', acpArgs: ['--acp'], envOverride: 'NOMI_QWEN_PATH' },
  { id: 'cursor-agent', displayName: 'Cursor Agent', bin: 'cursor-agent', acpArgs: ['acp'], envOverride: 'NOMI_CURSOR_AGENT_PATH' },
]
const WINDOWS_APPS_RE = /(?:^|[\\/])microsoft[\\/]windowsapps(?:[\\/]|$)/i, PROBE_TTL_MS = 5_000, probeCache = new Map<string, LocalAgentProbe>()

function isExecutableFile(file: string, platform: NodeJS.Platform): boolean {
  if (platform === 'win32' && WINDOWS_APPS_RE.test(file)) return false
  try { return fs.statSync(file).isFile() && (platform === 'win32' || (fs.accessSync(file, fs.constants.X_OK), true)) } catch { return false }
}

function searchDirs(platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>, home: string): string[] {
  const join = platform === 'win32' ? path.win32.join : path.posix.join, sep = platform === 'win32' ? ';' : ':'
  const fromPath = (env.PATH || env.Path || '').split(sep).filter(Boolean)
  const extra = [
    env.PNPM_HOME, env.VOLTA_HOME, env.VOLTA_HOME && join(env.VOLTA_HOME, 'bin'), env.NVM_SYMLINK, env.NVM_HOME,
    env.SCOOP, env.SCOOP && join(env.SCOOP, 'shims'), env.SCOOP_GLOBAL, env.SCOOP_GLOBAL && join(env.SCOOP_GLOBAL, 'shims'),
    join(home, '.opencode', 'bin'), join(home, '.bun', 'bin'), join(home, 'go', 'bin'), join(home, '.local', 'bin'),
    ...(platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin']),
  ].filter((dir): dir is string => Boolean(dir))
  return [...new Set([...fromPath, ...extra])]
}

function candidateNames(bin: string, platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>): string[] {
  if (platform !== 'win32' || path.win32.extname(bin)) return [bin]
  const raw = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').map((ext) => ext.trim()).filter(Boolean)
  return [...raw.sort((a, b) => Number(b.toLowerCase() === '.exe') - Number(a.toLowerCase() === '.exe')).map((ext) => `${bin}${ext}`), bin]
}

/** Wraps Windows .cmd/.bat shims via cmd.exe /d /s /c without shell:true (avoids Node CVE-2024-27980 EINVAL). */
export function resolveSpawnCommand(command: string, args: readonly string[], platform: NodeJS.Platform = process.platform, env: Readonly<Record<string, string | undefined>> = process.env): { command: string; args: string[] } {
  return platform === 'win32' && /\.(?:cmd|bat)$/i.test(command)
    ? { command: env.COMSPEC || env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', command, ...args] }
    : { command, args: [...args] }
}

export function locateLocalAgent(descriptor: LocalAgentDescriptor, opts: DiscoverOptions = {}): LocalAgentLocation {
  const platform = opts.platform ?? process.platform, env = opts.env ?? process.env, home = opts.homedir ?? os.homedir()
  const base = { id: descriptor.id, displayName: descriptor.displayName, acpArgs: descriptor.acpArgs, requiresAdapter: descriptor.requiresAdapter }
  const isExe = opts.exists ?? ((f: string) => isExecutableFile(f, platform)), override = env[descriptor.envOverride]?.trim()
  if (override) {
    return isExe(override) && !(platform === 'win32' && WINDOWS_APPS_RE.test(override)) ? { ...base, path: override, source: 'env' }
      : { ...base, path: null, source: 'env', error: `${descriptor.envOverride} points to missing or invalid executable: ${override}` }
  }
  const join = platform === 'win32' ? path.win32.join : path.posix.join
  for (const dir of searchDirs(platform, env, home)) {
    if (platform === 'win32' && WINDOWS_APPS_RE.test(dir)) continue
    for (const name of candidateNames(descriptor.bin, platform, env)) {
      const full = join(dir, name)
      if (isExe(full)) return { ...base, path: full, source: 'path' }
    }
  }
  return { ...base, path: null, source: 'missing' }
}

/** Zero-spawn local CLI locator across inherited PATH and GUI-missed install dirs. */
export const discoverLocalAgents = (opts: DiscoverOptions = {}): LocalAgentLocation[] => LOCAL_AGENT_DESCRIPTORS.map((d) => locateLocalAgent(d, opts))

export async function probeLocalAgent(binaryPath: string, opts: { now?: number; runner?: (file: string, args: string[], timeoutMs: number) => Promise<string> } = {}): Promise<LocalAgentProbe> {
  const stat = fs.statSync(binaryPath), fingerprint = `${binaryPath}:${stat.mtimeMs}:${stat.size}`, now = opts.now ?? Date.now()
  const cached = probeCache.get(fingerprint)
  if (cached && now - cached.checkedAt < PROBE_TTL_MS) return cached
  const runner = opts.runner ?? ((f, a, t) => { const s = resolveSpawnCommand(f, a); return new Promise<string>((res, rej) => execFile(s.command, s.args, { timeout: t, windowsHide: true }, (e, out) => e ? rej(e) : res(String(out)))) })
  const probe = await runner(binaryPath, ['--version'], PROBE_TTL_MS).then(
    (out): LocalAgentProbe => ({ ok: true, version: out.trim().split('\n')[0] || null, fingerprint, checkedAt: now }),
    (err): LocalAgentProbe => ({ ok: false, version: null, error: err instanceof Error ? err.message : String(err), fingerprint, checkedAt: now }),
  )
  probeCache.set(fingerprint, probe); return probe
}
