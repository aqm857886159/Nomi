#!/usr/bin/env node
// 聊天模型思考档实测（低、高两档各一次请求）的付费入口。Key 由隔离副本里的 App 自己解开，跑的人不用填，脚本也拿不到。
//
//   NOMI_PAID_REHEARSAL=no-key node tests/ux/chat-thinking-levels.paid.mjs --models <型号>
//   NOMI_SPEND_OK=1 node tests/ux/chat-thinking-levels.paid.mjs --models <型号> [--out <报告.json>]
// 先在本工作树 pnpm build；真跑前关掉 Nomi。一次只测一个型号，花费上限 0.01 美元。
// 请求由探针照旧拼（scripts/eval-chat-thinking-levels.ts），出网那一下交给被测 App 的主进程发。
import fs from 'node:fs'
import path from 'node:path'
import { tsImport } from 'tsx/esm/api'
import { openPaidWalk } from './_paidRun.mjs'

const SCRIPT = 'chat-thinking-levels.paid.mjs'
const MAX_USD = 0.01

const { runThinkingLevelsRehearsal } = await tsImport('../../scripts/eval-chat-thinking-levels.ts', import.meta.url)
const { parseArgs } = await tsImport('../../scripts/eval-chat-thinking-levels-helpers.ts', import.meta.url)

const argv = process.argv.splice(2) // 参数在这里解析；走查框架只认它自己的
const args = parseArgs(argv)
if (args.tier === 'mock') throw new Error('--mock 不走这个入口：免费演练用 NOMI_PAID_REHEARSAL=no-key')
if (args.modelKeys?.length !== 1) throw new Error('--models 要且只要一个型号（一分钱没花）')
const maxBudgetUsd = argv.includes('--max-budget-usd') ? args.maxBudgetUsd : MAX_USD
if (maxBudgetUsd > MAX_USD) throw new Error(`花费上限最多 ${MAX_USD} 美元（一分钱没花）`)

// 不要 Key 的演练里本机替身答的那一句：两档都要有字、有用量，探针才走得到底。
function answerChat(body, res) {
  const reasoning = body.reasoning_effort === 'high' ? 128 : 16
  const chunk = (value) => `data: ${JSON.stringify({ id: 'rehearsal', object: 'chat.completion.chunk', model: body.model, ...value })}\n\n`
  res.writeHead(200, { 'content-type': 'text/event-stream' }).end([
    chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: '69' } }] }),
    chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }),
    chunk({ choices: [], usage: { prompt_tokens: 80, completion_tokens: reasoning + 2, completion_tokens_details: { reasoning_tokens: reasoning } } }),
    'data: [DONE]\n\n',
  ].join(''))
}

/** 探针拼好的请求交给 App 主进程：在那里解密钥、换掉占位的鉴权头、用 App 自己的出站口发。回来的只有状态码和正文。 */
function sendThroughApp(app, settingsDir) {
  return async (request) => {
    const catalog = JSON.parse(fs.readFileSync(path.join(settingsDir, 'model-catalog.json'), 'utf8'))
    const credential = catalog.apiKeysByVendor?.apimart
    if (credential?.enc !== 'safeStorage') throw new Error('隔离副本里没有 APIMart 的 safeStorage 密文')
    const answer = await app.evaluate(async ({ app: mainApp, safeStorage }, { cipher, url, method, headers, body }) => {
      const key = safeStorage.decryptString(Buffer.from(cipher, 'base64'))
      const scrub = (text) => String(text).split(key).join('[key]')
      try {
        const { appFetch } = process.mainModule.require(`${mainApp.getAppPath()}/dist-electron/appFetch.js`)
        const signed = { ...headers }
        for (const name of ['authorization', 'x-goog-api-key', 'x-api-key']) {
          if (signed[name] !== undefined) signed[name] = name === 'authorization' ? `Bearer ${key}` : key
        }
        const response = await appFetch(url, { method, headers: signed, body, redirect: 'error', signal: AbortSignal.timeout(90_000) })
        return { status: response.status, type: response.headers.get('content-type') ?? 'application/json', text: scrub(await response.text()) }
      } catch (error) {
        return { error: scrub(error?.message ?? error).slice(0, 200) }
      }
    }, { cipher: credential.apiKey, url: request.url, method: request.method, headers: Object.fromEntries(request.headers), body: await request.text() })
    if (answer.error) throw new Error(answer.error)
    return new Response(answer.text, { status: answer.status, headers: { 'content-type': answer.type } })
  }
}

const paid = await openPaidWalk(SCRIPT, 'chat-thinking-levels', [{ vendorKey: 'apimart', modelKey: args.modelKeys[0] }], {
  startStandIn: async (options) => (await import('./_paidNetwork.mjs')).startRehearsalStandIn({ ...options, answerChat }),
  // 两档两发：演练要两发都走到，不能在第一发就关 App。
  recordAllowedBodies: true, judgesBodyInRehearsal: true, rehearsalShots: 2,
})
const { walk } = paid
let failure
try {
  const { app, win } = await walk.start({ first: true })
  await paid.lockToAuthorizedModels(win)
  const report = await runThinkingLevelsRehearsal({
    tier: 'single', send: sendThroughApp(app, walk.settingsDir),
    modelKeys: args.modelKeys, maxBudgetUsd, maxOutputTokens: args.maxOutputTokens,
  })
  const json = `${JSON.stringify(report, null, 2)}\n`
  fs.writeFileSync(args.outPath ? path.resolve(args.outPath) : path.join(walk.outputDir, 'thinking-levels.json'), json)
  console.log(json)
  if (!report.passed) throw new Error('思考档实测没通过，看上面的报告')
} catch (error) {
  failure = error
  process.exitCode = 1
  console.error(error.stack)
} finally {
  await paid.finish(failure)
}
