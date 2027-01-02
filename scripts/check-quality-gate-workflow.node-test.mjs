import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { builtinModules } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { lastGreenMainSha, selectMainBase } from './ci/mainBatchBase.mjs'
import { resolveProfileFromEnvironment } from './select-quality-gate-profile.mjs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { load } from 'js-yaml'
import ts from 'typescript'

import { makeTempDir } from './_test-temp.mjs'
import { gitNameStatus } from './lib/gitPaths.mjs'
import { implementationFiles } from './lib/implementationFiles.mjs'
import { DEFAULT_ATTEMPTS, DEFAULT_BASE_DELAY_MS, isTransientGitFetchError } from './lib/transientRetry.mjs'
import { CI_E2E_CHAIN } from './run-ci-e2e-chain.mjs'
import { assertPartition, E2E_UNITS, listShardItems, planShards } from './lib/e2eShardPlan.mjs'
import { CORE_SMOKE_ADVISORY_CHECK_NAMES, CORE_SMOKE_ADVISORY_FIXTURES, CORE_SMOKE_BLOCKING_CHECK_NAMES, CORE_SMOKE_BLOCKING_FIXTURES, CORE_SMOKE_CHECK_NAMES, CORE_SMOKE_FIXTURES, coreSmokeCheckName } from './validation-policy.mjs'
import { mergedCheckRequirement, REQUIRED_MERGED_CHECKS } from './git-delivery.mjs'
import { PR_BODY_CHECK_NAME, PR_BODY_RUNNER_JOB_NAME, PR_BODY_WORKFLOW_FILE, PR_BODY_WORKFLOW_NAME } from './lib/prBodyCheck.mjs'
import { CHROMIUM_INSTALL_STEP as PLAYWRIGHT_INSTALL_STEP } from './ci-browser-install.mjs'
import { CORE_SMOKE_SCENARIOS } from '../tests/ux/core-smoke/scenarios.mjs'
import { PROFILES, STAGES } from '../tests/system/profiles.mjs'
import { STATES_PER_ORPHAN_SHARD } from '../tests/ux/design-lab/labBudget.mjs'
import { LAB_SCREEN_IDS, readLabStates } from '../tests/ux/design-lab/labStates.mjs'
import { assertFullCanvasShardPartition, assertPerformanceCanvasShardPartition, FULL_CANVAS_SHARDS, PERFORMANCE_CANVAS_SCENARIOS, PERFORMANCE_CANVAS_SHARDS } from '../tests/ux/canvas-real-suite.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const workflow = load(fs.readFileSync(path.join(repoRoot, '.github/workflows/quality-gate.yml'), 'utf8'))
const packageJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
const ready = "(github.event_name != 'pull_request' || github.event.pull_request.draft != true || needs.scope.outputs.mergify_queue == 'true')"
// 改到 LARGE_CHANGE_FILES 个文件的大草稿，这两样也先跑。
const readyOrLarge = `${ready.slice(0, -1)} || needs.scope.outputs.large == 'true')`
const runCommands = (job) => job.steps?.flatMap((step) => (typeof step.run === 'string' ? [step.run] : [])) ?? []

test('the unit lane provisions Chromium before either browser integration test entry', () => {
  const steps = workflow.jobs.unit.steps
  const install = steps.findIndex(step => step.run === PLAYWRIGHT_INSTALL_STEP)
  assert.ok(install >= 0, 'Unit runs real browser integration tests and must provision Chromium')
  assert.equal(steps[install].if, undefined, 'Both focused and full lanes need the browser')
  for (const command of [
    'pnpm run test:unit:shard --shard=${{ matrix.shard }}/${{ strategy.job-total }}',
    'pnpm run test:system:focused',
  ]) {
    assert.ok(steps.findIndex(step => step.run === command) > install, `${command} must run after browser installation`)
  }
})

test('quality gate runs for pull requests and real main before/after pushes', () => {
  const trigger = structuredClone(workflow.on)
  for (const input of Object.values(trigger.workflow_dispatch.inputs)) delete input.description
  assert.deepEqual(trigger, {
    push: { branches: ['main'] },
    merge_group: null,
    pull_request: { types: ['opened', 'synchronize', 'reopened', 'ready_for_review'] },
    workflow_dispatch: {
      inputs: {
        base_ref: {
          required: false,
          default: 'origin/main',
          type: 'string',
        },
        validation_mode: {
          required: false,
          default: 'full',
          type: 'choice',
          options: ['full'],
        },
      },
    },
  })
  assert.deepEqual(workflow.concurrency, {
    group: "quality-gate-${{ github.event.pull_request.number || (github.event_name == 'push' && github.ref == 'refs/heads/main' && 'main') || github.sha }}",
    'cancel-in-progress': "${{ !(github.event_name == 'push' && github.ref == 'refs/heads/main') }}",
  })
  // 正文判据只在 pr-body.yml 判，这里没有 pull-requests 权限。
  assert.deepEqual(workflow.permissions, { actions: 'read', checks: 'read', contents: 'read' })

  const scopeEnvironment = workflow.jobs.scope.env
  assert.equal(scopeEnvironment.NOMI_BASE_SHA, "${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha || '' }}")
  assert.equal(scopeEnvironment.NOMI_HEAD_SHA, '${{ github.sha }}')
})

test('scope exposes every independent validation surface from the shared classifier', () => {
  assert.deepEqual(workflow.jobs.scope.outputs, {
    base_sha: '${{ steps.profile.outputs.base_sha }}',
    contracts_base_sha: '${{ steps.batch.outputs.contracts_base_sha || steps.profile.outputs.base_sha }}',
    core_smoke: '${{ steps.profile.outputs.core_smoke }}',
    unit: '${{ steps.profile.outputs.unit }}',
    desktop: '${{ steps.profile.outputs.desktop }}',
    journeys: '${{ steps.profile.outputs.journeys }}',
    spend_walks: '${{ steps.profile.outputs.spend_walks }}',
    disclosure_walks: '${{ steps.profile.outputs.disclosure_walks }}',
    canvas: '${{ steps.profile.outputs.canvas }}',
    performance: '${{ steps.profile.outputs.performance }}',
    package: '${{ steps.profile.outputs.package }}',
    popup: '${{ steps.profile.outputs.popup }}',
    orphan: '${{ steps.profile.outputs.orphan }}',
    release: '${{ steps.profile.outputs.release }}',
    fail_closed: '${{ steps.profile.outputs.fail_closed }}',
    reason: '${{ steps.profile.outputs.reason }}',
    changed_count: '${{ steps.profile.outputs.changed_count }}',
    large: '${{ steps.profile.outputs.large }}',
    mergify_queue: "${{ github.event_name == 'pull_request' && github.event.pull_request.user.login == 'mergify[bot]' && github.event.pull_request.head.repo.full_name == github.repository && startsWith(github.event.pull_request.head.ref, 'mergify/merge-queue/') && 'true' || 'false' }}",
    orphan_shards: '${{ steps.orphan.outputs.shards }}',
  })
  assert.match(runCommands(workflow.jobs.scope).join('\n'), /select-quality-gate-profile\.mjs/)
})

test('scope bootstraps before classification with the shared Git failure policy and a step-local token', () => {
  const [checkout, batch, profile, orphan] = workflow.jobs.scope.steps
  assert.equal(workflow.jobs.scope.steps.length, 4)
  assert.equal(orphan.id, 'orphan')
  assert.equal(orphan.if, undefined, 'the matrix input must never be empty')
  assert.equal(orphan['continue-on-error'], undefined)
  assert.equal(checkout.id, 'checkout')
  assert.equal(checkout.uses, undefined)
  assert.equal(checkout.if, undefined)
  assert.equal(checkout['continue-on-error'], undefined)
  assert.equal(checkout.shell, 'bash')
  assert.deepEqual(checkout.env, {
    GITHUB_TOKEN: '${{ github.token }}',
    GITHUB_EVENT_NAME: '${{ github.event_name }}',
  })
  assert.equal(batch.id, 'batch')
  assert.equal(batch.run, 'node scripts/ci/mainBatchBase.mjs')
  assert.equal(batch.if, "github.event_name == 'push' && github.ref == 'refs/heads/main'")
  assert.deepEqual(batch.env, { GITHUB_TOKEN: '${{ github.token }}', NOMI_BEFORE_SHA: '${{ github.event.before }}' })
  assert.equal(batch['continue-on-error'], undefined)
  assert.equal(profile.env.NOMI_BASE_SHA, '${{ steps.batch.outputs.base_sha || env.NOMI_BASE_SHA }}')
  assert.equal(profile.env.NOMI_VALIDATION_MODE, "${{ steps.batch.outputs.mode || inputs.validation_mode || '' }}")
  assert.equal(profile.id, 'profile')
  assert.equal(profile.if, undefined)
  assert.equal(profile.env.GITHUB_TOKEN, undefined)
  assert.equal(workflow.jobs.scope.env.GITHUB_TOKEN, undefined)
  assert.ok(checkout.run.includes(isTransientGitFetchError.toString()), 'update the bootstrap with the shared Git failure classifier')
  assert.ok(checkout.run.split('\n').includes(`const DEFAULT_ATTEMPTS = ${DEFAULT_ATTEMPTS}`))
  assert.ok(checkout.run.split('\n').includes(`const DEFAULT_BASE_DELAY_MS = ${DEFAULT_BASE_DELAY_MS}`))
})

// 选档那一步在空机器上直接跑（不装依赖），它要的脚本现读 import 闭包，不手抄名单。
function copyScopeInputs(target, { concepts = true } = {}) {
  for (const file of [...implementationFiles(['scripts/select-quality-gate-profile.mjs', 'scripts/ci/mainBatchBase.mjs'], repoRoot),
    'docs/engineering/test-routing.json', ...(concepts ? ['docs/engineering/concept-owners'] : [])]) {
    fs.cpSync(path.join(repoRoot, file), path.join(target, file), { recursive: true })
  }
}

function prepareScopeCheckout(t, failures, diagnostic, { noBase, event = 'push', focused = false, seedHistory } = {}) {
  const checkout = workflow.jobs.scope.steps.find((step) => step.id === 'checkout')
  assert.equal(typeof checkout?.run, 'string', 'scope must bootstrap from an empty workspace')
  const root = makeTempDir('scope-checkout')
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const remote = path.join(root, 'remote')
  const work = path.join(root, 'work')
  for (const dir of [remote, work]) fs.mkdirSync(dir)
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
  git(remote, 'init', '-q')
  copyScopeInputs(remote, { concepts: !seedHistory })
  const contents = Array.from({ length: 10 }, (_, index) => `line ${index}\n`).join('')
  fs.writeFileSync(path.join(remote, '原始.md'), contents)
  git(remote, 'add', '.')
  git(remote, '-c', 'user.name=Scope Test', '-c', 'user.email=scope@example.invalid', 'commit', '-qm', 'base')
  const base = git(remote, 'rev-parse', 'HEAD')
  let before = base
  if (focused) {
    fs.mkdirSync(path.join(remote, 'src'))
    fs.writeFileSync(path.join(remote, 'src/a.ts'), 'export const value = 1')
    seedHistory?.(remote)
    git(remote, 'add', '.')
    git(remote, '-c', 'user.name=Scope Test', '-c', 'user.email=scope@example.invalid', 'commit', '-qm', 'source')
    before = git(remote, 'rev-parse', 'HEAD')
    fs.writeFileSync(path.join(remote, 'docs/b.md'), 'docs')
    git(remote, 'add', 'docs/b.md')
  } else {
    git(remote, 'mv', '原始.md', '新文件.md')
    fs.writeFileSync(path.join(remote, '新文件.md'), contents.replace('line 0', 'line X'))
  }
  git(remote, '-c', 'user.name=Scope Test', '-c', 'user.email=scope@example.invalid', 'commit', '-qam', 'head')
  const head = git(remote, 'rev-parse', 'HEAD')

  // Only the fetch transport is replaced. A successful attempt runs real Git against a local file remote.
  fs.writeFileSync(path.join(root, 'git'), `#!/usr/bin/env node
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const args = process.argv.slice(2)
if (args.includes('fetch')) {
  const countFile = ${JSON.stringify(path.join(root, 'count'))}
  const attempt = fs.existsSync(countFile) ? Number(fs.readFileSync(countFile)) + 1 : 1
  fs.writeFileSync(countFile, String(attempt))
  if (attempt <= ${failures}) {
    console.error(${JSON.stringify(diagnostic)}, process.env.GIT_CONFIG_VALUE_0)
    process.exit(128)
  }
  args[args.indexOf('https://github.com/owner/repo.git')] = ${JSON.stringify(pathToFileURL(remote).href)}
}
execFileSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit' })
`, { mode: 0o755 })
  const token = 'scope-checkout-fixture-token'
  const env = {
    ...process.env, PATH: `${root}${path.delimiter}${process.env.PATH}`,
    GITHUB_TOKEN: token, GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'owner/repo',
    GITHUB_EVENT_NAME: event, NOMI_VALIDATION_MODE: '', NOMI_BASE_SHA: noBase ?? base, NOMI_HEAD_SHA: head,
    GITHUB_OUTPUT: path.join(root, 'output'),
  }
  const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', checkout.run], { cwd: work, env, encoding: 'utf8' })
  assert.ifError(result.error)
  const log = result.stdout + result.stderr
  assert.ok(!log.includes(token) && !log.includes(Buffer.from(`x-access-token:${token}`).toString('base64')), 'fetch logged credentials')
  const attempts = Number(fs.readFileSync(path.join(root, 'count'), 'utf8'))
  return { attempts, result, log, base, before, head, work, remote, git, env }
}

const scopeConnectionFailure = "fatal: unable to access 'https://github.com/owner/repo.git/': Failed to connect to github.com port 443 after 133476 ms: Couldn't connect to server"
const scopeFixtureOptions = { skip: process.platform === 'win32' }

