// scripts/ci/bottomLineRoute.mjs 单元测试：基于真实 gh api repos/aqm857886159/Nomi/actions/runs/53279790821 形状。
import assert from 'node:assert/strict'
import test from 'node:test'

import { BOTTOM_LINE_ROUTE_CHECK_NAME, runBottomLineRoute } from './bottomLineRoute.mjs'

// 取自真实 `gh api repos/aqm857886159/Nomi/actions/runs/53279790821`（PR Body 在 PR #2921 上 completed 的事件形状）。
const REAL_PR_BODY_RUN = Object.freeze({
  id: 53279790821,
  name: 'PR Body',
  node_id: 'WFR_kwLOST9iqs8AAAAMZ7kW5Q',
  head_branch: 'fix/657-reference-video-price',
  head_sha: '46774eb1de959d08204cdb4910de511f07ee2016',
  path: '.github/workflows/pr-body.yml',
  display_title: 'fix(pricing): quote reference-video jobs by each model\'s official billing formula',
  run_number: 7031,
  event: 'pull_request',
  status: 'completed',
  conclusion: 'success',
  workflow_id: 410017200,
  check_suite_id: 144133953671,
  url: 'https://api.github.com/repos/aqm857886159/Nomi/actions/runs/53279790821',
  html_url: 'https://github.com/aqm857886159/Nomi/actions/runs/53279790821',
  pull_requests: [
    {
      url: 'https://api.github.com/repos/aqm857886159/Nomi/pulls/2921',
      id: 6192948678,
      number: 2921,
      head: {
        ref: 'fix/657-reference-video-price',
        sha: '46774eb1de959d08204cdb4910de511f07ee2016',
        repo: {
          id: 1228890794,
          url: 'https://api.github.com/repos/aqm857886159/Nomi',
          name: 'Nomi',
        },
      },
      base: {
        ref: 'main',
        sha: '458560d1de156e0ea03fcde5812670744861d0c7',
        repo: {
          id: 1228890794,
          url: 'https://api.github.com/repos/aqm857886159/Nomi',
          name: 'Nomi',
        },
      },
    },
  ],
  created_at: '2027-01-02T09:41:09Z',
  updated_at: '2027-01-02T09:48:54Z',
  run_attempt: 1,
  run_started_at: '2027-01-02T09:41:09Z',
  repository: {
    id: 1228890794,
    name: 'Nomi',
    full_name: 'aqm857886159/Nomi',
    fork: false,
  },
  head_repository: {
    id: 1228890794,
    name: 'Nomi',
    full_name: 'aqm857886159/Nomi',
    fork: false,
  },
})

const REPO = 'aqm857886159/Nomi'
const HEAD_SHA = REAL_PR_BODY_RUN.head_sha

function runHarness({
  workflowRun = REAL_PR_BODY_RUN,
  commitPulls = null,
  commitPullsError = null,
  prMeta = {
    state: 'open',
    head: { ref: REAL_PR_BODY_RUN.head_branch, sha: HEAD_SHA, repo: { full_name: REPO } },
    changed_files: 1,
  },
  files = [{ filename: 'docs/readme.md', status: 'modified' }],
} = {}) {
  const reads = []
  const posted = []
  const logs = []
  const errs = []
  const code = runBottomLineRoute({
    repo: REPO,
    workflowRun: typeof workflowRun === 'string' ? workflowRun : JSON.stringify(workflowRun),
    execRead: (args) => {
      const endpoint = args.at(-1)
      reads.push(endpoint)
      if (endpoint.includes(`/commits/${HEAD_SHA}/pulls`)) {
        if (commitPullsError) throw commitPullsError
        return JSON.stringify([commitPulls ?? []])
      }
      if (/\/pulls\/2921$/.test(endpoint)) {
        return JSON.stringify(typeof prMeta === 'function' ? prMeta(reads.length) : prMeta)
      }
      if (endpoint.includes('/pulls/2921/files')) {
        return JSON.stringify([files])
      }
      throw new Error(`unexpected gh read: ${args.join(' ')}`)
    },
    execWrite: (_args, input) => {
      posted.push(JSON.parse(input))
      return ''
    },
    log: (line) => logs.push(line),
    err: (line) => errs.push(line),
  })
  return { code, reads, posted, logs, errs }
}

