import { makeTempDir } from './_test-temp.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { validateReceipt } from './lib/batchMergedEvidence.mjs'
import test from 'node:test'

import {
  DeliveryError,
  assertMergedState,
  assertPreflightState,
  classifyIdentity,
  evaluateRequiredChecks,
  inspectDeliveryState,
  listCommitCheckRuns,
  mergedCheckRequirement,
  parseCli,
  parseGitHubRepository,
  preflightDelivery,
  runBoundedCommand,
  runDeliveryCommand,
  verifyMergedDelivery,
} from './git-delivery.mjs'
import { CORE_SMOKE_ADVISORY_CHECK_NAMES, CORE_SMOKE_BLOCKING_CHECK_NAMES, CORE_SMOKE_CHECK_NAMES } from './validation-policy.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..')

test('worker handoff reports are ignored only at the repository root', () => {
  const reports = ['SL-LAST.md', 'GOAL-MODE-LAST.md', 'PF-LAST.md', 'CLEAN-LAST.md', 'FUTURE-LAST.md', 'PF-RULINGS.md', 'FUTURE-RULINGS.md']
  const paths = [...reports, ...reports.map((name) => `docs/${name}`), ...reports.map((name) => `scripts/${name}`)]
  const ignored = execFileSync('git', ['check-ignore', '--no-index', '--stdin'], {
    cwd: repoRoot,
    encoding: 'utf8',
    input: `${paths.join('\n')}\n`,
  }).trim().split('\n')
  assert.deepEqual(ignored, reports)
})

function git(cwd, args, options = {}) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', ...options }).trim()
}

function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, value)
}

function commit(cwd, message, value) {
  write(path.join(cwd, 'tracked.txt'), value)
  git(cwd, ['add', 'tracked.txt'])
  git(cwd, ['commit', '-m', message])
  return git(cwd, ['rev-parse', 'HEAD'])
}

function fixture() {
  const root = makeTempDir('nomi-git-delivery-')
  const remote = path.join(root, 'remote.git')
  const seed = path.join(root, 'seed')
  const work = path.join(root, 'work')
  git(root, ['init', '--bare', remote])
  git(root, ['init', seed])
  git(seed, ['config', 'user.name', 'Nomi Test'])
  git(seed, ['config', 'user.email', 'nomi-test@example.invalid'])
  const baseSha = commit(seed, 'base', 'base\n')
  git(seed, ['branch', '-M', 'main'])
  git(seed, ['remote', 'add', 'origin', remote])
  git(seed, ['push', '-u', 'origin', 'main'])
  git(remote, ['symbolic-ref', 'HEAD', 'refs/heads/main'])
  git(root, ['clone', remote, work])
  git(work, ['config', 'user.name', 'Nomi Test'])
  git(work, ['config', 'user.email', 'nomi-test@example.invalid'])
  return {
    root,
    remote,
    seed,
    work,
    baseSha,
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  }
}

test('identity classification keeps commit identity separate from tree identity', () => {
  assert.equal(
    classifyIdentity({ headCommit: 'a', headTree: 't1', remoteCommit: 'a', remoteTree: 't1' }),
    'same-commit',
  )
  assert.equal(
    classifyIdentity({ headCommit: 'a', headTree: 't1', remoteCommit: 'b', remoteTree: 't1' }),
    'same-tree-different-commit',
  )
  assert.equal(
    classifyIdentity({ headCommit: 'a', headTree: 't1', remoteCommit: 'b', remoteTree: 't2' }),
    'different-tree',
  )
})

test('documented pnpm argument separator is transparent to delivery commands', () => {
  assert.deepEqual(
    parseCli([
      'verify-merged',
      '--',
      '--expected-sha',
      '0123456789abcdef0123456789abcdef01234567',
      '--remote',
      'upstream',
      '--base',
      'trunk',
      '--ci-timeout-ms',
      '120000',
    ]),
    {
      command: 'verify-merged',
      options: {
        expectedSha: '0123456789abcdef0123456789abcdef01234567',
        remote: 'upstream',
        base: 'trunk',
        ciTimeoutMs: 120000,
      },
    },
  )
})

// 那个进程自己永远不退：这条能返回就说明它被停掉了，再数起过几个进程就知道有没有重试。
test('bounded transport terminates one hanging process without retrying it', async () => {
  const children = []
  await assert.rejects(
    runBoundedCommand(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      timeoutMs: 40,
      spawnProcess: (...args) => { children.push(spawn(...args)); return children.at(-1) },
    }),
    (error) => error instanceof DeliveryError && error.code === 'transport_timeout',
  )
  assert.equal(children.length, 1)
  assert.ok(children[0].exitCode !== null || children[0].signalCode !== null)
})

test('preflight refreshes once and accepts a clean task branch containing remote main', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  git(f.work, ['switch', '-c', 'codex/delivery-test'])
  commit(f.work, 'task', 'task\n')

  let fetchCount = 0
  const result = await preflightDelivery({
    cwd: f.work,
    fetchRemote: async () => {
      fetchCount += 1
    },
  })

  assert.equal(fetchCount, 1)
  assert.equal(result.branch, 'codex/delivery-test')
  assert.equal(result.remoteBaseIsAncestor, true)
  assert.equal(result.relation, 'different-tree')
})

test('preflight fails closed on protected, dirty, and stale task branches', async (t) => {
  const f = fixture()
  t.after(f.cleanup)

  assert.throws(() => assertPreflightState(inspectDeliveryState({ cwd: f.work })), /protected branch/)

  git(f.work, ['switch', '-c', 'codex/stale-task'])
  write(path.join(f.work, 'untracked.txt'), 'dirty\n')
  assert.throws(() => assertPreflightState(inspectDeliveryState({ cwd: f.work })), /worktree is not clean/)
  fs.rmSync(path.join(f.work, 'untracked.txt'))

  commit(f.seed, 'remote advances', 'remote\n')
  git(f.seed, ['push', 'origin', 'main'])
  await preflightDelivery({ cwd: f.work }).then(
    () => assert.fail('stale task branch should fail'),
    (error) => assert.match(error.message, /does not contain the refreshed remote baseline/),
  )
})

test('preflight resumes a changed task on a newer cleanly mergeable base without claiming verification', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  git(f.work, ['switch', '-c', 'codex/resume'])
  write(path.join(f.work, 'topic.txt'), 'task\n')
  git(f.work, ['add', 'topic.txt'])
  git(f.work, ['commit', '-m', 'task'])
  const head = git(f.work, ['rev-parse', 'HEAD'])
  const main = commit(f.seed, 'remote advances', 'remote\n')
  git(f.seed, ['push', 'origin', 'main'])

  const result = await runDeliveryCommand(['preflight'], { cwd: f.work })
  const { state } = result
  assert.equal(result.stage, 'preflight')
  assert.equal(result.receipt, undefined)
  assert.equal(state.headCommit, head)
  assert.equal(state.remoteCommit, main)
  assert.equal(state.remoteBaseIsAncestor, false)
  assert.equal(state.baselineUpdate.mergeTree, git(f.work, ['merge-tree', '--write-tree', head, main]))
  assert.match(state.baselineUpdate.notice, /基准已更新.*旧验收/)
  assert.equal(git(f.work, ['rev-parse', 'HEAD']), head)
  assert.equal(git(f.work, ['status', '--porcelain']), '')
})

test('preflight rejects empty or already integrated tasks, conflicts and unrelated history on a newer base', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  git(f.work, ['switch', '-c', 'codex/stale-empty'])
  git(f.work, ['commit', '--allow-empty', '-m', 'no work'])
  commit(f.seed, 'remote advances', 'remote\n')
  git(f.seed, ['push', 'origin', 'main'])
  await assert.rejects(preflightDelivery({ cwd: f.work }), { code: 'stale_task_branch' })

  const check = () => assertPreflightState(inspectDeliveryState({ cwd: f.work }))
  commit(f.work, 'already on main', 'remote\n')
  assert.throws(check, { code: 'stale_task_branch' })
  commit(f.work, 'conflicting work', 'topic\n')
  assert.throws(check, (error) => error.code === 'task_branch_conflict' && error.details.conflicts.includes('tracked.txt'))
  git(f.work, ['switch', '--orphan', 'codex/unrelated'])
  commit(f.work, 'unrelated', 'other\n')
  assert.throws(check, { code: 'git_state_failed' })
})