test('scope checkout recovers a GitHub connection failure without an annotation and classifies the exact offline rename', scopeFixtureOptions, (t) => {
  const { attempts, result, log, work, git, base, head, env } = prepareScopeCheckout(t, 1, scopeConnectionFailure)
  assert.equal(result.status, 0, log)
  assert.equal(attempts, 2)
  assert.doesNotMatch(log, /::error(?:[ :]|$)|##\[error\]|fatal:/m)
  assert.equal(git(work, 'rev-parse', 'HEAD'), head)
  assert.equal(git(work, 'rev-parse', '--is-shallow-repository'), 'true')
  assert.doesNotMatch(git(work, 'config', '--local', '--list'), /extraheader|credential/)
  assert.deepEqual(gitNameStatus(['diff', '--name-status', '--find-renames', base, head, '--'], { cwd: work }),
    [{ status: 'R090', path: '新文件.md', oldPath: '原始.md' }])
  const classify = (profileEnv) => spawnSync(process.execPath, ['scripts/select-quality-gate-profile.mjs'], { cwd: work, env: profileEnv, encoding: 'utf8' })
  const profile = classify(env)
  assert.equal(profile.status, 0, profile.stderr)
  assert.match(fs.readFileSync(env.GITHUB_OUTPUT, 'utf8'), /reason=deletion_or_rename_fail_closed\nchanged_count=1/)
  fs.rmSync(env.GITHUB_OUTPUT)
  // 同一次改名走合并请求：新旧两个路径都认得，按路径归类，不开打包。
  assert.equal(classify({ ...env, GITHUB_EVENT_NAME: 'pull_request' }).status, 0)
  assert.match(fs.readFileSync(env.GITHUB_OUTPUT, 'utf8'), /package=false\n[\s\S]*reason=deletion_or_rename:新文件\.md\nchanged_count=1/)
  fs.rmSync(env.GITHUB_OUTPUT)
  assert.notEqual(classify({ ...env, NOMI_BASE_SHA: 'f'.repeat(40) }).status, 0)
  assert.equal(fs.existsSync(env.GITHUB_OUTPUT), false)
})

test('scope checkout fails red after three connection failures', scopeFixtureOptions, (t) => {
  const { attempts, result, log } = prepareScopeCheckout(t, 3, scopeConnectionFailure)
  assert.notEqual(result.status, 0, log)
  assert.equal(attempts, 3)
})

test('scope checkout refuses HTTP 403 and invalid refs immediately without leaking credentials', scopeFixtureOptions, (t) => {
  for (const diagnostic of [
    "error: RPC failed; HTTP 403 curl 22 The requested URL returned error: 403",
    "fatal: couldn't find remote ref deadbeef",
  ]) {
    const { attempts, result, log } = prepareScopeCheckout(t, 3, diagnostic)
    assert.notEqual(result.status, 0, log)
    assert.equal(attempts, 1)
  }
})

test('scope checkout on pull_request fetches depth=2 and resolves head^1 so stale base.sha cannot inflate the diff', scopeFixtureOptions, (t) => {
  const checkout = workflow.jobs.scope.steps.find((step) => step.id === 'checkout')
  assert.match(checkout.run, /const fetchDepth = eventName === 'pull_request' \? '2' : '1'/)
  const root = makeTempDir('scope-pr-merge-base-')
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const remote = path.join(root, 'remote')
  const work = path.join(root, 'work')
  for (const dir of [remote, work]) fs.mkdirSync(dir)
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
  git(remote, 'init', '-q', '-b', 'main')
  copyScopeInputs(remote)
  const commit = (message) => {
    git(remote, 'add', '.')
    git(remote, '-c', 'user.name=Scope Test', '-c', 'user.email=scope@example.invalid', 'commit', '-qm', message)
    return git(remote, 'rev-parse', 'HEAD')
  }
  const oldBase = commit('old base')
  // Unrelated main commit after oldBase that would escalate to desktop/unit=full if diffed from stale base.sha.
  fs.mkdirSync(path.join(remote, 'electron'), { recursive: true })
  fs.writeFileSync(path.join(remote, 'electron/main.ts'), 'export const unrelated = true\n')
  const freshMain = commit('unrelated main commit touching electron/main.ts')
  // PR branch contains only a docs-only change branched from freshMain.
  git(remote, 'checkout', '-qb', 'pr-branch', freshMain)
  fs.mkdirSync(path.join(remote, 'docs'), { recursive: true })
  fs.writeFileSync(path.join(remote, 'docs/only-doc.md'), '# doc only\n')
  const prTip = commit('docs only PR commit')
  git(remote, 'checkout', '-q', 'main')
  git(remote, '-c', 'user.name=Scope Test', '-c', 'user.email=scope@example.invalid', 'merge', '--no-ff', '-qm', 'Merge PR', prTip)
  const mergeCommit = git(remote, 'rev-parse', 'HEAD')
  assert.equal(git(remote, 'rev-parse', `${mergeCommit}^1`), freshMain)

  const recordedArgs = path.join(root, 'fetch-args.json')
  fs.writeFileSync(path.join(root, 'git'), `#!/usr/bin/env node
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const args = process.argv.slice(2)
if (args.includes('fetch')) {
  fs.writeFileSync(${JSON.stringify(recordedArgs)}, JSON.stringify(args))
  args[args.indexOf('https://github.com/owner/repo.git')] = ${JSON.stringify(pathToFileURL(remote).href)}
}
execFileSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit' })
`, { mode: 0o755 })

  const env = {
    ...process.env, PATH: `${root}${path.delimiter}${process.env.PATH}`,
    GITHUB_TOKEN: 'scope-pr-fixture-token', GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'owner/repo',
    GITHUB_EVENT_NAME: 'pull_request', NOMI_VALIDATION_MODE: '', NOMI_BASE_SHA: oldBase, NOMI_HEAD_SHA: mergeCommit,
    GITHUB_OUTPUT: path.join(root, 'output'),
  }
  const fetchResult = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', checkout.run], { cwd: work, env, encoding: 'utf8' })
  assert.equal(fetchResult.status, 0, fetchResult.stdout + fetchResult.stderr)
  assert.ok(JSON.parse(fs.readFileSync(recordedArgs, 'utf8')).includes('--depth=2'))

  const profile = spawnSync(process.execPath, ['scripts/select-quality-gate-profile.mjs'], { cwd: work, env, encoding: 'utf8' })
  assert.equal(profile.status, 0, profile.stderr)
  const output = Object.fromEntries(fs.readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split('\n').map((line) => line.split('=')))
  assert.equal(output.base_sha, freshMain, 'must resolve comparison base to mergeCommit^1, never stale oldBase')
  assert.equal(output.changed_count, '1')
  assert.equal(output.reason, 'docs_only')
  assert.equal(output.unit, 'focused')
  assert.equal(output.desktop, 'false')
  assert.equal(output.package, 'false')
  assert.equal(output.core_smoke, 'false')

  // Fallback control: a non-merge 1-parent commit on pull_request still falls back to NOMI_BASE_SHA.
  fs.rmSync(env.GITHUB_OUTPUT)
  const fallback = spawnSync(process.execPath, ['scripts/select-quality-gate-profile.mjs'], {
    cwd: remote,
    env: { ...env, NOMI_BASE_SHA: oldBase, NOMI_HEAD_SHA: freshMain },
    encoding: 'utf8',
  })
  assert.equal(fallback.status, 0, fallback.stderr)
  const fallbackOutput = Object.fromEntries(fs.readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split('\n').map((line) => line.split('=')))
  assert.equal(fallbackOutput.base_sha, oldBase)
  assert.equal(fallbackOutput.desktop, 'true')

  // 和主干合起来没有差别的请求（同一处改动已经从别处进去了，#1840）：没有东西要验，不当成「没算出来」去全开。
  git(remote, 'checkout', '-q', 'pr-branch')
  fs.writeFileSync(path.join(remote, 'docs/only-doc.md'), '# already superseded on main\n')
  const stale = commit('nothing new for main')
  git(remote, 'checkout', '-q', 'main')
  git(remote, '-c', 'user.name=Scope Test', '-c', 'user.email=scope@example.invalid', 'merge', '--no-ff', '-s', 'ours', '-qm', 'Merge PR with nothing new', stale)
  fs.rmSync(env.GITHUB_OUTPUT)
  const same = spawnSync(process.execPath, ['scripts/select-quality-gate-profile.mjs'], { cwd: remote, env: { ...env, NOMI_HEAD_SHA: git(remote, 'rev-parse', 'HEAD') }, encoding: 'utf8' })
  assert.equal(same.status, 0, same.stderr)
  const sameOutput = Object.fromEntries(fs.readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split('\n').map((line) => line.split('=')))
  assert.deepEqual([sameOutput.changed_count, sameOutput.reason, sameOutput.package, sameOutput.core_smoke, sameOutput.unit], ['0', 'docs_only', 'false', 'false', 'focused'])
})

test('scope checkout handles empty and all-zero bases with the existing full validation', scopeFixtureOptions, (t) => {
  for (const [noBase, event, release] of [['', 'workflow_dispatch', true], ['0'.repeat(40), 'push', true], ['', 'push', false]]) {
    const { result, log, attempts, work, git, base, env } = prepareScopeCheckout(t, 0, '', { noBase, event })
    assert.equal(result.status, 0, log)
    assert.equal(attempts, 1)
    assert.throws(() => git(work, 'cat-file', '-e', base))
    const profile = spawnSync(process.execPath, ['scripts/select-quality-gate-profile.mjs'], { cwd: work, env, encoding: 'utf8' })
    assert.equal(profile.status, 0, profile.stderr)
    assert.match(fs.readFileSync(env.GITHUB_OUTPUT, 'utf8'), new RegExp(`release=${release}\\nfail_closed=true\\n.*\\nchanged_count=0`))
  }
})

test('草稿只跑 scope 和 PR Body，大草稿再加 Contracts 与单测；汇总那台草稿上从不跑，转待审照常全跑', () => {
  assert.equal(workflow.jobs.scope.if, undefined)
  const body = readPrBodyWorkflow().definition
  assert.equal(body.jobs['pr-body'].if, undefined)
  for (const event of ['opened', 'synchronize', 'reopened']) assert.ok(body.on.pull_request.types.includes(event))
  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (id === 'scope') continue
    if (id === 'quality') {
      assert.equal(job.if, '${{ !cancelled() }}', 'quality 绝不能在草稿上跳过（GitHub 会把 skipped 算通过）')
      const [draftGate] = job.steps
      assert.equal(draftGate.id, 'draft-gate')
      assert.equal(draftGate.if, "${{ github.event_name == 'pull_request' && github.event.pull_request.draft == true && needs.scope.outputs.mergify_queue != 'true' }}")
      const draftRun = spawnSync('bash', ['-ec', draftGate.run], { encoding: 'utf8' })
      assert.equal(draftRun.status, 1)
      assert.ok((draftRun.stdout + draftRun.stderr).trim(), '拒绝草稿时必须给出原因')
    }
    else if (['contracts', 'site', 'unit'].includes(id)) assert.equal(job.if, readyOrLarge, id)
    else if (id === 'red-list') assert.deepEqual(job.needs.toSorted(), ['contracts', 'site', 'unit'], '这几样红了才说话，草稿上不另添机器')
    else assert.ok(job.if === ready || job.if?.startsWith(ready + ' && '), id)
  }
  assert.ok(!workflow.jobs.quality.needs.includes('red-list'), '它只报信，拦不拦人看红的那一格')
})

test('Node 和 pnpm 的版本只有一个家：工作流不自己装、不写版本号', () => {
  const dir = path.join(repoRoot, '.github/workflows')
  for (const name of fs.readdirSync(dir).filter((file) => /\.ya?ml$/.test(file))) {
    const source = fs.readFileSync(path.join(dir, name), 'utf8')
    assert.doesNotMatch(source, /actions\/setup-node@|pnpm\/action-setup@|node-version/, `${name} 要用 ./.github/actions/setup-env`)
  }
  const action = load(fs.readFileSync(path.join(repoRoot, '.github/actions/setup-env/action.yml'), 'utf8'))
  const steps = action.runs.steps
  assert.equal(steps.find((step) => step.uses === 'pnpm/action-setup@v6').with, undefined, 'pnpm 版本只认 packageManager')
  assert.equal(steps.find((step) => step.uses === 'actions/setup-node@v7').with['node-version-file'], 'mise.toml')
})

test('quality gate uses Node 24-native actions without a forced runtime shim', () => {
  const actionUses = Object.values(workflow.jobs).flatMap(
    (job) => job.steps?.flatMap((step) => (typeof step.uses === 'string' ? [step.uses] : [])) ?? [],
  )

  assert.equal(actionUses.filter((uses) => uses === './.github/actions/setup-env').length, 10)
  assert.ok(actionUses.includes('actions/upload-artifact@v7'))
  assert.ok(actionUses.every((uses) => !/@v4$/.test(uses)))
  for (const job of Object.values(workflow.jobs)) {
    assert.equal(job.env?.FORCE_JAVASCRIPT_ACTIONS_TO_NODE24, undefined)
  }
})

test('依赖漏洞扫描是 Quality Gate 必须等的一项：没跑、跳过、失败都红', () => {
  const audit = workflow.jobs['dependency-audit']
  assert.equal(audit.uses, './.github/workflows/dependency-security.yml')
  assert.equal(audit.if, ready, '除草稿外，不能随风险档跳过')
  assert.ok(workflow.jobs.quality.needs.includes('dependency-audit'))
  const called = load(fs.readFileSync(path.join(repoRoot, audit.uses), 'utf8'))
  assert.deepEqual(Object.keys(called.on).sort(), ['schedule', 'workflow_call', 'workflow_dispatch'], 'PR 上只经 Quality Gate 跑，不另开一处判')
  assert.equal(audit.needs, 'scope')
  assert.equal(audit.with.base, "${{ github.event_name == 'push' && github.event.before || needs.scope.outputs.base_sha }}")
  // 真跑那一步（git / node 换成只记参数的桩）：请求类触发带比对提交，空的也带上（脚本自己红）；其余扫全部。
  const step = called.jobs.audit.steps.find((candidate) => candidate.run?.includes('dependency-audit.mjs'))
  assert.equal(step.env.BASE_SHA, '${{ inputs.base }}')
  assert.equal(step.env.EVENT_NAME, '${{ github.event_name }}')
  const calls = (event, base) => spawnSync('bash', ['-e', '-c', `git() { echo "git $*"; }; node() { echo "node $#:$*"; }\n${step.run}`], {
    encoding: 'utf8', env: { PATH: process.env.PATH, EVENT_NAME: event, BASE_SHA: base },
  }).stdout.trim().split('\n')
  for (const event of ['pull_request', 'merge_group', 'push']) {
    assert.deepEqual(calls(event, 'abc'), ['git fetch --no-tags --depth=1 origin abc', 'node 5:scripts/dependency-audit.mjs --since abc --report osv-report.json'], event)
    assert.deepEqual(calls(event, ''), ['node 5:scripts/dependency-audit.mjs --since  --report osv-report.json'], event)
  }
  for (const event of ['schedule', 'workflow_dispatch']) {
    assert.deepEqual(calls(event, 'abc'), ['node 3:scripts/dependency-audit.mjs --report osv-report.json'], event)
  }
  const script = workflow.jobs.quality.steps.at(-1).run
  const lines = script.split('\n').filter((line) => line.includes("needs['dependency-audit'].result"))
  assert.equal(lines.length, 1)
  assert.ok(lines[0].startsWith('test '), '顶层判定，不套在任何条件里')
  for (const result of ['success', 'skipped', 'neutral', 'failure', 'cancelled', '']) {
    const line = lines[0].replace("${{ needs['dependency-audit'].result }}", result)
    assert.equal(spawnSync('bash', ['-e', '-c', line]).status === 0, result === 'success', result || '缺失')
  }
})

test('only Contracts, Site, Unit and the red list read repository history beyond the checked-out commit', () => {
  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (id === 'scope') continue // Separate depth-1 fetch of both validation SHAs.
    if (job.uses) continue // 复用的工作流，步骤在那个文件里。
    const checkouts = job.steps.filter(step => step.uses === 'actions/checkout@v7')
    assert.equal(checkouts.length, 1, id)
    // 合并请求上不写 ref = 检出和主干合好的那棵树。推送前「合得出来就不拦」（check-fresh-base.mjs）靠的就是它。
    assert.equal(checkouts[0].with?.ref, undefined, id)
    assert.equal(checkouts[0].with?.['fetch-depth'], ['contracts', 'site', 'unit', 'red-list'].includes(id) ? 0 : 1, id)
  }
})

