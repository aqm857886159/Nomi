// 应用和 Responses 上游之间的本机转发点：原样转发，只记「发出去的是什么、上游回的终态帧里说了什么」。
// 为什么要它（12-05 推理档位真跑）：走查网络闸的账本只存请求体前 64KB，Agent 请求的 `reasoning` / `include`
// 在 `tools` 后面被截掉；响应侧它只记错误帧。于是「我们没发档位 / 中转站丢了档位 / 收了但用量另算」三种
// 情况分不开，抽查只能判「未验证」。这里两头都记全：请求只留顶层的模型、推理、include 等小字段；
// 响应只留 `response.completed` / `response.incomplete` / `response.failed` 终态帧里的模型、
// 推理回显、用量和输出条目类型。
// 请求头原样转发给上游（Key 在头里，只经过内存），一个头都不记、不落盘。
// 为了能逐帧读 SSE，向上游要不压缩的响应（accept-encoding: identity）；正文其它字节不动。
import http from 'node:http'
import https from 'node:https'

const SMALL_TOP_LEVEL = ['model', 'reasoning', 'include', 'max_output_tokens', 'store', 'stream', 'text', 'tool_choice', 'parallel_tool_calls', 'service_tier']
const TERMINAL = new Set(['response.completed', 'response.incomplete', 'response.failed'])

/** 请求体 → 记账的小摘要 + 判据要的全文（全文只在内存里给判据用，不写报告）。 */
export function summarizeRequest(text) {
  let parsed
  try { parsed = JSON.parse(text) } catch { return { parsed: null, summary: { parseError: true, bytes: text.length } } }
  const summary = { keys: Object.keys(parsed) }
  for (const key of SMALL_TOP_LEVEL) if (Object.hasOwn(parsed, key)) summary[key] = parsed[key]
  const input = Array.isArray(parsed.input) ? parsed.input : []
  summary.inputTypes = input.map((item) => item?.type ?? (item?.role ? `message:${item.role}` : 'unknown'))
  summary.tools = Array.isArray(parsed.tools) ? parsed.tools.length : 0
  return { parsed, summary }
}

/** SSE 文本 → 终态帧摘要（没有终态帧 = null）。只读 `data:` 行里 type 是终态的那一帧。 */
export function terminalOf(sseText) {
  let found = null
  for (const block of String(sseText).split(/\r?\n\r?\n/)) {
    const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')
    if (!data || data === '[DONE]') continue
    let frame
    try { frame = JSON.parse(data) } catch { continue }
    if (!TERMINAL.has(frame?.type)) continue
    const response = frame.response ?? {}
    const output = Array.isArray(response.output) ? response.output : []
    found = {
      type: frame.type,
      status: response.status ?? null,
      model: response.model ?? null,
      reasoning: response.reasoning ?? null,
      usage: response.usage ?? null,
      incomplete: response.incomplete_details ?? null,
      error: response.error ? { code: response.error.code ?? null, message: String(response.error.message ?? '').slice(0, 240) } : null,
      outputTypes: output.map((item) => item?.type ?? 'unknown'),
      reasoningItems: output.filter((item) => item?.type === 'reasoning').map((item) => ({
        encrypted: typeof item.encrypted_content === 'string' ? item.encrypted_content.length : 0,
        summaryChars: (Array.isArray(item.summary) ? item.summary : []).map((part) => String(part?.text ?? '')).join('').length,
      })),
    }
  }
  return found
}

/**
 * 诊断专用：应用不发 `max_output_tokens` 时，APIMart 按模型输出上限（12.8 万）先冻结余额（12-05 实测要冻 $1.75），
 * 余额不够就 402，连「上游收没收档位」都问不到。给了 capOutputTokens 就只给缺这个字段的大脑请求补上，
 * 推理参数一个字不动；报告里 `request` 仍是应用原样发的，另记 `cappedOutputTokens` 说明改过什么。
 */
export function capRequestBody(body, capOutputTokens, parsed) {
  if (!capOutputTokens || !parsed || Object.hasOwn(parsed, 'max_output_tokens')) return { body, capped: null }
  return { body: Buffer.from(JSON.stringify({ ...parsed, max_output_tokens: capOutputTokens }), 'utf8'), capped: capOutputTokens }
}

export async function startResponsesObserver({ target, brainPath, capOutputTokens = null }) {
  const origin = new URL(target)
  const transport = origin.protocol === 'https:' ? https : http
  const observed = []
  const server = http.createServer(async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    let body = Buffer.concat(parts)
    const pathname = new URL(req.url ?? '/', 'http://observer').pathname
    const brain = req.method === 'POST' && brainPath.test(pathname)
    const entry = brain ? { path: pathname, ...summarizeRequest(body.toString('utf8')), status: null, terminal: null } : null
    if (entry) {
      const capped = capRequestBody(body, capOutputTokens, entry.parsed)
      body = capped.body
      if (capped.capped) entry.cappedOutputTokens = capped.capped
      observed.push(entry)
    }
    const headers = { ...req.headers, host: origin.host, 'accept-encoding': 'identity', 'content-length': String(body.length) }
    const upstream = transport.request(new URL(req.url ?? '/', origin), { method: req.method, headers }, (response) => {
      res.writeHead(response.statusCode ?? 502, response.headers)
      let text = ''
      response.on('data', (chunk) => { if (entry) text += chunk.toString('utf8'); res.write(chunk) })
      response.on('end', () => {
        if (entry) {
          entry.status = response.statusCode ?? null
          entry.terminal = terminalOf(text)
          if (!entry.terminal && (response.statusCode ?? 0) >= 400) entry.errorText = text.replace(/sk-[A-Za-z0-9_-]{6,}/g, 'sk-***').slice(0, 600)
        }
        res.end()
      })
    })
    upstream.on('error', (error) => {
      if (entry) entry.errorText = String(error.message ?? error).slice(0, 240)
      if (!res.headersSent) res.writeHead(502)
      res.end()
    })
    upstream.end(body)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    observed,
    /** 写进报告的样子：不含请求全文。 */
    report: () => observed.map(({ path, summary, status, terminal, errorText, cappedOutputTokens }) => ({ path, request: summary, status, terminal,
      ...(cappedOutputTokens ? { cappedOutputTokens } : {}), ...(errorText ? { errorText } : {}) })),
    close: async () => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)) },
  }
}
