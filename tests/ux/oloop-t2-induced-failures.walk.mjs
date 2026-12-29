// O-loop §6 T2 真 App 诱发失败走查：覆盖 6 类（account / network / vendor / content / user / ours），
// 加两条不计入 6 类的：服务商 400 却没点名参数（rejected，如实说被拒、原话进正文）、服务商 503（vendor-5xx），
// 以及真实用户点取消（user-cancel）。中英双轨（zh-CN 浅色 / en 深色），零额度（全部本机回环）。
//
// 每类失败断言三处一致 + 隐私零泄漏 + 反例可区分：
//   ① 界面错误卡（NodeErrorReport）：显示对应类的本地化人话原因与建议，不露出原始协议串、堆栈、裸英文码，技术详情默认收起；
//   ② 出站遥测（POST /v1/events 原始字节）：generation.completed 与 task.settled 带同一个 { class, code } 与 systemProps.automated=true；
//   ③ 一键反馈（点「反馈问题」→「发送」→ POST /v1/feedback 原始字节）：context.errorCode 与 context.problem 带同一个 { class, code }。
//
// content 样本来源：仓库已有 2026-07-31 真机录制样本（火山方舟 Seedance 2.0 400 拒绝体，
// 见 src/workbench/generationCanvas/runner/classifyGenerationError.test.ts:190 与
// electron/shared/generationFailureDetect.ts:314）。
// ours 触发方式：沿用既有测试夹具（tests/ux/agent-runtime-fixture.mjs undecodableJpegBytes / pb07 ②），
// 本机解码校验抛出 NOMI_ERR::output-unreadable（零产品代码后门）。
//
// 用法：先 pnpm run build，再 node tests/ux/oloop-t2-induced-failures.walk.mjs
//       默认使用独立临时证据目录。也可用 --out 或 EVIDENCE_DIR 指定仓外空目录。
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { encryptFixtureKey, launchNomiApp } from './_launchApp.mjs'
import { buildWorld } from './_world.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import {
  clickOrFail,
  DEFAULT_TIMEOUT_MS,
  expect,
  expectAbsent,
  expectHidden,
  expectVisible,
  proveProbe,
  scopedText,
  screenshotSettled,
} from './_assert.mjs'
import { panCanvasUntilInside } from './_canvasHit.mjs'
import {
  AGENT_PANEL,
  closeSettings,
  collapseAgentPanel,
  ensureAgentPanelOpen,
  newProjectEntry,
  openSettings,
  switchWorkspace,
} from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { COMPOSER_INPUT, COMPOSER_SEND, COMPOSER_STOP } from './agent-runtime-walk-support.mjs'
import { clickNodeGenerate, zoomOutUntilVisible } from './full-walk/actions.mjs'
import { classifyEgress, startEgressWatch } from './full-walk/egress.mjs'
import { uiText } from './full-walk/invariants.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const evidenceDir = walkEvidenceDir({ configured: process.env.EVIDENCE_DIR, checkouts: [repoRoot] })
if (fs.readdirSync(evidenceDir).length) throw new Error('请选择空的走查证据目录，不覆盖原有材料')

const INTAKE_TOKEN = 'oloop-t2-walk-token'
const WRONG_API_KEY = 'sk-wrong-key-t2-fixture-9QhT2mVx7Zb4Lp0'
const SECRET_PROMPT_ZH = '独特提示词-蓝鲸穿过霓虹雨夜-绝不能出门'
const SECRET_PROMPT_EN = 'secret-prompt-blue-whale-neon-rain-never-outbound'
const LIVE_VENDOR = 'loopback-t2-live'
const DEAD_VENDOR = 'loopback-t2-dead'
const LIVE_IMAGE_MODEL = 't2-live-image'
const DEAD_IMAGE_MODEL = 't2-dead-image'
const LIVE_TEXT_MODEL = 't2-live-text'
const LIVE_NODE_ID = 't2-live-node'
const DEAD_NODE_ID = 't2-dead-node'
const VENDOR_5XX_NODE_ID = 't2-vendor-5xx-node'

// 仓库内已录制的 2026-07-31 真机内容安全审核拒绝体（火山方舟 Seedance 2.0 HTTP 400）
const RECORDED_CONTENT_MODERATION_BODY = Object.freeze({
  error: {
    code: 'InputImageSensitiveContentDetected.PrivacyInformation',
    message:
      "The request failed because the input image 'content[1]' may contain real person. Request id: 0217854745934891b8c9f69a83502ac57f9e97e4a3cfb74b86bb8",
    param: 'content[1]',
    type: 'BadRequest',
  },
})

/** OpenAI 形状的参数错：码点名了参数（invalid_value）。 */
const USER_PARAM_MESSAGE = "Invalid value for 'size': 4096x4096 is not supported by this model."

/**
 * 秘塔 2026-12-15 付费样片里真实回的 400（request_id 换成占位）：只说请求被拒、为什么，没有任何点名参数的码。
 * 真原因是我们发的 Idempotency-Key 超长，旧卡片却叫创作者去查比例 / 尺寸。
 */
const RECORDED_REJECTION_BODY = Object.freeze({
  type: 'error',
  error: { type: 'bad_request_error', message: 'Idempotency-Key 不能超过 128 个字符 (2013)', http_code: '400' },
  request_id: '00000000-0000-4000-8000-000000000000',
})

// 与 tests/ux/agent-runtime-fixture.mjs:18 一致：JPEG 魔数后接不可解码字节 → 本机解码抛出 output-unreadable（class=ours）
function undecodableJpegDataUrl() {
  const bytes = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.from(Array.from({ length: 5000 }, (_, index) => (index * 131 + 7) & 255)),
  ])
  return `data:image/jpeg;base64,${bytes.toString('base64')}`
}

const CORRUPT_IMAGE_DATA_URL = undecodableJpegDataUrl()

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