test('contracts run for all non-draft profiles and unit alone chooses focused or full coverage', () => {
  const contracts = workflow.jobs.contracts
  assert.equal(contracts.needs, 'scope')
  assert.ok(runCommands(contracts).includes('node scripts/ensure-ffmpeg-binary.mjs --verify-only'))
  assert.ok(runCommands(contracts).includes('pnpm run test:system:contracts'))
  // 2026-12-27：正文只在 pr-body.yml 判。这里连取正文要用的东西都没有，想加回来得先过这一条。
  for (const key of ['PRIOR_ART_PR_BODY', 'DOOR_MAP_PR_BODY', 'GH_TOKEN', 'GH_REPO', 'NOMI_PR_NUMBER']) assert.equal(contracts.env[key], undefined, key)
  assert.equal(contracts.env.GITHUB_EVENT_NAME, '${{ github.event_name }}')
  // 2026-12-25（#307）：Contracts 里互不依赖的几项检查只靠 !cancelled() + 前置成功条件让后步照跑，
  // 不许出现 continue-on-error，也不用汇总步补判——任一步红直接让 job 红。
  const chromium = contracts.steps.find((step) => step.run === PLAYWRIGHT_INSTALL_STEP)
  assert.equal(chromium?.id, 'chromium')
  const contractsCheckIf = "${{ !cancelled() && steps.chromium.outcome == 'success' }}"
  const staticCheck = 'pnpm run test:system:contracts'
  for (const run of [staticCheck, 'node scripts/ci/devServerOpens.mjs']) {
    const step = contracts.steps.find(candidate => candidate.run === run)
    assert.equal(step?.if, contractsCheckIf, run)
  }
  assert.equal(Object.hasOwn(contracts, 'continue-on-error'), false, 'Contracts job 不许出现 continue-on-error')
  for (const step of contracts.steps) {
    assert.equal(Object.hasOwn(step, 'continue-on-error'), false, `Contracts 步 ${step.name ?? step.uses} 不许出现 continue-on-error`)
  }
  const installIndex = contracts.steps.findIndex((step) => step.run === 'pnpm install --frozen-lockfile')
  const staticStepIndex = contracts.steps.findIndex(step => step.run === staticCheck)
  const tsCacheIndex = contracts.steps.findIndex(step => step.with?.path === 'node_modules/.cache/nomi-typecheck')
  const eslintCacheIndex = contracts.steps.findIndex(step => step.with?.path === '.tmp/eslintcache')
  assert.ok(tsCacheIndex > installIndex && tsCacheIndex < staticStepIndex)
  assert.ok(eslintCacheIndex > installIndex && eslintCacheIndex < staticStepIndex)
  assert.equal(contracts.steps[tsCacheIndex].uses, 'actions/cache@v6')
  const tsRestoreLines = contracts.steps[tsCacheIndex].with['restore-keys'].trim().split('\n')
  assert.equal(tsRestoreLines.length, 1, 'typecheck restore-keys must not include an unhashed fallback')
  assert.match(tsRestoreLines[0], /hashFiles\(/)
  assert.equal(contracts.steps[tsCacheIndex].with.key, `${tsRestoreLines[0]}\${{ github.sha }}`)
  assert.equal(contracts.steps[eslintCacheIndex].uses, 'actions/cache@v6')
  const eslintRestoreLines = contracts.steps[eslintCacheIndex].with['restore-keys'].trim().split('\n')
  assert.equal(eslintRestoreLines.length, 1, 'eslint restore-keys must not include an unhashed fallback')
  assert.match(eslintRestoreLines[0], /hashFiles\(/)
  for (const input of [
    "'pnpm-lock.yaml'",
    "'eslint.config.*'",
    "'scripts/eslint-rules/**'",
    "'scripts/lib/motionTokenScan.mjs'",
    "'scripts/model-status-one-home.mjs'",
    "'scripts/canvas-store-subscriptions.mjs'",
    "'scripts/ui-money-format.mjs'",
    "'scripts/focus-by-tag-lookup.mjs'",
    "'scripts/param-value-door-rule.mjs'",
    "'scripts/resident-selection-owner.mjs'",
    "'scripts/t8-structural-guards.mjs'",
    "'docs/engineering/test-cold-import-baseline.json'",
    "'tests/perf/scenarios/**'",
  ]) {
    assert.ok(eslintRestoreLines[0].includes(input), `eslint cache key must hash ${input}`)
  }
  assert.equal(contracts.steps[eslintCacheIndex].with.key, `${eslintRestoreLines[0]}\${{ github.sha }}`)
  assert.equal(contracts.steps[staticStepIndex].env?.NOMI_TYPECHECK_INCREMENTAL, '1')
  const staticEnv = contracts.steps[staticStepIndex].env
  assert.equal(staticEnv.EVIDENCE_BASE_REF, staticEnv.ROOT_CAUSE_BASE_REF)
  assert.equal(staticEnv.NOMI_GATE_RUNNER, 'contracts')

  // 官网单开一台：同一份名单分两台跑，条件、历史深度、基线和原来在 Contracts 里一样。
  const site = workflow.jobs.site
  assert.equal(site.name, 'Site')
  assert.equal(site.needs, 'scope')
  assert.equal(site.if, contracts.if)
  assert.equal(site.env.ROOT_CAUSE_BASE_REF, staticEnv.ROOT_CAUSE_BASE_REF)
  const siteCheck = site.steps.find((step) => step.run === staticCheck)
  assert.deepEqual([siteCheck.if, siteCheck.env.NOMI_GATE_RUNNER], [contractsCheckIf, 'site'])
  assert.equal(site.steps.find((step) => step.run === 'node scripts/site/check-retired-page-redirects.mjs')?.if, contractsCheckIf)
  assert.equal(site.steps.find((step) => step.run === PLAYWRIGHT_INSTALL_STEP)?.id, 'chromium')
  for (const owner of [site, ...site.steps]) assert.equal(Object.hasOwn(owner, 'continue-on-error'), false, 'Site 不许出现 continue-on-error')

  const unit = workflow.jobs.unit
  assert.equal(unit.needs, 'scope')
  const full = unit.steps.find(step => step.run === 'pnpm run test:unit:shard --shard=${{ matrix.shard }}/${{ strategy.job-total }}')
  const focused = unit.steps.find(step => step.run === 'pnpm run test:system:focused')
  assert.equal(full.if, "needs.scope.outputs.unit == 'full'")
  assert.equal(focused.if, "needs.scope.outputs.unit == 'focused'")
  // 2026-10-09：full 档按 vitest 原生 --shard 分片（文件无重叠无遗漏由 vitest 的哈希区间切分保证），focused 档仍一片。
  assert.equal(unit.strategy['fail-fast'], false)
  assert.match(unit.strategy.matrix.shard, /unit == 'full' && '\[1,2,3\]' \|\| '\[1\]'/)
  // vitest 之外的两套不归 vitest 分片管，必须恰好跑一次：agent-runtime 只在全量档，整套 node 测试两档都跑；都在 Contracts。
  // 只靠 !cancelled() + install 成功条件让前一步红了后一步照跑（#307）。
  assert.equal(contracts.steps.find((step) => step.id === 'install')?.run, 'pnpm install --frozen-lockfile')
  const allRuns = Object.values(workflow.jobs).flatMap((job) => job.steps ?? [])
  for (const [run, condition] of [
    ['pnpm run test:agent-runtime', "${{ !cancelled() && steps.install.outcome == 'success' && needs.scope.outputs.unit == 'full' }}"],
    ['node ./scripts/run-node-test-suites.mjs', "${{ !cancelled() && steps.install.outcome == 'success' }}"],
  ]) {
    assert.equal(allRuns.filter((step) => step.run === run).length, 1, run)
    const step = contracts.steps.find((candidate) => candidate.run === run)
    assert.equal(step?.if, condition, run)
    assert.equal(step.env, undefined, `${run} 不带静态检查的基线变量`)
  }
  assert.equal(Object.hasOwn(unit, 'continue-on-error'), false, 'Unit job 不许出现 continue-on-error')
  for (const step of unit.steps) {
    assert.equal(Object.hasOwn(step, 'continue-on-error'), false, `Unit 步 ${step.name ?? step.uses} 不许出现 continue-on-error`)
  }
  assert.match(packageJson.scripts.test, /vitest-fair-share\.mjs && pnpm run test:node-suites/)
  assert.match(packageJson.scripts['test:node-suites'], /test:agent-runtime/)
  assert.match(packageJson.scripts['test:unit:shard'], /vitest-fair-share\.mjs$/)
})

test('Linux walkthrough job builds once and keeps only smoke, journey, and critical canvas surfaces', () => {
  const desktop = workflow.jobs['desktop-linux']
  assert.equal(desktop.needs, 'scope')
  assert.equal(
    desktop.if,
    `${ready} && (needs.scope.outputs.desktop == 'true' || needs.scope.outputs.journeys == 'true' || needs.scope.outputs.canvas == 'critical' || needs.scope.outputs.popup == 'true')`,
  )

  // 从实际执行的步骤读顺序和命令，和本地同一份清单核对。改步骤显示名不会改变执行。
  const ids = new Set(CI_E2E_CHAIN.map(step => step.id))
  const chain = desktop.steps.filter(step => ids.has(step.id))
  assert.deepEqual(chain.map(step => step.id), [...ids])
  for (const [index, { id, display, script }] of CI_E2E_CHAIN.entries()) {
    const shard = id === 'census' ? ' -- --shard ${{ matrix.shard }}/${{ strategy.job-total }}' : ''
    assert.equal(chain[index].run, (display ? 'xvfb-run -a ' : '') + 'pnpm run ' + script + shard, id)
  }
  const selectedSteps = Object.fromEntries(desktop.steps.filter(step => step.id).map(step => [step.id, step]))
  assert.equal(selectedSteps.golden.run, 'xvfb-run -a pnpm run test:golden')

  // 各步独立执行，所有失败都要进入同一次汇总。
  const summary = desktop.steps.find(step => step.run === 'node scripts/summarize-e2e-chain.mjs')
  assert.equal(summary.if, 'always()')
  assert.equal(summary['continue-on-error'], undefined, '汇总就是任务结论，不能吞错')
  for (const id of [...ids, 'golden', 'spend-walks']) {
    assert.equal(selectedSteps[id]['continue-on-error'], true, id)
    assert.match(summary.env.CHAIN, new RegExp(`${id}:\\$\\{\\{ steps\\.${id}\\.outcome \\}\\}`))
  }
  const named = spawnSync(process.execPath, [path.resolve(import.meta.dirname, 'summarize-e2e-chain.mjs')], { encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: '', CHAIN: 'smoke:success golden:failure journeys:cancelled' } })
  assert.equal(named.status, 1)
  assert.deepEqual(named.stdout.split('\n').filter(line => line.startsWith('::')).map(line => line.split('::')[1]), ['error title=golden'])

  // 每个步骤 = 风险面条件 && 本片计划里有它（计划见 scripts/lib/e2eShardPlan.mjs，不在 yml 里写死）。
  const inShard = (id) => `contains(steps.plan.outputs.units, '|${id}|')`
  assert.equal(selectedSteps['feel'].if, inShard('feel'))
  assert.equal(selectedSteps['smoke'].if, `needs.scope.outputs.desktop == 'true' && ${inShard('smoke')}`)
  assert.equal(selectedSteps['journeys'].if, `needs.scope.outputs.journeys == 'true' && ${inShard('journeys')}`)
  assert.equal(selectedSteps['mcp-journey'].if, `needs.scope.outputs.journeys == 'true' && ${inShard('mcp-journey')}`)
  assert.equal(selectedSteps['mcp-elicitation'].if, `needs.scope.outputs.journeys == 'true' && ${inShard('mcp-elicitation')}`)
  assert.equal(selectedSteps['real-user-journeys'].if, `needs.scope.outputs.journeys == 'true' && ${inShard('real-user-journeys')}`)
  assert.equal(selectedSteps['golden'].if, `needs.scope.outputs.journeys == 'true' && ${inShard('golden')}`)
  assert.equal(selectedSteps['canvas-critical'].if, `needs.scope.outputs.canvas == 'critical' && ${inShard('canvas-critical')}`)
  assert.equal(runCommands(desktop).filter((command) => command === 'pnpm run build').length, 1)
  // full/performance 面已拆到并行 job；本 job 不得再串行执行它们（那是 22 分钟关键路径的根因）。
  assert.doesNotMatch(runCommands(desktop).join('\n'), /test:canvas:(?:acceptance|performance)\b/)

  const evidence = desktop.steps.find((step) => step.uses === 'actions/upload-artifact@v7')
  assert.equal(evidence.if, 'always()')
  assert.equal(evidence.with.name, 'linux-walkthrough-evidence-${{ matrix.shard }}')
  assert.match(evidence.with.path, /outputs\/canvas-acceptance\/\*\*/)
})

test('E2E walkthrough job is a shard matrix whose plan covers every walkthrough exactly once', () => {
  const desktop = workflow.jobs['desktop-linux']
  // 只开桌面冒烟时一片跑完。任何额外走查、未知或缺失的开关都保留原来的并行度。
  const { shard } = desktop.strategy.matrix
  assert.deepEqual(desktop.strategy, { 'fail-fast': false, matrix: { shard } })
  const smokeOnly = { popup: 'false', desktop: 'true', journeys: 'false', canvas: 'none', spend_walks: 'false', disclosure_walks: 'false' }
  const shards = (overrides = {}) => vm.runInNewContext(/^\$\{\{ (.+) \}\}$/.exec(shard)[1], {
    fromJSON: JSON.parse, needs: { scope: { outputs: { ...smokeOnly, ...overrides } } },
  }, { timeout: 1000 })
  assert.deepEqual(shards(), [1])
  assert.deepEqual(shards({ popup: 'true' }), [1, 2, 3])
  for (const extra of [{ journeys: 'true' }, { canvas: 'critical' }, { canvas: 'full' }, { spend_walks: 'true' }, { disclosure_walks: 'true' }, { desktop: 'false' }]) {
    assert.deepEqual(shards(extra), [1, 2])
  }
  for (const key of Object.keys(smokeOnly)) assert.deepEqual(shards({ [key]: '' }), [1, 2])
  const shardTotal = 3
  const plan = desktop.steps.find((step) => step.id === 'plan')
  assert.equal(plan.run, "node scripts/e2e-shards.mjs --shard ${{ matrix.shard }}/${{ strategy.job-total }} --github-output ${{ needs.scope.outputs.popup != 'true' && '--walks-only' || '' }}")
  // 用真实计划步核对一片与两片都分到全部走查，一格普查都不排。
  const walkUnits = (part) => {
    const output = path.join(makeTempDir('nomi-walk-shards-'), 'output')
    const log = execFileSync(process.execPath, ['scripts/e2e-shards.mjs', '--shard', part, '--github-output', '--walks-only'], { cwd: repoRoot, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: output } })
    assert.match(log, /普查 0 格/)
    return fs.readFileSync(output, 'utf8').match(/^units=\|(.+)\|$/m)[1].split('|')
  }
  assert.deepEqual(walkUnits('1/1').sort(), E2E_UNITS.map((unit) => unit.id).sort())
  const walkBins = ['1/2', '2/2'].map(walkUnits)
  assert.deepEqual(walkBins.flat().sort(), E2E_UNITS.map((unit) => unit.id).sort())
  const walkSeconds = walkBins.map((ids) => E2E_UNITS.filter((unit) => ids.includes(unit.id)).reduce((sum, unit) => sum + unit.seconds, 0))
  assert.ok(Math.abs(walkSeconds[0] - walkSeconds[1]) < 120, `两片 ${walkSeconds.join(' / ')} 秒`)
  // 计划步必须排在所有走查步之前。
  const order = desktop.steps.map((step) => step.id ?? step.name)
  assert.ok(order.indexOf('plan') < order.indexOf('feel'))

  // yml 里每个 `contains(steps.plan.outputs.units, '|id|')` 条件引用的 id，与计划里的单元集合完全一致：
  // 计划里多一个单元而 yml 没有步骤认领 = 那条走查被分到某片却没人跑；反过来 = 步骤永远跳过。
  const referenced = new Set(
    desktop.steps.map((step) => /contains\(steps\.plan\.outputs\.units, '\|([\w-]+)\|'\)/.exec(step.if ?? '')?.[1]).filter(Boolean),
  )
  assert.deepEqual([...referenced].sort(), E2E_UNITS.map((unit) => unit.id).sort())
  // 普查按格摊到每一片，所以选中就每片都跑（不带 plan 条件）。
  assert.equal(desktop.steps.find((step) => step.id === 'census').if, "needs.scope.outputs.popup == 'true'")

  // 划分性质：任何片数下，每个单元、每个普查格恰好落在一片。
  const items = listShardItems()
  assert.ok(items.filter((item) => item.kind === 'census').length > 50, '普查格列表空了——枚举器坏了会让整条普查静默消失')
  for (let total = 1; total <= 8; total += 1) {
    const bins = assertPartition(total, items)
    assert.equal(bins.length, total)
    assert.equal(bins.reduce((n, bin) => n + bin.units.length + bin.census.length, 0), items.length)
  }
  // 新增一条走查 / 一个普查格会自动进某一片。
  const grown = [...items, { kind: 'unit', id: 'brand-new-walk', seconds: 90 }, { kind: 'census', id: 'new-screen/new-state', seconds: 4 }]
  const bins = assertPartition(4, grown)
  assert.equal(bins.filter((bin) => bin.units.includes('brand-new-walk')).length, 1)
  assert.equal(bins.filter((bin) => bin.census.includes('new-screen/new-state')).length, 1)
  // 计划自己坏了（重分）会当场抛错，不会静默少跑。
  assert.throws(() => assertPartition(4, [{ kind: 'unit', id: 'x', seconds: 1 }, { kind: 'unit', id: 'x', seconds: 1 }]), /不是一个划分/)

  // 均衡：最重一片不超过平均的 1.15 倍（按历史耗时装箱，不是按名字平分）。
  // 片数取 yml 矩阵的真实片数：计划只在真要跑的那个片数下被要求均衡。
  const heaviest = Math.max(...planShards(shardTotal, items).map((bin) => bin.seconds))
  const average = items.reduce((sum, item) => sum + item.seconds, 0) / shardTotal
  assert.ok(heaviest <= average * 1.15, `最重一片 ${heaviest}s，平均 ${average}s`)
})