test('merged verification accepts the current origin/main tip', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  const expectedSha = git(f.work, ['rev-parse', 'origin/main'])

  git(f.work, ['switch', '--detach', expectedSha])
  const mergedState = inspectDeliveryState({ cwd: f.work })
  assert.doesNotThrow(() => assertMergedState(mergedState, { expectedSha }))
  assert.equal(assertMergedState(mergedState, { expectedSha }).verificationRelation, 'tip')
})

test('merged verification accepts an expected SHA that is an ancestor of the current tip', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  const expectedSha = git(f.work, ['rev-parse', 'origin/main'])
  commit(f.seed, 'remote advances', 'remote\n')
  git(f.seed, ['push', 'origin', 'main'])
  git(f.work, ['switch', '--detach', expectedSha])

  const result = await verifyMergedDelivery({
    cwd: f.work,
    expectedSha,
    repository: 'example/nomi',
    listCheckRuns: async () => passedChecks(),
  })
  assert.equal(result.receipt.commitSha, expectedSha)
  assert.equal(result.receipt.tip, git(f.work, ['rev-parse', 'origin/main']))
  assert.equal(result.receipt.relation, 'ancestor')
})

test('merged verification rejects an expected SHA outside the fetched main ancestry', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  git(f.work, ['switch', '--detach', 'origin/main'])
  const expectedSha = commit(f.work, 'unmerged task commit', 'task\n')
  await assert.rejects(
    verifyMergedDelivery({
      cwd: f.work,
      expectedSha,
      repository: 'example/nomi',
      fetchRemote: async () => {},
      listCheckRuns: async () => passedChecks(),
    }),
    (error) => error instanceof DeliveryError && error.code === 'expected_sha_not_ancestor',
  )
})

function checkRun(name, conclusion, overrides = {}) {
  return {
    id: overrides.id ?? name.length,
    name,
    status: overrides.status ?? 'completed',
    conclusion,
    started_at: overrides.startedAt ?? '2026-08-30T00:00:00Z',
    completed_at: overrides.completedAt ?? '2026-08-30T00:01:00Z',
    details_url: `https://github.com/example/nomi/actions/runs/${overrides.id ?? name.length}`,
    app: { slug: 'github-actions' },
  }
}

const coreSmokeChecks = (conclusion = 'success') => CORE_SMOKE_CHECK_NAMES.map((name) => checkRun(name, conclusion))
// Root / unknown tracked.txt changes select the full policy.
const passedChecks = () => [...green(), ...CORE_SMOKE_ADVISORY_CHECK_NAMES.map((name) => checkRun(name, 'success'))]
const withoutSmoke = () => green(fullNames.filter((name) => !name.startsWith('Core Flow Smoke')))

test('GitHub repository parsing accepts canonical HTTPS and SSH remotes only', () => {
  assert.equal(parseGitHubRepository('https://github.com/aqm857886159/Nomi.git'), 'aqm857886159/Nomi')
  assert.equal(parseGitHubRepository('git@github.com:aqm857886159/Nomi.git'), 'aqm857886159/Nomi')
  assert.equal(parseGitHubRepository('ssh://git@github.com/aqm857886159/Nomi.git'), 'aqm857886159/Nomi')
  assert.throws(() => parseGitHubRepository('/tmp/local.git'), /Cannot derive a GitHub repository/)
})

test('only a successful gate and a successful or unneeded package qualify as green', () => {
  assert.equal(evaluateRequiredChecks(passedChecks()).state, 'passed')
  assert.equal(
    evaluateRequiredChecks([checkRun('Quality Gate', 'neutral'), checkRun('Mac Package', 'success')]).state,
    'failed',
  )
  assert.equal(
    evaluateRequiredChecks([checkRun('Quality Gate', null, { status: 'in_progress' }), checkRun('Mac Package', 'skipped')])
      .state,
    'pending',
  )
  assert.equal(evaluateRequiredChecks([checkRun('Quality Gate', 'failure'), checkRun('Mac Package', 'success')]).state, 'failed')
  assert.deepEqual(evaluateRequiredChecks([checkRun('Quality Gate', 'success')]).missing, ['Mac Package'])
  assert.equal(
    evaluateRequiredChecks([
      checkRun('Quality Gate', 'success', { id: 1, startedAt: '2026-08-30T00:00:00Z' }),
      checkRun('Quality Gate', 'failure', { id: 2, startedAt: '2026-08-30T00:02:00Z' }),
      checkRun('Mac Package', 'success'),
    ]).state,
    'failed',
  )
})

const apiSha = '0123456789abcdef0123456789abcdef01234567'
const mainRun = { id: 42, head_sha: apiSha, event: 'push', head_branch: 'main', status: 'completed', conclusion: 'success', check_suite_id: 7 }
function apiResponse(route) {
  const jobs = passedChecks().map((check) => ({ ...check, head_sha: apiSha, run_id: mainRun.id }))
  return { stdout: JSON.stringify(route.includes('/jobs')
    ? { jobs, total_count: jobs.length }
    : { workflow_runs: [mainRun] }) }
}

test('check-run loader pins jobs to the Quality Gate main push, refusing malformed or unrelated evidence', async () => {
  const calls = []
  const options = { repository: 'example/nomi', commitSha: apiSha }
  const checks = await listCommitCheckRuns({ ...options, runCommand: async (command, args) => {
    calls.push(args.at(-1))
    return apiResponse(args.at(-1))
  } })
  assert.equal(checks.length, passedChecks().length)
  assert.deepEqual(calls, [
    `/repos/example/nomi/actions/workflows/quality-gate.yml/runs?branch=main&event=push&head_sha=${apiSha}&per_page=1`,
    '/repos/example/nomi/actions/runs/42/jobs?filter=latest&per_page=100',
  ])
  for (const bad of [{}, ...['pull_request', 'workflow_dispatch', 'schedule'].map((event) => ({ workflow_runs: [{ ...mainRun, event }] }))]) {
    await assert.rejects(listCommitCheckRuns({ ...options, runCommand: async () => ({ stdout: JSON.stringify(bad) }) }),
      (error) => error instanceof DeliveryError && error.code === 'invalid_check_response')
  }
})

test('check-run loader retries a transient gh network failure once, but never a 4xx', async () => {
  const sha = '0123456789abcdef0123456789abcdef01234567'
  let calls = 0
  const flaky = async (command, args) => {
    calls += 1
    if (calls === 1) {
      throw new DeliveryError('transport_failed', 'Command failed with exit code 1', { stderr: 'error connecting to api.github.com' })
    }
    return apiResponse(args.at(-1))
  }
  const checks = await listCommitCheckRuns({ repository: 'example/nomi', commitSha: sha, runCommand: flaky, retryOptions: { sleep: async () => {} } })
  assert.equal(calls, 3)
  assert.equal(checks.length, passedChecks().length)

  let forbidden = 0
  await assert.rejects(
    listCommitCheckRuns({
      repository: 'example/nomi',
      commitSha: sha,
      runCommand: async () => {
        forbidden += 1
        throw new DeliveryError('transport_failed', 'Command failed with exit code 1', { stderr: 'gh: Resource not accessible (HTTP 403)' })
      },
      retryOptions: { sleep: async () => {} },
    }),
    (error) => error.code === 'transport_failed',
  )
  assert.equal(forbidden, 1)
})

test('check-run loader retries a read-only gh timeout and reports per-attempt timeout when exhausted', async () => {
  const sha = '0123456789abcdef0123456789abcdef01234567'
  let calls = 0
  const checks = await listCommitCheckRuns({
    repository: 'example/nomi',
    commitSha: sha,
    timeoutMs: 45000,
    runCommand: async (command, args) => {
      calls += 1
      if (calls === 1) throw new DeliveryError('transport_timeout', 'Command exceeded 45000ms and was terminated after one attempt', { timeoutMs: 45000 })
      return apiResponse(args.at(-1))
    },
    retryOptions: { sleep: async () => {} },
  })
  assert.equal(calls, 3)
  assert.equal(checks.length, passedChecks().length)

  let always = 0
  await assert.rejects(
    listCommitCheckRuns({
      repository: 'example/nomi',
      commitSha: sha,
      timeoutMs: 45000,
      runCommand: async () => { always += 1; throw new DeliveryError('transport_timeout', 'Command exceeded 45000ms and was terminated after one attempt', { timeoutMs: 45000 }) },
      retryOptions: { sleep: async () => {} },
    }),
    (error) => error.code === 'transport_timeout' && /每次超时 45000 毫秒，共尝试 3 次/u.test(error.message),
  )
  assert.equal(always, 3)
})

