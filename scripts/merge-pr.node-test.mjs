// scripts/merge-pr.mjs 的行为与反例测试（纯 GitHub Auto-Merge 唯一入口）：
//   · 正常 OPEN 非 Draft PR → `gh pr merge <pr> --auto --merge --delete-branch --match-head-commit <headSha>`
//   · fork PR（isCrossRepository: true）→ 省去 `--delete-branch`
//   · PR 已全绿且 GitHub 返回 `Pull request is in clean status` → 回退直接 `gh pr merge <pr> --merge [--delete-branch] --match-head-commit <headSha>`
//   · Draft / 非 OPEN / `--head` 不匹配 / 危险参数（--squash / --rebase / --admin / --auto）→ 必拦，永不调 `gh pr merge`
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  PR_VIEW_FIELDS,
  enableAutoMerge,
  main as mergePrMain,
  parseMergePrArgs,
} from './merge-pr.mjs'

const HEAD40 = 'abcdef1234567890abcdef1234567890abcdef12'
const judge = () => ({ green: true, locks: [], stale: '' })

function makeFakeGh({
  headSha = HEAD40,
  state = 'OPEN',
  isDraft = false,
  isCrossRepository = false,
  onWrite = null,
} = {}) {
  const reads = []
  const writes = []
  const execRead = (args) => {
    reads.push(args)
    if (args[0] === 'pr' && args[1] === 'view') {
      return JSON.stringify({ headRefOid: headSha, isCrossRepository, isDraft, state })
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

test('正例：同仓 OPEN 非 Draft PR 开启 --auto --merge --delete-branch --match-head-commit；fork 省略 --delete-branch；--dry-run 不写', () => {
  const gh = makeFakeGh()
  const out = captureLogs()
  const code = mergePrMain(['42'], { execRead: gh.execRead, execWrite: gh.execWrite, judge, log: out.log, warn: out.warn, err: out.err })
  assert.equal(code, 0, out.text())
  assert.deepEqual(gh.reads, [['pr', 'view', '42', '--json', PR_VIEW_FIELDS]])
  assert.deepEqual(gh.writes, [['pr', 'merge', '42', '--auto', '--merge', '--delete-branch', '--match-head-commit', HEAD40]])
  assert.match(out.text(), /已为 PR #42 开启 GitHub Auto-Merge/)

  // fork PR 省去 --delete-branch，且支持 --head 前缀校验与 --repo
  const forkGh = makeFakeGh({ isCrossRepository: true })
  const forkOut = captureLogs()
  const forkCode = mergePrMain(['42', '--head', HEAD40.slice(0, 12), '--repo', 'o/r'], {
    execRead: forkGh.execRead,
    execWrite: forkGh.execWrite,
    judge,
    log: forkOut.log,
    warn: forkOut.warn,
    err: forkOut.err,
  })
  assert.equal(forkCode, 0, forkOut.text())
  assert.deepEqual(forkGh.reads, [['pr', 'view', '42', '--json', PR_VIEW_FIELDS, '--repo', 'o/r']])
  assert.deepEqual(forkGh.writes, [['pr', 'merge', '42', '--auto', '--merge', '--match-head-commit', HEAD40, '--repo', 'o/r']])

  // --dry-run 不调 execWrite
  const dryGh = makeFakeGh()
  const dryOut = captureLogs()
  assert.equal(mergePrMain(['--', '42', '--dry-run'], {
    execRead: dryGh.execRead,
    execWrite: dryGh.execWrite,
    judge,
    log: dryOut.log,
    warn: dryOut.warn,
    err: dryOut.err,
  }), 0)
  assert.deepEqual(dryGh.writes, [])
  assert.match(dryOut.text(), new RegExp(`DRY-RUN: gh pr merge 42 --auto --merge --delete-branch --match-head-commit ${HEAD40}`))
})

test('回退：PR 已全绿且 GitHub 提示 Pull request is in clean status → 自动回退直接 --merge --match-head-commit', () => {
  for (const isCrossRepository of [false, true]) {
    const gh = makeFakeGh({
      isCrossRepository,
      onWrite: (args, call) => {
        if (call === 1 && args.includes('--auto')) {
          const error = new Error('GraphQL: Pull request is in clean status (enablePullRequestAutoMerge)')
          error.stderr = 'GraphQL: Pull request is in clean status (enablePullRequestAutoMerge)\n'
          throw error
        }
        return ''
      },
    })
    const out = captureLogs()
    const code = mergePrMain(['42'], { execRead: gh.execRead, execWrite: gh.execWrite, judge, log: out.log, warn: out.warn, err: out.err })
    assert.equal(code, 0, out.text())
    const expectedDelete = isCrossRepository ? [] : ['--delete-branch']
    assert.deepEqual(gh.writes, [
      ['pr', 'merge', '42', '--auto', '--merge', ...expectedDelete, '--match-head-commit', HEAD40],
      ['pr', 'merge', '42', '--merge', ...expectedDelete, '--match-head-commit', HEAD40],
    ])
    assert.match(out.text(), /已直接合并/)
  }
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
    const code = mergePrMain(argv, { execRead: gh.execRead, execWrite: gh.execWrite, judge, log: out.log, warn: out.warn, err: out.err })
    assert.equal(code, 1, `${label}: ${out.text()}`)
    assert.deepEqual(gh.writes, [], `${label} 绝不能调用 gh pr merge`)
  }

  // 非 clean 错误（例如权限失败 / SHA 不匹配）→ 原样报错，不回退直接 merge
  const ghErr = makeFakeGh({
    onWrite: () => {
      const error = new Error('HTTP 403 Forbidden')
      error.stderr = 'GraphQL: Head branch was modified (enablePullRequestAutoMerge)'
      throw error
    },
  })
  const outErr = captureLogs()
  assert.equal(mergePrMain(['42'], { execRead: ghErr.execRead, execWrite: ghErr.execWrite, judge, log: outErr.log, warn: outErr.warn, err: outErr.err }), 1)
  assert.equal(ghErr.writes.length, 1, '真实错误不得回退直接 merge')
  assert.match(outErr.text(), /开启自动合并失败/)
})

test('参数守卫：拒绝危险参数（--squash / --rebase / --admin / --auto）与非法 --head，并验证 allowRepoDisabled 警告模式', () => {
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

  // allowRepoDisabled=true 时收到 repo auto-merge 未开启错误 → 警告放行；allowRepoDisabled=false → 失败
  const disabledErr = () => {
    const error = new Error('GraphQL: Pull request Auto merge is not allowed for this repository (enablePullRequestAutoMerge)')
    error.stderr = 'GraphQL: Pull request Auto merge is not allowed for this repository (enablePullRequestAutoMerge)'
    throw error
  }
  const outWarn = captureLogs()
  const warned = enableAutoMerge({ pr: '42', headSha: HEAD40, execWrite: disabledErr, allowRepoDisabled: true, log: outWarn.log, warn: outWarn.warn, err: outWarn.err })
  assert.equal(warned.ok, true)
  assert.equal(warned.mode, 'repo-disabled')
  assert.match(outWarn.warnings.join('\n'), /Pull request Auto merge is not allowed for this repository/)

  const outStrict = captureLogs()
  const strict = enableAutoMerge({ pr: '42', headSha: HEAD40, execWrite: disabledErr, allowRepoDisabled: false, log: outStrict.log, warn: outStrict.warn, err: outStrict.err })
  assert.equal(strict.ok, false)
})

test('绿灯对着旧主线、自己上了新锁还没绿、或没查成 → 都不合', () => {
  for (const [verdict, said] of [
    [() => ({ green: true, locks: [], stale: '它查过之后，主线给全仓上了新锁' }), /它查过之后，主线给全仓上了新锁/],
    [() => ({ green: false, locks: ['新检查 check:x'], stale: '' }), /绿了、并且是对着此刻的主线绿的才合/],
    [() => { throw new Error('HTTP 502') }, /没查成.*HTTP 502/],
  ]) {
    const gh = makeFakeGh()
    const out = captureLogs()
    assert.equal(mergePrMain(['42'], { execRead: gh.execRead, execWrite: gh.execWrite, judge: verdict, log: out.log, warn: out.warn, err: out.err }), 1)
    assert.deepEqual(gh.writes, [])
    assert.match(out.text(), said)
  }
})
