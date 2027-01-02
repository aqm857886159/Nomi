import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { makeTempDir } from './_test-temp.mjs'
import { addedBoardFiles, changedBoardFiles } from './lib/boardApprovalSource.mjs'
import { LOCAL_PR_BODY_DRAFT, ghPullRequestBody, resolvePullRequestBody } from './lib/prBody.mjs'

// 这一组钉死的是 2026-09-18 之前那个坑的反面：正文**现取**，而且「取不到」和「正文是空的」
// 是两件不同的事。旧写法把 `github.event.pull_request.body`（push 那一刻的快照）当唯一来源，
// 于是 push 后补正文 = 判成没写 = 空提交重推换一轮 40 分钟（PR #804，正文比 push 晚 19 秒）。

test('正文不再来自事件负载：pull_request 事件里也是现取', () => {
  const calls = []
  const result = resolvePullRequestBody({
    env: { GITHUB_EVENT_NAME: 'pull_request', NOMI_PR_NUMBER: '812', PRIOR_ART_PR_BODY: '旧快照', DOOR_MAP_PR_BODY: '旧快照' },
    argv: ['node', 'check-pr-judgement.mjs'],
    fetchBody: (args) => {
      calls.push(args)
      return JSON.stringify({
        title: 'fix: 现在的标题',
        body: '现在的正文 docs/fixes/2026-09-18-x.root-cause.json',
        createdAt: '2026-09-18T00:00:00Z',
        files: [{ path: 'src/a.ts' }],
        headRefOid: 'abcdef1234567890abcdef1234567890abcdef12',
        baseRefOid: 'b'.repeat(40),
        comments: [{ id: 'c1', author: { login: 'reviewer' }, authorAssociation: 'OWNER', body: '通过 abcdef1', createdAt: '2026-09-18T00:05:00Z' }],
      })
    },
  })
  assert.equal(result.available, true)
  assert.equal(result.title, 'fix: 现在的标题')
  assert.equal(result.createdAt, '2026-09-18T00:00:00Z')
  assert.deepEqual(result.files, [{ path: 'src/a.ts', status: 'M' }])
  assert.equal(result.headRefOid, 'abcdef1234567890abcdef1234567890abcdef12')
  assert.equal(result.baseRefOid, 'b'.repeat(40))
  assert.deepEqual(result.comments, [{ id: 'c1', author: 'reviewer', authorAssociation: 'OWNER', body: '通过 abcdef1', createdAt: '2026-09-18T00:05:00Z' }])
  assert.match(result.body, /现在的正文/)
  assert.doesNotMatch(result.body, /旧快照/, '事件负载里的那份正文不许再被读到')
  assert.deepEqual(calls, [['pr', 'view', '812', '--json', 'title,body,createdAt,files,headRefOid,baseRefOid,baseRefName,comments,url']])
})

