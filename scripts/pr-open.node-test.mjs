import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { makeTempDir } from './_test-temp.mjs'
import { ROUTING_FILE } from './pr-judgement-lib.mjs'

const card = [
  '## 设计卡',
  '- ★1 用户怎么用：协调在推送前核对分支。',
  '- ★2 谁做得最好：复用 GitHub Actions 的运行状态。',
  '- ★3 约束与全部的家：并行规则从 CLAUDE.md 生成。',
  '- ★4 全状态：有冲突先合并，文件互不相干就放行。',
  '- ★9 验收与回滚：本地运行测试，回滚用 revert。',
  '## 碰到的规则与门岗',
  '- CLAUDE.md：更新并行纪律',
].join('\n')

// A call that slips past the test double must not reach a real account. Leave PATH alone: on Linux git lives next to gh.
const isolated = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:gh_.*|github_token)$/i.test(key)))

function fixture() {
  const cwd = makeTempDir('pr-open-')
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' })
  const commit = () => {
    git('add', '-A')
    git('-c', 'user.name=Test', '-c', 'user.email=fixture@example.com', 'commit', '-qm', 'fixture')
  }
  git('init', '-q')
  fs.mkdirSync(path.dirname(path.join(cwd, ROUTING_FILE)), { recursive: true })
  fs.copyFileSync(path.resolve(import.meta.dirname, '..', ROUTING_FILE), path.join(cwd, ROUTING_FILE))
  fs.writeFileSync(path.join(cwd, 'docs/engineering/self-written.json'), '{"entries":[]}\n')
  commit()
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), '并行纪律')
  commit()
  // 「谁在改同样的文件」看的请求清单刚取过，测试不连网
  fs.writeFileSync(path.join(cwd, '.git/nomi-open-work.json'), JSON.stringify({ at: Date.now(), prs: [] }))

  const calls = path.join(cwd, 'calls')
  const preload = path.join(cwd, 'use fake gh.cjs')
  fs.writeFileSync(preload, `
const cp = require('node:child_process'), exec = cp.execFileSync
cp.execFileSync = (bin, args, options) => bin === 'gh'
  ? exec(process.execPath, [require.resolve('./fake gh.cjs'), ...args], options)
  : exec(bin, args, options)
require('node:module').syncBuiltinESMExports()
`)
  fs.writeFileSync(path.join(cwd, 'fake gh.cjs'), `
require('node:fs').appendFileSync(process.env.GH_CALLS, JSON.stringify(process.argv.slice(2)) + '\\n')
process.exitCode = Number(process.env.GH_EXIT)
`)
  const run = (body, args, exit = 0) => {
    fs.writeFileSync(path.join(cwd, 'draft file.md'), body)
    fs.writeFileSync(calls, '')
    const result = spawnSync(process.execPath, ['--require', preload, path.join(import.meta.dirname, 'pr-open.mjs'), '--', ...args, '--body-file', 'draft file.md'], {
      cwd, encoding: 'utf8',
      env: { ...isolated, GH_CONFIG_DIR: cwd, GH_TOKEN: 'no-account', GH_CALLS: calls, GH_EXIT: String(exit),
        PR_JUDGEMENT_REPO_ROOT: cwd, NOMI_PR_BODY: card, PR_JUDGEMENT_CREATED_AT: '2020-01-01' },
    })
    return { status: result.status, output: result.stdout + result.stderr,
      calls: fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) }
  }
  // 用户报的问题：根因合同 + 账本条目。编号还没有，条目只能停在 reviewed。
  run.commitLedger = (overrides) => {
    const contract = 'docs/fixes/2026-10-12-fixture.root-cause.json'
    const check = 'tests/ux/fixture.walk.mjs'
    const write = (file, value) => {
      fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
      fs.writeFileSync(path.join(cwd, file), typeof value === 'string' ? value : JSON.stringify(value))
    }
    write(contract, { detected_by: 'user', prevention: { kind: 'centralized-boundary' }, class_regression_tests: [check] })
    write(check, 'const matrix = []; for (const row of matrix) verify(row)')
    write('tests/ux/full-walk/escapeLedger/FB-fixture.json', { id: 'FB-fixture', status: 'reviewed', manualReview: 'reviewed',
      rootCauseContract: contract, classCheck: { kind: 'matrix', file: check }, evidence: ['real task receipt'],
      completionCommits: [git('rev-parse', 'origin/main').trim()], ...overrides })
    commit()
  }
  // 另一条在途分支，从主线起，改了这个文件；做完回到自己的分支。
  run.elsewhere = (name, file) => {
    const mine = git('rev-parse', '--abbrev-ref', 'HEAD').trim()
    git('checkout', '-q', '-b', name, 'origin/main')
    fs.writeFileSync(path.join(cwd, file), name)
    git('add', '--', file)
    git('-c', 'user.name=Test', '-c', 'user.email=fixture@example.com', 'commit', '-qm', name, '--', file)
    git('update-ref', `refs/remotes/origin/${name}`, 'HEAD')
    git('checkout', '-q', mine)
  }
  return run
}

