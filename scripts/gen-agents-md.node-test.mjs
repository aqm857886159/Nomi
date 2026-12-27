// AGENTS.md 的生成：真 git 仓库、真提交、真钩子，不 mock。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from './_test-temp.mjs'
import { generate } from './gen-agents-md.mjs'
import installer from './install-git-hooks.cjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STEP = ['scripts/gen-agents-md.mjs']

/** 临时仓：只装生成这一步，钩子壳和分发入口都用真的。 */
function makeRepo() {
  const root = makeTempDir('nomi-agents-md-')
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
  git('init', '-q')
  git('config', 'user.name', 'test')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'core.hooksPath', path.join(root, '.git/hooks'))
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), text)
  }
  for (const rel of ['scripts/git-hook.mjs', 'scripts/lib/gitPaths.mjs', ...STEP]) put(rel, fs.readFileSync(path.join(repoRoot, rel), 'utf8'))
  put('scripts/git-hooks.json', JSON.stringify({ 'pre-commit': [STEP] }))
  put('.git/hooks/pre-commit', installer.renderHookContent({ name: 'pre-commit' }))
  fs.chmodSync(path.join(root, '.git/hooks/pre-commit'), 0o755)
  const commit = (...args) => {
    const result = spawnSync('git', ['commit', '-q', '-m', 'x', ...args], { cwd: root, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return result.stderr
  }
  const mirror = () => git('show', 'HEAD:AGENTS.md')
  put('CLAUDE.md', '第一条\n')
  git('add', '-A')
  commit()
  assert.equal(mirror(), generate('第一条\n'), '第一次提交就带上生成的那份')
  return { root, git, put, commit, mirror }
}

test('本仓的提交钩子里有生成这一步，而且排在敏感数据扫描前面', () => {
  const steps = JSON.parse(fs.readFileSync(path.join(repoRoot, 'scripts/git-hooks.json'), 'utf8'))['pre-commit']
  assert.deepEqual(steps[0], STEP)
})

test('只提交 CLAUDE.md：同一个提交里的 AGENTS.md 照它重写，工作区也干净', () => {
  const { git, put, commit, mirror } = makeRepo()
  put('CLAUDE.md', '第一条\n第二条\n')
  git('add', 'CLAUDE.md')
  assert.doesNotMatch(commit(), /没有留下/, '旧话被换掉是正常更新，不用念')
  assert.equal(mirror(), generate('第一条\n第二条\n'))
  assert.equal(git('status', '--porcelain'), '')
})

test('照要提交的那份写：工作区里还没 git add 的字不会混进去', () => {
  const { git, put, commit, mirror } = makeRepo()
  put('CLAUDE.md', '要提交的\n')
  git('add', 'CLAUDE.md')
  put('CLAUDE.md', '要提交的\n还没想好\n')
  commit()
  assert.equal(mirror(), generate('要提交的\n'))
})

test('有人在 AGENTS.md 里手写规矩：重写，并把没留下的那行念出来', () => {
  const { git, put, commit, mirror } = makeRepo()
  put('AGENTS.md', `${mirror()}手写的一条\n`)
  git('add', 'AGENTS.md')
  const said = commit('--allow-empty')
  assert.match(said, /这 1 行手写的字没有留下[\s\S]*手写的一条/)
  assert.equal(mirror(), generate('第一条\n'))
})

test('和规矩无关的提交不碰 AGENTS.md', () => {
  const { root, git, put, commit } = makeRepo()
  put('AGENTS.md', '还没提交的草稿\n')
  put('a.txt', 'a')
  git('add', 'a.txt')
  commit()
  assert.equal(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'), '还没提交的草稿\n')
})

test('.claude/ 替换仅作用于 hooks/ 与 skills/，不破坏共享日志路径', () => {
  const src = 'hook: .claude/hooks/self-check.sh, skill: .claude/skills/foo, logs: .claude/violations.log and .claude/push-bypass.log\n'
  const out = generate(src)
  assert.ok(out.includes('.Codex/hooks/self-check.sh'), out)
  assert.ok(out.includes('.Codex/skills/foo'), out)
  assert.ok(out.includes('.claude/violations.log'), out)
  assert.ok(out.includes('.claude/push-bypass.log'), out)
})
