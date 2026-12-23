import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from './_test-temp.mjs'
import { CLAUDE_MAX_UTF8_BYTES, generate, runCli, validateClaudeByteBudget } from './gen-agents-md.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('当前仓库 CLAUDE.md 在 UTF-8 字节预算之内且与 AGENTS.md 同步', () => {
  const source = fs.readFileSync(path.join(repoRoot, 'CLAUDE.md'), 'utf8')
  const budget = validateClaudeByteBudget(source)
  assert.equal(budget.ok, true, `${budget.bytes} > ${CLAUDE_MAX_UTF8_BYTES}`)
  assert.equal(runCli(['--check'], repoRoot), 0)
})

test('必红：CLAUDE.md 超过 rule-homes.json 登记的字节上限时默认生成与 --check 均报错阻断；刚好等于上限放行', () => {
  const dir = makeTempDir('nomi-agents-cap-')
  const writePair = (claudeText, agentsText = generate(claudeText)) => {
    fs.writeFileSync(path.join(dir, 'CLAUDE.md'), claudeText)
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), agentsText)
  }

  const exact = 'a'.repeat(CLAUDE_MAX_UTF8_BYTES)
  writePair(exact)
  assert.equal(validateClaudeByteBudget(exact).ok, true)
  assert.equal(runCli(['--check'], dir), 0)

  const over = 'a'.repeat(CLAUDE_MAX_UTF8_BYTES + 1)
  writePair(over)
  assert.equal(validateClaudeByteBudget(over).ok, false)
  assert.equal(runCli(['--check'], dir), 1)
  assert.equal(runCli([], dir), 1)

  const drifted = 'rule a\n'
  writePair(drifted, 'stale agents\n')
  assert.equal(runCli(['--check'], dir), 1)
  assert.equal(runCli([], dir), 0)
  assert.equal(runCli(['--check'], dir), 0)
})

test('.claude/ 替换仅作用于 hooks/ 与 skills/，不破坏共享日志路径', () => {
  const src = 'hook: .claude/hooks/self-check.sh, skill: .claude/skills/foo, logs: .claude/violations.log and .claude/push-bypass.log\n'
  const out = generate(src)
  assert.ok(out.includes('.Codex/hooks/self-check.sh'), out)
  assert.ok(out.includes('.Codex/skills/foo'), out)
  assert.ok(out.includes('.claude/violations.log'), out)
  assert.ok(out.includes('.claude/push-bypass.log'), out)
})