async function startIntakeServer() {
  const rawEvents = []
  const rawFeedback = []
  let feedbackSeq = 0
  const dictionaries = { requests: 0, unexpected: 0 }
  const server = http.createServer((req, res) => {
    // 词典不参与遥测。只认不带授权和正文的单文件请求，不给假成功、不转发。
    if (req.url?.startsWith('/t2-hunspell/')) {
      const expected = req.method === 'GET' && /^\/t2-hunspell\/[a-z0-9_-]+\.bdic$/i.test(req.url)
        && !req.headers.authorization && !req.headers.cookie && !req.headers['transfer-encoding']
        && Number(req.headers['content-length'] ?? 0) === 0
      if (expected) dictionaries.requests += 1
      else dictionaries.unexpected += 1
      res.writeHead(404, { 'cache-control': 'no-store' }).end()
      return
    }
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      if (req.headers.authorization === `Bearer ${INTAKE_TOKEN}`) {
        if (req.url === '/v1/events') rawEvents.push(body)
        else if (req.url === '/v1/feedback') rawFeedback.push(body)
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/v1/feedback') {
        feedbackSeq += 1
        res.end(JSON.stringify({ ok: true, ref: 'oloop-t2', id: `NF-1210-${String(feedbackSeq).padStart(4, '0')}` }))
        return
      }
      res.end(JSON.stringify({ ok: true, ref: 'oloop-t2', accepted: 1 }))
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    port: server.address().port,
    dictionaries,
    rawEvents,
    rawFeedback,
    parsedEvents: () => rawEvents.flatMap((body) => JSON.parse(body).events ?? []),
    parsedFeedback: () => rawFeedback.map((body) => JSON.parse(body)),
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

async function startLoopbackProvider() {
  const state = {
    mode: 'account',
    imageRequests: 0,
    chatRequests: 0,
    lastAuthHeader: '',
    heldResponses: [],
  }
  const jsonReply = (res, status, payload) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(payload))
  }
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      if (req.method === 'GET' && (req.url === '/models' || req.url === '/v1/models')) {
        jsonReply(res, 200, {
          object: 'list',
          data: [
            { id: LIVE_IMAGE_MODEL, object: 'model' },
            { id: LIVE_TEXT_MODEL, object: 'model' },
          ],
        })
        return
      }
      if (req.method === 'POST' && req.url === '/v1/images/generations') {
        state.imageRequests += 1
        state.lastAuthHeader = String(req.headers.authorization ?? '')
        if (state.mode === 'account') {
          jsonReply(res, 401, {
            error: {
              message: 'Incorrect API key provided',
              type: 'invalid_request_error',
              code: 'invalid_api_key',
            },
          })
          return
        }
        if (state.mode === 'vendor') {
          jsonReply(res, 429, {
            error: {
              message: 'Rate limit reached for image generation',
              type: 'rate_limit_error',
              code: 'rate_limit_exceeded',
            },
          })
          return
        }
        if (state.mode === 'vendor-5xx') {
          jsonReply(res, 503, {
            error: {
              message: 'Upstream cluster overloaded',
              type: 'server_error',
              code: 'service_unavailable',
            },
          })
          return
        }
        if (state.mode === 'content') {
          jsonReply(res, 400, RECORDED_CONTENT_MODERATION_BODY)
          return
        }
        if (state.mode === 'user') {
          jsonReply(res, 400, {
            error: {
              message: USER_PARAM_MESSAGE,
              type: 'invalid_request_error',
              param: 'size',
              // 码点名了参数，才算「参数不被接受」的证据（见 errorTaxonomy 的 inputReason）。
              code: 'invalid_value',
            },
          })
          return
        }
        if (state.mode === 'rejected') {
          jsonReply(res, 400, RECORDED_REJECTION_BODY)
          return
        }
        if (state.mode === 'ours') {
          jsonReply(res, 200, { data: [{ url: CORRUPT_IMAGE_DATA_URL }] })
          return
        }
        jsonReply(res, 500, { error: { message: `unexpected fixture mode: ${state.mode}` } })
        return
      }
      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        state.chatRequests += 1
        // 挂住流式回复，等待用户真点「停止生成」触发真实取消。
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        })
        const chunk = {
          id: `chatcmpl-t2-${state.chatRequests}`,
          object: 'chat.completion.chunk',
          created: 1,
          model: LIVE_TEXT_MODEL,
          choices: [{ index: 0, delta: { role: 'assistant', content: 'Working...' }, finish_reason: null }],
        }
        res.write(`data: ${JSON.stringify(chunk)}\n\n`)
        state.heldResponses.push(res)
        return
      }
      jsonReply(res, 404, { error: { message: `unexpected path ${req.method} ${req.url}` } })
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    port: server.address().port,
    state,
    close: () => {
      for (const held of state.heldResponses) {
        if (!held.destroyed) held.destroy()
      }
      server.closeAllConnections()
      server.close()
    },
  }
}

