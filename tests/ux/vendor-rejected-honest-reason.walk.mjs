// 服务商回 400 拒了生成、又没点名参数时，节点卡如实说「服务商拒绝了这次请求」，把它的原话标明出处摆在正文，
// 主按钮是「换个模型」，不猜「参数不被接受 / 请检查比例、尺寸」（2026-12-15 秘塔付费样片：真原因是我们发的
// Idempotency-Key 超长）。长原话展开后在卡里自己滚，「展开 / 收起」整颗可见、不压按钮行，滚到底看得到末行。
// 免费：本机假服务商（fake-apimart）按录下来的回包拒绝提交；零外网。
// 另一面：请求头里混进非法字符、本机守卫在出门前就拦下——如实说「没有发出去」，主按钮同样是「换个模型」（原样重发多半还会被同一道拦下），假服务商一笔都没收到。
// node tests/ux/vendor-rejected-honest-reason.walk.mjs [--out /仓库外目录] [--locale en] [--theme dark]
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { parseDriverArgs } from './uiDriverOptions.mjs'
import { walkEvidenceArgs, walkEvidenceDir } from './_walkEvidence.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { uiText } from './full-walk/invariants.mjs'

const out = walkEvidenceDir()
const options = parseDriverArgs(['--vendor', 'fake-apimart', ...process.argv.slice(2), ...walkEvidenceArgs(out)])
const locale = options.locale
const client = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui.mjs')
const env = { ...process.env, NOMI_TEST_NETWORK_GUARD: '1', NOMI_UI_DIR: path.join(makeTempDir('nomi-vendor-rejected-walk-'), 'ipc') }
fs.mkdirSync(out, { recursive: true })

/** 秘塔 2026-12-15 付费样片的真实回包（request_id 换成占位）。没有参数码：卡片不该猜是参数。 */
const RECORDED_METASO = Object.freeze({
  type: 'error',
  error: { type: 'bad_request_error', message: 'Idempotency-Key 不能超过 128 个字符 (2013)', http_code: '400' },
  request_id: '00000000-0000-4000-8000-000000000000',
})
/** OpenAI 对坏请求体的真实回包：一句很长的原话，用来验收两行收起 / 展开在卡里的几何。 */
const RECORDED_LONG = Object.freeze({
  error: {
    message: "We could not parse the JSON body of your request. (HINT: This likely means you aren't using your HTTP library correctly. The OpenAI API expects a JSON payload, but what was sent was not valid JSON. If you have trouble figuring out how to fix this, please contact us through our help center at help.openai.com.)",
    type: 'invalid_request_error',
    param: null,
    code: null,
  },
})

function ui(...args) {
  const result = spawnSync(process.execPath, [client, ...args], { env, encoding: 'utf8', timeout: 300_000 })
  const text = `${result.stdout || ''}${result.stderr || ''}`.trim()
  fs.appendFileSync(path.join(out, 'client.log'), `${args.join(' ')}\n${text}\n`)
  assert.equal(result.status, 0, `${args.join(' ')}: ${text}`)
  const start = text.indexOf('{')
  return start < 0 ? text : JSON.parse(text.slice(start))
}
const read = (expression) => ui('read', expression).value

const CARD = '[data-model-access-entry][role="alert"]'
/** 卡上一次读全：文字、按钮、正文区 / 按钮行 / 原话框 / 开关的位置，和原话最后一个字的位置。 */
const CARD_FACTS = `(() => {
  const card = document.querySelector(${JSON.stringify(CARD)})
  if (!card) return null
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height } }
  const body = card.querySelector('.nowheel.overflow-y-auto')
  const footer = card.querySelector('[data-board="retired.fail-footer-overflow"]')
  const quote = card.querySelector('[data-provider-quote]')
  const text = quote ? quote.querySelector(':scope > p') : null
  const toggle = quote ? quote.querySelector(':scope > button') : null
  let lastChar = null
  if (text) {
    const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT)
    let node = null
    let last = null
    while ((node = walker.nextNode())) if (node.textContent.length) last = node
    if (last) { const range = document.createRange(); range.setStart(last, last.textContent.length - 1); range.setEnd(last, last.textContent.length); lastChar = box(range) }
  }
  return {
    aria: card.getAttribute('aria-label') || '',
    cardText: card.innerText,
    bodyText: body ? body.innerText : '',
    actions: Array.from(card.querySelectorAll('button'), button => button.getAttribute('aria-label') || button.textContent.trim()),
    primary: footer && footer.querySelector('button') ? (footer.querySelector('button').getAttribute('aria-label') || footer.querySelector('button').textContent.trim()) : '',
    quoteText: text ? text.textContent : null,
    clamped: text ? text.classList.contains('line-clamp-2') : null,
    textScroll: text ? { top: text.scrollTop, height: text.scrollHeight, client: text.clientHeight } : null,
    bodyScroll: body ? { height: body.scrollHeight, client: body.clientHeight } : null,
    toggleLabel: toggle ? toggle.textContent : null,
    body: box(body), footer: box(footer), quote: box(quote), text: box(text), toggle: box(toggle), lastChar,
  }
})()`

