// 真实用户操作走查：把一个**本地网关**接进 Nomi（issue #62 / 2026-08-11 群反馈现场复刻）。
//
// 复刻的现场：用户填 http://127.0.0.1:8080/v1（sub2api / 自建网关），测试连接显示「已连上」，
// 但接入结果是「0 / 13 个模型已有可用能力」+ 红字 Invalid URL。根因是 127.0.0.1 被当域名截成
// "0.1" 拼出 http://docs.0.1，new URL 直接抛。修复见 electron/providerAdapter/docsDiscovery.ts。
//
// 本走查不打真实上游、不花额度：自带一个假的 OpenAI 兼容网关跑在 127.0.0.1 随机端口。
// 用法: node tests/ux/local-gateway-onboarding.walk.mjs
// 产出: tests/ux/shots/local-gateway/*.png —— 人眼判断，不只看断言。
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { openModelSettings, openCustomApiWizard } from './_shell.mjs'
import { expect, screenshotSettled } from './_assert.mjs'
import { uiTextWith } from './full-walk/invariants.mjs'
import { relayDeclaration } from './_relayVideoFixture.mjs'
import { relayModelClient } from './_relayVideoWalk.mjs'

const shotsDir = process.env.NOMI_WALK_OUT ? path.resolve(process.env.NOMI_WALK_OUT) : path.join(repoRoot, 'tests/ux/shots/local-gateway')
fs.rmSync(shotsDir, { recursive: true, force: true })
fs.mkdirSync(shotsDir, { recursive: true })
const userData = path.join(repoRoot, '.tmp', 'nomi-local-gateway-userdata')
fs.rmSync(userData, { recursive: true, force: true })
fs.mkdirSync(userData, { recursive: true })

// ── 假网关：模仿 sub2api / new-api 这类自建网关的 OpenAI 兼容口 ──
// 覆盖到「请求格式真的能编好」所需的全部线缆：模型列表、SSE 流式文本、同步出图、
// chat 多模态图生图、视频异步 create + 轮询、以及产物字节本身（验证会去下载产物）。
const MODELS = ['gpt-5.2', 'gpt-5.4-mini', 'gpt-image-2', 'kling-v2-master']
// 1x1 PNG / 极小 mp4 头：产物验证要能真的下载到字节。
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
const MP4_STUB = Buffer.from('AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDE=', 'base64')
const videoTasks = new Map()
let gatewayPosts = 0