test('有 PR 地址或仓名时通过 REST 取回带可信最后编辑时间（updatedAt）的留言，失败则 fail-closed', () => {
  const calls = []
  const result = resolvePullRequestBody({
    env: { GITHUB_EVENT_NAME: 'pull_request', NOMI_PR_NUMBER: '812' },
    argv: ['node', 'check-pr-judgement.mjs'],
    fetchBody: (args) => {
      calls.push(args)
      if (args[0] === 'pr') {
        return JSON.stringify({
          title: 'fix: 含编辑留言',
          body: '正文',
          createdAt: '2026-09-18T00:00:00Z',
          url: 'https://github.com/aqm857886159/Nomi/pull/812',
          headRefOid: 'abcdef1234567890abcdef1234567890abcdef12',
          comments: [{ id: 'stale', body: '旧视图缺 updatedAt', createdAt: '2026-09-18T10:00:00Z' }],
        })
      }
      return JSON.stringify([
        [
          {
            id: 101,
            user: { login: 'reviewer' },
            author_association: 'OWNER',
            body: '不通过 abcdef1',
            created_at: '2026-09-18T10:00:00Z',
            updated_at: '2026-09-18T10:10:00Z',
          },
          {
            id: 102,
            user: { login: 'reviewer' },
            author_association: 'OWNER',
            body: '通过 abcdef1',
            created_at: '2026-09-18T10:05:00Z',
            updated_at: '2026-09-18T10:05:00Z',
          },
        ],
      ])
    },
  })
  assert.equal(result.available, true)
  assert.deepEqual(calls, [
    ['pr', 'view', '812', '--json', 'title,body,createdAt,files,headRefOid,baseRefOid,baseRefName,comments,url'],
    ['api', '--paginate', '--slurp', 'repos/aqm857886159/Nomi/issues/812/comments?per_page=100'],
  ])
  assert.deepEqual(result.comments, [
    { id: 101, author: 'reviewer', authorAssociation: 'OWNER', body: '不通过 abcdef1', createdAt: '2026-09-18T10:00:00Z', updatedAt: '2026-09-18T10:10:00Z' },
    { id: 102, author: 'reviewer', authorAssociation: 'OWNER', body: '通过 abcdef1', createdAt: '2026-09-18T10:05:00Z', updatedAt: '2026-09-18T10:05:00Z' },
  ])

  const failedComments = resolvePullRequestBody({
    env: { GITHUB_EVENT_NAME: 'pull_request', NOMI_PR_NUMBER: '812', GH_REPO: 'aqm857886159/Nomi' },
    argv: ['node', 'check-pr-judgement.mjs'],
    fetchBody: (args) => {
      if (args[0] === 'pr') return JSON.stringify({ title: 'fix: 失败对照', body: '正文', comments: [] })
      throw new Error('gh api 502 bad gateway')
    },
  })
  assert.equal(failedComments.available, false)
  assert.equal(failedComments.required, true, '取不到带 updated_at 的 REST 留言时不许静默降级为 createdAt 视图')
})

test('取不到 PR 标题时不能假设非 feat / fix', () => {
  const result = resolvePullRequestBody({ env: { GITHUB_EVENT_NAME: 'pull_request' }, fetchBody: () => '{"body":"正文"}' })
  assert.equal(result.available, false)
  assert.equal(result.required, true)
  assert.match(result.reason, /标题/)
})

test('pull_request 事件里取不到正文 = 红，不是跳过（拿不到证据就说拿不到）', () => {
  const result = resolvePullRequestBody({
    env: { GITHUB_EVENT_NAME: 'pull_request', NOMI_PR_NUMBER: '812' },
    argv: ['node', 'check-pr-judgement.mjs'],
    fetchBody: () => { throw new Error('gh: not authenticated\nrun gh auth login') },
  })
  assert.equal(result.available, false)
  assert.equal(result.required, true)
  assert.match(result.reason, /gh pr view 失败/)
  assert.match(result.reason, /NOMI_PR_BODY/, '要写明下一步')
})

test('本地默认跳过；加 --pr 才查：没有 PR 且没有草稿只是「今天没查成」，gh 本身坏了（命令找不到等）是红', () => {
  const skipped = resolvePullRequestBody({ env: {}, argv: ['node', 'check-prior-art.mjs'], fetchBody: () => 'x' })
  assert.equal(skipped.available, false)
  assert.equal(skipped.required, false)

  const asked = resolvePullRequestBody({
    env: {},
    argv: ['node', 'check-pr-judgement.mjs', '--pr'],
    fetchBody: () => { throw new Error('gh: command not found') },
    readDraft: () => null,
  })
  assert.equal(asked.available, false)
  assert.equal(asked.required, true, 'gh 本身坏了不是「没有 PR」：不许当没查')
  const noPr = resolvePullRequestBody({
    env: {},
    argv: ['node', 'check-pr-judgement.mjs', '--pr'],
    fetchBody: () => { throw new Error('no pull requests found for branch "x"') },
    readDraft: () => null,
  })
  assert.equal(noPr.available, false)
  assert.equal(noPr.required, false, '确认是没有 PR：本地不是最后一道闸，CI 侧仍然 fail-closed')

  // 本地没有 PR 号：gh 从当前分支自己认。
  const calls = []
  const found = resolvePullRequestBody({
    env: {},
    argv: ['node', 'check-pr-judgement.mjs', '--pr'],
    fetchBody: (args) => { calls.push(args); return '{"title":"feat: 示例","body":"body"}' },
  })
  assert.equal(found.available, true)
  assert.deepEqual(calls, [['pr', 'view', '--json', 'title,body,createdAt,files,headRefOid,baseRefOid,baseRefName,comments,url']])
})

