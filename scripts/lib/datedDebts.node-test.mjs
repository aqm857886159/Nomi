// scripts/lib/datedDebts.mjs 的测试：带日期欠账的唯一读法。
// 旧案 = 2026-12-15 同一天到期、把 main 打红的三笔（xyflow 参考实现对照、ReactFlowProps 三格、legacy-spend-ports），
// 形状照真实登记抄（不读真仓库的存量——门岗自己的测试只测得到今天的存量，就测不到明天新增一条会不会出声）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { makeTempDir } from '../_test-temp.mjs'
import {
  assessDebt,
  collectDatedDebts,
  describeDue,
  DUE_SOON_TAG,
  DUE_SOON_WINDOW_DAYS,
  dueSoonReportLines,
  dueStatus,
  isDueDate,
  todayUtc,
  upcomingDatedDebts,
} from './datedDebts.mjs'

/** 2026-12-15 那天 main 红之前，三本登记里的那三类欠账（字段名与形状同真实登记）。 */
const OLD_CASE = {
  frameworkRegistry: {
    referenceConformanceDebt: [
      { id: 'xyflow-react', doc: 'docs/research/2026-10-07-xyflow-reference-implementation-conformance.md', due: '2026-12-15', plan: 'docs/plan/2026-10-01-tech-stack-line-0.24.md', why: '九层从没并排摆过' },
    ],
    frameworks: [{
      id: 'xyflow-react',
      surface: { sources: [{ types: [{ name: 'ReactFlowProps', fields: {
        onError: { verdict: 'debt', owner: '阶段 · 画布可观测性', due: '2026-12-15', why: '没接' },
        forceColorMode: { verdict: 'debt', owner: '画布交互 · 光暗双模式', due: '2026-12-15', why: '没接' },
        ariaLabelConfig: { verdict: 'debt', owner: 'i18n · 内核自带无障碍文案', due: '2026-12-15', why: '没接' },
        fitView: { verdict: 'derived', at: 'src/x.tsx:1' },
      } }] }] },
    }],
  },
  frameworkBaseline: { debt: [] },
  concepts: [{
    subject: 'spend.pending-identity',
    name: '付费确认身份（待收敛）',
    exception_deadlines: [{ id: 'legacy-spend-ports', due: '2026-12-15', paths: ['electron/spendGrant.ts'], reason: '附属付费口迁进 Run 是 0.25 的活' }],
  }],
}

/** 旧案在 12-01（到期前 14 天）用给定窗口跑一遍，是否五笔全出声。 */
function oldCaseWarnsOnDecember1(windowDays) {
  const upcoming = upcomingDatedDebts(collectDatedDebts(OLD_CASE), '2026-12-01', { windowDays })
  return upcoming.length === 5 && upcoming.every((debt) => debt.state === 'due-soon' && debt.daysLeft === 14)
}

test('dueStatus：过期 / 14 天内（含今天、含第 14 天）/ 更远 / 形状不对', () => {
  assert.deepEqual(dueStatus('2026-12-15', '2026-12-16'), { state: 'expired', daysLeft: -1 })
  assert.deepEqual(dueStatus('2026-12-15', '2026-12-15'), { state: 'due-soon', daysLeft: 0 })
  assert.deepEqual(dueStatus('2026-12-15', '2026-12-01'), { state: 'due-soon', daysLeft: 14 })
  assert.deepEqual(dueStatus('2026-12-15', '2026-11-30'), { state: 'ok', daysLeft: 15 })
  assert.deepEqual(dueStatus('下周', '2026-12-01'), { state: 'invalid', daysLeft: null })
  assert.deepEqual(dueStatus('2026-02-30', '2026-02-01'), { state: 'invalid', daysLeft: null })
  assert.deepEqual(dueStatus(undefined, '2026-02-01'), { state: 'invalid', daysLeft: null })
  // 跨年、跨夏令时都按 UTC 日历日算
  assert.equal(dueStatus('2027-01-05', '2026-12-26').daysLeft, 10)
  assert.equal(dueStatus('2026-03-30', '2026-03-28').daysLeft, 2)
})

test('旧案：12-15 到期的三类五笔，12-01 跑就全部出警告（main 12-16 红之前两周就该看见）', () => {
  assert.equal(oldCaseWarnsOnDecember1(DUE_SOON_WINDOW_DAYS), true)
  const upcoming = upcomingDatedDebts(collectDatedDebts(OLD_CASE), '2026-12-01')
  assert.deepEqual(upcoming.map((debt) => `${debt.gate} ${debt.id}`), [
    'check:concept-owners spend.pending-identity#legacy-spend-ports',
    'check:framework-boundary xyflow-react',
    'check:framework-surface xyflow-react/ReactFlowProps.ariaLabelConfig',
    'check:framework-surface xyflow-react/ReactFlowProps.forceColorMode',
    'check:framework-surface xyflow-react/ReactFlowProps.onError',
  ])
})

