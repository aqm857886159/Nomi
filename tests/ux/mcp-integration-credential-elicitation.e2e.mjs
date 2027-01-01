// Real-transport journey for the ONE step where an external MCP host has to obtain a secret:
// `nomi_model_setup action=connect_provider`.
//
// MCP spec 2025-11-25 (client/elicitation) forbids asking for an API key in form mode — "Servers MUST
// NOT use form mode elicitation to request sensitive information such as passwords, API keys" — and
// mandates URL mode instead, so the key never reaches the MCP client or the model context. This
// journey plays both hosts against the real stdio forwarder and its isolated GUI owner:
//
//   A. Claude-Code-shaped client (capabilities.elicitation = { form, url }):
//      connect_provider → server sends elicitation/create (mode: "url") → we act as the user
//      in the browser: GET the page, POST /test, POST /save → the blocked tool call returns a session
//      whose credential is ready → notifications/elicitation/complete arrives.
//   B. Form-only client (capabilities.elicitation = {}): no URL is ever handed over; the result names
//      the in-app manual path instead. The server must never send a mode the client did not declare.
//
// The load-bearing assertion in both arms: the fake key appears in NO frame the client ever received.
import fs from 'node:fs'
import path from 'node:path'
import { createServer } from 'node:http'
import { require as tsxRequire } from 'tsx/cjs/api'
import { expect, expectVisible } from './_assert.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { settingsDialog } from './_shell.mjs'
import { uiText } from './full-walk/invariants.mjs'
import {
  assertBuilt,
  parseToolResult,
  spawnMcpStdioClient,
} from './_mcpJourney.mjs'

const FAKE_KEY = 'sk-nomi-walkthrough-not-a-real-key-8f3ac1'
// 证据落 artifacts/（.gitignore 内，跟仓库既有做法一致：走查产物不进 git，但路径稳定可复看）。
const EVIDENCE = path.resolve('artifacts/mcp-credential-elicitation')

const checks = []
function check(condition, label) {
  checks.push({ ok: Boolean(condition), label })
  console.log(`${condition ? '✓' : '✗'} ${label}`)
}

async function startProvider() {
  const hits = []
  const server = createServer((req, res) => {
    hits.push({ url: req.url, auth: Boolean(req.headers.authorization) })
    if (req.url === '/v1/models' || req.url === '/models') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'relay-image' }, { id: 'relay-video' }] }))
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end('{}')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    hits,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Poll for the server→client url-mode elicitation instead of a blind sleep. */
async function waitForUrlElicitation(mcp, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const found = mcp.urlElicitations()
    if (found.length) return found[found.length - 1]
    if (Date.now() >= deadline) throw new Error('no url-mode elicitation arrived within the timeout')
    await delay(150)
  }
}