/** 开关整颗落在正文区里、底边不过按钮行顶边（0.5px 容差给亚像素取整）。 */
function assertToggleClear(facts, label) {
  assert.ok(facts.toggle && facts.body && facts.footer, `${label}：开关 / 正文区 / 按钮行都要在`)
  assert.ok(facts.toggle.top >= facts.body.top - 0.5 && facts.toggle.bottom <= facts.body.bottom + 0.5, `${label}：开关要整颗在正文区里 ${JSON.stringify({ toggle: facts.toggle, body: facts.body })}`)
  assert.ok(facts.toggle.bottom <= facts.footer.top + 0.5, `${label}：开关不能压到按钮行 ${JSON.stringify({ toggle: facts.toggle, footer: facts.footer })}`)
}

async function rejectAndOpenCard(id, rejection) {
  const fixture = path.join(out, `${id}-reject.json`)
  fs.writeFileSync(fixture, JSON.stringify({ status: 400, body: rejection }))
  const runOut = path.join(out, id)
  ui('up', '--vendor', 'fake-apimart', '--vendor-reject-submit', fixture, ...walkEvidenceArgs(runOut), '--locale', locale === 'en' ? 'en' : 'zh', '--theme', options.theme, '--size', options.sizeName)
  ui('goto', 'canvas-node', 'video')
  ui('fill', 'css:[data-prompt-box] .ProseMirror', 'A blue glass marble rolls across a white table in morning light')
  ui('click', `aria:${uiText(locale, 'generationCommon.composer.generateAsset')}`)
  await expect.poll(() => {
    if (read('!!document.querySelector(\'[data-spend-confirm-action="confirm"]\')')) ui('click', 'css:[data-spend-confirm-action="confirm"]')
    return read(`!!document.querySelector(${JSON.stringify(CARD)})`)
  }, { message: `${id}：失败卡要出现`, timeout: stationTimeout({ operations: 3 }) }).toBe(true)
}

/** 不让服务商拒：把这一家的请求头改成带中文的值，主进程每次现读目录文件，请求头守卫在交给网络之前就拦下。 */
async function blockLocallyAndOpenCard(id) {
  const runOut = path.join(out, id)
  ui('up', '--vendor', 'fake-apimart', ...walkEvidenceArgs(runOut), '--locale', locale === 'en' ? 'en' : 'zh', '--theme', options.theme, '--size', options.sizeName)
  const { tempRoot } = JSON.parse(fs.readFileSync(path.join(env.NOMI_UI_DIR, 'state.json'), 'utf8'))
  const catalogFile = path.join(tempRoot, 'settings', 'model-catalog.json')
  const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'))
  const vendor = catalog.vendors.find((v) => v.key === 'apimart')
  assert.ok(vendor, '假服务商目录里要有 apimart 这一家')
  vendor.meta = { ...(vendor.meta ?? {}), extraHeaders: { 'X-Workspace': '工作区' } }
  fs.writeFileSync(catalogFile, `${JSON.stringify(catalog, null, 2)}\n`)
  ui('goto', 'canvas-node', 'video')
  ui('fill', 'css:[data-prompt-box] .ProseMirror', 'A blue glass marble rolls across a white table in morning light')
  ui('click', `aria:${uiText(locale, 'generationCommon.composer.generateAsset')}`)
  await expect.poll(() => {
    if (read('!!document.querySelector(\'[data-spend-confirm-action="confirm"]\')')) ui('click', 'css:[data-spend-confirm-action="confirm"]')
    return read(`!!document.querySelector(${JSON.stringify(CARD)})`)
  }, { message: `${id}：失败卡要出现`, timeout: stationTimeout({ operations: 3 }) }).toBe(true)
}

