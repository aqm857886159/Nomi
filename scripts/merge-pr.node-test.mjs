// scripts/merge-pr.mjs 的行为与反例测试（唯一合并入口）：
//   · 绿了、能合 → `gh pr merge <pr> --merge --match-head-commit <headSha>`，从不挂 --auto
//   · 没绿、绿灯过期、试合到主线类型检查红、没查成 → 不调 gh pr merge
//   · Draft / 非 OPEN / `--head` 不匹配 / 危险参数（--squash / --rebase / --admin / --auto）→ 必拦
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  PR_VIEW_FIELDS,
  main as mergePrMain,
  parseMergePrArgs,
} from './merge-pr.mjs'

const HEAD40 = 'abcdef1234567890abcdef1234567890abcdef12'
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

test('正例：绿了、能合 → 当场合并、锁准提交号、不挂 --auto；--dry-run 不写', () => {
  const gh = makeFakeGh()
  const out = captureLogs()
  const code = mergePrMain(['42'], { execRead: gh.execRead, execWrite: gh.execWrite, judge, trial, log: out.log, err: out.err })
  assert.equal(code, 0, out.text())
  assert.deepEqual(gh.reads, [['pr', 'view', '42', '--json', PR_VIEW_FIELDS]])
  assert.deepEqual(gh.writes, [['pr', 'merge', '42', '--merge', '--match-head-commit', HEAD40]])

  const dryGh = makeFakeGh()
  const dryOut = captureLogs()
  assert.equal(mergePrMain(['--', '42', '--head', HEAD40.slice(0, 12), '--repo', 'o/r', '--dry-run'], { execRead: dryGh.execRead, execWrite: dryGh.execWrite, judge, trial, log: dryOut.log, err: dryOut.err }), 0)
  assert.deepEqual(dryGh.reads, [['pr', 'view', '42', '--json', PR_VIEW_FIELDS, '--repo', 'o/r']])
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
    const code = mergePrMain(argv, { execRead: gh.execRead, execWrite: gh.execWrite, judge, trial, log: out.log, err: out.err })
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
  assert.equal(mergePrMain(['42'], { execRead: ghErr.execRead, execWrite: ghErr.execWrite, judge, trial, log: outErr.log, err: outErr.err }), 1)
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
    assert.equal(mergePrMain(['42'], { execRead: gh.execRead, execWrite: gh.execWrite, judge: verdict, trial: tried, log: out.log, err: out.err }), 1)
    assert.deepEqual(gh.writes, [])
    assert.match(out.text(), said)
  }

  const release = makeFakeGh({ baseRefName: 'release/0.26.0' })
  const out = captureLogs()
  assert.equal(mergePrMain(['42'], { execRead: release.execRead, execWrite: release.execWrite, judge, trial: red, log: out.log, err: out.err }), 0, out.text())
})