async function urlModeArm(dirs, provider, evidence) {
  // Claude Code declares both modes (spec §Capabilities: an empty object would mean form only).
  const mcp = spawnMcpStdioClient({
    ...dirs,
    capabilities: { elicitation: { form: {}, url: {} } },
    clientInfo: { name: 'Claude Code', version: 'credential-elicitation-e2e' },
    syntheticCredentialStorage: true,
    tracePath: path.join(EVIDENCE, 'mcp-credential-elicitation-url-mode.jsonl'),
  })
  try {
    await mcp.initialize(20_000)
    mcp.notify('notifications/initialized')
    // 2026-09-18（#754）：贴 key 页不再是单独一跳。`connect_provider` 本身就是那一跳——
    // 它开会话、打开安全页、铸一次性 URL 票，然后**阻塞等这一页被完成**（「一页一按」）。
    // 所以这里只有一个 pending 调用，而不是「begin 再 open_credentials」两个。
    const pending = mcp.callTool('nomi_model_setup', {
      action: 'connect_provider',
      name: 'Walkthrough relay',
      suggestedBaseUrl: provider.baseUrl,
    }, { timeoutMs: 120_000 })

    const elicit = await waitForUrlElicitation(mcp)
    evidence.elicitation = elicit
    check(elicit.mode === 'url', 'A2 服务端发的是 elicitation/create mode="url"（不是 form）')
    check(typeof elicit.elicitationId === 'string' && elicit.elicitationId.length >= 8, 'A2 带 elicitationId（2025-11-25 URL 模式必填）')
    check(typeof elicit.message === 'string' && elicit.message.length > 0, 'A2 带人读 message 说明为什么要这个')
    check(!('requestedSchema' in elicit), 'A2 URL 模式不带 requestedSchema —— 客户端没有可填密钥的表单')
    const url = new URL(String(elicit.url))
    const local = url.protocol === 'http:' && url.hostname === '127.0.0.1'
    const token = url.searchParams.get('t')
    const validToken = /^[a-f0-9]{64}$/.test(token || '')
    const pageUrl = `${url.origin}/integration-credential`
    const exact = elicit.url === `${pageUrl}?t=${token}`
    check(local, 'A3 URL 指向本机回环页面，不是任何远端')
    check(validToken, 'A3 URL 带一次性 token')
    check(exact, 'A3 固定凭据页只带一枚票，不带用户信息、会话身份、额外参数或片段')
    if (!local || !validToken || !exact) throw new Error('拒绝打开不符合约定的凭据页')

    // ── 用户在浏览器里的那一段 ───────────────────────────────────────────
    const page = await fetch(url.href, { redirect: 'error' })
    const html = await page.text()
    evidence.pageStatus = page.status
    check(page.status === 200, 'A4 一次性页面打得开')
    check(html.includes('Walkthrough relay') && html.includes(provider.baseUrl), 'A4 页面把供应商名和 base URL 只读地摆出来')
    check(html.includes('type="password"'), 'A4 页面有密钥输入框')
    check(!/src="https?:/.test(html), 'A4 页面自包含，不拉任何外部脚本/样式')
    check(String(page.headers.get('content-security-policy') || '').includes("default-src 'none'"), 'A4 页面带收紧的 CSP')

    const postJson = (route, body) => fetch(`${pageUrl}${route}`, {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    const tested = await (await postJson('/test', { t: token, apiKey: FAKE_KEY })).json()
    check(tested.ok === true && tested.count === 2, 'A5 「测试连接」用刚输入的 key 真连了一次供应商')
    check(provider.hits.some((hit) => hit.auth), 'A5 测试请求确实带上了鉴权头（key 用在了该用的地方）')

    const saveResponse = await postJson('/save', { t: token, apiKey: FAKE_KEY })
    const saveBody = await saveResponse.text()
    check(saveResponse.status === 200 && JSON.parse(saveBody).ok === true, 'A6 保存成功')
    check(!saveBody.includes(FAKE_KEY), 'A6 保存响应体里没有 key')
    const replayed = await postJson('/save', { t: token, apiKey: FAKE_KEY })
    check(replayed.status === 400, 'A6 同一个 token 不能再用第二次（一次性）')

    // ── 回到 MCP：阻塞的那次调用应当拿到「已配置」 ───────────────────────
    const opened = parseToolResult(await pending)
    const setupId = opened.json?.setupId
    evidence.openedStage = opened.json?.state?.stage
    check(!opened.isError, 'A7 connect_provider 正常返回（不是错误）')
    check(opened.json?.state?.credentialStatus === 'ready', 'A7 返回的会话显示密钥已就绪')
    check(!opened.json?.state?.credentialEntry, 'A7 用掉的一次性链接不再回流给模型')
    // 信封里**永远**还留着这一条：自检消不掉「这个模型真能出片吗」。
    check((opened.json?.unverified || []).some((entry) => entry.claim === 'model_produces_output'),
      'A7 信封仍把 model_produces_output 标为无证据')
    check(mcp.elicitationCompletions().includes(elicit.elicitationId), 'A8 服务端发了 notifications/elicitation/complete')

    const read = parseToolResult(await mcp.callTool('nomi_read', { target: 'setup', setupId }))
    check(read.json?.credentialStatus === 'ready', 'A9 nomi_read 也显示已配置')
    check(!JSON.stringify(read.json || {}).includes(FAKE_KEY), 'A9 读回来的投影里没有 key')

    const allFrames = JSON.stringify(mcp.messages())
    check(!allFrames.includes(FAKE_KEY), 'A10 整条 MCP 通道从头到尾没出现过 key')
    check(mcp.urlElicitations().length === 1, 'A10 全程只问了这一次')
    return { setupId }
  } finally {
    await mcp.terminate()
  }
}

async function formOnlyArm(dirs, provider) {
  // capabilities.elicitation = {} is the spec's backwards-compatible "form mode only".
  const mcp = spawnMcpStdioClient({
    ...dirs,
    capabilities: { elicitation: {} },
    clientInfo: { name: 'form-only-host', version: 'credential-elicitation-e2e' },
    syntheticCredentialStorage: true,
    tracePath: path.join(EVIDENCE, 'mcp-credential-elicitation-form-only.jsonl'),
  })
  try {
    await mcp.initialize(20_000)
    mcp.notify('notifications/initialized')
    // 2026-09-18（#754）：`connect_provider` 一跳就是「开会话 + 给出贴 key 的路」，
    // 所以这里只有一次调用——B 臂验的是「这条路对只声明 form 的宿主长什么样」。
    const opened = parseToolResult(await mcp.callTool('nomi_model_setup', {
      action: 'connect_provider',
      name: 'Form-only relay',
      suggestedBaseUrl: provider.baseUrl,
    }, { timeoutMs: 60_000 }))
    check(!opened.isError, 'B1 form-only 宿主也能建接入会话')
    check(mcp.urlElicitations().length === 0, 'B2 没向只声明 form 的宿主发 mode="url"（规范禁止）')
    check(mcp.elicitationCount() === 0, 'B2 也没退化成 form 模式问密钥')
    const entry = opened.json?.state?.credentialEntry
    check(entry?.mode === 'manual', 'B3 给出明确的手动路径而不是一个它打不开的链接')
    check(/窗口已经打开|window is open/.test(entry?.instructions) && entry.instructions.includes('Form-only relay'), 'B3 说明 Nomi 已打开对应供应商的凭据页')
    const wizard = settingsDialog(dirs.win).locator('[data-model-settings-page="add"]')
    await expectVisible(wizard, 'B3 对应的添加模型页确实已打开')
    await expect(wizard.getByPlaceholder(uiText('zh-CN', 'modelSetup.vendorNamePlaceholder'))).toHaveValue('Form-only relay')
    // baseUrl 在本走查里本就是回环的 mock 供应商，所以判据是「凭据页那条 URL」而不是「127.0.0.1」。
    check(!JSON.stringify(opened.json || {}).includes('/integration-credential'), 'B3 不把一次性凭据页 URL 交给拿不住它的宿主')
    check(!JSON.stringify(mcp.messages()).includes(FAKE_KEY), 'B4 这条通道同样没有 key')
  } finally {
    await mcp.terminate()
  }
}

// stdio 现在只转发，不再替未运行的 Nomi 持有会话。单独验证界面没接到请求时的原手动指引。
async function closedWindowInstructions() {
  const { runIntegrationCredentialElicitation } = tsxRequire('../../electron/capabilityCore/mcpCredentialElicitation.ts', import.meta.url)
  const { result } = await runIntegrationCredentialElicitation({
    method: 'model.onboarding.setup', built: { action: 'connect_provider', name: 'Form-only relay' },
    invoke: async () => ({ state: { credentialUiOpened: false, config: { name: 'Form-only relay' } } }),
  })
  const entry = result.state.credentialEntry
  check(entry.mode === 'manual', 'C1 窗口未开时仍给出手动路径')
  check(/设置|Settings/.test(entry.instructions), 'C2 手动路径写明「Nomi → 设置 → 模型」')
  check(/Nomi 没在运行|Nomi is not running/.test(entry.instructions), 'C3 Nomi 未运行时明确提示先启动 Nomi')
}

async function main() {
  assertBuilt()
  fs.mkdirSync(EVIDENCE, { recursive: true })
  const provider = await startProvider()
  const evidence = {}
  try {
    for (const [name, run] of [['credential-url', urlModeArm], ['credential-form', formOnlyArm]]) {
      const gui = await launchNomiApp({
        name, syntheticCredentialStorage: true,
        initialLocalStorage: { 'nomi:locale:v1': 'zh-CN' },
        env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: provider.baseUrl },
      })
      try {
        await expect.poll(() => fs.existsSync(path.join(gui.capabilityDir, 'mcp-http.json')), {
          message: '隔离 Nomi 的 MCP 端口已就绪',
        }).toBe(true)
        await run(gui, provider, evidence)
      } finally {
        await gui.close()
      }
    }
    await closedWindowInstructions()
  } finally {
    await provider.close()
  }
  fs.writeFileSync(
    path.join(EVIDENCE, 'mcp-credential-elicitation-summary.json'),
    `${JSON.stringify({ at: new Date().toISOString(), evidence, checks }, null, 2)}\n`,
  )
  const failed = checks.filter((entry) => !entry.ok)
  console.log(`\n${checks.length - failed.length}/${checks.length} 项通过`)
  if (failed.length) {
    console.error('失败项：', failed.map((entry) => entry.label).join(' | '))
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