test('真实 workflow_run（pull_requests 有值）：报到精确 head_sha 上，命中底线 neutral、未命中 success', () => {
  const clean = runHarness({ files: [{ filename: 'docs/guide.md', status: 'modified' }] })
  assert.equal(clean.code, 0)
  assert.equal(clean.posted.length, 1)
  assert.equal(clean.posted[0].name, BOTTOM_LINE_ROUTE_CHECK_NAME)
  assert.equal(clean.posted[0].head_sha, HEAD_SHA)
  assert.equal(clean.posted[0].conclusion, 'success')
  assert.ok(!clean.reads.some((r) => r.includes('/commits/')), 'pull_requests 有值时不必反查 commits/{sha}/pulls')

  const hit = runHarness({ files: [{ filename: 'electron/billing/quote.ts', status: 'modified' }] })
  assert.equal(hit.code, 0)
  assert.equal(hit.posted.length, 1)
  assert.equal(hit.posted[0].head_sha, HEAD_SHA)
  assert.equal(hit.posted[0].conclusion, 'neutral')
})

test('pull_requests 为空时按 head_sha 查 commits/{sha}/pulls，忽略已关闭历史 PR，准确报到该提交上', () => {
  const runWithoutPrs = { ...REAL_PR_BODY_RUN, pull_requests: [] }
  const res = runHarness({
    workflowRun: runWithoutPrs,
    commitPulls: [
      {
        number: 2900,
        state: 'closed',
        head: { ref: 'old/branch', sha: HEAD_SHA, repo: { full_name: REPO } },
        base: { ref: 'main', repo: { full_name: REPO } },
      },
      {
        number: 2921,
        state: 'open',
        head: { ref: REAL_PR_BODY_RUN.head_branch, sha: HEAD_SHA, repo: { full_name: REPO } },
        base: { ref: 'main', repo: { full_name: REPO } },
      },
    ],
    files: [{ filename: 'electron/billing/quote.ts', status: 'modified' }],
  })
  assert.equal(res.code, 0)
  assert.ok(res.reads.some((r) => r.includes(`/commits/${HEAD_SHA}/pulls`)))
  assert.equal(res.posted.length, 1)
  assert.equal(res.posted[0].name, BOTTOM_LINE_ROUTE_CHECK_NAME)
  assert.equal(res.posted[0].head_sha, HEAD_SHA)
  assert.equal(res.posted[0].conclusion, 'neutral')
})

test('fork PR 不上报（队列保持关着）：覆盖 head_repository 异仓、commits/{sha}/pulls 仅返回 fork 或 422、pulls/{n} 异仓四种形态', () => {
  // 1) workflow_run.head_repository 直接标明是 fork（与 GitHub 真实 fork workflow_run 一致）
  const forkRun = {
    ...REAL_PR_BODY_RUN,
    pull_requests: [],
    head_repository: { id: 9999999999, name: 'Nomi', full_name: 'stranger/Nomi', fork: true },
  }
  const r1 = runHarness({ workflowRun: forkRun })
  assert.equal(r1.code, 0)
  assert.equal(r1.posted.length, 0)
  assert.equal(r1.reads.length, 0, '从 head_repository 已确认是 fork 时不打多余 API')

  // 2) head_repository 缺省、pull_requests 为空、commits/{sha}/pulls 仅查到 fork PR
  const noHeadRepo = { ...REAL_PR_BODY_RUN, pull_requests: [], head_repository: undefined }
  const r2 = runHarness({
    workflowRun: noHeadRepo,
    commitPulls: [
      {
        number: 2999,
        state: 'open',
        head: { ref: 'fix/x', sha: HEAD_SHA, repo: { full_name: 'stranger/Nomi' } },
        base: { ref: 'main', repo: { full_name: REPO } },
      },
    ],
  })
  assert.equal(r2.code, 0)
  assert.equal(r2.posted.length, 0)

  // 3) head_repository 缺省、pull_requests 为空、commits/{sha}/pulls 报 HTTP 422 No commit found for SHA
  const r3 = runHarness({
    workflowRun: noHeadRepo,
    commitPullsError: new Error('gh: No commit found for SHA: 46774eb1de959d08204cdb4910de511f07ee2016 (HTTP 422)'),
  })
  assert.equal(r3.code, 0)
  assert.equal(r3.posted.length, 0)

  // 4) pulls/{n} 返回 fork 仓库或已删除 fork（repo: null）
  const r4 = runHarness({
    workflowRun: { ...REAL_PR_BODY_RUN, head_repository: undefined },
    prMeta: { state: 'open', head: { ref: 'fix/x', sha: HEAD_SHA, repo: null }, changed_files: 1 },
  })
  assert.equal(r4.code, 0)
  assert.equal(r4.posted.length, 0)
})