test('full canvas acceptance runs as a fail-closed two-shard matrix that partitions every scenario', () => {
  const acceptance = workflow.jobs['canvas-acceptance']
  assert.equal(acceptance.needs, 'scope')
  assert.equal(acceptance.if, ready + " && needs.scope.outputs.canvas == 'full'")
  assert.deepEqual(acceptance.strategy, { 'fail-fast': false, matrix: { shard: [1, 2] } })
  assert.equal(FULL_CANVAS_SHARDS.length, 2)
  assert.doesNotThrow(() => assertFullCanvasShardPartition())

  const commands = runCommands(acceptance)
  assert.ok(commands.includes('xvfb-run -a pnpm run test:canvas:acceptance -- --shard ${{ matrix.shard }}/2'))
  assert.equal(commands.filter((command) => command === 'pnpm run build').length, 1)

  const evidence = acceptance.steps.find((step) => step.uses === 'actions/upload-artifact@v7')
  assert.equal(evidence.if, 'always()')
  assert.equal(evidence.with.name, 'canvas-acceptance-evidence-${{ matrix.shard }}')
  assert.match(evidence.with.path, /outputs\/canvas-acceptance\/\*\*/)
})

test('canvas performance budget runs as its own two-shard matrix that partitions every scenario, with an untouched instrument command', () => {
  const performance = workflow.jobs['canvas-performance']
  assert.equal(performance.needs, 'scope')
  assert.equal(performance.if, ready + " && needs.scope.outputs.performance == 'true'")
  assert.deepEqual(performance.strategy, { 'fail-fast': false, matrix: { shard: [1, 2] } })
  // 每个场景恰好属于一片：漏分 / 重分 / 幽灵场景在这里就红，不用等到 CI 上两片启动时才抛错。
  assert.equal(PERFORMANCE_CANVAS_SHARDS.length, 2)
  assert.doesNotThrow(() => assertPerformanceCanvasShardPartition())
  assert.deepEqual(
    PERFORMANCE_CANVAS_SHARDS.flat().toSorted(),
    PERFORMANCE_CANVAS_SCENARIOS.map((scenario) => scenario.id).toSorted(),
  )

  const commands = runCommands(performance)
  // 量具声明了前台：CI 虚拟屏上不显式放行，整条按 125 跳过，预算等于没量
  const budget = performance.steps.find((step) => step.run === 'xvfb-run -a pnpm run test:canvas:performance -- --shard ${{ matrix.shard }}/2')
  assert.equal(budget.env?.NOMI_WALK_FOREGROUND_OK, '1')
  assert.equal(commands.filter((command) => command === 'pnpm run build').length, 1)

  const evidence = performance.steps.find((step) => step.uses === 'actions/upload-artifact@v7')
  assert.equal(evidence.if, 'always()')
  assert.equal(evidence.with.name, 'canvas-performance-evidence-${{ matrix.shard }}')
  assert.match(evidence.with.path, /tests\/ux\/perf-results\/canvas-\*\.json/)
})

test('core flow smoke follows the shared policy and runs as a two-fixture matrix derived from the single fixture owner', () => {
  const smoke = workflow.jobs['core-smoke']
  assert.equal(smoke.needs, 'scope')
  // 非草稿的唯一开关是分类器的 core_smoke；不许再挂任何别的路径条件。
  assert.equal(smoke.if, ready + " && needs.scope.outputs.core_smoke == 'true'")
  // 合并请求只跑阻断档，主干跑全集；两份名单都从唯一主人派生。
  assert.deepEqual(smoke.strategy, { 'fail-fast': false, matrix: {
    fixture: `\${{ fromJSON(github.event_name == 'pull_request' && '${JSON.stringify(CORE_SMOKE_BLOCKING_FIXTURES)}' || '${JSON.stringify(CORE_SMOKE_FIXTURES)}') }}`,
  } })
  // check 名由 matrix 值展开；合后收据按 coreSmokeCheckName 找它们——两边字面必须对得上。
  assert.equal(smoke.name, 'Core Flow Smoke (${{ matrix.fixture }})')
  assert.equal(coreSmokeCheckName('${{ matrix.fixture }}'), smoke.name)
  assert.deepEqual(CORE_SMOKE_CHECK_NAMES, CORE_SMOKE_FIXTURES.map(coreSmokeCheckName))
  // 核心冒烟 check 不进「skipped 也算过」的常规名单：阻断档在 git-delivery 里是 success-only。
  for (const name of CORE_SMOKE_CHECK_NAMES) assert.equal(REQUIRED_MERGED_CHECKS.includes(name), false)

  // 阻断 / 非阻断的唯一 owner 是分类器，CI 的 continue-on-error 必须逐字从它派生。
  // 现状（2026-09-22 用户拍板）：empty 阻断，used 非阻断。
  assert.deepEqual([...CORE_SMOKE_BLOCKING_FIXTURES], ['empty'])
  assert.deepEqual([...CORE_SMOKE_ADVISORY_FIXTURES], ['used'])
  assert.deepEqual([...CORE_SMOKE_BLOCKING_CHECK_NAMES], ['Core Flow Smoke (empty)'])
  assert.deepEqual([...CORE_SMOKE_ADVISORY_CHECK_NAMES], ['Core Flow Smoke (used)'])
  // 两档互斥且合起来正好是全集——不许有哪个夹具既不阻断也不在非阻断名单里（那就是没人管）。
  assert.deepEqual([...CORE_SMOKE_BLOCKING_FIXTURES, ...CORE_SMOKE_ADVISORY_FIXTURES].sort(), [...CORE_SMOKE_FIXTURES].sort())
  // 非阻断那一格挂 continue-on-error，阻断那一格绝不能挂——挂了 empty 就等于没有必过门。
  assert.equal(smoke['continue-on-error'], "${{ matrix.fixture != 'empty' }}")

  const commands = runCommands(smoke)
  assert.equal(commands.filter((command) => command === 'pnpm run build').length, 1)
  assert.equal(packageJson.scripts['test:core-smoke'], 'python3 scripts/with-gates-lock.py -- node tests/ux/core-smoke/run.mjs')
  assert.ok(CORE_SMOKE_SCENARIOS.some((scenario) => scenario.script === 'tests/ux/node-params-and-version-pill.walk.mjs'))
  assert.ok(CORE_SMOKE_SCENARIOS.some((scenario) => scenario.script === 'tests/ux/canvas-drag-pan-gestures.walk.mjs'))

  // 2026-12-25（#307）：core-smoke 与 follow-hand 互不依赖，只靠 !cancelled() + build 成功条件让后步照跑，
  // 步骤级不许出现 continue-on-error，也不用汇总步补判（job 级非阻断档 used 的 continue-on-error 仍由上方断言守住）。
  const buildStep = smoke.steps.find((step) => step.run === 'pnpm run build')
  assert.equal(buildStep?.id, 'build')
  const buildOkIf = "${{ !cancelled() && steps.build.outcome == 'success' }}"
  const coreSmokeStep = smoke.steps.find(step => step.run === 'xvfb-run -a pnpm run test:core-smoke -- --fixture ${{ matrix.fixture }}')
  const followHandStep = smoke.steps.find((step) => step.run?.includes('canvas-follow-hand.perf.mjs --structural'))
  assert.equal(coreSmokeStep?.if, buildOkIf)
  assert.equal(followHandStep?.if, "${{ !cancelled() && steps.build.outcome == 'success' && matrix.fixture == 'empty' }}")
  for (const step of smoke.steps) {
    assert.equal(Object.hasOwn(step, 'continue-on-error'), false, `Core smoke 步 ${step.name ?? step.uses} 不许出现 continue-on-error`)
  }

  const evidence = smoke.steps.find((step) => step.uses === 'actions/upload-artifact@v7')
  assert.equal(evidence.if, 'always()')
  assert.equal(evidence.with.name, 'core-smoke-evidence-${{ matrix.fixture }}')
  assert.match(evidence.with.path, /outputs\/core-smoke\/\*\*/)
})

test('macOS package is selected independently and retains build, package, and signature checks', () => {
  const macPackage = workflow.jobs['mac-package']
  assert.equal(macPackage.needs, 'scope')
  assert.equal(macPackage.if, ready + " && needs.scope.outputs.package == 'true'")
  assert.deepEqual(runCommands(macPackage), [
    'pnpm install --frozen-lockfile',
    'node scripts/ensure-ffmpeg-binary.mjs --verify-only',
    'pnpm run build',
    'pnpm run dist:mac:dir',
    'codesign --verify --deep --strict --verbose=4 release/mac-arm64/Nomi.app',
  ])
})

test('the Design Lab trial selects once, captures small changes in place and gathers four disjoint packets', () => {
  const pair = load(fs.readFileSync(path.join(repoRoot, '.github/workflows/design-lab-pair.yml'), 'utf8'))
  assert.deepEqual(pair.permissions, { contents: 'read' })
  const { select, pair: split, review } = pair.jobs
  // 自己没有触发事件，什么时候比由调用方定（下一条核对）。
  assert.deepEqual([Object.keys(pair.on), select.if], [['workflow_call'], undefined])
  assert.equal(split.if, "needs.select.outputs.parts == '4'")
  assert.deepEqual(split.strategy.matrix.part, [1, 2, 3, 4])
  assert.equal(split.strategy['fail-fast'], false)
  assert.equal(review.needs, 'pair')
  for (const job of [select, split]) {
    assert.match(job.container.image, /@sha256:[a-f0-9]{64}$/)
    assert.equal(job.steps.find(step => step.run?.includes('fonts-noto-cjk'))['timeout-minutes'], 2)
    assert.equal(job.steps.find(step => step.id === 'capture').run, 'node tests/ux/design-lab/localRelative.mjs --capture')
    assert.equal(job.steps[0].with['persist-credentials'], false)
    assert.equal(job.steps[0].with['fetch-tags'], false)
    assert.equal(job.steps[0]['timeout-minutes'], 5)
    assert.equal(job.steps[1].run, 'git config --global --add safe.directory "$GITHUB_WORKSPACE"')
  }
  assert.equal(select['timeout-minutes'], 20)
  assert.equal(select.steps.find(step => step.id === 'plan')['timeout-minutes'], 8)
  assert.deepEqual([select, split, review].map(job => runCommands(job).filter(cmd => cmd.includes('pnpm install')).length), [1, 0, 0])
  for (const [job, artifact, mode] of [[split, 'lab-prepared', '--capture'], [review, 'lab-review-runtime', '--review']]) {
    const upload = select.steps.find(step => step.with?.name === artifact)
    assert.equal(upload.if, "steps.plan.outputs.parts == '4'")
    assert.equal(upload.with['if-no-files-found'], 'error')
    assert.ok(upload.with.path.trim().split('\n').every(file => /^outputs\/lab-prepared\/[\w*-]+\.tar$/.test(file)))
    const download = job.steps.findIndex(step => step.with?.name === artifact)
    assert.ok(download >= 0)
    assert.equal(job.steps[download].uses, 'actions/download-artifact@v7')
    const restore = job.steps.findIndex(step => step.run === 'node tests/ux/design-lab/pairedRuntime.mjs ' + mode)
    const use = job.steps.findIndex(step => /localRelative.mjs --capture|relativeReview.mjs/.test(step.run))
    assert.ok(download < restore && restore < use)
  }
  for (const job of [select, review]) assert.ok(runCommands(job).some(command => command.includes('relativeReview.mjs')))
})

test('界面图主干每天比一次，合并请求上不拍；没比成也写那一页，变了几格不算红', () => {
  const read = (file) => load(fs.readFileSync(path.join(repoRoot, '.github/workflows', file), 'utf8'))
  const callers = fs.readdirSync(path.join(repoRoot, '.github/workflows')).filter((file) =>
    Object.values(read(file).jobs ?? {}).some((job) => job.uses === './.github/workflows/design-lab-pair.yml'))
  assert.deepEqual(callers.sort(), ['full-experience-run.yml', 'lab-daily.yml'])
  const daily = read('lab-daily.yml')
  assert.deepEqual(Object.keys(daily.on), ['workflow_dispatch'])
  assert.deepEqual(daily.concurrency, { group: 'lab-daily', 'cancel-in-progress': false })
  assert.deepEqual(daily.jobs.compare, {
    uses: './.github/workflows/design-lab-pair.yml',
    with: { mode: 'paired', head: '${{ github.sha }}', base: '${{ inputs.base }}' },
  })
  const { publish } = daily.jobs
  assert.deepEqual([publish.needs, publish.if], ['compare', 'always()'])
  assert.deepEqual(publish.permissions, { actions: 'read', checks: 'read', contents: 'read', issues: 'write' })
  assert.match(publish.steps.at(-1).env.NOMI_LAB_ISSUE, /^[1-9]\d+$/)
  // 起它的那一步跟在「该不该全开」后面，前一步红了也照问；夜里没有合入时靠定时那几下。
  const starter = read('main-full-round.yml')
  assert.deepEqual(runCommands(Object.values(starter.jobs)[0]), ['node scripts/ci/mainFullRound.mjs', 'node scripts/ci/labDaily.mjs --start'])
  assert.equal(Object.values(starter.jobs)[0].steps.at(-1).if, '${{ !cancelled() }}')
  assert.ok(starter.on.schedule.length)
  // 没比成当天主干必须红，但绝不拦合并请求。
  const mainLabCheck = workflow.jobs.contracts.steps.find((step) => step.run === 'node scripts/ci/labDaily.mjs --check')
  assert.ok(mainLabCheck, 'Quality Gate 主干 Contracts 缺当天样张健康检查')
  assert.equal(mainLabCheck.if, "${{ !cancelled() && (github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/main' }}")
  assert.equal(mainLabCheck.env.GH_TOKEN, '${{ github.token }}')
  assert.deepEqual(Object.keys(workflow.jobs).filter(id => String(workflow.jobs[id]['runs-on']).startsWith('macos')), ['mac-package'])
})

test('design lab measures orphan lines on sharded Linux, without repo writes', () => {
  const orphanLab = workflow.jobs['design-lab-orphan']
  assert.equal(orphanLab.name, 'Design Lab (Linux) orphan')
  assert.equal(orphanLab.needs, 'scope')
  assert.equal(orphanLab.if, ready + " && needs.scope.outputs.orphan == 'true'")
  assert.equal(orphanLab['runs-on'], 'ubuntu-24.04')
  assert.deepEqual(runCommands(orphanLab), [
    'pnpm install --frozen-lockfile',
    'bash scripts/ci-install-chromium.sh',
    "sudo bash scripts/ci-apt-install.sh sh -c 'apt-get update && apt-get install -y --no-install-recommends fonts-inter fonts-noto-cjk'",
    'pnpm run ci:design-lab --lane orphan --shard ${{ matrix.shard }}/${{ strategy.job-total }}',
  ])
  assert.equal(orphanLab.steps.find(step => step.run?.includes('fonts-noto-cjk'))['timeout-minutes'], 2)
  assert.equal(orphanLab['timeout-minutes'], 40)
  // 片数按格数现算，分母取作业总数：格子加多了自己多开一片，合起来永远是全部格子。
  assert.deepEqual(orphanLab.strategy, { 'fail-fast': false, matrix: { shard: '${{ fromJSON(needs.scope.outputs.orphan_shards) }}' } })
  const output = path.join(makeTempDir('nomi-orphan-shards-'), 'output')
  execFileSync('bash', ['-ec', workflow.jobs.scope.steps.find((step) => step.id === 'orphan').run], { env: { ...process.env, GITHUB_OUTPUT: output } })
  const states = LAB_SCREEN_IDS.reduce((sum, id) => sum + readLabStates(id).length, 0)
  const shards = JSON.parse(fs.readFileSync(output, 'utf8').match(/^shards=(.*)$/m)[1])
  assert.deepEqual(shards, Array.from({ length: Math.ceil(states / STATES_PER_ORPHAN_SHARD) }, (_, i) => i + 1))
  const orphan = orphanLab.steps.find(step => step.id === 'orphan')
  assert.equal(orphan.if, undefined)
  assert.equal(orphan.env, undefined)
  assert.equal(orphan['continue-on-error'], undefined)
  assert.equal(orphanLab.permissions, undefined, 'the orphan job must not be granted extra repository permissions')
})

