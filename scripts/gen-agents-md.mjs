#!/usr/bin/env node
// AGENTS.md 的生成器。CLAUDE.md（Claude 读）和 AGENTS.md（Codex 读）是同一套规矩，只差几处路径。
// 2026-08 两份各写各的，漂了 10 天、两条新规矩都叫 R17 才发现；从此只写一份，另一份照它生成。
//
// 不用人记着跑，也没有检查去比对：提交时 scripts/git-hooks.json 会叫它，CLAUDE.md 或 AGENTS.md 在这次提交里，
// 就照要提交的那份 CLAUDE.md 重写 AGENTS.md，放进同一个提交。改规矩只改 docs/engineering/rules.json，
// 再 `node scripts/gen-rules-view.mjs`（它带着生成 CLAUDE.md 常驻段和 AGENTS.md）。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gitPaths } from './lib/gitPaths.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = 'CLAUDE.md'
const TARGET = 'AGENTS.md'

// 封闭替换集：Codex 侧与 Claude 侧**仅有的**合法差异。
// 加第三条前先问「这真是两侧的固有差异，还是我在拿它掩盖一次漂移」。
const SUBSTITUTIONS = [
  { from: /\.claude\/(?=(?:hooks|skills)\/)/g, to: '.Codex/', why: 'Codex 侧的 hook / skills 住在 .Codex/，不是 .claude/（共享日志如 .claude/violations.log 保持不变）' },
  // 只改**自引用**（文档提到自己名字的那处），不搞 CLAUDE.md→AGENTS.md 全局替换：
  // 全局替换会把「本文件由 CLAUDE.md 生成」这种**指向上游**的引用也改掉，镜像里就变成自己生成自己。
  { from: /也写进 CLAUDE\.md/g, to: '也写进 AGENTS.md', why: 'D6 的自引用：文档说「也写进<自己>」' },
]

const BANNER = [
  '<!-- 本文件由 scripts/gen-agents-md.mjs 从 CLAUDE.md 自动生成，请勿手改。 -->',
  '<!-- 改纪律请改 docs/engineering/rules.json，再跑 node scripts/gen-rules-view.mjs；提交时会照 CLAUDE.md 重写本文件，手写的字留不住。 -->',
  '',
].join('\n')

export function generate(source) {
  let body = source
  for (const rule of SUBSTITUTIONS) body = body.replace(rule.from, rule.to)
  // banner 一律在替换之后拼：它自己写着「从 CLAUDE.md 生成」，将来若有人往 SUBSTITUTIONS
  // 加了更宽的 CLAUDE.md→AGENTS.md 规则，先拼就会被改成「从 AGENTS.md 生成」（自己生成自己）。
  return BANNER + body
}

export function writeAgentsMirror(root = repoRoot) {
  fs.writeFileSync(path.join(root, TARGET), generate(fs.readFileSync(path.join(root, SOURCE), 'utf8')))
  console.log(`✅ 已从 ${SOURCE} 生成 ${TARGET}（替换集 ${SUBSTITUTIONS.length} 条）`)
}

/** 提交时：读的是要提交的那份 CLAUDE.md，不是工作区里还没 git add 的那份。 */
function mirrorIntoCommit(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (gitPaths(['diff', '--cached', '--name-only', '--', SOURCE, TARGET], { cwd: root }).length === 0) return
  const expected = generate(git('show', `:${SOURCE}`))
  const target = path.join(root, TARGET)
  const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : ''
  // 有人往 AGENTS.md 里手写了规矩：照样重写，但把冲掉的话念出来，让他搬去正本。
  // 上一个提交里的旧话、工作区那份 CLAUDE.md 里还没 git add 的话，都不算手写。
  const known = new Set([expected, lastMirror(git), generate(fs.readFileSync(path.join(root, SOURCE), 'utf8'))].flatMap((text) => text.split(/\r?\n/)))
  const lost = current.split(/\r?\n/).filter((line) => line.trim() && !known.has(line))
  if (current !== expected) fs.writeFileSync(target, expected)
  git('add', '--', TARGET)
  if (lost.length === 0) return
  console.error(`[pre-commit] ${TARGET} 是照 ${SOURCE} 生成的，这 ${lost.length} 行手写的字没有留下，要留就写进 docs/engineering/rules.json：`)
  for (const line of lost) console.error(`    ${line}`)
}

/** 上一个提交里的 AGENTS.md；还没有就是空的。 */
function lastMirror(git) {
  try { return git('show', `HEAD:${TARGET}`) } catch { return '' }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.NOMI_GIT_HOOK_DISPATCH === 'pre-commit') mirrorIntoCommit(process.cwd())
  else writeAgentsMirror()
}