const gateway = http.createServer((req, res) => {
  const url = req.url || ''
  if (req.method === 'POST') gatewayPosts += 1
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    let body = {}
    try {
      body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
    } catch {
      body = {}
    }
    const send = (code, payload) => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(payload))
    }

    if (url.startsWith('/asset/')) {
      const isVideo = url.endsWith('.mp4')
      res.writeHead(200, { 'Content-Type': isVideo ? 'video/mp4' : 'image/png' })
      return res.end(isVideo ? MP4_STUB : PNG_1X1)
    }
    if (url.startsWith('/v1/models')) {
      return send(200, { object: 'list', data: MODELS.map((id) => ({ id, object: 'model', owned_by: 'local' })) })
    }
    if (url.startsWith('/v1/chat/completions')) {
      // 图生图：请求里带了参考图 → 回 message.images[0].url（通用中转的图生图口径）。
      const hasImage = JSON.stringify(body.messages || []).includes('image_url')
      if (hasImage && !body.stream) {
        if (body.model === 'gpt-image-2') {
          return send(422, { error: { message: 'deliberate image verification failure' } })
        }
        return send(200, { choices: [{ index: 0, message: { role: 'assistant', images: [{ url: `${assetBase()}/asset/edit.png` }] }, finish_reason: 'stop' }] })
      }
      // 文本验证走 AI SDK，默认要 SSE 流；非流式请求仍回普通 JSON。
      if (body.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
        const id = 'chatcmpl-local'
        const model = body.model || 'gpt-5.2'
        const frame = (delta, finish) => `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
        res.write(frame({ role: 'assistant', content: '' }, null))
        res.write(frame({ content: 'ready' }, null))
        res.write(frame({}, 'stop'))
        res.write('data: [DONE]\n\n')
        return res.end()
      }
      return send(200, { id: 'c1', object: 'chat.completion', created: 1, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: 'ready' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
    }
    if (url.startsWith('/v1/images/generations')) {
      if (body.model === 'gpt-image-2') {
        return send(422, { error: { message: 'deliberate image verification failure' } })
      }
      return send(200, { created: 1, data: [{ url: `${assetBase()}/asset/a.png` }] })
    }
    // 视频轮询：GET /v1/video/generations/<task_id>
    const pollMatch = url.match(/^\/v1\/video\/generations\/([^/?]+)/)
    if (pollMatch) {
      const id = pollMatch[1]
      const seen = (videoTasks.get(id) || 0) + 1
      videoTasks.set(id, seen)
      if (seen < 2) return send(200, { task_id: id, status: 'processing' })
      return send(200, { task_id: id, status: 'succeeded', data: [{ url: `${assetBase()}/asset/v.mp4` }] })
    }
    if (url.startsWith('/v1/video/generations')) {
      const id = `task-${videoTasks.size + 1}`
      videoTasks.set(id, 0)
      return send(200, { task_id: id, status: 'processing' })
    }
    return send(404, { error: { message: `no such endpoint: ${url}` } })
  })
})
function assetBase() {
  return gatewayBase.replace(/\/v1$/, '')
}
await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve))
const gatewayBase = `http://127.0.0.1:${gateway.address().port}/v1`
console.log(`— 假网关就绪: ${gatewayBase} —`)

let n = 0
async function snap(win, name) {
  n += 1
  const tag = `${String(n).padStart(2, '0')}-${name}`
  await screenshotSettled(win, { path: path.join(shotsDir, `${tag}.png`) })
  console.log(`  · shot ${tag}`)
}

// 统一启动器（tests/ux/_launchApp.mjs）：必需 env 由它钉死，手抄样板漏一条就是静默挂死。
const env = { NOMI_TEST_NETWORK_GUARD: '1', NOMI_WALK_ALLOW_ORIGINS: '', NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: gatewayBase }
const { app, win, tempRoot, settingsDir, userDataDir } = await launchNomiApp({
  name: 'local-gateway-onboarding', userDataDir: userData, env,
})
// 清场：跳过 splash / 引导。
await win.evaluate(() => {
  for (const k of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) {
    window.localStorage.setItem(k, 'seen')
  }
})
await win.reload()
await win.waitForTimeout(1500)
for (let i = 0; i < 5; i += 1) {
  const skip = win.locator('button, [role="button"], a', { hasText: /跳过|开始创作|进入|完成/ }).first()
  if (await skip.count()) await skip.click({ timeout: 1000 }).catch(() => {})
  await win.keyboard.press('Escape').catch(() => {})
  await win.waitForTimeout(300)
}
await snap(win, 'app-ready')

async function dumpClickables(label) {
  const texts = await win.evaluate(() => {
    const nodes = document.querySelectorAll('button, [role="button"], a, summary, [role="menuitem"]')
    return [...nodes]
      .filter((el) => el.offsetParent !== null)
      .map((el) => (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .slice(0, 40)
  })
  console.log(`  [可点元素 @${label}] ${JSON.stringify(texts)}`)
}

// 1. 进入模型接入
await openModelSettings(win, { label: '接入模型入口' })
await snap(win, 'model-access-panel')
await dumpClickables('面板打开')

// 2. 选「自定义 API / 中转站」走自建网关（有已接入项时它收在「其他接入方式」里，出口里会先展开）
await openCustomApiWizard(win, { label: 'custom API wizard' })
await snap(win, 'add-model-dialog')
await dumpClickables('对话框')

// 3. 先填完整连接并保存，再从真实按钮拉模型。
await win.getByPlaceholder(/如：TOAPI|Example: TOAPI/).fill('Loopback local gateway')
await win.getByPlaceholder('https://api.openai.com/v1').fill(gatewayBase)
await win.getByPlaceholder('sk-...').fill('sk-local-probe')
await snap(win, 'filled-base-url')
await win.getByRole('button', { name: /保存连接|Save connection/i, exact: true }).click()
await win.locator('[data-model-connection-saved]').waitFor()
await win.getByRole('button', { name: /获取模型|Get Models/i, exact: true }).click()
await win.getByRole('button', { name: 'gpt-image-2', exact: true }).waitFor()
await snap(win, 'pick-models')
const locale = await win.locator('html').getAttribute('lang')
const copy = (key, values) => uiTextWith(locale, key, values)
for (const id of MODELS) await win.getByRole('button', { name: id, exact: true }).click()
await snap(win, 'picked-all')
await win.getByRole('button', { name: copy('onboardingProviders.modelControls.addModels', { count: MODELS.length }), exact: true }).click()

// #1392: a model name cannot establish a gateway's video wire. Verify both states in the same connection.
const videoId = 'kling-v2-master'
const resultPage = win.locator('[data-model-settings-page="verification"]')
const verificationCopy = (key, values) => copy(`onboardingProviders.adapterVerification.${key}`, values)
// The progress summary disappears on partial completion. Check all four rows at the terminal stage.
await expect(resultPage.getByText(verificationCopy('stage.partial'), { exact: true })).toBeVisible()
const modelRow = id => resultPage.locator('div.border-nomi-line').filter({ has: win.getByText(id, { exact: true }) })
for (const id of MODELS.filter(id => id !== videoId)) {
  await expect(modelRow(id).getByText(verificationCopy('modelState.verified'), { exact: true })).toBeVisible()
}
const klingRow = modelRow(videoId)
await expect(klingRow.getByText(verificationCopy('failedBadge'), { exact: true })).toBeVisible()
await expect(klingRow.getByText(verificationCopy('privateTarget'), { exact: true })).toBeVisible()
await expect(klingRow.getByRole('button', { name: verificationCopy('action.manualSetup'), exact: true })).toBeEnabled()
expect(gatewayPosts, '接入只查请求格式，不能调用生成接口').toBe(0)
await snap(win, 'video-needs-protocol')

// ── 断言：屏幕上不许再出现 Invalid URL ──
const bodyText = await win.evaluate(() => document.body.innerText)
fs.writeFileSync(path.join(shotsDir, 'body-text.txt'), bodyText)
const hasInvalidUrl = /Invalid URL/i.test(bodyText)
console.log(`\n— 断言 —`)
console.log(`  屏幕含 "Invalid URL": ${hasInvalidUrl}`)
const docsHostLeak = /docs\.\d/.test(bodyText)
console.log(`  屏幕含 "docs.<数字>" 畸形域名: ${docsHostLeak}`)

await resultPage.getByRole('button', { name: copy('modelSetup.done'), exact: true }).click()
const connection = win.locator('[data-model-settings-page="connection"]')
await expect(connection).toBeVisible()
const vendorKey = await connection.getAttribute('data-model-settings-vendor')
const readGatewayModels = () => win.evaluate(async (key) => {
  const bridge = window.nomiDesktop.modelCatalog
  const vendor = (await bridge.listVendors()).find(item => item.key === key)
  const own = rows => rows.filter(item => item.vendorKey === key)
  return {
    vendor,
    models: await bridge.listModels({ vendorKey: key }),
    imageModels: own(await bridge.listModels({ kind: 'image', enabled: true })),
    videoModels: own(await bridge.listModels({ kind: 'video', enabled: true })),
    mappings: await bridge.listMappings({ vendorKey: key, enabled: true }),
  }
}, vendorKey)

const initial = await readGatewayModels()
expect(initial.vendor?.baseUrlHint).toBe(gatewayBase)
expect(initial.models.filter(model => model.availability?.usable).map(model => model.modelKey).sort())
  .toEqual(MODELS.filter(id => id !== videoId).sort())
expect(initial.models.find(model => model.modelKey === videoId)?.availability).toMatchObject({ usable: false, reason: 'model_unpublished' })
expect(initial.mappings.some(mapping => mapping.modelKey === videoId && mapping.taskKind === 'text_to_video')).toBe(false)

// Use Settings' AI-assisted setup handoff. The fixture acts as the external assistant on its supported MCP transport.
await connection.locator('[data-model-settings-back]').click()
const assisted = win.locator('[data-model-home-assisted-onboarding]')
await assisted.locator('summary').click()
await assisted.locator('[data-assisted-onboarding-copy]').click()
await expect(assisted.locator('[data-assisted-onboarding-next-steps]')).toBeVisible()
const client = await relayModelClient({ settingsDir, userDataDir, tempRoot, env })
try {
  const declaration = relayDeclaration(gatewayBase, { id: videoId, shape: 'legacy-url' })
  declaration.models[0].modes[0].query.response_mapping.video_url = 'data.0.url'
  await client.call('nomi_model_setup', {
    action: 'submit_declaration', vendorKey, declaration: JSON.stringify(declaration),
  })
} finally {
  await client.close()
}
await win.reload()
await openModelSettings(win)
await win.locator(`[data-model-home-connection="${vendorKey}"]`).click()
await connection.getByText(videoId, { exact: true }).last().click()
await expect(win.locator(`[data-model-settings-model="${videoId}"] [data-model-status="ready"]`)).toBeVisible()
await snap(win, 'declared-video-ready')
const catalog = await readGatewayModels()
expect(gatewayPosts, '声明视频协议不能发起生成').toBe(0)
fs.writeFileSync(path.join(shotsDir, 'catalog.json'), JSON.stringify(catalog, null, 2))

const failedImage = catalog.models.find((model) => model.modelKey === 'gpt-image-2')
const laterVideo = catalog.models.find((model) => model.modelKey === 'kling-v2-master')
const checks = {
  allFourModelsCommitted: MODELS.every((id) => catalog.models.some((model) => model.modelKey === id)),
  failedImageEnabled: failedImage?.enabled === true,
  imageVerificationMetadataWithheld: failedImage?.meta?.adapter?.state === undefined,
  failedImageVisibleByKind: catalog.imageModels.some((model) => model.modelKey === 'gpt-image-2'),
  laterVideoReady: laterVideo?.availability?.usable === true,
  laterVideoVisibleByKind: catalog.videoModels.some((model) => model.modelKey === 'kling-v2-master'),
  laterVideoHasMapping: catalog.mappings.some((mapping) =>
    mapping.modelKey === videoId && mapping.taskKind === 'text_to_video'
      && mapping.create?.path === '/v1/video/generations' && mapping.query?.path === '/v1/video/generations/{{providerMeta.task_id}}'),
}
for (const [name, passed] of Object.entries(checks)) console.log(`  ${passed ? '✓' : '✗'} ${name}`)

await app.close()
await new Promise((resolve) => gateway.close(resolve))

if (hasInvalidUrl || docsHostLeak || Object.values(checks).some((passed) => !passed)) {
  console.error('\nWALK FAIL: 本地网关接入或失败后继续编请求格式回归')
  process.exit(1)
}
console.log('\nWALK DONE：三种格式自动就绪，Kling 声明协议后可用。')