test('merged verification records exact-SHA CI evidence once and reuses its receipt', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  const expectedSha = git(f.work, ['rev-parse', 'origin/main'])
  git(f.work, ['switch', '--detach', expectedSha])

  let queries = 0
  const listCheckRuns = async ({ commitSha }) => {
    queries += 1
    assert.equal(commitSha, expectedSha)
    return passedChecks()
  }
  const options = {
    cwd: f.work,
    expectedSha,
    repository: 'example/nomi',
    fetchRemote: async () => {},
    listCheckRuns,
  }
  const first = await verifyMergedDelivery(options)
  const second = await verifyMergedDelivery(options)

  assert.equal(first.reused, false)
  assert.equal(second.reused, true)
  assert.equal(queries, 1)
  assert.equal(first.receipt.kind, 'exact-sha-ci-evidence')
  assert.equal(first.receipt.commitSha, expectedSha)
  assert.equal(first.receipt.treeSha, git(f.work, ['rev-parse', `${expectedSha}^{tree}`]))
  assert.equal(first.receipt.schemaVersion, 4)
  assert.equal(first.receipt.verifiedOnSha, expectedSha)
  assert.equal(first.receipt.relation, 'tip')
  assert.deepEqual(first.receipt.checks.map((c) => c.name).toSorted(), fullNames.toSorted())
  assert.ok(first.receipt.checks.every((check) => check.conclusion === 'success'))
  assert.deepEqual(first.receipt.coreSmoke.checks, [...CORE_SMOKE_BLOCKING_CHECK_NAMES])
  assert.equal(first.receipt.coreSmoke.required, true)
  // 非阻断档的结论抄进收据（看得见），但不参与判定。
  assert.deepEqual(first.receipt.coreSmoke.advisory.map((check) => check.name), [...CORE_SMOKE_ADVISORY_CHECK_NAMES])
  assert.match(first.receiptPath, /nomi-delivery.*ci-evidence\.json$/)
})

test('merged verification waits for missing checks and never converts a failed check into a receipt', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  const expectedSha = git(f.work, ['rev-parse', 'origin/main'])
  git(f.work, ['switch', '--detach', expectedSha])

  let query = 0
  const waiting = await verifyMergedDelivery({
    cwd: f.work,
    expectedSha,
    repository: 'example/nomi',
    fetchRemote: async () => {},
    listCheckRuns: async () => (++query === 1 ? [checkRun('Quality Gate', 'success')] : passedChecks()),
    sleep: async () => {},
    pollIntervalMs: 1,
  })
  assert.equal(waiting.receipt.checks.length, fullNames.length)
  fs.rmSync(waiting.receiptPath)

  await assert.rejects(
    verifyMergedDelivery({
      cwd: f.work,
      expectedSha,
      repository: 'example/nomi',
      fetchRemote: async () => {},
      listCheckRuns: async () => [checkRun('Quality Gate', 'failure'), checkRun('Mac Package', 'success'), ...coreSmokeChecks()],
    }),
    (error) => error instanceof DeliveryError && error.code === 'required_checks_failed',
  )
  assert.equal(fs.existsSync(waiting.receiptPath), false)
})

test('merged verification fails closed when required checks remain incomplete', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  const expectedSha = git(f.work, ['rev-parse', 'origin/main'])
  git(f.work, ['switch', '--detach', expectedSha])

  await assert.rejects(
    verifyMergedDelivery({
      cwd: f.work,
      expectedSha,
      repository: 'example/nomi',
      fetchRemote: async () => {},
      listCheckRuns: async () => [
        ...green().filter((check) => check.name !== 'Quality Gate'),
        checkRun('Quality Gate', null, { status: 'in_progress' }),
      ],
      ciTimeoutMs: 1,
      pollIntervalMs: 1,
      sleep: async () => {},
    }),
    (error) => error instanceof DeliveryError && error.code === 'required_checks_timeout',
  )
})

test('阻断档（empty）必须是 success：skipped 或缺席都不发收据', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  const expectedSha = git(f.work, ['rev-parse', 'origin/main'])
  git(f.work, ['switch', '--detach', expectedSha])
  const base = { cwd: f.work, expectedSha, repository: 'example/nomi', fetchRemote: async () => {} }

  await assert.rejects(
    verifyMergedDelivery({
      ...base,
      listCheckRuns: async () => [...withoutSmoke(), ...coreSmokeChecks('skipped')],
    }),
    (error) => error instanceof DeliveryError && error.code === 'required_checks_failed'
      && /Core Flow Smoke \(empty\) 必须是 success（实际 skipped）/.test(error.message),
  )
  await assert.rejects(
    verifyMergedDelivery({
      ...base,
      listCheckRuns: async () => withoutSmoke(),
      ciTimeoutMs: 1,
      pollIntervalMs: 1,
      sleep: async () => {},
    }),
    (error) => error instanceof DeliveryError && error.code === 'required_checks_timeout'
      && error.details.missing.join(',') === CORE_SMOKE_BLOCKING_CHECK_NAMES.join(','),
  )
})

// 上面那些用例都从 CORE_SMOKE_*_CHECK_NAMES 派生，好处是改名单不用改测试，
// 坏处是**名单本身改错时它们会跟着一起动**，于是什么都证不到（本仓栽过的「门岗失去分辨力」）。
// 这一条故意把名字写死：只要「used 是非阻断」这个结论还成立，它就必须绿；
// 哪天有人把 used 放回阻断名单（不管有意无意），它当场红。
test('用字面量钉住：used 红着也照发收据（它是非阻断档）', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  const expectedSha = git(f.work, ['rev-parse', 'origin/main'])
  git(f.work, ['switch', '--detach', expectedSha])

  const result = await verifyMergedDelivery({
    cwd: f.work,
    expectedSha,
    repository: 'example/nomi',
    fetchRemote: async () => {},
    listCheckRuns: async () => [
      ...green(),
      checkRun('Core Flow Smoke (used)', 'failure'),
    ],
  })
  assert.ok(result.receipt, 'used 红了就不发收据 —— 说明它又变回阻断门了')
  assert.equal(result.receipt.requiredChecks.includes('Core Flow Smoke (used)'), false)
  assert.equal(result.receipt.coreSmoke.advisory.some((check) => check.name === 'Core Flow Smoke (used)' && check.conclusion === 'failure'), true)
})

// 2026-09-22 用户拍板：used 非阻断。它红 / 缺席都照发收据，但收据上必须看得见它是什么结论。
test('非阻断档（used）红了或缺席都不拦收据，但结论要抄进收据', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  const expectedSha = git(f.work, ['rev-parse', 'origin/main'])
  git(f.work, ['switch', '--detach', expectedSha])
  const base = { cwd: f.work, expectedSha, repository: 'example/nomi', fetchRemote: async () => {} }
  const blocking = CORE_SMOKE_BLOCKING_CHECK_NAMES.map((name) => checkRun(name, 'success'))
  const advisoryRed = CORE_SMOKE_ADVISORY_CHECK_NAMES.map((name) => checkRun(name, 'failure'))

  const red = await verifyMergedDelivery({
    ...base,
    listCheckRuns: async () => [...withoutSmoke(), ...blocking, ...advisoryRed],
  })
  assert.deepEqual(
    red.receipt.coreSmoke.advisory.map(({ name, conclusion, advisory }) => ({ name, conclusion, advisory })),
    CORE_SMOKE_ADVISORY_CHECK_NAMES.map((name) => ({ name, conclusion: 'failure', advisory: true })),
  )
  // 红的那份不许混进 requiredChecks——混进去就等于又把它变成阻断门了。
  for (const name of CORE_SMOKE_ADVISORY_CHECK_NAMES) assert.equal(red.receipt.requiredChecks.includes(name), false)

})

