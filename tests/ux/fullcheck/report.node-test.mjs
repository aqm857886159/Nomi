// 汇总口径的单测：第二段的「背后有弹层」「scan / popups 不点」不进没到达，请求失败单列，第一段 / 第二段按原因逐类并排。
//   node --test tests/ux/fullcheck/report.node-test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { cleanupTestTemp, makeTempDir } from '../../../scripts/_test-temp.mjs'
import { buildAxeRunOptions, mapAxeViolations } from './cdp.mjs'
import {
  axeIssueKey,
  compareWorld,
  formatAxeMarkdown,
  isUnreached,
  onlyBehindLayer,
  problemClasses,
  stepName,
  summarizeAxeScreens,
  summarizeWorld,
} from './report.mjs'

const require = createRequire(import.meta.url)
const axeCoreSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')

async function runRealAxeInDom(html) {
  const dom = new JSDOM(`<!doctype html><html lang="zh-CN"><head><title>Nomi</title></head><body>${html}</body></html>`, {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  try {
    dom.window.eval(axeCoreSource)
    const results = await dom.window.axe.run(dom.window.document, buildAxeRunOptions({ realBrowser: false }))
    return mapAxeViolations(results.violations)
  } finally {
    dom.window.close()
  }
}

const writeRows = (dir, rows) => {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'explore.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n') + '\n')
}

// 第一段的形状：弹层开着时底下的控件记成「被挡住」，算没到达。
const stage1Rows = [
  { screen: 'spend-confirm', key: 'a', reached: true, clicked: true, verdict: 'alive' },
  { screen: 'spend-confirm', key: 'b', reached: false, unreached: '被挡住' },
  { screen: 'spend-confirm', key: 'c', reached: false, unreached: '被挡住' },
  { screen: 'creation', key: 'd', reached: false, unreached: 'snap 里没有（回到这一屏后它不见了）' },
]
// 第二段同一屏：底下的两个记「背后有弹层」，scan 模式不点的一行，一行点了 404。
const stage2Rows = [
  { screen: 'spend-confirm', key: 'a', reached: true, clicked: true, verdict: 'alive', netFailures: [{ method: 'GET', url: 'https://x.test/v1/models', status: 404 }] },
  { screen: 'spend-confirm', key: 'b', reached: null, scope: 'behind-layer', behind: 'dialog' },
  { screen: 'spend-confirm', key: 'c', reached: null, scope: 'behind-layer', behind: 'dialog' },
  { screen: 'creation', key: 'd', reached: true, clicked: false, skip: 'scan：只扫不点' },
  { screen: 'creation', key: 'e', reached: false, unreached: '在滚动区外（要滚动才看得见）' },
]

test('背后有弹层不算没到达、不出问题类；scan 不点的不算跳过的风险项', () => {
  assert.equal(isUnreached(stage2Rows[1]), false)
  assert.deepEqual(problemClasses(stage2Rows[1]), [])
  assert.deepEqual(problemClasses(stage2Rows[0]), ['点了有请求失败'])
  const root = makeTempDir('fullcheck-report-')
  try {
    writeRows(path.join(root, 'w'), stage2Rows)
    const { summary } = summarizeWorld(path.join(root, 'w'))
    assert.equal(summary.behindLayer, 2)
    assert.equal(summary.unreached, 1)
    assert.deepEqual(summary.unreachedByReason, { 在滚动区外: 1 })
    assert.equal(summary.modeSkipped, 1)
    assert.deepEqual(summary.skipped, {})
    assert.deepEqual(summary.netFailures.byStatus, { 404: 1 })
    assert.equal(summary.netFailures.samples[0].url, 'https://x.test/v1/models')
  } finally {
    cleanupTestTemp(root)
  }
})

test('第一段 / 第二段逐类并排：被挡住从 2 到 0、背后有弹层 0 到 2，新原因也列出来', () => {
  const root = makeTempDir('fullcheck-report-cmp-')
  try {
    writeRows(path.join(root, 's1'), stage1Rows)
    writeRows(path.join(root, 's2'), stage2Rows)
    const cmp = compareWorld(summarizeWorld(path.join(root, 's1')).summary, summarizeWorld(path.join(root, 's2')).summary)
    assert.deepEqual(cmp.byReason['被挡住'], { stage1: 2, stage2: 0 })
    assert.deepEqual(cmp.byReason['snap 里没有'], { stage1: 1, stage2: 0 })
    assert.deepEqual(cmp.byReason['在滚动区外'], { stage1: 0, stage2: 1 })
    assert.deepEqual(cmp.byDetail['snap 里没有（回到这一屏后它不见了）'], { stage1: 1, stage2: 0 })
    assert.deepEqual(cmp.unreached, { stage1: 3, stage2: 1 })
    assert.deepEqual(cmp.behindLayer, { stage1: 0, stage2: 2 })
  } finally {
    cleanupTestTemp(root)
  }
})

