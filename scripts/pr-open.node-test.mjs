import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { makeTempDir } from './_test-temp.mjs'
import { ROUTING_FILE } from './pr-judgement-lib.mjs'

const FIVE_LINE_BODY = [
  '1. 做了什么：更新说明文档。',
  '2. 创作者感觉到什么：文案更清晰。',
  '3. 怎么验的（带图）：本地运行 node:test 通过。',
  '4. 碰没碰钱和老项目：没碰钱，没碰老项目。',
  '5. 删了什么：无。',
].join('\n')

// A call that slips past the test double must not reach a real account. Leave PATH alone: on Linux git lives next to gh.
const isolated = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:gh_.*|github_token)$/i.test(key)))

function fixture(changedRel = 'CLAUDE.md', content = '更新说明') {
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
  fs.mkdirSync(path.dirname(path.join(cwd, changedRel)), { recursive: true })
  fs.writeFileSync(path.join(cwd, changedRel), content)
  commit()
  const headSha = git('rev-parse', 'HEAD').trim()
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
const fs = require('node:fs')
const args = process.argv.slice(2)
fs.appendFileSync(process.env.GH_CALLS, JSON.stringify(args) + '\\n')
if (args[0] === 'pr' && args[1] === 'create') {
  const exit = Number(process.env.GH_EXIT || 0)
  if (exit === 0) process.stdout.write('https://github.com/o/r/pull/2431\\n')
  process.exitCode = exit
} else if (args[0] === 'pr' && args[1] === 'view') {
  const view = {
    number: 2431,
    headRefOid: process.env.GH_VIEW_HEAD || '',
    baseRefName: process.env.GH_BASE,
    isCrossRepository: process.env.GH_IS_FORK === '1',
    isDraft: false,
    state: 'OPEN',
  }
  process.stdout.write(JSON.stringify(view))
  process.exitCode = 0
} else if (args[0] === 'api') {
  process.stdout.write(args[1].endsWith('/main') ? '["Quality Gate","PR Body"]' : '[]')
} else if (args[0] === 'pr' && args[1] === 'merge') {
  const mode = process.env.GH_MERGE_MODE || 'ok'
  if (mode === 'repo-disabled' && args.includes('--auto')) {
    process.stderr.write('GraphQL: Pull request Auto merge is not allowed for this repository (enablePullRequestAutoMerge)\\n')
    process.exitCode = 1
  } else if (mode === 'clean-fallback' && args.includes('--auto')) {
    process.stderr.write('GraphQL: Pull request is in clean status (enablePullRequestAutoMerge)\\n')
    process.exitCode = 1
  } else if (mode === 'error') {
    process.stderr.write('GraphQL: Head branch was modified (enablePullRequestAutoMerge)\\n')
    process.exitCode = 1
  } else {
    process.exitCode = 0
  }
} else {
  process.exitCode = Number(process.env.GH_EXIT || 0)
}
`)
  const run = (body, args, { exit = 0, viewHead = headSha, mergeMode = 'ok', isFork = false, base = 'main', judgementHead } = {}) => {
    fs.writeFileSync(path.join(cwd, 'draft file.md'), body)
    fs.writeFileSync(calls, '')
    const result = spawnSync(process.execPath, ['--require', preload, path.join(import.meta.dirname, 'pr-open.mjs'), '--', ...args, '--body-file', 'draft file.md'], {
      cwd,
      encoding: 'utf8',
      env: {
        ...isolated,
        GH_CONFIG_DIR: cwd,
        GH_TOKEN: 'no-account',
        GH_CALLS: calls,
        GH_EXIT: String(exit),
        GH_VIEW_HEAD: viewHead,
        GH_MERGE_MODE: mergeMode,
        GH_IS_FORK: isFork ? '1' : '0',
        GH_BASE: base,
        PR_JUDGEMENT_REPO_ROOT: cwd,
        PR_JUDGEMENT_HEAD_REF: judgementHead,
        PR_JUDGEMENT_CREATED_AT: '2026-12-26T00:00:00Z',
      },
    })
    return {
      status: result.status,
      output: result.stdout + result.stderr,
      headSha,
      calls: fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)),
    }
  }
  run.git = git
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

test('pr:open --print-template outputs the 5-line PR template', () => {
  const res = spawnSync(process.execPath, [path.join(import.meta.dirname, 'pr-open.mjs'), '--', '--print-template'], { encoding: 'utf8' })
  assert.equal(res.status, 0, res.stderr)
  for (const line of ['1. 做了什么：', '2. 创作者感觉到什么：', '3. 怎么验的（带图）：', '4. 碰没碰钱和老项目：', '5. 删了什么：']) {
    assert.ok(res.stdout.includes(line), `missing template line: ${line}`)
  }
})

test('pr:open create --draft & edit invoke gh once without enabling auto-merge; create failure propagates exit status', () => {
  const run = fixture()
  for (const args of [['create', '--draft', '--title', '更新说明'], ['edit', '2134']]) {
    const result = run(FIVE_LINE_BODY, args)
    assert.equal(result.status, 0, result.output)
    assert.deepEqual(result.calls, [['pr', ...args, '--body-file', 'draft file.md']])
  }
  const failed = run(FIVE_LINE_BODY, ['--title', 'test'], { exit: 7 })
  assert.equal(failed.status, 7)
  assert.equal(failed.calls.length, 1)
  assert.equal(failed.calls[0][1], 'create')
  assert.deepEqual(run(FIVE_LINE_BODY, ['edit', '2134', '--body', 'other']).calls, [])
})

test('pr:open Ready PR（正例：纯 UI 文案改动 + 5 行正文 + 零人工评论）自动挂载 --auto --merge --delete-branch --match-head-commit', () => {
  const run = fixture('src/i18n/locales/en.json', '{"hello": "world"}\n')
  const created = run(FIVE_LINE_BODY, ['create', '--title', 'copy: polish welcome text'])
  assert.equal(created.status, 0, created.output)
  assert.deepEqual(created.calls, [
    ['pr', 'create', '--title', 'copy: polish welcome text', '--body-file', 'draft file.md'],
    ['pr', 'view', '2431', '--json', 'number,headRefOid,baseRefName,isCrossRepository,isDraft,state'],
    ['api', 'repos/{owner}/{repo}/branches/main', '--jq', '.protection.required_status_checks.contexts'],
    ['pr', 'merge', '2431', '--auto', '--merge', '--delete-branch', '--match-head-commit', created.headSha],
  ])

  // 仓库尚未开启 Auto-Merge → 打印明确警告，不令 pr:open 失败
  const repoDisabled = run(FIVE_LINE_BODY, ['create', '--title', 'copy: repo setting pending'], { mergeMode: 'repo-disabled' })
  assert.equal(repoDisabled.status, 0, repoDisabled.output)
  assert.match(repoDisabled.output, /Pull request Auto merge is not allowed for this repository/)

  // 远端 headRefOid 与本地提交 SHA 不一致 → 必拦失败，绝不调用 gh pr merge
  const mismatch = run(FIVE_LINE_BODY, ['create', '--title', 'copy: sha mismatch'], { viewHead: '0'.repeat(40) })
  assert.equal(mismatch.status, 1, mismatch.output)
  assert.match(mismatch.output, /不一致/)
  assert.equal(mismatch.calls.some((call) => call[1] === 'merge'), false)

  // 其他真实错误 → 必拦失败
  const realErr = run(FIVE_LINE_BODY, ['create', '--title', 'copy: real error'], { mergeMode: 'error' })
  assert.equal(realErr.status, 1, realErr.output)
  assert.match(realErr.output, /开启自动合并失败/)
})

test('pr:open 给全仓上新锁的请求照开，但不挂自动合并，说清接下来怎么做', () => {
  const run = fixture('package.json', '{"scripts":{"check:new-lock":"node x.mjs"}}\n')
  const created = run(FIVE_LINE_BODY, ['create', '--title', 'chore: new lock'])
  assert.equal(created.status, 0, created.output)
  assert.deepEqual(created.calls.map((call) => call[1]), ['create', 'view'])
  assert.match(created.output, /没开自动合并：它给全仓上了新锁（新检查 check:new-lock）[\s\S]*merge:pr -- 2431/)
})

test('pr:open 开到没有必过检查的分支（发版分支）时照开，但不挂自动合并：那里挂上就当场合掉', () => {
  const base = 'release/0.26.0'
  const created = fixture()(FIVE_LINE_BODY, ['create', '--base', base], { base })
  assert.equal(created.status, 0, created.output)
  assert.deepEqual(created.calls.map((call) => call[1]), ['create', 'view', `repos/{owner}/{repo}/branches/${encodeURIComponent(base)}`])
  assert.match(created.output, /没开自动合并：release\/0\.26\.0 没有定必过的检查[\s\S]*merge:pr -- 2431/)
})

test('pr:open --head 只指定远端分支，判据和同仓自动合并锁定当前工作树的提交', () => {
  const run = fixture('electron/generation/spendLedger.ts', 'export const cost = 1\n')
  const branch = 'fix/keep-original-version-size'
  const old = run.git('rev-parse', 'origin/main').trim()
  // 从当前工作树推 HEAD:refs/heads/... 后，同名本地分支仍在旧提交。
  run.git('update-ref', `refs/heads/${branch}`, old)
  run.git('update-ref', `refs/remotes/origin/${branch}`, 'HEAD')
  const args = ['create', '--head', branch]
  const created = run(FIVE_LINE_BODY, args, { judgementHead: old })
  assert.equal(created.status, 0, created.output)
  assert.match(created.output, /底线命中 = [^\n]*扣钱/)
  assert.deepEqual(created.calls[0], ['pr', ...args, '--body-file', 'draft file.md'])
  assert.deepEqual(created.calls[3], ['pr', 'merge', '2431', '--auto', '--merge', '--delete-branch', '--match-head-commit', created.headSha])

  for (const options of [{ viewHead: old }, { isFork: true }]) {
    const refused = run(FIVE_LINE_BODY, args, options)
    assert.equal(refused.status, 1, refused.output)
    assert.deepEqual(refused.calls.map((call) => call[1]), ['create', 'view'])
  }
})

test('pr:open blocks leaked secrets or local paths before calling gh', () => {
  const run = fixture()
  const leaked = `${FIVE_LINE_BODY}\n日志见 ${['', 'Users', 'alice', 'run.log'].join('/')}\n`
  for (const args of [['create'], ['edit', '2134']]) {
    const blocked = run(leaked, args)
    assert.equal(blocked.status, 1, blocked.output)
    assert.deepEqual(blocked.calls, [])
    assert.match(blocked.output, /敏感信息/)
  }
})

test('pr:open lets a bottom-line body without 通过 be created or edited, and edit still says what merging needs', () => {
  const run = fixture('electron/generation/spendLedger.ts', 'export const cost = 1\n')
  const created = run(FIVE_LINE_BODY, ['create'])
  assert.equal(created.status, 0, created.output)
  assert.equal(created.calls[0][1], 'create')
  assert.equal(created.calls.at(-1)[1], 'merge')
  assert.ok(created.calls.at(-1).includes('--auto'))

  const edited = run(FIVE_LINE_BODY, ['edit', '2134'])
  assert.equal(edited.status, 0, edited.output)
  assert.deepEqual(edited.calls, [['pr', 'edit', '2134', '--body-file', 'draft file.md']])
  assert.match(edited.output, /碰底线（扣钱）[\s\S]*这次正文照样改上去/)
})

test('pr:open create says who else is changing the same files and still opens the PR; edit stays quiet', () => {
  const run = fixture()
  run.elsewhere('fix/rules', 'CLAUDE.md')
  const created = run(FIVE_LINE_BODY, ['create'])
  assert.equal(created.status, 0, created.output)
  assert.match(created.output, /还有人在改同样的文件（只是告诉你，不拦）[\s\S]*- `fix\/rules` .*撞 1 个文件：`CLAUDE\.md`/)
  assert.equal(created.calls.length, 4)
  assert.deepEqual(created.calls[0].slice(0, 2), ['pr', 'create'])
  assert.deepEqual(created.calls.at(-1).slice(0, 3), ['pr', 'merge', '2431'])
  assert.doesNotMatch(run(FIVE_LINE_BODY, ['edit', '2134']).output, /还有人在改/)
})
