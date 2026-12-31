// Agent 面板这一轮的错误条读同一张失败动作表（2026-12-16，板 FailureActionsOneTable · 对照表 #22–#29）：
// 守卫拦下（这一家的请求头写了中文）——标题「这一轮没跑完：这次请求没有发出去，停在了这台电脑上」、说明 = 定稿那句、
// 主「重试」、次「换个模型」当场打开输入框旁的模型选择器，对话请求一笔都没出本机；
// 400（秘塔真实回包）主「换个模型」次「仍要重试」；429 主「重来」次「换个模型」；余额不足（402）主「去充值」次「仍要重试」；
// 签名连着两次被退（谷歌原生口，先做完一步工具）——标题「这个模型这会儿接不上前一句」、主「换个模型」次「仍要重试」，恰好只多发一次，不露英文原话。
// 免费：本机回环假服务商只回对话接口（假 key，产品自带的测试网闸只放行本机）；零外网、零额度。
// node tests/ux/agent-errorbar-failure-table.walk.mjs [--out /仓库外目录] [--locale zh|en] [--theme light|dark] [--size 1440x960] [--modes guard,signature]
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { encryptFixtureKey, launchNomiApp } from './_launchApp.mjs'
import { buildWorld } from './_world.mjs'
import { clickOrFail, expect, expectVisible, screenshotSettled } from './_assert.mjs'
import { AGENT_PANEL, newProjectEntry, switchWorkspace, ensureAgentPanelOpen } from './_shell.mjs'
import { COMPOSER_INPUT, COMPOSER_SEND } from './agent-runtime-walk-support.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { uiText } from './full-walk/invariants.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const MODES = ['guard', 'rejected', 'ratelimit', 'insufficient-balance', 'signature']
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, arg, i, all) => (arg.startsWith('--') ? [...pairs, [arg.slice(2), all[i + 1]]] : pairs), []))
const out = walkEvidenceDir({ absolute: true, checkouts: [ROOT] })
const locale = args.locale === 'en' ? 'en' : 'zh-CN'
const scheme = args.theme === 'dark' ? 'dark' : 'light'
const [width, height] = (args.size ?? '1440x960').split('x').map(Number)
const modes = args.modes ? args.modes.split(',') : MODES
for (const mode of modes) assert.ok(MODES.includes(mode), `不认识的失败种类 ${mode}（可选 ${MODES.join(' / ')}）`)
fs.mkdirSync(out, { recursive: true })

/** 谷歌原生口的一句回话（SSE 一包）。签名被退是 HTTP 200，400 写在正文里（2026-12-31 真回包）。 */
const NATIVE = Object.freeze({
  tool: { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ functionCall: { name: 'look_at_canvas', args: {} }, thoughtSignature: Buffer.from('errorbar walk signature').toString('base64') }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10, totalTokenCount: 110 } },
  refused: { error: { code: 400, message: 'Invalid thought signature.', status: 'INVALID_ARGUMENT', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'VALIDATION_ERROR', domain: 'ge-cloud-hub' }] } },
})
/** 仓库语料里的真实回包（electron/vendor/vendorFailureCorpus.test.ts 与 #1990 秘塔样片）。 */
const REPLIES = Object.freeze({
  rejected: { status: 400, body: { type: 'error', error: { type: 'bad_request_error', message: 'Idempotency-Key 不能超过 128 个字符 (2013)', http_code: '400' }, request_id: '00000000-0000-4000-8000-000000000000' } },
  ratelimit: { status: 429, body: { error: { message: 'Rate limit reached for requests', type: 'requests', param: null, code: 'rate_limit_exceeded' } } },
  'insufficient-balance': { status: 402, body: { error: { message: 'insufficient user quota', type: 'new_api_error', code: 'insufficient_user_quota' } } },
})
const G = (key) => uiText(locale, `generationCommon.observability.${key}`)
const A = (key) => uiText(locale, `agentPanelV4.${key}`)
const TURN_FAILED = (reason) => A('errorTurnFailed').replace('{{reason}}', reason)
const TAIL = ['copyDetails', 'feedback', 'technicalDetails'].map((key) => uiText(locale, `generationCommon.error.${key}`))
/** 每种失败该读回的标题和主次按钮。没发出去用「重试」，限流仍用 Agent 的「重来」。 */
const EXPECT = Object.freeze({
  guard: { title: TURN_FAILED(G('error.submissionNotSent.reason')), hint: G('error.submissionNotSent.hint'), primary: G('action.retry.main'), secondary: G('action.switchModel.alt') },
  rejected: { title: TURN_FAILED(G('error.requestRejected.reason')), primary: G('action.switchModel.main'), secondary: G('action.retry.alt') },
  ratelimit: { title: TURN_FAILED(G('error.quota.reason')), primary: A('retry'), secondary: G('action.switchModel.alt') },
  signature: { title: TURN_FAILED(G('error.cannotContinue.reason')), hint: G('error.cannotContinue.hint'), primary: G('action.switchModel.main'), secondary: G('action.retry.alt') },
  'insufficient-balance': { title: TURN_FAILED(G('error.balance.reason')), primary: G('action.topUp.main'), secondary: G('action.retry.alt') },
})

