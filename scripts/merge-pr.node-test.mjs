// scripts/merge-pr.mjs 的行为与反例测试（唯一合并入口）：
//   · 绿了、能合 → `gh pr merge <pr> --merge --match-head-commit <headSha>`，从不挂 --auto
//   · 没绿、绿灯过期、试合到主线类型检查红、没查成 → 不调 gh pr merge
//   · Draft / 非 OPEN / `--head` 不匹配 / 危险参数（--squash / --rebase / --admin / --auto）→ 必拦
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  PR_LIST_FIELDS,
  PR_VIEW_FIELDS,
  looker,
  main as mergePrMain,
  parseMergePrArgs,
  round,
} from './merge-pr.mjs'

const HEAD40 = 'abcdef1234567890abcdef1234567890abcdef12'
const look = { changes: () => ({ files: ['src/a.ts'], locks: [] }), committedAt: () => Date.now(), contains: () => false }
const judge = () => ({ green: true, base: 'old', main: 'now', stale: '' })
const trial = () => ''

function makeFakeGh({
  headSha = HEAD40,
  state = 'OPEN',
  isDraft = false,
  baseRefName = 'main',
  onWrite = null,
} = {}) {
  const reads = []
  const writes = []
  const execRead = (args) => {
    reads.push(args)
    if (args[0] === 'pr' && args[1] === 'view') {
      return JSON.stringify({ baseRefName, headRefOid: headSha, isDraft, state })
    }
    if (args[0] === 'pr' && args[1] === 'list') return '[]'
    throw new Error(`unexpected gh read: ${args.join(' ')}`)
  }
  const execWrite = (args) => {
    writes.push(args)
    if (typeof onWrite === 'function') return onWrite(args, writes.length)
    return ''
  }
  return { reads, writes, execRead, execWrite }
}

function captureLogs() {
  const stdout = []
  const warnings = []
  const stderr = []
  return {
    stdout,
    warnings,
    stderr,
    log: (line) => stdout.push(String(line)),
    warn: (line) => warnings.push(String(line)),
    err: (line) => stderr.push(String(line)),
    text: () => `${stdout.join('\n')}\n${warnings.join('\n')}\n${stderr.join('\n')}`,
  }
}

const LIST = ['pr', 'list', '--state', 'open', '--limit', '200', '--json', PR_LIST_FIELDS]

test('正例：绿了、能合 → 当场合并、锁准提交号、不挂 --auto；--dry-run 不写', () => {
  const gh = makeFakeGh()
  const out = captureLogs()
  const code = mergePrMain(['42'], { execRead: gh.execRead, execWrite: gh.execWrite, judge, trial, look, log: out.log, err: out.err })
  assert.equal(code, 0, out.text())
  assert.deepEqual(gh.reads, [['pr', 'view', '42', '--json', PR_VIEW_FIELDS], LIST])
  assert.deepEqual(gh.writes, [['pr', 'merge', '42', '--merge', '--match-head-commit', HEAD40]])

  const dryGh = makeFakeGh()
  const dryOut = captureLogs()
  assert.equal(mergePrMain(['--', '42', '--head', HEAD40.slice(0, 12), '--repo', 'o/r', '--dry-run'], { execRead: dryGh.execRead, execWrite: dryGh.execWrite, judge, trial, look, log: dryOut.log, err: dryOut.err }), 0)
  assert.deepEqual(dryGh.reads, [['pr', 'view', '42', '--json', PR_VIEW_FIELDS, '--repo', 'o/r'], [...LIST, '--repo', 'o/r']])
  assert.deepEqual(dryGh.writes, [])
  assert.match(dryOut.text(), new RegExp(`DRY-RUN: gh pr merge 42 --merge --match-head-commit ${HEAD40} --repo o/r`))
})

