// 严格 Quality Gate 聚合检查测试（#254）：零 npm 依赖，验证 scripts/lib/statusCheckRollup.mjs
// 覆盖：#2230 草稿 SKIPPED 拒合、#2230 倒挂 runId（51738604100 > 51738603865）按时间戳放行、
// NEUTRAL / CANCELLED / TIMED_OUT / FAILURE / 缺失 Quality Gate 拒合、以及真实已合入 PR（#2328 / #2329 / #2321）形状回放。
import assert from 'node:assert/strict'
import test from 'node:test'

import { qualityGateCheckVerdict, verifyChecksGreen } from './lib/statusCheckRollup.mjs'

const check = (workflowName, name, runId, conclusion, {
  jobId = '1',
  status = 'COMPLETED',
  startedAt = '2026-12-25T06:00:00Z',
  completedAt = '2026-12-25T06:00:00Z',
} = {}) => ({
  __typename: 'CheckRun',
  workflowName,
  name,
  status,
  conclusion,
  startedAt,
  completedAt,
  detailsUrl: `https://github.com/aqm857886159/Nomi/actions/runs/${runId}/job/${jobId}`,
})

// 真实 PR #2230 草稿 run 51738604100（06:20:43Z，所有下游与 Quality Gate 聚合 job 都是 SKIPPED）
const PR_2230_DRAFT_ONLY = [
  check('Desktop Preview', 'mac-preview', 51738604345, 'SKIPPED', { jobId: '159944011152', startedAt: '2026-12-25T06:20:11Z', completedAt: '2026-12-25T06:20:11Z' }),
  check('PR Body', 'PR Body', 51738604308, 'SUCCESS', { jobId: '159944009358', startedAt: '2026-12-25T06:20:44Z', completedAt: '2026-12-25T06:21:39Z' }),
  check('Quality Gate', 'Validation Scope', 51738604100, 'SUCCESS', { jobId: '159944019339', startedAt: '2026-12-25T06:20:24Z', completedAt: '2026-12-25T06:20:43Z' }),
  check('Quality Gate', 'Contracts', 51738604100, 'SKIPPED', { jobId: '159944241307', startedAt: '2026-12-25T06:20:43Z', completedAt: '2026-12-25T06:20:43Z' }),
  check('Quality Gate', 'Unit', 51738604100, 'SKIPPED', { jobId: '159944241451', startedAt: '2026-12-25T06:20:43Z', completedAt: '2026-12-25T06:20:43Z' }),
  check('Quality Gate', 'Core Flow Smoke (${{ matrix.fixture }})', 51738604100, 'SKIPPED', { jobId: '159944240952', startedAt: '2026-12-25T06:20:43Z', completedAt: '2026-12-25T06:20:43Z' }),
  check('Quality Gate', 'Mac Package', 51738604100, 'SKIPPED', { jobId: '159944242031', startedAt: '2026-12-25T06:20:43Z', completedAt: '2026-12-25T06:20:43Z' }),
  check('Quality Gate', 'Quality Gate', 51738604100, 'SKIPPED', { jobId: '159944241901', startedAt: '2026-12-25T06:20:43Z', completedAt: '2026-12-25T06:20:43Z' }),
]

// 真实 PR #2230 转待审后：草稿 run 51738604100（06:20:43Z SKIPPED）数字 runId 大于转待审重跑 51738603865（07:05:39Z SUCCESS）
const PR_2230_READY_INVERTED_RUN_ID = [
  ...PR_2230_DRAFT_ONLY,
  check('Quality Gate', 'Validation Scope', 51738603865, 'SUCCESS', { jobId: '159952529856', startedAt: '2026-12-25T06:40:34Z', completedAt: '2026-12-25T06:40:52Z' }),
  check('Quality Gate', 'Contracts', 51738603865, 'SUCCESS', { jobId: '159952668014', startedAt: '2026-12-25T06:41:31Z', completedAt: '2026-12-25T06:56:36Z' }),
  check('Quality Gate', 'Mac Package', 51738603865, 'SKIPPED', { jobId: '159952670921', startedAt: '2026-12-25T06:40:53Z', completedAt: '2026-12-25T06:40:52Z' }),
  check('Quality Gate', 'Quality Gate', 51738603865, 'SUCCESS', { jobId: '159962900670', startedAt: '2026-12-25T07:05:33Z', completedAt: '2026-12-25T07:05:39Z' }),
]