test('system profiles expose separated surfaces and explicit full/release still include performance', () => {
  assert.deepEqual(PROFILES['ci-contracts'], ['contracts'])
  assert.deepEqual(PROFILES['ci-unit'], ['unit'])
  assert.deepEqual(PROFILES['ci-desktop'], ['build', 'e2e'])
  assert.deepEqual(PROFILES['ci-journeys'], ['journeys-ci', 'real-user-journeys'])
  assert.deepEqual(PROFILES['ci-canvas-critical'], ['canvas-critical'])
  assert.deepEqual(PROFILES['ci-canvas-full'], ['canvas-full'])
  assert.deepEqual(PROFILES['ci-performance'], ['canvas-performance'])
  assert.ok(PROFILES['full-local'].includes('canvas-performance'))
  assert.ok(PROFILES.release.includes('canvas-performance'))
  assert.deepEqual([STAGES['canvas-performance'].command, ...STAGES['canvas-performance'].args], [
    'pnpm',
    'run',
    'test:canvas:performance',
  ])
})

test('package scripts expose canonical separated profiles and classifier contract', () => {
  const scripts = packageJson.scripts
  assert.equal(scripts['test:system:contracts'], 'python3 scripts/with-gates-lock.py -- node scripts/test-system.mjs ci-contracts')
  assert.equal(scripts['test:system:unit'], 'python3 scripts/with-gates-lock.py -- node scripts/test-system.mjs ci-unit')
  assert.equal(scripts['test:system:desktop'], 'python3 scripts/with-gates-lock.py -- node scripts/test-system.mjs ci-desktop')
  assert.equal(scripts['test:system:journeys'], 'python3 scripts/with-gates-lock.py -- node scripts/test-system.mjs ci-journeys')
  assert.equal(scripts['test:real-user-journeys:ci'], 'python3 scripts/with-gates-lock.py -- node scripts/real-user-test-gates.mjs --provider loopback')
  assert.match(scripts['test:real-user-journeys'], /real-user-test-gates\.mjs --provider loopback/)
  assert.equal(
    scripts['test:mcp-elicitation'],
    'python3 scripts/with-gates-lock.py --command "pnpm run verify:electron-install && node tests/ux/mcp-generation-elicitation-first.e2e.mjs"',
  )
  // A 件（2026-09-18）：本地一条命令按 CI 同序跑完七步。必须**只持一次 gates 锁**——
  // 七个 test:* 各自套锁，不在最外层套一次就会逐个重新排队（本机常有 20+ worktree）。
  assert.equal(scripts['test:e2e:ci-chain'], 'python3 scripts/with-gates-lock.py -- node scripts/run-ci-e2e-chain.mjs')
  assert.equal(scripts['test:system:canvas:critical'], 'python3 scripts/with-gates-lock.py -- node scripts/test-system.mjs ci-canvas-critical')
  assert.equal(scripts['test:system:canvas:full'], 'python3 scripts/with-gates-lock.py -- node scripts/test-system.mjs ci-canvas-full')
  assert.equal(scripts['test:system:performance'], 'python3 scripts/with-gates-lock.py -- node scripts/test-system.mjs ci-performance')
  assert.equal(scripts['test:canvas:performance'], 'python3 scripts/with-gates-lock.py -- node tests/ux/canvas-real-suite.mjs performance')
  // 棘轮只减不增：2026-09-06 v4 接线删掉旧面板后降到 81；2026-09-22 总合并清完合并带来的
  // 未用 import 与两处 prefer-const 后降到 79。调高需要理由，调低直接改这一行。
  // 2026-10-22 scripts / tests/ux / evals 进 ESLint：带进来 16 条存量警告（TS 脚本里的 any / 未用变量等，批量抑制只冻结错误、冻不了警告），79 → 95。
  // --pass-on-unpruned-suppressions：代码变简单不算错。两条分支各自都绿，合到一起存量变少，main 就红（2026-12-27，storyboardProjection.ts）。
  // 收紧由 lint:changed 管（推送前和 lint:ci 的 --complexity-only 都拦），只管这份改动碰过的文件；超限函数换人同样由它拦。
  // --cache（按内容判，检出会改 mtime）：本机重跑走缓存；CI 上没有恢复缓存时每次冷跑、结果不变。警告上限不受缓存影响。
  assert.equal(scripts['lint:ci'], 'node scripts/lint-changed.mjs --complexity-only && eslint . --max-warnings=95 --pass-on-unpruned-suppressions --cache --cache-location .tmp/eslintcache --cache-strategy content')
})

test('Quality Gate requires mandatory jobs and every risk-selected optional surface', () => {
  const quality = workflow.jobs.quality
  assert.deepEqual(quality.needs, [
    'scope',
    'contracts',
    'site',
    'unit',
    'core-smoke',
    'desktop-linux',
    'canvas-acceptance',
    'canvas-performance',
    'mac-package',
    'design-lab-orphan',
    'dependency-audit',
  ])
  assert.equal(quality.if, '${{ !cancelled() }}')
  assert.equal(quality.name, 'Quality Gate')

  const hygiene = quality.steps.find((step) => step.id === 'ci-hygiene')
  assert.equal(hygiene.if, `\${{ ${ready} }}`)
  assert.equal(hygiene.run, 'node scripts/ci-annotation-hygiene.mjs')
  assert.equal(hygiene['continue-on-error'], true)
  assert.equal(hygiene.env.GITHUB_TOKEN, '${{ github.token }}')
  const evidence = quality.steps.find(step => step.with?.path === 'outputs/ci-hygiene/ci-annotations.json')
  assert.equal(evidence.if, `\${{ always() && ${ready} }}`)
  assert.equal(evidence.uses, 'actions/upload-artifact@v7')
  assert.equal(evidence.with['if-no-files-found'], 'error')

  assert.equal(quality.steps.at(-1).env.SCOPE_REASON, '${{ needs.scope.outputs.reason }}')
})

test('aggregate still rejects upstream failures, missing selected jobs and a failed audit', () => {
  const aggregate = workflow.jobs.quality.steps.at(-1)
  assert.equal(aggregate.if, `\${{ always() && ${ready} }}`)
  const verdict = overrides => {
    const script = aggregate.run.replace(/\$\{\{ (.+?) \}\}/g, (_, key) =>
      overrides[key] ?? (key === 'needs.scope.outputs.canvas' ? 'full' : key.includes('.outputs.') ? 'true' : 'success'))
    return spawnSync('bash', ['-ec', script], {
      env: {
        ...process.env,
        SCOPE_REASON: overrides['needs.scope.outputs.reason'] ?? 'isolated_change',
        GITHUB_EVENT_NAME: overrides.event ?? 'pull_request',
      },
    }).status
  }
  assert.equal(verdict({}), 0)
  for (const job of ['scope', 'contracts', 'site', 'unit']) {
    for (const result of ['failure', 'cancelled', 'skipped']) assert.equal(verdict({ ['needs.' + job + '.result']: result }), 1, `${job} ${result}`)
  }
  // 跑真正的汇总步骤。每一项单独打开时都不能放过缺跑，明确没选中才可以跳过。
  const disabled = {
    'needs.scope.outputs.desktop': 'false', 'needs.scope.outputs.journeys': 'false',
    'needs.scope.outputs.popup': 'false', 'needs.scope.outputs.canvas': 'none',
    'needs.scope.outputs.performance': 'false', 'needs.scope.outputs.package': 'false',
    "needs['desktop-linux'].result": 'skipped', "needs['canvas-acceptance'].result": 'skipped',
    "needs['canvas-performance'].result": 'skipped', "needs['mac-package'].result": 'skipped',
  }
  assert.equal(verdict(disabled), 0)
  for (const [output, selected, job] of [
    ['desktop', 'true', 'desktop-linux'], ['journeys', 'true', 'desktop-linux'], ['popup', 'true', 'desktop-linux'],
    ['canvas', 'critical', 'desktop-linux'], ['canvas', 'full', 'canvas-acceptance'],
    ['performance', 'true', 'canvas-performance'], ['package', 'true', 'mac-package'],
  ]) {
    const active = { ...disabled, ['needs.scope.outputs.' + output]: selected }
    assert.equal(verdict(active), 1, output + '=' + selected)
    assert.equal(verdict({ ...active, ["needs['" + job + "'].result"]: 'success' }), 0, job)
  }
  assert.equal(verdict({ 'steps.ci-hygiene.outcome': 'failure' }), 1)
  // 按触发面开的：选中没跑 / 没选中却跑了 / 开关本身没传过来，都不放行；明说没选中且真跳过才过。
  for (const [output, job] of [['orphan', 'design-lab-orphan']]) {
    const key = `needs.scope.outputs.${output}`, result = `needs['${job}'].result`
    assert.equal(verdict({ [result]: 'skipped' }), 1, output)
    assert.equal(verdict({ [key]: '', [result]: 'skipped' }), 1, output)
    assert.equal(verdict({ [key]: 'false', [result]: 'failure' }), 1, output)
    assert.equal(verdict({ [key]: 'false', [result]: 'skipped' }), 0, output)
  }
  for (const [event, reason, smoke, result, pass] of [
    ['pull_request', 'docs_only', 'false', 'skipped', true],
    ['push', 'docs_only', 'false', 'skipped', true],
    ['pull_request', 'static_checks_only', 'false', 'skipped', true],
    ['push', 'static_checks_only', 'false', 'skipped', false],
    ['pull_request', 'isolated_change', 'false', 'skipped', false],
    ['pull_request', '', '', 'skipped', false],
    ['pull_request', 'static_checks_only', 'false', 'failure', false],
    ['pull_request', 'isolated_change', 'true', 'failure', false],
    ['pull_request', 'isolated_change', 'true', 'success', true],
  ]) {
    assert.equal(verdict({
      event, 'needs.scope.outputs.reason': reason, 'needs.scope.outputs.core_smoke': smoke, "needs['core-smoke'].result": result,
    }), pass ? 0 : 1, [event, reason, smoke, result].join(' '))
  }
})

test('superseded pushes cancel within one PR while main pushes queue without self-cancelling and other events group by SHA', () => {
  const group = workflow.concurrency.group.match(/\$\{\{ (.+) \}\}/)[1]
  const cancelExpr = workflow.concurrency['cancel-in-progress'].match(/\$\{\{ (.+) \}\}/)[1]
  const main = 'refs/heads/main'
  const groupFor = (event_name, ref, sha, number) => {
    const github = { event_name, ref, sha, event: { pull_request: { number } } }
    return vm.runInNewContext(group, { github }, { timeout: 1000 })
  }
  const cancelsFor = (event_name, ref, sha, number) => {
    const github = { event_name, ref, sha, event: { pull_request: { number } } }
    return vm.runInNewContext(cancelExpr, { github }, { timeout: 1000 })
  }
  for (const sha of ['a', 'b']) {
    assert.equal(groupFor('push', main, sha), 'main')
    assert.equal(cancelsFor('push', main, sha), false)
    for (const number of [7, 8]) {
      assert.equal(groupFor('pull_request', `refs/pull/${number}/merge`, sha, number), number)
      assert.equal(cancelsFor('pull_request', `refs/pull/${number}/merge`, sha, number), true)
    }
    for (const [event, ref] of [
      ['push', 'refs/tags/v1.0'], ['push', 'refs/heads/main-fix'], ['schedule', main],
      ['workflow_dispatch', main], ['merge_group', 'refs/heads/gh-readonly-queue/main/x'],
    ]) {
      assert.equal(groupFor(event, ref, sha), sha, event)
      assert.equal(cancelsFor(event, ref, sha), true, event)
    }
  }
})

test('other unconditionally cancelling push workflows must still isolate each commit', () => {
  const workflowDir = path.join(repoRoot, '.github/workflows')
  const files = fs.readdirSync(workflowDir).filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
  assert.ok(files.length > 0, '应当扫到 workflow 文件')

  const offenders = []
  for (const name of files) {
    const definition = load(fs.readFileSync(path.join(workflowDir, name), 'utf8'))
    const triggers = definition?.on ?? {}
    const hasPushTrigger = Object.prototype.hasOwnProperty.call(triggers, 'push')
    const cancels = definition?.concurrency?.['cancel-in-progress'] === true
    if (!hasPushTrigger || !cancels) continue
    const group = String(definition?.concurrency?.group ?? '')
    // push 事件下必须落到 github.sha；否则同一分支的相邻 push 会互相取消。
    if (!group.includes('github.sha')) offenders.push(`${name}: ${group}`)
  }

  assert.deepEqual(
    offenders,
    [],
    '下列 workflow 由 push 触发且会取消在跑的班，但并发组里没有 github.sha —— '
      + '同一分支的相邻 push 会互相取消，被取消的班留不下任何证据，exact-SHA 收据也发不出：\n  '
      + offenders.join('\n  '),
  )
})

test('browser feel fixtures run in the Chromium-equipped desktop lane, never Unit', () => {
  const commands = runCommands(workflow.jobs['desktop-linux'])
  const install = commands.indexOf(PLAYWRIGHT_INSTALL_STEP)
  const run = commands.indexOf('pnpm run test:feel:mechanism')
  assert.ok(install >= 0 && run > install)
  assert.ok(commands.findIndex((command) => command.startsWith('pnpm run test:popup-geometry')) > install)
  for (const [name, job] of Object.entries(workflow.jobs)) {
    // Feel's node:test fixtures stay in desktop. Unit also has Vitest browser
    // integration suites, which need Chromium without running Feel twice.
    if (/unit/i.test(name)) assert.doesNotMatch(runCommands(job).join('\n'), /test:feel:(browser|mechanism)/)
  }
  for (const name of ['_feel', '_feel-observer']) {
    assert.ok(!fs.existsSync(path.join(repoRoot, `tests/ux/${name}.test.mjs`)))
    assert.match(packageJson.scripts['test:feel:mechanism'], new RegExp(`${name}\\.browser\\.mjs`))
  }
  const evidence = workflow.jobs['desktop-linux'].steps.find((step) => step.uses === 'actions/upload-artifact@v7')
  assert.match(evidence.with.path, /artifacts\/feel\/\*\*/)
})

// 没设 timeout-minutes 的 job 卡住时 GitHub 要跑满 6 小时才杀，合并队列堵半天还不报红。
// 数字按各 job 近 30 次成功运行的最长耗时 ×2~3 给（见引入它的 PR 表）；这里只钉「每个 job 都有」。
// 调可复用工作流的 job（写了 uses:）GitHub 不许写 timeout-minutes，超时只能写在被调那份工作流自己的 job 上
// （https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations 「Supported keywords for jobs that call a reusable workflow」）。
// 所以只放行调本目录工作流的 job：那份文件同一个循环会查到；调别的仓库的，它的超时这里查不到，照红。
test('every job in every workflow declares a job-level timeout-minutes', () => {
  const dir = path.join(repoRoot, '.github/workflows')
  const files = fs.readdirSync(dir).filter((name) => /\.ya?ml$/.test(name))
  for (const file of files) {
    const doc = load(fs.readFileSync(path.join(dir, file), 'utf8'))
    for (const [id, job] of Object.entries(doc.jobs ?? {})) {
      if (job.uses !== undefined) {
        const callee = /^\.\/\.github\/workflows\/([^/]+\.ya?ml)$/.exec(job.uses)?.[1]
        assert.ok(callee && files.includes(callee), `${file} job "${id}" calls ${job.uses}: only workflows in .github/workflows can be called, so their own jobs carry timeout-minutes`)
        continue
      }
      assert.ok(Number.isFinite(job['timeout-minutes']) && job['timeout-minutes'] > 0, `${file} job "${id}" needs timeout-minutes`)
    }
  }
})

