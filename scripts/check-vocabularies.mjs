#!/usr/bin/env node
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { baseRevision } from './lib/baseRevision.mjs'
import { scanTrees } from './check-vocabularies-scan.mjs'

// 扫描器已去重并排序。只比较完整成员集合，同名字段或一个共有成员不代表同一张词表。
function groups(rows) {
  return Map.groupBy(rows, ({ members }) => JSON.stringify(members))
}

export function duplicatesAdded({ current, previous }) {
  const before = groups(previous)
  const failures = []
  for (const [key, rows] of groups(current)) {
    const previousCount = before.get(key)?.length ?? 0
    if (rows.length > 1 && rows.length > previousCount) {
      failures.push({ members: rows[0].members, sites: rows.map(({ site }) => site), previousCount })
    }
  }
  return failures
}

export function run(repoRoot = process.cwd()) {
  const base = baseRevision(repoRoot, process.env.VOCAB_BASE_REF)
  const failures = duplicatesAdded(scanTrees(repoRoot, { revision: base }))
  for (const { members, sites, previousCount } of failures) {
    console.error(`词表 ${JSON.stringify(members)} 从 ${previousCount} 处变成 ${sites.length} 处，请从同一份声明派生。\n  ${sites.join('\n  ')}`)
  }
  if (!failures.length) console.log('没有新增重复词表。')
  return failures.length ? 1 : 0
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { 'repo-root': { type: 'string' } } })
  process.exitCode = run(path.resolve(values['repo-root'] ?? process.cwd()))
}