// 同一个 SHA 的收据会被复用，所以「缺席」这一支必须另起一个干净夹具，不能接着上一条跑。
test('非阻断档（used）整个缺席也照发收据，收据里记成 missing', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  const expectedSha = git(f.work, ['rev-parse', 'origin/main'])
  git(f.work, ['switch', '--detach', expectedSha])
  const blocking = CORE_SMOKE_BLOCKING_CHECK_NAMES.map((name) => checkRun(name, 'success'))

  const absent = await verifyMergedDelivery({
    cwd: f.work,
    expectedSha,
    repository: 'example/nomi',
    fetchRemote: async () => {},
    listCheckRuns: async () => [...withoutSmoke(), ...blocking],
  })
  assert.deepEqual(
    absent.receipt.coreSmoke.advisory.map(({ name, conclusion, advisory }) => ({ name, conclusion, advisory })),
    CORE_SMOKE_ADVISORY_CHECK_NAMES.map((name) => ({ name, conclusion: 'missing', advisory: true })),
  )
})

test('a docs-only merge does not require the core flow smoke and says so in the receipt', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  write(path.join(f.seed, 'docs', 'note.md'), 'docs only\n')
  git(f.seed, ['add', 'docs/note.md'])
  git(f.seed, ['commit', '-m', 'docs only'])
  git(f.seed, ['push', 'origin', 'main'])
  git(f.work, ['fetch', 'origin'])
  const expectedSha = git(f.work, ['rev-parse', 'origin/main'])
  git(f.work, ['switch', '--detach', expectedSha])
  assert.deepEqual(mergedCheckRequirement({ cwd: f.work, commitSha: expectedSha }).coreSmoke, { required: false, reason: 'docs_only' })

  const result = await verifyMergedDelivery({
    cwd: f.work,
    expectedSha,
    repository: 'example/nomi',
    fetchRemote: async () => {},
    listCheckRuns: async () => docsGreen(),
  })
  assert.deepEqual(result.receipt.requiredChecks, always)
  assert.deepEqual(result.receipt.coreSmoke, { required: false, reason: 'docs_only' })
})

test('evidence lock prevents concurrent collectors for one merged SHA', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  const expectedSha = git(f.work, ['rev-parse', 'origin/main'])
  git(f.work, ['switch', '--detach', expectedSha])

  let releaseFirst
  const firstQuery = new Promise((resolve) => {
    releaseFirst = resolve
  })
  const options = {
    cwd: f.work,
    expectedSha,
    repository: 'example/nomi',
    fetchRemote: async () => {},
    listCheckRuns: async () => {
      await firstQuery
      return passedChecks()
    },
  }
  const first = verifyMergedDelivery(options)
  await new Promise((resolve) => setImmediate(resolve))
  await assert.rejects(
    verifyMergedDelivery(options),
    (error) => error instanceof DeliveryError && error.code === 'evidence_in_progress',
  )
  releaseFirst()
  await first
})

test('canonical delivery source has no REST object reconstruction escape path', () => {
  const source = fs.readFileSync(path.join(repoRoot, 'scripts/git-delivery.mjs'), 'utf8')
  assert.doesNotMatch(source, /api\.github\.com|\/compare\/|hash-object[^\n]*commit|commit-tree|runProfile|full-local/)
  assert.match(source, /mainPushChecks\(commitSha/)

  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
  assert.equal(pkg.scripts['delivery:preflight'], 'node scripts/git-delivery.mjs preflight')
  assert.equal(pkg.scripts['delivery:verify-merged'], 'node scripts/git-delivery.mjs verify-merged')
})

test('preflight reports approved board debt, flags >3d unclaimed missing boards as overdue, and ignores fully implemented/dropped boards', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  git(f.work, ['switch', '-c', 'feat/board-debt-fixture'])
  write(
    path.join(f.work, 'docs/design/boards/2026-11-10-unclaimed/UnclaimedBoard.board.json'),
    JSON.stringify({
      board: 'UnclaimedBoard',
      approvedOn: '2026-11-10',
      stage: 'explored',
      elements: [
        { id: 'u.1', status: 'missing', owner: 'unassigned', component: 'src/a.tsx', states: ['zh-en'] },
        { id: 'u.2', status: 'missing', owner: 'unassigned', component: 'src/a.tsx', states: ['zh-en'] },
      ],
    }),
  )
  write(
    path.join(f.work, 'docs/design/boards/2026-11-10-claimed/ClaimedBoard.board.json'),
    JSON.stringify({
      board: 'ClaimedBoard',
      approvedOn: '2026-11-10',
      stage: 'explored',
      elements: [
        { id: 'c.1', status: 'missing', owner: '#1548', component: 'src/b.tsx', states: ['zh-en'] },
      ],
    }),
  )
  write(
    path.join(f.work, 'docs/design/boards/2026-11-21-fresh/FreshBoard.board.json'),
    JSON.stringify({
      board: 'FreshBoard',
      approvedOn: '2026-11-21',
      stage: 'explored',
      elements: [
        { id: 'f.1', status: 'missing', owner: 'S1', component: 'src/c.tsx', states: ['zh-en'] },
      ],
    }),
  )
  write(
    path.join(f.work, 'docs/design/boards/2026-11-05-done/DoneBoard.board.json'),
    JSON.stringify({
      board: 'DoneBoard',
      approvedOn: '2026-11-05',
      stage: 'built',
      elements: [
        { id: 'd.1', status: 'implemented', assertion: 'board:Done/d.1', component: 'src/d.tsx', states: ['zh-en'] },
        { id: 'd.2', status: 'dropped', userDecision: { quote: '不要了', date: '2026-11-05' }, states: ['zh-en'] },
      ],
    }),
  )
  git(f.work, ['add', 'docs/design/boards'])
  git(f.work, ['commit', '-m', 'add fixture boards'])

  const result = await runDeliveryCommand(['preflight'], {
    cwd: f.work,
    now: new Date('2026-11-22T12:00:00Z'),
    collectActiveWork: async () => ({
      prs: [{ number: 1548, title: 'feat: claimed', headRefName: 'feat/claimed', body: '## 拍板图\n- ClaimedBoard: c.1' }],
      branches: [],
      prLookupError: null,
    }),
  })
  assert.ok(result.boardDebt, 'preflight must include boardDebt summary')
  assert.equal(result.boardDebt.totalBoards, 4)
  assert.equal(result.boardDebt.owedBoards, 3)
  assert.equal(result.boardDebt.overdueBoards, 1)
  const names = result.boardDebt.boards.map((b) => b.board)
  assert.ok(names.includes('UnclaimedBoard'))
  assert.ok(names.includes('ClaimedBoard'))
  assert.ok(names.includes('FreshBoard'))
  assert.ok(!names.includes('DoneBoard'), 'all implemented/dropped board must not be reported as debt')
  const unclaimed = result.boardDebt.boards.find((b) => b.board === 'UnclaimedBoard')
  assert.equal(unclaimed.missing, 2)
  assert.equal(unclaimed.ageDays, 12)
  assert.equal(unclaimed.overdue, true)
  const claimed = result.boardDebt.boards.find((b) => b.board === 'ClaimedBoard')
  assert.equal(claimed.overdue, false)
  assert.ok(claimed.activeWork.some((w) => w.ref === '#1548'))
  const fresh = result.boardDebt.boards.find((b) => b.board === 'FreshBoard')
  assert.equal(fresh.ageDays, 1)
  assert.equal(fresh.overdue, false)

  await assert.rejects(
    runDeliveryCommand(['preflight', '--fail-on-overdue'], {
      cwd: f.work,
      now: new Date('2026-11-22T12:00:00Z'),
      collectActiveWork: async () => ({ prs: [], branches: [], prLookupError: null }),
    }),
    (error) => error instanceof DeliveryError && error.code === 'overdue_board_debt',
  )
})