test('#2230 草稿 SKIPPED run 51738604100 单独出现 → 必须拒合', () => {
  const qg = qualityGateCheckVerdict(PR_2230_DRAFT_ONLY)
  assert.equal(qg.ok, false)
  assert.equal(qg.state, 'failure')
  assert.equal(qg.conclusion, 'SKIPPED')

  const verdict = verifyChecksGreen(PR_2230_DRAFT_ONLY)
  assert.equal(verdict.ok, false)
  assert.deepEqual(verdict.failed, ['Quality Gate / Quality Gate (SKIPPED)'])
})

test('#2230 倒挂 runId：51738604100 (06:20:43Z SKIPPED) + 51738603865 (07:05:39Z SUCCESS) → 按完成时间放行', () => {
  const qg = qualityGateCheckVerdict(PR_2230_READY_INVERTED_RUN_ID)
  assert.equal(qg.ok, true, qg.line)
  assert.equal(qg.conclusion, 'SUCCESS')

  const verdict = verifyChecksGreen(PR_2230_READY_INVERTED_RUN_ID)
  assert.equal(verdict.ok, true, verdict.line)
})

test('Quality Gate 为 NEUTRAL / CANCELLED / TIMED_OUT / FAILURE / 缺失 → 一律拒合', () => {
  for (const conclusion of ['SKIPPED', 'NEUTRAL', 'CANCELLED', 'TIMED_OUT', 'FAILURE']) {
    const rollup = [
      check('PR Body', 'PR Body', 1, 'SUCCESS'),
      check('Quality Gate', 'Quality Gate', 2, conclusion, { startedAt: '2026-12-25T07:00:00Z', completedAt: '2026-12-25T07:05:00Z' }),
    ]
    const qg = qualityGateCheckVerdict(rollup)
    assert.equal(qg.ok, false, conclusion)
    assert.equal(qg.conclusion, conclusion)
    const verdict = verifyChecksGreen(rollup)
    assert.equal(verdict.ok, false, conclusion)
    assert.deepEqual(verdict.failed, [`Quality Gate / Quality Gate (${conclusion})`])
  }

  // 先绿后 SKIPPED / NEUTRAL / CANCELLED（时间更晚）→ 同样拒合
  for (const conclusion of ['SKIPPED', 'NEUTRAL', 'CANCELLED']) {
    const regressed = [
      check('Quality Gate', 'Quality Gate', 100, 'SUCCESS', { startedAt: '2026-12-25T06:00:00Z', completedAt: '2026-12-25T06:20:00Z' }),
      check('Quality Gate', 'Quality Gate', 99, conclusion, { startedAt: '2026-12-25T07:00:00Z', completedAt: '2026-12-25T07:05:00Z' }),
    ]
    assert.equal(verifyChecksGreen(regressed).ok, false, conclusion)
  }

  // 缺失 Quality Gate（即便 PR Body 绿、其他工作流同名叫 Quality Gate）→ 必拦
  const missing = [
    check('PR Body', 'PR Body', 1, 'SUCCESS'),
    check('Other Workflow', 'Quality Gate', 2, 'SUCCESS'),
    { __typename: 'StatusContext', context: 'Quality Gate', state: 'SUCCESS' },
  ]
  assert.equal(qualityGateCheckVerdict(missing).state, 'missing')
  const missingVerdict = verifyChecksGreen(missing)
  assert.equal(missingVerdict.ok, false)
  assert.ok(missingVerdict.failed.includes('Quality Gate / Quality Gate (MISSING)'))

  // 在跑中 → 必拦并记入 pending
  const pending = [
    check('Quality Gate', 'Quality Gate', 1, '', { status: 'IN_PROGRESS', startedAt: '2026-12-25T07:00:00Z', completedAt: '' }),
  ]
  assert.equal(qualityGateCheckVerdict(pending).state, 'pending')
  assert.deepEqual(verifyChecksGreen(pending).pending, ['Quality Gate / Quality Gate'])

  // 仅 completedAt 缺失时按 startedAt 排序；两者都缺失且含非 SUCCESS → fail-closed
  const startedAtOnly = [
    check('Quality Gate', 'Quality Gate', 2, 'SKIPPED', { startedAt: '2026-12-25T06:20:43Z', completedAt: '' }),
    check('Quality Gate', 'Quality Gate', 1, 'SUCCESS', { startedAt: '2026-12-25T07:05:33Z', completedAt: '' }),
  ]
  assert.equal(verifyChecksGreen(startedAtOnly).ok, true)
  const untimed = [
    check('Quality Gate', 'Quality Gate', 2, 'SKIPPED', { startedAt: '', completedAt: '' }),
    check('Quality Gate', 'Quality Gate', 1, 'SUCCESS', { startedAt: '2026-12-25T07:05:33Z', completedAt: '2026-12-25T07:05:39Z' }),
  ]
  assert.equal(verifyChecksGreen(untimed).ok, false)

  // 程序经 Checks API 写的 PR Body 挂到 Quality Gate / Desktop Preview 名下（detailsUrl 为 /runs/<格子号>）：
  // 绿时放行且不污染 Quality Gate；queued 等签时仍阻断
  for (const driftedWorkflow of ['Quality Gate', 'Desktop Preview']) {
    const greenWithDriftedPrBody = [
      check('Quality Gate', 'Quality Gate', 100, 'SUCCESS'),
      { __typename: 'CheckRun', name: 'PR Body', workflowName: driftedWorkflow, status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: '2027-01-02T13:38:46Z', completedAt: '2027-01-02T13:38:46Z', detailsUrl: 'https://github.com/o/r/runs/165079245506' },
    ]
    assert.equal(verifyChecksGreen(greenWithDriftedPrBody).ok, true, driftedWorkflow)
    const waitingWithDriftedPrBody = [
      check('Quality Gate', 'Quality Gate', 100, 'SUCCESS'),
      { __typename: 'CheckRun', name: 'PR Body', workflowName: driftedWorkflow, status: 'QUEUED', conclusion: '', startedAt: '2027-01-02T13:38:46Z', completedAt: '0001-01-01T00:00:00Z', detailsUrl: 'https://github.com/o/r/runs/165079245506' },
    ]
    const vWait = verifyChecksGreen(waitingWithDriftedPrBody)
    assert.equal(vWait.ok, false, driftedWorkflow)
    assert.ok(vWait.pending.includes('PR Body / PR Body'), driftedWorkflow)
  }

  // name 为 'Quality Gate / Quality Gate' 的形式也能识别并按严格规则裁决
  assert.equal(verifyChecksGreen([
    { __typename: 'CheckRun', workflowName: 'Quality Gate', name: 'Quality Gate / Quality Gate', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: '2026-12-25T07:05:39Z' },
  ]).ok, true)
  assert.equal(verifyChecksGreen([
    { __typename: 'CheckRun', workflowName: 'Quality Gate', name: 'Quality Gate / Quality Gate', status: 'COMPLETED', conclusion: 'SKIPPED', completedAt: '2026-12-25T07:05:39Z' },
  ]).ok, false)
})