// 2026-12-27：拉代码挂死等满整个作业 50 分钟两次（作业 160099229718、160799837354），30 天里拖过 4 分钟的 18 次。
// git 收数据时没有自己的超时，连接死了就一直等；actions/checkout 的三次重试只在 git 报错时才轮到。
// git 自带的低速开关让它报错（https://git-scm.com/docs/git-config 的 http.lowSpeedLimit / http.lowSpeedTime，环境变量同名）。
// 取值：平时沉默最多 14 秒；一层深的包 365 MB，低于 100 KB/s 要传一个小时，哪个作业都等不到。
test('every workflow that checks out code gives up on a stalled fetch so checkout can retry', () => {
  const dir = path.join(repoRoot, '.github/workflows')
  let withCheckout = 0
  for (const file of fs.readdirSync(dir).filter((name) => /\.ya?ml$/.test(name))) {
    const doc = load(fs.readFileSync(path.join(dir, file), 'utf8'))
    const checksOut = Object.values(doc.jobs ?? {}).some((job) => job.steps?.some((step) => step.uses?.startsWith('actions/checkout@')))
    if (!checksOut) continue
    withCheckout += 1
    assert.deepEqual(
      { limit: doc.env?.GIT_HTTP_LOW_SPEED_LIMIT, time: doc.env?.GIT_HTTP_LOW_SPEED_TIME },
      { limit: '100000', time: '60' },
      `${file}: copy the top-level env block from quality-gate.yml`,
    )
  }
  assert.ok(withCheckout > 0, '断言空转：没有找到任何拉代码的工作流')
})

// 2026-10-02（复盘 fixes 行 2、60：同一类「CI 缺 Chromium」两次）：不再一条 workflow 一条断言，
// 而是一次管住所有 workflow——任何 job 只要跑了会拉起真实浏览器的测试入口，就必须先装 Chromium，且装在它之前。
test('every workflow job that runs browser-backed tests installs Chromium before them', () => {
  const BROWSER_BACKED = [
    'pnpm run test:system:unit',
    'pnpm run test:system:focused',
    'pnpm run test:system:full',
    'pnpm run test:system:release',
    'pnpm run test:system:ci',
    'pnpm run test',
  ]
  const dir = path.join(repoRoot, '.github/workflows')
  const offenders = []
  let jobsWithBrowserTests = 0
  for (const file of fs.readdirSync(dir).filter((name) => /\.ya?ml$/.test(name))) {
    const doc = load(fs.readFileSync(path.join(dir, file), 'utf8'))
    for (const [jobName, job] of Object.entries(doc.jobs ?? {})) {
      const steps = job.steps ?? []
      const runIndex = steps.findIndex(
        (step) => typeof step.run === 'string' && BROWSER_BACKED.some((command) => step.run.split('\n').some((line) => line.trim() === command)),
      )
      if (runIndex < 0) continue
      jobsWithBrowserTests += 1
      const installIndex = steps.findIndex((step) => typeof step.run === 'string' && step.run.split('\n').some((line) => line.trim() === PLAYWRIGHT_INSTALL_STEP))
      if (installIndex < 0 || installIndex > runIndex) offenders.push(`${file}:${jobName}`)
    }
  }
  assert.ok(jobsWithBrowserTests > 0, '断言空转：没有找到任何跑浏览器测试的 job')
  assert.deepEqual(offenders, [], `这些 job 跑了浏览器测试却没在它之前装 Chromium：${offenders.join('、')}`)
})


test('disclosure walks run once on the Linux smoke shard and fail the job on error', () => {
  const steps = workflow.jobs['desktop-linux'].steps.filter(step => step.run?.includes('validation-policy.mjs --print-disclosure-walks'))
  assert.equal(steps.length, 1, '提醒走查只执行一次')
  const [step] = steps
  assert.equal(step.if, "needs.scope.outputs.disclosure_walks == 'true' && contains(steps.plan.outputs.units, '|smoke|')")
  const output = execFileSync(process.execPath, ['scripts/validation-policy.mjs', '--print-disclosure-walks'], { cwd: repoRoot, encoding: 'utf8' })
  const table = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/engineering/test-routing.json'), 'utf8'))
  const registered = table.categories.disclosure.evidence.flatMap((entry) => entry.walks).filter((walk) => walk.blocking)
  assert.deepEqual(output.trim().split('\n'), registered.map((walk) => walk.path))
  for (const walk of registered) assert.ok(fs.existsSync(path.join(repoRoot, walk.path)), walk.path)
  assert.match(step.run, /timeout 600 xvfb-run -a node "\$walk"/)
  assert.equal(step['continue-on-error'], undefined)
})

test('spending and nightly workflows use shared routing, browser setup, timeouts, and summary semantics', () => {
  const quality = load(fs.readFileSync(path.join(repoRoot, '.github/workflows/quality-gate.yml'), 'utf8'))
  const desktop = quality.jobs['desktop-linux']
  const spend = desktop.steps.find(step => step.id === 'spend-walks')
  assert.equal(spend.if, "needs.scope.outputs.spend_walks == 'true' && contains(steps.plan.outputs.units, '|spend-walks|')")
  assert.match(spend.run, /validation-policy\.mjs --print-spend-walks blocking/)
  assert.match(spend.run, /timeout 600/)
  // 证据上传和跑走查必须同一个条件：走查没跑时上传会报「No files were found」warning，被 CI 注解卫生当成意外（main 1d32e1b93）。
  const upload = desktop.steps.find(step => step.uses === 'actions/upload-artifact@v7' && step.with?.path === 'outputs/spend-walks/**')
  assert.equal(upload.if, "always() && needs.scope.outputs.spend_walks == 'true' && contains(steps.plan.outputs.units, '|spend-walks|')")
  const nightly = load(fs.readFileSync(path.join(repoRoot, '.github/workflows/nightly-walkthroughs.yml'), 'utf8'))
  assert.ok(runCommands(nightly.jobs.walks).includes(PLAYWRIGHT_INSTALL_STEP))
  assert.ok(runCommands(nightly.jobs.walks).some(run => run.includes('timeout 600 xvfb-run -a node "$walk"')))
  assert.ok(runCommands(nightly.jobs.report).some(run => run.includes('nightly-walk-summary.mjs')))
  // 打包冒烟每夜一跑（R-mac-smoke-flake）：PR 上的 Mac Package 只在打包文件变动时才跑，夜跑是它唯一的定时兜底。
  // 跑的必须是同一条 dist:mac:dir（不另抄一份冒烟命令），结果必须进同一张汇总表（report 依赖它、行写进 nightly-walks-*）。
  const packaged = nightly.jobs['packaged-mac']
  assert.ok(packaged, '夜跑缺 packaged-mac：打包冒烟又只剩「碰打包文件才跑」')
  assert.match(String(packaged['runs-on']), /^macos-/)
  const packagedRun = runCommands(packaged).find(run => run.includes('pnpm run dist:mac:dir'))
  assert.match(packagedRun, /nightly-walks\/results-packaged-mac\.tsv/)
  assert.ok(packaged.steps.some(step => step.uses?.startsWith('actions/upload-artifact@') && step.with?.name === 'nightly-walks-packaged-mac'))
  assert.deepEqual([nightly.jobs.report.needs].flat().sort(), ['packaged-mac', 'perf-smoke', 'walks'])
  // 性能场景冒烟每夜一跑：每条场景单独冒烟（--smoke --id），任何一条没数这一步退出非 0；结果进同一张汇总表。
  const perfSmoke = nightly.jobs['perf-smoke']
  assert.ok(perfSmoke, '夜跑缺 perf-smoke：性能场景又没人定期跑')
  const perfRun = runCommands(perfSmoke).find(run => run.includes('perf-scenarios.mjs --smoke --id "$id"'))
  assert.match(perfRun, /nightly-walk-summary\.mjs --verdict nightly-walks\/results-perf-smoke\.tsv/, '结论只认汇总的 --verdict，bash 不自判')
  assert.ok(perfSmoke.steps.some(step => step.uses?.startsWith('actions/upload-artifact@') && step.with?.name === 'nightly-walks-perf-smoke'))
})

test('workflows delegate Chromium installation to the shared script', () => {
  const dir = path.join(repoRoot, '.github/workflows')
  const offenders = []
  for (const file of fs.readdirSync(dir).filter((name) => /\.ya?ml$/.test(name))) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8')
    if (/playwright install/.test(source)) offenders.push(file)
  }
  assert.deepEqual(offenders, [], `workflow 中禁止直接出现 playwright install：${offenders.join('、')}`)
})

test('quality gets the audit by git checkout, not by an API download, and the listed files are enough to run it', async () => {
  const [draftGate, checkout, audit] = workflow.jobs.quality.steps
  assert.equal(draftGate.id, 'draft-gate')
  assert.equal(audit.id, 'ci-hygiene')
  assert.equal(checkout.uses, 'actions/checkout@v7')
  assert.equal(checkout.with.ref, undefined)
  assert.equal(checkout.with['sparse-checkout-cone-mode'], false)
  assert.ok(workflow.jobs.quality.steps.every((step) => !String(step.uses).startsWith('actions/download-artifact')), '接口额度用完时下载会被拒')
  assert.ok(workflow.jobs.quality['timeout-minutes'] >= 70, '要等得到额度重置')
  const root = makeTempDir('hygiene-inputs-')
  for (const file of checkout.with['sparse-checkout'].trim().split('\n')) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.copyFileSync(path.resolve(repoRoot, file), path.join(root, file))
  }
  const { evaluateAnnotations } = await import(pathToFileURL(path.join(root, 'scripts/ci-annotation-hygiene.mjs')).href)
  const allowlist = JSON.parse(fs.readFileSync(path.join(root, 'scripts/ci-annotation-allowlist.json'), 'utf8'))
  assert.equal(evaluateAnnotations([], allowlist).unexpected.length, 0)
})

test('every workflow job that runs a repository script checks out the repository first', () => {
  const workflowDir = path.join(repoRoot, '.github/workflows')
  const offenders = []
  for (const file of fs.readdirSync(workflowDir).filter((name) => /\.ya?ml$/.test(name))) {
    const definition = load(fs.readFileSync(path.join(workflowDir, file), 'utf8'))
    for (const [jobName, job] of Object.entries(definition.jobs ?? {})) {
      const steps = job.steps ?? []
      for (const [index, step] of steps.entries()) {
        if (typeof step.run !== 'string' || !/\bscripts\//.test(step.run)) continue
        const hasCheckout = steps.slice(0, index).some(
          (prior) => typeof prior.uses === 'string' && /^actions\/checkout@/.test(prior.uses),
        )
        // The scope-only bootstrap runs from an empty worktree in the checkout regression above.
        const hasScopeBootstrap = file === 'quality-gate.yml' && jobName === 'scope'
          && steps[0].id === 'checkout' && ((step.id === 'batch' && index === 1) || (step.id === 'profile' && index === 2))
        if (!hasCheckout && !hasScopeBootstrap) offenders.push(`${file}:${jobName}:${index}`)
      }
    }
  }
  assert.deepEqual(offenders, [])
})

// ── 「PR Body」检查（.github/workflows/pr-body.yml，2026-11-07）────────────────────────────────
// 正文合并档判据从 Quality Gate 的 Contracts 里拆出来：Quality Gate 只在推送时触发，正文改了它不知道，
// 四类 PR「先开 PR 再派验收」第一次 CI 按构造必红（10-24 → 11-07：94 次 PR 红里 63 次带这一项、46 次只有这一项）。
// 这里钉死这个检查的形状：正文一改就重判（edited）、只读权限、不装依赖、正文现取不读事件负载、名字与合并前扫描同一份。
const readPrBodyWorkflow = () => {
  const text = fs.readFileSync(path.join(repoRoot, PR_BODY_WORKFLOW_FILE), 'utf8')
  return { text, definition: load(text) }
}

test('PR Body check reruns the merge-stage body criteria on every body edit, reporting the PR Body check run', () => {
  const { text, definition } = readPrBodyWorkflow()
  assert.equal(definition.name, PR_BODY_WORKFLOW_NAME)
  // edited = 改标题 / 正文 / 基线分支；ready_for_review = 与 Quality Gate 对齐，GITHUB_TOKEN 草稿 PR（如 release-please）转待审即触发，无需新密钥。
  assert.deepEqual(definition.on, { pull_request: { types: ['opened', 'edited', 'synchronize', 'reopened', 'ready_for_review'] } })
  // 写 Checks 仅用于更新同名 CheckRun（等签 = queued 黄灯，通过 = success，真坏 = failure），不碰仓库内容或 PR 写权限。
  assert.deepEqual(definition.permissions, { checks: 'write', contents: 'read', 'pull-requests': 'read' })
  // 旧 run 的复评可以晚于正文编辑进组，不能挤掉同头的新检查，排队中的也要保留。
  assert.deepEqual(definition.concurrency, {
    group: 'pr-body-${{ github.event.pull_request.number }}-${{ github.event.pull_request.head.sha }}',
    'cancel-in-progress': false,
    queue: 'max',
  })
  const jobs = Object.values(definition.jobs)
  assert.equal(jobs.length, 1, 'PR Body 只有一个 runner job：同名 CheckRun 由脚本精确写入')
  const [job] = jobs
  assert.equal(job.name, PR_BODY_RUNNER_JOB_NAME, 'runner 作业名从 scripts/lib/prBodyCheck.mjs 取，避免与脚本写入的 PR Body CheckRun 同名冲突')
  const cmds = runCommands(job)
  assert.equal(cmds.length, 2)
  assert.equal(job.env.PR_JUDGEMENT_HEAD_REF, '${{ github.event.pull_request.head.sha }}')
  assert.equal(job.env.PR_TARGET_BRANCH, '${{ github.event.pull_request.base.ref }}')
  assert.equal(job.env.PR_AUTHOR_LOGIN, '${{ github.event.pull_request.user.login }}')
  assert.equal(job.env.PR_HEAD_REF, '${{ github.event.pull_request.head.ref }}')
  assert.equal(job.env.PR_HEAD_REPO, '${{ github.event.pull_request.head.repo.full_name }}')
  assert.equal(job.env.PR_IS_DRAFT, '${{ github.event.pull_request.draft }}')
  assert.equal(job.env.PR_BODY_REPORT_CHECK_RUN, '1')
  assert.equal(job.env.PR_TARGET_SHA, undefined)
  assert.doesNotMatch(cmds.join('\n'), /\$\{\{/, 'PR 字段不能插进 shell 命令')
  assert.match(job.steps[1].run, /git check-ref-format "refs\/heads\/\$PR_TARGET_BRANCH"/)
  assert.equal(job.steps[2].uses, './.github/actions/setup-env', '必须先切到目标版本才能执行仓内脚本')
  assert.match(cmds[1], /PR_JUDGEMENT_BASE_REF="\$\(node scripts\/lib\/baseRevision\.mjs "\$PR_JUDGEMENT_HEAD_REF" "\$PR_TARGET_SHA"\)"/)
  assert.match(cmds[1], /export PR_JUDGEMENT_BASE_REF\s+node scripts\/check-pr-judgement\.mjs --stage=merge/)
  assert.equal(job.env.GH_TOKEN, '${{ github.token }}')
  assert.equal(job.env.GH_REPO, '${{ github.repository }}')
  assert.equal(job.env.NOMI_PR_NUMBER, '${{ github.event.pull_request.number }}')
  assert.equal(job.env.GITHUB_EVENT_NAME, '${{ github.event_name }}')
  // 档位只认命令行参数；正文只认现取（scripts/lib/prBody.mjs）——事件负载里的正文是触发那一刻的快照。
  assert.equal(job.env.NOMI_PR_JUDGEMENT_STAGE, undefined)
  assert.equal(job.env.NOMI_PR_BODY, undefined)
  assert.equal(job.env.NOMI_PR_BODY_FILE, undefined)
  assert.doesNotMatch(text, /github\.event\.pull_request\.body/)
  // 不装依赖（判据的 import 闭包只有 node 内置模块，见下一条）：几秒出结论，不排 pnpm install 的队。
  const uses = job.steps.flatMap((step) => (typeof step.uses === 'string' ? [step.uses] : []))
  assert.deepEqual(uses, ['actions/checkout@v7', './.github/actions/setup-env'])
  assert.equal(job.steps.find((step) => step.uses === 'actions/checkout@v7').with['fetch-depth'], 0, 'PR 头与目标的共同祖先需要完整历史')
  assert.ok(!job.steps.some((step) => /\b(?:pnpm|npm|yarn|npx)\b/.test(`${step.run ?? ''} ${step.uses ?? ''}`)), '不许有装依赖 / 包管理器的步骤')
  assert.deepEqual(job.steps.find((step) => step.uses === './.github/actions/setup-env').with, { pnpm: 'false' }, '只用 Node：不装 pnpm、不要包管理器缓存')
})

test('PR Body applies a newer target rule to an old PR on body edit, keeping the original fork as the diff base', (t) => {
  const cwd = makeTempDir('pr-body-latest-')
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }))
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const commit = (message) => {
    git('add', '.')
    git('-c', 'user.name=PR Test', '-c', 'user.email=pr@example.invalid', 'commit', '-qm', message)
    return git('rev-parse', 'HEAD')
  }
  const target = 'release/test'
  git('init', '-q', '-b', target)
  fs.mkdirSync(path.join(cwd, 'scripts/lib'), { recursive: true })
  // 旧分支上这个模块还没有命令行入口。旧判据与 PR 自带的判据都会放过这份正文。
  fs.writeFileSync(path.join(cwd, 'scripts/lib/baseRevision.mjs'), 'export {}\n')
  const check = path.join(cwd, 'scripts/check-pr-judgement.mjs')
  fs.writeFileSync(check, 'console.log("old rule")\n')
  const fork = commit('PR opened')
  git('checkout', '-qb', 'topic')
  fs.writeFileSync(check, 'console.log("PR rule")\n')
  const head = commit('PR changes its own check')
  git('checkout', '-q', target)
  fs.writeFileSync(check, 'console.log("missing evidence", process.env.PR_JUDGEMENT_BASE_REF); process.exitCode = 1\n')
  const latest = commit('target now requires evidence')
  git('update-ref', 'refs/remotes/origin/' + target, latest)
  git('checkout', '-q', '--detach', head)

  const [select, judge] = runCommands(readPrBodyWorkflow().definition.jobs['pr-body'])
  const run = (command, branch = target) => spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', command], {
    cwd, encoding: 'utf8',
    env: { ...process.env, PR_TARGET_BRANCH: branch, PR_TARGET_SHA: fork, PR_JUDGEMENT_HEAD_REF: head },
  })
  const selected = run(select)
  assert.equal(selected.status, 0, selected.stderr)
  assert.equal(git('rev-parse', 'HEAD'), latest, '仓内工具必须来自目标分支最新的提交')
  const checked = run(judge)
  assert.equal(checked.status, 1, checked.stderr)
  assert.equal(checked.stdout.trim(), 'missing evidence ' + fork)
  assert.notEqual(run(select, 'missing').status, 0, '找不到目标分支就停，不能回退到旧版')
})

