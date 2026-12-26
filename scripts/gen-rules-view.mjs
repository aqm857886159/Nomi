#!/usr/bin/env node
// 规则正本 → 三处抄本。正本是 docs/engineering/rules.json，本脚本一次写齐：
//   · 视图 docs/engineering/rules.md（全部规则）；
//   · CLAUDE.md 起止标记之间的常驻段（level: always 的正文 + 「触发才查」目录）；
//   · AGENTS.md（由 gen-agents-md.mjs 从 CLAUDE.md 生成，Codex 读它）。
// 常驻段以前手抄，和正本各写各的，两边说法不一；现在抄本造不出第二种说法，check:rule-aliases 拦手改。
// 用法：`node scripts/gen-rules-view.mjs`（写盘）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runCli as writeAgentsMirror } from './gen-agents-md.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const RULES_JSON = 'docs/engineering/rules.json'
export const RULES_VIEW = 'docs/engineering/rules.md'
export const RULE_EVIDENCE = 'docs/engineering/rule-evidence.md'
export const RULES_HOST = 'CLAUDE.md'
export const ALWAYS_START = '<!-- rules:always:start 由 gen-rules-view.mjs 从 rules.json 生成，勿手改 -->'
export const ALWAYS_END = '<!-- rules:always:end -->'

const LEVEL_TITLE = {
  always: '常驻（CLAUDE.md 里就有）',
  l2: '触发才查',
  suggestion: '建议档（可以只有人工执行点）',
}

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')

export function renderView(data) {
  const out = [
    '<!-- 本文件由 scripts/gen-rules-view.mjs 从 docs/engineering/rules.json 生成，请勿手改。 -->',
    '',
    '# 规则登记表（视图）',
    '',
    '> 正本是 `rules.json`，这里只是好读的版本。改规则改 `rules.json`，再跑 `node scripts/gen-rules-view.mjs`。',
    '> 旧编号（R# / D# / PB# 等）写在每条的「旧号」列，`check:rule-aliases` 保证任何引用都解析得到。为什么有这条：`rule-evidence.md` 同名节。',
    '',
  ]
  for (const level of ['always', 'l2', 'suggestion']) {
    const rules = data.rules.filter((r) => r.level === level)
    out.push(`## ${LEVEL_TITLE[level]}（${rules.length} 条）`, '')
    out.push('| 编号 | 旧号 | 规则 | 防的病 | 执行点 | 负责 | 复查 | 删除条件 |')
    out.push('|---|---|---|---|---|---|---|---|')
    for (const r of rules) {
      out.push(
        `| ${cell(r.id)} ${cell(r.title)} | ${cell((r.aliases ?? []).join(' '))} | ${cell(r.rule)} | ${cell(r.disease)} | ${cell(
          (r.enforcement ?? []).join('；'),
        )} | ${cell(r.owner)} | ${cell(r.review_on)} | ${cell(r.delete_when)} |`,
      )
    }
    out.push('')
  }
  const reserved = Object.entries(data.reserved ?? {})
  if (reserved.length > 0) {
    out.push('## 保留号', '')
    for (const [id, why] of reserved) out.push(`- ${id}：${why}`)
    out.push('')
  }
  return out.join('\n')
}

/** 常驻段：always 各条一段，再加一行「触发才查」目录（其余规则只露编号和名字）。 */
export function renderAlways(data) {
  const always = data.rules.filter((r) => r.level === 'always').map((r) => `**${r.id} ${r.title}** — ${r.rule}`)
  const index = data.rules.filter((r) => r.level !== 'always').map((r) => `${r.id} ${r.title}`)
  return [...always, `**触发才查**（碰到就读 \`${RULES_VIEW}\` 同号条）：${index.join('；')}。`].join('\n\n')
}

/** 把 CLAUDE.md 起止标记之间换成正本渲染出来的常驻段；标记缺失或重复就抛错，不猜位置。 */
export function injectAlways(source, data) {
  const parts = source.split(ALWAYS_START)
  const tail = parts[1]?.split(ALWAYS_END)
  if (parts.length !== 2 || tail?.length !== 2) throw new Error(`${RULES_HOST} 里必须恰好有一对常驻段起止标记（${ALWAYS_START} … ${ALWAYS_END}）`)
  return `${parts[0]}${ALWAYS_START}\n\n${renderAlways(data)}\n\n${ALWAYS_END}${tail[1]}`
}

function main() {
  const data = JSON.parse(fs.readFileSync(path.join(repoRoot, RULES_JSON), 'utf8'))
  const hostPath = path.join(repoRoot, RULES_HOST)
  const host = injectAlways(fs.readFileSync(hostPath, 'utf8'), data)
  fs.writeFileSync(path.join(repoRoot, RULES_VIEW), renderView(data))
  fs.writeFileSync(hostPath, host)
  console.log(`✅ 已生成 ${RULES_VIEW}（${data.rules.length} 条规则）与 ${RULES_HOST} 常驻段`)
  process.exitCode = writeAgentsMirror([])
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