test('pr:open create admits a reviewed escape entry because no PR number exists yet; edit does not', () => {
  const run = fixture()
  run.commitLedger()
  const created = run(card, ['create'])
  assert.equal(created.status, 0, created.output)
  assert.deepEqual(created.calls, [['pr', 'create', '--body-file', 'draft file.md']])
  const edited = run(card, ['edit', '2134'])
  assert.equal(edited.status, 1, edited.output)
  assert.deepEqual(edited.calls, [])
  assert.match(edited.output, /转成 fixed/)
})

test('pr:open create still rejects an escape entry without a real commit or a class check, before any gh call', () => {
  for (const missing of [{ completionCommits: [] }, { classCheck: undefined }]) {
    const run = fixture()
    run.commitLedger(missing)
    const result = run(card, ['create'])
    assert.equal(result.status, 1, `${JSON.stringify(missing)}\n${result.output}`)
    assert.deepEqual(result.calls, [])
    assert.match(result.output, /转成 fixed/)
  }
})

test('pr:open replays #2134 and a merge-only rejection before any gh call', () => {
  const run = fixture()
  for (const args of [['create'], ['edit', '2134']]) {
    const bad = run('## 设计卡\n短版：调整交付规则。', args)
    assert.equal(bad.status, 1)
    assert.deepEqual(bad.calls, [])
    assert.match(bad.output, /设计卡缺格：1、2、3、4、9/)
    assert.match(bad.output, /没点名：CLAUDE.md/)
    const mergeOnly = run(card + '\n## 做了什么\n- 后续提交再补。', args)
    assert.equal(mergeOnly.status, 1, mergeOnly.output)
    assert.deepEqual(mergeOnly.calls, [])
    assert.match(mergeOnly.output, /判据通过（推送档/)
    assert.match(mergeOnly.output, /判据（合并档）没过/)
  }
})

test('a valid body passes both judgements and gh gets exactly one create or edit, including on write failure', () => {
  const run = fixture()
  for (const args of [['create', '--draft', '--title', '分支规则'], ['edit', '2134']]) {
    const result = run(card, args)
    assert.equal(result.status, 0, result.output)
    assert.match(result.output, /判据通过（推送档/)
    assert.match(result.output, /判据通过（合并档/)
    assert.deepEqual(result.calls, [['pr', ...args, '--body-file', 'draft file.md']])
  }
  const failed = run(card, ['--title', 'test'], 7)
  assert.equal(failed.status, 7)
  assert.equal(failed.calls.length, 1)
  assert.equal(failed.calls[0][1], 'create')
  assert.deepEqual(run(card, ['edit', '2134', '--body', 'other']).calls, [])
})

test('pr:open create says who else is changing the same files and still opens the PR; edit stays quiet', () => {
  const run = fixture()
  run.elsewhere('fix/rules', 'CLAUDE.md')
  const created = run(card, ['create'])
  assert.equal(created.status, 0, created.output)
  assert.match(created.output, /还有人在改同样的文件（只是告诉你，不拦）[\s\S]*- `fix\/rules` .*撞 1 个文件：`CLAUDE\.md`/)
  assert.equal(created.calls.length, 1)
  assert.doesNotMatch(run(card, ['edit', '2134']).output, /还有人在改/)
})
