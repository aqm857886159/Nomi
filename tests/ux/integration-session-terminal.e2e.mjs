// 真机验收：接入验证会话「一定落终态」（2026-09-15），花真钱，只跑一条 DeepSeek 官方 OpenAI 兼容端点。
//
// 为什么走 MCP 而不是点界面：用户 09-11/09-12 撞到的那次死锁就是从外部宿主（WorkBuddy）驱动
// `nomi_model_setup` 撞的。要走同一条路：开着的 Nomi（隔离 profile）+ 真实 stdio MCP 通道 + 真实密钥与上游。
// 「certifying 一定能取消」由 electron/integrationCertification/integrationSessionTerminal.test.ts 盖。
//
// 用法：pnpm build && source ~/.nomi-secrets.env && NOMI_SPEND_OK=1 node tests/ux/integration-session-terminal.e2e.mjs
import fs from 'node:fs'
import { paidProviderKey } from './_paidProviderKey.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { buildWorld } from './_world.mjs'
import { WALK_SKIPPED_EXIT_CODE } from './_walkSkipCode.mjs'
import path from 'node:path'
import {
  assertBuilt,
  parseToolResult,
  spawnMcpStdioClient,
} from './_mcpJourney.mjs'

const EVIDENCE = path.resolve('artifacts/integration-session-terminal')
fs.mkdirSync(EVIDENCE, { recursive: true })

const TERMINAL_STAGES = new Set(['completed', 'partial', 'failed', 'cancelled'])
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const checks = []
function check(condition, label, detail) {
  checks.push({ ok: Boolean(condition), label })
  console.log(`${condition ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`)
}

/** A 臂的固定隔离 profile（跑完留给 UI 走查截图用；每次从零开始，不继承上一轮）。 */
function stableIsolatedDirs(tempRoot) {
  fs.rmSync(tempRoot, { recursive: true, force: true })
  const dirs = {
    tempRoot,
    settingsDir: path.join(tempRoot, 'settings'),
    userDataDir: path.join(tempRoot, 'user-data'),
    projectsDir: path.join(tempRoot, 'projects'),
    capabilityDir: path.join(tempRoot, 'capability'),
  }
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true })
  return dirs
}

/** 轮询会话阶段直到终态。不用私有墙钟 waitFor（R18）：读的是产品自己的投影。 */
async function waitForTerminal(mcp, sessionId, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let last
  for (;;) {
    const read = parseToolResult(await mcp.callTool('nomi_read', { target: 'setup', setupId: sessionId }))
    last = read.json || {}
    if (TERMINAL_STAGES.has(String(last.stage))) return last
    if (Date.now() >= deadline) return last
    await delay(1_000)
  }
}

