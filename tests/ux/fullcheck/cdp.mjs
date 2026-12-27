// 探查器自己的旁路：连 App 已经开着的调试口（Playwright 起 Electron 时自带 --remote-debugging-port=0），只做两件只读的事——
//   · 听网络（M9）：requestfailed（Network.loadingFailed）和状态码 ≥400 的响应，记方法、地址、状态，按时间追加进 jsonl；
//   · 跑 axe（--mode scan）：在页面的隔离世界（Page.createIsolatedWorld）里装 axe-core 再跑，不碰页面自己的 JS 全局。
// 常驻驱动不交出 page 对象、它的 errors.log 只记控制台文字（看不出是哪个地址 404），驱动和 _launchApp 一行不改，所以走这条旁路。
// 不发任何改状态的命令：不导航、不点、不注入到主世界、不改网络条件。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

// axe-core 不是直接依赖，跟走查用的 @axe-core/playwright 走同一份（版本跟着它）。
const require = createRequire(createRequire(import.meta.url).resolve('@axe-core/playwright'))

/** App 进程监听的本机 TCP 端口（lsof）。 */
export function listeningPorts(pid) {
  const result = spawnSync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-a', '-p', String(pid)], { encoding: 'utf8' })
  return parseLsofPorts(result.stdout ?? '')
}

export function parseLsofPorts(text) {
  const ports = new Set()
  for (const match of String(text).matchAll(/127\.0\.0\.1:(\d+) \(LISTEN\)/g)) ports.add(Number(match[1]))
  return [...ports]
}

/** 在 App 的监听端口里找浏览器调试口：/json/version 回 Chrome 系 Browser 字段的那一个（Node 调试口回 node.js）。 */
export async function findBrowserEndpoint(pid) {
  for (const port of listeningPorts(pid)) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) })
      const version = await response.json()
      if (version.webSocketDebuggerUrl && /chrome|electron/i.test(String(version.Browser)) && /\/devtools\/browser\//.test(version.webSocketDebuggerUrl)) {
        return { port, ws: version.webSocketDebuggerUrl }
      }
    } catch { /* 不是 HTTP 调试口 */ }
  }
  return null
}

/** 最小 CDP 客户端（Node 自带 WebSocket；flatten 会话）。 */
export async function connectCdp(wsUrl) {
  const socket = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', () => reject(new Error(`连不上调试口 ${wsUrl}`)), { once: true })
  })
  let nextId = 1
  const pending = new Map()
  const listeners = []
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) reject(new Error(`${message.error.message}（${message.error.code}）`))
      else resolve(message.result)
      return
    }
    if (message.method) for (const listener of listeners) listener(message)
  })
  const closed = new Promise((resolve) => socket.addEventListener('close', resolve, { once: true }))
  return {
    send(method, params = {}, sessionId) {
      const id = nextId++
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
      return new Promise((resolve, reject) => pending.set(id, { resolve, reject }))
    },
    on(listener) { listeners.push(listener) },
    close() { try { socket.close() } catch { /* 已关 */ } },
    closed,
  }
}

/** 页面类目标（App 窗口）：不含 devtools 自己。 */
export const isAppPage = (info) => info.type === 'page' && !/^devtools:/.test(info.url)

/**
 * 网络失败的一条记录（纯函数，单测用）：data: / blob: 不记；状态码 ≥400 或 loadingFailed 才记。
 * request = requestWillBeSent 记下的 { method, url }。
 */
export function netFailureRow(message, request, now = new Date()) {
  const params = message.params ?? {}
  const url = request?.url ?? params.response?.url ?? ''
  if (!url || /^(data|blob):/i.test(url)) return null
  if (message.method === 'Network.responseReceived' && params.response?.status >= 400) {
    return { t: now.toISOString(), kind: 'http', status: params.response.status, method: request?.method ?? null, url: url.slice(0, 400), type: params.type ?? null }
  }
  if (message.method === 'Network.loadingFailed') {
    return { t: now.toISOString(), kind: 'failed', errorText: params.errorText ?? null, blockedReason: params.blockedReason ?? null, canceled: Boolean(params.canceled), method: request?.method ?? null, url: url.slice(0, 400), type: params.type ?? null }
  }
  return null
}

/**
 * 听网络失败，追加写 file，直到连接断开（App 退了）或 stop()。每个页面目标挂一个 flatten 会话、只开 Network 域。
 * 返回 { stop, ready }。
 */
export async function watchNetwork(wsUrl, file) {
  const cdp = await connectCdp(wsUrl)
  const requests = new Map()
  const attached = new Set()
  cdp.on((message) => {
    if (message.method === 'Target.targetCreated' && isAppPage(message.params.targetInfo)) void attach(message.params.targetInfo.targetId)
    if (message.method === 'Network.requestWillBeSent') requests.set(`${message.sessionId}:${message.params.requestId}`, { method: message.params.request.method, url: message.params.request.url })
    if (message.method === 'Network.responseReceived' || message.method === 'Network.loadingFailed') {
      const key = `${message.sessionId}:${message.params.requestId}`
      const row = netFailureRow(message, requests.get(key))
      if (row) fs.appendFileSync(file, `${JSON.stringify(row)}\n`)
      if (message.method === 'Network.loadingFailed') requests.delete(key)
    }
    if (message.method === 'Network.loadingFinished') requests.delete(`${message.sessionId}:${message.params.requestId}`)
  })
  async function attach(targetId) {
    if (attached.has(targetId)) return
    attached.add(targetId)
    try {
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
      await cdp.send('Network.enable', {}, sessionId)
    } catch { attached.delete(targetId) }
  }
  await cdp.send('Target.setDiscoverTargets', { discover: true })
  const { targetInfos } = await cdp.send('Target.getTargets')
  await Promise.all(targetInfos.filter(isAppPage).map((info) => attach(info.targetId)))
  return { stop: () => cdp.close(), closed: cdp.closed }
}

