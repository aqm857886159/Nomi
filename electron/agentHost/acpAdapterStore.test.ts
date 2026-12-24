import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_NPM_REGISTRY,
  PINNED_ACP_ADAPTERS,
  ensureAdapterInstalled,
  resolveAdapterLaunchSpec,
  type AcpAdapterSpec,
  type AdapterInstallPhase,
} from './acpAdapterStore'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-acp-store-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => { while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true }) })

type TarFixtureEntry = { name: string; content?: string | Buffer; type?: 'file' | 'dir' | 'symlink' | 'hardlink' | 'pax-global' | 'pax-ext'; mode?: number; linkname?: string }
function buildTar(entries: TarFixtureEntry[]): Buffer {
  const blocks: Buffer[] = []
  for (const entry of entries) {
    const hdr = Buffer.alloc(512, 0)
    const body = entry.content ? Buffer.from(entry.content) : Buffer.alloc(0)
    hdr.write(entry.name, 0, 100, 'utf8')
    hdr.write((entry.mode ?? (entry.type === 'dir' ? 0o755 : 0o644)).toString(8).padStart(7, '0') + '\0', 100, 8, 'ascii')
    hdr.write('0000000\0', 108, 8, 'ascii')
    hdr.write('0000000\0', 116, 8, 'ascii')
    hdr.write(body.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii')
    hdr.write('00000000000\0', 136, 12, 'ascii')
    hdr.fill(0x20, 148, 156)
    const typeChar = entry.type === 'dir' ? '5' : entry.type === 'symlink' ? '2' : entry.type === 'hardlink' ? '1' : entry.type === 'pax-global' ? 'g' : entry.type === 'pax-ext' ? 'x' : '0'
    hdr.write(typeChar, 156, 1, 'ascii')
    if (entry.linkname) hdr.write(entry.linkname, 157, 100, 'utf8')
    hdr.write('ustar\0', 257, 6, 'ascii')
    hdr.write('00', 263, 2, 'ascii')
    let sum = 0
    for (let i = 0; i < 512; i += 1) sum += hdr[i]
    hdr.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
    blocks.push(hdr)
    if (body.length > 0) {
      blocks.push(body)
      const rem = body.length % 512
      if (rem !== 0) blocks.push(Buffer.alloc(512 - rem, 0))
    }
  }
  blocks.push(Buffer.alloc(1024, 0))
  return Buffer.concat(blocks)
}
function gzipWithIntegrity(raw: Buffer): { tgz: Buffer; integrity: string } {
  const tgz = zlib.gzipSync(raw)
  return { tgz, integrity: `sha512-${crypto.createHash('sha512').update(tgz).digest('base64')}` }
}
function buildTgz(entries: TarFixtureEntry[]): { tgz: Buffer; integrity: string } {
  return gzipWithIntegrity(buildTar(entries))
}
function collectFileContents(dir: string): string[] {
  const out: string[] = []
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name)
    if (item.isDirectory()) out.push(...collectFileContents(full))
    else out.push(fs.readFileSync(full, 'utf8'))
  }
  return out
}

function mockFetch(tgz: Buffer, chunkSize = 32): typeof fetch {
  return vi.fn(async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < tgz.length; i += chunkSize) controller.enqueue(tgz.subarray(i, i + chunkSize))
        controller.close()
      },
    })
    return new Response(stream, { status: 200, headers: { 'content-length': String(tgz.length) } })
  }) as unknown as typeof fetch
}

function makeSpec(integrity: string, overrides: Partial<AcpAdapterSpec> = {}): AcpAdapterSpec {
  return {
    id: 'codex',
    pkg: '@agentclientprotocol/codex-acp',
    version: '2.17.0',
    tarballPath: '/@agentclientprotocol/codex-acp/-/codex-acp-2.17.0.tgz',
    entry: 'dist/index.js',
    integrity,
    apiKeyEnv: 'OPENAI_API_KEY',
    ...overrides,
  }
}