test('mergify/merge-queue/* 草稿与非 pull_request 事件直接跳过，不上报', () => {
  const queueRun = { ...REAL_PR_BODY_RUN, head_branch: 'mergify/merge-queue/main/pr-2921-abc' }
  const r1 = runHarness({ workflowRun: queueRun })
  assert.equal(r1.code, 0)
  assert.equal(r1.posted.length, 0)
  assert.equal(r1.reads.length, 0)

  const pushRun = { ...REAL_PR_BODY_RUN, event: 'push', head_branch: 'main', pull_requests: [] }
  const r2 = runHarness({ workflowRun: pushRun })
  assert.equal(r2.code, 0)
  assert.equal(r2.posted.length, 0)
})

test('同一个提交报两次，结果完全一致，不许一红一绿（含 pull_requests 有值 vs 为空反查两条路径）', () => {
  for (const [label, files, expected] of [
    ['未碰底线', [{ filename: 'docs/a.md', status: 'modified' }], 'success'],
    ['命中底线', [{ filename: 'electron/billing/quote.ts', status: 'modified' }], 'neutral'],
  ]) {
    const first = runHarness({ workflowRun: REAL_PR_BODY_RUN, files })
    const second = runHarness({
      workflowRun: { ...REAL_PR_BODY_RUN, pull_requests: [] },
      commitPulls: [
        {
          number: 2921,
          state: 'open',
          head: { ref: REAL_PR_BODY_RUN.head_branch, sha: HEAD_SHA, repo: { full_name: REPO } },
          base: { ref: 'main', repo: { full_name: REPO } },
        },
      ],
      files,
    })
    assert.equal(first.code, 0, label)
    assert.equal(second.code, 0, label)
    assert.equal(first.posted[0].conclusion, expected, label)
    assert.deepEqual(second.posted[0], first.posted[0], `${label}：同一提交两次上报结果必须完全一致`)
  }

  // PR 已合入/关闭后再收到同一提交的重跑：跳过不上报，绝不把先前绿灯改写成红
  const closed = runHarness({
    prMeta: { state: 'closed', head: { ref: REAL_PR_BODY_RUN.head_branch, sha: HEAD_SHA, repo: { full_name: REPO } }, changed_files: 1 },
  })
  assert.equal(closed.code, 0)
  assert.equal(closed.posted.length, 0)
})

test('按提交号反查遇到服务端 5xx 故障仍 fail-closed 报 failure 并退出 1；非法 JSON 拒绝落盘', () => {
  const errRes = runHarness({
    workflowRun: { ...REAL_PR_BODY_RUN, pull_requests: [] },
    commitPullsError: new Error('gh: HTTP 502 Bad Gateway'),
  })
  assert.equal(errRes.code, 1)
  assert.equal(errRes.posted.length, 1)
  assert.equal(errRes.posted[0].head_sha, HEAD_SHA)
  assert.equal(errRes.posted[0].conclusion, 'failure')

  const badJson = runHarness({ workflowRun: '{not json' })
  assert.equal(badJson.code, 1)
  assert.equal(badJson.posted.length, 0)
})