// ── A 臂：真 key + 真端点，正常路径仍然落终态 ────────────────────────────
async function realProviderArm(apiKey) {
  // A 臂用**固定**的隔离 profile：跑完之后 UI 走查
  // （integration-session-terminal.walk.mjs）直接拿这份真实认证结果起界面截图，
  // 不重跑一次真实请求、也不去动用户真实资料库。
  const dirs = stableIsolatedDirs(path.join(EVIDENCE, 'profile-arm-a'))
  // 外部客户端连的是开着的 Nomi：先起它，转发口从 capability 目录读到它的端口。
  const world = buildWorld({ rootDir: dirs.tempRoot, settingsDir: dirs.settingsDir, projectsDir: dirs.projectsDir, builtinSeeds: false, projects: [] })
  const gui = await launchNomiApp({ name: 'integration-session-terminal', world, capabilityDir: dirs.capabilityDir, settleMs: 0, syntheticCredentialStorage: true })
  const endpointFile = path.join(dirs.capabilityDir, 'mcp-http.json')
  for (let waited = 0; waited < 10_000 && !fs.existsSync(endpointFile); waited += 100) await delay(100)
  const mcp = spawnMcpStdioClient({
    ...dirs,
    capabilities: { elicitation: { form: {}, url: {} } },
    clientInfo: { name: 'Claude Code', version: 'integration-session-terminal' },
    syntheticCredentialStorage: true,
    tracePath: path.join(EVIDENCE, 'arm-a-real-provider.jsonl'),
  })
  try {
    await mcp.initialize(20_000)
    // 2026-09-18（#754）：`connect_provider` 一跳就是「开会话 + 打开贴 key 页」，而且它**阻塞等
    // 那一页被完成**——`open_credentials` 作为独立动词不存在了。所以这里只有一个 pending 调用。
    const pending = mcp.callTool('nomi_model_setup', {
      action: 'connect_provider',
      name: 'DeepSeek 兼容端点',
      suggestedBaseUrl: 'https://api.deepseek.com/v1',
    }, { timeoutMs: 120_000 })
    let elicit
    for (const deadline = Date.now() + 30_000; ;) {
      const found = mcp.urlElicitations()
      if (found.length) { elicit = found[found.length - 1]; break }
      if (Date.now() >= deadline) throw new Error('安全页链接没来')
      await delay(150)
    }
    const url = new URL(String(elicit.url))
    const token = url.searchParams.get('t')
    const save = await fetch(`${url.origin}/integration-credential/save`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ t: token, apiKey }),
    })
    check(save.status === 200, 'A2 真 key 经一次性安全页存进本机加密存储', `HTTP ${save.status}`)
    const opened = parseToolResult(await pending)
    check(opened.json?.ok === true, 'A2 connect_provider 正常返回')
    check(opened.json?.state?.credentialStatus === 'ready', 'A2 会话显示密钥已就绪')
    const sessionId = opened.json?.setupId

    // 2026-09-18（#754）：「拉候选 → 选 → 跑自检」三跳合成一跳 `submit_declaration`——
    // 卡上的 `models[]` 就是选择，自检是收卡的一部分。真实上游的模型清单由驱动方读文档得到，
    // 这条臂用 DeepSeek 官方 OpenAI 兼容端点上一个确定存在的文本模型。
    const started = parseToolResult(await mcp.callTool('nomi_model_setup', {
      action: 'submit_declaration',
      setupId: sessionId,
      declaration: JSON.stringify({
        sources: [{ url: 'https://api-docs.deepseek.com/api/create-chat-completion', evidence: 'POST /chat/completions' }],
        assetIngestion: { strategy: 'none', sourceUrl: 'https://api-docs.deepseek.com/api/create-chat-completion' },
        models: [{
          modelKey: 'deepseek-chat',
          labelZh: 'DeepSeek Chat',
          kind: 'text',
          modes: [{
            taskKind: 'chat',
            create: { method: 'POST', path: '/chat/completions', body: { model: 'deepseek-chat', messages: '{{request.messages}}' } },
            sourceUrls: ['https://api-docs.deepseek.com/api/create-chat-completion'],
          }],
        }],
      }),
    }, { timeoutMs: 120_000 }))
    check(!started.isError, 'A5 submit_declaration 不报错', started.json?.code)

    const final = await waitForTerminal(mcp, sessionId, 12 * 60_000)
    check(TERMINAL_STAGES.has(String(final.stage)), 'A6 会话落到终态（不再无限期停在 certifying）', `stage=${final.stage} reason=${final.blockingReason?.code ?? '—'}`)
    check(final.certifyingDeadlineAt, 'A6 会话带着落盘的认证 deadline（本轮新增，看门狗据它收尸）', String(final.certifyingDeadlineAt))
    fs.writeFileSync(path.join(EVIDENCE, 'arm-a-final-session.json'), JSON.stringify(final, null, 2))
    return final
  } finally {
    await mcp.terminate()
    await gui.app.close().catch(() => undefined)
  }
}

assertBuilt()

const apiKey = paidProviderKey('DEEPSEEK_API_KEY')
if (!apiKey) {
  console.log('SKIP integration-session-terminal: 这条要花钱，source ~/.nomi-secrets.env 并设 NOMI_SPEND_OK=1 后再跑')
  process.exit(WALK_SKIPPED_EXIT_CODE)
}
await realProviderArm(apiKey)

const failed = checks.filter((entry) => !entry.ok)
console.log(`\n${failed.length ? '✗' : '✓'} ${checks.length - failed.length}/${checks.length} 通过；证据 ${EVIDENCE}`)
if (failed.length) {
  for (const entry of failed) console.log(`   ✗ ${entry.label}`)
  process.exit(1)
}
