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
  datedDebtContext,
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

test('过期的照旧算过期（门岗据此判红，这里不降级成警告）', () => {
  const upcoming = upcomingDatedDebts(collectDatedDebts(OLD_CASE), '2026-12-16')
  assert.equal(upcoming.length, 5)
  assert.ok(upcoming.every((debt) => debt.state === 'expired' && debt.daysLeft === -1))
})

test('collectDatedDebts：自研债基线也算进来；缺登记不炸', () => {
  const debts = collectDatedDebts({
    frameworkBaseline: { debt: [{ identity: 'xyflow-react/internal-store-lookups/x::src/a.ts', hits: 1, plan: 'docs/p.md', due: '2027-01-15' }] },
  })
  assert.deepEqual(debts, [{ gate: 'check:framework-boundary', kind: '自研债', id: 'xyflow-react/internal-store-lookups/x::src/a.ts',
    due: '2027-01-15', owner: 'docs/p.md', source: 'scripts/framework-boundary-baseline.json', scope: ['docs/p.md', 'src/a.ts'] }])
  assert.deepEqual(collectDatedDebts(), [])
})

test('describeDue：三种说法', () => {
  assert.equal(describeDue('2026-12-15', 14), '14 天后（2026-12-15）到期')
  assert.equal(describeDue('2026-12-15', 0), '今天（2026-12-15）到期')
  assert.equal(describeDue('2026-12-15', -1), '已于 2026-12-15 到期（过了 1 天）')
})

test('todayUtc：DATED_DEBT_TODAY 可回放某一天；乱写直接抛错，不悄悄退回当天', () => {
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

test('合并前扫描那一段：列出 14 天内到期的、点名哪道门岗会红；没有就一行「没有」；读坏了只警告不抛', () => {
  const root = makeTempDir('dated-debts-')
  try {
    writeRegistry(root, OLD_CASE.frameworkRegistry)
    const lines = dueSoonReportLines(root, '2026-12-01')
    assert.match(lines[0], new RegExp(`^⚠️ \\${DUE_SOON_TAG.slice(0, -1)}\\] 4 笔`))
    assert.ok(lines.some((line) => line.includes('14 天后（2026-12-15）到期 · 参考实现对照 xyflow-react · 过期红在 check:framework-boundary')))
    assert.ok(lines.some((line) => line.includes('接触面字段 xyflow-react/ReactFlowProps.onError · 过期红在 check:framework-surface')))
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

test('四类登记逐笔判归属，目录分段、文档、例外和写口均不能遗漏', () => {
  const snapshot = structuredClone(OLD_CASE)
  const [framework] = snapshot.frameworkRegistry.frameworks
  framework.capabilities = [{ scope: ['app/lib/'] }]
  framework.surface.scope = ['app/view']
  snapshot.frameworkBaseline.debt.push({ identity: 'sdk/cap/rule::app/core.ts', due: '2026-12-15', plan: 'docs/plan.md' })
  Object.assign(snapshot.concepts[0], {
    owner: { path: 'app/owner.ts' }, write_api: [{ path: 'app/write.ts' }], allowed_consumers: ['app/read.ts'],
  })
  const debts = collectDatedDebts(snapshot)
  const judge = (debt, ...changedFiles) => assessDebt(debt, '2026-12-16', { label: 'pull_request', changedFiles })
  assert.equal(debts.length, 6)
  for (const debt of debts) {
    assert.match(judge(debt, 'app/viewer/a.ts', 'app/core.tsx').warning, /已过期.*未触及.*不阻断/)
    assert.match(judge(debt, debt.source).error, /触及/)
    assert.match(judge(debt).error, /无可核对/)
    assert.ok(assessDebt(debt, '2026-12-16').error)
    assert.ok(assessDebt(debt, '2026-12-16', { label: 'schedule', changedFiles: ['docs/free.md'] }).error)
    assert.equal(judge(debt, 'docs/other.md').state, 'expired')
  }
  const blocked = (file) => debts.filter((debt) => judge(debt, 'docs/a.md', file).error).map((debt) => debt.kind)
  assert.deepEqual(blocked('app/view/ReactFlow.tsx'), ['参考实现对照', '接触面字段', '接触面字段', '接触面字段'])
  for (const file of ['app/lib/a.ts', snapshot.frameworkRegistry.referenceConformanceDebt[0].doc]) {
    assert.deepEqual(blocked(file), ['参考实现对照'])
  }
  for (const file of ['app/core.ts', 'docs/plan.md']) assert.deepEqual(blocked(file), ['自研债'])
  for (const file of ['app/owner.ts', 'app/write.ts', 'app/read.ts', 'electron/spendGrant.ts']) {
    assert.deepEqual(blocked(file), ['概念例外'])
  }
})

test('未知归属、残缺登记、错误日期、非仓库不能产生无关警告', (t) => {
  const context = { label: 'pull_request', changedFiles: ['docs/free.md'] }
  const broken = structuredClone(OLD_CASE)
  broken.frameworkRegistry.frameworks[0].surface.scope = ['app/', '../outside']
  broken.frameworkRegistry.referenceConformanceDebt.push({ id: 'inventory-only', doc: 'docs/other.md', due: '2026-12-15' })
  broken.frameworkBaseline.debt.push({ identity: 'unknown::', plan: 'docs/demo.md', due: '2026-12-15' })
  for (const debt of collectDatedDebts(broken)) {
    assert.match(assessDebt(debt, '2026-12-16', context).error, /无法确定归属/)
    assert.match(assessDebt({ ...debt, due: '2026-02-30' }, '2026-12-16', context).error, /YYYY-MM-DD/)
  }
  broken.frameworkRegistry.frameworks[0].surface.scope = 'app'
  broken.frameworkRegistry.frameworks[0].capabilities = [{ scope: ['app/lib/'] }]
  assert.match(assessDebt(collectDatedDebts(broken)[0], '2026-12-16', context).error, /无法确定归属/)
  const dir = makeTempDir('dated-debt-no-git-')
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const noGit = datedDebtContext(dir, { GITHUB_EVENT_NAME: 'pull_request', ROOT_CAUSE_BASE_REF: 'HEAD' })
  assert.ok(noGit.reason)
  assert.ok(assessDebt({ due: '2026-12-15', source: 'docs/reg.json', scope: ['app/'] }, '2026-12-16', noGit).error)
})
