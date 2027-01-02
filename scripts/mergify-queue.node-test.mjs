// Mergify 合并队列（.mergify.yml + scripts/lib/mergifyQueue.mjs + PR Body 批次核验）行为与反例测试。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'

import { makeTempDir } from './_test-temp.mjs'
import { bottomLineRulesOf } from './lib/bottomLinePaths.mjs'
import {
  MERGIFY_BOT_LOGIN,
  MERGIFY_QUEUE_BRANCH_PREFIX,
  isTrustedMergifyQueuePr,
  verifyMergifyBatchPrBodies,
} from './lib/mergifyQueue.mjs'
import { PR_BODY_CHECK_NAME } from './lib/prBodyCheck.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function makeRepoWithNote(t, noteJson, noteRef = 'refs/notes/mergify/main') {
  const root = makeTempDir('mergify-notes-')
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const remote = path.join(root, 'remote')
  const work = path.join(root, 'work')
  fs.mkdirSync(remote)
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd, encoding: 'utf8' }).trim()
  git(remote, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(remote, 'README.md'), 'init\n')
  git(remote, 'add', '.')
  git(remote, 'commit', '-qm', 'init')
  const headSha = git(remote, 'rev-parse', 'HEAD')
  if (noteJson !== null) {
    git(remote, 'notes', `--ref=${noteRef}`, 'add', '-m', typeof noteJson === 'string' ? noteJson : JSON.stringify(noteJson), headSha)
  }
  git(root, 'clone', '-q', remote, work)
  return { work, headSha }
}

function makeFakeGh(prs) {
  return (args) => {
    const endpoint = args.at(-1)
    const pullMatch = /^repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/.exec(endpoint)
    if (pullMatch) {
      const entry = prs[Number(pullMatch[1])]
      if (!entry || entry.error) throw new Error(entry?.error ?? 'HTTP 404 Not Found')
      return JSON.stringify(entry.pr)
    }
    const runsMatch = /^repos\/[^/]+\/[^/]+\/commits\/([0-9a-f]{40})\/check-runs\?/.exec(endpoint)
    if (runsMatch) {
      const entry = Object.values(prs).find((item) => item?.pr?.head?.sha === runsMatch[1])
      if (!entry || entry.runsError) throw new Error(entry?.runsError ?? 'HTTP 502 Bad Gateway')
      return JSON.stringify(entry.runsPages)
    }
    throw new Error(`unexpected gh args: ${args.join(' ')}`)
  }
}

const okCheckRun = (sha, overrides = {}) => ({
  name: PR_BODY_CHECK_NAME,
  status: 'completed',
  conclusion: 'success',
  head_sha: sha,
  started_at: '2027-01-02T01:00:00Z',
  completed_at: '2027-01-02T01:00:20Z',
  html_url: 'https://github.com/aqm857886159/Nomi/actions/runs/1/job/1',
  app: { slug: 'github-actions' },
  ...overrides,
})

