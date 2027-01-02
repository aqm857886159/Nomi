// Mergify 合并队列（.mergify.yml + scripts/lib/mergifyQueue.mjs + PR Body 批次核验）行为与反例测试。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'

import { makeTempDir } from './_test-temp.mjs'
import { BOTTOM_LINE_ROUTE_CHECK_NAME, classifyPullRequestFiles, runBottomLineRoute } from './ci/bottomLineRoute.mjs'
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

test('.mergify.yml 试车门闸钉死无 queue-trial 绝不自动合，底线路由改走提交级 CheckRun 并校验 workflow_run 安全边界', () => {
  const cfg = load(fs.readFileSync(path.join(repoRoot, '.mergify.yml'), 'utf8'))
  assert.equal(cfg.pull_request_rules, undefined, '不使用已废弃的 pull_request_rules.actions.queue')
  assert.equal(cfg.merge_queue?.mode, undefined, '不使用已废弃的 merge_queue.mode')
  assert.equal(cfg.merge_queue?.reset_on_external_merge, 'always')

  // 1) 试车期：没有 label = queue-trial 的任何 PR 既不能触发 auto_merge，也不能进入任一队列
  const auto = cfg.merge_protections_settings?.auto_merge_conditions
  assert.ok(Array.isArray(auto), '必须配置 merge_protections_settings.auto_merge_conditions')
  for (const cond of [
    'base = main',
    'label = queue-trial',
    '-label = hold',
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
  assert.ok(auto.some((c) => Array.isArray(c?.or) && c.or.includes(`check-success = ${BOTTOM_LINE_ROUTE_CHECK_NAME}`) && c.or.includes(`check-neutral = ${BOTTOM_LINE_ROUTE_CHECK_NAME}`)))

  // 2) 优先级：urgent 排最前且不打断在跑检查
  assert.equal(cfg.priority_rules?.length, 1)
  assert.deepEqual(cfg.priority_rules[0].conditions, ['label = urgent'])
  assert.equal(cfg.priority_rules[0].priority, 'high')
  assert.equal(cfg.priority_rules[0].allow_checks_interruption, false)

  // 3) 两条队列：均钉死 queue-trial 与 -hold，按提交级 CheckRun Bottom Line Route（neutral vs success）路由，不用易漂移标签
  assert.equal(cfg.queue_rules.length, 2)
  const [bottomLine, normal] = cfg.queue_rules
  assert.equal(bottomLine.name, 'bottom-line')
  assert.equal(bottomLine.batch_size, 1)
  assert.equal(bottomLine.merge_method, 'merge')
  assert.equal(bottomLine.allow_inplace_checks, undefined)
  assert.ok(bottomLine.queue_conditions.includes(`check-neutral = ${BOTTOM_LINE_ROUTE_CHECK_NAME}`))
  assert.ok(!bottomLine.queue_conditions.includes('label = bottom-line'), '改用提交级 CheckRun，不再用标签路由底线')

  assert.equal(normal.name, 'default')
  assert.equal(normal.batch_size, 4)
  assert.equal(normal.batch_max_wait_time, '5 min')
  assert.equal(normal.merge_method, 'merge')
  assert.equal(normal.batch_max_failure_resolution_attempts ?? null, null, '不能禁用批次失败二分拆批')
  assert.ok(normal.queue_conditions.includes(`check-success = ${BOTTOM_LINE_ROUTE_CHECK_NAME}`))

  for (const rule of cfg.queue_rules) {
    assert.equal(rule.conditions, undefined, '不使用已废弃的 queue_rules[].conditions')
    for (const req of ['base = main', 'label = queue-trial', '-label = hold', '-draft', '-conflict', '-head ~= ^release-please--branches--']) {
      assert.ok(rule.queue_conditions.includes(req), `${rule.name} 缺少 ${req}`)
    }
    assert.ok(rule.merge_conditions.includes('check-success = Quality Gate'))
    assert.ok(rule.merge_conditions.includes('check-success = PR Body'))
    assert.ok(rule.merge_conditions.some((c) => Array.isArray(c?.or) && c.or.includes('check-success = Mac Package') && c.or.includes('check-skipped = Mac Package')))
  }

  // 4) bottom-line-route.yml 安全边界：改用 workflow_run（跟在 PR Body 的 completed 后），只检出默认分支、不给 pull-requests 写权限、只做 checks: write、跳过并车草稿与 fork
  const routeWf = load(fs.readFileSync(path.join(repoRoot, '.github/workflows/bottom-line-route.yml'), 'utf8'))
  assert.deepEqual(Object.keys(routeWf.on), ['workflow_run'])
  assert.deepEqual(routeWf.on.workflow_run.workflows, [PR_BODY_CHECK_NAME])
  assert.deepEqual(routeWf.on.workflow_run.types, ['completed'])
  assert.deepEqual(routeWf.permissions, { checks: 'write', contents: 'read', 'pull-requests': 'read' })
  assert.equal(routeWf.concurrency?.['cancel-in-progress'], false)
  assert.match(String(routeWf.concurrency?.group ?? ''), /github\.event\.workflow_run\.head_sha/)
  const routeIf = String(routeWf.jobs.route.if ?? '')
  assert.match(routeIf, /mergify\/merge-queue\//)
  assert.match(routeIf, /head_repository\.full_name == github\.repository/)
  const checkoutStep = routeWf.jobs.route.steps.find((s) => s.uses?.startsWith('actions/checkout@'))
  assert.equal(checkoutStep?.with?.ref, '${{ github.event.repository.default_branch }}', 'workflow_run 只能检出默认分支，绝不能检出 PR 分支代码')
  assert.equal(checkoutStep?.with?.['persist-credentials'], false)
  assert.equal(routeWf.jobs.route.steps.find((s) => s.uses === './.github/actions/setup-env')?.with?.pnpm, 'false')

  // 5) bottomLineRoute.mjs 行为与反例：命中底线→neutral、未命中→success、重命名迁出底线→neutral、头已变→不落旧头、截断/报错→failure fail-closed
  const head40 = 'a'.repeat(40)
  const newer40 = 'b'.repeat(40)
  const runCase = ({ files = [], changedFiles = files.length, headBefore = head40, headAfter = headBefore, readErr = null }) => {
    const posted = []
    let headReads = 0
    const code = runBottomLineRoute({
      repo: 'aqm857886159/Nomi',
      workflowRun: {
        id: 53279790821,
        name: PR_BODY_CHECK_NAME,
        event: 'pull_request',
        head_branch: 'feat/demo',
        head_sha: head40,
        repository: { id: 1228890794, full_name: 'aqm857886159/Nomi' },
        head_repository: { id: 1228890794, full_name: 'aqm857886159/Nomi', fork: false },
        pull_requests: [{ number: 42, head: { ref: 'feat/demo', sha: head40, repo: { id: 1228890794 } } }],
      },
      execRead: (args) => {
        if (readErr) throw new Error(readErr)
        const endpoint = args.at(-1)
        if (endpoint.endsWith('/pulls/42')) {
          headReads += 1
          return JSON.stringify({
            state: 'open',
            head: { ref: 'feat/demo', sha: headReads === 1 ? headBefore : headAfter, repo: { full_name: 'aqm857886159/Nomi' } },
            changed_files: changedFiles,
          })
        }
        if (endpoint.includes('/pulls/42/files')) return JSON.stringify([files])
        throw new Error(`unexpected read: ${args.join(' ')}`)
      },
      execWrite: (_args, input) => { posted.push(JSON.parse(input)); return '' },
      log: () => {},
      err: () => {},
    })
    return { code, posted }
  }

  const normalRes = runCase({ files: [{ filename: 'docs/readme.md', status: 'modified' }] })
  assert.equal(normalRes.code, 0)
  assert.equal(normalRes.posted[0]?.conclusion, 'success')
  assert.equal(normalRes.posted[0]?.head_sha, head40)

  const blRes = runCase({ files: [{ filename: 'electron/billing/charge.ts', status: 'modified' }] })
  assert.equal(blRes.code, 0)
  assert.equal(blRes.posted[0]?.conclusion, 'neutral')

  // 把底线文件重命名挪出受保护目录，仍算命中底线
  assert.equal(classifyPullRequestFiles([{ filename: 'src/utils/helper.ts', previous_filename: 'electron/billing/charge.ts', status: 'renamed' }]).hit, true)

  // PR 在运行期间推了新提交：绝不把新头的文件表错写到旧头上
  const moved = runCase({ files: [{ filename: 'docs/a.md', status: 'modified' }], headBefore: head40, headAfter: newer40 })
  assert.equal(moved.code, 0)
  assert.equal(moved.posted.length, 0)

  // 文件列表截断（>3000 文件）或 API 异常 → fail-closed 报 failure 且退出 1
  const truncated = runCase({ files: [{ filename: 'docs/a.md', status: 'modified' }], changedFiles: 3001 })
  assert.equal(truncated.code, 1)
  assert.equal(truncated.posted[0]?.conclusion, 'failure')

  const apiFail = runCase({ readErr: 'HTTP 502' })
  assert.equal(apiFail.code, 1)
  assert.equal(apiFail.posted[0]?.conclusion, 'failure')

  // 6) .mergify.yml、bottom-line-route.yml、bottomLineRoute.mjs 与 mergifyQueue.mjs 均受放行权限底线保护
  for (const file of ['.mergify.yml', '.github/workflows/bottom-line-route.yml', 'scripts/ci/bottomLineRoute.mjs', 'scripts/lib/mergifyQueue.mjs']) {
    const rules = bottomLineRulesOf(file)
    assert.ok(rules.some((r) => r.category === 'permission'), `${file} 必须归入放行权限底线`)
  }
})