const SCENARIOS = Object.freeze([
  {
    id: 'account',
    nodeId: LIVE_NODE_ID,
    expectedClass: 'account',
    expectedCode: 'generation.auth',
    copyKey: 'auth',
    forbiddenCardTokens: ['invalid_api_key', 'invalid_request_error', 'Incorrect API key', 'HTTP 401', 'generation.auth', WRONG_API_KEY],
  },
  {
    id: 'network',
    nodeId: DEAD_NODE_ID,
    expectedClass: 'network',
    expectedCode: 'generation.network',
    copyKey: 'network',
    forbiddenCardTokens: ['ECONNREFUSED', 'fetch failed', '127.0.0.1', 'generation.network'],
  },
  {
    id: 'vendor',
    nodeId: LIVE_NODE_ID,
    expectedClass: 'vendor',
    expectedCode: 'generation.quota',
    expectedRole: 'alert',
    copyKey: 'quota',
    inSixClasses: true,
    forbiddenCardTokens: ['HTTP 429', 'rate_limit_error', 'rate_limit_exceeded', 'Rate limit reached', 'generation.quota'],
  },
  {
    id: 'content',
    nodeId: LIVE_NODE_ID,
    expectedClass: 'content',
    expectedCode: 'generation.input-image-blocked',
    expectedRole: 'alert',
    copyKey: 'inputImageBlocked',
    inSixClasses: true,
    forbiddenCardTokens: ['InputImageSensitiveContentDetected', 'PrivacyInformation', 'BadRequest', '0217854745934891', 'generation.input-image-blocked'],
  },
  {
    id: 'user',
    nodeId: LIVE_NODE_ID,
    expectedClass: 'user',
    expectedCode: 'generation.input',
    expectedRole: 'alert',
    copyKey: 'input',
    inSixClasses: true,
    // 服务商的原话（含 4096x4096）这一类要摆在卡片正文里，所以不在禁词里；遥测 / 反馈里照旧不许出现。
    providerQuote: USER_PARAM_MESSAGE,
    forbiddenCardTokens: ['invalid_request_error', 'HTTP 400', 'generation.input'],
  },
  {
    // 服务商回了 400 却没点名参数（真实回包：秘塔 2026-12-15 付费样片）：卡片如实说被拒，不猜比例 / 尺寸。
    id: 'rejected',
    nodeId: LIVE_NODE_ID,
    expectedClass: 'unknown',
    expectedCode: 'generation.request-rejected',
    expectedRole: 'alert',
    copyKey: 'requestRejected',
    inSixClasses: false,
    providerQuote: RECORDED_REJECTION_BODY.error.message,
    // 原话就摆在卡片正文：说明用紧挨原话的那句（不摆原话的界面用 hint，指向技术详情）。
    hintPart: 'hintBesideQuote',
    forbiddenCardTokens: ['bad_request_error', 'HTTP 400', 'request_id', 'generation.request-rejected', '比例', '尺寸', /\bratio\b/i, /\bsize\b/i],
  },
  {
    id: 'ours',
    nodeId: LIVE_NODE_ID,
    expectedClass: 'ours',
    expectedCode: 'nomi.output-unreadable',
    expectedRole: 'alert',
    copyKey: 'outputUnreadable',
    inSixClasses: true,
    forbiddenCardTokens: ['NOMI_ERR', 'decode_failed', 'Generated media validation failed', 'nomi.output-unreadable'],
  },
  {
    id: 'vendor-5xx',
    nodeId: VENDOR_5XX_NODE_ID,
    expectedClass: 'unknown',
    expectedCode: 'nomi.submission-unknown',
    expectedRole: 'status',
    copyKey: 'submissionUnknown',
    inSixClasses: false,
    forbiddenCardTokens: ['HTTP 503', 'server_error', 'service_unavailable', 'Upstream cluster overloaded', 'nomi.submission-unknown', 'generation.server'],
  },
])