test('真实已合入 PR 形状回放：#2328（草稿 SKIPPED + 转待审 SUCCESS）、#2329（CANCELLED + SUCCESS）、#2321（单轮 SUCCESS）', () => {
  const pr2328 = [
    check('PR Body', 'PR Body', 51727166212, 'SUCCESS', { jobId: '159907424131', startedAt: '2026-12-25T04:50:30Z', completedAt: '2026-12-25T04:51:22Z' }),
    check('Quality Gate', 'Contracts', 51727166222, 'SKIPPED', { jobId: '159908386275', startedAt: '2026-12-25T04:51:43Z', completedAt: '2026-12-25T04:51:43Z' }),
    check('Quality Gate', 'Quality Gate', 51727166222, 'SKIPPED', { jobId: '159908387899', startedAt: '2026-12-25T04:51:43Z', completedAt: '2026-12-25T04:51:43Z' }),
    check('Quality Gate', 'Canvas Acceptance (Linux)', 51733456057, 'SKIPPED', { jobId: '159927722078', startedAt: '2026-12-25T05:39:51Z', completedAt: '2026-12-25T05:39:51Z' }),
    check('Quality Gate', 'Canvas Performance (Linux)', 51733456057, 'SKIPPED', { jobId: '159927722810', startedAt: '2026-12-25T05:39:51Z', completedAt: '2026-12-25T05:39:51Z' }),
    check('Quality Gate', 'Mac Package', 51733456057, 'SKIPPED', { jobId: '159927722548', startedAt: '2026-12-25T05:39:51Z', completedAt: '2026-12-25T05:39:51Z' }),
    check('Quality Gate', 'Quality Gate', 51733456057, 'SUCCESS', { jobId: '159938720353', startedAt: '2026-12-25T06:07:32Z', completedAt: '2026-12-25T06:07:39Z' }),
  ]
  assert.equal(verifyChecksGreen(pr2328).ok, true)

  const pr2329 = [
    check('PR Body', 'PR Body', 51737054088, 'SUCCESS', { jobId: '159939033763', startedAt: '2026-12-25T06:08:19Z', completedAt: '2026-12-25T06:09:09Z' }),
    check('Quality Gate', 'Validation Scope', 51737053645, 'CANCELLED', { jobId: '159939032368', startedAt: '2026-12-25T06:08:18Z', completedAt: '2026-12-25T06:08:38Z' }),
    check('Quality Gate', 'Quality Gate', 51737053645, 'CANCELLED', { jobId: '159939191935', startedAt: '2026-12-25T06:08:39Z', completedAt: '2026-12-25T06:08:39Z' }),
    check('Quality Gate', 'Quality Gate', 51737093983, 'SUCCESS', { jobId: '159947041341', startedAt: '2026-12-25T06:28:09Z', completedAt: '2026-12-25T06:28:23Z' }),
  ]
  const v2329 = verifyChecksGreen(pr2329)
  assert.equal(v2329.ok, true, v2329.line)
  assert.equal(v2329.superseded, 2)

  const pr2321 = [
    check('PR Body', 'PR Body', 51732188201, 'SUCCESS', { jobId: '159923588468', startedAt: '2026-12-25T05:29:33Z', completedAt: '2026-12-25T05:30:26Z' }),
    check('Quality Gate', 'Canvas Acceptance (Linux) (1)', 51732188206, 'SUCCESS', { jobId: '159923765683', startedAt: '2026-12-25T05:30:13Z', completedAt: '2026-12-25T05:37:00Z' }),
    check('Quality Gate', 'Mac Package', 51732188206, 'SUCCESS', { jobId: '159923765721', startedAt: '2026-12-25T05:44:08Z', completedAt: '2026-12-25T05:47:27Z' }),
    check('Quality Gate', 'Quality Gate', 51732188206, 'SUCCESS', { jobId: '159931184942', startedAt: '2026-12-25T05:51:35Z', completedAt: '2026-12-25T05:51:43Z' }),
  ]
  assert.equal(verifyChecksGreen(pr2321).ok, true)
})