test('preflight parses --fail-on-overdue / --overdue-days, preserves prLookupError honestly, and reuses check-board-parity without a second board reader', async (t) => {
  assert.deepEqual(parseCli(['preflight', '--', '--fail-on-overdue', '--overdue-days', '5']), {
    command: 'preflight',
    options: { failOnOverdue: true, overdueDays: 5 },
  })

  const source = fs.readFileSync(path.join(repoRoot, 'scripts/git-delivery.mjs'), 'utf8')
  assert.match(source, /from '\.\/check-board-parity\.mjs'/)
  assert.doesNotMatch(source, /\.board\.json/, 'git-delivery.mjs must not implement a second .board.json reader')

  const f = fixture()
  t.after(f.cleanup)
  git(f.work, ['switch', '-c', 'feat/offline-board-debt'])
  write(
    path.join(f.work, 'docs/design/boards/2026-11-10-offline/OfflineBoard.board.json'),
    JSON.stringify({
      board: 'OfflineBoard',
      approvedOn: '2026-11-10',
      stage: 'explored',
      elements: [{ id: 'o.1', status: 'missing', owner: 'T-7', component: 'src/o.tsx', states: ['zh-en'] }],
    }),
  )
  git(f.work, ['add', 'docs/design/boards'])
  git(f.work, ['commit', '-m', 'add offline fixture board'])

  const degraded = await runDeliveryCommand(['preflight'], {
    cwd: f.work,
    now: new Date('2026-11-22T12:00:00Z'),
    collectActiveWork: async () => ({ prs: [], branches: [], prLookupError: 'network timeout' }),
  })
  assert.equal(degraded.boardDebt.prLookupError, 'network timeout')
  assert.equal(degraded.boardDebt.overdueBoards, 1)
})

const always = [
  'Quality Gate', 'Mac Package', 'Validation Scope', 'Contracts',
  'Unit (1)',
]
const fullNames = [
  ...always, 'Unit (2)', 'Unit (3)', 'Core Flow Smoke (empty)',
  ...[1, 2, 3].map((n) => `E2E Walkthroughs (Linux) (${n})`),
  ...['Acceptance', 'Performance'].flatMap((surface) => [1, 2].map((n) => `Canvas ${surface} (Linux) (${n})`)),
  'Design Lab (Linux) orphan (1)',
]
const green = (names = fullNames) => names.map((name, i) => checkRun(name, 'success', { id: i + 1 }))
const docsGreen = () => green(always).map((check) => check.name === 'Mac Package' ? checkRun(check.name, 'skipped') : check)
const cancelled = () => [checkRun('Quality Gate', 'cancelled')]

function batchFixture(t) {
  const f = fixture()
  t.after(f.cleanup)
  const cwd = f.work
  const add = (file) => {
    write(path.join(cwd, file), file)
    git(cwd, ['add', file])
    git(cwd, ['commit', '-qm', file])
    return git(cwd, ['rev-parse', 'HEAD'])
  }
  git(cwd, ['switch', '-qc', 'side'])
  const side = add('electron/main.ts')
  git(cwd, ['switch', '-q', 'main'])
  git(cwd, ['merge', '--no-ff', '-qm', 'M1', 'side'])
  const m1 = git(cwd, ['rev-parse', 'HEAD'])
  const m2 = add('src/workbench/generationCanvas/reactFlow/graph.ts')
  const m3 = add('docs/third.md')
  const tip = add('docs/fourth.md')
  git(cwd, ['update-ref', 'refs/remotes/origin/main', tip])
  const runs = new Map([[f.baseSha, docsGreen()], [m1, cancelled()], [m2, cancelled()], [m3, green()], [tip, docsGreen()]])
  const seen = []
  const options = {
    cwd, expectedSha: m1, repository: 'example/nomi', fetchRemote: async () => {},
    listCheckRuns: async ({ commitSha }) => {
      seen.push(commitSha)
      return runs.get(commitSha) ?? []
    },
    ciTimeoutMs: 1000, pollIntervalMs: 1, sleep: async () => {},
  }
  return { options, runs, seen, side, base: f.baseSha, m1, m2, m3, tip }
}

test('H4b issues and reuses the first covering batch receipt across real first-parent merges', async (t) => {
  const { options, seen, side, base, m1, m2, m3, tip } = batchFixture(t)
  const { receipt, receiptPath } = await verifyMergedDelivery(options)
  assert.equal(receipt.schemaVersion, 4)
  assert.equal(receipt.kind, 'batch-descendant-ci-evidence')
  assert.equal(receipt.commitSha, m1)
  assert.equal(receipt.verifiedOnSha, m3)
  assert.equal(receipt.tip, tip)
  assert.equal(receipt.bisectRange, `(${base}, ${m3}]`)
  assert.deepEqual(receipt.coveredShas, [m1, m2, m3])
  assert.deepEqual(receipt.requiredChecks.toSorted(), fullNames.toSorted())
  assert.ok(!seen.includes(side) && !seen.includes(tip))
  assert.equal(path.basename(path.dirname(receiptPath)), m1)
  assert.deepEqual(JSON.parse(fs.readFileSync(receiptPath, 'utf8')), receipt)
  seen.length = 0
  assert.equal((await verifyMergedDelivery(options)).reused, true)
  assert.deepEqual(seen, [])
})

test('H4b skipped package or missing intermediate blocks the batch even with a later green tip', async (t) => {
  const { options, runs, m2, m3 } = batchFixture(t)
  runs.set(m3, green().map((c) => c.name === 'Mac Package' ? { ...c, conclusion: 'skipped' } : c))
  await assert.rejects(verifyMergedDelivery(options), /Mac Package.*skipped/)
  runs.set(m3, green())
  runs.delete(m2)
  await assert.rejects(verifyMergedDelivery({ ...options, ciTimeoutMs: 1 }), (e) => e.code === 'required_checks_timeout')
})


test('H4b refuses a second parent, rejects failures with no subsequent green run and stops the bisect range at the first red SHA', async (t) => {
  const { options, runs, seen, m1, m2, m3, tip, side, base } = batchFixture(t)
  const red = [checkRun('Quality Gate', 'failure')]
  await assert.rejects(verifyMergedDelivery({ ...options, expectedSha: side }), (e) => e.code === 'not_first_parent')
  assert.deepEqual(seen, [])
  runs.set(m3, red)
  runs.set(tip, red)
  for (const bad of [m1, m2]) {
    seen.length = 0
    runs.set(bad, red)
    await assert.rejects(verifyMergedDelivery(options), (e) => {
      assert.equal(e.code, 'required_checks_failed')
      assert.equal(e.details.failedSha, bad)
      assert.equal(e.details.bisectRange, `(${base}, ${bad}]`)
      assert.equal(e.details.bisectCommand, `git bisect start --first-parent ${bad} ${base}`)
      assert.ok(e.message.includes(e.details.bisectCommand))
      return true
    })
    runs.set(bad, cancelled())
  }
  runs.set(m2, red)
  runs.delete(base)
  await assert.rejects(verifyMergedDelivery(options), (e) =>
    e.code === 'required_checks_failed' && e.details.bisectRange === 'unknown-base' &&
    !e.details.bisectCommand && /manually/.test(e.message))
})

