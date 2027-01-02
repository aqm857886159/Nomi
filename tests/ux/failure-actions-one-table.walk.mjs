// 失败动作只读一张表（2026-12-16，板 FailureActionsOneTable）：同一种失败在分镜镜头行、参考卡、任务中心读回同一份主次，
// 与节点卡同一张动作表——守卫拦下 / 400 主「换个模型」次「仍要重试」；429 主「重试」次「换个模型」；余额不足主「去充值」次「仍要重试」；
// 结果不明不给「重试」类，只给「再发一次 / 查看任务」。守卫拦下时「换个模型」真的打开这一行的模型菜单，任务中心那颗真的跳到节点并打开模型菜单。
// 免费：本机假服务商（fake-apimart）按仓库语料里的真实回包拒绝提交 / 收下不回话；零外网。守卫那组假服务商一笔提交都不许收到，其余组都要真收到。
// node tests/ux/failure-actions-one-table.walk.mjs [--out /仓库外目录] [--locale en] [--theme dark] [--size 1100x690] [--modes guard,rejected]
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

const MODES = ['guard', 'rejected', 'ratelimit', 'insufficient-balance', 'unknown-result']
const argv = process.argv.slice(2)
const modesAt = argv.indexOf('--modes')
const modes = modesAt < 0 ? MODES : argv[modesAt + 1].split(',')
for (const mode of modes) assert.ok(MODES.includes(mode), `不认识的失败种类 ${mode}（可选 ${MODES.join(' / ')}）`)
const out = walkEvidenceDir()
const options = parseDriverArgs(['--vendor', 'fake-apimart', ...(modesAt < 0 ? argv : [...argv.slice(0, modesAt), ...argv.slice(modesAt + 2)]), ...walkEvidenceArgs(out)])
const locale = options.locale
const client = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui.mjs')
const env = { ...process.env, NOMI_TEST_NETWORK_GUARD: '1', NOMI_UI_DIR: path.join(makeTempDir('nomi-failure-actions-walk-'), 'ipc') }
fs.mkdirSync(out, { recursive: true })

/** 仓库语料里的真实回包（electron/vendor/vendorFailureCorpus.test.ts 与 #1990 秘塔样片），不手编新形状。 */
const METASO_400 = 'Idempotency-Key 不能超过 128 个字符 (2013)'
const REJECTIONS = Object.freeze({
  rejected: { status: 400, body: { type: 'error', error: { type: 'bad_request_error', message: METASO_400, http_code: '400' }, request_id: '00000000-0000-4000-8000-000000000000' } },
  ratelimit: { status: 429, body: { error: { message: 'Rate limit reached for requests', type: 'requests', param: null, code: 'rate_limit_exceeded' } } },
  'insufficient-balance': { status: 402, body: { error: { message: 'insufficient user quota', type: 'new_api_error', code: 'insufficient_user_quota' } } },
})

