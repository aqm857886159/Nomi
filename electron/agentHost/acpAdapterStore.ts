import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { appFetch } from '../appFetch'
import { renameWithRetry } from '../jsonFile'

export type AcpAdapterId = 'codex' | 'claude-agent'
export type AdapterInstallPhase = 'downloading' | 'verifying' | 'extracting' | 'ready'

export type AdapterInstallProgress = {
  downloadedBytes: number
  totalBytes: number | null
  phase: AdapterInstallPhase
}

export type AcpAdapterSpec = Readonly<{
  id: AcpAdapterId
  pkg: string
  version: string
  tarballPath: string
  entry: string
  integrity: string
  apiKeyEnv: string
}>

export type EnsureAdapterOptions = {
  userDataDir: string
  registryUrl?: string
  env?: Readonly<Record<string, string | undefined>>
  fetchImpl?: typeof fetch
  onProgress?: (progress: AdapterInstallProgress) => void
  signal?: AbortSignal
}

export type AdapterInstallResult = {
  adapterId: AcpAdapterId
  version: string
  installDir: string
  entryPath: string
  cached: boolean
}

export type AdapterLaunchOptions = {
  adapterId: AcpAdapterId
  entryPath: string
  extraArgs?: readonly string[]
  baseEnv?: Readonly<Record<string, string | undefined>>
  execPath?: string
  codexPath?: string | null
  resolveApiKey?: (adapterId: AcpAdapterId) => string | null | undefined
  apiKeyEnvVar?: string
}

export type AdapterLaunchSpec = {
  command: string
  args: string[]
  env: Record<string, string>
}

export const DEFAULT_NPM_REGISTRY = 'https://registry.npmjs.org'

// Captured via `npm view <pkg> version dist.integrity dist.tarball`.
export const PINNED_ACP_ADAPTERS: Readonly<Record<AcpAdapterId, AcpAdapterSpec>> = {
  codex: {
    id: 'codex',
    pkg: '@agentclientprotocol/codex-acp',
    version: '2.17.0',
    entry: 'dist/index.js',
    apiKeyEnv: 'OPENAI_API_KEY',
    tarballPath: '/@agentclientprotocol/codex-acp/-/codex-acp-2.17.0.tgz',
    integrity: 'sha512-7Xnm2t5fqT2pU3TIzHA1Mck4mZj6yBHO+N0I0JssANxXnmAYG18YSG09BwoY055tFdTAJ+3GHi1RcxO4c1lREA==',
  },
  'claude-agent': {
    id: 'claude-agent',
    pkg: '@agentclientprotocol/claude-agent-acp',
    version: '0.119.2',
    entry: 'dist/index.js',
    apiKeyEnv: 'ANTHROPIC_API_KEY',
    tarballPath: '/@agentclientprotocol/claude-agent-acp/-/claude-agent-acp-0.119.2.tgz',
    integrity: 'sha512-q8WvXvC+k6AbGw42kZhDe05TSTZ6PlADdm2OAblvc8RBarMNDTuv3ck0i1QEEAqTHgMkKqExh2tk/KzudGTz9g==',
  },
}

