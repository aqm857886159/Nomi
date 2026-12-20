#!/usr/bin/env node
import { makeTempDir } from './_test-temp.mjs'
// 「动手那一刻」两个提醒的行为测试：判决（给不给提醒）+ 真跑 hook 看它吐的 JSON。
//
// 为什么要真跑：这个 hook 的失效是静默的——机制不对（比如把提醒写到普通 stdout，PreToolUse 不会把它送进上下文）时，
// 一切照常退出 0，只是 agent 什么也没看见。所以这里除了判决，还真起一个 `bash edit-time-reminder.sh`，
// 喂真实形状的 PreToolUse 载荷，断言 stdout 是官方文档规定的 hookSpecificOutput.additionalContext 形状。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import { countRecentFixes, decideEditTimeReminder, FIX_THRESHOLD, isWatchedSource, RULE_CHANGE_MESSAGE } from './edit-time-reminder.mjs'
import { buildEditTimeIndex, readEditTimeIndexCache } from './edit-time-index.mjs'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HOOK = path.join(repo, 'scripts/claude-hooks/edit-time-reminder.sh')
const index = buildEditTimeIndex(repo, { light: true })

const env = (over = {}) => ({
  root: repo,
  exists: () => false,
  index,
  churn: () => ({ hot: false }),
  ...over,
})
const write = (rel, tool = 'Write') => ({ tool_name: tool, tool_input: { file_path: path.join(repo, rel) } })

describe('哪些文件归它管', () => {
  test('src/、electron/ 与 scripts/ 的源码归它管；测试、生成物、文档不归', () => {
    assert.equal(isWatchedSource('electron/agentLane/laneHost.mts'), true)
    assert.equal(isWatchedSource('src/workbench/ai/Foo.tsx'), true)
    assert.equal(isWatchedSource('scripts/x.mjs'), true)
    for (const rel of ['electron/agentLane/laneHost.test.ts', 'src/a/b.node-test.mjs', 'electron/x.generated.ts', 'electron/types.d.ts', 'docs/plan/x.md', 'scripts/x.node-test.mjs', 'src/styles/a.css', 'docs/engineering/concept-owners/catalog.vendor-landing.json']) {
      assert.equal(isWatchedSource(rel), false, rel)
    }
  })
})

describe('(a) 新建文件', () => {
  test('新建只给适用框架与验证；覆盖与编辑共用卡', () => {
    const result = decideEditTimeReminder(write('electron/agentLane/laneContextFit.ts'), env())
    assert.equal(result.kind, 'new-file')
    assert.match(result.message, /context-compaction/)
    assert.doesNotMatch(result.message, /【旧案】|laneContextFit\.test/)
    const file = 'electron/agentLane/laneHost.mts'
    const existing = env({ exists: () => true })
    const overwrite = decideEditTimeReminder(write(file), existing)
    assert.equal(overwrite.kind, 'existing-file')
    assert.ok(overwrite.message)
    assert.equal(overwrite.message, decideEditTimeReminder(write(file, 'Edit'), existing).message)
  })

  test('不归它管的路径、别的工具、路径在仓库外 → 不提醒', () => {
    assert.equal(decideEditTimeReminder(write('docs/plan/new.md'), env()), null)
    assert.equal(decideEditTimeReminder(write('electron/agentLane/laneNew.test.ts'), env()), null)
    assert.equal(decideEditTimeReminder({ tool_name: 'Bash', tool_input: { command: 'ls' } }, env()), null)
    assert.equal(decideEditTimeReminder({ tool_name: 'Write', tool_input: { file_path: path.join(os.tmpdir(), 'electron', 'x.ts') } }, env()), null)
  })
})