test('Mergify 并车批次 PR Body 核验：仅信本仓 mergify[bot] 队列分支；逐份查原 PR 当前 head，任一不绿或查不到必红', (t) => {
  // 1) 身份校验：分支名、机器人作者、本仓来源三者缺一不可
  assert.equal(isTrustedMergifyQueuePr({
    eventName: 'pull_request',
    authorLogin: MERGIFY_BOT_LOGIN,
    headRef: `${MERGIFY_QUEUE_BRANCH_PREFIX}main/batch-1`,
    headRepoFullName: 'aqm857886159/Nomi',
    repository: 'aqm857886159/Nomi',
  }), true)
  for (const spoof of [
    { eventName: 'pull_request', authorLogin: 'aqm857886159', headRef: `${MERGIFY_QUEUE_BRANCH_PREFIX}main/fake`, headRepoFullName: 'aqm857886159/Nomi', repository: 'aqm857886159/Nomi' },
    { eventName: 'pull_request', authorLogin: MERGIFY_BOT_LOGIN, headRef: `${MERGIFY_QUEUE_BRANCH_PREFIX}main/fake`, headRepoFullName: 'evil/Nomi', repository: 'aqm857886159/Nomi' },
    { eventName: 'pull_request', authorLogin: MERGIFY_BOT_LOGIN, headRef: 'mergify/bp/main/pr-1', headRepoFullName: 'aqm857886159/Nomi', repository: 'aqm857886159/Nomi' },
    { eventName: 'push', authorLogin: MERGIFY_BOT_LOGIN, headRef: `${MERGIFY_QUEUE_BRANCH_PREFIX}main/batch-1`, headRepoFullName: 'aqm857886159/Nomi', repository: 'aqm857886159/Nomi' },
  ]) {
    assert.equal(isTrustedMergifyQueuePr(spoof), false, JSON.stringify(spoof))
  }

  // 2) 正例：真实 git fetch + refs/notes/mergify/* 读出两份原 PR（含一份已合入的前置推测 PR），均在当前 head 上 PR Body 为绿
  const sha1 = '1'.repeat(40)
  const sha2 = '2'.repeat(40)
  const { work, headSha } = makeRepoWithNote(t, {
    pull_requests: [{ number: 101 }, { number: 102 }],
    checking_base_sha: 'a'.repeat(40),
  }, 'refs/notes/mergify/mergify/merge-queue/main/batch-1')
  const pass = verifyMergifyBatchPrBodies({
    cwd: work,
    headSha,
    repo: 'aqm857886159/Nomi',
    batchPrNumber: 999,
    execGh: makeFakeGh({
      101: { pr: { state: 'closed', merged: true, draft: false, head: { sha: sha1 } }, runsPages: [{ total_count: 1, check_runs: [okCheckRun(sha1)] }] },
      102: { pr: { state: 'open', merged: false, draft: false, head: { sha: sha2 } }, runsPages: [{ total_count: 1, check_runs: [okCheckRun(sha2)] }] },
    }),
  })
  assert.equal(pass.ok, true, pass.lines.join('\n'))
  assert.deepEqual(pass.members, [101, 102])

  // 3) 反例（fail-closed）：缺 note、任一原 PR 检查红 / 在跑 / 缺失 / 接口报错 / 草稿 / 未合关闭 / 伪造非 github-actions 应用 → 全红
  const missingNote = makeRepoWithNote(t, null)
  assert.equal(verifyMergifyBatchPrBodies({ cwd: missingNote.work, headSha: missingNote.headSha, repo: 'aqm857886159/Nomi', execGh: makeFakeGh({}) }).ok, false)

  for (const [label, pr102] of [
    ['检查失败', { pr: { state: 'open', merged: false, draft: false, head: { sha: sha2 } }, runsPages: [{ total_count: 1, check_runs: [okCheckRun(sha2, { conclusion: 'failure' })] }] }],
    ['检查仍在跑', { pr: { state: 'open', merged: false, draft: false, head: { sha: sha2 } }, runsPages: [{ total_count: 1, check_runs: [okCheckRun(sha2, { status: 'in_progress', conclusion: null })] }] }],
    ['没有 PR Body 检查', { pr: { state: 'open', merged: false, draft: false, head: { sha: sha2 } }, runsPages: [{ total_count: 0, check_runs: [] }] }],
    ['第三方 app 冒充同名检查', { pr: { state: 'open', merged: false, draft: false, head: { sha: sha2 } }, runsPages: [{ total_count: 1, check_runs: [okCheckRun(sha2, { app: { slug: 'third-party-bot' } })] }] }],
    ['查询原 PR 报错', { error: 'HTTP 500 Internal Server Error' }],
    ['查询 check-runs 报错', { pr: { state: 'open', merged: false, draft: false, head: { sha: sha2 } }, runsError: 'HTTP 503' }],
    ['原 PR 变回草稿', { pr: { state: 'open', merged: false, draft: true, head: { sha: sha2 } }, runsPages: [{ total_count: 1, check_runs: [okCheckRun(sha2)] }] }],
    ['原 PR 未合入已关闭', { pr: { state: 'closed', merged: false, draft: false, head: { sha: sha2 } }, runsPages: [{ total_count: 1, check_runs: [okCheckRun(sha2)] }] }],
  ]) {
    const res = verifyMergifyBatchPrBodies({
      cwd: work,
      headSha,
      repo: 'aqm857886159/Nomi',
      batchPrNumber: 999,
      execGh: makeFakeGh({
        101: { pr: { state: 'open', merged: false, draft: false, head: { sha: sha1 } }, runsPages: [{ total_count: 1, check_runs: [okCheckRun(sha1)] }] },
        102: pr102,
      }),
    })
    assert.equal(res.ok, false, `${label} 必须 fail-closed 判红`)
  }

  // 4) 端到端通过 scripts/check-pr-judgement.mjs 验证：可信 Mergify 队列缺 note 时必非零退出
  const cli = spawnSync(process.execPath, [path.join(repoRoot, 'scripts/check-pr-judgement.mjs'), '--stage=merge'], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      PR_JUDGEMENT_REPO_ROOT: missingNote.work,
      PR_JUDGEMENT_HEAD_REF: missingNote.headSha,
      GITHUB_EVENT_NAME: 'pull_request',
      GH_REPO: 'aqm857886159/Nomi',
      NOMI_PR_NUMBER: '999',
      PR_AUTHOR_LOGIN: MERGIFY_BOT_LOGIN,
      PR_HEAD_REF: `${MERGIFY_QUEUE_BRANCH_PREFIX}main/batch-1`,
      PR_HEAD_REPO: 'aqm857886159/Nomi',
    },
  })
  assert.equal(cli.status, 1, cli.stdout + cli.stderr)
  assert.match(cli.stderr, /无法读取 Mergify 批次成员/)
})