test('空正文是「查过了而且是空的」，不是「没查成」', () => {
  const result = resolvePullRequestBody({ env: { NOMI_PR_BODY: '' }, argv: ['node', 'x.mjs'] })
  assert.equal(result.available, true)
  assert.equal(result.body, '')
})

test('还没有 PR：本地 --pr 取不到时读 .tmp-pr-body.md 草稿，按合并前的标准提前判；CI 里不读草稿', () => {
  const failing = () => { throw new Error('no pull requests found for branch') }
  const local = resolvePullRequestBody({ env: {}, argv: ['node', 'x.mjs', '--pr'], fetchBody: failing, readDraft: () => '## 设计卡\n草稿' })
  assert.equal(local.available, true)
  assert.equal(local.source, LOCAL_PR_BODY_DRAFT)
  assert.match(local.body, /草稿/)
  const ci = resolvePullRequestBody({ env: { GITHUB_EVENT_NAME: 'pull_request' }, argv: ['node', 'x.mjs'], fetchBody: failing, readDraft: () => '草稿' })
  assert.equal(ci.available, false, 'CI 里取不到就是红，不能被一个本地草稿文件顶替')
  assert.equal(ci.required, true)
})

// ── 2026-10-09 手动跑挂死：gh 没有超时、NOMI_PR_BODY_FILE 不被认 ──────────────────────

test('本地 --body-file 只读指定草稿，漏路径或读不到必须失败，CI 仍然现取', () => {
  const argv = ['node', 'check-pr-judgement.mjs', '--pr', '--stage=push', '--body-file', 'review draft.md']
  const options = { argv, env: {}, readFile: file => file, fetchBody: () => '{"title":"docs: 示例","body":"remote"}' }
  assert.deepEqual(resolvePullRequestBody(options), { available: true, body: 'review draft.md', source: '--body-file' })
  for (const input of [{ argv: argv.slice(0, -1) }, { readFile: () => { throw new Error('ENOENT') } }]) {
    const result = resolvePullRequestBody({ ...options, ...input })
    assert.equal(result.required, true)
    assert.match(result.reason, /--body-file/)
  }
  assert.equal(resolvePullRequestBody({ ...options, env: { GITHUB_EVENT_NAME: 'pull_request' } }).body, 'remote')
})

test('NOMI_PR_BODY_FILE：从文件读正文；NOMI_PR_BODY 优先；读不了 = required 的红，不回落到 gh', () => {
  const fromFile = resolvePullRequestBody({ env: { NOMI_PR_BODY_FILE: 'b.md' }, argv: ['node', 'x.mjs'], readFile: () => '## 设计卡\n文件', fetchBody: () => { throw new Error('不该调 gh') } })
  assert.equal(fromFile.available, true)
  assert.equal(fromFile.source, 'NOMI_PR_BODY_FILE')
  assert.match(fromFile.body, /文件/)
  const both = resolvePullRequestBody({ env: { NOMI_PR_BODY: '直接给', NOMI_PR_BODY_FILE: 'b.md' }, argv: ['node', 'x.mjs'], readFile: () => '文件' })
  assert.equal(both.body, '直接给')
  const unreadable = resolvePullRequestBody({ env: { NOMI_PR_BODY_FILE: 'nope.md' }, argv: ['node', 'x.mjs'], readFile: () => { throw new Error('ENOENT') }, fetchBody: () => { throw new Error('不该调 gh') } })
  assert.equal(unreadable.available, false)
  assert.equal(unreadable.required, true)
  assert.match(unreadable.reason, /NOMI_PR_BODY_FILE/)
})

test('必红：gh 一直不返回 → 在超时内明确报错（required），不挂、不回落到草稿', () => {
  const started = Date.now()
  const result = resolvePullRequestBody({
    env: {},
    argv: ['node', 'x.mjs', '--pr'],
    fetchBody: (args, cwd) => ghPullRequestBody(args, cwd, { bin: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], timeoutMs: 1500 }),
    readDraft: () => '草稿',
  })
  assert.ok(Date.now() - started < 15_000, '超时没生效')
  assert.equal(result.available, false)
  assert.equal(result.required, true)
  assert.match(result.reason, /超时/)
})

// ── gh 的错误要分类：只有「这个分支没有 PR」才允许走草稿 / 跳过，其余一律红（用真子进程模拟 gh）──────────