const V = 'loopback-errorbar'
const TEXT_MODEL = 'errorbar-text'
const BAR = '[data-v4-block="errorbar"]'
const evidence = { locale, scheme, size: `${width}x${height}`, modes: {} }

for (const mode of modes) {
  let chatHits = 0
  const server = http.createServer((req, res) => {
    req.on('data', () => {})
    req.on('end', () => {
      const reply = (status, payload) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)) }
      if (req.method === 'GET' && /models$/.test(req.url)) return reply(200, { object: 'list', data: [{ id: TEXT_MODEL, object: 'model' }] })
      if (req.method === 'POST' && /:streamGenerateContent/.test(req.url)) {
        chatHits += 1
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        return res.end(`data: ${JSON.stringify(chatHits === 1 ? NATIVE.tool : NATIVE.refused)}\n\n`)
      }
      if (req.method === 'POST' && /chat\/completions/.test(req.url)) {
        chatHits += 1
        const scripted = REPLIES[mode] ?? { status: 500, body: { error: { message: 'guard mode: this request should never arrive' } } }
        return reply(scripted.status, scripted.body)
      }
      return reply(404, { error: { message: 'not found' } })
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  const tempRoot = makeTempDir('nomi-agent-errorbar-walk-')
  const userDataDir = path.join(tempRoot, 'user-data')
  fs.mkdirSync(userDataDir, { recursive: true })
  const now = new Date().toISOString()
  const key = encryptFixtureKey({ rootDir: ROOT, userDataDir, appName: 'nomi', plaintext: 'sk-errorbar-fixture-0000000000' })
  const vendor = { key: V, name: 'Loopback Errorbar', enabled: true, authType: 'bearer', authHeader: null, authQueryParam: null, providerKind: 'openai-compatible', baseUrlHint: origin }
  const world = buildWorld({
    rootDir: tempRoot, builtinSeeds: false, projects: [],
    catalog: { vendors: [vendor], models: [{ vendorKey: V, modelKey: TEXT_MODEL, labelZh: 'Errorbar Text', kind: 'text', enabled: true, published: true, ...(mode === 'signature' && { meta: { textProtocol: 'google-generative-ai' } }) }], mappings: [] },
    encryptedApiKeys: { [V]: { vendorKey: V, apiKey: key, enc: 'safeStorage', enabled: true, createdAt: now, updatedAt: now } },
  })
  const runOut = path.join(out, mode)
  fs.mkdirSync(runOut, { recursive: true })
  const instance = await launchNomiApp({
    name: `agent-errorbar-${mode}`, world, hostConfigDir: path.join(tempRoot, 'host-config'), viewportSize: { width, height },
    mainRequire: [path.join(ROOT, 'scripts/walkthrough-network-guard.cjs')],
    env: { NOMI_DISABLE_AUTO_UPDATE: '1', NOMI_TEST_NETWORK_GUARD: '1', NOMI_WALK_ALLOW_ORIGINS: '', NOMI_TEST_NETWORK_FIXTURE_ORIGINS: '', NOMI_WALK_NET_LOG: path.join(runOut, 'network.jsonl') },
    initialLocalStorage: { __nomiE2E: '1', 'nomi:locale:v1': locale, 'nomi-color-scheme': scheme, 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen' },
  })
  const record = {}
  evidence.modes[mode] = record
  try {
    const { app, win: library } = instance
    if (mode === 'guard') {
      // 不让服务商拒：把这一家的请求头改成带中文的值（用户在接入页粘错的那一种），主进程每次现读目录文件。
      const catalogFile = path.join(tempRoot, 'settings', 'model-catalog.json')
      const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'))
      const entry = catalog.vendors.find((v) => v.key === V)
      entry.meta = { ...(entry.meta ?? {}), extraHeaders: { 'X-Workspace': '工作区' } }
      fs.writeFileSync(catalogFile, `${JSON.stringify(catalog, null, 2)}\n`)
    }
    await clickOrFail(newProjectEntry(library), '项目库里的新建入口', { noWaitAfter: true })
    let win
    for (let i = 0; i < 60 && !win; i += 1) {
      win = app.windows().find((page) => /[?&]projectId=/.test(page.url()))
      if (!win) await new Promise((resolve) => setTimeout(resolve, 500))
    }
    assert.ok(win, '项目窗口要打开')
    await switchWorkspace(win, 'generation')
    await ensureAgentPanelOpen(win, '打开 Agent 面板')
    const panel = win.locator(AGENT_PANEL).first()
    await clickOrFail(panel.locator(COMPOSER_INPUT).first(), '聚焦输入框')
    await panel.locator(COMPOSER_INPUT).first().fill('hello')
    await clickOrFail(panel.locator(COMPOSER_SEND).first(), '发送')
    const bar = panel.locator(BAR)
    await expectVisible(bar, '错误条', stationTimeout({ operations: 4 }))
    // 限流时 Agent 自己会退避重试几次（「正在重试 2/4」），条先出来、这一轮还在跑：等这一轮真停了再读，读的是创作者最后看到的那张条。
    await panel.locator('[data-v4-send-intent="stop"]').waitFor({ state: 'detached', timeout: stationTimeout({ operations: 8 }) })
    await expectVisible(bar, '这一轮停下后错误条还在', stationTimeout({ operations: 1 }))
    await win.waitForTimeout(600)
    Object.assign(record, await bar.evaluate((el) => {
      const lines = (node) => { if (!node) return null; const style = getComputedStyle(node); const lh = parseFloat(style.lineHeight) || 1; return Math.round(node.getBoundingClientRect().height / lh) }
      // 标题、说明是错误条头部的两段字（第一段标题、第二段说明）；关闭钮（×）不算动作。
      const [titleNode, hint] = el.querySelectorAll(':scope > div:first-child p')
      return {
        title: titleNode ? titleNode.textContent.trim() : null,
        titleLines: lines(titleNode),
        text: el.innerText,
        hint: hint ? hint.textContent.trim() : null,
        hintLines: lines(hint),
        barWidth: el.getBoundingClientRect().width,
        box: (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(el.getBoundingClientRect()),
        buttons: [...el.querySelectorAll('button:not([data-v4-error-dismiss])')].map((b) => (b.textContent || b.getAttribute('aria-label') || '').trim()),
        primary: el.querySelector('[data-v4-failure-primary]')?.textContent?.trim() ?? null,
        secondary: el.querySelector('[data-v4-failure-secondary]')?.textContent?.trim() ?? null,
      }
    }))
    await screenshotSettled(win, { path: path.join(runOut, `${mode}-bar.png`) })
    const want = EXPECT[mode]
    assert.equal(record.title, want.title, `${mode}：标题`)
    assert.equal(record.primary, want.primary, `${mode}：主按钮`)
    assert.equal(record.secondary, want.secondary, `${mode}：次按钮`)
    assert.deepEqual(record.buttons.slice(0, 2), [want.primary, want.secondary], `${mode}：主次紧挨着排在最前`)
    assert.deepEqual(record.buttons.slice(2), TAIL, `${mode}：其后是复制详情 / 反馈问题 / 技术详情`)
    if (mode === 'signature') {
      assert.equal(record.hint, want.hint, '签名：说明是定稿那一句')
      assert.ok(!/signature/i.test(record.text), '签名：不露英文原话')
    }
    if (mode === 'guard') {
      assert.equal(record.hint, want.hint, '守卫：说明是定稿那一句')
      assert.ok(record.hintLines <= (locale === 'en' ? 3 : 2), `守卫：说明 zh ≤ 2 行 / en ≤ 3 行（量得 ${record.hintLines} 行）`)
      assert.ok(!/生成失败|这次生成没有发出去|Generation failed|generation was never sent/.test(record.text), '守卫：不说「生成失败」')
      await expect(bar.locator('[data-v4-failure-primary="retry"]')).toBeEnabled()
      const modelPicker = panel.locator('[data-v4-control="model"]').first()
      await clickOrFail(bar.locator('[data-v4-failure-secondary="switch-model"]'), '点次动作「换个模型」')
      await expect(modelPicker).toHaveAttribute('aria-expanded', 'true')
      record.modelPickerExpanded = await modelPicker.getAttribute('aria-expanded')
      await screenshotSettled(win, { path: path.join(runOut, `${mode}-switch-model.png`) })
      assert.equal(record.modelPickerExpanded, 'true', '守卫：「换个模型」打开输入框旁的模型选择器')
      await win.keyboard.press('Escape')
    }
  } finally {
    await instance.close().catch(() => {})
    server.closeAllConnections()
    server.close()
  }
  // 金丝雀：守卫那组对话请求一笔都没出本机；其余组真打到了回环（是它拒的，不是本机拦的）。零外网。
  record.chatHits = chatHits
  if (mode === 'guard') assert.equal(chatHits, 0, 'guard：对话请求在本机就被拦下，回环一笔都没收到')
  else if (mode === 'signature') assert.equal(chatHits, 3, 'signature：一句做工具、一句被退、只多发一次')
  else assert.ok(chatHits >= 1, `${mode}：对话请求真打到了回环（收到 ${chatHits} 笔）`)
  const netLog = path.join(runOut, 'network.jsonl')
  const network = fs.existsSync(netLog) ? fs.readFileSync(netLog, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []
  record.blockedExternal = network.filter((entry) => entry.kind !== 'allowed-request').length
  assert.equal(network.filter((entry) => entry.kind === 'allowed-request' && !['127.0.0.1', 'localhost', '::1'].includes(new URL(entry.url).hostname)).length, 0, `${mode}：零外网`)
  console.log(`✓ ${mode}：Agent 错误条 主「${record.primary}」次「${record.secondary}」（回环收到对话请求 ${chatHits} 笔）`)
}
fs.writeFileSync(path.join(out, 'facts.json'), `${JSON.stringify(evidence, null, 2)}\n`)
console.log(`✓ agent-errorbar-failure-table (${locale}, ${scheme}, ${width}x${height}, ${modes.join('+')}); evidence: ${out}`)