test('PR Veto preserves pending verdicts when another comment arrives', () => {
  const veto = load(fs.readFileSync(path.join(repoRoot, '.github/workflows/pr-veto.yml'), 'utf8'))
  assert.deepEqual(veto.concurrency, {
    group: 'pr-veto-${{ github.event.issue.number }}',
    'cancel-in-progress': false,
    queue: 'max',
  })
})

test('PR Body runs without node_modules: the body criteria import only node built-ins', () => {
  const builtins = new Set(builtinModules)
  const isBuiltin = (specifier) => specifier.startsWith('node:') || builtins.has(specifier.split('/')[0])
  const seen = new Set()
  const queue = ['scripts/check-pr-judgement.mjs']
  const external = []
  while (queue.length) {
    const file = queue.shift()
    if (seen.has(file)) continue
    seen.add(file)
    const source = fs.readFileSync(path.join(repoRoot, file), 'utf8')
    for (const { fileName: specifier } of ts.preProcessFile(source, true, true).importedFiles) {
      if (specifier.startsWith('.')) {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier))
        assert.ok(fs.existsSync(path.join(repoRoot, target)), `${file} imports ${specifier}, which does not resolve`)
        queue.push(target)
      } else if (!isBuiltin(specifier)) {
        external.push(`${file} imports ${specifier}`)
      }
    }
  }
  assert.ok(seen.has('scripts/pr-body-criteria.mjs') && seen.has('scripts/lib/prBody.mjs'), '断言空转：闭包里没走到判据本身')
  assert.deepEqual(external, [], '判据闭包里出现了 npm 包：PR Body 检查不装依赖，会直接崩')
})

test('Quality Gate never judges the PR body: that lives in PR Body and the push hook', () => {
  // 判据自己的测试在整套 node 测试里；判这一份 PR 的正文不在——改几个字不该重跑整个静态作业。
  assert.doesNotMatch(fs.readFileSync(path.join(repoRoot, '.github/workflows/quality-gate.yml'), 'utf8'), /check-pr-judgement/)
  // 哪个作业都拿不到正文，写回判据也跑不起来。
  const readers = [workflow, ...Object.values(workflow.jobs)].map((scope) => (scope === workflow ? workflow.permissions : scope))
    .filter((scope) => /NOMI_PR_NUMBER|pull-requests/.test(JSON.stringify(scope)))
  assert.deepEqual(readers, [])
  assert.match(fs.readFileSync(path.join(repoRoot, 'scripts/pre-push-contracts.mjs'), 'utf8'), /scripts\/check-pr-judgement\.mjs/)
  // statusCheckRollup 认的检查名与工作流里的同一份。
  assert.match(fs.readFileSync(path.join(repoRoot, 'scripts/lib/statusCheckRollup.mjs'), 'utf8'), /prBodyCheckVerdict/)
  // PR Body 不进 Quality Gate 的汇总：它红不该把代码检查拖进重跑。
  assert.ok(!Object.keys(workflow.jobs).some((id) => /pr-body/i.test(id)))
  assert.doesNotMatch(JSON.stringify(workflow.jobs.quality.needs), /pr-body/i)
})

test('H4b focused Unit uses the validation base and Contracts uses the diff baseline', () => {
  const { scope, unit, contracts } = workflow.jobs
  assert.equal(scope.outputs.base_sha, '${{ steps.profile.outputs.base_sha }}')
  const focused = unit.steps.find((step) => step.run === 'pnpm run test:system:focused')
  assert.equal(focused.env.NOMI_CHANGED_BASE, '${{ needs.scope.outputs.base_sha }}')
  assert.equal(contracts.needs, 'scope')
  const staticCheck = contracts.steps.find((step) => step.run === 'pnpm run test:system:contracts')
  assert.equal(Object.hasOwn(staticCheck.env, 'KNIP_BASE_REF'), false)
  for (const key of ['LINT', 'VOCAB', 'ROOT_CAUSE', 'PRIOR_ART', 'DOOR_MAP']) {
    assert.equal(staticCheck.env[`${key}_BASE_REF`], '${{ needs.scope.outputs.contracts_base_sha || inputs.base_ref }}')
  }
})

test('H4b main baseline follows first parents past failures, rejects neutral checks, accepts skipped packaging', async () => {
  const chain = ['a', 'b', 'c', 'd', 'e'].map((letter) => letter.repeat(40))
  const checks = (gate, mac) => [
    { name: 'Quality Gate', status: 'completed', conclusion: gate },
    { name: 'Mac Package', status: 'completed', conclusion: mac },
  ]
  const runs = [checks('cancelled', 'cancelled'), checks('failure', 'success'), checks('success', 'neutral'),
    checks('success', 'skipped'), checks('success', 'success')]
  const visited = []
  const base = await lastGreenMainSha(chain[0], (sha) => {
    visited.push(sha)
    return runs[chain.indexOf(sha)]
  }, (sha) => chain[chain.indexOf(sha) + 1])
  assert.deepEqual(visited, chain.slice(0, 4))
  assert.equal(base, chain[3])
  assert.equal(await lastGreenMainSha(chain[4], () => runs[4], assert.fail), chain[4])
  assert.equal(await lastGreenMainSha(chain[0], () => [], () => null), null)
  assert.equal(await selectMainBase('0'.repeat(40), assert.fail, assert.fail), null)
  assert.equal(await selectMainBase(chain[0], () => { throw new Error('API unavailable') }, assert.fail), null)
  const full = resolveProfileFromEnvironment({ GITHUB_EVENT_NAME: 'push', NOMI_VALIDATION_MODE: 'full', NOMI_BASE_SHA: chain[0] })
  assert.equal(full.failClosed, true)
  assert.equal(full.unit, 'full')
  assert.ok(full.package && full.orphan && full.desktop && full.coreSmoke && full.performance)
})