test('H4b green-after-red: intermediate red with subsequent full-green issues receipt naming red commit and fixing commit/PR', async (t) => {
  const f = fixture()
  t.after(f.cleanup)
  const cwd = f.work
  const add = (file, msg = file) => {
    write(path.join(cwd, file), file)
    git(cwd, ['add', file])
    git(cwd, ['commit', '-qm', msg])
    return git(cwd, ['rev-parse', 'HEAD'])
  }
  const m1 = add('electron/main.ts', 'Merge pull request #2268 from example/broken-lockfile')
  const m2 = add('docs/mid.md', 'docs: mid')
  const m3 = add('pnpm-lock.yaml', 'Merge pull request #2270 from example/fix-lockfile')
  const tip = add('docs/after.md', 'docs: after')
  git(cwd, ['update-ref', 'refs/remotes/origin/main', tip])
  const redCheck = checkRun('Quality Gate', 'failure', { id: 51459809717 })
  const runs = new Map([
    [f.baseSha, docsGreen()],
    [m1, [redCheck]],
    [m2, cancelled()],
    [m3, green()],
    [tip, docsGreen()],
  ])
  const options = {
    cwd, expectedSha: m1, repository: 'example/nomi', fetchRemote: async () => {},
    listCheckRuns: async ({ commitSha }) => runs.get(commitSha) ?? [],
    ciTimeoutMs: 1000, pollIntervalMs: 1, sleep: async () => {},
  }
  const { receipt, receiptPath, state } = await verifyMergedDelivery(options)
  assert.equal(receipt.kind, 'batch-descendant-ci-evidence')
  assert.equal(receipt.verifiedOnSha, m3)
  assert.deepEqual(receipt.coveredShas, [m1, m2, m3])
  assert.equal(receipt.cancelled.length, 1)
  assert.equal(receipt.cancelled[0].sha, m2)
  assert.equal(receipt.intermediateFailures.length, 1)
  assert.equal(receipt.intermediateFailures[0].sha, m1)
  assert.equal(receipt.intermediateFailures[0].check.id, 51459809717)
  assert.equal(receipt.intermediateFailures[0].check.conclusion, 'failure')
  assert.deepEqual(receipt.intermediateFailures[0].failedChecks, [])
  assert.equal(receipt.intermediateFailures[0].greenAtSha, m3)
  assert.equal(receipt.intermediateFailures[0].greenAtSubject, 'Merge pull request #2270 from example/fix-lockfile')
  assert.equal(receipt.intermediateFailures[0].greenAtPr, 2270)
  // Reuse validates canonical receipt & checksum
  assert.equal((await verifyMergedDelivery(options)).reused, true)
  // Tampered intermediateFailures must be rejected even with a recomputed checksum
  for (const patch of [
    { intermediateFailures: [] },
    { intermediateFailures: [{ ...receipt.intermediateFailures[0], greenAtSha: tip }] },
    { intermediateFailures: [{ ...receipt.intermediateFailures[0], greenAtPr: 9999 }] },
    { intermediateFailures: [{ ...receipt.intermediateFailures[0], check: { ...receipt.intermediateFailures[0].check, conclusion: 'success' } }] },
    { intermediateFailures: [{ ...receipt.intermediateFailures[0], failedChecks: [checkRun('Core Flow Smoke (used)', 'failure')] }] },
  ]) {
    const edited = { ...receipt, ...patch }
    delete edited.checksum
    edited.checksum = createHash('sha256').update(JSON.stringify(edited)).digest('hex')
    assert.throws(() => validateReceipt(edited, { ...options, state }), (e) => e.code === 'invalid_receipt')
    write(receiptPath, JSON.stringify(edited))
    await assert.rejects(verifyMergedDelivery(options), (e) => e.code === 'invalid_receipt')
  }
})

test('H4b green-after-red negative: intermediate red with NO subsequent full-green run refuses receipt', async (t) => {
  const { options, runs, m1, m2, m3, tip, base } = batchFixture(t)
  runs.set(m1, [checkRun('Quality Gate', 'failure', { id: 9001 })])
  // Case 1: m2 cancelled, m3 red, tip red -> refused at m1
  runs.set(m3, [checkRun('Quality Gate', 'failure', { id: 9002 })])
  runs.set(tip, [checkRun('Quality Gate', 'failure', { id: 9003 })])
  await assert.rejects(verifyMergedDelivery(options), (e) =>
    e.code === 'required_checks_failed' && e.details.failedSha === m1 && e.details.bisectRange === `(${base}, ${m1}]`)
  // Case 2: tip itself is cancelled (no green commit after red) -> refused at m1
  git(options.cwd, ['update-ref', 'refs/remotes/origin/main', m2])
  await assert.rejects(verifyMergedDelivery(options), (e) =>
    e.code === 'required_checks_failed' && e.details.failedSha === m1)
  // Case 3: tip itself is red (m1 == tip) -> refused at m1
  git(options.cwd, ['update-ref', 'refs/remotes/origin/main', m1])
  await assert.rejects(verifyMergedDelivery(options), (e) =>
    e.code === 'required_checks_failed' && e.details.failedSha === m1)
})

test('H4b green-after-red negative: subsequent green run missing ANY required check refuses receipt', async (t) => {
  const { options, runs, m1, m3, tip } = batchFixture(t)
  runs.set(m1, [checkRun('Quality Gate', 'failure', { id: 9101 })])
  // Subcase 1: m3 is docsGreen() (missing Unit (2)/Unit (3)/orphan and Mac Package skipped)
  runs.set(m3, docsGreen())
  await assert.rejects(verifyMergedDelivery(options), (e) =>
    e.code === 'required_checks_failed' && e.details.failedSha === m1)
  // Subcase 2: m3 omits a single required check (Unit (2)) at the tip
  git(options.cwd, ['update-ref', 'refs/remotes/origin/main', m3])
  runs.set(m3, green().filter((c) => c.name !== 'Unit (2)'))
  await assert.rejects(verifyMergedDelivery({ ...options, ciTimeoutMs: 1 }), (e) =>
    e.code === 'required_checks_timeout' && e.details.missing.includes('Unit (2)'))
  // Restore tip so cleanup matches
  git(options.cwd, ['update-ref', 'refs/remotes/origin/main', tip])
})

test('H4b no required shard can be skipped, neutral, pending, missing or failed', async (t) => {
  const { options, m1, m2, m3, runs } = batchFixture(t)
  const coveredShas = [m1, m2, m3]
  const requirement = mergedCheckRequirement({ cwd: options.cwd, commitSha: m1, coveredShas })
  assert.deepEqual(requirement.successOnly.toSorted(), fullNames.toSorted())
  for (const name of fullNames) {
    const rest = green().filter((check) => check.name !== name)
    const evaluate = (checks) => evaluateRequiredChecks(checks, requirement.names, requirement)
    assert.deepEqual(evaluate(rest).missing, [name])
    for (const conclusion of ['skipped', 'neutral', 'failure', 'cancelled', 'timed_out']) {
      assert.equal(evaluate([...rest, checkRun(name, conclusion)]).state, 'failed', `${name}: ${conclusion}`)
    }
    assert.equal(evaluate([...rest, checkRun(name, null, { status: 'in_progress' })]).state, 'pending', name)
  }
  // The expected merge alone does not require design lab checks. The cancelled middle commit does.
  for (const name of ['Design Lab (Linux) orphan (1)']) {
    runs.set(m3, green().map((c) => c.name === name ? { ...c, conclusion: 'skipped' } : c))
    await assert.rejects(verifyMergedDelivery(options), new RegExp(`${name.replace(/[()]/g, '\\$&')}.*skipped`))
  }
  runs.set(m3, [checkRun('Quality Gate', 'failure')])
  runs.set(m2, [...cancelled(), checkRun('Unit (1)', 'failure')])
  await assert.rejects(verifyMergedDelivery(options), (e) => e.code === 'required_checks_failed' && e.details.failedSha === m2)
})

test('H4b rejects malformed, partial, reordered, foreign or edited disk evidence before reuse', async (t) => {
  const { options, m1, m2, m3, side, tip, base, seen } = batchFixture(t)
  const { receiptPath, receipt, state } = await verifyMergedDelivery(options)
  seen.length = 0
  for (const change of [
    { schemaVersion: 3 }, { kind: 'exact-sha-ci-evidence' }, { coveredShas: [m1, m3] },
    { coveredShas: [m1, side, m2, m3] }, { coveredShas: [m2, m1, m3] },
    { lastGreenMainSha: m1 }, { bisectRange: `(${base}, ${tip}]` }, { verifiedOnSha: side },
    { verifiedOnSha: tip }, { verifiedTreeSha: receipt.treeSha }, { tip: m2 }, { commitSha: m2 },
    { repository: 'another/repo' }, { relation: 'tip' }, { remoteRef: 'other/main' },
    { checks: receipt.checks.slice(1) }, { checks: [...receipt.checks, receipt.checks[0]] },
    { requiredChecks: [] }, { cancelled: receipt.cancelled.slice(1) }, { baseChecks: [] },
    { checks: receipt.checks.map((c) => c.name === 'Unit (1)' ? { ...c, conclusion: 'skipped' } : c) },
    { checks: receipt.checks.map((c) => ({ ...c, id: 123456 })) }, { coreSmoke: { required: false } },
    { checksum: undefined }, { observedAt: 'invalid' }, { unexpected: true },
  ]) {
    const edited = { ...receipt, ...change }
    assert.throws(() => validateReceipt(edited, { ...options, state }), (e) => e.code === 'invalid_receipt', JSON.stringify(change))
  }
  // Recompute a valid checksum to prove that the validator checks Git and policy independently.
  for (const changes of [
    { kind: 'exact-sha-ci-evidence' }, { verifiedOnSha: side }, { verifiedOnSha: tip },
    { coveredShas: [m1, m3] }, { cancelled: [receipt.cancelled[0]] }, { bisectRange: `(${base}, ${tip}]` },
    { requiredChecks: always, checks: receipt.checks.slice(0, always.length) },
    { checks: receipt.checks.map((c) => c.name === 'Mac Package' ? { ...c, conclusion: 'skipped' } : c) },
  ]) {
    const data = { ...receipt, ...changes }
    delete data.checksum
    data.checksum = createHash('sha256').update(JSON.stringify(data)).digest('hex')
    write(receiptPath, JSON.stringify(data))
    await assert.rejects(verifyMergedDelivery(options), (e) => e.code === 'invalid_receipt', JSON.stringify(changes))
  }
  for (const fragment of ['{', 'null', '[]', '{}', '{"schemaVersion":4}']) {
    write(receiptPath, fragment)
    await assert.rejects(verifyMergedDelivery(options), (e) => e.code === 'invalid_receipt')
  }
  assert.deepEqual(seen, [])
  assert.equal(fs.existsSync(receiptPath + '.lock'), false)
})