describe('acpAdapterStore', () => {
  it('pins real npm adapter manifest entries with sha512 integrity hashes', () => {
    expect(DEFAULT_NPM_REGISTRY).toBe('https://registry.npmjs.org')
    expect(PINNED_ACP_ADAPTERS.codex.pkg).toBe('@agentclientprotocol/codex-acp')
    expect(PINNED_ACP_ADAPTERS.codex.integrity).toMatch(/^sha512-[A-Za-z0-9+/=]{88}$/)
    expect(PINNED_ACP_ADAPTERS['claude-agent'].pkg).toBe('@agentclientprotocol/claude-agent-acp')
    expect(PINNED_ACP_ADAPTERS['claude-agent'].integrity).toMatch(/^sha512-[A-Za-z0-9+/=]{88}$/)
  })

  it('downloads, verifies, extracts atomically, emits ordered progress phases, and honors NOMI_NPM_REGISTRY', async () => {
    const userDataDir = makeTempDir()
    const { tgz, integrity } = buildTgz([
      { name: 'pax_global_header', type: 'pax-global', content: '52 comment=demo\n' },
      { name: 'package/dist/', type: 'dir' },
      { name: 'package/dist/index.js', content: 'console.log("ok")\n', mode: 0o755 },
    ])
    const fetchImpl = mockFetch(tgz, 16)
    const phases: AdapterInstallPhase[] = []
    const res = await ensureAdapterInstalled(makeSpec(integrity), {
      userDataDir,
      env: { NOMI_NPM_REGISTRY: 'https://mirror.example.test/' },
      fetchImpl,
      onProgress: (p) => phases.push(p.phase),
    })

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://mirror.example.test/@agentclientprotocol/codex-acp/-/codex-acp-2.17.0.tgz',
      expect.anything(),
    )
    expect(res.cached).toBe(false)
    expect(fs.readFileSync(res.entryPath, 'utf8')).toBe('console.log("ok")\n')
    expect(phases[0]).toBe('downloading')
    expect(phases.slice(-3)).toEqual(['verifying', 'extracting', 'ready'])
    expect(fs.readdirSync(path.join(userDataDir, 'acp-adapters'))).toEqual(['codex@2.17.0'])
  })

  it('handles zero-byte files inside tarballs cleanly without leaking descriptors', async () => {
    const userDataDir = makeTempDir()
    const { tgz, integrity } = buildTgz([
      { name: 'package/dist/empty.txt', content: '' },
      { name: 'package/dist/index.js', content: 'ok' },
    ])
    const res = await ensureAdapterInstalled(makeSpec(integrity), { userDataDir, fetchImpl: mockFetch(tgz) })
    expect(fs.readFileSync(path.join(res.installDir, 'dist/empty.txt'), 'utf8')).toBe('')
    expect(fs.readFileSync(res.entryPath, 'utf8')).toBe('ok')
  })

  it('rejects tarballs missing the expected entry file and cleans up staging dir', async () => {
    const userDataDir = makeTempDir()
    const { tgz, integrity } = buildTgz([{ name: 'package/README.md', content: 'no entry' }])
    await expect(ensureAdapterInstalled(makeSpec(integrity), { userDataDir, fetchImpl: mockFetch(tgz) }))
      .rejects.toThrow(/entry missing/i)
    expect(fs.readdirSync(path.join(userDataDir, 'acp-adapters'))).toEqual([])
  })

  it('skips download and extract on cache hit', async () => {
    const userDataDir = makeTempDir()
    const { tgz, integrity } = buildTgz([{ name: 'package/dist/index.js', content: 'cached' }])
    const spec = makeSpec(integrity)
    await ensureAdapterInstalled(spec, { userDataDir, fetchImpl: mockFetch(tgz) })

    const secondFetch = vi.fn() as unknown as typeof fetch
    const phases: AdapterInstallPhase[] = []
    const cached = await ensureAdapterInstalled(spec, { userDataDir, fetchImpl: secondFetch, onProgress: (p) => phases.push(p.phase) })
    expect(cached.cached).toBe(true)
    expect(secondFetch).not.toHaveBeenCalled()
    expect(phases).toEqual(['ready'])
  })

  it('rejects SHA-512 integrity mismatch and leaves zero partial or temp directories', async () => {
    const userDataDir = makeTempDir()
    const { tgz } = buildTgz([{ name: 'package/dist/index.js', content: 'tampered' }])
    const wrongIntegrity = `sha512-${crypto.createHash('sha512').update('expected').digest('base64')}`

    await expect(ensureAdapterInstalled(makeSpec(wrongIntegrity), { userDataDir, fetchImpl: mockFetch(tgz) }))
      .rejects.toThrow(/integrity mismatch/i)
    expect(fs.readdirSync(path.join(userDataDir, 'acp-adapters'))).toEqual([])
  })

  it('rejects path traversal, hardlink, symlink, and unsafe paths inside tarball and cleans up staging dir', async () => {
    const cases: Array<[string, TarFixtureEntry[], RegExp]> = [
      ['traversal', [{ name: 'package/../evil.js', content: 'pwn' }], /path traversal/i],
      ['symlink', [{ name: 'package/dist/link.js', type: 'symlink', linkname: '/etc/passwd' }], /unsafe tar entry type/i],
      ['hardlink', [{ name: 'package/dist/hard.js', type: 'hardlink', linkname: 'dist/index.js' }], /unsafe tar entry type/i],
      ['absolute', [{ name: '/etc/passwd', content: 'x' }], /unsafe tar path/i],
      ['win-drive', [{ name: 'C:\\evil.js', content: 'x' }], /unsafe tar path/i],
      ['backslash', [{ name: 'package/dist\\evil.js', content: 'x' }], /unsafe tar path/i],
    ]
    for (const [label, entries, pattern] of cases) {
      const fixture = buildTgz(entries)
      const dir = makeTempDir()
      await expect(ensureAdapterInstalled(makeSpec(fixture.integrity), { userDataDir: dir, fetchImpl: mockFetch(fixture.tgz) }), label)
        .rejects.toThrow(pattern)
      expect(fs.readdirSync(path.join(dir, 'acp-adapters')), label).toEqual([])
    }
    const nulSpecFixture = buildTgz([{ name: 'package/dist/index.js', content: 'ok' }])
    await expect(ensureAdapterInstalled(makeSpec(nulSpecFixture.integrity, { entry: 'dist/a\0b.js' }), {
      userDataDir: makeTempDir(),
      fetchImpl: mockFetch(nulSpecFixture.tgz),
    })).rejects.toThrow(/unsafe tar path/i)
  })

  it('rejects PAX extended header overrides (path/linkpath/size) while allowing benign metadata', async () => {
    for (const record of ['19 path=../evil.js\n', '21 linkpath=/etc/x\n', '12 size=9999\n']) {
      const dir = makeTempDir()
      const fixture = buildTgz([
        { name: 'PaxHeaders/index.js', type: 'pax-ext', content: record },
        { name: 'package/dist/index.js', content: 'ok' },
      ])
      await expect(ensureAdapterInstalled(makeSpec(fixture.integrity), { userDataDir: dir, fetchImpl: mockFetch(fixture.tgz) }))
        .rejects.toThrow(/unsupported pax header override/i)
      expect(fs.readdirSync(path.join(dir, 'acp-adapters'))).toEqual([])
    }

    const okDir = makeTempDir()
    const benign = buildTgz([
      { name: 'PaxHeaders/index.js', type: 'pax-ext', content: '20 mtime=1700000000\n' },
      { name: 'package/dist/index.js', content: 'ok' },
    ])
    const res = await ensureAdapterInstalled(makeSpec(benign.integrity), { userDataDir: okDir, fetchImpl: mockFetch(benign.tgz) })
    expect(fs.readFileSync(res.entryPath, 'utf8')).toBe('ok')
  })

  it('rejects truncated mid-header tar archive, corrupt gzip, non-200 HTTP response, and insecure registry URLs', async () => {
    const validTar = buildTar([{ name: 'package/dist/index.js', content: 'ok' }])
    const truncated = gzipWithIntegrity(validTar.subarray(0, 100))
    const dirTrunc = makeTempDir()
    await expect(ensureAdapterInstalled(makeSpec(truncated.integrity), { userDataDir: dirTrunc, fetchImpl: mockFetch(truncated.tgz) }))
      .rejects.toThrow(/truncated tar archive/i)
    expect(fs.readdirSync(path.join(dirTrunc, 'acp-adapters'))).toEqual([])

    const corruptBytes = Buffer.from('not-a-valid-gzip-stream')
    const corruptIntegrity = `sha512-${crypto.createHash('sha512').update(corruptBytes).digest('base64')}`
    const dirCorrupt = makeTempDir()
    await expect(ensureAdapterInstalled(makeSpec(corruptIntegrity), { userDataDir: dirCorrupt, fetchImpl: mockFetch(corruptBytes) }))
      .rejects.toThrow()
    expect(fs.readdirSync(path.join(dirCorrupt, 'acp-adapters'))).toEqual([])

    const dirHttp = makeTempDir()
    const failFetch = vi.fn(async () => new Response('boom', { status: 503 })) as unknown as typeof fetch
    await expect(ensureAdapterInstalled(makeSpec(corruptIntegrity), { userDataDir: dirHttp, fetchImpl: failFetch }))
      .rejects.toThrow(/download failed \(503\)/i)
    expect(fs.readdirSync(path.join(dirHttp, 'acp-adapters'))).toEqual([])

    const dirInsecure = makeTempDir()
    await expect(ensureAdapterInstalled(makeSpec(corruptIntegrity), {
      userDataDir: dirInsecure,
      env: { NOMI_NPM_REGISTRY: 'http://mirror.example.test' },
      fetchImpl: failFetch,
    })).rejects.toThrow(/insecure adapter registry url/i)

    const dirLoopback = makeTempDir()
    const loopFixture = buildTgz([{ name: 'package/dist/index.js', content: 'local' }])
    const loopFetch = mockFetch(loopFixture.tgz)
    await ensureAdapterInstalled(makeSpec(loopFixture.integrity), {
      userDataDir: dirLoopback,
      env: { NOMI_NPM_REGISTRY: 'http://127.0.0.1:4321' },
      fetchImpl: loopFetch,
    })
    expect(loopFetch).toHaveBeenCalledWith('http://127.0.0.1:4321/@agentclientprotocol/codex-acp/-/codex-acp-2.17.0.tgz', expect.anything())
  })

  it('resolves ELECTRON_RUN_AS_NODE=1 launch spec with CODEX_PATH, --hide-claude-auth, and in-memory API key callback', async () => {
    const userDataDir = makeTempDir()
    const fixture = buildTgz([{ name: 'package/dist/index.js', content: 'module.exports = {}' }])
    const installed = await ensureAdapterInstalled(makeSpec(fixture.integrity), { userDataDir, fetchImpl: mockFetch(fixture.tgz) })
    const codexLaunch = resolveAdapterLaunchSpec({
      adapterId: 'codex',
      entryPath: installed.entryPath,
      execPath: '/Applications/Nomi.app/Contents/MacOS/Nomi',
      codexPath: '/usr/local/bin/codex',
      baseEnv: { PATH: '/usr/bin', UNUSED: undefined },
      resolveApiKey: () => 'sk-test-codex-ephemeral',
    })
    expect(codexLaunch.command).toBe('/Applications/Nomi.app/Contents/MacOS/Nomi')
    expect(codexLaunch.args).toEqual([installed.entryPath])
    expect(codexLaunch.env.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(codexLaunch.env.CODEX_PATH).toBe('/usr/local/bin/codex')
    expect(codexLaunch.env.OPENAI_API_KEY).toBe('sk-test-codex-ephemeral')
    expect('UNUSED' in codexLaunch.env).toBe(false)

    const claudeLaunch = resolveAdapterLaunchSpec({
      adapterId: 'claude-agent',
      entryPath: '/opt/adapters/claude/dist/index.js',
      extraArgs: ['--hide-claude-auth', '--verbose'],
      execPath: '/Applications/Nomi.app/Contents/MacOS/Nomi',
      codexPath: '/usr/local/bin/codex',
      baseEnv: { PATH: '/usr/bin' },
      resolveApiKey: () => '  sk-ant-ephemeral  ',
    })
    expect(claudeLaunch.args).toEqual(['/opt/adapters/claude/dist/index.js', '--hide-claude-auth', '--verbose'])
    expect(claudeLaunch.env.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(claudeLaunch.env.CODEX_PATH).toBeUndefined()
    expect(claudeLaunch.env.ANTHROPIC_API_KEY).toBe('sk-ant-ephemeral')

    const persistedText = collectFileContents(userDataDir).join('\n')
    expect(persistedText).not.toContain('sk-test-codex-ephemeral')
    expect(persistedText).not.toContain('sk-ant-ephemeral')
  })
})