const fakeGh = (script) => (args, cwd) => ghPullRequestBody(args, cwd, { bin: process.execPath, args: ['-e', script], timeoutMs: 10_000 })

test('必红：gh 没登录（子进程退出码 4 + 登录提示）→ required 的红，不回落草稿、不跳过，并写明下一步', () => {
  const result = resolvePullRequestBody({
    env: {}, argv: ['node', 'x.mjs', '--pr'],
    fetchBody: fakeGh("console.error('To get started with GitHub CLI, please run:  gh auth login'); process.exit(4)"),
    readDraft: () => '草稿',
  })
  assert.equal(result.available, false)
  assert.equal(result.required, true)
  assert.match(result.reason, /gh auth login/)
  assert.match(result.reason, /NOMI_PR_BODY/)
})

test('必红：gh 命令不存在（ENOENT）→ required 的红，并写明怎么装 / 怎么直接给正文', () => {
  const result = resolvePullRequestBody({
    env: {}, argv: ['node', 'x.mjs', '--pr'],
    fetchBody: (args, cwd) => ghPullRequestBody(args, cwd, { bin: 'nomi-no-such-gh-binary' }),
    readDraft: () => '草稿',
  })
  assert.equal(result.available, false)
  assert.equal(result.required, true)
  assert.match(result.reason, /找不到 gh/)
})

test('对照：gh 明确说「no pull requests found for branch」才走草稿（子进程模拟）', () => {
  const result = resolvePullRequestBody({
    env: {}, argv: ['node', 'x.mjs', '--pr'],
    fetchBody: fakeGh("console.error('no pull requests found for branch \"topic\"'); process.exit(1)"),
    readDraft: () => '## 设计卡\n草稿',
  })
  assert.equal(result.available, true)
  assert.equal(result.source, LOCAL_PR_BODY_DRAFT)
})

function comparisonRepo() {
  const cwd = makeTempDir('nomi-pr-base-')
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
    fs.writeFileSync(path.join(cwd, file), value)
  }
  const commit = (name) => {
    git('add', '-A')
    git('commit', '-qm', name)
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q', '-b', 'topic')
  git('config', 'user.email', 't@t')
  git('config', 'user.name', 't')
  git('config', 'commit.gpgsign', 'false')
  const cli = (head, target) => execFileSync(process.execPath, [path.join(import.meta.dirname, 'lib/baseRevision.mjs'), head, target], { cwd, encoding: 'utf8' }).trim()
  return { cwd, git, write, commit, cli }
}

test('发版分支已有存盘改动和自写登记扩大，文档请求不背账，请求自己改存盘仍拦', async () => {
  const { pushComparison } = await import('./pre-push-contracts.mjs')
  const { cwd, git, write, commit, cli } = comparisonRepo()
  const manifest = 'electron/workspace/workspaceManifest.ts'
  const table = 'docs/engineering/test-routing.json'
  write(table, fs.readFileSync(path.resolve(import.meta.dirname, '..', table)))
  write('docs/engineering/generated-allowlist.json', '[]')
  const registry = 'docs/engineering/self-written.json'
  const glue = { id: 'glue', paths: ['src/glue.ts'] }
  write(registry, JSON.stringify({ domainRoots: [], entries: [glue] }))
  const main = commit('main')
  git('update-ref', 'refs/remotes/origin/main', main)
  write(manifest, 'export const schema = 1\n')
  write(registry, JSON.stringify({ domainRoots: [], entries: [glue, { id: 'extra', paths: ['src/extra.ts'] }] }))
  write('src/glue.ts', 'export const field = 1\n'.repeat(9))
  const fork = commit('release saves projects')
  git('update-ref', 'refs/remotes/origin/release/1', fork)
  write('docs/notes.md', '# notes\n')
  const docs = commit('notes only')
  const run = (base = '', head = '') => spawnSync(process.execPath, [path.join(import.meta.dirname, 'check-pr-judgement.mjs'), '--stage=merge'], {
    cwd, encoding: 'utf8',
    env: { ...process.env, GITHUB_EVENT_NAME: '', PR_JUDGEMENT_REPO_ROOT: cwd, PR_JUDGEMENT_BASE_REF: base, PR_JUDGEMENT_HEAD_REF: head, NOMI_PR_BODY: '1. 做了什么：补说明' },
  })
  const local = run()
  assert.equal(local.status, 0, local.stdout + local.stderr)
  const wrong = run(main, docs)
  assert.equal(wrong.status, 1)
  assert.match(wrong.stdout, /改存盘格式/)
  assert.match(wrong.stdout, /自写登记新增或扩大/)
  assert.match(wrong.stdout, /多了 9 行/)
  git('switch', '-qc', 'release', fork)
  write('electron/projects/otherSchema.ts', 'export const other = 1\n')
  const target = commit('other changes on target')
  assert.equal(cli(docs, target), fork)
  assert.deepEqual(pushComparison(cwd, docs, target), { base: fork, files: ['docs/notes.md'] })
  assert.equal(pushComparison(cwd, docs, main).base, main, '开在主线的请求不应改用更近的发版分支')
  assert.equal(run(fork, docs).stdout, local.stdout)
  git('switch', '-q', 'topic')
  write(manifest, 'export const schema = 2\n')
  const own = commit('save changes by this PR')
  git('switch', '-q', 'release')
  const red = run(cli(own, target), own)
  assert.equal(red.status, 1, red.stdout + red.stderr)
  assert.match(red.stdout, /改存盘格式/)
  assert.doesNotMatch(red.stdout, /自写登记新增或扩大/)
  assert.doesNotMatch(red.stdout, /多了 9 行/)
  assert.equal(run(cli(own, main), own).stdout, run(main, own).stdout)
  for (const invalid of [run('f'.repeat(40), docs), run(fork, 'f'.repeat(40))]) {
    assert.notEqual(invalid.status, 0)
    assert.match(invalid.stderr, /读不到比对用的提交/)
  }
  assert.throws(() => pushComparison(cwd, docs, 'f'.repeat(40)), /git fetch/)
})

