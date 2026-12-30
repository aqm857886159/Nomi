// 能力核 · 宿主配置里「Nomi 那一条」的形状：怎么写（HTTP / 转发口）、怎么读回、以及**它是不是 Nomi 的**。
//
// 只有形状与判定：什么时候写（用户同意）归 mcpHostMigration，写盘归 hostConfigWrite。地址与身份头由
// mcpHttpEndpoint 与启动器条目生成。
// 不 import mcpConfig（它要 import 本文件做「只保持可确认的原传输」），旧启动器条目由调用方传入。
//
// 所有权判定（nomiEntryTransport）是写入门、分类、验证、迁移名单共用的唯一一份：
// 「这一条到底走哪种传输、是不是 Nomi 生成的」只看这里，绝不把「有 url」当成「已迁移」的凭据。
import {
  MCP_HTTP_CLIENT_HEADER,
  MCP_HTTP_CLIENT_PROOF_HEADER,
  MCP_HTTP_PATH,
  MCP_HTTP_PORT_ENV,
  MCP_HTTP_URL_ENV,
  mcpHttpUrl,
  resolveMcpHttpPort,
} from './mcpHttpEndpoint'
import { builtinMcpClientConfigPath } from './mcpDetectedClients'
import fs from 'node:fs'
import { z } from 'zod'
import { parseJsonConfig } from './hostConfigWrite'
import { MCP_CLIENT_ENV, MCP_CLIENT_PROOF_ENV, verifyMcpClient } from './security'
import { MCP_CLIENT_REGISTRY, isBuiltinMcpClient } from '../shared/mcpClientRegistry'

const SERVER_NAME = 'nomi'
type StdioShape = { command: string; args: string[]; env?: Record<string, string> }

/** 稳定地址的端口：服务端自己选端口的同一个函数。显式 0（随机）或隔离实例（null）都不是稳定地址。 */
export function stableMcpPort(): number | null {
  const port = resolveMcpHttpPort()
  return port !== null && port > 0 ? port : null
}

/** 唯一允许带着身份去连的地址：`http://127.0.0.1:<稳定端口>/mcp`，协议 / 主机 / 端口 / 路径 / 凭据 / 查询一项不符就不是。 */
export function isStableLocalMcpUrl(raw: string): boolean {
  const port = stableMcpPort()
  if (port === null) return false
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port === String(port)
      && url.pathname === MCP_HTTP_PATH && !url.username && !url.password && !url.search && !url.hash
  } catch {
    return false
  }
}

// Keep the launcher's exact app command, instance location and signed identity. A URL-only host
// cannot execute a bootstrapper when the HTTP listener is absent.
export function forwarderEntry(port: number, launcher: StdioShape): StdioShape {
  const env: Record<string, string> = { ...launcher.env, [MCP_HTTP_URL_ENV]: mcpHttpUrl(port), [MCP_HTTP_PORT_ENV]: String(port) }
  delete env.NOMI_MCP_STDIO
  const script = launcher.args[0]
  return { command: launcher.command, args: [script.replace(/mcpNodeLauncher\.js$/i, 'mcpHttpForwarder.js')], env }
}

const FORWARDER_SCRIPT = /(?:^|[\\/])mcpHttpForwarder\.js$/i

export function forwarderScriptArg(entry: RawNomiEntry): string | undefined {
  return entry.args?.find((arg) => FORWARDER_SCRIPT.test(arg))
}

// ── 读回：宿主配置里叫 nomi 的那一条，原样（两种传输的字段都收，判定交给 nomiEntryTransport）──

export type RawNomiEntry = {
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  type?: string
}

// A document keeps its complete comparison value separate from the transport projection.
// The edit closes over precisely the source that produced both.
export type NomiDocument = {
  raw: RawNomiEntry | null
  identity: unknown
  replace(entry: StdioShape | string | null): string
}

const strings = z.record(z.string(), z.string())
const entryFields = z.object({
  command: z.string().optional(), args: z.array(z.string()).optional(), env: strings.optional(),
  url: z.string().optional(), headers: strings.optional(), type: z.string().optional(),
})

