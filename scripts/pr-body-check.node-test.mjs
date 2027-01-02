// 「PR Body」检查结论的读法（scripts/lib/prBodyCheck.mjs）：合并前扫描靠它决定放不放行。
// 形状来自真实的 `gh pr view --json statusCheckRollup`（2026-11-07 草稿 PR 实测）：同一个 head 上同名检查可以有好几条
// （opened → edited → edited，旧的被并发组取消），排队中的那条 startedAt 是 0001-01-01。
import assert from 'node:assert/strict'
import test from 'node:test'

import { PR_BODY_CHECK_NAME, PR_BODY_WORKFLOW_NAME, prBodyCheckVerdict, reportPrBodyCheckRun } from './lib/prBodyCheck.mjs'

const QUEUED_AT = '0001-01-01T00:00:00Z'
const run = (overrides = {}) => ({
  __typename: 'CheckRun',
  name: PR_BODY_CHECK_NAME,
  workflowName: PR_BODY_WORKFLOW_NAME,
  status: 'COMPLETED',
  conclusion: 'SUCCESS',
  startedAt: '2026-11-07T03:00:00Z',
  completedAt: '2026-11-07T03:00:20Z',
  detailsUrl: 'https://github.com/o/r/actions/runs/1/job/2',
  ...overrides,
})
const qualityGate = { __typename: 'CheckRun', name: 'Quality Gate', workflowName: 'Quality Gate', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: '2026-11-07T03:00:00Z', completedAt: '2026-11-07T03:20:00Z' }
const later = { startedAt: '2026-11-07T03:05:00Z', completedAt: '2026-11-07T03:05:20Z' }

test('green only when the latest PR Body run on the head is SUCCESS', () => {
  assert.equal(prBodyCheckVerdict([qualityGate, run()]).state, 'success')
  assert.equal(prBodyCheckVerdict([qualityGate, run()]).ok, true)
  // 先红后绿：改完正文自动重判绿了 = 放行（这正是拆出来的目的）
  assert.equal(prBodyCheckVerdict([run({ conclusion: 'FAILURE' }), run(later)]).ok, true)
  // 先绿后红：正文又改坏了 = 拒，不能拿旧绿灯放行
  const regressed = prBodyCheckVerdict([run(), run({ ...later, conclusion: 'FAILURE' })])
  assert.equal(regressed.ok, false)
  assert.equal(regressed.state, 'failure')
  assert.match(regressed.line, /FAILURE/)
  assert.match(regressed.line, /actions\/runs\/1/)
  // 列表里的先后不算数，按完成时间
  assert.equal(prBodyCheckVerdict([run({ ...later, conclusion: 'FAILURE' }), run()]).ok, false)
})

test('a run that has not finished blocks even when an older run is green (queued runs carry a fake start time)', () => {
  for (const pending of [
    run({ ...later, status: 'IN_PROGRESS', conclusion: '', completedAt: QUEUED_AT }),
    run({ status: 'QUEUED', conclusion: '', startedAt: QUEUED_AT, completedAt: QUEUED_AT }),
    run({ status: 'PENDING', conclusion: null, startedAt: null, completedAt: null }),
  ]) {
    const verdict = prBodyCheckVerdict([run(), pending])
    assert.equal(verdict.ok, false)
    assert.equal(verdict.state, 'pending')
    assert.match(verdict.line, /等非作者核对|还在/)
  }
})

