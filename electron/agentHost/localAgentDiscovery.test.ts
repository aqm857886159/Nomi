import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LOCAL_AGENT_DESCRIPTORS,
  discoverLocalAgents,
  locateLocalAgent,
  probeLocalAgent,
} from './localAgentDiscovery'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-local-agent-'))
  tempDirs.push(dir)
  return dir
}
function writeExe(file: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '#!/bin/sh\necho "bad-spawn" >&2\nexit 99\n', { mode: 0o755 })
  return file
}

afterEach(() => {
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('localAgentDiscovery (cross-OS zero-spawn locator)', () => {
  it('registers all 8 expected CLIs with exact Claude Agent and native ACP flags', () => {
    const byId = Object.fromEntries(LOCAL_AGENT_DESCRIPTORS.map((d) => [d.id, d]))
    expect(Object.keys(byId)).toEqual(['codex', 'claude-agent', 'gemini', 'opencode', 'kimi', 'copilot', 'qwen', 'cursor-agent'])
    expect(byId['claude-agent'].displayName).toBe('Claude Agent')
    expect(byId['claude-agent'].acpArgs).toEqual(['--hide-claude-auth'])
    expect(byId.gemini.acpArgs).toEqual(['--acp'])
    expect(byId.opencode.acpArgs).toEqual(['acp'])
    expect(byId.kimi.acpArgs).toEqual(['acp'])
    expect(byId.copilot.acpArgs).toEqual(['--acp'])
    expect(byId.codex.requiresAdapter).toBe('@agentclientprotocol/codex-acp')
  })

  it('finds binaries in GUI-missed directories without spawning them', () => {
    const home = makeTempDir()
    const pnpmHome = path.join(home, 'pnpm-global')
    const codexBin = writeExe(path.join(pnpmHome, 'codex'))
    const opencodeBin = writeExe(path.join(home, '.opencode', 'bin', 'opencode'))
    const bunGemini = writeExe(path.join(home, '.bun', 'bin', 'gemini'))
    const goKimi = writeExe(path.join(home, 'go', 'bin', 'kimi'))

    const found = discoverLocalAgents({ platform: 'darwin', env: { PATH: '', PNPM_HOME: pnpmHome }, homedir: home })
    const byId = Object.fromEntries(found.map((item) => [item.id, item]))
    expect(byId.codex).toMatchObject({ path: codexBin, source: 'path' })
    expect(byId.opencode).toMatchObject({ path: opencodeBin, source: 'path' })
    expect(byId.gemini).toMatchObject({ path: bunGemini, source: 'path' })
    expect(byId.kimi).toMatchObject({ path: goKimi, source: 'path' })
    expect(byId.qwen).toMatchObject({ path: null, source: 'missing' })
  })

  it('skips WindowsApps stubs and prefers .cmd shims when PATHEXT includes .CMD', () => {
    const windowsApps = 'C:\\Users\\demo\\AppData\\Local\\Microsoft\\WindowsApps'
    const shimDir = 'C:\\Users\\demo\\scoop\\shims'
    const present = new Set([
      `${windowsApps}\\codex.exe`,
      `${shimDir}\\codex.EXE`,
      `${shimDir}\\codex.CMD`,
    ])
    const codex = LOCAL_AGENT_DESCRIPTORS.find((d) => d.id === 'codex')!

    const resolved = locateLocalAgent(codex, {
      platform: 'win32',
      env: { PATH: `${windowsApps};${shimDir}`, PATHEXT: '.EXE;.CMD;.BAT' },
      homedir: 'C:\\Users\\demo',
      exists: (file) => present.has(file),
    })
    expect(resolved).toMatchObject({ source: 'path', path: `${shimDir}\\codex.CMD` })
    expect(resolved.path!.toLowerCase()).not.toContain('windowsapps')
  })

  it('fails loudly when explicit env override is set but missing (never silently falls back to PATH)', () => {
    const dir = makeTempDir()
    writeExe(path.join(dir, 'codex'))
    const missing = path.join(dir, 'does-not-exist-codex')
    const codex = LOCAL_AGENT_DESCRIPTORS.find((d) => d.id === 'codex')!
    const loc = locateLocalAgent(codex, {
      platform: 'darwin',
      env: { PATH: dir, NOMI_CODEX_PATH: missing },
      homedir: dir,
    })
    expect(loc.path).toBeNull()
    expect(loc.source).toBe('env')
    expect(loc.error).toContain('NOMI_CODEX_PATH')
  })

  it('caches probe results for 5 seconds per binary fingerprint', async () => {
    const dir = makeTempDir()
    const bin = writeExe(path.join(dir, 'probe-bin'))
    const runner = vi.fn(async () => '1.2.3\nextra line')
    const first = await probeLocalAgent(bin, { now: 1_000, runner })
    const second = await probeLocalAgent(bin, { now: 4_000, runner })
    const third = await probeLocalAgent(bin, { now: 7_000, runner })
    expect(first).toMatchObject({ ok: true, version: '1.2.3' })
    expect(second).toEqual(first)
    expect(third).toMatchObject({ ok: true, version: '1.2.3' })
    expect(runner).toHaveBeenCalledTimes(2)
  })
})