test('反例：Draft / CLOSED / MERGED / 无效 headRefOid / --head 不一致 / 真实 gh 错误 → 必拦', () => {
  for (const [label, opts, argv] of [
    ['Draft PR', { isDraft: true }, ['42']],
    ['CLOSED PR', { state: 'CLOSED' }, ['42']],
    ['MERGED PR', { state: 'MERGED' }, ['42']],
    ['invalid headRefOid', { headSha: 'not-a-sha' }, ['42']],
    ['--head mismatch', { headSha: HEAD40 }, ['42', '--head', '1111111']],
  ]) {
    const gh = makeFakeGh(opts)
    const out = captureLogs()
    const code = mergePrMain(argv, { execRead: gh.execRead, execWrite: gh.execWrite, judge, trial, look, log: out.log, err: out.err })
    assert.equal(code, 1, `${label}: ${out.text()}`)
    assert.deepEqual(gh.writes, [], `${label} 绝不能调用 gh pr merge`)
  }

  // gh 自己拒绝（分支保护没过、头变了）→ 报失败
  const ghErr = makeFakeGh({
    onWrite: () => {
      const error = new Error('HTTP 403 Forbidden')
      error.stderr = 'GraphQL: Head branch was modified (mergePullRequest)'
      throw error
    },
  })
  const outErr = captureLogs()
  assert.equal(mergePrMain(['42'], { execRead: ghErr.execRead, execWrite: ghErr.execWrite, judge, trial, look, log: outErr.log, err: outErr.err }), 1)
  assert.equal(ghErr.writes.length, 1)
  assert.match(outErr.text(), /合并失败/)
})

test('参数守卫：拒绝危险参数（--squash / --rebase / --admin / --auto）与非法 --head', () => {
  for (const bad of [[], ['42', '--squash'], ['42', '--rebase'], ['42', '--admin'], ['42', '--auto'], ['42', '43'], ['42', '--repo'], ['42', '--head', 'xyz']]) {
    assert.equal(parseMergePrArgs(bad).ok, false, JSON.stringify(bad))
  }
  assert.deepEqual(parseMergePrArgs(['--', '42', '--head', 'AbCdEf1', '--repo', 'o/r', '--dry-run']), {
    ok: true,
    pr: '42',
    repo: 'o/r',
    head: 'abcdef1',
    dryRun: true,
  })
})

test('绿灯过期、还没绿、试合红、没查成 → 都不合；目标不是主线就不试合', () => {
  const red = () => '试合到此刻的主线，类型检查红'
  for (const [verdict, tried, said] of [
    [() => ({ green: true, stale: '它查过之后，主线给全仓上了新锁' }), trial, /它查过之后，主线给全仓上了新锁/],
    [() => ({ green: false, stale: '' }), trial, /还没绿/],
    [judge, red, /类型检查红/],
    [() => { throw new Error('HTTP 502') }, trial, /没查成.*HTTP 502/],
  ]) {
    const gh = makeFakeGh()
    const out = captureLogs()
    assert.equal(mergePrMain(['42'], { execRead: gh.execRead, execWrite: gh.execWrite, judge: verdict, trial: tried, look, log: out.log, err: out.err }), 1)
    assert.deepEqual(gh.writes, [])
    assert.match(out.text(), said)
  }

  const release = makeFakeGh({ baseRefName: 'release/0.26.0' })
  const out = captureLogs()
  assert.equal(mergePrMain(['42'], { execRead: release.execRead, execWrite: release.execWrite, judge, trial: red, log: out.log, err: out.err }), 0, out.text())
})