test('cancelled, timed out, skipped or failed latest runs all block, each with its conclusion named', () => {
  for (const conclusion of ['FAILURE', 'CANCELLED', 'TIMED_OUT', 'SKIPPED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'NEUTRAL', '']) {
    const verdict = prBodyCheckVerdict([run({ conclusion })])
    assert.equal(verdict.ok, false, conclusion)
    assert.equal(verdict.state, 'failure')
    assert.match(verdict.line, conclusion ? new RegExp(conclusion) : /未知结论/)
  }
})

test('no PR Body check at all blocks and says how to trigger one; StatusContext and non-Actions apps do not count, while workflowName drift from Checks API still counts', () => {
  for (const rollup of [[], [qualityGate], null, undefined, 'not-a-list',
    [run({ app: { slug: 'third-party-bot' } })],
    [{ __typename: 'StatusContext', context: PR_BODY_CHECK_NAME, state: 'SUCCESS' }],
  ]) {
    const verdict = prBodyCheckVerdict(rollup)
    assert.equal(verdict.ok, false)
    assert.equal(verdict.state, 'missing')
    assert.match(verdict.line, /gh pr edit/)
  }
  // Checks API 写入的 CheckRun 会被 GitHub 挂到同一提交的任意工作流名下（Quality Gate / PR Body / Desktop Preview），按名照认
  for (const workflowName of ['Quality Gate', 'PR Body', 'Desktop Preview', '']) {
    const verdict = prBodyCheckVerdict([run({
      workflowName,
      detailsUrl: 'https://github.com/o/r/runs/165079245506',
      app: { slug: 'github-actions' },
    })])
    assert.equal(verdict.ok, true, workflowName)
    assert.equal(verdict.state, 'success', workflowName)
  }
  // 0001-01-01T00:00:00Z 是空时间占位，排序时回落到 startedAt，不把晚到的记录排到早的后面
  const withZeroCompleted = prBodyCheckVerdict([
    run({ completedAt: QUEUED_AT, startedAt: '2027-01-02T13:55:00Z', conclusion: 'FAILURE' }),
    run({ completedAt: '2027-01-02T13:50:00Z', startedAt: '2027-01-02T13:49:00Z', conclusion: 'SUCCESS' }),
  ])
  assert.equal(withZeroCompleted.ok, false)
  assert.equal(withZeroCompleted.state, 'failure')
})

test('reportPrBodyCheckRun：等签与草稿写 queued 黄灯并带 started_at，通过与不通过收掉旧黄灯写 completed', () => {
  const headSha = 'a'.repeat(40)
  const makeHarness = (existingRuns = []) => {
    const writes = []
    return {
      writes,
      execRead: () => JSON.stringify([{ check_runs: existingRuns }]),
      execWrite: (args, input) => { writes.push({ method: args[2], endpoint: args[3], body: JSON.parse(input) }); return '' },
    }
  }
  const h1 = makeHarness([])
  const createdWait = reportPrBodyCheckRun({
    repo: 'o/r', headSha, outcome: 'waiting', title: '等非作者核对：扣钱', summary: '详情',
    now: () => '2027-01-02T11:59:00Z',
    execRead: h1.execRead, execWrite: h1.execWrite,
  })
  assert.equal(createdWait.action, 'created')
  assert.equal(createdWait.status, 'queued')
  assert.equal(h1.writes[0].method, 'POST')
  assert.equal(h1.writes[0].body.status, 'queued')
  assert.equal(h1.writes[0].body.started_at, '2027-01-02T11:59:00Z')
  assert.equal(h1.writes[0].body.name, PR_BODY_CHECK_NAME)

  // 直接创建已完成格子时同样写上 started_at
  const hDirect = makeHarness([])
  const createdPass = reportPrBodyCheckRun({
    repo: 'o/r', headSha, outcome: 'pass', title: '通过', summary: '详情',
    now: () => '2027-01-02T11:59:30Z',
    execRead: hDirect.execRead, execWrite: hDirect.execWrite,
  })
  assert.equal(createdPass.action, 'created')
  assert.equal(hDirect.writes[0].body.started_at, '2027-01-02T11:59:30Z')
  assert.equal(hDirect.writes[0].body.completed_at, '2027-01-02T11:59:30Z')

  const openRun = { id: 77, name: PR_BODY_CHECK_NAME, head_sha: headSha, status: 'queued', app: { slug: 'github-actions' } }
  const h2 = makeHarness([openRun])
  const patchedPass = reportPrBodyCheckRun({
    repo: 'o/r', headSha, outcome: 'pass', title: '通过：非作者已核对底线', summary: '详情',
    now: () => '2027-01-02T12:00:00Z',
    execRead: h2.execRead, execWrite: h2.execWrite,
  })
  assert.equal(patchedPass.action, 'patched')
  assert.equal(patchedPass.conclusion, 'success')
  assert.equal(h2.writes[0].method, 'PATCH')
  assert.equal(h2.writes[0].endpoint, 'repos/o/r/check-runs/77')
  assert.equal(h2.writes[0].body.status, 'completed')
  assert.equal(h2.writes[0].body.conclusion, 'success')

  const h3 = makeHarness([openRun])
  const patchedFail = reportPrBodyCheckRun({
    repo: 'o/r', headSha, outcome: 'failure', title: '不通过', summary: '详情',
    now: () => '2027-01-02T12:00:00Z',
    execRead: h3.execRead, execWrite: h3.execWrite,
  })
  assert.equal(patchedFail.conclusion, 'failure')
  assert.equal(h3.writes[0].body.conclusion, 'failure')
})