const L = (key) => uiText(locale, `generationCommon.observability.${key}`)
const SWITCH = L('action.switchModel.main')
const RETRY = L('action.retry.main')
const RETRY_ANYWAY = L('action.retry.alt')
const CHECK_MODEL = L('action.modelAccess.main')
const TOP_UP = L('action.topUp.main')
/** 每种失败该读回的：原因、主次动作名（动作表的值）、按钮上的字。结果不明不走主次表，读回「再发一次 / 查看任务」。 */
const EXPECT = Object.freeze({
  guard: { reason: L('error.requestHeaderInvalid.reason'), primary: 'open-model-access', secondary: 'retry', buttons: [RETRY, CHECK_MODEL] },
  rejected: { reason: L('error.requestRejected.reason'), primary: 'switch-model', secondary: 'retry', buttons: [RETRY_ANYWAY, SWITCH] },
  ratelimit: { reason: L('error.quota.reason'), primary: 'retry', secondary: 'switch-model', buttons: [SWITCH, RETRY] },
  'insufficient-balance': { reason: L('error.balance.reason'), primary: 'top-up', secondary: 'retry', buttons: [RETRY_ANYWAY, TOP_UP] },
  'unknown-result': { reason: L('error.submissionUnknown.reason'), primary: null, secondary: null, buttons: [L('action.releaseRegenerate.main'), L('action.reconcile.main')] },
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

const SHOT_ROW = '[data-storyboard-row="1"]'
const ANCHOR_ROW = '[data-storyboard-anchor-row]'
/** 一处失败面一次读全：失败态、原因（文字 / 悬停 / 是否被截）、主次动作名、按钮字、行里写着这条原因的节点有几个。 */
const surfaceFacts = (rowSelector, reasonText) => `(() => {
  const row = document.querySelector(${JSON.stringify(rowSelector)})
  if (!row) return null
  const reason = row.querySelector('[data-storyboard-failure-reason], [data-anchor-failure-reason]')
  const actions = row.querySelector('[data-storyboard-failure-actions]')
  const pair = actions ? actions.querySelector('[data-storyboard-failure-primary]') : null
  const leaves = [...row.querySelectorAll('*')].filter((e) => e.childElementCount === 0 && e.getBoundingClientRect().height > 0)
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom } }
  return {
    face: row.matches('[data-storyboard-anchor-row]') ? row.querySelector('[data-anchor-face]')?.getAttribute('data-anchor-face') ?? null : row.querySelector('[data-storyboard-frame]')?.getAttribute('data-storyboard-frame') ?? null,
    reasonText: reason ? reason.innerText.trim() : null,
    reasonTitle: reason ? reason.getAttribute('title') || '' : null,
    reasonClipped: reason ? reason.scrollHeight > reason.clientHeight + 1 : null,
    sameReasonNodes: leaves.filter((e) => e.textContent.trim() === ${JSON.stringify(reasonText)}).length,
    quoteBoxes: row.querySelectorAll('[data-provider-quote]').length,
    primary: pair ? pair.getAttribute('data-storyboard-failure-primary') : null,
    secondary: actions && actions.querySelector('[data-storyboard-failure-secondary]') ? actions.querySelector('[data-storyboard-failure-secondary]').getAttribute('data-storyboard-failure-secondary') : null,
    buttons: actions ? [...actions.querySelectorAll('button')].map((b) => b.innerText.trim()) : [],
    rowWidth: row.getBoundingClientRect().width,
    rowBox: box(row),
    frame: box(row.querySelector('[data-storyboard-frame], [data-anchor-face]')),
    actionsBox: box(actions),
  }
})()`
const DIALOG_OPEN = '[...document.querySelectorAll(\'[role="dialog"]\')].some((e) => e.querySelector(\'[data-model-access-entry], [data-model-settings-page]\') && e.getBoundingClientRect().height > 0)'
const TASK_FACTS = `[...document.querySelectorAll('[data-task-id]')].filter((r) => r.getAttribute('data-task-group') === 'done' || r.querySelector('[data-task-lead], [data-task-action]')).map((r) => ({
  id: r.getAttribute('data-task-id'),
  text: r.innerText,
  lead: r.querySelector('[data-task-lead]') ? { action: r.querySelector('[data-task-lead]').getAttribute('data-task-lead'), label: r.querySelector('[data-task-lead]').innerText.trim() } : null,
  actions: [...r.querySelectorAll('[data-task-action]')].map((b) => ({ kind: b.getAttribute('data-task-action'), label: b.innerText.trim() })),
  buttons: [...r.querySelectorAll('button')].map((b) => (b.innerText || b.getAttribute('aria-label') || '').trim()).filter(Boolean),
  reasonLayout: (() => {
    const reason = r.querySelector('[data-generation-message]')
    const model = r.querySelector('[data-task-model-name]')
    const box = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height } }
    return {
      reason: reason ? { text: reason.innerText.trim(), titleAttr: reason.getAttribute('title'), scrollWidth: reason.scrollWidth, clientWidth: reason.clientWidth, truncated: getComputedStyle(reason).textOverflow === 'ellipsis', box: box(reason) } : null,
      model: model ? { text: model.innerText.trim(), titleAttr: model.getAttribute('title'), scrollWidth: model.scrollWidth, clientWidth: model.clientWidth, box: box(model) } : null,
      title: (() => {
        const t = r.querySelector('[data-task-title]')
        if (!t) return null
        const line = t.parentElement
        const time = line.querySelector('[data-task-relative-time]')
        return { width: t.getBoundingClientRect().width, scrollWidth: t.scrollWidth, clientWidth: t.clientWidth, text: t.innerText, lineWidth: line.getBoundingClientRect().width, timeWidth: time ? time.getBoundingClientRect().width : 0, lineHasModel: line.contains(model), lineChildren: line.children.length }
      })(),
      attempt: (() => {
        const a = r.querySelector('[data-task-attempt-count]')
        const retry = r.querySelector('[data-task-action="retry_generation"]')
        return { text: a ? a.innerText.trim() : null, sameLineAsRetry: Boolean(a && retry && a.parentElement === retry.parentElement), inReasonLine: Boolean(a && reason && reason.parentElement.contains(a)), reasonHasCount: Boolean(reason && /(\\d+\\s*tries|试了\\s*\\d+\\s*次)/.test(reason.innerText)) }
      })(),
      rowBox: box(r),
      rowHeight: r.getBoundingClientRect().height,
    }
  })(),
}))`

async function waitFailed(rowSelector, label) {
  await expect.poll(() => {
    if (read('!!document.querySelector(\'[data-spend-confirm-action="confirm"]\')')) ui('click', 'css:[data-spend-confirm-action="confirm"]')
    return read(`(() => { const row = document.querySelector(${JSON.stringify(rowSelector)}); return Boolean(row && row.querySelector('[data-storyboard-failure-actions]')) })()`)
  }, { message: `${label}：失败面要出现`, timeout: stationTimeout({ operations: 4 }) }).toBe(true)
}

function assertSurface(facts, mode, label) {
  const want = EXPECT[mode]
  assert.ok(facts, `${label}：读不到这一行`)
  assert.equal(facts.face, 'failed', `${label}：失败态`)
  const compact = facts.reasonText === ''
  if (!compact) assert.equal(facts.reasonText, want.reason, `${label}：原因`)
  assert.equal(facts.sameReasonNodes, 1, `${label}：原因在这一行里恰好出现一次（不在格下再说一遍）`)
  assert.equal(facts.reasonClipped, false, `${label}：原因不被截断`)
  assert.equal(facts.primary, want.primary, `${label}：主动作`)
  assert.equal(facts.secondary, want.secondary, `${label}：次动作`)
  assert.deepEqual(facts.buttons, want.buttons, `${label}：按钮读回`)
  if (mode === 'rejected') {
    assert.equal(facts.quoteBoxes, 0, `${label}：400 不摆引用框`)
    assert.ok(facts.reasonTitle.includes(METASO_400), `${label}：服务商原话在悬停说明里`)
  }
  if (facts.frame && facts.actionsBox) assert.ok(facts.actionsBox.left >= facts.frame.left - 0.5 && facts.actionsBox.right <= facts.frame.right + 0.5, `${label}：按钮不出格 ${JSON.stringify({ frame: facts.frame, actions: facts.actionsBox })}`)
}

function assertTaskRows(rows, mode) {
  const want = EXPECT[mode]
  assert.ok(rows.length >= 2, `${mode} · 任务中心：镜头行与参考卡两条失败都在 ${JSON.stringify(rows)}`)
  for (const row of rows) {
    const label = `${mode} · 任务中心 ${row.id}`
    assert.ok(row.text.includes(want.reason), `${label}：行摘要是这条原因`)
    // 原因读得全：在行里完整可见（不截断、不藏、不挤成零宽），模型名也仍然可见，且挪到标题行（在原因行上方）。
    const { reason, model } = row.reasonLayout
    assert.ok(reason && reason.box.width > 0 && reason.box.height > 0, `${label}：原因元素在行里可见 ${JSON.stringify(reason)}`)
    assert.ok(reason.text.includes(want.reason), `${label}：原因元素里是完整原因 ${JSON.stringify(reason.text)}`)
    assert.ok(reason.scrollWidth <= reason.clientWidth, `${label}：原因没被截断（scrollWidth ${reason.scrollWidth} <= clientWidth ${reason.clientWidth}）`)
    assert.equal(reason.truncated, false, `${label}：原因不是单行省略号写法`)
    assert.equal(reason.titleAttr, null, `${label}：原因读得全，不再靠悬停 title 补`)
    assert.ok(model && model.text.length > 0 && model.box.width > 0, `${label}：模型名仍然可见 ${JSON.stringify(model)}`)
    assert.ok(model.scrollWidth <= model.clientWidth, `${label}：模型名独占一行，不被截断（${model.scrollWidth} <= ${model.clientWidth}）`)
    assert.ok(model.box.bottom <= reason.box.top + 1, `${label}：模型名独占一行，在原因上方（模型名 bottom ${model.box.bottom}，原因 top ${reason.box.top}）`)
    // 标题行与改前同骨架：只有标题（和时间），标题吃满除时间外的整行宽——不被模型名分走。
    const title = row.reasonLayout.title
    assert.ok(title && !title.lineHasModel, `${label}：标题行里没有模型名 ${JSON.stringify(title)}`)
    assert.ok(title.clientWidth >= title.lineWidth - title.timeWidth - 8 - 1, `${label}：标题宽不小于改前（${title.clientWidth} >= 行宽 ${title.lineWidth} - 时间 ${title.timeWidth} - 间距）`)
    // 历史可查，主行不再显示次数。
    const { attempt } = row.reasonLayout
    assert.equal(attempt.reasonHasCount, false, `${label}：原因行里不含次数文字 ${JSON.stringify(attempt)}`)
    assert.equal(attempt.inReasonLine, false, `${label}：次数不在原因行 ${JSON.stringify(attempt)}`)
    assert.equal(attempt.text, null, `${label}：失败主行不列次数`)
    if (mode === 'guard') {
      assert.deepEqual(row.lead, { action: 'open-model-access', label: CHECK_MODEL }, `${label}：主「检查模型」`)
      assert.deepEqual(row.actions, [{ kind: 'retry_generation', label: RETRY }], `${label}：次「重试」（在节点外面修好原样再发）`)
    } else if (mode === 'rejected') {
      assert.deepEqual(row.lead, { action: 'switch-model', label: SWITCH }, `${label}：主「换个模型」`)
      assert.deepEqual(row.actions, [{ kind: 'retry_generation', label: RETRY_ANYWAY }], `${label}：次「仍要重试」仍是 retry_generation`)
      assert.ok(!row.buttons.includes(RETRY), `${label}：没有「重试」`)
    } else if (mode === 'ratelimit') {
      assert.equal(row.lead, null, `${label}：429 不换主动作`)
      assert.deepEqual(row.actions, [{ kind: 'retry_generation', label: RETRY }], `${label}：主「重试」`)
    } else if (mode === 'insufficient-balance') {
      assert.deepEqual(row.lead, { action: 'top-up', label: TOP_UP }, `${label}：主「去充值」`)
      assert.deepEqual(row.actions, [{ kind: 'retry_generation', label: RETRY_ANYWAY }], `${label}：次「仍要重试」`)
    } else {
      assert.equal(row.lead, null, `${label}：结果不明没有主次表的主动作`)
      assert.ok(!row.buttons.includes(SWITCH) && !row.buttons.includes(RETRY_ANYWAY) && !row.buttons.includes(RETRY), `${label}：不出「换个模型 / 仍要重试 / 重试」${JSON.stringify(row.buttons)}`)
    }
  }
}

function patchGuardHeader() {
  const { tempRoot } = JSON.parse(fs.readFileSync(path.join(env.NOMI_UI_DIR, 'state.json'), 'utf8'))
  const catalogFile = path.join(tempRoot, 'settings', 'model-catalog.json')
  const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'))
  const vendor = catalog.vendors.find((v) => v.key === 'apimart')
  assert.ok(vendor, '假服务商目录里要有 apimart 这一家')
  vendor.meta = { ...(vendor.meta ?? {}), extraHeaders: { 'X-Workspace': '工作区' } }
  fs.writeFileSync(catalogFile, `${JSON.stringify(catalog, null, 2)}\n`)
}

const shotName = (mode, surface) => `${mode}-${surface}`
const evidence = { locale, theme: options.theme, size: options.sizeName, modes: {} }

for (const mode of modes) {
  const runOut = path.join(out, mode)
  const extra = []
  if (REJECTIONS[mode]) {
    const fixture = path.join(out, `${mode}-reject.json`)
    fs.writeFileSync(fixture, JSON.stringify(REJECTIONS[mode]))
    extra.push('--vendor-reject-submit', fixture)
  }
  if (mode === 'unknown-result') extra.push('--vendor-drop-submit', '2')
  const record = { surfaces: {} }
  evidence.modes[mode] = record
  try {
    ui('up', '--vendor', 'fake-apimart', ...extra, ...walkEvidenceArgs(runOut), '--locale', locale === 'en' ? 'en' : 'zh', '--theme', options.theme, '--size', options.sizeName)
    if (mode === 'guard') patchGuardHeader()
    ui('goto', 'storyboard')

    // 镜头行
    ui('fill', `css:${SHOT_ROW} [contenteditable="true"]`, locale === 'en' ? 'Rooftop after rain, locked-off shot' : '雨后天台，固定镜头')
    ui('click', `aria:${uiText(locale, 'storyboardEditor.frame.generateAria').replace('{{index}}', '1')}`)
    await waitFailed(SHOT_ROW, `${mode} · 镜头行`)
    record.surfaces.shot = read(surfaceFacts(SHOT_ROW, EXPECT[mode].reason))
    ui('shot', shotName(mode, 'shot'))
    assertSurface(record.surfaces.shot, mode, `${mode} · 镜头行`)

    if (mode === 'guard') {
      // 「检查模型」= 打开设置里的模型接入，不弹付费确认。
      ui('click', `css:${SHOT_ROW} [data-storyboard-failure-primary] [data-decision-group] > :last-child button`)
      await expect.poll(() => read(DIALOG_OPEN), { message: '镜头行「检查模型」打开模型接入', timeout: stationTimeout({ operations: 1 }) }).toBe(true)
      assert.equal(read('!!document.querySelector(\'[data-spend-confirm-action]\')'), false, '「检查模型」不弹付费确认')
      ui('shot', shotName(mode, 'shot-model-access'))
      ui('press', 'Escape')
    }

    // 参考卡
    ui('click', 'css:[data-storyboard-add-anchor]')
    ui('fill', `css:${ANCHOR_ROW} [data-storyboard-anchor-name]`, locale === 'en' ? 'Lin Wei' : '林薇')
    ui('fill', `css:${ANCHOR_ROW} textarea`, locale === 'en' ? 'Short hair, trench coat, cold eyes' : '短发，风衣，眼神冷')
    ui('click', `css:${ANCHOR_ROW} [data-storyboard-composer-bar] [data-storyboard-generate-state]`)
    await waitFailed(ANCHOR_ROW, `${mode} · 参考卡`)
    record.surfaces.anchor = read(surfaceFacts(ANCHOR_ROW, EXPECT[mode].reason))
    ui('shot', shotName(mode, 'anchor'))
    assertSurface(record.surfaces.anchor, mode, `${mode} · 参考卡`)

    // 任务中心
    ui('click', 'css:[data-task-center-trigger="true"]')
    await expect.poll(() => read(TASK_FACTS).length, { message: `${mode} · 任务中心两条失败`, timeout: stationTimeout({ operations: 1 }) }).toBeGreaterThanOrEqual(2)
    record.surfaces.task = read(TASK_FACTS)
    record.taskPanelBox = read('(() => { const row = document.querySelector("[data-task-id]"); const panel = row && row.closest("[role=dialog]"); if (!panel) return null; const r = panel.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom } })()')
    ui('shot', shotName(mode, 'task'))
    assertTaskRows(record.surfaces.task, mode)
    const anchorName = locale === 'en' ? 'Lin Wei' : '林薇'
    const shotTask = record.surfaces.task.find((row) => !row.text.includes(anchorName))
    assert.ok(shotTask?.id, `${mode} · 任务中心找不到镜头行任务 ${JSON.stringify(record.surfaces.task)}`)
    // 重试会换新的 batch 前缀，节点 UUID 后缀保持不变。
    const shotTaskSuffix = shotTask.id.includes(':') ? shotTask.id.slice(shotTask.id.lastIndexOf(':')) : shotTask.id
    const shotTaskSelector = `[data-task-id$=${JSON.stringify(shotTaskSuffix)}]`

    if (mode === 'rejected') {
      // 模型名读得全：全目录 apimart 启用的图像 / 视频模型名（常用 61 个），在默认、重试一次后、展开历史三种状态下，
      // 被截数必须是 0（渲染宽度 <= 可用宽度且没有省略号；放不下就折行，不截）。折行的长名字行高允许多一行，上限 139。
      const { tempRoot } = JSON.parse(fs.readFileSync(path.join(env.NOMI_UI_DIR, 'state.json'), 'utf8'))
      const catalog = JSON.parse(fs.readFileSync(path.join(tempRoot, 'settings', 'model-catalog.json'), 'utf8'))
      const keys = catalog.models.filter((m) => m.vendorKey === 'apimart' && ['image', 'video'].includes(m.kind) && m.enabled).map((m) => m.modelKey)
      assert.ok(keys.length >= 20, `目录里读到启用的 apimart 图像 / 视频模型 ${keys.length} 个`)
      record.modelNameCoverage = {}
      const measureNames = (state) => {
        const res = read(`(() => {
          const row = document.querySelector(${JSON.stringify(shotTaskSelector)}); const m = row.querySelector('[data-task-model-name]')
          const original = m.textContent; const cs = getComputedStyle(m)
          const out = { available: m.clientWidth, truncated: [], maxHeight: 0, ellipsis: cs.textOverflow === 'ellipsis', original }
          for (const k of ${JSON.stringify(keys)}) {
            m.textContent = k
            const overflow = m.scrollWidth > m.clientWidth + 0.5
            if (overflow) out.truncated.push(k)
            const history = row.querySelector('[data-task-history-list]')
            out.maxHeight = Math.max(out.maxHeight, row.getBoundingClientRect().height - (history ? history.getBoundingClientRect().height : 0))
          }
          m.textContent = original
          return out
        })()`)
        record.modelNameCoverage[state] = { available: res.available, truncated: res.truncated, maxRowHeight: res.maxHeight, total: keys.length }
        record.modelNameCoverage[state].ellipsis = res.ellipsis
      }
      measureNames('default')

      // 重试一次后仍可展开历史，原因整行显示。
      ui('click', `css:${shotTaskSelector} [data-task-action="retry_generation"]`)
      await expect.poll(() => {
        if (read('!!document.querySelector(\'[data-spend-confirm-action="confirm"]\')')) ui('click', 'css:[data-spend-confirm-action="confirm"]')
        return read(`!!document.querySelector(${JSON.stringify(`${shotTaskSelector}:has([data-task-history-toggle]) [data-task-action="retry_generation"]`)})`)
      }, { message: `${mode} · 重试一次后出现历史入口`, timeout: stationTimeout({ operations: 4 }) }).toBe(true)
      record.afterRetry = read(`(() => { const r = document.querySelector(${JSON.stringify(shotTaskSelector)}); const a = r.querySelector('[data-task-attempt-count]'); return { height: r.getBoundingClientRect().height, attempt: a?.innerText ?? null, text: r.innerText } })()`)
      assert.ok(record.afterRetry.height <= 123, `${mode}：重试一次后行高 ≤ 改前的 123（${record.afterRetry.height}）`)
      assert.equal(record.afterRetry.attempt, null, `${mode}：重试后失败主行仍不显示次数`)
      assert.ok(record.afterRetry.text.includes(RETRY_ANYWAY), `${mode}：重试后「仍要重试」还在 ${JSON.stringify(record.afterRetry.text)}`)
      ui('shot', shotName(mode, 'task-after-retry'))
      measureNames('after-retry')
      ui('click', 'css:[data-task-history-toggle] >> nth=0')
      await expect.poll(() => read('document.querySelectorAll("[data-task-history-item]").length'), { message: `${mode} · 重试记录展开`, timeout: stationTimeout({ operations: 1 }) }).toBeGreaterThanOrEqual(1)
      record.history = read(`[...document.querySelectorAll('[data-task-history-item]')].map((i) => { const t = [...i.querySelectorAll('span')].find((e) => e.innerText.includes(${JSON.stringify(EXPECT[mode].reason)})); return { text: i.innerText, reason: t ? { sw: t.scrollWidth, cw: t.clientWidth, ellipsis: getComputedStyle(t).textOverflow === 'ellipsis' } : null } })`)
      for (const item of record.history) {
        assert.ok(item.text.includes(EXPECT[mode].reason), `${mode}：重试记录里是完整原因 ${JSON.stringify(item)}`)
        assert.ok(item.reason && item.reason.ellipsis === false && item.reason.sw <= item.reason.cw, `${mode}：重试记录里的原因整行显示、不截断 ${JSON.stringify(item)}`)
      }
      measureNames('history-open')
      if (options.sizeName !== '700x720') {
        for (const [state, c] of Object.entries(record.modelNameCoverage)) {
          assert.deepEqual(c.truncated, [], `${mode} · ${state}：模型名被截的必须是 0（可用宽 ${c.available}，共 ${c.total} 个）`)
        }
        for (const [state, c] of Object.entries(record.modelNameCoverage)) {
          assert.equal(c.ellipsis, false, `${mode} · ${state}：模型名不是省略号写法`)
          assert.ok(c.maxRowHeight <= 139, `${mode} · ${state}：最长模型名折行后行高 ≤ 139（${c.maxRowHeight}）`)
        }
      }
      ui('shot', shotName(mode, 'task-history-open'))
    }

    if (mode === 'guard') {
      // 任务中心「检查模型」：打开模型接入；收起后到画布看节点卡。
      ui('click', `css:${shotTaskSelector} [data-task-lead="open-model-access"]`)
      await expect.poll(() => read(DIALOG_OPEN), { message: '任务中心「检查模型」打开模型接入', timeout: stationTimeout({ operations: 2 }) }).toBe(true)
      ui('shot', shotName(mode, 'task-model-access'))
      ui('press', 'Escape')
      ui('goto', 'canvas')
      // 节点卡（参照）：失败条读请求头那一句，主「检查模型」。
      record.nodeCard = read(`(() => { const card = document.querySelector('[data-model-access-entry][role="alert"]'); const footer = card && card.querySelector('[data-board="retired.fail-footer-overflow"]'); const node = card && (card.closest('.react-flow__node') ?? card); const r = node && node.getBoundingClientRect(); return card ? { box: { left: r.left, right: r.right, top: r.top - 40, bottom: r.bottom }, aria: card.getAttribute('aria-label') || '', text: card.innerText, buttons: footer ? [...footer.querySelectorAll('button')].map((b) => (b.innerText || b.getAttribute('aria-label') || '').trim()).filter(Boolean) : [] } : null })()`)
      ui('shot', shotName(mode, 'node-card'))
      assert.ok(record.nodeCard && record.nodeCard.aria.includes(EXPECT.guard.reason), `节点卡标题读 T1：${JSON.stringify(record.nodeCard)}`)
      assert.equal(record.nodeCard.buttons.at(-1), CHECK_MODEL, '节点卡主钮是「检查模型」（次钮按卡宽收进「⋯」）')
    }
  } finally {
    ui('down')
  }
  // 金丝雀：守卫那组一笔提交都没出本机；其余组都真打到了本机假服务商（是它拒的 / 它没回话，不是本机拦的）。零外网。
  const hits = JSON.parse(fs.readFileSync(path.join(runOut, 'vendor-requests.json'), 'utf8'))
  record.submits = hits.filter((hit) => hit.method === 'POST' && /\/generations$/.test(hit.url)).length
  if (mode === 'guard') assert.equal(record.submits, 0, 'guard：提交在本机就被拦下，假服务商一笔都没收到')
  else assert.ok(record.submits >= 2, `${mode}：镜头行与参考卡的提交都真打到了本机假服务商（收到 ${record.submits} 笔）`)
  const network = fs.readFileSync(path.join(runOut, 'network.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
  assert.equal(network.filter((entry) => entry.kind === 'allowed-request' && !['127.0.0.1', 'localhost', '::1'].includes(new URL(entry.url).hostname)).length, 0, `${mode}：零外网`)
  console.log(`✓ ${mode}：镜头行 / 参考卡 / 任务中心读回同一份主次（假服务商收到提交 ${record.submits} 笔）`)
}
fs.writeFileSync(path.join(out, 'facts.json'), `${JSON.stringify(evidence, null, 2)}\n`)
console.log(`✓ failure-actions-one-table (${locale}, ${options.theme}, ${options.sizeName}, ${modes.join('+')}); evidence: ${out}`)