function assertVendorSawSubmit(id) {
  const runOut = path.join(out, id)
  const hits = JSON.parse(fs.readFileSync(path.join(runOut, 'vendor-requests.json'), 'utf8'))
  assert.ok(hits.some(hit => hit.method === 'POST' && /\/generations$/.test(hit.url)), `${id}：提交真的打到了本机假服务商（被它拒，不是本机拦）`)
  const network = fs.readFileSync(path.join(runOut, 'network.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(network.filter(entry => entry.kind === 'allowed-request' && !['127.0.0.1', 'localhost', '::1'].includes(new URL(entry.url).hostname)).length, 0, `${id}：零外网`)
}

const reason = uiText(locale, 'generationCommon.observability.error.requestRejected.reason')
const quoteLabel = uiText(locale, 'generationCommon.error.providerMessage')

// ① 秘塔真实回包：如实说被拒，原话进正文，主按钮换个模型，不猜参数 / 比例 / 尺寸。
try {
  await rejectAndOpenCard('metaso', RECORDED_METASO)
  const facts = read(CARD_FACTS)
  ui('shot', 'metaso-card')
  assert.ok(facts.aria.includes(reason), `卡片原因应是「${reason}」：${facts.aria}`)
  assert.equal(facts.quoteText, `${quoteLabel}${RECORDED_METASO.error.message}`, '原话标明出处、一字不改地摆在正文')
  assert.ok(facts.bodyText.includes(uiText(locale, 'generationCommon.observability.error.requestRejected.hintBesideQuote')), '原话旁边那句说明')
  assert.equal(facts.primary, uiText(locale, 'generationCommon.observability.action.switchModel.main'), '主按钮是换个模型（原样重试多半还会被拒）')
  assert.ok(!facts.cardText.includes(uiText(locale, 'generationCommon.observability.error.input.reason')), '不说参数不被接受')
  assert.doesNotMatch(facts.cardText, /比例|尺寸|\bratio\b|\bsize\b/i, '不叫人查比例 / 尺寸')
  assert.equal(facts.toggleLabel, null, '一行放得下：不摆点了没变化的「展开」')
  assert.ok(facts.quote.bottom <= facts.footer.top + 0.5, '原话框不压按钮行')
  console.log('✓ 秘塔回包：如实说被拒、原话在正文、主按钮换个模型')
} finally {
  ui('down')
}
assertVendorSawSubmit('metaso')

// ② 长原话：收两行 + 「展开」；展开后在卡里自己滚，开关整颗可见、不压按钮行，滚到底看得到末行；再收回。
try {
  await rejectAndOpenCard('long', RECORDED_LONG)
  const collapsed = read(CARD_FACTS)
  ui('shot', 'long-collapsed')
  assert.equal(collapsed.clamped, true, '默认收两行')
  assert.equal(collapsed.toggleLabel, uiText(locale, 'generationCommon.error.quoteExpand'))
  assertToggleClear(collapsed, '收起态')

  ui('click', `css:${CARD} [data-provider-quote] > button`)
  await expect.poll(() => read(CARD_FACTS).toggleLabel, { message: '点了要展开', timeout: stationTimeout({ operations: 1 }) }).toBe(uiText(locale, 'generationCommon.error.quoteCollapse'))
  const expanded = read(CARD_FACTS)
  ui('shot', 'long-expanded')
  assert.equal(expanded.clamped, false, '展开后不再收两行')
  assertToggleClear(expanded, '展开态')
  assert.ok(expanded.bodyScroll.height <= expanded.bodyScroll.client + 1, `展开后不把正文区撑出滚动：原话框收到剩余高度 ${JSON.stringify(expanded.bodyScroll)}`)
  assert.ok(expanded.textScroll.height > expanded.textScroll.client, '放不下的部分在原话框里滚')

  read(`(() => { const p = document.querySelector(${JSON.stringify(`${CARD} [data-provider-quote] > p`)}); p.scrollTop = p.scrollHeight; return p.scrollTop })()`)
  await expect.poll(() => {
    const facts = read(CARD_FACTS)
    return Boolean(facts.lastChar && facts.lastChar.top >= facts.text.top - 0.5 && facts.lastChar.bottom <= facts.text.bottom + 0.5)
  }, { message: '原话框滚到底，最后一个字整个看得见', timeout: stationTimeout({ operations: 1 }) }).toBe(true)
  const scrolled = read(CARD_FACTS)
  ui('shot', 'long-expanded-scrolled')
  assertToggleClear(scrolled, '滚到底')

  ui('click', `css:${CARD} [data-provider-quote] > button`)
  await expect.poll(() => read(CARD_FACTS).clamped, { message: '再点收回两行', timeout: stationTimeout({ operations: 1 }) }).toBe(true)
  console.log('✓ 长原话：两行收起、卡内展开不压按钮行、滚到底见末行、可收回')
} finally {
  ui('down')
}
assertVendorSawSubmit('long')

// ③ 本机请求头守卫拦下，只给修正入口，服务商没有收到提交。
try {
  await blockLocallyAndOpenCard('guard')
  const facts = read(CARD_FACTS)
  ui('shot', 'guard-card')
  assert.ok(facts.aria.includes(uiText(locale, 'generationCommon.observability.error.requestHeaderInvalid.reason')), `卡片原因应是请求头那一句：${facts.aria}`)
  assert.ok(!facts.cardText.includes(reason), '不说服务商拒绝')
  assert.equal(facts.primary, uiText(locale, 'generationCommon.observability.action.modelAccess.main'), '主按钮去模型接入（在节点外面修）')
  for (const key of ['retry.main', 'retry.alt']) {
    assert.ok(!facts.actions.includes(uiText(locale, 'generationCommon.observability.action.' + key)), '本机阻断不提供重试')
  }
  assert.equal(facts.quoteText, null, '我们自己的话不冒充服务商原话')
  console.log('✓ 本机守卫拦下，指出请求头原因，检查模型，不盲重试')
} finally {
  ui('down')
}
{
  const hits = JSON.parse(fs.readFileSync(path.join(out, 'guard', 'vendor-requests.json'), 'utf8'))
  assert.equal(hits.filter(hit => hit.method === 'POST' && /\/generations$/.test(hit.url)).length, 0, 'guard：提交在本机就被拦下，假服务商一笔都没收到')
}
console.log(`✓ vendor-rejected-honest-reason (${locale}, ${options.theme}); evidence: ${out}`)