const isFile = (file: string): boolean => {
  try {
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

const safeSeg = (raw: string): string => raw.replace(/[^a-zA-Z0-9._-]/g, '-')

const readCStr = (buf: Buffer, start: number, end: number): string => {
  const zero = buf.indexOf(0, start)
  const stop = zero === -1 || zero > end ? end : zero
  return buf.subarray(start, stop).toString('utf8')
}

const parseOctal = (buf: Buffer, start: number, end: number): number => {
  const raw = readCStr(buf, start, end).trim()
  if (!raw) return 0
  if (!/^[0-7]+$/.test(raw)) {
    throw new Error(`Invalid tar octal field: ${raw}`)
  }
  return parseInt(raw, 8)
}

function normalizeArchivePath(raw: string): string | null {
  if (raw.includes('\0') || raw.includes('\\') || raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) {
    throw new Error(`Unsafe tar path: ${raw}`)
  }
  const trimmed = raw
    .replace(/^(?:\.\/)+/, '')
    .replace(/^package(?:\/|$)/, '')
    .replace(/\/+$/, '')
  if (!trimmed || trimmed === '.') return null
  if (trimmed.split('/').some((seg) => seg === '..')) {
    throw new Error(`Path traversal in tar entry: ${raw}`)
  }
  return trimmed
}

function assertHeaderChecksum(hdr: Buffer): void {
  let sum = 0
  for (let i = 0; i < 512; i += 1) {
    sum += i >= 148 && i < 156 ? 32 : hdr[i]
  }
  if (sum !== parseOctal(hdr, 148, 156)) {
    throw new Error('Invalid tar header checksum')
  }
}

async function extractTgzSecurely(tgzPath: string, stageDir: string): Promise<void> {
  const root = path.resolve(stageDir)
  const rootPrefix = `${root}${path.sep}`
  const gunzip = zlib.createGunzip()
  const rs = fs.createReadStream(tgzPath)
  rs.on('error', (err) => gunzip.destroy(err))
  rs.pipe(gunzip)

  let buf = Buffer.alloc(0)
  let remaining = 0
  let pad = 0
  let fd: number | null = null
  let skip = false
  let paxChunks: Buffer[] | null = null

  try {
    for await (const raw of gunzip) {
      buf = buf.length === 0 ? Buffer.from(raw as Buffer) : Buffer.concat([buf, raw as Buffer])
      while (buf.length > 0) {
        if (remaining > 0) {
          const take = Math.min(remaining, buf.length)
          const chunk = buf.subarray(0, take)
          if (paxChunks) {
            paxChunks.push(chunk)
          } else if (!skip && fd !== null) {
            fs.writeSync(fd, chunk)
          }
          buf = buf.subarray(take)
          remaining -= take
          if (remaining === 0) {
            if (paxChunks) {
              if (/(?:^|\n)\d+ (?:path|linkpath|size)=/m.test(Buffer.concat(paxChunks).toString('utf8'))) {
                throw new Error('Unsupported PAX header override')
              }
              paxChunks = null
            } else if (fd !== null) {
              fs.closeSync(fd)
              fd = null
            }
          }
          continue
        }
        if (pad > 0) {
          const take = Math.min(pad, buf.length)
          buf = buf.subarray(take)
          pad -= take
          continue
        }
        if (buf.length < 512) break
        const hdr = buf.subarray(0, 512)
        buf = buf.subarray(512)
        if (hdr.every((b) => b === 0)) return
        assertHeaderChecksum(hdr)

        const prefix = readCStr(hdr, 345, 500)
        const name = readCStr(hdr, 0, 100)
        const type = hdr[156]
        const size = parseOctal(hdr, 124, 136)
        const mode = parseOctal(hdr, 100, 108) & 0o777
        const nextPad = (512 - (size % 512)) % 512

        if (type === 120) {
          if (size > 65_536) {
            throw new Error('Oversized PAX header')
          }
          paxChunks = size > 0 ? [] : null
          skip = false
          remaining = size
          pad = nextPad
          continue
        }
        if (type === 103) {
          skip = true
          remaining = size
          pad = nextPad
          continue
        }
        if (type !== 0 && type !== 48 && type !== 53) {
          throw new Error(`Unsupported or unsafe tar entry type: ${String.fromCharCode(type)}`)
        }

        const rel = normalizeArchivePath(prefix ? `${prefix}/${name}` : name)
        if (!rel) {
          skip = true
          remaining = size
          pad = nextPad
          continue
        }
        const out = path.resolve(root, rel)
        if (!out.startsWith(rootPrefix)) {
          throw new Error(`Tar entry escapes target dir: ${rel}`)
        }
        if (type === 53) {
          fs.mkdirSync(out, { recursive: true })
          continue
        }
        fs.mkdirSync(path.dirname(out), { recursive: true })
        if (size === 0) {
          fs.closeSync(fs.openSync(out, 'w', mode || 0o644))
          continue
        }
        fd = fs.openSync(out, 'w', mode || 0o644)
        skip = false
        remaining = size
        pad = nextPad
      }
    }
    if (buf.length > 0 || remaining > 0 || pad > 0) {
      throw new Error('Truncated tar archive')
    }
  } finally {
    if (fd !== null) fs.closeSync(fd)
    rs.destroy()
    gunzip.destroy()
  }
}

/** Downloads, SHA-512 verifies, and atomically extracts a pinned ACP adapter tarball into userData. */
export async function ensureAdapterInstalled(
  spec: AcpAdapterSpec,
  opts: EnsureAdapterOptions,
): Promise<AdapterInstallResult> {
  const relEntry = normalizeArchivePath(spec.entry)
  if (!relEntry || !spec.integrity.startsWith('sha512-')) {
    throw new Error(`Invalid adapter spec: ${spec.id}`)
  }
  const expected = Buffer.from(spec.integrity.slice(7), 'base64')
  if (expected.length !== 64) {
    throw new Error(`Invalid sha512 digest length for ${spec.id}`)
  }

  const baseDir = path.join(opts.userDataDir, 'acp-adapters')
  const installDir = path.join(baseDir, `${safeSeg(spec.id)}@${safeSeg(spec.version)}`)
  const entryPath = path.join(installDir, relEntry)
  if (isFile(entryPath)) {
    opts.onProgress?.({ downloadedBytes: 0, totalBytes: 0, phase: 'ready' })
    return { adapterId: spec.id, version: spec.version, installDir, entryPath, cached: true }
  }

  const rawReg = opts.registryUrl ?? opts.env?.NOMI_NPM_REGISTRY ?? DEFAULT_NPM_REGISTRY
  const parsed = new URL(rawReg)
  const isLocalHttp = parsed.protocol === 'http:'
    && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]')
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error(`Insecure adapter registry URL: ${rawReg}`)
  }

  const url = `${rawReg.replace(/\/+$/, '')}${spec.tarballPath.startsWith('/') ? '' : '/'}${spec.tarballPath}`
  const tmpRoot = path.join(baseDir, `.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`)
  const tgzPath = path.join(tmpRoot, 'adapter.tgz')
  const stageDir = path.join(tmpRoot, 'stage')
  fs.mkdirSync(stageDir, { recursive: true })

  try {
    const res = await (opts.fetchImpl ?? appFetch)(url, { signal: opts.signal })
    if (!res.ok || !res.body) {
      throw new Error(`Adapter download failed (${res.status}): ${url}`)
    }
    const len = Number(res.headers.get('content-length'))
    const totalBytes = Number.isFinite(len) && len > 0 ? len : null
    const hash = crypto.createHash('sha512')
    const reader = res.body.getReader()
    const fd = fs.openSync(tgzPath, 'w')
    let downloadedBytes = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
        hash.update(chunk)
        fs.writeSync(fd, chunk)
        downloadedBytes += chunk.byteLength
        opts.onProgress?.({ downloadedBytes, totalBytes, phase: 'downloading' })
      }
    } finally {
      fs.closeSync(fd)
    }

    opts.onProgress?.({ downloadedBytes, totalBytes, phase: 'verifying' })
    const actual = hash.digest()
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
      throw new Error(`Adapter SHA-512 integrity mismatch for ${spec.id}@${spec.version}`)
    }

    opts.onProgress?.({ downloadedBytes, totalBytes, phase: 'extracting' })
    await extractTgzSecurely(tgzPath, stageDir)
    if (!isFile(path.join(stageDir, relEntry))) {
      throw new Error(`Adapter entry missing after extract: ${relEntry}`)
    }
    if (!isFile(entryPath)) {
      fs.rmSync(installDir, { recursive: true, force: true })
      await renameWithRetry(stageDir, installDir)
    }

    opts.onProgress?.({ downloadedBytes, totalBytes, phase: 'ready' })
    return { adapterId: spec.id, version: spec.version, installDir, entryPath, cached: false }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
}

/** Owner of agent-host.adapter-install: runs pinned ACP adapters inside Electron's Node runtime without system Node/npm. */
export function resolveAdapterLaunchSpec(opts: AdapterLaunchOptions): AdapterLaunchSpec {
  const args = [opts.entryPath, ...(opts.adapterId === 'claude-agent' ? ['--hide-claude-auth'] : [])]
  for (const arg of opts.extraArgs ?? []) {
    if (!(opts.adapterId === 'claude-agent' && arg === '--hide-claude-auth')) {
      args.push(arg)
    }
  }
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(opts.baseEnv ?? process.env)) {
    if (v !== undefined) {
      env[k] = v
    }
  }
  env.ELECTRON_RUN_AS_NODE = '1'
  if (opts.adapterId === 'codex') {
    env.INITIAL_AGENT_MODE = 'read-only'
    if (opts.codexPath) {
      env.CODEX_PATH = opts.codexPath
    }
  }
  const apiKey = opts.resolveApiKey?.(opts.adapterId)?.trim()
  if (apiKey) {
    env[opts.apiKeyEnvVar ?? PINNED_ACP_ADAPTERS[opts.adapterId].apiKeyEnv] = apiKey
  }
  return { command: opts.execPath ?? process.execPath, args, env }
}