// 2027-01-01：Nomi#2849 给全仓上新锁，另一台自己跑 merge:pr 合了 Nomi#2862，它整轮作废。
test('让道：上新锁的那份开着，别的代码不合；两份都上锁先开的先走；只改文档、红了、四小时没动静的不让', () => {
  const LOCKER = 'b'.repeat(40)
  const item = (number, headRefOid, createdAt, statusCheckRollup = []) => ({ number, headRefOid, createdAt, statusCheckRollup, baseRefName: 'main', isDraft: false })
  const now = new Date().toISOString()
  const run = ({ other = item(7, LOCKER, now), files = ['src/a.ts'], mine = [], committed = Date.now() } = {}) => {
    const gh = makeFakeGh()
    const open = [item(42, HEAD40, new Date(Date.parse(other.createdAt) + 1000).toISOString()), other]
    const execRead = (args) => (args[1] === 'list' ? JSON.stringify(open) : gh.execRead(args))
    const changes = (head) => (head === LOCKER ? { files: ['src/b.ts'], locks: ['新检查 check:x'] } : { files, locks: mine })
    const out = captureLogs()
    return { code: mergePrMain(['42'], { execRead, execWrite: gh.execWrite, judge, trial, look: { changes, committedAt: () => committed, contains: () => false }, log: out.log, err: out.err }), text: out.text() }
  }
  const held = run()
  assert.equal(held.code, 4, held.text)
  assert.match(held.text, /先等 #7 进主线/)
  assert.equal(run({ mine: ['新检查 check:y'] }).code, 4, '自己也上锁、但后开：让先开的')
  const later = item(99, LOCKER, now)
  const first = (() => {
    const gh = makeFakeGh()
    const execRead = (args) => (args[1] === 'list' ? JSON.stringify([item(42, HEAD40, '2026-12-31T00:00:00Z'), later]) : gh.execRead(args))
    return mergePrMain(['42'], { execRead, execWrite: gh.execWrite, judge, trial, look: { changes: () => ({ files: ['src/a.ts'], locks: ['新检查 check:x'] }), committedAt: () => Date.now(), contains: () => false }, log: () => {}, err: () => {} })
  })()
  assert.equal(first, 0, '先开的先走')
  assert.equal(run({ files: ['docs/a.md'] }).code, 0, '只改文档照合')
  const red = [{ name: 'Unit (1)', conclusion: 'FAILURE', status: 'COMPLETED' }]
  assert.equal(run({ other: item(7, LOCKER, now, red) }).code, 0, '它红了不用让')
  assert.equal(run({ other: item(7, LOCKER, now, [{ name: 'PR Body', conclusion: 'FAILURE', status: 'COMPLETED' }]) }).code, 4, 'PR Body 红不算红')
  const old = Date.now() - 5 * 3600_000
  assert.equal(run({ other: item(7, LOCKER, new Date(old).toISOString()), committed: old }).code, 0, '四小时没动静')
})

test('反例：碰花钱没人签（PR Body 为 QUEUED 等待中）→ 合不进去，不调 gh pr merge；签了变绿才合', () => {
  const waitingRollup = [
    { __typename: 'CheckRun', name: 'PR Body', workflowName: 'PR Body', status: 'QUEUED', conclusion: null, startedAt: '2027-01-02T00:00:00Z', completedAt: null },
  ]
  const greenRollup = [
    { __typename: 'CheckRun', name: 'PR Body', workflowName: 'PR Body', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: '2027-01-02T00:00:00Z', completedAt: '2027-01-02T00:05:00Z' },
  ]
  const makeWithRollup = (statusCheckRollup) => {
    const writes = []
    return {
      writes,
      execRead: (args) => {
        if (args[0] === 'pr' && args[1] === 'view') {
          return JSON.stringify({ baseRefName: 'main', headRefOid: HEAD40, isDraft: false, state: 'OPEN', statusCheckRollup })
        }
        if (args[0] === 'pr' && args[1] === 'list') return '[]'
        throw new Error(`unexpected gh read: ${args.join(' ')}`)
      },
      execWrite: (args) => { writes.push(args); return '' },
    }
  }
  const waitingGh = makeWithRollup(waitingRollup)
  const waitingOut = captureLogs()
  assert.equal(mergePrMain(['42'], { execRead: waitingGh.execRead, execWrite: waitingGh.execWrite, judge, trial, look, log: waitingOut.log, err: waitingOut.err }), 1)
  assert.deepEqual(waitingGh.writes, [], 'PR Body 等待签字时绝不能调用 gh pr merge')
  assert.match(waitingOut.text(), /PR Body.*等|还在/)

  const greenGh = makeWithRollup(greenRollup)
  const greenOut = captureLogs()
  assert.equal(mergePrMain(['42'], { execRead: greenGh.execRead, execWrite: greenGh.execWrite, judge, trial, look, log: greenOut.log, err: greenOut.err }), 0, greenOut.text())
  assert.deepEqual(greenGh.writes, [['pr', 'merge', '42', '--merge', '--match-head-commit', HEAD40]])
})

test('round() 只认 /actions/runs/ 轮号：程序写的 /runs/<格子号> 挂到 Quality Gate 名下时，仍看得见真红', () => {
  // 真实 PR #2913 形状：Quality Gate 的 Site 失败（actions/runs/53303554074），同时程序写的 CheckRun 挂在 Quality Gate 下且格子号 165079245506 > 轮号
  const rollup2913 = [
    { __typename: 'CheckRun', name: 'Validation Scope', workflowName: 'Quality Gate', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'https://github.com/o/r/actions/runs/53303554074/job/165074578420' },
    { __typename: 'CheckRun', name: 'Site', workflowName: 'Quality Gate', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/o/r/actions/runs/53303554074/job/165076841740' },
    { __typename: 'CheckRun', name: 'Contracts', workflowName: 'Quality Gate', status: 'IN_PROGRESS', conclusion: '', detailsUrl: 'https://github.com/o/r/actions/runs/53303554074/job/165076841741' },
    { __typename: 'CheckRun', name: 'Bottom Line Route', workflowName: 'Quality Gate', status: 'COMPLETED', conclusion: 'NEUTRAL', detailsUrl: 'https://github.com/o/r/runs/165079245506' },
    { __typename: 'CheckRun', name: 'PR Body', workflowName: 'Quality Gate', status: 'QUEUED', conclusion: '', detailsUrl: 'https://github.com/o/r/runs/165079245999' },
  ]
  const res = round(rollup2913)
  assert.equal(res.red, true, '程序写的 /runs/<格子号> 绝不能顶掉 /actions/runs/<轮号> 里的真红')
  assert.equal(res.running, true)

  // 同工作流旧一轮失败、新一轮全绿 + 挂歪的 /runs/<更大格子号> → 只看最新一轮，不误判红
  const rerunGreen = [
    { __typename: 'CheckRun', name: 'Site', workflowName: 'Quality Gate', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/o/r/actions/runs/53300000000/job/1' },
    { __typename: 'CheckRun', name: 'Site', workflowName: 'Quality Gate', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'https://github.com/o/r/actions/runs/53303554074/job/2' },
    { __typename: 'CheckRun', name: 'Bottom Line Route', workflowName: 'Quality Gate', status: 'COMPLETED', conclusion: 'NEUTRAL', detailsUrl: 'https://github.com/o/r/runs/165079245506' },
  ]
  assert.deepEqual(round(rerunGreen), { red: false, running: false })
})

test('looker 一次取齐缺失提交、跳过本机已有的、瞬断重试后正常合入；非瞬断把 git 原话最后一行印出来', () => {
  const HEAD_A = '1'.repeat(40)
  const HEAD_B = '2'.repeat(40)
  const HEAD_C = '3'.repeat(40)
  const fetchCalls = []
  let fetchAttempts = 0
  const localCommits = new Set([HEAD_B])
  const execGit = (_cwd, args) => {
    if (args[0] === 'cat-file') {
      const sha = args[2].replace(/\^\{commit\}$/, '')
      if (localCommits.has(sha)) return ''
      const e = new Error('missing'); e.status = 1; throw e
    }
    if (args[0] === 'fetch') {
      fetchAttempts += 1
      fetchCalls.push(args)
      if (fetchAttempts === 1) {
        const e = new Error('Command failed: git fetch')
        e.stderr = "fatal: unable to access 'https://github.com/o/r.git/': Recv failure: Connection reset by peer\n"
        throw e
      }
      for (const ref of args.slice(4)) if (/^[0-9a-f]{40}$/i.test(ref)) localCommits.add(ref)
      return ''
    }
    if (args[0] === 'merge-base') return '0'.repeat(40)
    if (args[0] === 'show') return '2027-01-02T12:00:00Z'
    return ''
  }

  const l = looker('/tmp/unused', { execGit, retryOptions: { sleep: () => {} } })
  // 第一次取 main + HEAD_A + HEAD_C（跳过本机已有的 HEAD_B），第 1 次瞬断失败、第 2 次成功
  l.prefetch([HEAD_A, HEAD_B, HEAD_C, HEAD_A])
  assert.equal(fetchAttempts, 2, '网络瞬断应重试一次并成功')
  assert.deepEqual(fetchCalls[0], ['fetch', '-q', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main', HEAD_A, HEAD_C])
  // 再取已有的提交不再触发 git fetch
  l.prefetch([HEAD_A, HEAD_B, HEAD_C])
  assert.equal(fetchAttempts, 2, '本机已有的提交不再重复 fetch')

  // 经 mergePrMain 端到端验证：非瞬断 fetch 报错时不重试，且错误信息带出 git 原话最后一行
  let permAttempts = 0
  const permLook = looker('/tmp/unused', {
    retryOptions: { sleep: () => {} },
    execGit: (_cwd, args) => {
      if (args[0] === 'cat-file') { const e = new Error('missing'); e.status = 1; throw e }
      if (args[0] === 'fetch') {
        permAttempts += 1
        const e = new Error('Command failed: git fetch -q --no-tags origin')
        e.stderr = "remote: Repository not found.\nfatal: repository 'https://github.com/o/r.git/' not found\n"
        throw e
      }
      return ''
    },
  })
  const gh = makeFakeGh()
  const out = captureLogs()
  assert.equal(mergePrMain(['42'], { execRead: gh.execRead, execWrite: gh.execWrite, judge, trial, look: permLook, log: out.log, err: out.err }), 1)
  assert.equal(permAttempts, 1, '非瞬断错误绝不重试')
  assert.match(out.text(), /fatal: repository .* not found/, '报错须印出 git 原话最后一行')
})
