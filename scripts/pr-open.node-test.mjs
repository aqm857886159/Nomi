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

  const calls = path.join(cwd, 'calls')
  // 照真 gh：建 PR 印 PR 地址，贴评论印评论地址。
  fs.writeFileSync(path.join(cwd, 'gh'), `#!/usr/bin/env node
const args = process.argv.slice(2)
require('node:fs').appendFileSync(process.env.GH_CALLS, JSON.stringify(args) + '\\n')
process.exitCode = Number(process.env.GH_EXIT)
if (args[1] === process.env.GH_FAIL) process.exit(1)
const pr = 'https://github.com/aqm857886159/Nomi/pull/2250'
if (args[1] === 'create') console.log(pr)
if (args[1] === 'comment') console.log(pr + '#issuecomment-99')
`, { mode: 0o755 })
  const run = (body, args, exit = 0, fail = '') => {
    fs.writeFileSync(path.join(cwd, 'draft file.md'), body)
    fs.writeFileSync(calls, '')
    const result = spawnSync(process.execPath, [path.join(import.meta.dirname, 'pr-open.mjs'), '--', ...args, '--body-file', 'draft file.md'], {
      cwd, encoding: 'utf8',
      env: { ...process.env, PATH: cwd + path.delimiter + process.env.PATH, GH_CALLS: calls, GH_EXIT: String(exit), GH_FAIL: fail, HOME: '/Users/jane', USERPROFILE: '/Users/jane',
        PR_JUDGEMENT_REPO_ROOT: cwd, NOMI_PR_BODY: card, PR_JUDGEMENT_CREATED_AT: '2020-01-01' },
    })
    return { status: result.status, output: result.stdout + result.stderr,
      draft: fs.readFileSync(path.join(cwd, 'draft file.md'), 'utf8'),
      calls: fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) }
  }
  // 四类改动（花钱），和另一条线写好的验收报告。
  run.commitFourClass = () => {
    fs.mkdirSync(path.join(cwd, 'src'))
    fs.writeFileSync(path.join(cwd, 'src/spendFixture.ts'), 'export const price = 1\n')
    commit()
    return git('rev-parse', 'HEAD').trim()
  }
  run.report = (text) => fs.writeFileSync(path.join(cwd, 'report.md'), text)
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

const reportOf = (head, first = '通过：价格对得上', extra = '') => `${first}\n\n- 验收线：V-price\n- 验收 HEAD：${head}\n${extra}`
const fourClass = (head) => [
  '## 设计卡', '- 线/负责人：I-price', '- 出口：不涉及：单测夹具',
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `- ★${n}：第 ${n} 格写了这次改动的具体内容和理由。`),
  '### 功能分类', '- [x] 花钱',
  '## 验收证据', '- spend-walks：tests/ux/agent-spend-card.walk.mjs', '- spend-paid-sample：协调豁免：单测夹具，合并前补跑',
  '- spend-fault-injection：tests/ux/full-walk/playbooks/pb07-failure-kinds.walk.mjs',
  '## 独立验收', '- 验收线：V-price', '- 报告首行：通过：价格对得上', `- 验收 HEAD：${head}`,
  '## 碰到的规则与门岗', '- CLAUDE.md：更新并行纪律',
].join('\n')

test('四类改动带报告文件：一条命令建 PR、贴评论、写好链接；再验一轮用 edit 也一样', () => {
  const run = fixture()
  const head = run.commitFourClass()
  run.report(reportOf(head))
  const comment = ['pr', 'comment', '2250', '--body-file', 'report.md']
  const created = run(fourClass(head), ['create', '--draft', '--title', '价格', '--report', 'report.md'])
  assert.equal(created.status, 0, created.output)
  assert.deepEqual(created.calls, [
    ['pr', 'create', '--draft', '--title', '价格', '--body-file', 'draft file.md'], comment,
    ['pr', 'edit', '2250', '--title', '价格', '--body-file', 'draft file.md'],
  ])
  assert.match(created.draft, /^## 独立验收\n\n- 报告：https:\/\/github\.com\/aqm857886159\/Nomi\/pull\/2250#issuecomment-99\n- 验收线：V-price$/m)
  assert.match(created.output, /判据通过（合并档[^]*判据通过（合并档/, '写进链接后的正文再过一次合并档')
  const edited = run(fourClass(head), ['edit', '2250', '--report', 'report.md'])
  assert.equal(edited.status, 0, edited.output)
  assert.deepEqual(edited.calls, [comment, ['pr', 'edit', '2250', '--body-file', 'draft file.md']])
})

test('四类改动没给报告、报告没过、报告带本机路径或用户名、草稿没有独立验收一节：都不建 PR', () => {
  const run = fixture()
  const head = run.commitFourClass()
  const body = fourClass(head)
  const withReport = ['create', '--report', 'report.md']
  for (const [name, report, args, expected, draft = body] of [
    ['没给报告', reportOf(head), ['create'], /没有带报告链接/],
    ['报告不通过', reportOf(head, '不通过：价格少一位'), withReport, /不通过/],
    ['报告验的是别的版本', reportOf('0'.repeat(40)), withReport, /报告里的验收 HEAD/],
    ['mac 路径', reportOf(head, undefined, '截图在 `/Users/jane/shots/a.png`'), withReport, /本机路径或用户名（\/Users\/jane/],
    ['Windows 路径', reportOf(head, undefined, String.raw`截图在 D:\shots\a.png`), withReport, /本机路径或用户名（D:/],
    ['用户名', reportOf(head, undefined, '跑的人是 jane。'), withReport, /本机路径或用户名（jane/],
    ['没有独立验收一节', reportOf(head), withReport, /草稿里没有/, card],
  ]) {
    run.report(report)
    const result = run(draft, args)
    assert.equal(result.status, 1, `${name}\n${result.output}`)
    assert.deepEqual(result.calls, [], name)
    assert.match(result.output, expected, name)
    assert.equal(result.draft, draft, name)
  }
  run.report(reportOf(head, undefined, '参考 https://example.com/users/janet 和 docs/evidence/a.png'))
  assert.equal(run(body, withReport).status, 0, '网址、仓库内路径、只是长得像的词不拦')
})

test('PR 建好但评论没贴上：说清 PR 号和接着跑哪一句，草稿不动', () => {
  const run = fixture()
  const head = run.commitFourClass()
  run.report(reportOf(head))
  const result = run(fourClass(head), ['create', '--report', 'report.md'], 0, 'comment')
  assert.equal(result.status, 1)
  assert.match(result.output, /PR #2250 在，报告没贴上[^]*pr:open edit 2250，带上同样的 --report/)
  assert.equal(result.draft, fourClass(head))
})