describe('(b) 同一文件反复修', () => {
  const hotEntry = (fixes) => ({ path: 'x', hot: true, file: { fixes, reverts: 0 }, reasons: [`文件近 14 天已有 ${fixes} 个 fix，这一刀是第 ${fixes + 1} 个`] })
  test(`churn 命中 → 提醒方向检查（类根因复盘）并同附精简能力速查（总字节 ≤ 2560）；未命中不误报；阈值 = 已有 ${FIX_THRESHOLD} 个 fix`, () => {
    const file = 'electron/shared/agentCapabilities/availableModelsSchema.ts'
    const hit = decideEditTimeReminder(write(file, 'Edit'), env({ exists: () => true, churn: () => hotEntry(FIX_THRESHOLD) }))
    assert.equal(hit.kind, 'repeat-fix')
    assert.match(hit.message, /方向检查/)
    assert.match(hit.message, /类根因复盘/)
    assert.match(hit.message, new RegExp(`第 ${FIX_THRESHOLD + 1} 个`))
    assert.match(hit.message, /Direction-Check:/)
    assert.match(hit.message, /【必跑】/)
    assert.ok(Buffer.byteLength(hit.message, 'utf8') <= 2560, `合并提醒字节超限：${Buffer.byteLength(hit.message, 'utf8')}`)
    const nonHot = decideEditTimeReminder(write(file, 'Edit'), env({ exists: () => true, churn: () => ({ hot: false }) }))
    assert.equal(nonHot?.kind, 'existing-file')
    assert.equal(FIX_THRESHOLD, 2)
  })

  test('只数 fix / hotfix 开头的提交，不数 feat / docs / 合并', () => {
    const git = () => ['fix(agent): a', 'feat: b', 'docs: c', 'hotfix: d', 'Fix: e', 'refactor: f', 'chore(fix): g']
      .map((s, i) => `\x01h${i}\x022099-01-01T00:00:00Z\x02${s}\na.ts\n`).join('')
    assert.equal(countRecentFixes('/x', 'a.ts', { git }), 3)
  })

  test('git 失败 → 0（fail-open）', () => {
    assert.equal(countRecentFixes('/x', 'a.ts', { git: () => { throw new Error('boom') } }), 0)
  })

  test('真 git：三次 fix 提交的文件被数出 3（共享计数器 fix-churn）', () => {
    const dir = makeTempDir('nomi-fixcount-')
    try {
      const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      git('init', '-q')
      git('config', 'user.email', 't@t')
      git('config', 'user.name', 't')
      fs.mkdirSync(path.join(dir, 'electron'))
      const file = path.join(dir, 'electron', 'a.ts')
      for (const [i, subject] of ['feat: add', 'fix: one', 'fix(x): two', 'fix: three', 'docs: note'].entries()) {
        fs.writeFileSync(file, `export const v = ${i}\n`)
        git('add', '-A')
        git('commit', '-q', '-m', subject)
      }
      assert.equal(countRecentFixes(dir, 'electron/a.ts'), 3)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('(c) 改规则正文', () => {
  test('CLAUDE.md、rules.json → 提醒增理删，文件新建还是已有都一样；别的文档不提醒', () => {
    for (const file of ['CLAUDE.md', 'docs/engineering/rules.json']) {
      for (const exists of [true, false]) {
        const hit = decideEditTimeReminder(write(file, 'Edit'), env({ exists: () => exists }))
        assert.equal(hit.kind, 'rule-change', file)
        assert.equal(hit.message, RULE_CHANGE_MESSAGE)
      }
    }
    assert.match(RULE_CHANGE_MESSAGE, /docs\/engineering-rules\.md「规则的增、理、删」/)
    for (const file of ['AGENTS.md', 'docs/engineering/rules.md', 'docs/engineering-rules.md', 'docs/CLAUDE.md']) {
      assert.equal(decideEditTimeReminder(write(file, 'Edit'), env({ exists: () => true })), null, file)
    }
  })

  test('提醒指向的那一节真的在文档里（指向不存在的东西等于没提醒）', () => {
    assert.match(fs.readFileSync(path.join(repo, 'docs/engineering-rules.md'), 'utf8'), /^## 规则的增、理、删$/m)
  })
})

test('隔离仓库逐次验真实 JSON、预算、去重、热点与只读查询', () => {
  const dir = makeTempDir('edit-hook')
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' })
  git('init', '-q')
  const put = (file, value) => {
    const abs = path.join(dir, file)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, typeof value === 'string' ? value : JSON.stringify(value))
  }
  const target = 'src/owner.ts'
  const native = 'electron/assets/nativeFileBridge.ts'
  const leaf = 'electron/catalog/doubaoTtsCodec.ts'
  const session = 'hook-' + process.pid + '-' + Date.now()
  const opts = { cwd: dir, env: { ...process.env, TMPDIR: dir, CLAUDE_PROJECT_DIR: dir }, encoding: 'utf8' }
  const run = (file, tool = 'Edit', id) => {
    const input = file ? JSON.stringify({ session_id: id, cwd: dir, tool_name: tool, tool_input: { file_path: file } }) : '{broken'
    const result = spawnSync('bash', [HOOK], { ...opts, input })
    assert.equal(result.status, 0, result.stderr)
    assert.ok(Buffer.byteLength(result.stdout) <= 2560)
    if (!result.stdout) return ''
    const parsed = JSON.parse(result.stdout)
    const message = parsed.hookSpecificOutput.additionalContext
    assert.deepEqual(parsed, { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: message } })
    assert.ok(Buffer.byteLength(message) <= 2560)
    assert.ok((message.match(/^\d{4}-\d\d-\d\d-/gm) ?? []).length <= 3)
    return message
  }
  const entry = 'scripts/edit-time-reminder.mjs'
  put(entry, fs.readFileSync(path.join(repo, entry), 'utf8'))
  for (const name of ['edit-time-index', 'edit-time-context-card', 'fix-churn']) {
    fs.symlinkSync(path.join(repo, 'scripts', name + '.mjs'), path.join(dir, 'scripts', name + '.mjs'))
  }
  for (const name of [native, leaf, native.replace('.ts', '.test.ts')]) put(name, fs.readFileSync(path.join(repo, name), 'utf8'))
  put('electron/catalog/other.ts', 'export function unrelated() {}')
  put('src/boundary.class.test.ts', '')
  put('src/reader.ts', 'import { fact } from "./owner"; fact()')
  put('docs/ARCHITECTURE-NOW.md', '| src/ | 画布 | local | src/owner.ts | src/boundary.class.test.ts |')
  for (let i = 1; i <= 6; i++) put('docs/fixes/2026-10-0' + i + '-drift.root-cause.json', {
    scope_paths: [target], shared_boundaries: [{ path: target, symbol: 'fact' }],
    problem_type: '重复'.repeat(500), class_root: '一处判断重复维护'.repeat(500), regression_tests: ['src/boundary.class.test.ts'],
  })
  for (let i = 0; i < 3; i++) {
    put(target, 'export function fact() { return ' + i + ' }')
    git('add', '-A')
    git('-c', 'user.name=probe', '-c', 'user.email=test@example.org', 'commit', '-qm', 'fix: probe ' + i)
  }
  const warm = () => execFileSync(process.execPath, [path.join(repo, 'scripts/edit-time-index.mjs'), '--build', '--root', dir], opts)
  warm()
  assert.ok(readEditTimeIndexCache(dir)?.readers)
  const cli = (...args) => execFileSync(process.execPath, [entry, ...args], opts)
  const result = JSON.parse(cli('--file', target, '--json'))
  assert.ok(result.cacheReady)
  assert.equal(cli('--file=' + target), result.message)
  assert.equal(fs.existsSync(path.join(dir, '.claude/reuse-reminders.log')), false)
  assert.equal(fs.readdirSync(dir).some(n => n.startsWith('nomi-edit-reminders-')), false)
  assert.equal(run(target, 'Write', session), result.message)
  assert.equal(run(target, 'Edit', session), '')
  assert.equal(run(target, 'Edit', session + '2'), result.message)
  for (const text of ['方向检查', 'Direction-Check:', 'src/owner.ts#fact', 'src/reader.ts', 'src/boundary.class.test.ts']) {
    assert.ok(result.message.includes(text), result.message)
  }
  assert.equal(run(leaf), '')
  assert.equal(run(native), '【必跑】\nelectron/assets/nativeFileBridge.test.ts')
  const fresh = run('src/new.ts', 'Write')
  assert.match(fresh, /src\/boundary.class.test.ts/)
  assert.doesNotMatch(fresh, /旧案|new\.test|#fact/)
  run('src/' + '超长路径'.repeat(1200) + '.ts', 'Write')
  assert.equal(run('CLAUDE.md', 'Edit', session), RULE_CHANGE_MESSAGE)
  assert.equal(run('CLAUDE.md', 'Edit', session), '')
  assert.equal(run('docs/file.md'), '')
  assert.equal(run(null), '')
  put('docs/engineering/concept-owners/_meta.json', '{broken')
  put('docs/fixes/bad.root-cause.json', '{broken')
  assert.equal(readEditTimeIndexCache(dir), null)
  assert.equal(run(leaf, 'Write', session), '')
  put(leaf.replace('.ts', '.test.ts'), '')
  assert.match(run(leaf, 'Edit', session), /doubaoTtsCodec.test.ts/)
  warm()
  assert.match(run(target), /src\/boundary.class.test.ts/)
})
