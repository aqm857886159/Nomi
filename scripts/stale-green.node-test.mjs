// 绿灯还算不算数：Nomi#2677（给样张上锁）、Nomi#2639（先进主线的顶栏改动）、Nomi#2656（绿的时候锁还没进主线）那三份的形状。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { makeTempDir } from './_test-temp.mjs'
import { changesBetween, judgeGreen } from './stale-green.mjs'

const LAB = 'src/devlab/designLab/topbar'

/** 一条有历史的主线；on(名字, 文件) 从主线此刻的样子提交一份改动，返回提交号。 */
function repo() {
  const cwd = makeTempDir('stale-green-')
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=fixture@example.com', ...args], { cwd, encoding: 'utf8' }).trim()
  const commit = (files) => {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
      fs.writeFileSync(path.join(cwd, file), text)
    }
    git('add', '-A')
    git('commit', '-qm', 'fixture')
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q', '-b', 'main')
  git('remote', 'add', 'origin', cwd)
  const start = commit({ 'package.json': '{"scripts":{"check:old":"x"}}', 'eslint.config.mjs': "export default []\n", 'src/topbar.tsx': '1', [`${LAB}/index.ts`]: '1' })
  const on = (name, files) => {
    git('checkout', '-q', '-B', name, 'main')
    const head = commit(files)
    git('checkout', '-q', 'main')
    return head
  }
  const land = (head) => { git('merge', '-q', '--no-ff', '-m', 'land', head); return git('rev-parse', 'HEAD') }
  // 检查日志说这一轮合在 base 上
  const judge = (head, base, conclusion = 'success') => judgeGreen({ head, cwd, read: ([, url, ...flags]) => {
    if (url.includes('/runs?')) return JSON.stringify({ workflow_runs: [{ id: 7, conclusion, created_at: '2026-12-30T17:38:06Z' }] })
    if (url.endsWith('/logs')) {
      assert.deepEqual(flags, ['--allow-escape-sequences'])
      return `\x1b[36mNOMI_HEAD_SHA: ${'a'.repeat(40)}\x1b[0m\n`
    }
    assert.deepEqual(flags, [])
    if (url.includes('/jobs')) return JSON.stringify({ jobs: [{ id: 9, name: 'Validation Scope', status: 'completed' }] })
    return JSON.stringify({ parents: [{ sha: base }] })
  } })
  return { cwd, start, on, land, judge }
}

test('自己上了锁、绿的时候主线还没有后来那份 → 不算数；绿灯就是对着此刻主线的 → 算数', () => {
  const { start, on, land, judge } = repo()
  const lock = on('lock', { [`${LAB}/__snapshots__/bar.snap`]: 'old bar' })
  const topbar = on('topbar', { 'src/topbar.tsx': '2' })
  assert.equal(judge(lock, start).stale, '')
  const now = land(topbar)
  assert.match(judge(lock, start).stale, /它给全仓上了新锁（第一次锁样子的快照）/)
  assert.equal(judge(lock, now).stale, '')
})

test('绿过以后主线才上的锁：改代码的不算数，还在跑的那一轮也看得出来；只改文档的算数', () => {
  const { start, on, land, judge } = repo()
  const code = on('code', { 'src/topbar.tsx': '3' })
  const docs = on('docs', { 'docs/a.md': 'a' })
  land(on('lock', { 'eslint.config.mjs': "export default [{ rules: {\n  'x/y': 'error',\n} }]\n", 'package.json': '{"scripts":{"check:old":"x","check:new":"y"}}' }))
  assert.match(judge(code, start).stale, /主线给全仓上了新锁（新检查 check:new、新的 eslint 判据）/)
  assert.match(judge(code, start, null).stale, /主线给全仓上了新锁/)
  assert.equal(judge(docs, start).stale, '')
})

test('不是新锁：改旧检查、存量清单，新做的一块带着自己的快照来', () => {
  const { cwd, start, on } = repo()
  const head = on('normal', { 'scripts/check-old.mjs': '1', 'scripts/old-baseline.json': '{}', 'src/devlab/designLab/fresh/index.ts': '1', 'src/devlab/designLab/fresh/__snapshots__/a.snap': '1' })
  assert.deepEqual(changesBetween(cwd, start, head).locks, [])
})
