#!/usr/bin/env node
/**
 * 本地按需重生成交付账本和总纲索引，补登遗漏的计划、教训链接。
 * 缺少标记不代表待拍板。状态由作者按实际进度填写，脚本不改方案正文。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { scanDocumentIndex, toRepoRelative } from './docs-index-lib.mjs'

export const AUTO_INDEX_HEADING = '## 🤖 自动收录（待人工归位）'
const AUTO_INDEX_NOTE = [
  '',
  '> 这里只补登链接，方便查找，',
  '> 不代表已归好类。顺手把某一行挪进上面对应主题的表里即可——挪走后本区自然变短。',
  '',
  '',
]

function readBaselineList(repoRoot, file, keys) {
  const target = path.join(repoRoot, 'scripts', file)
  if (!fs.existsSync(target)) return new Set()
  const baseline = JSON.parse(fs.readFileSync(target, 'utf8'))
  return new Set(keys.flatMap((key) => (Array.isArray(baseline[key]) ? baseline[key] : [])))
}

/** 一篇未收录文档该由哪份索引收；生成物索引返回 null（它的补齐是重跑生成器）。 */
export function indexOwnerFor(relativePath) {
  if (relativePath.startsWith('docs/plan/')) return 'docs/plan/INDEX.md'
  if (relativePath.startsWith('docs/lessons/')) return 'docs/lessons/INDEX.md'
  return null
}

/** 在索引末尾的自动区追加链接；已在文中出现过就不重复追加。 */
function appendToIndex(repoRoot, indexRelative, documents) {
  const indexFile = path.join(repoRoot, indexRelative)
  const source = fs.readFileSync(indexFile, 'utf8')
  const lines = []
  for (const relativePath of documents) {
    const href = path
      .relative(path.dirname(indexFile), path.join(repoRoot, relativePath))
      .split(path.sep)
      .join('/')
    if (source.includes(`](${href})`)) continue
    lines.push(`- [${path.basename(relativePath, '.md')}](${href})`)
  }
  if (lines.length === 0) return []

  const body = source.endsWith('\n') ? source : `${source}\n`
  const next = body.includes(AUTO_INDEX_HEADING)
    ? `${body.replace(/\s*$/, '')}\n${lines.join('\n')}\n`
    : `${body}\n${AUTO_INDEX_HEADING}\n${AUTO_INDEX_NOTE.join('\n')}${lines.join('\n')}\n`
  fs.writeFileSync(indexFile, next)
  return documents
}

/**
 * 返回补登的链接和需人工归类的文档。
 * `regenerateLedger:false` 只给测试用：账本生成器的产物路径钉死在仓库根，
 * 夹具仓里跑它没有意义（那是它自己的门岗 build-delivery-ledger.node-test.mjs 的活）。
 */
export function repairDocGates({ repoRoot, regenerateLedger = true, run = execFileSync } = {}) {
  const indexBaseline = readBaselineList(repoRoot, 'docs-index-baseline.json', ['unindexedDocuments'])

  // 先读作者登记的状态生成账本和总纲索引，再查哪些链接还没收录。
  if (regenerateLedger) {
    run(process.execPath, [path.join(repoRoot, 'scripts', 'build-delivery-ledger.mjs')], {
      cwd: repoRoot,
      stdio: 'inherit',
    })
  }

  // 只补登基线外的新链接。
  const { unindexed } = scanDocumentIndex(repoRoot)
  const pending = unindexed.filter((relativePath) => !indexBaseline.has(relativePath))
  const byIndex = new Map()
  const unrepairable = []
  for (const relativePath of pending) {
    const owner = indexOwnerFor(relativePath)
    if (!owner || !fs.existsSync(path.join(repoRoot, owner))) {
      unrepairable.push(relativePath)
      continue
    }
    byIndex.set(owner, [...(byIndex.get(owner) ?? []), relativePath])
  }
  const indexed = []
  for (const [indexRelative, documents] of byIndex) {
    indexed.push(...appendToIndex(repoRoot, indexRelative, documents))
  }

  return { indexed, unrepairable, ledgerRegenerated: regenerateLedger }
}

function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const result = repairDocGates({ repoRoot })
  const relative = (file) => toRepoRelative(repoRoot, path.join(repoRoot, file))
  console.log(`补登索引 ${result.indexed.length} 篇，账本已重生成`)
  for (const file of result.indexed) console.log(`  🔗 ${relative(file)}`)
  if (result.unrepairable.length > 0) {
    // 无法自动归类的链接留给作者，命令以失败退出。
    console.error(`✖ ${result.unrepairable.length} 篇文档不知道该收进哪份索引（本脚本只认 docs/plan 与 docs/lessons）：`)
    for (const file of result.unrepairable) console.error(`  ${relative(file)}`)
    console.error('  → 手动收录，或在 scripts/repair-doc-gates.mjs 的 indexOwnerFor 里补一条归属规则')
    process.exit(1)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
