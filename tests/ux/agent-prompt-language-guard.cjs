'use strict'
// 主进程只读/文字大脑出网护栏（agent-prompt-language 走查专用）。
//
// 为什么在 origin 放行名单之外再加这一层：
// 用户真实资料里的对话模型可能住在中转站（如 APIMart https://api.apimart.ai），而同一 origin 下既有文本对话接口
// （/v1/chat/completions、/v1/responses、/v1/messages），也有媒体生成创建接口（/v1/videos/generations、/v1/images/generations 等）。
// 本模块在 Electron 入口（appFetch 绑定 globalThis.fetch 之前）加载：只放行只读 GET/HEAD/OPTIONS 与文本大脑对话端点，
// 任何媒体生成创建、上传或其它写请求（含发往本机 127.0.0.1 夹具的生成创建请求）一律当场拒连（ECONNREFUSED）并记入 NOMI_WALK_NET_LOG。
const fs = module.require('node:fs')

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const BRAIN_POST_PATH = /\/(?:chat\/completions|responses|messages)$|:(?:streamG|g)enerateContent$/i
const NON_HTTP_PROTOCOLS = new Set(['file:', 'data:', 'blob:', 'nomi-local:', 'devtools:', 'chrome-extension:'])

function parseUrl(rawUrl) {
  try {
    return new URL(String(rawUrl))
  } catch {
    return null
  }
}

function redactOriginAndPath(rawUrl) {
  const parsed = parseUrl(rawUrl)
  if (!parsed) return '<invalid-url>'
  return `${parsed.origin}${parsed.pathname}`
}

function hostOf(rawUrl) {
  const parsed = parseUrl(rawUrl)
  return parsed ? parsed.hostname : ''
}

function isBrainOnlyAllowedRequest(method, rawUrl) {
  const parsed = parseUrl(rawUrl)
  if (!parsed) return true
  if (NON_HTTP_PROTOCOLS.has(parsed.protocol)) return true
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  const upper = String(method || 'GET').trim().toUpperCase()
  if (READ_METHODS.has(upper)) return true
  if (upper === 'POST' && BRAIN_POST_PATH.test(parsed.pathname)) return true
  return false
}

function appendNetLog(logFile, entry) {
  if (!logFile) return
  try {
    fs.appendFileSync(logFile, `${JSON.stringify({ ...entry, pid: process.pid, at: new Date().toISOString() })}\n`)
  } catch {
    // 记账失败不影响拦截本身（拒连仍照常抛出）。
  }
}

function makeBlockedFetchError(method, rawUrl) {
  const host = hostOf(rawUrl)
  const redacted = redactOriginAndPath(rawUrl)
  const cause = Object.assign(
    new Error(`connect ECONNREFUSED ${host} (blocked non-brain request ${method} ${redacted})`),
    { code: 'ECONNREFUSED', syscall: 'connect', address: host, port: 0 },
  )
  return Object.assign(new TypeError(`fetch failed (blocked by brain-only network guard: ${method} ${redacted})`), { cause })
}

function requestAuthority(options) {
  const host = (options && (options.hostname || options.host)) || 'localhost'
  return options && options.port && !/:\d+$/.test(String(host)) && !String(host).includes(']:')
    ? `${host}:${options.port}`
    : host
}

function installBrainOnlyNetworkGuard({
  targetGlobal = globalThis,
  httpModules = { http: module.require('node:http'), https: module.require('node:https') },
  logFile = process.env.NOMI_WALK_NET_LOG || '',
} = {}) {
  const layers = []
  const priorFetch = targetGlobal.fetch
  if (typeof priorFetch === 'function' && !priorFetch.__nomiBrainOnlyGuarded) {
    const guardedFetch = function brainOnlyGuardedFetch(input, init) {
      const target = typeof input === 'string' ? input : (input && input.url) || String(input)
      const method = String((init && init.method) || (input && typeof input === 'object' && input.method) || 'GET').toUpperCase()
      if (!isBrainOnlyAllowedRequest(method, target)) {
        appendNetLog(logFile, {
          kind: 'blocked',
          via: 'brain-only-guard',
          layer: 'fetch',
          method,
          url: redactOriginAndPath(target),
          host: hostOf(target),
        })
        return Promise.reject(makeBlockedFetchError(method, target))
      }
      return priorFetch.call(this, input, init)
    }
    Object.defineProperty(guardedFetch, '__nomiBrainOnlyGuarded', { value: true })
    targetGlobal.fetch = guardedFetch
    layers.push('fetch')
  }

  for (const [scheme, mod] of Object.entries(httpModules)) {
    if (!mod) continue
    for (const fn of ['request', 'get']) {
      const original = mod[fn]
      if (typeof original !== 'function' || original.__nomiBrainOnlyGuarded) continue
      const guardedRequest = function brainOnlyGuardedHttpRequest(...args) {
        const first = args[0]
        const second = args[1]
        const options = (typeof first === 'string' || first instanceof URL)
          ? (second && typeof second === 'object' && typeof second !== 'function' ? second : null)
          : (first && typeof first === 'object' ? first : null)
        const target = typeof first === 'string'
          ? first
          : first instanceof URL
            ? first.href
            : `${scheme}://${requestAuthority(options)}${(options && options.path) || '/'}`
        const defaultMethod = fn === 'get' ? 'GET' : 'GET'
        const method = String((options && options.method) || defaultMethod).toUpperCase()
        if (!isBrainOnlyAllowedRequest(method, target)) {
          appendNetLog(logFile, {
            kind: 'blocked',
            via: 'brain-only-guard',
            layer: `${scheme}.${fn}`,
            method,
            url: redactOriginAndPath(target),
            host: hostOf(target),
          })
          throw makeBlockedFetchError(method, target)
        }
        return original.apply(this, args)
      }
      Object.defineProperty(guardedRequest, '__nomiBrainOnlyGuarded', { value: true })
      mod[fn] = guardedRequest
    }
    layers.push(scheme)
  }

  if (layers.length > 0) {
    appendNetLog(logFile, { kind: 'brain-only-guard-loaded', layers })
  }
  return { layers }
}

if (Boolean(process.versions && process.versions.electron) || process.env.NOMI_BRAIN_ONLY_GUARD === '1') {
  installBrainOnlyNetworkGuard()
}

module.exports = {
  BRAIN_POST_PATH,
  installBrainOnlyNetworkGuard,
  isBrainOnlyAllowedRequest,
  redactOriginAndPath,
}