function assertNoRawProtocolOrStack(text, label) {
  expect(text, `${label} 不得出现原始 JSON / vendor-error / NOMI_ERR`).not.toMatch(/\[vendor-error:|NOMI_ERR::|\{"error":/i)
  expect(text, `${label} 不得出现堆栈帧`).not.toMatch(/\bat\s+[^\s(]+\s*\([^)]+:\d+:\d+\)|TypeError:|Error invoking remote method/i)
  expect(text, `${label} 不得出现裸点分机器码`).not.toMatch(/\b(?:generation|nomi|lane|mcp|export|update)\.[a-z][a-z0-9_-]*\b/)
}

async function enableTelemetryViaSettings(win, locale) {
  await openSettings(win, { tab: 'general', label: `${locale} 打开设置通用` })
  const section = win.locator('[data-settings-section="telemetry"]').first()
  await expectVisible(section, `${locale} 隐私与诊断节可见`)
  await section.scrollIntoViewIfNeeded()
  const basicTrack = section.locator('[data-telemetry-slot="basic"] .mantine-Switch-track').first()
  const basicSwitch = section.getByRole('switch', { name: uiText(locale, 'settings.general.telemetry.basicLabel'), exact: true })
  const initial = await win.evaluate(() => window.nomiDesktop.settings.telemetry.get())
  if (!initial.enabled) {
    await clickOrFail(basicTrack, `${locale} 开启基础使用数据开关`)
  } else if (!initial.disclosedAt) {
    // 大陆默认已开但尚未告知：通过真实设置开关关再开，同时触发 markDisclosed 打开出站闸门。
    await clickOrFail(basicTrack, `${locale} 先关一次基础使用数据开关`)
    await expect(basicSwitch).not.toBeChecked({ timeout: DEFAULT_TIMEOUT_MS })
    await clickOrFail(basicTrack, `${locale} 再开启基础使用数据开关以完成告知`)
  }
  await expect(basicSwitch).toBeChecked({ timeout: DEFAULT_TIMEOUT_MS })
  await expect(section).toHaveAttribute('data-telemetry-state', 'configured', { timeout: DEFAULT_TIMEOUT_MS })
  await expect
    .poll(async () => {
      const state = await win.evaluate(() => window.nomiDesktop.settings.telemetry.get())
      return Boolean(state.enabled && state.disclosedAt)
    }, { message: `${locale} 遥测应已开启且 disclosedAt 已落盘`, timeout: DEFAULT_TIMEOUT_MS })
    .toBe(true)
  await closeSettings(win, `${locale} 关闭设置弹窗`)
}

async function openFeedbackFromErrorCard(win, card, locale, scenarioId) {
  const feedbackLabel = uiText(locale, 'generationCommon.error.feedback')
  const moreLabel = uiText(locale, 'generationCommon.error.moreActions')
  const inlineBtn = card.getByRole('button', { name: feedbackLabel, exact: true }).first()
  const moreBtn = card.getByRole('button', { name: moreLabel, exact: true }).first()
  await expect(inlineBtn.or(moreBtn).first(), `${locale}/${scenarioId} 错误卡应有反馈按钮或溢出菜单`).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  if ((await inlineBtn.count()) > 0 && (await inlineBtn.evaluate((el) => el.getBoundingClientRect().width > 0).catch(() => false))) {
    await clickOrFail(inlineBtn, `${locale}/${scenarioId} 点错误卡「反馈问题」`)
  } else {
    await clickOrFail(moreBtn, `${locale}/${scenarioId} 展开错误卡「更多操作」`)
    await clickOrFail(win.getByRole('menuitem', { name: feedbackLabel, exact: true }).first(), `${locale}/${scenarioId} 点溢出菜单「反馈问题」`)
  }
}

async function runLocalePass(locale, scheme) {
  const tag = locale === 'en' ? 'en' : 'zh'
  const secretPrompt = locale === 'en' ? SECRET_PROMPT_EN : SECRET_PROMPT_ZH
  const deadPort = await freePort()
  const intake = await startIntakeServer()
  const provider = await startLoopbackProvider()
  const tempRoot = makeTempDir(`nomi-oloop-t2-${tag}-`)
  const userDataDir = path.join(tempRoot, 'user-data')
  const logsDir = path.join(tempRoot, 'logs')
  fs.mkdirSync(userDataDir, { recursive: true })
  fs.mkdirSync(logsDir, { recursive: true })

  const now = new Date().toISOString()
  const encryptedWrongKey = encryptFixtureKey({
    rootDir: repoRoot,
    userDataDir,
    appName: 'nomi',
    plaintext: WRONG_API_KEY,
  })
  const world = buildWorld({
    rootDir: tempRoot,
    builtinSeeds: false,
    projects: [],
    catalog: {
      vendors: [
        {
          key: LIVE_VENDOR,
          name: 'Loopback T2 Provider',
          enabled: true,
          authType: 'bearer',
          authHeader: null,
          authQueryParam: null,
          providerKind: 'openai-compatible',
          baseUrlHint: provider.url,
        },
        {
          key: DEAD_VENDOR,
          name: 'Loopback T2 Unreachable',
          enabled: true,
          authType: 'none',
          authHeader: null,
          authQueryParam: null,
          providerKind: 'openai-compatible',
          baseUrlHint: `http://127.0.0.1:${deadPort}`,
        },
      ],
      models: [
        {
          vendorKey: LIVE_VENDOR,
          modelKey: LIVE_IMAGE_MODEL,
          labelZh: 'T2 Live Image',
          kind: 'image',
          enabled: true,
          published: true,
          meta: { archetypeId: 'agnes-image' },
        },
        {
          vendorKey: DEAD_VENDOR,
          modelKey: DEAD_IMAGE_MODEL,
          labelZh: 'T2 Dead Image',
          kind: 'image',
          enabled: true,
          published: true,
          meta: { archetypeId: 'agnes-image' },
        },
        {
          vendorKey: LIVE_VENDOR,
          modelKey: LIVE_TEXT_MODEL,
          labelZh: 'T2 Live Text',
          kind: 'text',
          enabled: true,
          published: true,
        },
      ],
      mappings: [
        {
          id: `${LIVE_IMAGE_MODEL}-text_to_image`,
          vendorKey: LIVE_VENDOR,
          modelKey: LIVE_IMAGE_MODEL,
          taskKind: 'text_to_image',
          name: 'T2 Live Image',
          enabled: true,
          create: {
            method: 'POST',
            path: '/v1/images/generations',
            headers: { Authorization: 'Bearer {{user_api_key}}', 'Content-Type': 'application/json' },
            body: { model: '{{model.modelKey}}', prompt: '{{request.prompt}}', size: '{{request.params.size}}' },
            response_mapping: { image_url: 'data.0.url' },
            defaultParams: { size: '1024x1024' },
          },
        },
        {
          id: `${DEAD_IMAGE_MODEL}-text_to_image`,
          vendorKey: DEAD_VENDOR,
          modelKey: DEAD_IMAGE_MODEL,
          taskKind: 'text_to_image',
          name: 'T2 Dead Image',
          enabled: true,
          create: {
            method: 'POST',
            path: '/v1/images/generations',
            headers: { 'Content-Type': 'application/json' },
            body: { model: '{{model.modelKey}}', prompt: '{{request.prompt}}', size: '{{request.params.size}}' },
            response_mapping: { image_url: 'data.0.url' },
            defaultParams: { size: '1024x1024' },
          },
        },
      ],
    },
    encryptedApiKeys: {
      [LIVE_VENDOR]: {
        vendorKey: LIVE_VENDOR,
        apiKey: encryptedWrongKey,
        enc: 'safeStorage',
        enabled: true,
        createdAt: now,
        updatedAt: now,
      },
    },
  })

  let instance
  let egress
  let cancelShot = null
  const results = []
  const passFailures = []
  try {
    egress = await startEgressWatch({ logFile: path.join(evidenceDir, `${tag}-network.jsonl`) })
    instance = await launchNomiApp({
      name: `oloop-t2-${tag}`,
      world,
      syntheticCredentialStorage: true,
      mainRequire: [...egress.mainRequire, path.join(repoRoot, 'tests/ux/_oloopT2Offline.cjs')],
      hostConfigDir: path.join(tempRoot, 'host-config'),
      viewportSize: { width: 1440, height: 960 },
      env: {
        ...egress.env,
        NOMI_WALK_ALLOW_ORIGINS: '',
        NOMI_WALK_URL_REDIRECTS: '',
        NOMI_TEST_NETWORK_FIXTURE_ORIGINS: '',
        NOMI_TEST_NETWORK_REDIRECTS: '',
        NOMI_INTAKE_ENDPOINT: intake.url,
        NOMI_INTAKE_TOKEN: INTAKE_TOKEN,
        NOMI_DISABLE_AUTO_UPDATE: '1',
      },
      initialLocalStorage: {
        __nomiE2E: '1',
        'nomi:locale:v1': locale,
        'nomi-color-scheme': scheme,
        'nomi:splash:v1': 'seen',
        'nomi:journey-tour:v1': 'seen',
        'nomi:canvas-gesture-hint:v1': 'seen',
      },
    })
    // 本组没有任何获准的外站。先确认主进程与 Chromium 的网络闸全部生效。
    if (!classifyEgress(egress.read(), new Map()).guardReady) throw new Error('出网闸未就绪，停止走查')
    const { app, win: library } = instance
    await app.evaluate(({ app: electronApp }, dir) => electronApp.setAppLogsPath(dir), logsDir)
    await library.waitForFunction(() => Boolean(window.nomiDesktop?.settings?.telemetry), undefined, { timeout: DEFAULT_TIMEOUT_MS })

    // 1. 经设置页真实开关开启遥测并完成告知
    await enableTelemetryViaSettings(library, locale)

    // 2. 创建空白工程并进入生成画布
    await clickOrFail(newProjectEntry(library), `${tag} 创建空白工程`, { noWaitAfter: true })
    const projectWindow = () => app.windows().find((page) => /[?&]projectId=/.test(page.url()))
    await expect.poll(() => Boolean(projectWindow()), { timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
    const win = projectWindow()
    await switchWorkspace(win, 'generation')
    await win.waitForFunction(() => Boolean(window.__nomiCanvasStore), undefined, { timeout: DEFAULT_TIMEOUT_MS })
    await collapseAgentPanel(win, `${tag} 收起 Agent 面板以便画布完整可见`).catch(() => {})

    // 3. 在画布上建三张图片节点：一张走本机回环假服务，一张走连不上的端口，一张专测 5xx 结果未知（锁节点对账）
    const nodeIds = await win.evaluate(
      ({ liveVendor, deadVendor, liveModel, deadModel, prompt }) => {
        const store = window.__nomiCanvasStore.getState()
        const liveNode = store.addNode({ kind: 'image', title: 'Shot Live', position: { x: 120, y: 120 } })
        store.updateNode(liveNode.id, {
          prompt,
          meta: { modelKey: liveModel, modelVendor: liveVendor, vendor: liveVendor, imageModel: liveModel, imageModelVendor: liveVendor },
        })
        const deadNode = store.addNode({ kind: 'image', title: 'Shot Dead', position: { x: 560, y: 120 } })
        store.updateNode(deadNode.id, {
          prompt,
          meta: { modelKey: deadModel, modelVendor: deadVendor, vendor: deadVendor, imageModel: deadModel, imageModelVendor: deadVendor },
        })
        const vendor5xxNode = store.addNode({ kind: 'image', title: 'Shot 5xx', position: { x: 1000, y: 120 } })
        store.updateNode(vendor5xxNode.id, {
          prompt,
          meta: { modelKey: liveModel, modelVendor: liveVendor, vendor: liveVendor, imageModel: liveModel, imageModelVendor: liveVendor },
        })
        store.selectNode(liveNode.id)
        return { live: liveNode.id, dead: deadNode.id, vendor5xx: vendor5xxNode.id }
      },
      {
        liveVendor: LIVE_VENDOR,
        deadVendor: DEAD_VENDOR,
        liveModel: LIVE_IMAGE_MODEL,
        deadModel: DEAD_IMAGE_MODEL,
        prompt: secretPrompt,
      },
    )

    const seenClasses = new Set()
    const seenCodes = new Set()
    const seenReasons = new Set()

    // 4. 逐个诱发 6 类失败并做三处对账（错误卡 / 出站遥测 / 一键反馈报告）
    for (let index = 0; index < SCENARIOS.length; index += 1) {
      const scenario = SCENARIOS[index]
      const targetNodeId = scenario.nodeId === LIVE_NODE_ID
        ? nodeIds.live
        : scenario.nodeId === DEAD_NODE_ID
          ? nodeIds.dead
          : nodeIds.vendor5xx
      provider.state.mode = scenario.id

      const prevGenCount = intake.parsedEvents().filter((e) => e.eventName === 'generation.completed' && e.props?.result === 'failure').length
      const prevSettledCount = intake.parsedEvents().filter((e) => e.eventName === 'task.settled' && e.props?.task === 'image.generate' && e.props?.result === 'failure').length
      const prevFeedbackCount = intake.rawFeedback.length

      try {
        const card = win.locator(`[data-node-id="${targetNodeId}"]`).first()
        await expectVisible(card, `${tag}/${scenario.id} 节点卡可见`)

        // 若节点上一次处于 error 态，先收起旧错误遮罩，再点生成钮触发这一次失败
        const dismissBtn = card.getByRole('button', { name: uiText(locale, 'generationCommon.error.dismiss'), exact: true }).first()
        if ((await dismissBtn.count()) > 0 && (await dismissBtn.evaluate((el) => el.getBoundingClientRect().width > 0).catch(() => false))) {
          await clickOrFail(dismissBtn, `${tag}/${scenario.id} 收起上一次错误卡`)
        }

        await clickNodeGenerate(win, targetNodeId)

        // 仅定位本卡的失败恢复入口。普通进度也有 status，不能拿来判定失败卡的角色。
        const errorSurface = card.locator('[data-model-access-entry="failure-recovery"]')
        await expectVisible(errorSurface, `${tag}/${scenario.id} 错误卡应当出现`, stationTimeout({ operations: 2 }))

        const expectedReason = uiText(locale, `generationCommon.observability.error.${scenario.copyKey}.reason`)
        const expectedHint = uiText(locale, `generationCommon.observability.error.${scenario.copyKey}.${scenario.hintPart ?? 'hint'}`)

        // 截图：把整张卡拉进视口后拍安定图（无论是否命中产品 bug，都先留真图证据）
        await zoomOutUntilVisible(win, card)
        await panCanvasUntilInside(win, card, { margin: { top: 100 } })
        const shotFile = path.join(evidenceDir, `${tag}-${scheme}-${String(index + 1).padStart(2, '0')}-${scenario.id}.png`)
        await screenshotSettled(win, { path: shotFile })

        const statusBar = card.locator('[data-generation-status]').first()
        const { surfaceRole, surfaceAria } = await errorSurface.evaluate((el) => ({
          surfaceRole: el.getAttribute('role'),
          surfaceAria: el.getAttribute('aria-label') ?? '',
        }))
        const visibleErrorText = `${await scopedText(statusBar).catch(() => '')} ${await scopedText(errorSurface)}`.trim()

        // ② 出站遥测：等待 POST /v1/events 收到本次 generation.completed 与 task.settled
        await expect
          .poll(
            () => intake.parsedEvents().filter((e) => e.eventName === 'generation.completed' && e.props?.result === 'failure').length,
            { message: `${tag}/${scenario.id} 未抓到出站 generation.completed 失败事件`, timeout: stationTimeout({ operations: 2 }) },
          )
          .toBeGreaterThan(prevGenCount)
        await expect
          .poll(
            () => intake.parsedEvents().filter((e) => e.eventName === 'task.settled' && e.props?.task === 'image.generate' && e.props?.result === 'failure').length,
            { message: `${tag}/${scenario.id} 未抓到出站 task.settled 失败事件`, timeout: stationTimeout({ operations: 2 }) },
          )
          .toBeGreaterThan(prevSettledCount)

        const genEvent = intake.parsedEvents().filter((e) => e.eventName === 'generation.completed' && e.props?.result === 'failure').at(-1)
        const settledEvent = intake.parsedEvents().filter((e) => e.eventName === 'task.settled' && e.props?.task === 'image.generate' && e.props?.result === 'failure').at(-1)

        // ③ 一键反馈：点「反馈问题」→「发送」→ 校验 POST /v1/feedback 里的 code 与 problem
        await openFeedbackFromErrorCard(win, errorSurface, locale, scenario.id)
        const feedbackCard = win.locator('[data-feedback-card]').first()
        await expectVisible(feedbackCard, `${tag}/${scenario.id} 反馈卡应当打开`)
        const feedbackSummaryText = await scopedText(feedbackCard.locator('[data-feedback-summary]').first())
        await clickOrFail(win.locator('[data-feedback-send]').first(), `${tag}/${scenario.id} 点击「发送」反馈`)
        await expectVisible(win.locator('[data-feedback-receipt]').first(), `${tag}/${scenario.id} 反馈回执编号应当出现`)

        await expect
          .poll(() => intake.rawFeedback.length, { message: `${tag}/${scenario.id} 未抓到出站 /v1/feedback`, timeout: DEFAULT_TIMEOUT_MS })
          .toBeGreaterThan(prevFeedbackCount)
        const feedbackPayload = intake.parsedFeedback().at(-1)

        // 等反馈弹窗收起
        await win.keyboard.press('Escape').catch(() => {})
        await expectHidden(feedbackCard, `${tag}/${scenario.id} 反馈卡应收起`)

        const record = {
          locale,
          scheme,
          scenario: scenario.id,
          expectedClass: scenario.expectedClass,
          expectedCode: scenario.expectedCode,
          uiRole: surfaceRole,
          uiAria: surfaceAria,
          uiExpectedReason: expectedReason,
          uiFeedbackSummary: feedbackSummaryText,
          telemetryGen: { class: genEvent.props.class, code: genEvent.props.code, automated: genEvent.systemProps.automated, appPatch: genEvent.systemProps.appPatch },
          telemetrySettled: { class: settledEvent.props.class, code: settledEvent.props.code, automated: settledEvent.systemProps.automated, appPatch: settledEvent.systemProps.appPatch },
          feedback: { errorCode: feedbackPayload.context.errorCode, problem: feedbackPayload.context.problem },
          screenshot: path.relative(repoRoot, shotFile),
        }
        results.push(record)

        // 严格断言四处一致（UI 错误卡 + 主进程 task.settled + 渲染层 generation.completed + 一键反馈）+ 人话无泄露
        const expectedRole = scenario.expectedRole ?? 'alert'
        expect(surfaceRole, `${tag}/${scenario.id} 错误卡应为 role="${expectedRole}"（实际 ${surfaceRole}，aria="${surfaceAria}"）`).toBe(expectedRole)
        await expect(card, `${tag}/${scenario.id} 节点错误态应显示人话原因 ${expectedReason}`).toContainText(expectedReason, { timeout: DEFAULT_TIMEOUT_MS })
        expect(surfaceAria, `${tag}/${scenario.id} 错误卡 aria-label 应包含原因 ${expectedReason}`).toContain(expectedReason)
        if (expectedHint) {
          await expect(errorSurface, `${tag}/${scenario.id} 错误卡建议应为 ${expectedHint}`).toContainText(expectedHint, { timeout: DEFAULT_TIMEOUT_MS })
        }
        const techToggle = errorSurface.locator('button[aria-expanded]').first()
        if ((await techToggle.count()) > 0) {
          await expect(techToggle, `${tag}/${scenario.id} 技术详情默认收起`).toHaveAttribute('aria-expanded', 'false')
        }

        // 服务商原话：只有它说了、我们又说不出更准原因的两类摆在正文（标明「服务商原话」）；别的类一律不在正文露原话。
        const quote = errorSurface.locator('[data-provider-quote]')
        let quoteText = ''
        if (scenario.providerQuote) {
          await expectVisible(quote.first(), `${tag}/${scenario.id} 卡片正文应摆出服务商原话`)
          quoteText = await scopedText(quote.first())
          expect(quoteText, `${tag}/${scenario.id} 原话应标明是服务商说的`).toContain(uiText(locale, 'generationCommon.error.providerMessage').trim())
          expect(quoteText, `${tag}/${scenario.id} 原话应是服务商的原句`).toContain(scenario.providerQuote)
        } else {
          await expectAbsent(quote, {
            provenBy: await proveProbe(errorSurface, `${tag}/${scenario.id} 错误卡已挂载`),
            message: `${tag}/${scenario.id} 这一类不在卡片正文摆原话`,
          })
        }
        assertNoRawProtocolOrStack(visibleErrorText, `${tag}/${scenario.id} 错误卡`)
        for (const forbidden of [...scenario.forbiddenCardTokens, String(deadPort), String(provider.port), secretPrompt]) {
          // 英文单词按词边界查（'ratio' 是 'generation' 的子串，按子串查会误红）。
          if (forbidden instanceof RegExp) expect(visibleErrorText, `${tag}/${scenario.id} 错误卡不得露出 ${forbidden}`).not.toMatch(forbidden)
          else expect(visibleErrorText, `${tag}/${scenario.id} 错误卡不得露出 ${forbidden}`).not.toContain(forbidden)
        }
        // 语言纯度只管我们自己的话：标明了的服务商原话是它的原句，哪种语言都照登（中文界面配英文原话、英文界面配中文原话）。
        const ourText = quoteText ? visibleErrorText.replace(quoteText, ' ') : visibleErrorText
        if (locale === 'en') {
          expect(/[㐀-鿿]/.test(ourText), `en/${scenario.id} 英文错误卡不得混入中文：${ourText}`).toBe(false)
        } else {
          expect(/[㐀-鿿]/.test(ourText), `zh/${scenario.id} 中文错误卡应显示中文人话：${ourText}`).toBe(true)
        }
        if (scenario.id === 'account') {
          expect(provider.state.lastAuthHeader, `${tag}/account 应真实发出错误的 Bearer Key`).toBe(`Bearer ${WRONG_API_KEY}`)
        }

        expect(genEvent.props.class, `${tag}/${scenario.id} generation.completed class`).toBe(scenario.expectedClass)
        expect(genEvent.props.code, `${tag}/${scenario.id} generation.completed code`).toBe(scenario.expectedCode)
        expect(genEvent.systemProps.automated, `${tag}/${scenario.id} generation.completed automated`).toBe(true)
        expect(Number.isInteger(genEvent.systemProps.appPatch), `${tag}/${scenario.id} generation.completed appPatch`).toBe(true)

        expect(settledEvent.props.class, `${tag}/${scenario.id} task.settled class`).toBe(scenario.expectedClass)
        expect(settledEvent.props.code, `${tag}/${scenario.id} task.settled code`).toBe(scenario.expectedCode)
        expect(settledEvent.systemProps.automated, `${tag}/${scenario.id} task.settled automated`).toBe(true)

        expect(feedbackSummaryText, `${tag}/${scenario.id} 反馈摘要应与错误卡人话一致`).toContain(expectedReason)
        expect(feedbackPayload.context.errorCode, `${tag}/${scenario.id} 反馈报告 errorCode 必须等于遥测 code`).toBe(scenario.expectedCode)
        expect(feedbackPayload.context.problem, `${tag}/${scenario.id} 反馈报告 problem 必须等于遥测 { class, code }`).toEqual({
          class: scenario.expectedClass,
          code: scenario.expectedCode,
        })
        expect(feedbackPayload.context.errorCode).toBe(genEvent.props.code)
        expect(feedbackPayload.context.errorCode).toBe(settledEvent.props.code)

        if (scenario.inSixClasses !== false) {
          seenClasses.add(genEvent.props.class)
          seenCodes.add(genEvent.props.code)
          seenReasons.add(expectedReason)
        }
        console.log(`  ✓ [${tag}/${scheme}] ${scenario.id}: class=${genEvent.props.class} code=${genEvent.props.code} (UI + task.settled + generation.completed + feedback 四处一致)`)
      } catch (scenarioError) {
        const last = results.at(-1)?.scenario === scenario.id ? results.at(-1) : null
        const detail = `${tag}/${scenario.id}: ${scenarioError.message}${last ? ` | observed=${JSON.stringify({ uiRole: last.uiRole, uiAria: last.uiAria, telemetryGen: last.telemetryGen, telemetrySettled: last.telemetrySettled, feedback: last.feedback })}` : ''}`
        passFailures.push(detail)
        console.error(`  ✗ [${tag}/${scheme}] ${detail}`)
      }
    }

    // 5. 反例防呆：6 类必须覆盖全部 6 个 class、6 个互异 code、6 句互异人话，绝不能退化成 unknown 或同一类
    if (passFailures.length === 0) {
      expect([...seenClasses].sort(), `${tag} 必须覆盖全部 6 个非 unknown 分类`).toEqual(['account', 'content', 'network', 'ours', 'user', 'vendor'])
      expect(seenCodes.size, `${tag} 6 类必须产生 6 个不同 code`).toBe(6)
      expect(seenReasons.size, `${tag} 6 类错误卡必须展示 6 句不同人话`).toBe(6)
    }

    // 6. 补充验证：真实用户点取消（Agent 面板发起一轮对话并真点停止按钮 → 结算为 cancelled / cancel，不弹误报错误卡）
    try {
      const prevCancelSettled = intake.parsedEvents().filter((e) => e.eventName === 'task.settled' && e.props?.task === 'agent.turn' && e.props?.result === 'cancelled').length
      const prevCancelTurn = intake.parsedEvents().filter((e) => e.eventName === 'agent.turn.completed' && e.props?.result === 'cancel').length
      await ensureAgentPanelOpen(win, `${tag} 打开 Agent 面板验证真实取消`)
      const agentPanel = win.locator(AGENT_PANEL).first()
      const composerInput = agentPanel.locator(COMPOSER_INPUT).first()
      const sendBtn = agentPanel.locator(COMPOSER_SEND).first()
      const stopBtn = agentPanel.locator(COMPOSER_STOP).first()
      const errorBar = agentPanel.locator('[data-v4-block="errorbar"]')
      const panelProbe = await proveProbe(sendBtn, `${tag} Agent 面板发送区存活`)
      await clickOrFail(composerInput, `${tag} 聚焦 Agent 输入框`)
      await composerInput.fill(secretPrompt)
      await clickOrFail(sendBtn, `${tag} 发送测试消息以触发可取消回合`)
      await expectVisible(stopBtn, `${tag} 停止按钮应当出现（回合已起飞）`, stationTimeout({ operations: 2 }))
      await clickOrFail(stopBtn, `${tag} 真点停止按钮取消回合`)
      await expectHidden(stopBtn, `${tag} 点停止后回合应收尾`, stationTimeout({ operations: 2 }))
      await expectAbsent(errorBar, { provenBy: panelProbe, message: `${tag} 用户主动取消不应弹出错误卡` })

      await expect
        .poll(
          () => intake.parsedEvents().filter((e) => e.eventName === 'task.settled' && e.props?.task === 'agent.turn' && e.props?.result === 'cancelled').length,
          { message: `${tag}/user-cancel 未抓到 task.settled(cancelled)`, timeout: stationTimeout({ operations: 2 }) },
        )
        .toBeGreaterThan(prevCancelSettled)
      await expect
        .poll(
          () => intake.parsedEvents().filter((e) => e.eventName === 'agent.turn.completed' && e.props?.result === 'cancel').length,
          { message: `${tag}/user-cancel 未抓到 agent.turn.completed(cancel)`, timeout: stationTimeout({ operations: 2 }) },
        )
        .toBeGreaterThan(prevCancelTurn)
      const cancelSettled = intake.parsedEvents().filter((e) => e.eventName === 'task.settled' && e.props?.task === 'agent.turn' && e.props?.result === 'cancelled').at(-1)
      expect(cancelSettled.systemProps.automated, `${tag}/user-cancel automated`).toBe(true)
      cancelShot = path.join(evidenceDir, `${tag}-${scheme}-${String(SCENARIOS.length + 1).padStart(2, '0')}-user-cancel.png`)
      await screenshotSettled(win, { path: cancelShot })
      console.log(`  ✓ [${tag}/${scheme}] user-cancel: 真点停止 → task.settled(cancelled) + agent.turn.completed(cancel) + 无误报错误卡`)
    } catch (cancelError) {
      passFailures.push(`${tag}/user-cancel: ${cancelError.message}`)
      console.error(`  ✗ [${tag}/${scheme}] user-cancel: ${cancelError.message}`)
    }

    // 7. 隐私扫描：所有出站遥测与反馈原始字节绝不泄漏提示词、错误 Key、本机路径、端口、上游返回体
    const rawTelemetryBytes = intake.rawEvents.join('\n')
    const rawFeedbackBytes = intake.rawFeedback.join('\n')
    const telemetryForbidden = [
      secretPrompt,
      WRONG_API_KEY,
      tempRoot,
      world.projectsDir,
      world.settingsDir,
      os.homedir(),
      String(deadPort),
      String(provider.port),
      '127.0.0.1',
      'ECONNREFUSED',
      'Incorrect API key provided',
      'Rate limit reached for image generation',
      'Upstream cluster overloaded',
      'InputImageSensitiveContentDetected',
      '4096x4096',
      'Idempotency-Key',
    ]
    for (const leak of telemetryForbidden) {
      if (rawTelemetryBytes.includes(leak)) {
        passFailures.push(`[${tag}] 出站遥测 /v1/events 原始字节泄漏了敏感串：${leak}`)
      }
    }
    const feedbackForbidden = [
      secretPrompt,
      WRONG_API_KEY,
      tempRoot,
      world.projectsDir,
      world.settingsDir,
      os.homedir(),
      String(deadPort),
      String(provider.port),
      `http://127.0.0.1:${deadPort}`,
      provider.url,
      'Incorrect API key provided',
      'Rate limit reached for image generation',
      'Upstream cluster overloaded',
      'InputImageSensitiveContentDetected',
      '4096x4096',
      'Idempotency-Key',
    ]
    for (const leak of feedbackForbidden) {
      if (rawFeedbackBytes.includes(leak)) {
        passFailures.push(`[${tag}] 出站反馈 /v1/feedback 原始字节泄漏了敏感串：${leak}`)
      }
    }

    fs.writeFileSync(path.join(evidenceDir, `${tag}-outbound-events.json`), JSON.stringify(intake.parsedEvents(), null, 2))
    fs.writeFileSync(path.join(evidenceDir, `${tag}-outbound-feedback.json`), JSON.stringify(intake.parsedFeedback(), null, 2))
  } finally {
    await instance?.close?.().catch(() => {})
    provider.close()
    intake.close()
    await egress?.close()
  }
  console.log('[T2 local dictionary requests]', tag, intake.dictionaries.requests)
  if (intake.dictionaries.unexpected) passFailures.push('Unexpected request to the local T2 dictionary fixture')
  const records = egress.read()
  if (!records.length || records.some((entry) => entry.kind !== 'guard-loaded')) {
    passFailures.push(`[${tag}] 网络账本缺失、异常或有非回环请求，检查本轮网络记录`)
  }
  if (passFailures.length === 0) {
    console.log(`✅ [${tag}/${scheme}] 6 类三处对账 + 真点取消 + 隐私扫描全通过`)
  }
  return { locale, scheme, results, cancelScreenshot: cancelShot ? path.relative(repoRoot, cancelShot) : null, failures: passFailures }
}

const summary = []
const allFailures = []
try {
  for (const [locale, scheme] of [['zh-CN', 'light'], ['en', 'dark']]) {
    const pass = await runLocalePass(locale, scheme)
    summary.push(pass)
    allFailures.push(...pass.failures)
  }
  fs.writeFileSync(path.join(evidenceDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)
  if (allFailures.length > 0) {
    throw new Error(`发现 ${allFailures.length} 处失败：\n- ${allFailures.join('\n- ')}`)
  }
  console.log(`PASS: oloop-t2-induced-failures.walk.mjs (6 classes × zh-CN/light + en/dark + user-cancel) → ${path.relative(repoRoot, evidenceDir)}`)
} catch (error) {
  console.error(`❌ oloop-t2-induced-failures.walk.mjs FAILED: ${error?.stack || error}`)
  process.exit(1)
}