function jsonDocument(text: Buffer | string | null): NomiDocument | null {
  const config = parseJsonConfig(text)
  if (!config) return null
  const servers = config.mcpServers === undefined ? {} : config.mcpServers
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return null
  const parsed = entryFields.optional().safeParse((servers as Record<string, unknown>)[SERVER_NAME])
  if (!parsed.success) return null

  // Validate the ordinary values above. Raw numeric tokens are objects, so they
  // must never pass the object checks for mcpServers, nomi, env or headers.
  let exact: Record<string, unknown>
  try {
    const json = JSON as JSON & { rawJSON(source: string): unknown }
    exact = text === null ? {} : JSON.parse(String(text), (_, value: unknown, context?: { source?: string }) => {
      if (typeof value !== 'number') return value
      if (!context?.source) throw new Error('Missing JSON number source')
      return json.rawJSON(context.source)
    })
  } catch { return null }
  const table = (exact.mcpServers ?? {}) as Record<string, unknown>
  return {
    raw: parsed.data ?? null, identity: table[SERVER_NAME] ?? null,
    replace(next) {
      if (next === null) delete table[SERVER_NAME]
      else table[SERVER_NAME] = next
      exact.mcpServers = table
      return JSON.stringify(exact, null, 2)
    },
  }
}

// Codex source edits are limited to explicit Nomi tables. Skip comments, strings
// (including multi-line strings) and nested array values before looking for headers.
// Keep offsets into the original JS string so BOM, CRLF and neighboring bytes survive.
type CodexSpan = { start: number; end: number; body: string; eq: number }
function codexStatements(source: string): CodexSpan[] | null {
  const spans: CodexSpan[] = []
  let start = source.startsWith('\uFEFF') ? 1 : 0
  let quote = ''
  const closing: string[] = []
  let comment = -1
  let equals = -1
  for (let i = start; i <= source.length; i++) {
    const c = source[i]
    if (quote) {
      if (quote[0] === '"' && c === '\\') { i++; continue }
      if (quote.length === 1 && c === '\n') return null
      if (source.startsWith(quote, i)) {
        i += quote.length - 1
        if (quote.length === 3) {
          // TOML multiline strings can end in one or two literal quote characters.
          if (source[i + 1] === c) i++
          if (source[i + 1] === c) i++
          if (source[i + 1] === c) return null
        }
        quote = ''
      }
      continue
    }
    if (c === '\n' || i === source.length) {
      if (!closing.length) {
        const body = source.slice(start, comment < 0 ? i : comment).trim()
        const end = Math.min(i + 1, source.length)
        const eq = equals < 0 ? -1 : source.slice(start, equals).trimStart().length
        if (body) spans.push({ start, end, body, eq })
        equals = -1
        start = end
      }
      comment = -1
    } else if (comment < 0) {
      if (c === '#') comment = i
      else if (c === '=' && equals < 0 && !closing.length) equals = i
      else if (c === '"' || c === "'") {
        quote = source.startsWith(c.repeat(3), i) ? c.repeat(3) : c
        i += quote.length - 1
      } else if (c === '[' || c === '{') closing.push(c === '[' ? ']' : '}')
      else if ((c === ']' || c === '}') && closing.pop() !== c) return null
    }
  }
  return quote || closing.length ? null : spans
}

function codexString(token: string): string {
  if (/^'[^'\r\n]*'$/.test(token)) return token.slice(1, -1)
  if (token[0] === '"') {
    const value: unknown = JSON.parse(token)
    if (typeof value === 'string') return value
  }
  throw new Error('Unsupported Codex string')
}

function codexKey(key: string): string[] {
  const parts: string[] = []
  const part = /\s*("(?:[^"\\\r\n]|\\.)*"|'[^'\r\n]*'|[\w-]+)\s*(\.|$)/y
  while (part.lastIndex < key.length) {
    const m = part.exec(key)
    if (!m || (m[2] && part.lastIndex === key.length)) throw new Error('Ambiguous Codex key')
    parts.push(/^[\w-]+$/.test(m[1]) ? m[1] : codexString(m[1]))
  }
  if (!parts.length) throw new Error('Missing Codex key')
  return parts
}

// Only the string maps emitted by the launcher and the historical HTTP writer.
function codexMap(value: string): Record<string, string> {
  if (!value.startsWith('{') || !value.endsWith('}')) throw new Error('Expected inline table')
  const inner = value.slice(1, -1).trim()
  const pair = /\s*("[\w-]+"|'[\w-]+'|[\w-]+)\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')\s*(?:,|$)/y
  const result: Record<string, string> = Object.create(null)
  while (pair.lastIndex < inner.length) {
    const match = pair.exec(inner)
    if (!match) throw new Error('Unsupported Codex environment')
    const [key] = codexKey(match[1])
    if (key in result) throw new Error('Duplicate Codex key')
    result[key] = codexString(match[2])
  }
  return result
}