test('H4b real shallow checkout fetches the earlier green base and forwards it without a token to focused tests', scopeFixtureOptions, (t) => {
  const { work, base, before, head, env, git } = prepareScopeCheckout(t, 0, '', { noBase: '', focused: true })
  const api = `data:text/javascript,${encodeURIComponent(`
    globalThis.fetch = async (url) => {
      const sha = new URL(url).searchParams.get('head_sha')
      if (sha) return Response.json({ workflow_runs: [
        { id: sha === '${base}' ? 1 : 2, head_sha: sha, event: 'push', head_branch: 'main', status: 'completed',
          conclusion: sha === '${base}' ? 'success' : 'cancelled' }
      ] })
      if (url.includes('git/commits/${before}')) return Response.json({ sha: '${before}', parents: [{ sha: '${base}' }, { sha: '${head}' }] })
      if (url.includes('actions/runs/2/jobs')) return Response.json({ total_count: 0, jobs: [] })
      const jobs = ['Quality Gate', 'Mac Package'].map((name) => ({
        name, status: 'completed', conclusion: name === 'Mac Package' ? 'skipped' : 'success',
        head_sha: '${base}', run_id: 1
      }))
      return Response.json({ total_count: 2, jobs })
    }
  `)}`
  const result = spawnSync(process.execPath, ['--import', api, 'scripts/ci/mainBatchBase.mjs'], {
    cwd: work, env: { ...env, GITHUB_API_URL: 'https://api.github.com', NOMI_BEFORE_SHA: before }, encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(fs.readFileSync(env.GITHUB_OUTPUT, 'utf8'), `base_sha=${base}\ncontracts_base_sha=${base}\nmode=\n`)
  assert.equal(git(work, 'rev-parse', '--is-shallow-repository'), 'true')
  assert.doesNotMatch(git(work, 'config', '--local', '--list'), /extraheader|credential/)
  fs.rmSync(env.GITHUB_OUTPUT)
  delete env.GITHUB_TOKEN
  execFileSync(process.execPath, ['scripts/select-quality-gate-profile.mjs'], { cwd: work, env: { ...env, NOMI_BASE_SHA: base } })
  const resultText = fs.readFileSync(env.GITHUB_OUTPUT, 'utf8')
  assert.match(resultText, new RegExp(`^base_sha=${base}\\n`))
  assert.match(resultText, /changed_count=2/)
  assert.match(resultText, /unit=focused/)
  assert.match(resultText, /orphan=true/)
  assert.match(resultText, /core_smoke=true/)
  assert.deepEqual(gitNameStatus(['diff', '--name-status', base, head], { cwd: work }).map((entry) => entry.path),
    ['docs/b.md', 'src/a.ts'])
})

function seedContractsHistory(remote) {
  const file = path.join(remote, 'marketing/content/models/historical.md')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(['T', 'QA', '123'].join('-')))
}

test('H4b double red forces full validation while real Contracts compare only with the first parent', scopeFixtureOptions, (t) => {
  const { work, remote, base, before, head, env, git } = prepareScopeCheckout(t, 0, '', {
    noBase: '', focused: true, seedHistory: seedContractsHistory,
  })
  assert.notEqual(base, before)
  assert.equal(git(remote, 'rev-parse', 'HEAD^1'), before)
  const api = `data:text/javascript,${encodeURIComponent(`
    globalThis.fetch = async (url) => {
      const sha = new URL(url).searchParams.get('head_sha')
      if (sha) {
        console.log('red', sha)
        return Response.json({ workflow_runs: [{ id: sha === '${before}' ? 2 : 1, event: 'push', head_branch: 'main',
          head_sha: sha, status: 'completed', conclusion: 'failure' }] })
      }
      const commit = url.split('/').at(-1)
      return Response.json({ sha: commit, parents: commit === '${before}' ? [{ sha: '${base}' }] : [] })
    }
  `)}`
  const result = spawnSync(process.execPath, ['--import', api, 'scripts/ci/mainBatchBase.mjs'], {
    cwd: work, env: { ...env, GITHUB_API_URL: 'https://api.github.com', NOMI_BEFORE_SHA: before }, encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  assert.ok(result.stdout.includes(`red ${before}\nred ${base}\n`))
  const batch = Object.fromEntries(fs.readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split('\n').map((s) => s.split('=')))
  assert.deepEqual(batch, { base_sha: '', contracts_base_sha: before, mode: 'full' })
  const policy = resolveProfileFromEnvironment({
    GITHUB_EVENT_NAME: 'push', NOMI_VALIDATION_MODE: batch.mode, NOMI_BASE_SHA: batch.base_sha, NOMI_HEAD_SHA: head,
  }, work)
  assert.equal(policy.unit, 'full')
  for (const key of ['failClosed', 'desktop', 'package', 'orphan', 'performance', 'coreSmoke']) assert.equal(policy[key], true, key)

  // Contracts uses a full checkout. Run the real checkers there with the first-parent base.
  const script = (name) => path.join(repoRoot, 'scripts', name)
  const run = (ref, args) => spawnSync(process.execPath, args, {
    cwd: remote, encoding: 'utf8', env: { ...process.env, SECRET_SCAN_BASE_REF: '', SITE_LINKS_BASE_REF: '', ROOT_CAUSE_BASE_REF: ref },
  })
  const secrets = [script('check-no-secrets.mjs'), '--all']
  const old = run(base, secrets)
  assert.equal(old.status, 1, old.stdout + old.stderr)
  assert.match(old.stdout + old.stderr, /私有待办编号/)
  const current = run(batch.contracts_base_sha, secrets)
  assert.equal(current.status, 0, current.stdout + current.stderr)
  const links = run(batch.contracts_base_sha, [script('check-site-external-links.mjs'), '--root', remote])
  assert.equal(links.status, 0, links.stderr)
  assert.match(links.stdout, /本次未改动/)
})

test('H4b full receipt checks match the workflow matrix', scopeFixtureOptions, (t) => {
  const { remote, head } = prepareScopeCheckout(t, 0, '')

  // The rename selects full. Receipt checks must exactly match the current workflow matrix.
  const jobs = workflow.jobs
  const names = [jobs.quality.name, jobs.scope.name, jobs.contracts.name,
    jobs['mac-package'].name, ...CORE_SMOKE_BLOCKING_CHECK_NAMES]
  for (const id of ['unit', 'desktop-linux', 'canvas-acceptance', 'canvas-performance']) {
    const job = jobs[id]
    const { shard } = job.strategy.matrix
    // 片数写成表达式的，按主干那一遍的开关（全开）真算一次，不手抄数字。
    const shards = Array.isArray(shard) ? shard : vm.runInNewContext(/^\$\{\{ (.+) \}\}$/.exec(shard)[1], {
      fromJSON: JSON.parse, needs: { scope: { outputs: { unit: 'full', popup: 'true' } } },
    })
    names.push(...shards.map((n) => `${job.name} (${n})`))
  }
  names.push(`${jobs['design-lab-orphan'].name} (1)`)
  assert.deepEqual(mergedCheckRequirement({ cwd: remote, commitSha: head }).successOnly.toSorted(), names.toSorted())
})

function prepareLintCiCheckout() {
  const cwd = makeTempDir('lint-ci-')
  const env = { ...process.env, PATH: path.join(repoRoot, 'node_modules/.bin') + path.delimiter + process.env.PATH }
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key]
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', ...args], { cwd, env, encoding: 'utf8' }).trim()
  git('init', '-q')
  // lint-changed 依自己的位置定位临时仓库；共享库直接用真源，让 Node 解析它的传递依赖。
  fs.mkdirSync(path.join(cwd, 'scripts'))
  fs.copyFileSync(path.join(repoRoot, 'scripts/lint-changed.mjs'), path.join(cwd, 'scripts/lint-changed.mjs'))
  for (const dir of ['scripts/lib', 'scripts/eslint-rules', 'node_modules']) {
    fs.symlinkSync(path.join(repoRoot, dir), path.join(cwd, dir), 'junction')
  }
  const write = (file, text) => fs.writeFileSync(path.join(cwd, file), text)
  function commit(file, source) {
    write(file, source)
    git('add', file)
    git('commit', '-qm', 'fixture')
  }
  const lint = () => spawnSync(packageJson.scripts['lint:ci'], { cwd, env, shell: true, encoding: 'utf8' })
  return { write, commit, git, env, lint }
}

test('lint:ci compares frozen complexity owners against the Contracts base without a push hook', () => {
  const { write, commit, git, env, lint } = prepareLintCiCheckout()
  write('eslint.config.mjs', "export default [{ files: ['sample.js'], rules: { complexity: ['error', 1] } }]")
  write('eslint-suppressions.json', JSON.stringify({ 'sample.js': { complexity: { count: 1 } } }))
  const original = 'function old(x) { return x ? 1 : 0 }'
  const save = (source) => commit('sample.js', source)
  save(original)
  env.LINT_BASE_REF = git('rev-parse', 'HEAD')
  save('\n' + original)
  const clean = lint()
  assert.equal(clean.status, 0, clean.stdout + clean.stderr)
  save(original.replace('old', 'replacement'))
  // The last commit alone is clean. Only the full PR diff exposes the replacement.
  git('commit', '--allow-empty', '-qm', 'unrelated follow-up')
  const replaced = lint()
  assert.equal(replaced.status, 1, replaced.stdout + replaced.stderr)
  assert.match(replaced.stderr, /sample.js：新增超限函数/)
  save(original + '\n/* eslint-disable complexity */\n' + original.replace('old', 'hidden'))
  const disabled = lint()
  assert.equal(disabled.status, 1, disabled.stdout + disabled.stderr)
  assert.match(disabled.stderr, /不能用 eslint-disable 跳过 complexity/)
  save('/* eslint complexity: off */\n' + original.replace('old', 'hidden'))
  const configuredOff = lint()
  assert.equal(configuredOff.status, 1, configuredOff.stdout + configuredOff.stderr)
  assert.match(configuredOff.stderr, /不能用整段 ESLint 指令跳过 complexity/)
})

test('lint:ci blocks file-wide disables of migrated ESLint gates and honors precise line exceptions', () => {
  const { write, commit, git, env, lint } = prepareLintCiCheckout()
  write('eslint.config.mjs', "import { w2FoldedGuardBlocks } from './scripts/eslint-rules/w2-folded-guards.mjs'\nexport default w2FoldedGuardBlocks")
  const save = (source) => commit('scripts/probe.mjs', source)
  save('export const ready = true\n')
  env.LINT_BASE_REF = git('rev-parse', 'HEAD')
  const rule = 'w2-main-guard/portable'
  const violation = 'if (import.meta.url === `file://${process.argv[1]}`) console.log(1)\n'
  for (const directive of [`/* eslint-disable ${rule} */`, '/* eslint-disable */', `/* eslint ${rule}: off */`]) {
    save(directive + '\n' + violation)
    const hidden = lint()
    assert.equal(hidden.status, 1, `${directive}\n${hidden.stdout}${hidden.stderr}`)
    assert.ok(hidden.stderr.includes(rule), hidden.stderr)
  }
  save(`// eslint-disable-next-line ${rule} -- negative test fixture\n` + violation)
  const local = lint()
  assert.equal(local.status, 0, local.stdout + local.stderr)
})

test('pr-veto.yml 在不通过与重新通过时均确定性重判，取消运行中检查必等到完成且不吞重跑失败', () => {
  const vetoWorkflow = load(fs.readFileSync(path.join(repoRoot, '.github/workflows/pr-veto.yml'), 'utf8'))
  const stepRun = vetoWorkflow.jobs.veto.steps[0].run
  const scriptMatch = stepRun.match(/node -e '([\s\S]+)'\s*$/)
  assert.ok(scriptMatch, 'pr-veto.yml 应包含内联 node 脚本')
  const inlineScript = scriptMatch[1]

  const runScenario = ({ commentBody, initialStatus = 'in_progress', pollsUntilCompleted = 2, failRerun = false, autoMerge = true, linkedPR = 2466, total = 2 }) => {
    const tmp = makeTempDir('pr-veto-')
    const binDir = path.join(tmp, 'bin')
    fs.mkdirSync(binDir)
    const stateFile = path.join(tmp, 'state.json')
    fs.writeFileSync(stateFile, JSON.stringify({ polls: 0, calls: [] }))
    const fakeGhPath = path.join(binDir, 'gh.cjs')
    fs.writeFileSync(
      fakeGhPath,
      `const fs = require('node:fs');
const state = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
const args = process.argv.slice(2);
state.calls.push(args);
const save = () => fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(state));
if (args[0] === 'pr' && args[1] === 'view') {
  save();
  console.log(JSON.stringify({ state: 'OPEN', headRefOid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', autoMergeRequest: ${autoMerge ? '{ enabledAt: "2026-12-28T00:00:00Z" }' : 'null'} }));
  process.exit(0);
}
if (args[0] === 'pr' && args[1] === 'merge') {
  save();
  process.exit(0);
}
if (args[0] === 'api' && args[1].includes('/workflows/pr-body.yml/runs')) {
  save();
  const current = { id: 9001, run_number: 12, head_sha: "a".repeat(40), status: ${JSON.stringify(initialStatus)},
    pull_requests: ${JSON.stringify(linkedPR == null ? [] : [{ number: linkedPR }])} };
  const older = { ...current, id: 8999, run_number: 11, run_attempt: 2, status: "completed", pull_requests: [{ number: 2466 }] };
  console.log(JSON.stringify({ total_count: ${total}, workflow_runs: [older, current] }));
  process.exit(0);
}
if (args[0] === 'run' && args[1] === 'cancel') {
  save();
  process.exit(0);
}
if (args[0] === 'api' && args[1].endsWith('/actions/runs/9001')) {
  state.polls += 1;
  save();
  const done = state.polls >= ${pollsUntilCompleted};
  console.log(JSON.stringify({ id: 9001, status: done ? 'completed' : 'in_progress' }));
  process.exit(0);
}
if (args[0] === 'run' && args[1] === 'rerun') {
  save();
  if (${failRerun ? 'true' : 'false'}) {
    console.error('HTTP 403: rerun failed');
    process.exit(1);
  }
  process.exit(0);
}
save();
console.error('unexpected gh args: ' + args.join(' '));
process.exit(2);
`,
      { mode: 0o755 },
    )
    // Windows 不能直接执行 Unix shebang。用 node:test 把 gh 送进同一份命令替身，保留进程退出码和 stderr。
    const useTestGh = `
      const child = require('node:child_process')
      const run = child.execFileSync
      require('node:test').mock.method(child, 'execFileSync', (file, args, options) => {
        if (file !== 'gh') throw Error('unexpected command: ' + file)
        return run(process.execPath, [${JSON.stringify(fakeGhPath)}, ...args], options)
      })
    `
    const res = spawnSync(process.execPath, ['-e', useTestGh + inlineScript], {
      cwd: tmp,
      encoding: 'utf8',
      env: {
        PATH: binDir,  // 仅允许上面的 gh 替身，绝不回退到宿主 gh。
        GH_REPO: 'aqm857886159/Nomi',
        PR_NUMBER: '2466',
        COMMENT_BODY: commentBody,
        PR_VETO_POLL_MAX: '4',
        PR_VETO_POLL_MS: '0',
        PR_VETO_RERUN_RETRIES: '2',
      },
    })
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    return { status: res.status, stdout: res.stdout, stderr: res.stderr, calls: state.calls }
  }

  // 1) 不通过：先摘自动合并，取消运行中 PR Body 并轮询等到 completed 后再 rerun
  const veto = runScenario({ commentBody: '不通过 aaaaaaa，实测有问题', initialStatus: 'in_progress', pollsUntilCompleted: 2 })
  assert.equal(veto.status, 0, veto.stdout + veto.stderr)
  assert.ok(veto.calls.some((c) => c[0] === 'pr' && c[1] === 'merge' && c.includes('--disable-auto')))
  const cancelIdx = veto.calls.findIndex((c) => c[0] === 'run' && c[1] === 'cancel')
  const rerunIdx = veto.calls.findIndex((c) => c[0] === 'run' && c[1] === 'rerun')
  assert.ok(cancelIdx >= 0 && rerunIdx > cancelIdx, '必须先取消、等完成后再重跑')
  assert.equal(veto.calls[cancelIdx][2], '9001')
  assert.equal(veto.calls[rerunIdx][2], '9001')

  // 2) 重新通过：不摘自动合并，但确定性重跑 PR Body 解除红灯
  const repass = runScenario({ commentBody: '通过 aaaaaaa，复核完成', initialStatus: 'completed' })
  assert.equal(repass.status, 0, repass.stdout + repass.stderr)
  assert.ok(!repass.calls.some((c) => c.includes('--disable-auto')), '正常通过不摘自动合并')
  assert.deepEqual(repass.calls.filter(([tool]) => tool === 'run').map((args) => args.slice(1, 3)), [['rerun', '9001']])

  // 列表残缺、最新检查无法归属或同头属于另一份 PR，都不能回退到旧检查。
  for (const shape of [{ total: 3 }, { linkedPR: null }, { linkedPR: 2467 }]) {
    const blocked = runScenario({ commentBody: '不通过 aaaaaaa', ...shape })
    assert.equal(blocked.status, 1, blocked.stdout + blocked.stderr)
    assert.ok(blocked.calls.some((args) => args.includes('--disable-auto')))
    assert.ok(!blocked.calls.some(([cmd]) => cmd === 'run'))
  }

  // 3) 取消后重跑失败：绝不吞错当成功
  const rerunFailed = runScenario({ commentBody: '不通过 aaaaaaa', initialStatus: 'in_progress', pollsUntilCompleted: 1, failRerun: true })
  assert.equal(rerunFailed.status, 1, 'rerun 失败必须非零退出')

  // 4) 取消后迟迟未到 completed：轮询超时 fail-closed，不强跑也不当成功
  const cancelStuck = runScenario({ commentBody: '不通过 aaaaaaa', initialStatus: 'in_progress', pollsUntilCompleted: 99 })
  assert.equal(cancelStuck.status, 1, '取消未完成超时必须 fail-closed')
  assert.ok(!cancelStuck.calls.some((c) => c[0] === 'run' && c[1] === 'rerun'))
})

test('Mergify 并车草稿跑整套验证、一项不跳过；伪造分支名或跨仓草稿仍被草稿闸拦住', () => {
  const evalExpr = (raw, ctx) => {
    const body = String(raw).trim().replace(/^\$\{\{\s*([\s\S]+?)\s*\}\}$/, '$1')
    return vm.runInNewContext(body, {
      ...ctx,
      startsWith: (s, prefix) => String(s ?? '').startsWith(String(prefix ?? '')),
      always: () => true,
      cancelled: () => false,
    }, { timeout: 1000 })
  }
  const simulate = ({ author, headRef, headRepo, draft = true, repository = 'aqm857886159/Nomi' }) => {
    const github = {
      event_name: 'pull_request',
      repository,
      event: { pull_request: { draft, user: { login: author }, head: { ref: headRef, repo: { full_name: headRepo } } } },
    }
    const mergifyQueueExpr = workflow.jobs.scope.outputs.mergify_queue
    const mergifyQueue = mergifyQueueExpr ? String(evalExpr(mergifyQueueExpr, { github })) : ''
    const needs = {
      scope: {
        outputs: {
          large: 'false',
          mergify_queue: mergifyQueue,
          core_smoke: 'true',
          desktop: 'true',
          journeys: 'true',
          canvas: 'full',
          performance: 'true',
          package: 'true',
          popup: 'true',
          orphan: 'true',
        },
      },
    }
    const ctx = { github, needs }
    const jobRuns = (id) => Boolean(evalExpr(workflow.jobs[id].if, ctx))
    const stepRuns = (nameOrId) => {
      const step = workflow.jobs.quality.steps.find((s) => s.id === nameOrId || s.name === nameOrId)
      return Boolean(evalExpr(step.if, ctx))
    }
    return {
      mergifyQueue,
      site: jobRuns('site'),
      contracts: jobRuns('contracts'),
      unit: jobRuns('unit'),
      desktop: jobRuns('desktop-linux'),
      canvasAcceptance: jobRuns('canvas-acceptance'),
      canvasPerf: jobRuns('canvas-performance'),
      coreSmoke: jobRuns('core-smoke'),
      macPackage: jobRuns('mac-package'),
      orphan: jobRuns('design-lab-orphan'),
      audit: jobRuns('dependency-audit'),
      draftGate: stepRuns('draft-gate'),
      ciHygiene: stepRuns('ci-hygiene'),
      requireAll: stepRuns('Require every validation surface'),
    }
  }

  // 1) 真实 Mergify 并车草稿：mergify[bot] + 本仓 + mergify/merge-queue/ 前缀 → 整套验证全跑，不走 draft-gate
  const trusted = simulate({ author: 'mergify[bot]', headRef: 'mergify/merge-queue/main/batch-1', headRepo: 'aqm857886159/Nomi' })
  for (const key of ['contracts', 'unit', 'site', 'desktop', 'canvasAcceptance', 'canvasPerf', 'coreSmoke', 'macPackage', 'orphan', 'audit', 'ciHygiene', 'requireAll']) {
    assert.equal(trusted[key], true, `Mergify 并车草稿绝不能跳过 ${key}`)
  }
  assert.equal(trusted.mergifyQueue, 'true', 'scope 必须识别可信 Mergify 并车草稿')
  assert.equal(trusted.draftGate, false, 'Mergify 并车草稿不能被 draft-gate 直接拒掉')

  // 2) 反例：只伪造分支名（非 mergify[bot]）、跨仓 fork、或非队列前缀 → 仍当普通草稿跳过并由 draft-gate 拦住
  for (const [label, spoof] of [
    ['人类伪造分支名', { author: 'aqm857886159', headRef: 'mergify/merge-queue/main/fake', headRepo: 'aqm857886159/Nomi' }],
    ['fork 跨仓伪造', { author: 'mergify[bot]', headRef: 'mergify/merge-queue/main/fake', headRepo: 'evil/Nomi' }],
    ['非队列前缀', { author: 'mergify[bot]', headRef: 'mergify/bp/main/pr-1', headRepo: 'aqm857886159/Nomi' }],
  ]) {
    const res = simulate(spoof)
    assert.equal(res.contracts, false, `${label} 不得绕过草稿跳过`)
    assert.equal(res.unit, false, `${label} 不得绕过草稿跳过`)
    assert.equal(res.draftGate, true, `${label} 必须仍被 draft-gate 拦住`)
  }
})
