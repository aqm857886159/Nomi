import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { makeTempDir } from './_test-temp.mjs'

const gate = fileURLToPath(new URL('./check-no-evidence-binaries.mjs', import.meta.url))
const hook = fileURLToPath(new URL('./git-hook.mjs', import.meta.url))
const board = 'docs/design/boards/2026-12-12-model-page-v2/implemented/happywan-zh-1440.png'
const purged = [
  'docs/evidence/2026-09-10-thinking-rows/after-running-light.png',
  'docs/evidence/2026-09-12-canvas-perf-s3-s6/i150-select-all-drag-after.png',
  'docs/evidence/pr619-finish/task/01-empty.png',
]

function repo() {
  const cwd = makeTempDir('nomi-evidence-')
  const env = { ...process.env, GITHUB_BASE_REF: '', EVIDENCE_BASE_REF: '' }
  for (const name of Object.keys(env)) if (name.startsWith('GIT_')) delete env[name]
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
  const write = (name, content) => {
    const file = path.join(cwd, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  const run = (args, vars = {}) => spawnSync(process.execPath, args, { cwd, env: { ...env, ...vars }, encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'test@example.org')
  git('config', 'user.name', 'Test')
  git('config', 'commit.gpgsign', 'false')
  write('docs/evidence/legacy.png', 'old\0')
  write('outside', 'binary\0data')
  git('add', '-A')
  git('commit', '-qm', 'baseline')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  return {
    git, write,
    staged: () => run([gate]),
    preCommit: () => run([hook, 'pre-commit']),
    diff: (vars) => run([gate, '--diff'], vars),
  }
}

function blocked(result, files) {
  assert.equal(result.status, 1, result.stderr || result.stdout)
  for (const file of files) assert.ok(result.stderr.includes(file), `未拦截 ${file}: ${result.stderr}`)
}

test('#1888 cee03ad5f 三条旧路径在真实 pre-commit 和 Contracts 都被拦截', () => {
  const r = repo()
  for (const file of purged) r.write(file, 'extension alone')
  r.git('add', '-A')
  blocked(r.preCommit(), purged)
  r.git('commit', '-qm', 'bypassed local hook')
  blocked(r.diff(), purged)
})

test('已批准的实现快照、文本和 JSON 放行，既有二进制修改和删除不追溯', () => {
  const r = repo()
  r.write(board, 'png\0')
  r.write('docs/evidence/legacy.png', 'changed\0')
  r.write('docs/evidence/报告.md', '# 实测\n')
  r.write('docs/evidence/receipt.json', '{"ok":true}')
  r.write('docs/evidence/run.txt', 'plain text\r\n')
  r.write('docs/evidence/plain', '无后缀')
  r.write('docs/evidence-backup/x.png', 'png\0')
  r.git('add', '-A')
  r.write('docs/evidence/plain', 'unstaged\0')
  assert.equal(r.preCommit().status, 0)
  r.git('commit', '-qm', 'allowed')
  assert.equal(r.diff().status, 0)
  r.git('rm', '-q', 'docs/evidence/legacy.png')
  assert.equal(r.staged().status, 0)
  r.git('commit', '-qm', 'remove legacy')
  assert.equal(r.diff().status, 0)
})

test('扩展名不分大小写，改名和复制按目标路径检查，伪装文本读取 index / HEAD 而非工作区', () => {
  const r = repo()
  const files = 'png jpg jpeg webp gif mp4 webm mov zip gz pdf avif bmp ico tiff'.split(' ').map((ext) => `docs/evidence/a.${ext.toUpperCase()}`)
  for (const file of files) r.write(file, '')
  const moved = 'docs/evidence/嵌套/改名 后.md'
  const copy = 'docs/evidence/copied.json'
  const invalid = 'docs/evidence/invalid'
  r.git('config', 'diff.renames', 'copies')
  r.write(copy, 'old\0')
  r.write(invalid, Buffer.from([0xff, 0xfe]))
  r.write('docs/evidence/control', Buffer.from([1, 2, 3]))
  r.write('docs/evidence/嵌套/late.txt', 'a'.repeat(16384) + '\0')
  r.git('mv', 'outside', moved)
  r.git('add', '-A')
  const all = [...files, moved, copy, invalid, 'docs/evidence/control', 'docs/evidence/嵌套/late.txt']
  for (const file of all) r.write(file, 'unstaged text')
  blocked(r.staged(), all)
  r.git('commit', '-qm', 'binary additions')
  r.git('add', '-A')
  blocked(r.diff(), all)
})

test('基线分支后来删除的存量图不算 PR 新增，基线分支后来新增的同名图也不能掩盖 PR 新增', () => {
  const r = repo()
  r.git('branch', 'pr')
  r.git('rm', '-q', 'docs/evidence/legacy.png')
  r.write(purged[1], 'main')
  r.git('add', '-A')
  r.git('commit', '-qm', 'advance main')
  r.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  r.git('checkout', '-q', 'pr')
  assert.equal(r.diff().status, 0)
  r.write(purged[1], 'pr')
  r.git('add', '-A')
  r.git('commit', '-qm', 'same path on pr')
  blocked(r.diff(), [purged[1]])
})

test('使用 PR 目标分支或事件基线，缺失的基线必须报错', () => {
  const r = repo()
  const base = r.git('rev-parse', 'HEAD')
  r.write(purged[0], 'existing on release only')
  r.git('add', '-A')
  r.git('commit', '-qm', 'release')
  r.git('update-ref', 'refs/remotes/origin/release', 'HEAD')
  assert.equal(r.diff({ GITHUB_BASE_REF: 'release' }).status, 0)
  blocked(r.diff({ GITHUB_BASE_REF: 'release', EVIDENCE_BASE_REF: base }), [purged[0]])
  assert.notEqual(r.diff({ GITHUB_BASE_REF: 'missing' }).status, 0)
})

test('合并进行中放行原样继承自 MERGE_HEAD 的存量图，仍拦截合并时新增或改写的二进制', () => {
  const r = repo()
  r.git('branch', 'pr')
  r.write(purged[0], 'main binary\0')
  r.write(purged[1], 'main binary 2\0')
  r.git('add', '-A')
  r.git('commit', '-qm', 'main adds evidence')
  r.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  r.git('checkout', '-q', 'pr')
  r.write('feature.txt', 'hello\n')
  r.git('add', '-A')
  r.git('commit', '-qm', 'pr work')
  r.git('merge', '--no-commit', '--no-ff', 'origin/main')
  assert.equal(r.preCommit().status, 0)
  r.write(purged[1], 'modified during merge\0')
  r.write(purged[2], 'brand new during merge\0')
  r.git('add', '-A')
  blocked(r.preCommit(), [purged[1], purged[2]])
  const status = r.staged()
  assert.ok(!status.stderr.includes(purged[0]), `不应拦继承自 MERGE_HEAD 的 ${purged[0]}: ${status.stderr}`)
})

test('新加或改成超过 25 MB 的文件，提交前和推送前都拦，不分目录；刚好 25 MB 放行', () => {
  const r = repo()
  const limit = 25 * 1024 * 1024
  r.write('site/just-fits.mp4', Buffer.alloc(limit))
  r.git('add', '-A')
  assert.equal(r.staged().status, 0)
  r.git('commit', '-qm', 'fits')
  assert.equal(r.diff().status, 0)
  r.write('site/太 大.mp4', Buffer.alloc(limit + 1))
  r.write('outside', Buffer.alloc(limit + 1))
  r.git('add', '-A')
  blocked(r.staged(), ['site/太 大.mp4', 'outside'])
  r.git('commit', '-qm', 'too big')
  blocked(r.diff(), ['site/太 大.mp4', 'outside'])
  assert.ok(!r.diff().stderr.includes('just-fits'))
})

test('官网目录 marketing/ 新增或改成超过 3 MB 的文件就红并指明放到 R2，刚好 3 MB 放行', () => {
  const r = repo()
  const limit = 3 * 1024 * 1024
  r.write('marketing/assets/video/ok.webp', Buffer.alloc(limit))
  r.git('add', '-A')
  assert.equal(r.staged().status, 0)
  r.git('commit', '-qm', 'marketing fits')
  assert.equal(r.diff().status, 0)
  r.write('marketing/assets/video/too-big.mp4', Buffer.alloc(limit + 1))
  r.git('add', '-A')
  const staged = r.staged()
  blocked(staged, ['marketing/assets/video/too-big.mp4'])
  assert.ok(staged.stderr.includes('nomi-site-clips') && staged.stderr.includes('/clips/') && staged.stderr.includes('site-films.json'), staged.stderr)
  r.git('commit', '-qm', 'marketing too big')
  const diff = r.diff()
  blocked(diff, ['marketing/assets/video/too-big.mp4'])
  assert.ok(diff.stderr.includes('nomi-site-clips') && diff.stderr.includes('upload-films'), diff.stderr)
})