test('只在弹层背后出现过的控件单独数：别的屏上量到过的不算，一次也没量到的才算', () => {
  const rows = [
    { screen: 'a', key: 'a | button:导出#1', tag: 'button', label: '导出', reached: true, clicked: true },
    { screen: 'b', key: 'b | button:导出#1', tag: 'button', label: '导出', reached: null, scope: 'behind-layer' },
    { screen: 'b', key: 'b | button:时间轴#1', tag: 'button', label: '时间轴', reached: null, scope: 'behind-layer' },
    { screen: 'c', key: 'c | button:时间轴#1', tag: 'button', label: '时间轴', reached: null, scope: 'behind-layer' },
  ]
  assert.deepEqual(onlyBehindLayer(rows), ['button|时间轴'])
  assert.deepEqual(onlyBehindLayer(rows.filter((row) => row.label !== '时间轴')), [])
})

test('v2 步骤名：字符串 id、对象 id、缺口、选择器、钩子、词典键都能叫出名字', () => {
  assert.equal(stepName('canvas.x'), 'canvas.x')
  assert.equal(stepName({ id: 'canvas.y', regoto: false }), 'canvas.y')
  assert.equal(stepName({ gap: 'needs-real-key' }), 'needs-real-key')
  assert.equal(stepName({ find: { selector: '[data-clip-id]' }, kind: 'state' }), '[data-clip-id]')
  assert.equal(stepName({ find: { hook: 'data-tier=direct' } }), 'data-tier=direct')
  assert.equal(stepName({ find: { uiKey: ['a.b', 'c.d'] } }), 'a.b|c.d')
})

test('axe 读屏口径：颜色对比度只在真浏览器里开，离线 DOM 显式关掉 color-contrast', () => {
  assert.deepEqual(buildAxeRunOptions({ realBrowser: true }), { resultTypes: ['violations'] })
  assert.deepEqual(buildAxeRunOptions({ realBrowser: false }), {
    resultTypes: ['violations'],
    rules: { 'color-contrast': { enabled: false } },
  })
})

test('axe 读屏正例与红例：有名字的按钮 0 新严重问题；故意去掉按钮名字后被抓出并按屏一行点名', async () => {
  // 正例：图标按钮带 aria-label、文字按钮带可读文本 → 0 新严重问题
  const cleanViolations = await runRealAxeInDom(`
    <main>
      <button type="button" data-testid="export-video-btn" aria-label="导出视频">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h12v12H2z"/></svg>
      </button>
      <button type="button" data-testid="generate-btn">立即生成</button>
    </main>
  `)
  const greenSummary = summarizeAxeScreens([
    { cell: 'zh-light-1100', world: 'connected', screen: 'export', reached: true, violations: cleanViolations },
  ])
  assert.equal(greenSummary.pass, true)
  assert.equal(greenSummary.screens, 1)
  assert.equal(greenSummary.newSeriousCount, 0)
  assert.equal(greenSummary.unnamedButtons.length, 0)
  assert.match(greenSummary.perScreen[0].line, /zh-light-1100\/connected\/export \| ✅ 0 新严重/)

  // 红例：故意去掉 export-video-btn 的 aria-label 名字 → axe 抓出 critical 的 button-name 并点名该屏该按钮
  const brokenViolations = await runRealAxeInDom(`
    <main>
      <button type="button" data-testid="export-video-btn">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h12v12H2z"/></svg>
      </button>
      <button type="button" data-testid="generate-btn">立即生成</button>
    </main>
  `)
  const redSummary = summarizeAxeScreens([
    { cell: 'zh-light-1100', world: 'connected', screen: 'export', reached: true, violations: cleanViolations },
    { cell: 'zh-light-1100', world: 'connected', screen: 'canvas-node', reached: true, violations: brokenViolations },
  ])
  assert.equal(redSummary.pass, false)
  assert.equal(redSummary.screens, 2)
  assert.equal(redSummary.newSeriousCount, 1)
  assert.equal(redSummary.unnamedButtons.length, 1)
  assert.equal(redSummary.unnamedButtons[0].screen, 'canvas-node')
  assert.equal(redSummary.unnamedButtons[0].ruleId, 'button-name')
  assert.match(redSummary.unnamedButtons[0].selector, /export-video-btn/)
  assert.match(redSummary.perScreen[1].line, /canvas-node \| ❌ 新严重 1/)
  assert.match(redSummary.perScreen[1].line, /export-video-btn/)

  const md = formatAxeMarkdown(redSummary)
  assert.match(md, /新冒出来的严重问题 1 个/)
  assert.match(md, /zh-light-1100\/connected\/canvas-node/)
  assert.match(md, /export-video-btn/)
})