test('H4b accepts genuine v3 checks after main advances and refuses an incomplete v3', async (t) => {
  const { options, runs, seen, m1, m2 } = batchFixture(t)
  runs.set(m1, passedChecks())
  const { receiptPath, receipt } = await verifyMergedDelivery(options)
  const REQUIRED_LEGACY_NAMES = ['Quality Gate', 'Mac Package', 'Core Flow Smoke (empty)']
  const legacy = {
    schemaVersion: 3, kind: 'exact-sha-ci-evidence', commitSha: m1, treeSha: receipt.treeSha,
    remoteRef: 'origin/main', tip: m1, relation: 'tip', repository: options.repository, observedAt: receipt.observedAt,
    requiredChecks: REQUIRED_LEGACY_NAMES, coreSmoke: receipt.coreSmoke,
    checks: receipt.checks.filter((c) => REQUIRED_LEGACY_NAMES.includes(c.name)),
  }
  seen.length = 0
  write(receiptPath, JSON.stringify(legacy))
  assert.equal((await verifyMergedDelivery(options)).reused, true)
  const preSmoke = { ...legacy, coreSmoke: undefined, requiredChecks: always.slice(0, 2), checks: legacy.checks.slice(0, 2) }
  write(receiptPath, JSON.stringify(preSmoke))
  assert.equal((await verifyMergedDelivery(options)).reused, true)
  const { advisory, ...used } = receipt.coreSmoke.advisory[0]
  assert.equal(advisory, true)
  write(receiptPath, JSON.stringify({
    ...legacy, coreSmoke: { required: true, checks: CORE_SMOKE_CHECK_NAMES },
    requiredChecks: [...legacy.requiredChecks, used.name], checks: [...legacy.checks, used],
  }))
  assert.equal((await verifyMergedDelivery(options)).reused, true)
  for (const change of [{ checks: [] }, { commitSha: m2 }, { checks: legacy.checks.slice(0, 2) }, { kind: 'batch-descendant-ci-evidence' }]) {
    write(receiptPath, JSON.stringify({ ...legacy, ...change }))
    await assert.rejects(verifyMergedDelivery(options), (e) => e.code === 'invalid_receipt')
  }
  assert.deepEqual(seen, [])
})

test('H4b follows an advancing main tip and uses the entire batch for the middle receipt', async (t) => {
  const { options, base, m1, m2, m3, tip } = batchFixture(t)
  let calls = 0
  const { receipt } = await verifyMergedDelivery({
    ...options, expectedSha: m2, ciTimeoutMs: 5000,
    fetchRemote: async () => { git(options.cwd, ['update-ref', 'refs/remotes/origin/main', ++calls === 1 ? m2 : tip]) },
  })
  assert.equal(calls, 2)
  assert.equal(receipt.verifiedOnSha, m3)
  assert.equal(receipt.bisectRange, `(${base}, ${m3}]`)
  assert.deepEqual(receipt.coveredShas, [m1, m2, m3])
  assert.ok(receipt.requiredChecks.includes('Mac Package'))
})

test('H4b exact docs tip is valid with skipped packaging and a single focused Unit shard', async (t) => {
  const { options, tip } = batchFixture(t)
  const { receipt, state } = await verifyMergedDelivery({ ...options, expectedSha: tip })
  assert.equal(receipt.verifiedOnSha, tip)
  assert.equal(receipt.relation, 'tip')
  assert.equal(state.verificationRelation, 'tip')
  assert.equal(receipt.kind, 'exact-sha-ci-evidence')
  assert.deepEqual(receipt.requiredChecks, always)
  assert.equal(receipt.checks.find((c) => c.name === 'Mac Package').conclusion, 'skipped')
})

test('H4b a job from another run or SHA and a truncated API page cannot establish coverage', async () => {
  const options = { repository: 'example/nomi', commitSha: apiSha }
  const load = (run, page) => listCommitCheckRuns({
    ...options,
    runCommand: async (command, args) => ({
      stdout: JSON.stringify(args.at(-1).includes('/jobs') ? page : { workflow_runs: [run] }),
    }),
  })
  const valid = JSON.parse(apiResponse('/jobs').stdout)
  for (const change of [{ head_sha: 'b'.repeat(40) }, { run_id: 999 }]) {
    const page = structuredClone(valid)
    Object.assign(page.jobs[0], change)
    await assert.rejects(load(mainRun, page), (e) => e.code === 'invalid_check_response')
  }
  await assert.rejects(load(mainRun, { ...valid, total_count: 101 }), (e) => e.code === 'invalid_check_response')
  const failed = { ...valid.jobs[0], name: 'New blocking job', conclusion: 'failure' }
  await assert.rejects(load(mainRun, { jobs: [...valid.jobs, failed], total_count: valid.total_count + 1 }),
    (e) => e.code === 'invalid_check_response')
  assert.deepEqual(await load({ ...mainRun, status: 'queued' }, valid), [])
  assert.equal((await load({ ...mainRun, conclusion: 'failure' }, valid))[0].conclusion, 'failure')
  valid.jobs[0].conclusion = 'failure'
  const stopped = await load({ ...mainRun, conclusion: 'cancelled' }, valid)
  assert.deepEqual(stopped.filter((c) => c.name === 'Quality Gate').map((c) => c.conclusion), ['cancelled'])
})

test('H4b a cancelled M1 ignores a shared-suite Docs Gate Autosync failure, records its own failure under green-after-red, and stops without green', async (t) => {
  const { options, runs, m1, m3, tip } = batchFixture(t)
  const run = { ...mainRun, head_sha: m1, conclusion: 'cancelled' }
  const load = (conclusion) => listCommitCheckRuns({
    repository: options.repository, commitSha: m1,
    runCommand: async (_, args) => {
      const route = args.at(-1)
      const jobs = [checkRun('Quality Gate', 'failure'), checkRun('Unit (2)', conclusion)]
        .map((job) => ({ ...job, head_sha: m1, run_id: run.id }))
      if (route.includes('/check-suites/')) {
        const check_runs = [...jobs, checkRun('Docs Gate Autosync', 'failure')]
          .map((job) => ({ ...job, head_sha: m1, check_suite: { id: run.check_suite_id } }))
        return { stdout: JSON.stringify({ check_runs, total_count: check_runs.length }) }
      }
      return { stdout: JSON.stringify(route.includes('/jobs') ? { jobs, total_count: jobs.length } : { workflow_runs: [run] }) }
    },
  })
  // Without a subsequent green run, M1's own Unit (2) failure stops the batch
  runs.set(m1, await load('failure'))
  runs.set(m3, [checkRun('Quality Gate', 'failure')])
  runs.set(tip, [checkRun('Quality Gate', 'failure')])
  await assert.rejects(verifyMergedDelivery(options), (e) => e.code === 'required_checks_failed' && e.details.failedSha === m1)
  // With a full-green M3, M1's own Unit (2) failure is recorded in intermediateFailures
  runs.set(m3, green())
  runs.set(tip, docsGreen())
  const covered = (await verifyMergedDelivery(options)).receipt
  assert.equal(covered.verifiedOnSha, m3)
  assert.equal(covered.intermediateFailures.length, 1)
  assert.equal(covered.intermediateFailures[0].sha, m1)
  assert.deepEqual(covered.intermediateFailures[0].failedChecks.map((c) => c.name), ['Unit (2)'])
  assert.equal(covered.intermediateFailures[0].greenAtSha, m3)
  // Shared-suite Docs Gate Autosync failure alone stays a pure cancellation
  const f2 = batchFixture(t)
  f2.runs.set(f2.m1, await load('cancelled'))
  const pureCancel = (await verifyMergedDelivery(f2.options)).receipt
  assert.equal(pureCancel.verifiedOnSha, f2.m3)
  assert.equal(pureCancel.intermediateFailures, undefined)
  assert.ok(pureCancel.cancelled.some((entry) => entry.sha === f2.m1))
})

