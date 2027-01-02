// 绿灯还算不算数：Nomi#2677（给样张上锁）、Nomi#2639（先进主线的顶栏改动）、Nomi#2656（绿的时候锁还没进主线）那三份的形状。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { makeTempDir } from './_test-temp.mjs'
import { changesBetween, judgeGreen, trialMerge } from './stale-green.mjs'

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

/** 假的类型检查：src/need.txt 里每个词是必填项，src/use-*.txt 每一行都得带齐。 */
const FAKE_TYPECHECK = `import fs from 'node:fs'
const need = fs.readFileSync('src/need.txt', 'utf8').split(/\\s+/).filter(Boolean)
for (const name of fs.readdirSync('src').filter((file) => file.startsWith('use-'))) {
  for (const line of fs.readFileSync('src/' + name, 'utf8').split('\\n').filter(Boolean)) {
    for (const word of need) if (!line.includes(word)) { console.log('src/' + name + '(1,1): error TS2741: missing ' + word); process.exitCode = 1 }
  }
}
`

/** 试合用的假仓：装好的依赖和锁文件一致，所以只借用、不安装。 */
function typedRepo() {
  const lab = repo()
  // 首个条目在子目录里。Windows 下 Git 不能靠根文件预先创建 checkout-index 的前缀。
  const files = { '.agents/有 空格/fixture.txt': 'trial', 'scripts/typecheck.mjs': FAKE_TYPECHECK, 'pnpm-lock.yaml': 'lock', '.gitignore': 'node_modules\n', 'src/need.txt': 'code', 'src/use-a.txt': 'code' }
  const main = lab.land(lab.on('typed', files))
  fs.mkdirSync(path.join(lab.cwd, 'node_modules', '.pnpm'), { recursive: true })
  fs.writeFileSync(path.join(lab.cwd, 'node_modules', '.pnpm', 'lock.yaml'), 'lock')
  const trial = (head, now) => trialMerge({ head, base: main, main: now, cwd: lab.cwd, log: () => {} })
  return { ...lab, trial }
}

test('主线给类型加了必填项、请求在别的文件里新用它 → 试合红，报出错行和主线里进了哪一份', () => {
  const { on, land, trial } = typedRepo()
  const mine = on('mine', { 'src/use-b.txt': 'code' })
  const now = land(on('theirs', { 'src/need.txt': 'code outcome', 'src/use-a.txt': 'code outcome' }))
  const said = trial(mine, now)
  assert.match(said, /试合到此刻的主线，类型检查红[\s\S]*src\/use-b\.txt\(1,1\): error TS2741: missing outcome[\s\S]*绿了以后进主线的：[\s\S]*land/)
})

test('两份互不相干 → 过', () => {
  const { cwd, on, land, trial } = typedRepo()
  const mine = on('mine', { 'src/use-b.txt': 'code' })
  const now = land(on('theirs', { 'docs/a.md': 'a' }))
  execFileSync('git', ['update-ref', 'refs/remotes/origin/main', now], { cwd })
  assert.equal(trial(mine, now), '')
})

test('主线自己就红 → 不合，但说清不是这份撞的', () => {
  const { on, land, trial } = typedRepo()
  const mine = on('mine', { 'src/use-b.txt': 'code' })
  const now = land(on('broken', { 'src/need.txt': 'code outcome' }))
  assert.match(trial(mine, now), /主线自己就过不了类型检查/)
})