function codexDocument(source: string): NomiDocument | null {
  const spans = codexStatements(source)
  if (!spans) return null
  const owned: CodexSpan[] = []
  const fields: Record<string, unknown> = Object.create(null)
  let section: string[] = []
  let parent = false
  try {
    for (const span of spans) {
      const { body } = span
      if (body.startsWith('[')) {
        const array = body.startsWith('[[')
        if (!body.endsWith(array ? ']]' : ']')) return null
        section = codexKey(array ? body.slice(2, -2) : body.slice(1, -1))
        if (section[0] !== 'mcp_servers' || section[1] !== SERVER_NAME) continue
        if (array || section.length > 3) return null
        if (section.length === 2) {
          if (parent) return null
          parent = true
        } else {
          const key = section[2]
          if ((key !== 'env' && key !== 'http_headers') || key in fields) return null
          fields[key] = Object.create(null)
        }
      } else {
        const { eq } = span
        if (eq < 1) return null
        const keys = codexKey(body.slice(0, eq))
        const full = [...section, ...keys]
        if (full[0] !== 'mcp_servers') continue
        // Inline / dotted definitions outside the owned family cannot be removed as a block.
        if (full.length === 1) return null
        if (full[1] !== SERVER_NAME) continue
        if (section.length < 2 || keys.length !== 1) return null
        const [key] = keys
        const row = section.length === 3 ? fields[section[2]] as Record<string, unknown> : fields
        if (key in row) return null
        const value = body.slice(eq + 1).trim()
        if (!value) return null
        if (section.length === 3 || ['command', 'url', 'type'].includes(key)) row[key] = codexString(value)
        else if (key === 'args') {
          // The emitted list uses double-quoted strings. TOML permits one
          // trailing comma after the last argument. Keep the original identity.
          const list = value.slice(0, -1).trimEnd()
          const beforeComma = list.slice(0, -1).trimEnd()
          const trailing = value.endsWith(']') && list.endsWith(',') && beforeComma.endsWith('"')
          row[key] = JSON.parse(trailing ? beforeComma + ']' : value)
        } else if (key === 'env' || key === 'http_headers') row[key] = codexMap(value)
        else row[key] = value
      }
      owned.push(span)
    }
  } catch { return null }
  if (owned.length && !parent) return null
  const parsed = entryFields.safeParse({ ...fields, headers: fields.http_headers })
  if (!parsed.success) return null
  return {
    raw: parent ? parsed.data : null,
    identity: parent ? owned.map(({ body }) => body) : null,
    replace(next) {
      const eol = source.includes('\r\n') ? '\r\n' : '\n'
      const block = typeof next === 'string' ? next.replace(/\n/g, eol) : ''
      if (!owned.length) {
        const join = source && source !== '\uFEFF' && !source.endsWith('\n') ? eol : ''
        return source + join + block
      }
      let result = ''
      let last = 0
      for (const { start, end } of owned) {
        result += source.slice(last, start)
        // Insert at the last removed statement. Each following foreign table
        // therefore stays outside Nomi even when its env table was noncontiguous.
        if (end === owned[owned.length - 1].end) {
          result += end === source.length && !source.endsWith('\n') ? block.replace(/\r?\n$/, '') : block
        }
        last = end
      }
      return result + source.slice(last)
    },
  }
}

export function parseNomiDocument(format: 'json' | 'toml', text: Buffer | string | null): NomiDocument | null {
  if (Buffer.isBuffer(text) && !Buffer.from(text.toString()).equals(text)) return null
  if (format === 'json') return jsonDocument(text)
  return codexDocument(text === null ? '' : String(text))
}