test('H4b mac-runner-cancelled run (Quality Gate failure + only cancelled macOS jobs) counts as pure cancellation, not intermediateFailure', async (t) => {
  const { options, runs, m1, m2, m3, tip } = batchFixture(t)
  const macCancelledRun = { ...mainRun, id: 51496947060, head_sha: m1, conclusion: 'failure' }
  const loadMacRun = (extraFailedJob = null) => listCommitCheckRuns({
    repository: options.repository,
    commitSha: m1,
    runCommand: async (_, args) => {
      const route = args.at(-1)
      const jobs = green().filter((c) => c.name !== 'Quality Gate').map((job) => {
        if (job.name === 'Mac Package') {
          return { ...job, conclusion: 'cancelled', head_sha: m1, run_id: macCancelledRun.id }
        }
        if (extraFailedJob && job.name === extraFailedJob) {
          return { ...job, conclusion: 'failure', head_sha: m1, run_id: macCancelledRun.id }
        }
        return { ...job, head_sha: m1, run_id: macCancelledRun.id }
      })
      return {
        stdout: JSON.stringify(
          route.includes('/jobs') ? { jobs, total_count: jobs.length } : { workflow_runs: [macCancelledRun] },
        ),
      }
    },
  })

  // Positive: all Linux green + ONLY macOS jobs cancelled + Quality Gate failure -> pure cancelled[]
  runs.set(m1, await loadMacRun())
  const { receipt, receiptPath, state } = await verifyMergedDelivery(options)
  assert.equal(receipt.kind, 'batch-descendant-ci-evidence')
  assert.equal(receipt.verifiedOnSha, m3)
  assert.equal(receipt.intermediateFailures, undefined)
  const m1Entry = receipt.cancelled.find((entry) => entry.sha === m1)
  assert.ok(m1Entry, 'Mac-cancelled run must be placed in cancelled[]')
  assert.equal(m1Entry.check.id, 51496947060)
  assert.equal(m1Entry.check.conclusion, 'failure')
  assert.deepEqual(m1Entry.cancelledChecks.map((c) => c.name).toSorted(), ['Mac Package'])
  assert.equal((await verifyMergedDelivery(options)).reused, true)
  // Tamper check: dropping cancelledChecks from a Quality Gate=failure cancellation must fail validation
  for (const badCancelledEntry of [
    { sha: m1, check: m1Entry.check },
    { sha: m1, check: m1Entry.check, cancelledChecks: [] },
    { sha: m1, check: m1Entry.check, cancelledChecks: [checkRun('Unit (1)', 'failure')] },
  ]) {
    const edited = { ...receipt, cancelled: [badCancelledEntry, receipt.cancelled.find((entry) => entry.sha === m2)] }
    delete edited.checksum
    edited.checksum = createHash('sha256').update(JSON.stringify(edited)).digest('hex')
    assert.throws(() => validateReceipt(edited, { ...options, state }), (e) => e.code === 'invalid_receipt')
    write(receiptPath, JSON.stringify(edited))
    await assert.rejects(verifyMergedDelivery(options), (e) => e.code === 'invalid_receipt')
  }

  // Negative (a): ANY real non-aggregator failure alongside cancelled macOS jobs MUST NOT be classified as cancelled[]
  const mixed = batchFixture(t)
  mixed.runs.set(mixed.m1, await loadMacRun('Unit (1)'))
  const mixedReceipt = (await verifyMergedDelivery(mixed.options)).receipt
  assert.ok(!mixedReceipt.cancelled.some((entry) => entry.sha === mixed.m1), 'mixed failure must NOT be in cancelled[]')
  assert.equal(mixedReceipt.intermediateFailures.length, 1)
  assert.equal(mixedReceipt.intermediateFailures[0].sha, mixed.m1)
  assert.deepEqual(mixedReceipt.intermediateFailures[0].failedChecks.map((c) => c.name), ['Unit (1)'])

  // Negative (a2): advisory check failure alongside cancelled macOS jobs MUST NOT be classified as pure cancelled[]
  const mixedAdvisory = batchFixture(t)
  mixedAdvisory.runs.set(mixedAdvisory.m1, [...await loadMacRun(), checkRun('Core Flow Smoke (used)', 'failure')])
  const advisoryReceipt = (await verifyMergedDelivery(mixedAdvisory.options)).receipt
  assert.ok(!advisoryReceipt.cancelled.some((entry) => entry.sha === mixedAdvisory.m1), 'non-green advisory job must NOT be silently treated as pure cancelled[]')
  assert.equal(advisoryReceipt.intermediateFailures.length, 1)

  // Negative (a3): mixed failure with NO subsequent green run refuses receipt
  const mixedNoGreen = batchFixture(t)
  mixedNoGreen.runs.set(mixedNoGreen.m1, await loadMacRun('Unit (1)'))
  mixedNoGreen.runs.set(mixedNoGreen.m3, [checkRun('Quality Gate', 'failure')])
  mixedNoGreen.runs.set(mixedNoGreen.tip, [checkRun('Quality Gate', 'failure')])
  await assert.rejects(verifyMergedDelivery(mixedNoGreen.options), (e) =>
    e.code === 'required_checks_failed' && e.details.failedSha === mixedNoGreen.m1)

  // Keep tip aligned on original fixture
  git(options.cwd, ['update-ref', 'refs/remotes/origin/main', tip])
})

test('H4b 以前的收据点着已并掉的钩子那格（一格或三片）照认，三片缺一片不认', async (t) => {
  const { options, runs, seen, m1 } = batchFixture(t)
  runs.set(m1, passedChecks())
  const { receiptPath, receipt } = await verifyMergedDelivery(options)
  const passed = receipt.checks.find((check) => check.name === 'Contracts')
  const restore = (list, names, item) => list.flatMap((entry) => ((entry.name ?? entry) === 'Contracts' ? [entry, ...names.map(item)] : [entry]))
  const writeOld = (names) => {
    const old = {
      ...receipt,
      requiredChecks: restore(receipt.requiredChecks, names, (name) => name),
      checks: restore(receipt.checks, names, (name) => ({ ...passed, name })),
    }
    delete old.checksum
    old.checksum = createHash('sha256').update(JSON.stringify(old)).digest('hex')
    write(receiptPath, JSON.stringify(old))
  }
  const shards = [1, 2, 3].map((n) => `Contracts (hook entrypoints) (${n})`)
  seen.length = 0
  for (const names of [['Contracts (hook entrypoints)'], shards]) {
    writeOld(names)
    assert.equal((await verifyMergedDelivery(options)).reused, true, names.join())
  }
  assert.deepEqual(seen, [])
  writeOld(shards.slice(0, 2))
  await assert.rejects(verifyMergedDelivery(options), (e) => e.code === 'invalid_receipt')
})

test('H4b missing prior evidence or an unknown baseline cannot certify a middle merge', async (t) => {
  const { options, runs, base, m1, m2 } = batchFixture(t)
  runs.delete(m1)
  await assert.rejects(verifyMergedDelivery({ ...options, expectedSha: m2 }), (e) => e.code === 'incomplete_batch')
  runs.set(m1, cancelled())
  runs.delete(base)
  await assert.rejects(verifyMergedDelivery(options), (e) =>
    e.code === 'unknown_batch_base' && e.details.bisectRange === 'unknown-base')
})
