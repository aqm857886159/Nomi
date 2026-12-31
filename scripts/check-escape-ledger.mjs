#!/usr/bin/env node
// 逃逸账本结账（P2「修根因」闭环）的命令行：发版做规则健康报告时跑它，看有多少条、哪几条超期没人复核。
// 判据住在 scripts/escape-ledger-lib.mjs。真账本合不合格由 check-escape-ledger.node-test.mjs 在每份请求上核。
// 账本格式或上下文归因不合法 / fixed 条目归因冲突或缺类级检查、PR 号 → 红；candidate 停留超过 14 天 → 警告（不阻断）。
// 账本是目录（一条一个文件，2026-10-07），只经 loadEscapeLedger 读；目录不在 / 文件坏了 / 文件名和 id 对不上 → 红。
//
// 环境变量（给测试用）：ESCAPE_LEDGER_REPO_ROOT 覆盖仓库根；ESCAPE_LEDGER_TODAY 覆盖「今天」。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { CANDIDATE_MAX_DAYS, ESCAPE_LEDGER_DIR, loadEscapeLedger, validateEscapeLedger } from './escape-ledger-lib.mjs'

const repoRoot = process.env.ESCAPE_LEDGER_REPO_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let ledger
try {
  ledger = loadEscapeLedger(repoRoot)
} catch (error) {
  console.error(`✖ ${ESCAPE_LEDGER_DIR} 读不了：${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
if (!ledger) {
  console.error(`✖ 逃逸账本不存在：${ESCAPE_LEDGER_DIR}/`)
  process.exit(1)
}
const today = process.env.ESCAPE_LEDGER_TODAY || new Date().toISOString().slice(0, 10)
const { errors, warnings } = validateEscapeLedger(ledger, {
  today,
  exists: (rel) => fs.existsSync(path.join(repoRoot, rel)),
  read: (rel) => { try { return fs.readFileSync(path.join(repoRoot, rel), 'utf8') } catch { return '' } },
})
for (const message of warnings) console.warn(`⚠️ ${message}`)
if (errors.length > 0) {
  console.error('✖ 逃逸账本门岗失败（P2：检查条目格式、上下文归因及结账时的结构性预防）：')
  for (const message of errors) console.error(`  - ${message}`)
  process.exit(1)
}
const count = (status) => ledger.entries.filter((entry) => entry.status === status).length
console.log(`✅ 逃逸账本门岗：${ledger.entries.length} 条（candidate ${count('candidate')} / reviewed ${count('reviewed')} / fixed ${count('fixed')}）`
  + `；candidate 超 ${CANDIDATE_MAX_DAYS} 天警告 ${warnings.length} 条`)