test('交叉合并有两个最佳共同祖先，画板和签字入口按 git merge-base 同一起点并保留工作树', () => {
  const { cwd, git, write, commit, cli } = comparisonRepo()
  const file = (name) => 'docs/design/boards/old/' + name + '.board.json'
  write(file('old'), '{}')
  const root = commit('root')
  write(file('left'), '{}')
  const left = commit('left')
  git('switch', '-qc', 'right', root)
  write(file('right'), '{}')
  const right = commit('right')
  git('merge', '-q', '--no-edit', left)
  const target = git('rev-parse', 'HEAD')
  git('switch', '-q', 'topic')
  git('merge', '-q', '--no-edit', right)
  write(file('own'), '{}')
  const head = commit('own board')
  assert.equal(git('merge-base', '--all', head, target).split('\n').length, 2)
  const first = git('merge-base', head, target)
  write(file('old'), '{"changed":true}')
  write(file('new'), '{}')
  const added = new Set([file(first === left ? 'right' : 'left'), file('own'), file('new')])
  assert.deepEqual(addedBoardFiles(cwd, target), added)
  assert.deepEqual(changedBoardFiles(cwd, target), new Set([...added, file('old')]))
  assert.equal(cli(head, target), first)
})

test('分支并过主线、请求记着旧提交：只算自己改的；目标不是 main 或本机没有 origin/main 时照旧用请求记的', async () => {
  const { pushComparison } = await import('./pre-push-contracts.mjs')
  const { comparisonTarget } = await import('./check-fresh-base.mjs')
  const { cwd, git, write, commit } = comparisonRepo()
  write('README.md', 'x\n')
  const recorded = commit('main when the request was opened')
  write('docs/mine.md', 'mine\n')
  commit('my change')
  git('switch', '-qc', 'trunk', recorded)
  write('electron/theirs.ts', 'export const theirs = 1\n')
  const main = commit('main moved on')
  git('switch', '-q', 'topic')
  git('merge', '-q', '--no-edit', 'trunk')
  const head = git('rev-parse', 'HEAD')
  const stale = { base: recorded, files: ['docs/mine.md', 'electron/theirs.ts'] }
  const compare = (baseRefName) => pushComparison(cwd, head, comparisonTarget(cwd, { baseRefOid: recorded, baseRefName }))
  assert.deepEqual(compare('main'), stale, '本机没有 origin/main 时只能用请求记的')
  git('update-ref', 'refs/remotes/origin/main', main)
  assert.deepEqual(compare('main'), { base: main, files: ['docs/mine.md'] })
  assert.deepEqual(compare('feat/below'), stale, '叠着的分支照请求记的目标比')
})