test('反证：窗口设成 0 天，旧案那条就不出声了（这条用例存在的意义——窗口不是摆设）', () => {
  assert.equal(oldCaseWarnsOnDecember1(0), false)
  assert.deepEqual(upcomingDatedDebts(collectDatedDebts(OLD_CASE), '2026-12-01', { windowDays: 0 }), [])
})

test('正例：30 天外的不出警告；derived 等真裁决不算欠账', () => {
  const far = upcomingDatedDebts(collectDatedDebts(OLD_CASE), '2026-11-15')
  assert.deepEqual(far, [])
  assert.equal(collectDatedDebts(OLD_CASE).some((debt) => debt.id.endsWith('.fitView')), false)
})

test('过期的照旧算过期（保持日期事实）', () => {
  const upcoming = upcomingDatedDebts(collectDatedDebts(OLD_CASE), '2026-12-16')
  assert.equal(upcoming.length, 5)
  assert.ok(upcoming.every((debt) => debt.state === 'expired' && debt.daysLeft === -1))
})

test('collectDatedDebts：自研债基线也算进来；缺登记不炸', () => {
  const debts = collectDatedDebts({
    frameworkBaseline: { debt: [{ identity: 'xyflow-react/internal-store-lookups/x::src/a.ts', hits: 1, plan: 'docs/p.md', due: '2027-01-15' }] },
  })
  assert.deepEqual(debts, [{ gate: 'check:framework-boundary', kind: '自研债', id: 'xyflow-react/internal-store-lookups/x::src/a.ts',
    due: '2027-01-15', owner: 'docs/p.md', source: 'scripts/framework-boundary-baseline.json' }])
  assert.deepEqual(collectDatedDebts(), [])
})

test('describeDue：三种说法', () => {
  assert.equal(describeDue('2026-12-15', 14), '14 天后（2026-12-15）到期')
  assert.equal(describeDue('2026-12-15', 0), '今天（2026-12-15）到期')
  assert.equal(describeDue('2026-12-15', -1), '已于 2026-12-15 到期（过了 1 天）')
})

test('todayUtc：DATED_DEBT_TODAY 可固定某一天；乱写直接抛错，不悄悄退回当天', () => {
  assert.equal(todayUtc({ DATED_DEBT_TODAY: '2026-12-01' }), '2026-12-01')
  assert.equal(todayUtc({}, new Date('2026-12-16T23:59:59Z')), '2026-12-16')
  assert.throws(() => todayUtc({ DATED_DEBT_TODAY: '12/01' }), /YYYY-MM-DD/)
  assert.equal(isDueDate('2026-12-01'), true)
})

function writeRegistry(root, value) {
  const file = path.join(root, 'docs/engineering/framework-boundaries.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
}

test('合并前扫描那一段：列出 14 天内到期的、点名主人和到期日；没有就一行「没有」；读坏了只警告不抛', () => {
  const root = makeTempDir('dated-debts-')
  try {
    writeRegistry(root, OLD_CASE.frameworkRegistry)
    const lines = dueSoonReportLines(root, '2026-12-01')
    assert.match(lines[0], new RegExp(`^⚠️ \\${DUE_SOON_TAG.slice(0, -1)}\\] 4 笔`))
    assert.ok(lines.some((line) => line.includes('参考实现对照 xyflow-react：14 天后（2026-12-15）到期')))
    assert.ok(lines.some((line) => line.includes('owner 阶段 · 画布可观测性')))
    assert.ok(lines.every((line) => !line.startsWith('结论')))

    assert.deepEqual(dueSoonReportLines(root, '2026-11-01'), [`· ${DUE_SOON_TAG} 没有（今天 2026-11-01）`])

    writeRegistry(root, '{ 坏了')
    const broken = dueSoonReportLines(root, '2026-12-01')
    assert.equal(broken.length, 1)
    assert.match(broken[0], /^⚠️ .*读不到欠账登记.*不影响本次结论/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('同一份旧案跨日只变提醒，非法日期始终报错', () => {
  for (const debt of collectDatedDebts(OLD_CASE)) {
    for (const [today, tag] of [['2026-12-15', DUE_SOON_TAG], ['2026-12-16', '[已过期]']]) {
      const result = assessDebt(debt, today)
      assert.equal(result.error, undefined)
      assert.ok(result.warning.startsWith(tag))
      for (const part of [debt.id, debt.kind, debt.due, debt.source, debt.owner]) assert.ok(result.warning.includes(part))
    }
    assert.match(assessDebt({ ...debt, due: '2026-02-30' }, '2026-12-16').error, /YYYY-MM-DD/)
  }
})
