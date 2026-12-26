import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { classifyWorktree, detectWorktreeActive, gcWorktrees, parseWorktreePorcelain } from './worktree-gc.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))

const runGit = (cwd, args) => execFileSync('git', args, {
  cwd,
  encoding: 'utf8',
  env: {
    ...process.env,
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@t',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@t',
  },
}).trim()

test('worktree-gc.mjs 跨平台：不含 POSIX 专属 lsof 或 find 调用', () => {
  const source = fs.readFileSync(path.join(here, 'worktree-gc.mjs'), 'utf8')
  assert.doesNotMatch(source, /\b['"`]lsof['"`]\b/)
  assert.doesNotMatch(source, /\b['"`]find['"`]\b/)
})

test('parseWorktreePorcelain 解析常规、detached、locked 与 prunable 记录', () => {
  const sample = [
    'worktree /repo/main',
    'HEAD 1111111111111111111111111111111111111111',
    'branch refs/heads/main',
    '',
    'worktree /repo/wt-a',
    'HEAD 2222222222222222222222222222222222222222',
    'branch refs/heads/feat/a',
    'locked reason',
    '',
    'worktree /repo/wt-b',
    'HEAD 3333333333333333333333333333333333333333',
    'detached',
    'prunable gitdir file points to non-existent location',
  ].join('\n')
  const parsed = parseWorktreePorcelain(sample)
  assert.equal(parsed.length, 3)
  assert.equal(parsed[0].branch, 'refs/heads/main')
  assert.equal(parsed[1].locked, true)
  assert.equal(parsed[2].detached, true)
  assert.equal(parsed[2].prunable, true)
})

test('classifyWorktree 保护主树、main、coord-main、cwd、锁住、活跃、脏树、未合并与 detached；放行已合并干净树', () => {
  const base = {
    mainRoot: '/tmp/repo',
    cwd: '/tmp/other',
    exists: true,
    clean: true,
    merged: true,
    active: false,
  }
  const wt = (overrides = {}) => ({ path: '/tmp/wt/feat-done', branch: 'refs/heads/feat/done', head: 'a'.repeat(40), detached: false, locked: false, prunable: false, bare: false, ...overrides })

  assert.deepEqual(classifyWorktree(wt(), base), { kind: 'remove', reason: 'merged-clean', branch: 'feat/done' })
  assert.equal(classifyWorktree(wt({ path: '/tmp/repo' }), base).reason, 'primary-worktree')
  assert.equal(classifyWorktree(wt({ path: '/tmp/wt/coord-main' }), base).reason, 'protected-name')
  assert.equal(classifyWorktree(wt({ branch: 'refs/heads/main' }), base).reason, 'protected-branch')
  assert.equal(classifyWorktree(wt({ path: '/tmp/wt/current' }), { ...base, cwd: '/tmp/wt/current/sub' }).reason, 'current-cwd')
  assert.equal(classifyWorktree(wt({ locked: true }), base).reason, 'git-locked')
  assert.equal(classifyWorktree(wt(), { ...base, active: true }).reason, 'active-or-recent')
  assert.equal(classifyWorktree(wt(), { ...base, clean: false }).reason, 'dirty-or-unreadable')
  assert.equal(classifyWorktree(wt({ detached: true, branch: null }), base).reason, 'detached-head')
  assert.equal(classifyWorktree(wt(), { ...base, merged: false }).reason, 'unmerged-branch')
  assert.equal(classifyWorktree(wt(), { ...base, exists: false }).kind, 'prune-stale')
})

test('端到端：默认 --dry-run 不删；--apply 仅回收已合并干净 worktree 及分支，保护 coord-main / 脏树 / 未合并 / index.lock 活跃树', (t) => {
  const root = makeTempDir('worktree-gc-')
  t.after(() => cleanupTestTemp(root))

  const mainDir = path.join(root, 'repo')
  const wtMerged = path.join(root, 'wt-merged-clean')
  const wtCoord = path.join(root, 'coord-main')
  const wtDirty = path.join(root, 'wt-merged-dirty')
  const wtUnmerged = path.join(root, 'wt-unmerged')
  const wtActive = path.join(root, 'wt-merged-active')

  fs.mkdirSync(mainDir, { recursive: true })
  runGit(mainDir, ['init', '-q', '-b', 'main'])
  fs.writeFileSync(path.join(mainDir, 'README.md'), 'init\n')
  runGit(mainDir, ['add', '-A'])
  runGit(mainDir, ['commit', '-q', '-m', 'init'])

  // 1) 已合并干净分支 worktree
  runGit(mainDir, ['worktree', 'add', '-q', '-b', 'feat/merged-clean', wtMerged])
  fs.writeFileSync(path.join(wtMerged, 'merged.txt'), 'ok\n')
  runGit(wtMerged, ['add', '-A'])
  runGit(wtMerged, ['commit', '-q', '-m', 'merged work'])
  runGit(mainDir, ['merge', '-q', '--no-ff', 'feat/merged-clean', '-m', 'merge feat/merged-clean'])

  // 2) coord-main（虽已合并干净，但按名字保护）
  runGit(mainDir, ['worktree', 'add', '-q', '-b', 'feat/coord-work', wtCoord])

  // 3) 已合并但有未提交改动的脏 worktree
  runGit(mainDir, ['worktree', 'add', '-q', '-b', 'feat/merged-dirty', wtDirty])
  fs.writeFileSync(path.join(wtDirty, 'dirty.txt'), 'uncommitted\n')

  // 4) 未合并分支 worktree
  runGit(mainDir, ['worktree', 'add', '-q', '-b', 'feat/unmerged', wtUnmerged])
  fs.writeFileSync(path.join(wtUnmerged, 'wip.txt'), 'wip\n')
  runGit(wtUnmerged, ['add', '-A'])
  runGit(wtUnmerged, ['commit', '-q', '-m', 'wip'])

  // 5) 已合并干净但有 index.lock（活跃进程保护）
  runGit(mainDir, ['worktree', 'add', '-q', '-b', 'feat/merged-active', wtActive])
  const activeGitDir = runGit(wtActive, ['rev-parse', '--path-format=absolute', '--git-dir'])
  fs.writeFileSync(path.join(activeGitDir, 'index.lock'), 'locked\n')
  assert.equal(detectWorktreeActive(wtActive, { graceMs: 0 }), true)

  // Dry-run（默认）：识别出唯一可回收项 wtMerged，不删任何文件
  const dry = gcWorktrees({ repoRoot: mainDir, apply: false, baseRef: 'main', graceMs: 0, cwd: root })
  assert.equal(dry.mode, 'dry-run')
  assert.deepEqual(dry.removed, [])
  const candidates = dry.plan.filter((item) => item.decision.kind === 'remove')
  assert.equal(candidates.length, 1, JSON.stringify(dry.plan, null, 2))
  assert.equal(candidates[0].branch, 'feat/merged-clean')
  assert.ok(fs.existsSync(wtMerged), 'dry-run 绝不删除工作树')

  // CLI --dry-run 默认行为核验
  const cliDry = spawnSync(process.execPath, [path.join(here, 'worktree-gc.mjs'), '--repo', mainDir, '--base', 'main', '--grace-minutes', '0'], {
    cwd: root,
    encoding: 'utf8',
  })
  assert.equal(cliDry.status, 0, cliDry.stdout + cliDry.stderr)
  assert.match(cliDry.stdout, /worktree-gc \(dry-run/)
  assert.match(cliDry.stdout, /would-remove/)

  // --apply：仅回收 wtMerged + 删除 feat/merged-clean 分支，其余四棵全部保留
  const applied = gcWorktrees({ repoRoot: mainDir, apply: true, baseRef: 'main', graceMs: 0, cwd: root })
  assert.equal(applied.errors.length, 0, JSON.stringify(applied.errors))
  assert.equal(applied.removed.length, 1)
  assert.deepEqual(applied.deletedBranches, ['feat/merged-clean'])
  assert.equal(fs.existsSync(wtMerged), false, '已合并干净 worktree 应被移除')
  assert.equal(fs.existsSync(wtCoord), true, 'coord-main 必须保留')
  assert.equal(fs.existsSync(wtDirty), true, '脏 worktree 必须保留')
  assert.equal(fs.existsSync(wtUnmerged), true, '未合并 worktree 必须保留')
  assert.equal(fs.existsSync(wtActive), true, '含 index.lock 的活跃 worktree 必须保留')

  // 清理测试创建的 lock 文件以便 t.after 干净删除
  fs.unlinkSync(path.join(activeGitDir, 'index.lock'))
})