let axeSource = null

/**
 * axe 运行配置：颜色对比度（color-contrast）依赖真浏览器排版与合成层，只在真浏览器里量；
 * 非浏览器环境（如 JSDOM 离线单测）显式关掉 color-contrast，避免假阳性或假通过。
 */
export function buildAxeRunOptions({ realBrowser = true } = {}) {
  return realBrowser
    ? { resultTypes: ['violations'] }
    : { resultTypes: ['violations'], rules: { 'color-contrast': { enabled: false } } }
}

/** 把 axe 原始 violations 压成每条规则 + 违规节点明细（保留 sample 兼容旧汇总，新增 nodeDetails 点名具体按钮选择器与 HTML）。 */
export function mapAxeViolations(violations = []) {
  return violations.map((v) => ({
    id: v.id,
    impact: v.impact ?? null,
    nodes: Array.isArray(v.nodes) ? v.nodes.length : Number(v.nodes ?? 0),
    help: v.help ?? '',
    sample: Array.isArray(v.nodes) ? v.nodes.slice(0, 3).map((n) => (Array.isArray(n.target) ? n.target.join(' ') : String(n.target ?? ''))) : (v.sample ?? []),
    nodeDetails: Array.isArray(v.nodes)
      ? v.nodes.slice(0, 10).map((n) => ({
        selector: Array.isArray(n.target) ? n.target.join(' ') : String(n.target ?? ''),
        html: String(n.html ?? '').replace(/\s+/g, ' ').trim().slice(0, 160),
        failureSummary: String(n.failureSummary ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
      }))
      : (v.nodeDetails ?? []),
  }))
}

/**
 * 在当前 App 窗口（url 含 hint 的页面目标；没给就取最后一个）里跑一次 axe，返回 violations（规则 id、影响、节点数、前 3 个选择器及节点明细）。
 * 装在隔离世界里：axe 读 DOM 不改 DOM，页面自己的 window 上不多出 axe。
 */
export async function runAxe(wsUrl, { urlHint = null, timeoutMs = 60_000 } = {}) {
  axeSource ??= fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
  const cdp = await connectCdp(wsUrl)
  try {
    const { targetInfos } = await cdp.send('Target.getTargets')
    const pages = targetInfos.filter(isAppPage)
    const target = (urlHint && pages.find((info) => info.url.includes(urlHint))) || pages.at(-1)
    if (!target) throw new Error('调试口上没有 App 页面')
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })
    const { frameTree } = await cdp.send('Page.getFrameTree', {}, sessionId)
    const { executionContextId } = await cdp.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'fullcheck-axe', grantUniveralAccess: false }, sessionId)
    await cdp.send('Runtime.evaluate', { expression: axeSource, contextId: executionContextId }, sessionId)
    const runOpts = JSON.stringify(buildAxeRunOptions({ realBrowser: true }))
    const run = cdp.send('Runtime.evaluate', {
      expression: `axe.run(document, ${runOpts}).then((r) => r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help, sample: v.nodes.slice(0, 3).map((n) => n.target.join(' ')), nodeDetails: v.nodes.slice(0, 10).map((n) => ({ selector: n.target.join(' '), html: String(n.html || '').replace(/\\s+/g, ' ').trim().slice(0, 160), failureSummary: String(n.failureSummary || '').replace(/\\s+/g, ' ').trim().slice(0, 200) })) })))`,
      contextId: executionContextId, awaitPromise: true, returnByValue: true,
    }, sessionId)
    const result = await Promise.race([run, new Promise((_, reject) => setTimeout(() => reject(new Error(`axe ${timeoutMs}ms 没跑完`)), timeoutMs))])
    if (result.exceptionDetails) throw new Error(`axe 报错：${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`.slice(0, 300))
    await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {})
    return { url: target.url, violations: result.result.value }
  } finally {
    cdp.close()
  }
}

// 当子进程跑：node cdp.mjs watch <appPid> <file>——探查器的 spawnSync 会卡住自己的事件循环，网络听在单独的进程里不丢事件。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === 'watch') {
  const [, , , pid, file] = process.argv
  const endpoint = await findBrowserEndpoint(Number(pid))
  if (!endpoint) {
    fs.appendFileSync(file, `${JSON.stringify({ t: new Date().toISOString(), kind: 'watcher', error: `App ${pid} 上没找到浏览器调试口` })}\n`)
    process.exit(2)
  }
  const watcher = await watchNetwork(endpoint.ws, file)
  fs.appendFileSync(file, `${JSON.stringify({ t: new Date().toISOString(), kind: 'watcher', attached: endpoint.port })}\n`)
  process.on('SIGTERM', () => { watcher.stop(); process.exit(0) })
  await watcher.closed
}