test('axe 基线与 screens.jsonl 兼容：旧基线不误拦新绿屏，但同一屏新增另一颗无名按钮照抓', () => {
  const root = makeTempDir('fullcheck-axe-world-')
  try {
    const worldDir = path.join(root, 'connected')
    fs.mkdirSync(worldDir, { recursive: true })
    writeRows(worldDir, [{ screen: 'library', key: 'library | button:新建#1', reached: true, clicked: false, skip: 'scan 档：只扫不点' }])
    fs.writeFileSync(path.join(worldDir, 'screens.jsonl'), [
      JSON.stringify({
        world: 'connected',
        screen: 'library',
        reached: true,
        axe: {
          violations: [
            {
              id: 'button-name',
              impact: 'critical',
              nodes: 2,
              help: 'Buttons must have discernible text',
              nodeDetails: [
                { selector: '[data-testid="known-legacy-btn"]', html: '<button data-testid="known-legacy-btn"></button>' },
                { selector: '[data-testid="newly-broken-btn"]', html: '<button data-testid="newly-broken-btn"></button>' },
              ],
            },
          ],
        },
      }),
      JSON.stringify({ world: 'connected', screen: 'library', finished: true, ms: 120, mode: 'scan' }),
    ].join('\n') + '\n')

    const knownKey = axeIssueKey({ cell: 'zh-light-1100', world: 'connected', screen: 'library', ruleId: 'button-name', selector: '[data-testid="known-legacy-btn"]' })
    const { summary } = summarizeWorld(worldDir, { axeBaseline: [knownKey], cell: 'zh-light-1100', world: 'connected' })
    assert.equal(summary.axe.screens, 1)
    assert.equal(summary.axe.seriousCount, 2)
    assert.equal(summary.axe.newSeriousCount, 1)
    assert.equal(summary.axe.pass, false)
    assert.equal(summary.axe.newUnnamedButtons.length, 1)
    assert.equal(summary.axe.newUnnamedButtons[0].selector, '[data-testid="newly-broken-btn"]')
  } finally {
    cleanupTestTemp(root)
  }
})

test('mapAxeViolations 不截断超过 10 个的严重违规节点，第 11 个新增无名按钮仍被基线对比抓出', () => {
  const nodes = Array.from({ length: 12 }, (_, idx) => ({
    target: [`[data-testid="btn-${idx + 1}"]`],
    html: `<button data-testid="btn-${idx + 1}"></button>`,
    failureSummary: 'Fix element name',
  }))
  const mapped = mapAxeViolations([{ id: 'button-name', impact: 'critical', help: 'Buttons must have discernible text', nodes }])
  assert.equal(mapped[0].nodes, 12)
  assert.equal(mapped[0].nodeDetails.length, 12)

  // 前 10 个在基线里，第 11、12 个是新增严重问题：绝不能因为截成 10 条而放过
  const baseline = Array.from({ length: 10 }, (_, idx) =>
    axeIssueKey({ cell: 'zh-light-1100', world: 'connected', screen: 'canvas', ruleId: 'button-name', selector: `[data-testid="btn-${idx + 1}"]` }),
  )
  const summary = summarizeAxeScreens(
    [{ cell: 'zh-light-1100', world: 'connected', screen: 'canvas', reached: true, violations: mapped }],
    { baseline },
  )
  assert.equal(summary.pass, false)
  assert.equal(summary.seriousCount, 12)
  assert.equal(summary.newSeriousCount, 2)
  assert.deepEqual(summary.newUnnamedButtons.map((b) => b.selector), ['[data-testid="btn-11"]', '[data-testid="btn-12"]'])
})
