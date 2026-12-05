// 汇总口径的单测：第二段的「背后有弹层」「scan / popups 不点」不进没到达，请求失败单列，第一段 / 第二段按原因逐类并排。
//   node --test tests/ux/fullcheck/report.node-test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { cleanupTestTemp, makeTempDir } from '../../../scripts/_test-temp.mjs'
import { compareWorld, isUnreached, onlyBehindLayer, problemClasses, stepName, summarizeWorld } from './report.mjs'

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
