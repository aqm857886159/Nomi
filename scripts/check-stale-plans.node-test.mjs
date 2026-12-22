import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { checkStalePlans, scanPlans } from './check-stale-plans.mjs'

const now = Date.parse('2026-12-20T00:00:00Z')
const plan = (text, lastChange = '2026-12-05T23:59:59Z') => ({ path: 'docs/plan/a.md', text, lastChange })

test('旧案：待评审超过 14 天一秒就红，包括手写状态、自动登记后的真实状态和 📋 标题行', () => {
  for (const text of [
    '# 方案\n\n📋 待评审：方案与源码调研；未实施',
    '- 状态：🚧 已实施，待评审合入',
    '> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改\n\n状态：已实现，待评审。',
    '> **状态**: 待评审', '---\nstatus: "待评审"\n---',
  ]) {
    const result = checkStalePlans([plan(text)], { now })
    assert.deepEqual(result.stale.map((row) => row.path), ['docs/plan/a.md'], text)
  }
})

test('正例：刚好 14 天、更新的方案和已落地 / 作废的旧方案均绿，正文引用不算状态', () => {
  const plans = [
    plan('状态：✅ 已交付至 PR #699（待评审，未合并）'),
    plan('状态：待评审', '2026-12-06T00:00:00Z'),
    plan('状态：待评审', '2026-12-18T00:00:00Z'),
    plan('状态：✅ 已落地\n\n## 待评审 / 待拍板'), plan('状态：作废（原待评审）'),
    plan('> 📋 方案待拍板\n\n人类理解仍待评审。'), plan('## 待评审收敛的开放问题'),
    plan('\n'.repeat(12) + '状态：待评审'),
  ]
  const result = checkStalePlans(plans, { now })
  assert.equal(result.pending, 2)
  assert.deepEqual(result.stale, [])
  assert.equal(checkStalePlans(plans, { now, maxAgeDays: 7 }).stale.length, 1)
  assert.throws(() => checkStalePlans([plan('状态：待评审', '')], { now }), /docs\/plan\/a.md/)
})

test('真 Git 回放：改名、空白和 docs-autosync 不续期，实质修改续期，CLI 分清红、绿和参数错误', (t) => {
  const cwd = makeTempDir('stale-plans-')
  t.after(() => cleanupTestTemp(cwd))
  const git = (...args) => execFileSync('git', args, { cwd })
  git('init', '-q')
  git('config', 'user.name', 'plan-test')
  git('config', 'user.email', 'plan@example.org')
  const dir = path.join(cwd, 'docs/plan')
  fs.mkdirSync(path.join(dir, 'nested'), { recursive: true })
  const write = (name, text) => fs.writeFileSync(path.join(dir, name), text)
  const commit = (daysAgo, message) => {
    const date = new Date(Date.now() - daysAgo * 86400000).toISOString()
    git('add', '-A')
    execFileSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-qm', message], {
      cwd, env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date },
    })
  }
  const body = '# 方案\n\n状态：待评审\n'
  for (const file of ['old.md', 'nested/ignore.md', 'INDEX.md']) write(file, body)
  commit(20, 'docs: 提交方案')
  fs.renameSync(path.join(dir, 'old.md'), path.join(dir, '新名字.md'))
  commit(4, 'docs: 仅改名')
  write('新名字.md', body.replace('方案', '方 案') + '\n')
  commit(3, 'docs: 仅排版')
  write('新名字.md', '> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改\n' + body)
  commit(2, 'chore(docs-gates): auto-sync 索引/状态/账本')
  const result = scanPlans(cwd)
  assert.equal(result.scanned, 1)
  assert.deepEqual(result.stale.map((row) => row.path), ['docs/plan/新名字.md'])
  const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('./check-stale-plans.mjs', import.meta.url)), ...args], { cwd, encoding: 'utf8' })
  const red = cli()
  assert.equal(red.status, 1, red.stderr)
  assert.match(red.stdout, /新名字.md/)
  const report = cli('--report')
  assert.equal(report.status, 0, report.stderr)
  assert.equal(report.stdout, red.stdout)
  assert.equal(cli('--max-age-days', '21').status, 0)
  for (const invalid of ['-1', '1.5', '14x', '']) assert.equal(cli('--max-age-days', invalid).status, 2)
  write('新名字.md', body + '\n补充实际验收范围。\n')
  commit(1, 'docs: 实质修订')
  assert.equal(cli().status, 0)
})
