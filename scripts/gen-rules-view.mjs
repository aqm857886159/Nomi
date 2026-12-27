#!/usr/bin/env node
// 规则正本 → 三处抄本。正本是 docs/engineering/rules.json，本脚本一次写齐：
//   · 视图 docs/engineering/rules.md（全部规则）；
//   · CLAUDE.md 起止标记之间的常驻段（level: always 的正文 + 「触发才查」目录）；
//   · AGENTS.md（由 gen-agents-md.mjs 从 CLAUDE.md 生成，Codex 读它）；
//   · 别处指路里的规则题目（改了题目，指路跟着变）。
// 常驻段以前手抄，和正本各写各的，两边说法不一；现在抄本造不出第二种说法，check:rule-aliases 拦手改。
// 用法：`node scripts/gen-rules-view.mjs`（写盘）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { trackedFiles } from './lib/gitPaths.mjs'
import { runCli as writeAgentsMirror } from './gen-agents-md.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const RULES_JSON = 'docs/engineering/rules.json'
export const RULES_VIEW = 'docs/engineering/rules.md'
export const RULE_EVIDENCE = 'docs/engineering/rule-evidence.md'
export const RULES_HOST = 'CLAUDE.md'
export const ALWAYS_START = '<!-- rules:always:start 由 gen-rules-view.mjs 从 rules.json 生成，勿手改 -->'
export const ALWAYS_END = '<!-- rules:always:end -->'

/** 别处提到一条规则只有这一种写法（POINTER）。题目由本脚本从正本同步，check:rule-aliases 核对。 */
export const POINTER = /规则 ([A-Z][A-Z0-9.]*)「([^」\n]*)」/g
export const pointerTo = (rule) => `规则 ${rule.id}「${rule.title}」`

/**
 * 「现在照着做」的文件：md 全仓，脚本只看 scripts/、.agents/、.claude/。默认就扫，换个地方新建也躲不掉。
 * 不扫的四类：文件名带日期或版本号的、证据目录（当时的记录）、生成的抄本、旧案例、测试和发给创作者的内容。
 */
const NOT_LIVE = /\d{4}-\d{2}-\d{2}|\d+\.\d+[^/]*$|evidence\/|\.(?:node-)?test\.|^(?:evals|tests|skills|marketing)\/|^(?:AGENTS|docs\/engineering\/(?:rules|rule-evidence))\.md$/
export const liveRuleFiles = (files) => files.filter((f) => /\.md$|^(?:scripts|\.agents|\.claude)\/.*\.(?:sh|mjs|py)$/.test(f) && !NOT_LIVE.test(f))

/** 把指路里的题目换成正本现在的题目；号不认识就不动（check:rule-aliases 会红）。 */
export function syncPointers(text, data) {
  const byId = new Map(data.rules.map((r) => [r.id, r]))
  return text.replace(POINTER, (whole, id) => (byId.has(id) ? pointerTo(byId.get(id)) : whole))
}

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
  let synced = 0
  for (const file of liveRuleFiles(trackedFiles({ cwd: repoRoot }))) {
    const full = path.join(repoRoot, file)
    if (!fs.existsSync(full)) continue
    const text = fs.readFileSync(full, 'utf8')
    const next = syncPointers(text, data)
    if (next !== text) { fs.writeFileSync(full, next); synced++ }
  }
  console.log(`✅ 已生成 ${RULES_VIEW}（${data.rules.length} 条规则）与 ${RULES_HOST} 常驻段，${synced} 份文件的指路换了题目`)
  process.exitCode = writeAgentsMirror([])
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
