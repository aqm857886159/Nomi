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

/** 先后都记在一本里：`order` 是谁先谁后，`calls` 只留 gh 的。 */
const splitCalls = (all) => ({ order: all.map((call) => (call[0] === 'pr' ? `gh pr ${call[1]}` : call[0])), calls: all.filter((call) => !['整套检查', 'git push'].includes(call[0])) })

function fixture(changedRel = 'CLAUDE.md', content = '更新说明') {
  const cwd = makeTempDir('pr-open-')
  const bare = makeTempDir('pr-open-bare-')
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' })
  const commit = () => {
    git('add', '-A')
    git('-c', 'user.name=Test', '-c', 'user.email=fixture@example.com', 'commit', '-qm', 'fixture')
  }
  execFileSync('git', ['init', '--bare', '-q'], { cwd: bare })
  git('init', '-q')
  git('remote', 'add', 'origin', bare)
  git('checkout', '-q', '-b', 'fix/637-fixture')
  fs.mkdirSync(path.dirname(path.join(cwd, ROUTING_FILE)), { recursive: true })
  fs.copyFileSync(path.resolve(import.meta.dirname, '..', ROUTING_FILE), path.join(cwd, ROUTING_FILE))
  fs.writeFileSync(path.join(cwd, 'docs/engineering/self-written.json'), '{"entries":[]}\n')
  // 整套检查有自己的测试；这里只看开请求有没有先跑它、认不认它的结果
  fs.mkdirSync(path.join(cwd, 'scripts'))
  fs.writeFileSync(path.join(cwd, 'scripts/pre-push-contracts.mjs'), `
import fs from 'node:fs'
const leaked = Object.keys(process.env).filter((key) => key.startsWith('PR_JUDGEMENT_')).sort()
fs.appendFileSync(process.env.GH_CALLS, JSON.stringify([leaked.length ? '整套检查带进了判据变量:' + leaked.join(',') : '整套检查', process.env.NOMI_PR_BODY.slice(0, 8)]) + '\\n')
process.exitCode = Number(process.env.FULL_EXIT || 0)
`)
  commit()
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  fs.mkdirSync(path.dirname(path.join(cwd, changedRel)), { recursive: true })
  fs.writeFileSync(path.join(cwd, changedRel), content)
  commit()
  const headSha = git('rev-parse', 'HEAD').trim()
  git('push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/fix/637-fixture')
  fs.writeFileSync(
    path.join(cwd, '.git/hooks/pre-push'),
    `#!/usr/bin/env sh\nset -e\nROOT="$(git rev-parse --show-toplevel)"\nexec env NOMI_GIT_HOOK_DISPATCH=pre-push "${process.execPath.replaceAll('\\', '/')}" "$ROOT/scripts/pre-push-contracts.mjs" "$@"\n`,
    { mode: 0o755 },
  )
  // 「谁在改同样的文件」看的请求清单刚取过，测试不连网
  fs.writeFileSync(path.join(cwd, '.git/nomi-open-work.json'), JSON.stringify({ at: Date.now(), prs: [] }))

  const calls = path.join(cwd, 'calls')
  const preload = path.join(cwd, 'use fake gh.cjs')
  fs.writeFileSync(preload, `
const cp = require('node:child_process'), fs = require('node:fs'), exec = cp.execFileSync, spawn = cp.spawnSync
cp.execFileSync = (bin, args, options) => bin === 'gh'
  ? exec(process.execPath, [require.resolve('./fake gh.cjs'), ...args], options)
  : exec(bin, args, options)
cp.spawnSync = (bin, args, options) => {
  if (bin === 'git' && args?.[0] === 'push') fs.appendFileSync(process.env.GH_CALLS, JSON.stringify(['git push', ...args.slice(1)]) + '\\n')
  return spawn(bin, args, options)
}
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
  const run = (body, args, { exit = 0, viewHead = headSha, mergeMode = 'ok', isFork = false, base = 'main', judgementHead, full = 0, extraEnv = {} } = {}) => {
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
        FULL_EXIT: String(full),
        GH_VIEW_HEAD: viewHead,
        GH_MERGE_MODE: mergeMode,
        GH_IS_FORK: isFork ? '1' : '0',
        GH_BASE: base,
        PR_JUDGEMENT_REPO_ROOT: cwd,
        PR_JUDGEMENT_HEAD_REF: judgementHead,
        PR_JUDGEMENT_CREATED_AT: '2026-12-26T00:00:00Z',
        ...extraEnv,
      },
    })
    return {
      status: result.status,
      output: result.stdout + result.stderr,
      headSha,
      ...splitCalls(fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))),
    }
  }
  run.git = git
  run.headSha = headSha
  run.bareRef = (name = 'fix/637-fixture') => {
    try { return execFileSync('git', ['--git-dir', bare, 'rev-parse', `refs/heads/${name}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { return null }
  }
  run.dropRemote = (name = 'fix/637-fixture') => execFileSync('git', ['--git-dir', bare, 'update-ref', '-d', `refs/heads/${name}`])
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

test('pr:open --print-template outputs the 2-line PR template', () => {
  const res = spawnSync(process.execPath, [path.join(import.meta.dirname, 'pr-open.mjs'), '--', '--print-template'], { encoding: 'utf8' })
  assert.equal(res.status, 0, res.stderr)
  for (const line of ['1. 创作者感觉到什么：', '2. 怎么验的：']) {
    assert.ok(res.stdout.includes(line), `missing template line: ${line}`)
  }
})

test('pr:open create --draft & edit invoke gh once; create failure propagates exit status', () => {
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

test('pr:open 明确给出目标时优先按该分支判断，缺目标不调用 gh', () => {
  const run = fixture('electron/workspace/workspaceManifest.ts', 'export const schema = 1\n')
  run.git('update-ref', 'refs/remotes/origin/release/1', 'HEAD')
  const main = run(FIVE_LINE_BODY, ['create', '--base', 'main'])
  assert.equal(main.status, 0, main.output)
  assert.match(main.output, /底线命中 = 改存盘格式/)
  assert.deepEqual(main.order, ['整套检查', 'gh pr create'])
  const release = run(FIVE_LINE_BODY, ['create', '--base', 'release/1'])
  assert.equal(release.status, 0, release.output)
  assert.match(release.output, /底线命中 = （无）/)
  assert.deepEqual(release.order, ['整套检查', 'gh pr create'])
  for (const invalid of ['missing', 'release/1~1']) {
    const bad = run(FIVE_LINE_BODY, ['create', '--base', invalid])
    assert.notEqual(bad.status, 0)
    assert.deepEqual(bad.calls, [])
  }
})

test('pr:open Ready PR 只开请求、不挂自动合并，告诉接下来用 merge:pr', () => {
  const run = fixture('electron/generation/spendLedger.ts', 'export const cost = 1\n')
  const branch = 'fix/12-keep-original-version-size'
  const old = run.git('rev-parse', 'origin/main').trim()
  // 从当前工作树推 HEAD:refs/heads/... 后，同名本地分支仍在旧提交；判据认当前工作树的提交。
  run.git('update-ref', `refs/heads/${branch}`, old)
  run.git('update-ref', `refs/remotes/origin/${branch}`, 'HEAD')
  const args = ['create', '--head', branch]
  const created = run(FIVE_LINE_BODY, args, { judgementHead: old })
  assert.equal(created.status, 0, created.output)
  assert.match(created.output, /底线命中 = [^\n]*扣钱/)
  assert.deepEqual(created.calls, [['pr', ...args, '--body-file', 'draft file.md']])
  assert.match(created.output, /merge:pr -- 2431/)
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
  assert.deepEqual(created.calls.map((call) => call[1]), ['create'])

  const edited = run(FIVE_LINE_BODY, ['edit', '2134'])
  assert.equal(edited.status, 0, edited.output)
  assert.deepEqual(edited.calls, [['pr', 'edit', '2134', '--body-file', 'draft file.md']])
  assert.match(edited.output, /等非作者核对：扣钱[\s\S]*这次正文照样改上去/)
})

test('pr:open create says who else is changing the same files and still opens the PR; edit stays quiet', () => {
  const run = fixture()
  run.elsewhere('fix/rules', 'CLAUDE.md')
  const created = run(FIVE_LINE_BODY, ['create'])
  assert.equal(created.status, 0, created.output)
  assert.match(created.output, /还有人在改同样的文件（只是告诉你，不拦）[\s\S]*- `fix\/rules` .*撞 1 个文件：`CLAUDE\.md`/)
  assert.deepEqual(created.calls.map((call) => call[1]), ['create'])
  assert.doesNotMatch(run(FIVE_LINE_BODY, ['edit', '2134']).output, /还有人在改/)
})

test('pr:open 开正式请求先在本机跑整套检查，不过就不开；草稿和改正文不跑', () => {
  const run = fixture()
  assert.deepEqual(run(FIVE_LINE_BODY, ['create']).order, ['整套检查', 'gh pr create'])
  const withBase = run(FIVE_LINE_BODY, ['create', '--base', 'main'], { extraEnv: { PR_JUDGEMENT_FUTURE: '1' } })
  assert.equal(withBase.status, 0, withBase.output)
  assert.deepEqual(withBase.order, ['整套检查', 'gh pr create'])
  const red = run(FIVE_LINE_BODY, ['create'], { full: 1 })
  assert.equal(red.status, 1, red.output)
  assert.deepEqual(red.order, ['整套检查'])
  assert.match(red.output, /整套检查没过，没开请求/)
  assert.deepEqual(run(FIVE_LINE_BODY, ['create', '--draft'], { full: 1 }).order, ['gh pr create'])
  assert.deepEqual(run(FIVE_LINE_BODY, ['edit', '2134'], { full: 1 }).order, ['gh pr edit'])
})

test('pr:open 新开请求要分支名带单号；改已有请求不查', () => {
  const run = fixture()
  run.git('checkout', '-q', '-b', 'fix/keep-0-25-2')
  for (const args of [['create'], ['create', '--draft'], ['create', '--head', 'someone:chore/no-number']]) {
    const blocked = run(FIVE_LINE_BODY, args)
    assert.equal(blocked.status, 1, blocked.output)
    assert.deepEqual(blocked.order, [])
    assert.match(blocked.output, /没开请求[\s\S]*fix\/637-短名[\s\S]*先开一张单/)
  }
  assert.equal(run(FIVE_LINE_BODY, ['edit', '2134']).status, 0)
  assert.equal(run(FIVE_LINE_BODY, ['create', '--draft', '--head', 'someone:fix/637-name']).status, 0)
})

test('pr:open 新分支没推过时自己推上去，经 pre-push 钩子只跑一遍整套再开请求', () => {
  const run = fixture()
  run.dropRemote()
  assert.equal(run.bareRef(), null)
  const created = run(FIVE_LINE_BODY, ['create', '--title', '更新说明'])
  assert.equal(created.status, 0, created.output)
  assert.deepEqual(created.order, ['git push', '整套检查', 'gh pr create'])
  assert.equal(run.bareRef(), run.headSha)
  assert.equal(created.calls.length, 1)
})

test('pr:open 新分支整套红了：没推上远端也没开请求', () => {
  const run = fixture()
  run.dropRemote()
  const red = run(FIVE_LINE_BODY, ['create', '--title', '更新说明'], { full: 1 })
  assert.equal(red.status, 1, red.output)
  assert.deepEqual(red.order, ['git push', '整套检查'])
  assert.equal(run.bareRef(), null)
  assert.deepEqual(red.calls, [])
})

test('pr:open 远端已经是这个提交：整套跑一次、不推、开一次', () => {
  const run = fixture()
  assert.equal(run.bareRef(), run.headSha)
  const created = run(FIVE_LINE_BODY, ['create', '--title', '更新说明'])
  assert.equal(created.status, 0, created.output)
  assert.deepEqual(created.order, ['整套检查', 'gh pr create'])
  assert.equal(created.calls.length, 1)
})