test('.mergify.yml 符合现行非废弃配置结构并由放行权限名单守护', () => {
  const cfg = load(fs.readFileSync(path.join(repoRoot, '.mergify.yml'), 'utf8'))
  assert.equal(cfg.pull_request_rules, undefined, '不使用已废弃的 pull_request_rules.actions.queue')
  assert.equal(cfg.merge_queue?.mode, undefined, '不使用已废弃的 merge_queue.mode')
  assert.equal(cfg.merge_queue?.reset_on_external_merge, 'always')

  const auto = cfg.merge_protections_settings?.auto_merge_conditions
  assert.ok(Array.isArray(auto), '必须配置 merge_protections_settings.auto_merge_conditions')
  for (const cond of [
    'base = main',
    '-draft',
    '-conflict',
    '-head ~= ^release-please--branches--',
    '-label = autorelease: pending',
    '-author = github-actions[bot]',
    'check-success = Quality Gate',
    'check-success = PR Body',
  ]) {
    assert.ok(auto.includes(cond), `auto_merge_conditions 缺少 ${cond}`)
  }
  assert.ok(auto.some((c) => Array.isArray(c?.or) && c.or.includes('check-success = Mac Package') && c.or.includes('check-skipped = Mac Package')))

  assert.equal(cfg.queue_rules.length, 2)
  const [bottomLine, normal] = cfg.queue_rules
  assert.equal(bottomLine.name, 'bottom-line')
  assert.equal(bottomLine.batch_size, 1)
  assert.equal(bottomLine.merge_method, 'merge')
  assert.equal(bottomLine.allow_inplace_checks, undefined)
  assert.ok(bottomLine.queue_conditions.includes('label = bottom-line'))

  assert.equal(normal.name, 'default')
  assert.equal(normal.batch_size, 4)
  assert.equal(normal.batch_max_wait_time, '5 min')
  assert.equal(normal.merge_method, 'merge')
  assert.equal(normal.batch_max_failure_resolution_attempts ?? null, null, '不能禁用批次失败二分拆批')
  assert.ok(normal.queue_conditions.includes('-label = bottom-line'))

  for (const rule of cfg.queue_rules) {
    assert.equal(rule.conditions, undefined, '不使用已废弃的 queue_rules[].conditions')
    assert.ok(rule.queue_conditions.includes('base = main'))
    assert.ok(rule.queue_conditions.includes('-draft'))
    assert.ok(rule.queue_conditions.includes('-head ~= ^release-please--branches--'))
    assert.ok(rule.merge_conditions.includes('check-success = Quality Gate'))
    assert.ok(rule.merge_conditions.includes('check-success = PR Body'))
    assert.ok(rule.merge_conditions.some((c) => Array.isArray(c?.or) && c.or.includes('check-success = Mac Package') && c.or.includes('check-skipped = Mac Package')))
  }

  // .mergify.yml 与 scripts/lib/mergifyQueue.mjs 本身受底线「放行权限」保护
  for (const file of ['.mergify.yml', 'scripts/lib/mergifyQueue.mjs']) {
    const rules = bottomLineRulesOf(file)
    assert.ok(rules.some((r) => r.category === 'permission'), `${file} 必须归入放行权限底线`)
  }
})