export function readNomiDocument(format: 'json' | 'toml', target: string): NomiDocument | null {
  let bytes: Buffer | null = null
  try {
    bytes = fs.readFileSync(target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null
  }
  return parseNomiDocument(format, bytes)
}

export function readNomiEntry(client: string): RawNomiEntry | null | 'unreadable' {
  if (!isBuiltinMcpClient(client)) return null
  const target = builtinMcpClientConfigPath(client)
  if (!target) return null
  const doc = readNomiDocument(MCP_CLIENT_REGISTRY[client].format, target)
  return doc ? doc.raw : 'unreadable'
}

// ── 所有权：这一条走哪种传输、是不是 Nomi 生成的 ─────────────────────────

/**
 * - absent：没有这一条（或这一条既没有 command 也没有 url，没有传输可言）；
 * - stdio：只有 command（是不是 Nomi 的启动器由 mcpConfig.classifyMcpEntry 再细分；别人的 stdio 条目也是 stdio）；
 * - http：Nomi 生成的直连条目——没有 command，地址是本实例的稳定本机地址，身份头是这个宿主自己的；
 * - forwarder：Nomi 生成的转发口——只跑 mcpHttpForwarder.js，环境里的地址是稳定地址、身份是这个宿主的；
 * - unowned：两种写法混在一起，或者长得像 HTTP / 转发口但地址或身份对不上——不知道宿主实际会走哪条，**不许改**。
 */
export type NomiEntryTransport = 'absent' | 'stdio' | 'http' | 'forwarder' | 'unowned'

function nonEmpty(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim() !== ''
}

function ownedHttp(client: string, raw: RawNomiEntry): boolean {
  if (raw.args !== undefined || raw.env !== undefined) return false
  if (!raw.url || !isStableLocalMcpUrl(raw.url)) return false
  if (client === 'claude' ? raw.type !== 'http' : raw.type !== undefined && raw.type !== 'http') return false
  return raw.headers?.[MCP_HTTP_CLIENT_HEADER] === client && nonEmpty(raw.headers?.[MCP_HTTP_CLIENT_PROOF_HEADER])
}

export function isForwarderShape(raw: RawNomiEntry): raw is StdioShape {
  return !!raw.command && !raw.url && raw.headers === undefined && raw.type === undefined
    && raw.args?.length === 1 && !!forwarderScriptArg(raw)
}

function ownedForwarder(client: string, raw: RawNomiEntry): boolean {
  if (!isForwarderShape(raw)) return false
  const env = raw.env ?? {}
  const url = env[MCP_HTTP_URL_ENV]
  if (!url || !isStableLocalMcpUrl(url)) return false
  if (env[MCP_HTTP_PORT_ENV] !== undefined && env[MCP_HTTP_PORT_ENV] !== String(stableMcpPort())) return false
  return env[MCP_CLIENT_ENV] === client && nonEmpty(env[MCP_CLIENT_PROOF_ENV])
}

export function nomiEntryTransport(client: string, raw: RawNomiEntry | null): NomiEntryTransport {
  if (!raw) return 'absent'
  const hasCommand = nonEmpty(raw.command)
  const hasUrl = nonEmpty(raw.url)
  if (hasCommand && hasUrl) return 'unowned'
  if (hasUrl) return ownedHttp(client, raw) ? 'http' : 'unowned'
  if (!hasCommand) return raw.headers !== undefined || raw.type !== undefined ? 'unowned' : 'absent'
  if (forwarderScriptArg(raw)) return ownedForwarder(client, raw) ? 'forwarder' : 'unowned'
  return 'stdio'
}

/** Automatic upgrade requires a valid signature for this installation. Manual repair may renew stale proofs. */
export function needsBootUpgrade(client: string, raw: RawNomiEntry | null): boolean {
  if (!raw) return false
  const transport = nomiEntryTransport(client, raw)
  if (transport === 'http') return verifyMcpClient(client, raw.headers?.[MCP_HTTP_CLIENT_PROOF_HEADER]) === client
  if (transport !== 'forwarder' || (client !== 'codex' && raw.env?.NOMI_MCP_APP_COMMAND)) return false
  return verifyMcpClient(client, raw.env?.[MCP_CLIENT_PROOF_ENV]) === client
}

/** 这一条在用 Nomi 的直连地址（直连条目的 url，或转发口环境里的地址）——核它要先知道本实例的稳定地址。 */
export function namesNomiHttpAddress(raw: RawNomiEntry | null): boolean {
  return Boolean(raw && (nonEmpty(raw.url) || nonEmpty(raw.env?.[MCP_HTTP_URL_ENV])))
}

export type ConfiguredHttpEntry = { url: string; headers: Record<string, string> }

/** stdio 形状的条目是不是 Nomi 生成的转发口（分类器用；与 nomiEntryTransport 同一条判据）。 */
export function isOwnedForwarderEntry(client: string, entry: StdioShape): boolean {
  return nomiEntryTransport(client, entry) === 'forwarder'
}

/** 长得像转发口（跑的是 mcpHttpForwarder.js）——不管是不是我们的；不是我们的就归 custom。 */
export const looksLikeForwarderEntry = (entry: StdioShape): boolean => forwarderScriptArg(entry) !== undefined

/** 转发口启动前核对目标地址与身份。握手仍须走宿主配置的命令。 */
export function forwarderTarget(entry: StdioShape): ConfiguredHttpEntry | null {
  const url = entry.env?.[MCP_HTTP_URL_ENV]
  const client = entry.env?.[MCP_CLIENT_ENV]
  const proof = entry.env?.[MCP_CLIENT_PROOF_ENV]
  if (!url || !client || !proof) return null
  return { url, headers: { [MCP_HTTP_CLIENT_HEADER]: client, [MCP_HTTP_CLIENT_PROOF_HEADER]: proof } }
}
